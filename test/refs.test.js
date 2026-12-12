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
