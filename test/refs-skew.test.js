import os from 'node:os';
// A page that was open when the extension was updated still runs the script it was given then, which numbers refs per tab and does not take
// the range of numbers the service worker gives each read. Two tabs of a session can then be given the same number, and a ref that both
// were given must not go to whichever tab is current: it is refused, naming both.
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
  // The extension as it is, with a page script that ignores the numbers it is given (what a page from before this version runs).
  ext = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-old-page-'));
  fs.cpSync(path.resolve(import.meta.dirname, '../extension'), ext, { recursive: true });
  const content = fs.readFileSync(`${ext}/content.js`, 'utf8');
  const old = content.replace('const seed = n => { if (n > nextRef) nextRef = n; };', 'const seed = () => {};');
  assert.notEqual(old, content, 'the page script has no seed to take out');
  fs.writeFileSync(`${ext}/content.js`, old);
  ({ srv, base } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/refs-skew', ext }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await new Promise(r => setTimeout(r, 100));
  A = new BrowserClient('Refs Skew');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); if (ext) fs.rmSync(ext, { recursive: true, force: true }); });

test('a ref that two tabs were given is refused without tabId, naming both, and works with it', async () => {
  const open = async file => {
    const id = Number(text(await A.call('tabs_create', { url: `${base}/${file}` })).match(/tabId=(\d+)/)[1]);
    for (let i = 0; i < 50 && await sw.evaluate(t => chrome.tabs.get(t).then(x => x.status), id) !== 'complete'; i++) await new Promise(r => setTimeout(r, 100));
    return id;
  };
  const t1 = await open('parallel-a.html'), t2 = await open('parallel-b.html');
  const a = text(await A.call('read_page', { tabId: t1 })), b = text(await A.call('read_page', { tabId: t2 }));
  assert.deepEqual(nums(a), nums(b), 'the old page script numbers each tab from 1');
  const archive = ref(a, /button "Archive invoice"/);
  const msg = await fails(A.call('computer', { action: 'left_click', ref: archive }));        // the current tab is the second
  assert.match(msg, new RegExp(`^${archive} was given in tabs ${t2} and ${t1}: pass tabId to say which`), msg);
  assert.equal(await titleOf(t2), 'Page B', 'nothing was clicked');
  assert.match(text(await A.call('computer', { action: 'left_click', ref: archive, tabId: t1 })), /^Clicked button "Archive invoice"\./);
  assert.equal(await titleOf(t1), 'A: archived invoice');
});
