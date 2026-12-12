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

test('controls that a page shows by changing an attribute are read as soon as they appear', async () => {
  const [out, ms] = await timed(A.call('navigate', { url: `${base}/reveal.html` }));
  assert.match(text(out), /Page now:[\s\S]*button "Publish"/);
  assert.ok(ms < 2200, `navigate took ${Math.round(ms)} ms`);                      // not after the 3 s a page with nothing to list gets
});

test('an animation tied to the scroll position does not hold up a read', async () => {
  await A.call('navigate', { url: `${base}/scrolltimeline.html` });
  await new Promise(r => setTimeout(r, 1700));                    // past the wait that follows a navigation
  const [, ms] = await timed(A.call('read_page', {}));
  assert.ok(ms < 500, `read took ${Math.round(ms)} ms`);
});

test('when the page cannot be listed after an action, the result says why', async () => {
  const out = text(await A.call('navigate', { url: 'about:blank' }));           // a page the extension may not read
  assert.match(out, /^Navigated\./);
  assert.match(out, /\(The page could not be listed after that: .+\)$/);
});

test('the items of a tree inside a tree item are listed', async () => {
  await A.call('navigate', { url: `${base}/tree.html` });
  const tree = text(await A.call('read_page', {}));
  assert.match(tree, /treeitem "index\.js" \[ref_\d+\]/);
  assert.match(tree, /treeitem "util\.js" \[ref_\d+\]/);
  assert.match(tree, /treeitem "README\.md" \[ref_\d+\]/);
});

// A click by coordinates looks up what it hits in the page, which a busy page answers late: the lookup is short, and the click goes on without it.
test('a click by coordinates on a frozen page does not wait for the page to name what it hit', async () => {
  const B = new BrowserClient('reliability-hit');
  try {
    await B.call('navigate', { url: `${base}/freeze.html` });
    await B.call('computer', { action: 'left_click', ref: ref(text(await B.call('read_page', {})), /button "Freeze"/) });
    const [click, ms] = await timed(B.call('computer', { action: 'left_click', coordinate: [700, 600] }));
    assert.match(text(click), /^Clicked \(700, 600\)\./);
    assert.ok(ms < 9000, `the click took ${Math.round(ms)} ms (the two inputs wait 3 s each)`);
  } finally { B.close(); }
});

// Last: the frozen page keeps its renderer busy for 25 s.
test('a frozen page fails a read, a screenshot and a navigation with a clear error instead of hanging', async () => {
  await A.call('navigate', { url: `${base}/freeze.html` });
  const [click, clickMs] = await timed(A.call('computer', { action: 'left_click', ref: ref(text(await A.call('read_page', {})), /button "Freeze"/) }));
  assert.ok(clickMs < 5000, `the click took ${Math.round(clickMs)} ms to return`);
  assert.match(text(click), /Clicked button "Freeze"\.[\s\S]*The page has not taken the input after 3 s/);
  assert.doesNotMatch(text(click), /Page now/);
  const t0 = performance.now();
  const results = await Promise.allSettled([A.call('read_page', {}), A.call('computer', { action: 'screenshot' }), A.call('navigate', { url: `${base}/form.html` })]);
  for (const [i, r] of results.entries()) {
    const what = ['read_page', 'screenshot', 'navigate'][i];
    assert.equal(r.status, 'rejected', `${what} returned: ${JSON.stringify(r.value)?.slice(0, 200)}`);
    assert.match(r.reason.message, /the page did not answer within 15 s \(it may be frozen, busy or behind a dialog\)/, what);
  }
  assert.ok(performance.now() - t0 < 18000, `the calls failed after ${Math.round(performance.now() - t0)} ms`);
});
