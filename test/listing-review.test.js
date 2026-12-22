import os from 'node:os';
// What a review of the page listing found, one test a finding: controls that are left out, names that are wrong, a change in a folded row that was said not to be there, a row read once for each control.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';

const SC_HOME = `${os.tmpdir()}/sc-listing-review`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch } = await import('./launch.js');
const { BrowserClient } = await import('../bridge/client.js');

const HEAD = '<!doctype html><meta charset=utf-8><body>';
// A react-day-picker month: the days are buttons with role=gridcell, the ones before `from` are disabled.
const picker = from => `<div role=dialog aria-label="Pick"><div>December 2026</div><table role=grid><tbody>${[0, 1, 2, 3, 4].map(w => '<tr>' + [1, 2, 3, 4, 5, 6, 7].map(d => {
  const n = w * 7 + d;
  return n > 31 ? '<td></td>' : `<td><button role=gridcell style="cursor:pointer" ${n < from ? 'disabled' : ''} onclick="document.title='day ${n}'">${n}</button></td>`;
}).join('') + '</tr>').join('')}</tbody></table></div>`;
// Sixty rows of four buttons, small enough to be on the screen: far more than a listing says, so the rows are folded.
const rows = Array.from({ length: 60 }, (_, i) => `<tr><td>Customer ${i} Lastname</td>${['Open the profile page', 'Send a payment reminder message', 'Archive this customer record', 'Follow']
  .map(k => `<td><button onclick="this.textContent='Unfollow'">${k} for ${i}${k === 'Follow' ? '' : ' and all of the linked accounts'}</button></td>`).join('')}</tr>`).join('');
const PAGES = {
  native: `<button role="gridcell">Gridcell day</button><button role="none">None role</button><a href="#x" role="listitem">Item link</a><button role="tab">Tab one</button>`,
  picker: picker(22),
  whole: picker(1),
  cut: `<a href="#1" title="Boar Island (Anna Pigeon #19)">Boar Island (Anna Pigeon ...</a><a href="#2" title="The Past Never Ends">The Past…</a><a href="#3" title="Read more about it">More...</a>`,
  titles: `<h2 title="Tooltip text">Orders</h2><a href="#a" title="Opens in a new window">Terms of service</a><button title="Click here">Delete account</button><button title="Close">×</button>
<button title="More options"><span aria-hidden="true">more_vert</span></button><form><input aria-label=Reason><button title="Click here">Delete the project</button></form>`,
  folded: `<style>button{font:8px sans-serif;padding:0;white-space:nowrap}td{padding:0;font-size:8px}</style><table>${rows}</table>`,
  layout: `<table><tr><td>${Array.from({ length: 60 }, (_, i) => `<div>Item number ${i} with several words of content ${'lorem ipsum dolor '.repeat(4)}<button>Remove</button></div>`).join('')}</td></tr></table>
<ul><li>Anvil <button>Buy</button><button>Buy</button></li><li>Bolt <button>Buy</button><button>Buy</button></li></ul>`,
  labels: `<label for=q><svg width=10 height=10></svg></label><input id=q placeholder="Search products"><br><label class=switch><input type=checkbox title="Dark mode"><span></span></label><br>
<label>Country <select><option>Lithuania</option><option>Latvia</option><option>Estonia</option></select></label>`,
  aria: `<span id=lbl>Outer label wrong</span><iframe src="inner" style="width:500px;height:200px"></iframe><div id=h></div><script>h.attachShadow({mode:'open'}).innerHTML='<span id=z>Shadow label</span><input aria-labelledby=z>'</script>`,
  inner: `<span id=lbl>Inner label right</span><input aria-labelledby=lbl>`,
};

let ctx, sw, srv, base, A;
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ref = (tree, re) => {
  const line = tree.split('\n').find(l => re.test(l));
  assert.ok(line, `no line matching ${re} in:\n${tree.slice(0, 3000)}`);
  return line.match(/\[(ref_\d+)\]/)[1];
};
const open = async name => {
  const nav = text(await A.call('navigate', { url: `${base}/${name}` }));
  return { nav, page: ctx.pages().find(p => p.url().endsWith(`/${name}`)) };
};
const tree = async () => text(await A.call('read_page', { full: true }));
// Runs `func` in the tab's isolated world, where the page script is.
const inTab = async (page, func, ...args) => {
  const id = await sw.evaluate(async url => (await chrome.tabs.query({})).find(t => t.url === url).id, page.url());
  const [{ result }] = await sw.evaluate(`chrome.scripting.executeScript({ target: { tabId: ${id} }, args: ${JSON.stringify(args)}, func: ${func.toString()} })`);
  return result;
};

before(async () => {
  srv = http.createServer((q, r) => { const p = PAGES[new URL(q.url, 'http://x').pathname.slice(1)]; r.writeHead(p ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }); r.end(p ? HEAD + p : 'no'); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/listing-review' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
  A = new BrowserClient('listing-review');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

test('a role that is not a control does not hide a native control', async () => {
  const { nav } = await open('native');
  for (const line of ['button "Gridcell day"', 'button "None role"', 'link "Item link"', 'tab "Tab one"']) assert.match(nav, new RegExp(`^${line} \\[ref_\\d+\\]`, 'm'), nav);
});

test('the days of a calendar whose past days are disabled are listed by their date, as when none is', async () => {
  const names = t => [...t.matchAll(/^button "(\d+ December 2026)" \[ref_\d+\]$/gm)].map(m => m[1]);
  const all = names((await open('whole')).nav);
  assert.equal(all.length, 31);
  const { nav, page } = await open('picker');
  assert.deepEqual(names(nav), all.slice(21), nav);
  await A.call('computer', { action: 'left_click', ref: ref(nav, /button "25 December 2026"/) });
  assert.equal(await page.title(), 'day 25');
});

test('a text that the page cut short is said in full by its title', async () => {
  const { nav } = await open('cut');
  for (const n of ['Boar Island (Anna Pigeon #19)', 'The Past Never Ends', 'More...']) assert.ok(nav.includes(`link ${JSON.stringify(n)}`), `${n}\n${nav}`);
});

test('the text of a link, button or heading names it before its title; a glyph or a picture leaves the title', async () => {
  const { nav, page } = await open('titles');
  for (const line of ['heading "Orders"', 'link "Terms of service"', 'button "Delete account"', 'button "Close"', 'button "More options"', 'button "Delete the project"']) {
    assert.match(nav, new RegExp(`^${line} \\[ref_\\d+\\]`, 'm'), nav);
  }
  // The check before an action reads the name of the button that Enter in a field would press.
  const seen = await inTab(page, r => window.__sc.aim(r), ref(nav, /textbox "Reason"/));
  assert.equal(seen.form.submit, 'Delete the project');
});

test('a change in a folded row is said after an action, and read_page does not call the page unchanged', async () => {
  const { nav, page } = await open('folded');
  assert.match(nav, /more rows like these/, 'the rows are folded');
  const found = text(await A.call('find', { query: 'Follow for 20' }));
  const follow = ref(found, /button "Follow for 20"/);
  const out = text(await A.call('computer', { action: 'left_click', ref: follow }));
  assert.match(out, new RegExp(`^~ button "Unfollow" \\[${follow}\\]`, 'm'), out.slice(0, 600));
  assert.doesNotMatch(out, /no new or changed/);
  await A.call('read_page', {});
  await page.evaluate(() => { document.querySelectorAll('tr')[40].querySelector('button').textContent = 'Changed'; });
  assert.doesNotMatch(text(await A.call('read_page', {})), /Unchanged since your last read_page/);
});

test('a row is read once for the controls in it, and a row that is the layout of the page is not read for them', async () => {
  const { page } = await open('layout');
  const nav = await tree();                                              // (the lists are far down: the listing after a navigation has what is near the screen)
  assert.doesNotMatch(nav, /button "Remove" \[ref_\d+\] \(row /, 'a row that is the page\'s layout tells nothing apart');
  assert.equal([...nav.matchAll(/^button "Buy" \[ref_\d+\] \(row "(Anvil|Bolt)[^"]*"\)$/gm)].length, 4, nav);
  const reads = await inTab(page, async () => {
    const d = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'innerText'), reads = new Map();
    Object.defineProperty(HTMLElement.prototype, 'innerText', { configurable: true, get() { if (this.matches('tr,li')) reads.set(this, (reads.get(this) || 0) + 1); return d.get.call(this); } });
    try { await window.__sc.readPage('interactive', 40000, 1e9); } finally { Object.defineProperty(HTMLElement.prototype, 'innerText', d); }
    return [...reads].map(([e, n]) => `${e.tagName} ${n}`);
  });
  assert.deepEqual(reads, ['LI 1', 'LI 1']);
});

test('a label with no words names nothing, and a select is not part of its label', async () => {
  const { nav } = await open('labels');
  assert.match(nav, /^textbox "Search products" \[ref_\d+\]$/m, nav);
  assert.match(nav, /^checkbox "Dark mode" \[ref_\d+\]$/m, nav);
  assert.match(nav, /^combobox "Country" \[ref_\d+\] value="Lithuania"$/m, nav);
});

test('aria-labelledby is looked up where the field is: in its frame or shadow root', async () => {
  const { nav } = await open('aria');
  assert.match(nav, /^textbox "Inner label right" \[ref_\d+\]$/m, nav);
  assert.match(nav, /^textbox "Shadow label" \[ref_\d+\]$/m, nav);
});
