import os from 'node:os';
import http from 'node:http';
// The built-in agent's overlay is "thinking" between its calls (see thinking.test.js) and goes after a minute with no call. When its run is over (it
// answered, it failed, or the user pressed Stop) it makes no more calls, so the panel tells the worker and the overlay goes at once, as a session's does
// when it ends. A pause is the user's, and stays.
// Same setup as ask.test.js: the panel opens as a tab with ?tab=<id> and a mock model plays the agent.
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-panel-end`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch, EXT_ID } = await import('./launch.js');
const { serve } = await import('./server.js');
const { mockLLM } = await import('./mockllm.js');

const TASK = 'Sign up as Ada on the Team plan with news';
let ctx, sw, srv, base, llm, slow, page, tabId;
const opened = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
before(async () => {
  ({ srv, base } = await serve());
  llm = await mockLLM();
  slow = await mockLLM({ msPerChunk: 150 });           // slow enough to stop, or pause, in the middle of a reply
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/panel-end' }));
  page = await ctx.newPage();                          // the tab the panel acts on
  await page.goto(`${base}/form.html`);
  tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, `${base}/form.html`);
});
afterEach(async () => { for (const p of opened.splice(0)) await p.close().catch(() => {}); });
after(async () => { await ctx?.close(); srv?.close(); llm?.srv.close(); slow?.srv.close(); });

const useModel = url => sw.evaluate(u => chrome.storage.local.set({ provider: 'openai', baseUrl: u, model: 'mock-agent' }), url);
async function openPanel(model) {                      // (the panel reads its model when it opens)
  await useModel(model);
  await page.goto(`${base}/form.html`);
  const p = await ctx.newPage();
  opened.push(p);
  await p.setViewportSize({ width: 360, height: 720 });
  await p.goto(`chrome-extension://${EXT_ID}/sidepanel.html?tab=${tabId}`);
  await p.click('#viewAsk');
  await p.waitForFunction(() => document.getElementById('modelTag').textContent);
  return p;
}
async function until(probe, what, ms = 2000) {
  const t0 = Date.now();
  for (;;) {
    const v = await probe();
    if (v) return v;
    if (Date.now() - t0 > ms) assert.fail(`${what}: not there after ${ms} ms`);
    await sleep(50);
  }
}
// What the agent's overlay in the tab shows (it is in a closed shadow root, which the extension's own script world can see into).
const overlay = async () => (await sw.evaluate(id => chrome.scripting.executeScript({ target: { tabId: id }, func: () => {
  for (const host of document.documentElement.children) {
    const sh = chrome.dom.openOrClosedShadowRoot(host), root = sh?.querySelector('.root');
    if (root) return { classes: [...root.classList], button: sh.querySelector('.pz').textContent };
  }
} }), tabId))[0].result;
const up = async () => !!(await overlay())?.classes.includes('on');
const run = async panel => { await panel.fill('#task', TASK); await panel.click('#go'); };

test('when the run answers, the overlay on its tab goes at once, not after the idle minute', async () => {
  const panel = await openPanel(slow.base);              // (a fast model is done in a second: too soon to look at the overlay while it works)
  await run(panel);
  await panel.locator('.act.ok').first().waitFor({ timeout: 20000 });
  assert.equal(await up(), true, 'it is up while the agent works');
  await panel.locator('.answer').waitFor({ timeout: 60000 });
  await until(async () => !(await up()), 'the overlay to go once the agent had answered');
});

test('when the user stops the run, the overlay goes at once', async () => {
  const panel = await openPanel(slow.base);
  await run(panel);
  await panel.locator('.step').waitFor({ timeout: 20000 });
  assert.equal(await up(), true, 'it is up (calm) while the model writes its reply');
  await panel.click('#stop');
  await panel.locator('.stopped').waitFor({ timeout: 20000 });
  await until(async () => !(await up()), 'the overlay to go once the run was stopped');
});

test('when the run fails, the overlay goes at once', async () => {
  const dying = http.createServer((req, res) => {       // takes a moment to answer, so that there is a time when the agent has read the page and waits on the model
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    setTimeout(() => { res.writeHead(500, cors); res.end('the model fell over'); }, 1500);
  });
  await new Promise(r => dying.listen(0, '127.0.0.1', r));
  try {
    const panel = await openPanel(`http://127.0.0.1:${dying.address().port}/v1`);
    await run(panel);
    await panel.locator('.step').waitFor({ timeout: 20000 });
    assert.equal(await up(), true, 'it is up while the agent waits on the model');
    await panel.locator('.error').waitFor({ timeout: 20000 });
    assert.match(await panel.locator('.error').innerText(), /the model fell over/);
    await until(async () => !(await up()), 'the overlay to go once the run had failed');
  } finally { dying.close(); }
});

test('a pause is the user\'s: the end of the run leaves the paused pill where it is, and Resume lets it go', async () => {
  const panel = await openPanel(slow.base);
  await run(panel);
  await panel.locator('.step').waitFor({ timeout: 20000 });
  await panel.evaluate(() => chrome.runtime.sendMessage({ sc: 'session-pause', id: 'panel', pause: true }));      // the pause button of its card in the Agents view
  await until(async () => (await overlay())?.button === 'Resume', 'the pill to say Resume');
  await panel.click('#stop');
  await panel.locator('.stopped').waitFor({ timeout: 20000 });
  await sleep(1500);
  assert.deepEqual([await up(), (await overlay()).button], [true, 'Resume'], 'the run is over, the pause is not');
  await panel.evaluate(() => chrome.runtime.sendMessage({ sc: 'session-pause', id: 'panel', pause: false }));
  await until(async () => !(await up()), 'the pill to go after the Resume', 6000);
  const next = await openPanel(llm.base);                // and the next run is not held back by it
  await run(next);
  await next.locator('.answer').waitFor({ timeout: 30000 });
});
