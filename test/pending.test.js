import os from 'node:os';
// A page that draws itself from data is not finished when it has loaded: a reply says when requests are still pending, and an action waits a moment for the ones it started, so that what they
// bring is in its listing. (nvd.nist.gov asks for 208 kB first, which takes 30 s or more; its listing was the header and footer, `find "Advanced"` said nothing on the page matches, and a
// wait of 4 s and of 8 s and a dozen navigations changed nothing: the model had no way to know that the page was waiting.)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-pending`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, srv, base, A;
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const ref = (tree, re) => {
  const line = tree.split('\n').find(l => re.test(l));
  assert.ok(line, `no line matching ${re} in:\n${tree}`);
  return line.match(/\[(ref_\d+)\]/)[1];
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const timed = async p => { const t0 = Date.now(); const r = await p; return [r, Date.now() - t0]; };

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx } = await launch({ scHome: SC_HOME, profile: '.profiles/pending' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
  A = new BrowserClient('pending');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

test('a page that draws from a request that is quick is listed with what it drew; a click that starts a request waits for it', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/pending.html` }));
  assert.match(nav, /^link "Item 1 of 0" \[ref_\d+\]$/m, 'the data of the page is in the first listing');
  assert.doesNotMatch(nav, /Still loading/);
  const [out, ms] = await timed(A.call('computer', { action: 'left_click', ref: ref(nav, /^button "Load more"/) }).then(text));
  assert.match(out, /^\+ link "Item 1 of 3" \[ref_\d+\]$/m, out);
  assert.match(out, /^\+ link "Item 2 of 4" \[ref_\d+\]$/m);
  assert.doesNotMatch(out, /Still loading/);
  assert.ok(ms < 2500, `it waited for the request (0.6 s), not for the cap: ${ms} ms`);
});

test('a request still pending after the wait is said, with its address and age, and the wait is bounded', async () => {
  const [nav, ms] = await timed(A.call('navigate', { url: `${base}/pending.html?slow=6000` }).then(text));
  assert.match(nav, /\(Still loading: 1 request pending, the oldest GET \/delay\/6000\?… for [2-4] s\. What the page draws from it is not here yet: wait, then read_page again\.\)/, nav);
  assert.ok(ms < 4800, `a wait of 2.5 s, not 6: ${ms} ms`);
  assert.match(text(await A.call('find', { query: 'Item 1' })), /^Nothing on the page matches[^]*\(Still loading: 1 request pending/, 'and find says that the page may not have drawn it yet');
  await sleep(4500);
  const later = text(await A.call('read_page', { full: true }));
  assert.match(later, /^link "Item 1 of 0" \[ref_\d+\]$/m, 'once it has come it is listed');
  assert.doesNotMatch(later, /Still loading/);
});

test('a slow request that the page sends after a click is waited for only up to the cap, and a later read says that it is still pending', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/pending.html` }));
  const [out, ms] = await timed(A.call('computer', { action: 'left_click', ref: ref(nav, /^button "Load slowly"/) }).then(text));
  assert.ok(ms < 3800, `${ms} ms`);
  await sleep(1500);
  assert.match(text(await A.call('read_page', {})), /\(Still loading: 1 request pending, the oldest GET \/delay\/6000\?…/);
  assert.doesNotMatch(out, /Item/, 'its rows are not here yet');
  await sleep(3500);
});

test('what a page sends to count its visitors is not waited for, and not told', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/pending.html` }));
  const [out, ms] = await timed(A.call('computer', { action: 'left_click', ref: ref(nav, /^button "Track"/) }).then(text));
  assert.ok(ms < 1500, `${ms} ms`);
  await sleep(2000);
  assert.doesNotMatch(out + text(await A.call('read_page', { full: true })), /Still loading/);
});
