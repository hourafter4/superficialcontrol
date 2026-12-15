import os from 'node:os';
// A page script from before the ranges (the files on disk are older than the service worker that runs) ignores the numbers a read and a
// lookup are given, and does not say that it takes them. The service worker seeds it once, when it injects it, from a range of its own: so
// that its numbers do not start from 1 again on every page (a ref of the page before would name another element), and are not those of the
// other tab it was injected into in the same turn (a stale ref of one would name an element of the other).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const SC_HOME = `${os.tmpdir()}/sc-refs-stale`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, sw, srv, base, A, ext;
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const nums = tree => [...tree.matchAll(/\[ref_(\d+)\]/g)].map(m => Number(m[1]));
const ref = (tree, re) => tree.split('\n').find(l => re.test(l)).match(/\[(ref_\d+)\]/)[1];
const fails = p => p.then(() => 'did not fail', e => e.message);
const titleOf = id => sw.evaluate(i => chrome.tabs.get(i).then(t => t.title), id);

before(async () => {
  // The extension as it is, with a page script that keeps its seed but ignores the numbers a read and a lookup are given, and does not say
  // that it takes them (what the script of a version before the ranges does).
  ext = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-stale-page-'));
  fs.cpSync(path.resolve(import.meta.dirname, '../extension'), ext, { recursive: true });
  const content = fs.readFileSync(`${ext}/content.js`, 'utf8');
  const old = content.replaceAll('seed(floor);', '').replace(', floors: true', '');
  assert.equal(content.split('seed(floor);').length, 4, 'the page script seeds itself in a read, a find and a lookup');
  assert.ok(content.includes(', floors: true'), 'the page script says that it takes the numbers');
  fs.writeFileSync(`${ext}/content.js`, old);
  ({ srv, base } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/refs-stale', ext }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await new Promise(r => setTimeout(r, 100));
  A = new BrowserClient('Refs Stale');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); if (ext) fs.rmSync(ext, { recursive: true, force: true }); });

const open = async file => {
  const id = Number(text(await A.call('tabs_create', { url: `${base}/${file}` })).match(/tabId=(\d+)/)[1]);
  for (let i = 0; i < 50 && await sw.evaluate(t => chrome.tabs.get(t).then(x => x.status), id) !== 'complete'; i++) await new Promise(r => setTimeout(r, 100));
  return id;
};

test('a page the old script is injected into is seeded, so a ref of the page before names nothing on the next', async () => {
  const B = new BrowserClient('Refs Stale Navigate');
  try {
    const first = text(await B.call('navigate', { url: `${base}/parallel-a.html` }));
    const archive = ref(first, /button "Archive invoice"/);
    const second = text(await B.call('navigate', { url: `${base}/parallel-b.html` }));
    assert.ok(Math.min(...nums(second)) > Math.max(...nums(first)), `the first page listed ${nums(first)}, the next ${nums(second)}`);
    const id = Number(text(await B.call('tabs_context', {})).match(/tabId=(\d+)/)[1]);
    assert.match(await fails(B.call('computer', { action: 'left_click', ref: archive })), new RegExp(`^${archive} is stale or not found`));
    assert.equal(await titleOf(id), 'Page B', 'nothing was clicked');
  } finally { B.close(); }
});

// Two tabs read in one turn are injected in one turn. Seeded with the session's next number, both were given the same one and numbered alike;
// the guard refuses a ref that both hold, but it drops a tab's numbers when the tab navigates, and the stale ref of that tab then named an
// element of the other.
test('two tabs injected in the same turn are numbered apart: a stale ref of one clicks nothing in the other, though the first tab has navigated', async () => {
  const t1 = await open('parallel-a.html'), t2 = await open('parallel-b.html');
  const [a, b] = (await Promise.all([A.call('read_page', { tabId: t1 }), A.call('read_page', { tabId: t2 })])).map(text);
  assert.deepEqual(nums(a).filter(n => nums(b).includes(n)), [], `tab ${t1} listed ${nums(a)}, tab ${t2} ${nums(b)}`);
  const archive = ref(a, /button "Archive invoice"/);
  await A.call('navigate', { url: `${base}/form.html`, tabId: t1 });          // the first tab leaves its page: what it was given is not its own any more
  await A.call('get_page_text', { tabId: t2 });                                // the second is the current tab
  assert.match(await fails(A.call('computer', { action: 'left_click', ref: archive })), /is stale or not found/);
  assert.equal(await titleOf(t2), 'Page B', 'nothing was clicked');
});
