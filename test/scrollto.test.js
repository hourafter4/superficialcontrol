import os from 'node:os';
// Scroll to text: computer {action: "scroll", to_text} scrolls until the text is on screen, in the page or in the box of its own
// that holds the list, in a tab nobody is looking at as well, and gives up after 20 screens saying so.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-scrollto`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, sw, srv, base, A;
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const timed = async p => { const t0 = performance.now(); const r = await p; return [r, performance.now() - t0]; };
const seek = to_text => A.call('computer', { action: 'scroll', to_text });
const pageOf = part => ctx.pages().find(p => p.url().includes(part));
const open = async (file, part = file) => { await A.call('navigate', { url: `${base}/${file}` }); return pageOf(part); };
// Is the element of this tag with exactly this text in view?
const inView = (page, tag, words) => page.evaluate(([tag, words]) => {
  const e = [...document.querySelectorAll(tag)].find(x => x.textContent === words);
  const b = e?.getBoundingClientRect();
  return !!b && b.top >= 0 && b.bottom <= innerHeight;
}, [tag, words]);

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/scrollto' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await new Promise(r => setTimeout(r, 100));
  A = new BrowserClient('scrollto');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

test('scrolls a virtualized page until the row is drawn and on screen, and the reply lists it', async () => {
  const page = await open('virtual.html');
  const [out, ms] = await timed(seek('Row 237'));
  assert.match(text(out), /^Scrolled \d+ screens down to "Row 237"\./);
  assert.match(text(out), /link "Row 237" \[ref_\d+\]/, 'the row is listed');
  assert.ok(await inView(page, 'a', 'Row 237'), 'the row is not in view');
  assert.ok(ms < 8000, `took ${Math.round(ms)} ms`);
});

test('text that is on screen already is not scrolled to', async () => {
  const page = await open('virtual.html');
  assert.match(text(await seek('Row 3')), /^"Row 3" is already on screen\./);
  assert.equal(await page.evaluate(() => scrollY), 0);
});

test('scrolls the box of its own that holds the list when the page does not scroll', async () => {
  const page = await open('panel.html');
  const out = text(await seek('Item 120'));
  assert.match(out, /^Scrolled \d+ screens down to "Item 120"\./);
  assert.match(out, /link "Item 120" \[ref_\d+\]/);
  assert.ok(await page.evaluate(() => document.getElementById('box').scrollTop) > 4000);
  assert.equal(await page.evaluate(() => scrollY), 0, 'the page itself did not move');
});

test('text that is in the page but far away is scrolled to in one go, however far it is', async () => {
  const page = await open('long.html');
  const [out, ms] = await timed(seek('Section 70'));
  assert.match(text(out), /^Scrolled to "Section 70"\./);
  assert.match(text(out), /heading "Section 70" \[ref_\d+\] level=2/);
  assert.ok(await inView(page, 'h2', 'Section 70'), 'the heading is not in view');
  assert.ok(await page.evaluate(() => scrollY) > 20000, 'further than 20 screens would take it');
  assert.ok(ms < 3000, `took ${Math.round(ms)} ms`);
});

test('scrolling up looks for the text above', async () => {
  const page = await open('long.html');
  await seek('Section 70');
  assert.match(text(await A.call('computer', { action: 'scroll', to_text: 'Section 60', scroll_direction: 'up' })), /^Scrolled to "Section 60"\./);
  assert.ok(await inView(page, 'h2', 'Section 60'), 'the heading is not in view');
});

test('gives up after 20 screens and says so, leaving the page where it got to', async () => {
  const page = await open('long.html');
  const [out, ms] = await timed(seek('Nowhere to be found'));
  assert.match(text(out), /^"Nowhere to be found" not found after 20 screens/);
  assert.match(text(out), /Page now:/, 'what is in view now is listed');
  const y = await page.evaluate(() => scrollY);
  assert.ok(y > 10000 && y < 16000, `scrollY ${y}`);
  assert.ok(ms < 10000, `took ${Math.round(ms)} ms`);
});

test('says when it has reached the end of the page', async () => {
  await open('many.html');
  const [out, ms] = await timed(seek('Nowhere to be found'));
  assert.match(text(out), /^"Nowhere to be found" not found after 0 screens: that is the end of the page\./);
  assert.ok(ms < 3000, `took ${Math.round(ms)} ms`);
});

// A tab nobody is looking at draws no frames, so its page gets no scroll events from scrolling (they are sent at the next frame) and a
// virtualized list stays empty. This page draws its rows only for scroll events a script sends, as a hidden tab's page would see them.
test('works in a tab nobody is looking at: no wheel is sent, and the scroll events the page waits for are sent by hand', async () => {
  await open('virtual.html?hidden', 'virtual.html');
  const id = await sw.evaluate(async u => (await chrome.tabs.query({ url: u + '*' }))[0].id, `${base}/virtual.html`);
  await sw.evaluate(tabId => chrome.scripting.executeScript({ target: { tabId }, func: () => Object.defineProperty(document, 'visibilityState', { get: () => 'hidden' }) }), id);
  await sw.evaluate(() => {
    const send = chrome.debugger.sendCommand.bind(chrome.debugger);
    globalThis.sentInput = [];
    globalThis.realSend = send;
    chrome.debugger.sendCommand = (target, method, params) => { if (method === 'Input.dispatchMouseEvent') sentInput.push(params.type); return send(target, method, params); };
  });
  try {
    const out = text(await seek('Row 237'));
    assert.match(out, /^Scrolled \d+ screens down to "Row 237"\./);
    assert.match(out, /link "Row 237" \[ref_\d+\]/);
    assert.doesNotMatch(await sw.evaluate(() => sentInput.join()), /mouseWheel/);
  } finally {
    await sw.evaluate(() => { if (globalThis.realSend) chrome.debugger.sendCommand = globalThis.realSend; });
  }
});
