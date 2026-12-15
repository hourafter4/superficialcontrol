import os from 'node:os';
// Replies that read like success. A click on a button that the page disables while it works (cvbankas.lt cancels the submit, disables "Ieškoti" and sends the form 0.65 s
// later) used to be answered with the old page and `~ button disabled`, and the model read the page again to see whether anything had happened; and `Pressed ctrl+r` was
// answered as if it had reloaded the page.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-waiting`;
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
  ({ ctx } = await launch({ scHome: SC_HOME, profile: '.profiles/waiting' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await new Promise(r => setTimeout(r, 100));
  A = new BrowserClient('waiting');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

test('a click on a button that the page disables while it works waits for the page that follows, and lists it', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/delayed.html` }));
  const out = text(await A.call('computer', { action: 'left_click', ref: ref(nav, /button "Ieškoti"/) }));
  assert.match(out, /^Clicked button "Ieškoti"\. Page changed: Account created — \S+\/result\.html\?q=python/);
  assert.match(out, /Page now:\nAccount created — .*\nheading "Account created"/);
  assert.doesNotMatch(out, /disabled/);
  // a control that was disabled before the click is not waited for
  const fields = text(await A.call('navigate', { url: `${base}/fields.html` }));
  const [again, ms] = await timed(A.call('computer', { action: 'left_click', ref: ref(fields, /combobox "Frequency/) }).then(text));
  assert.ok(ms < 3000, `${Math.round(ms)} ms`);
  assert.doesNotMatch(again, /still disabled/);
});

test('a page that answers in place is waited for until its button is back, and the answer is in the reply', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/delayed.html?spa` }));
  const out = text(await A.call('computer', { action: 'left_click', ref: ref(nav, /button "Ieškoti"/) }));
  assert.match(out, /3 results for python/);
  assert.doesNotMatch(out, /disabled/);
});

test('a button that stays disabled is waited for 5 s at most, and the reply says so', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/delayed.html?stuck` }));
  const [out, ms] = await timed(A.call('computer', { action: 'left_click', ref: ref(nav, /button "Ieškoti"/) }).then(text));
  assert.ok(ms > 4500 && ms < 9000, `${Math.round(ms)} ms`);
  assert.match(out, /still disabled after 5 s: the page may still be working/);
  assert.match(out, /button "Ieškoti" \[ref_\d+\] disabled/, 'and the listing shows it');
});

test('a key press says when nothing on the page changed, and that browser shortcuts do not reach the browser', async () => {
  await A.call('navigate', { url: `${base}/list.html` });
  const shortcut = text(await A.call('computer', { action: 'key', text: 'ctrl+r' }));
  assert.match(shortcut, /^Pressed ctrl\+r\. Page: Catalogue — \S+\nNothing on the page changed\. Keys go to the page, not to the browser: reload, find, zoom and new tab do nothing here\.\n\nPage now:/);
  const plain = text(await A.call('computer', { action: 'key', text: 'Escape' }));
  assert.match(plain, /^Pressed Escape\. Page: Catalogue — \S+\nNothing on the page changed\.\n\nPage now:/);
  // one that wrote to the page, moved the focus or scrolled the page did something that can be seen
  const nav = text(await A.call('navigate', { url: `${base}/fields.html` }));
  await A.call('computer', { action: 'left_click', ref: ref(nav, /textbox "Keys"/) });
  assert.doesNotMatch(text(await A.call('computer', { action: 'key', text: 'Down' })), /Nothing on the page changed/, 'it wrote to the page');
  assert.doesNotMatch(text(await A.call('computer', { action: 'key', text: 'Tab' })), /Nothing on the page changed/, 'the focus moved');
  await A.call('navigate', { url: `${base}/long.html` });
  assert.doesNotMatch(text(await A.call('computer', { action: 'key', text: 'PageDown' })), /Nothing on the page changed/, 'the page scrolled');
});
