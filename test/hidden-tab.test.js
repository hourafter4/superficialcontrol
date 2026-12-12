// Agent tabs open in the background, and a tab nobody is looking at draws no frames: its page takes a pointer move only
// at its next frame (seconds later) and a wheel turn not at all until the tab is shown. The browser the tests drive
// counts every page as visible, so these make the extension meet what a hidden tab does: a move acknowledged 4.5 s
// late, a wheel that is never acknowledged, a document that says it is hidden.
import os from 'node:os';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-hidden-tab`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, sw, srv, base, A;
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const ref = (tree, re) => {
  const line = tree.split('\n').find(l => re.test(l));
  assert.ok(line, `no line matching ${re} in:\n${tree}`);
  return line.match(/\[(ref_\d+)\]/)[1];
};
const timed = async p => { const t0 = performance.now(); const r = await p; return [r, performance.now() - t0]; };
const sent = () => sw.evaluate(() => globalThis.sentInput);

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/hidden-tab' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await new Promise(r => setTimeout(r, 100));
  await sw.evaluate(() => {
    const send = chrome.debugger.sendCommand.bind(chrome.debugger);
    globalThis.sentInput = [];
    chrome.debugger.sendCommand = (target, method, params) => {
      const type = method === 'Input.dispatchMouseEvent' ? params.type : null;
      if (type) sentInput.push(type);
      if (type === 'mouseWheel') return new Promise(() => {});                               // never acknowledged
      if (type === 'mouseMoved') return send(target, method, params).then(v => new Promise(r => setTimeout(r, 4500, v)));
      return send(target, method, params);
    };
  });
  A = new BrowserClient('hidden-tab');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

test('a click does not wait for the page to take the pointer move, nor call it busy', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/delta.html` }));
  const [out, ms] = await timed(A.call('computer', { action: 'left_click', ref: ref(nav, /checkbox "Subscribe"/) }));
  assert.ok(ms < 2500, `the click took ${Math.round(ms)} ms`);
  assert.match(text(out), /^Clicked checkbox "Subscribe"\.\n\nPage now:[^\n]*\n~ checkbox "Subscribe" \[ref_\d+\] checked$/);
});

test('in a hidden tab the page is scrolled from inside, since it never takes a wheel turn', async () => {
  await A.call('navigate', { url: `${base}/big.html` });
  const tab = await sw.evaluate(async u => (await chrome.tabs.query({ url: u + '*' }))[0].id, `${base}/big.html`);
  // The extension's scripts run in an isolated world of their own; the page's world keeps saying "visible".
  await sw.evaluate(id => chrome.scripting.executeScript({ target: { tabId: id }, func: () => Object.defineProperty(document, 'visibilityState', { get: () => 'hidden' }) }), tab);
  await sw.evaluate(() => { sentInput.length = 0; });
  const [out, ms] = await timed(A.call('computer', { action: 'scroll', scroll_direction: 'down', scroll_amount: 10 }));
  assert.ok(ms < 2500, `the scroll took ${Math.round(ms)} ms`);
  assert.doesNotMatch(await sent().then(s => s.join()), /mouseWheel/);
  assert.match(text(out), /^Scrolled down\.\n\nPage now: only what's new or changed[\s\S]*link "Item \d+"/);
  assert.ok(await ctx.pages().find(p => p.url().includes('big.html')).evaluate(() => scrollY) >= 900, 'the page did not scroll');
});
