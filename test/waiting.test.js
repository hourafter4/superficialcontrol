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

test('a button that stays disabled is waited for 3 s at most, and the reply says that it may be disabled on purpose', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/delayed.html?stuck` }));
  const [out, ms] = await timed(A.call('computer', { action: 'left_click', ref: ref(nav, /button "Ieškoti"/) }).then(text));
  assert.ok(ms > 2500 && ms < 6000, `${Math.round(ms)} ms`);
  assert.match(out, /still disabled after 3 s: it may be disabled on purpose, or the page may still be working/);
  assert.match(out, /button "Ieškoti" \[ref_\d+\] disabled/, 'and the listing shows it');
});

// A page that disables a control as its answer has nothing to wait for: the listing that follows is the answer. (A step's Next button that is disabled on the next step,
// the last page's Next, a link to the page one is on.) Only a button that submits a form may be a page's start of work.
test('a button that the page disables on purpose is not waited for as if the page were working', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/wizard.html` }));
  const [out, ms] = await timed(A.call('computer', { action: 'left_click', ref: ref(nav, /button "Next"/) }).then(text));
  assert.ok(ms < 2500, `${Math.round(ms)} ms`);
  assert.doesNotMatch(out, /still disabled|may still be working/);
  assert.match(out, /button "Next" \[ref_\d+\] disabled/, 'the listing shows the new state');
  assert.match(out, /Step 2 of 2/);
});

test('a key press says that the page did not scroll or move its focus, and that browser shortcuts do not reach the browser', async () => {
  await A.call('navigate', { url: `${base}/list.html` });
  const shortcut = text(await A.call('computer', { action: 'key', text: 'ctrl+r' }));
  assert.match(shortcut, /^Pressed ctrl\+r\. Page: Catalogue — \S+\nThe page did not scroll and its focus did not move\. Keys go to the page, not to the browser: reload, find, zoom and new tab do nothing here\.\n\nPage now:/);
  const plain = text(await A.call('computer', { action: 'key', text: 'Escape' }));
  assert.match(plain, /^Pressed Escape\. Page: Catalogue — \S+\nThe page did not scroll and its focus did not move\.\n\nPage now:/);
  // one that wrote to the page, moved the focus or scrolled the page did something that can be seen
  const nav = text(await A.call('navigate', { url: `${base}/fields.html` }));
  await A.call('computer', { action: 'left_click', ref: ref(nav, /textbox "Keys"/) });
  assert.doesNotMatch(text(await A.call('computer', { action: 'key', text: 'Down' })), /did not scroll/, 'it wrote to the page');
  assert.doesNotMatch(text(await A.call('computer', { action: 'key', text: 'Tab' })), /did not scroll/, 'the focus moved');
  await A.call('navigate', { url: `${base}/long.html` });
  assert.doesNotMatch(text(await A.call('computer', { action: 'key', text: 'PageDown' })), /did not scroll/, 'the page scrolled');
});

test('a shortcut is told that the browser does not get it, whatever it did to the page', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/fields.html` }));
  await A.call('computer', { action: 'left_click', ref: ref(nav, /textbox "Keys"/) });
  await A.call('computer', { action: 'type', text: 'abc' });
  const out = text(await A.call('computer', { action: 'key', text: 'ctrl+a' }));            // selects the text: that is something
  assert.match(out, /^Pressed ctrl\+a\. Page: .*\nKeys go to the page, not to the browser: reload, find, zoom and new tab do nothing here\./);
  assert.doesNotMatch(out, /did not scroll/);
});

// The listing is of the controls and the messages, and of the text only on a small page: a key that changes what it does not compare is not "nothing changed", and what a
// field says beyond the 60 characters a listing clips it at is not in it at all.
test('a key whose effect the listing does not show is not answered as if nothing had changed', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/keys.html` }));
  const pg = ctx.pages().find(p => p.url().includes('/keys.html'));
  const slide = text(await A.call('computer', { action: 'key', text: 'ArrowRight' }));        // the slide says "Slide 2": its text is not in the listing of a page this big
  assert.doesNotMatch(slide, /Nothing on the page changed/);
  assert.match(slide, /\(other text is not compared: use get_page_text\)/, 'the listing says what it did not compare');
  assert.match(text(await A.call('get_page_text', {})), /Slide 2/, 'it did change');
  await A.call('computer', { action: 'left_click', ref: ref(nav, /textbox "Notes"/) });
  const len = () => pg.evaluate(() => document.getElementById('ta').value.length);
  const before = await len();
  const erased = text(await A.call('computer', { action: 'key', text: 'Backspace' }));      // one character of 334, which the listing clips at 60
  assert.equal(await len(), before - 1, 'the field lost a character');
  assert.doesNotMatch(erased, /Nothing on the page changed|did not scroll/);
  await A.call('computer', { action: 'left_click', ref: ref(nav, /textbox "Search"|searchbox "Search"/) });
  await A.call('computer', { action: 'type', text: 'abc' });
  await A.call('read_page', {});
  const enter = text(await A.call('computer', { action: 'key', text: 'Enter' }));             // the results are written 0.6 s later
  assert.doesNotMatch(enter, /Nothing on the page changed/);
  await new Promise(r => setTimeout(r, 900));
  assert.match(text(await A.call('get_page_text', {})), /results for abc/, 'the key did something');
});
