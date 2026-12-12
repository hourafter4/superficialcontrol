import os from 'node:os';
// A page script from before the ranges (the files on disk are older than the service worker that runs, or a page was open when the extension
// was updated) numbers refs per document and does not take the range of numbers the service worker gives each read. Two tabs of a session
// can then be given the same number, and a ref that both were given must not go to whichever tab is current: it is refused, naming both.
// And a page it is injected into is seeded once, so that its numbers do not start from 1 again on every page: a ref of the page before
// would name another element.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const SC_HOME = `${os.tmpdir()}/sc-refs-skew`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, sw, srv, base, A;
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const nums = tree => [...tree.matchAll(/\[ref_(\d+)\]/g)].map(m => Number(m[1]));
const ref = (tree, re) => tree.split('\n').find(l => re.test(l)).match(/\[(ref_\d+)\]/)[1];
const fails = p => p.then(() => 'did not fail', e => e.message);
const titleOf = id => sw.evaluate(i => chrome.tabs.get(i).then(t => t.title), id);

let ext;
before(async () => {
  // The extension as it is, with a page script that ignores the numbers a read and a lookup are given, and does not say that it takes them
  // (what the script of a version before the ranges does).
  ext = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-old-page-'));
  fs.cpSync(path.resolve(import.meta.dirname, '../extension'), ext, { recursive: true });
  const content = fs.readFileSync(`${ext}/content.js`, 'utf8');
  const old = content.replaceAll('seed(floor);', '').replace(', floors: true', '');
  assert.equal(content.split('seed(floor);').length, 3, 'the page script seeds itself in a read and in a lookup');
  assert.notEqual(old, content);
  fs.writeFileSync(`${ext}/content.js`, old);
  ({ srv, base } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/refs-skew', ext }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await new Promise(r => setTimeout(r, 100));
  A = new BrowserClient('Refs Skew');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); if (ext) fs.rmSync(ext, { recursive: true, force: true }); });

const open = async file => {
  const id = Number(text(await A.call('tabs_create', { url: `${base}/${file}` })).match(/tabId=(\d+)/)[1]);
  for (let i = 0; i < 50 && await sw.evaluate(t => chrome.tabs.get(t).then(x => x.status), id) !== 'complete'; i++) await new Promise(r => setTimeout(r, 100));
  return id;
};

test('a ref that two tabs were given is refused without tabId, naming both, and works with it', async () => {
  const t1 = await open('parallel-a.html'), t2 = await open('parallel-b.html');
  await A.call('get_page_text', { tabId: t1 }); await A.call('get_page_text', { tabId: t2 });       // both pages get the script before either is read: both are seeded with 1
  const a = text(await A.call('read_page', { tabId: t1 })), b = text(await A.call('read_page', { tabId: t2 }));
  assert.deepEqual(nums(a), nums(b), 'the old page script numbers each tab from where it was seeded');
  const archive = ref(a, /button "Archive invoice"/);
  const msg = await fails(A.call('computer', { action: 'left_click', ref: archive }));        // the current tab is the second
  assert.match(msg, new RegExp(`^${archive} was given in tabs ${t2} and ${t1}: pass tabId to say which`), msg);
  assert.equal(await titleOf(t2), 'Page B', 'nothing was clicked');
  assert.match(text(await A.call('computer', { action: 'left_click', ref: archive, tabId: t1 })), /^Clicked button "Archive invoice"\./);
  assert.equal(await titleOf(t1), 'A: archived invoice');
});

test('a page the old script is injected into is seeded, so a ref of the page before names nothing on the next', async () => {
  const B = new BrowserClient('Refs Stale');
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
