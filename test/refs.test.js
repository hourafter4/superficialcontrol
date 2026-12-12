import os from 'node:os';
// Refs name one element in one tab of a session. A link that opens a new tab makes it the current one; a ref from the tab before must not
// click something else there because the same number exists, and must say where it is from instead of "stale".
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-refs`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, sw, srv, base;
const clients = [];
const agent = name => { const c = new BrowserClient(name); clients.push(c); return c; };
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const ref = (tree, re) => {
  const line = tree.split('\n').find(l => re.test(l));
  assert.ok(line, `no line matching ${re} in:\n${tree}`);
  return line.match(/\[(ref_\d+)\]/)[1];
};
const nums = tree => [...tree.matchAll(/\[ref_(\d+)\]/g)].map(m => Number(m[1]));
const fails = p => p.then(() => 'did not fail', e => e.message);
const titleOf = id => sw.evaluate(i => chrome.tabs.get(i).then(t => t.title), id);

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/refs' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await new Promise(r => setTimeout(r, 100));
});
after(async () => { for (const c of clients) c.close(); await ctx?.close(); srv?.close(); });

// Opens newtab.html, then the page its link opens (now the current tab). Returns what the first tab listed, both tab ids and what the second lists.
async function twoTabs(A) {
  const first = text(await A.call('navigate', { url: `${base}/newtab.html` }));
  await A.call('computer', { action: 'left_click', ref: ref(first, /link "Open invoice"/) });
  const tabs = Object.fromEntries([...text(await A.call('tabs_context', {})).matchAll(/tabId=(\d+) .* — \S*\/(\w+)\.html/g)].map(m => [m[2], Number(m[1])]));
  return { first, firstId: tabs.newtab, secondId: tabs.opened, list: text(await A.call('read_page', {})) };
}

test('a tab a link opened lists refs above every ref of the tab before: one number is one element', async () => {
  const A = agent('Refs One');
  const { first, list } = await twoTabs(A);
  assert.ok(Math.min(...nums(list)) > Math.max(...nums(first)), `tab 1 listed ${nums(first)}, tab 2 ${nums(list)}`);
});

test('a ref of the tab before says which tab it is from, and clicks nothing in the current one', async () => {
  const A = agent('Refs Two');
  const { first, firstId, secondId } = await twoTabs(A);
  const other = ref(first, /button "Other button"/);
  const msg = await fails(A.call('computer', { action: 'left_click', ref: other }));
  assert.match(msg, new RegExp(`^${other} is from tab ${firstId} \\("Invoices"\\), not this call's tab ${secondId} \\("Payment", a link opened it\\)\\. Pass tabId: ${firstId}`), msg);
  assert.equal(await titleOf(secondId), 'Payment', 'nothing was clicked in the tab a link opened');
  assert.equal(await titleOf(firstId), 'Invoices', 'nor in the first');
  // with the tab it is from, it works
  assert.match(text(await A.call('computer', { action: 'left_click', ref: other, tabId: firstId })), /^Clicked button "Other button"\./);
  assert.equal(await titleOf(firstId), 'Invoices (other clicked)');
});

test('a ref of the current tab used with the other tab\'s id is told the same way', async () => {
  const A = agent('Refs Three');
  const { firstId, secondId, list } = await twoTabs(A);
  const beta = ref(list, /button "Beta"/);
  assert.match(await fails(A.call('form_input', { ref: beta, value: 'x', tabId: firstId })), new RegExp(`^${beta} is from tab ${secondId} \\("Payment", a link opened it\\), not this call's tab ${firstId} \\("Invoices"\\)\\. Pass tabId: ${secondId}`));
});

test('a ref nobody was given is stale, as before; and another session counts from its own start', async () => {
  const A = agent('Refs Four');
  const nav = text(await A.call('navigate', { url: `${base}/form.html` }));
  assert.match(await fails(A.call('computer', { action: 'left_click', ref: 'ref_9999' })), /^ref_9999 is stale or not found\./);
  const B = agent('Refs Five');
  assert.ok(Math.min(...nums(text(await B.call('navigate', { url: `${base}/form.html` })))) <= Math.min(...nums(nav)), 'each session numbers its own refs');
});

// The extension's files are read from disk when a page is injected, but its service worker only when the extension is reloaded: a page script
// from this version may be called by a service worker from before it, with fewer arguments, and a service worker from this version may meet
// a script that predates the ref space. Neither may break.
test('the page script answers a call as an older service worker makes it, without the ref space it sends now', async () => {
  const A = agent('Refs Six');
  await A.call('navigate', { url: `${base}/newtab.html` });
  const id = Number(text(await A.call('tabs_context', {})).match(/tabId=(\d+)/)[1]);
  const call = (path, args) => sw.evaluate(([id, path, args]) => chrome.scripting.executeScript({ target: { tabId: id },
    func: (path, args) => window.__sc[path](...args), args: [path, args] }).then(r => r[0].result), [id, path, args]);
  assert.match(await call('readPage', ['viewport', 40000, 0, 'full']), /link "Open invoice" \[ref_\d+\]/);
  assert.match(await call('hit', [60, 70]), /^heading "Invoices" \[ref_\d+\]$/);
  await call('seed', [1]);                                         // an older service worker seeds a page once, and a lower number changes nothing
  assert.match(await call('readPage', ['interactive', 40000, 0, 'read']), /^heading "Invoices" \[ref_1\] level=1\nlink "Open invoice" \[ref_2\]/);       // the same refs: nothing renumbered
});

// Two tabs of one session that the model reads in the same turn: the calls run in parallel, and each read gives out numbers while the other
// is still being made. They must not be given the same ones, or a ref used without tabId names an element in each and the click goes to
// whichever tab is current.
async function twoPages(A, first = 'parallel-a.html', second = 'parallel-b.html') {
  const open = async url => {
    const id = Number(text(await A.call('tabs_create', { url })).match(/tabId=(\d+)/)[1]);
    for (let i = 0; i < 50 && await sw.evaluate(t => chrome.tabs.get(t).then(x => x.status), id) !== 'complete'; i++) await new Promise(r => setTimeout(r, 100));
    return id;
  };
  return [await open(first === 'about:blank' ? first : `${base}/${first}`), await open(second === 'about:blank' ? second : `${base}/${second}`)];
}

test('two tabs read in the same turn are given different numbers, so a ref of one used where the other is current clicks nothing', async () => {
  const A = agent('Refs Seven');
  const [t1, t2] = await twoPages(A);
  const [a, b] = (await Promise.all([A.call('read_page', { tabId: t1 }), A.call('read_page', { tabId: t2 })])).map(text);
  assert.deepEqual(nums(a).filter(n => nums(b).includes(n)), [], `tab ${t1} listed ${nums(a)}, tab ${t2} ${nums(b)}`);
  await A.call('get_page_text', { tabId: t2 });                  // the second tab is the current one
  const archive = ref(a, /button "Archive invoice"/);
  assert.match(await fails(A.call('computer', { action: 'left_click', ref: archive })), new RegExp(`^${archive} is from tab ${t1} `));
  assert.equal(await titleOf(t2), 'Page B', 'nothing was clicked in the current tab');
  assert.match(text(await A.call('computer', { action: 'left_click', ref: archive, tabId: t1 })), /^Clicked button "Archive invoice"\./);
  assert.equal(await titleOf(t1), 'A: archived invoice');
});

test('two navigates in the same turn are given different numbers', async () => {
  const A = agent('Refs Eight');
  const [t1, t2] = await twoPages(A, 'about:blank', 'about:blank');
  for (let i = 0; i < 4; i++) {
    const [a, b] = (await Promise.all([A.call('navigate', { url: `${base}/parallel-a.html?i=${i}`, tabId: t1 }),
      A.call('navigate', { url: `${base}/parallel-b.html?i=${i}`, tabId: t2 })])).map(text);
    assert.deepEqual(nums(a).filter(n => nums(b).includes(n)), [], `round ${i}: tab ${t1} listed ${nums(a)}, tab ${t2} ${nums(b)}`);
  }
});

test('after reads in parallel, numbers go on from the highest one given, and a read on its own leaves no gap', async () => {
  const A = agent('Refs Nine');
  const [t1, t2] = await twoPages(A);
  const [a, b] = (await Promise.all([A.call('read_page', { tabId: t1 }), A.call('read_page', { tabId: t2 })])).map(text);
  const top = Math.max(...nums(a), ...nums(b));
  const again = text(await A.call('navigate', { url: `${base}/form.html`, tabId: t1 }));
  assert.equal(Math.min(...nums(again)), top + 1, `the page after the parallel reads starts above ${top}: ${nums(again)}`);
  const next = text(await A.call('navigate', { url: `${base}/form.html?x`, tabId: t1 }));
  assert.equal(Math.min(...nums(next)), Math.max(...nums(again)) + 1, 'a read on its own gives the next number, with no gap');
});

test('a ref of a page that its tab has left is stale, not "from" that tab', async () => {
  const A = agent('Refs Ten');
  const [t1, t2] = await twoPages(A);
  const a = text(await A.call('read_page', { tabId: t1 }));
  await A.call('read_page', { tabId: t2 });
  await A.call('navigate', { url: `${base}/form.html`, tabId: t1 });          // the first tab has another page now: its old refs are gone with the old page
  await A.call('get_page_text', { tabId: t2 });                              // the second is the current tab
  const msg = await fails(A.call('computer', { action: 'left_click', ref: ref(a, /button "Archive invoice"/) }));
  assert.match(msg, /is stale or not found/, msg);
});

// What a page says is not a number this extension gave out. A page that prints [ref_99999999999999999999], in its text, a name, a field's
// value or a message, must not move the counter of the session: every tab's next refs would then be that one number.
test('a page that prints a huge [ref_N] leaves the refs of every tab as they were', async () => {
  const A = agent('Refs Eleven');
  const [t1, t2] = await twoPages(A, 'parallel-a.html', 'about:blank');
  await A.call('read_page', { tabId: t1 });
  const hostile = text(await A.call('navigate', { url: `${base}/hostile.html`, tabId: t2 }));           // its text comes with the listing after the navigation
  assert.match(hostile, /Order note: \[ref_99999999999999999999\]/, 'the huge number is in the reply, as the page text');
  const again = text(await A.call('read_page', { tabId: t2, full: true }));
  const pay = ref(again, /button "Pay now"/);
  assert.ok(Number(pay.slice(4)) < 10000, `the hostile page's own refs are as any page's: ${pay}`);
  const next = text(await A.call('navigate', { url: `${base}/parallel-b.html`, tabId: t1 }));
  assert.ok(Math.max(...nums(next)) < 10000 && new Set(nums(next)).size === nums(next).length, `the next page of the other tab: ${nums(next)}`);
  assert.match(text(await A.call('computer', { action: 'left_click', ref: ref(next, /button "Save changes"/), tabId: t1 })), /^Clicked button "Save changes"\./);
  assert.equal(await titleOf(t1), 'B: saved');
  assert.match(text(await A.call('computer', { action: 'left_click', ref: pay, tabId: t2 })), /^Clicked button "Pay now"\./);
  assert.equal(await titleOf(t2), 'CLICKED pay');
});

// The same, the other way: a page that quotes the refs of another tab (docs, an issue, a log). A ref the first tab was given is its own, and
// works, though the second tab's page says it too.
test('a page that quotes a ref of another tab in its text or names does not take it from that tab', async () => {
  const A = agent('Refs Twelve');
  const [t1, t2] = await twoPages(A, 'parallel-a.html', 'about:blank');
  const archive = ref(text(await A.call('read_page', { tabId: t1 })), /button "Archive invoice"/);
  assert.equal(archive, 'ref_2', 'the first tab was given 1, 2, 3');
  const quoted = text(await A.call('navigate', { url: `${base}/quoted.html`, tabId: t2 }));
  assert.match(quoted, /heading "Notes: button \\"Archive invoice\\" \[ref_2\]" \[ref_\d+\]/, 'the second tab says ref_2 in a name');
  assert.match(quoted, /^button "Archive invoice" \[ref_2\]$/m, 'and in its text, as a line like the listing\'s');
  await A.call('get_page_text', { tabId: t1 });                  // the first tab is the current one
  assert.match(text(await A.call('computer', { action: 'left_click', ref: archive })), /^Clicked button "Archive invoice"\./);
  assert.equal(await titleOf(t1), 'A: archived invoice');
});

// Whatever line carries it, a number of a billion or more is not one the extension gave out: a page script that numbered that high (one gone
// wrong) must not carry the counter of the session up with it.
test('a ref of a billion or more cannot move the counter of the session', async () => {
  const A = agent('Refs Thirteen');
  const [t1, t2] = await twoPages(A, 'parallel-a.html', 'parallel-b.html');
  await A.call('read_page', { tabId: t1 });
  await sw.evaluate(id => chrome.scripting.executeScript({ target: { tabId: id }, func: () => window.__sc.seed(1e20) }), t1);           // (in the page script's own world)
  await sw.evaluate(id => chrome.scripting.executeScript({ target: { tabId: id }, world: 'MAIN', func: () => { const b = document.createElement('button'); b.textContent = 'Late'; document.body.append(b); } }), t1);
  const late = text(await A.call('read_page', { tabId: t1, full: true }));
  assert.match(late, /button "Late" \[ref_100000000000000000000\]/, 'the first tab gives its new button the huge number');
  const other = text(await A.call('read_page', { tabId: t2, full: true }));
  assert.ok(Math.max(...nums(other)) < 10000 && new Set(nums(other)).size === nums(other).length, `the second tab is numbered as before: ${nums(other)}`);
});

// A lookup by coordinates gives out a ref as a read does. The page numbers more than it lists (a status message has a number and no ref in the
// listing), so what it gives out can lie above the one number that was set aside for the lookup, in the range of a read of another tab.
test('a lookup by coordinates in one tab and a read of another in the same turn are given different numbers', async () => {
  const A = agent('Refs Fourteen');
  const [t1, t2] = await twoPages(A, 'live-slot.html', 'parallel-b.html');
  await A.call('read_page', { tabId: t1 });
  await A.call('computer', { action: 'scroll', scroll_direction: 'down', tabId: t1 });                        // (the debugger is attached to it from now on)
  await sw.evaluate(id => chrome.scripting.executeScript({ target: { tabId: id }, world: 'MAIN', func: () => {
    slot.innerHTML = '<button style="width:200px;height:40px">Delete all</button>';                          // drawn after the page was read
    setTimeout(() => { const t = Date.now(); while (Date.now() - t < 300); }, 0);                            // busy: it answers the lookup when the other read has begun
  } }), t1);
  const [hover, read] = (await Promise.all([A.call('computer', { action: 'hover', coordinate: [100, 110], tabId: t1 }),
    new Promise(r => setTimeout(r, 80)).then(() => A.call('read_page', { tabId: t2 }))])).map(text);
  const hit = Number(hover.match(/on button "Delete all" \[ref_(\d+)\]/)?.[1]);
  assert.ok(hit, `the lookup says what is there: ${hover}`);
  assert.ok(!nums(read).includes(hit), `the lookup was given ref_${hit}, the read of the other tab ${nums(read)}`);
});
