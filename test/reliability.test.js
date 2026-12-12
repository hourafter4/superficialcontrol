import os from 'node:os';
// Reliability: everything an agent needs is listed, reads wait for pages that are still getting ready, and no wait is unbounded.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-reliability`;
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
const timed = async p => { const t0 = performance.now(); const r = await p; return [r, performance.now() - t0]; };

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx } = await launch({ scHome: SC_HOME, profile: '.profiles/reliability' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await new Promise(r => setTimeout(r, 100));
  A = new BrowserClient('reliability');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

test('menu items with radio and checkbox roles, and tree items, are listed with their state', async () => {
  await A.call('navigate', { url: `${base}/menu.html` });
  const tree = text(await A.call('read_page', {}));
  assert.match(tree, /menuitemradio "Managed publishing on" \[ref_\d+\] checked/);
  assert.match(tree, /menuitemradio "Managed publishing off" \[ref_\d+\]$/m);
  assert.match(tree, /menuitemcheckbox "Email me" \[ref_\d+\] checked/);
  assert.match(tree, /treeitem "Releases" \[ref_\d+\] expanded=false/);
});

test('a page that shows a static splash first is read once its controls appear', async () => {
  const out = text(await A.call('navigate', { url: `${base}/splash.html` }));
  assert.match(out, /Page now:[\s\S]*button "Publish"/);
  assert.match(text(await A.call('read_page', {})), /button "Settings"/);
});

test('a page with nothing to list is given a few seconds, not more', async () => {
  await A.call('navigate', { url: `${base}/splash.html?ms=60000` });
  const [r, ms] = await timed(A.call('read_page', {}));
  assert.match(text(r), /no interactive elements found/);
  assert.ok(ms < 4500, `read took ${Math.round(ms)} ms`);
});

test('a read waits for a panel that animates open, so a click on its items lands', async () => {
  await A.call('navigate', { url: `${base}/anim.html` });
  const out = text(await A.call('computer', { action: 'left_click', ref: ref(text(await A.call('read_page', {})), /button "Open panel"/) }));
  assert.match(out, /Page now:[\s\S]*button "Beta"/);
  await A.call('computer', { action: 'left_click', ref: ref(out, /button "Beta"/) });
  assert.match(text(await A.call('get_page_text', {})), /Picked Beta/);
});

test('an endless animation (a spinner) does not hold up a read', async () => {
  await A.call('navigate', { url: `${base}/anim.html` });
  await new Promise(r => setTimeout(r, 1600));                    // past the wait that follows a navigation
  const [, ms] = await timed(A.call('read_page', {}));
  assert.ok(ms < 500, `read took ${Math.round(ms)} ms`);
});

// Last: the frozen page keeps its renderer busy for 25 s.
test('a frozen page fails a read with a clear error instead of hanging', async () => {
  await A.call('navigate', { url: `${base}/freeze.html` });
  const [click, clickMs] = await timed(A.call('computer', { action: 'left_click', ref: ref(text(await A.call('read_page', {})), /button "Freeze"/) }));
  assert.ok(clickMs < 5000, `the click took ${Math.round(clickMs)} ms to return`);
  assert.match(text(click), /Clicked button "Freeze"\.[\s\S]*The page has not taken the input after 3 s/);
  assert.doesNotMatch(text(click), /Page now/);
  const t0 = performance.now();
  await assert.rejects(A.call('read_page', {}), /the page did not answer within 15 s \(it may be frozen, busy or behind a dialog\)/);
  assert.ok(performance.now() - t0 < 16500, `the read failed after ${Math.round(performance.now() - t0)} ms`);
});
