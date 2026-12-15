// The Agents view is pushed by the service worker over a "status" port, not polled.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const SC_HOME = `${os.tmpdir()}/sc-status-push`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch, EXT_ID } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const panelUrl = `chrome-extension://${EXT_ID}/sidepanel.html`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Polls from the test process, not with a timer in the page: a tab in the background can get its timers throttled.
// Returns how long it took.
async function within(ms, what, probe) {
  const t0 = Date.now();
  while (!(await probe())) {
    if (Date.now() - t0 > ms) assert.fail(`${what}: not there ${ms} ms later`);
    await sleep(10);
  }
  return Date.now() - t0;
}
// The card the panel shows for an agent: its state, text, what it is doing, number of actions and first tab title (null when there is none).
const look = (page, name) => page.evaluate(n => {
  const c = [...document.querySelectorAll('.sess')].find(x => x.textContent.includes(n));
  return c && { state: c.classList[1], text: c.textContent, activity: c.querySelector('.activity')?.textContent, actions: Number(/(\d+) actions?/.exec(c.querySelector('.meta')?.textContent)?.[1]), tab: c.querySelector('.tab .title')?.textContent };
}, name);
const bridgeText = page => page.evaluate(() => document.getElementById('bridgeText').textContent);

// What a service worker from before the status port does with it: nothing. It still answers {sc:'bridge'}.
const OLD_SW = `
let asked = 0;
chrome.runtime.onConnect.addListener(() => {});
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.sc !== 'bridge') return;
  reply({ connected: true, error: null, agents: ['Old SW #' + ++asked], sessions: [] });
  return true;
});`;

describe('against a service worker that predates the status port', () => {
  let ctx, dir;
  before(async () => {
    dir = fs.mkdtempSync(`${os.tmpdir()}/sc-old-sw-`);
    fs.cpSync(path.join(root, 'extension'), dir, { recursive: true });       // the new panel files next to the old worker
    fs.writeFileSync(path.join(dir, 'sw.js'), OLD_SW);
    ({ ctx } = await launch({ profile: '.profiles/status-push-old', ext: dir }));
  });
  after(async () => { await ctx?.close(); if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

  test('the panel waits 1.5 s for a snapshot, then polls once a second', async () => {
    const page = await ctx.newPage();
    const t0 = Date.now();
    await page.goto(panelUrl);
    await within(5000, 'the first answer', async () => /Old SW/.test(await bridgeText(page)));
    const first = Date.now() - t0;
    assert.ok(first >= 1400, `it asked after ${first} ms`);
    await within(4000, 'two more polls', async () => /Old SW #3/.test(await bridgeText(page)));
  });
});

describe('the panel against the current service worker', () => {
  let ctx, sw, srv, base, A, panel, spy;
  const actions = async () => (await look(panel, 'Claude Code'))?.actions;
  const state = async name => (await look(panel, name))?.state;

  before(async () => {
    ({ srv, base } = await serve());
    ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/status-push' }));
    for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
    for (const p of ctx.pages()) if (p.url().includes('welcome.html')) await p.close();     // it watches the status too
    A = new BrowserClient('Claude Code');
  });
  after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

  test('no snapshot is built while no page is watching', async () => {
    await A.call('navigate', { url: `${base}/form.html` });
    await sleep(1200);                                           // the new tab's own bookkeeping is done
    // Each snapshot looks up every tab of every agent, so count the worker's tabs.get calls for the same four actions.
    await sw.evaluate(() => { self.gets = 0; const get = chrome.tabs.get.bind(chrome.tabs); chrome.tabs.get = (...a) => { self.gets++; return get(...a); }; });
    const work = async () => {
      const before = await sw.evaluate(() => self.gets);
      for (let i = 0; i < 4; i++) await A.call('read_page', {});
      await sleep(300);
      return (await sw.evaluate(() => self.gets)) - before;
    };
    const alone = await work();
    const watcher = await ctx.newPage();
    await watcher.goto(`chrome-extension://${EXT_ID}/welcome.html`);
    assert.ok(await work() > alone, 'with a page watching, the worker looks the tabs up for its snapshots');
    await watcher.close();
    await sleep(300);
    assert.equal(await work(), alone, 'and stops when the page is gone');
  });

  test('the card shows each action within 400 ms of the call returning, three times in a row, with no polling', async t => {
    panel = await ctx.newPage();
    await panel.goto(panelUrl);
    await within(3000, 'the card', async () => (await actions()) > 0);
    await sw.evaluate(() => { self.asked = 0; chrome.runtime.onMessage.addListener(m => { if (m?.sc === 'bridge') self.asked++; }); });
    const took = [];
    for (let i = 0; i < 3; i++) {
      const n = await actions();
      await A.call('read_page', {});
      took.push(await within(400, `action ${n + 1} on the card`, async () => (await actions()) === n + 1));
    }
    t.diagnostic(`the card caught up ${took.join(', ')} ms after the call returned`);
    await sleep(2500);
    assert.equal(await sw.evaluate(() => self.asked), 0, 'the panel never asked the worker for the status');
  });

  test('a burst of actions makes at most one snapshot per 100 ms, and the last one is current', async t => {
    spy = await ctx.newPage();                                   // holds a port of its own and records what arrives
    await spy.goto(`chrome-extension://${EXT_ID}/welcome.html`);
    await spy.evaluate(() => {
      window.snaps = [];
      chrome.runtime.connect({ name: 'status' }).onMessage.addListener(s => window.snaps.push({ at: performance.now(), s }));
    });
    await sleep(400);                                            // the first snapshots have been sent
    // Twenty quick actions, which fit in one 100 ms window, and ten slower ones, which run through several.
    for (const [tool, times] of [['tabs_context', 20], ['read_page', 10]]) {
      const n = await actions();
      await spy.evaluate(() => { window.snaps.length = 0; });
      const t0 = Date.now();
      for (let i = 0; i < times; i++) await A.call(tool, {});
      const burst = Date.now() - t0;
      await within(500, 'the last action on the card', async () => (await actions()) === n + times);
      await sleep(250);
      const snaps = await spy.evaluate(() => window.snaps);
      t.diagnostic(`${times} ${tool} in ${burst} ms made ${snaps.length} snapshots`);
      assert.ok(snaps.length >= 1 && snaps.length <= Math.floor(burst / 100) + 2, `${snaps.length} snapshots in ${burst} ms`);
      for (let i = 1; i < snaps.length; i++) assert.ok(snaps[i].at - snaps[i - 1].at >= 60, `snapshots ${i - 1} and ${i} came ${snaps[i].at - snaps[i - 1].at} ms apart`);
      assert.equal(snaps.at(-1).s.sessions.find(s => s.label === 'Claude Code').actions, n + times);
    }
  });

  test('the welcome page follows the bridge through the same port', async () => {
    const text = () => spy.evaluate(() => document.getElementById('statusText').textContent);
    await within(1000, 'the welcome page to show the agent', async () => /^Connected\. In use by Claude Code/.test(await text()));
    assert.equal(await spy.locator('#mainIntro').isVisible(), true, 'the user\'s own Chrome gets the setup steps');
    assert.equal(await spy.locator('#agentIntro').isVisible(), false);
  });

  test('the {sc:"bridge"} message still answers, with what the port pushes', async () => {
    await sleep(300);
    const [pushed, asked] = await spy.evaluate(async () => [window.snaps.at(-1).s, await chrome.runtime.sendMessage({ sc: 'bridge' })]);
    assert.ok(asked.connected && asked.sessions.some(s => s.label === 'Claude Code'));
    assert.deepEqual(asked, pushed);
  });

  test('pause and resume from another page reach the card, without the panel asking again', async () => {
    const { id } = (await spy.evaluate(() => window.snaps.at(-1).s)).sessions.find(s => s.label === 'Claude Code');
    await spy.evaluate(i => chrome.runtime.sendMessage({ sc: 'session-pause', id: i, pause: true }), id);
    await within(400, 'Paused on the card', async () => (await state('Claude Code')) === 'paused');
    await spy.evaluate(i => chrome.runtime.sendMessage({ sc: 'session-pause', id: i, pause: false }), id);
    await within(400, 'Idle on the card', async () => (await state('Claude Code')) === 'idle');
  });

  test('request_user shows as Waiting for you at once, and clears at once when answered', async () => {
    const pending = A.call('request_user', { reason: 'Sign in to the test site', timeout_s: 20 });
    await within(500, 'Waiting for you on the card', async () => (await state('Claude Code')) === 'waiting');
    const c = await look(panel, 'Claude Code');
    assert.equal(c.activity, 'Sign in to the test site', 'the activity line gives the reason alone');
    assert.equal(c.text.match(/Waiting for you/g)?.length, 1, 'and "Waiting for you" is said once, by the badge');
    await A.call('request_user', { user_done: true });
    await pending;
    await within(400, 'Idle on the card', async () => (await state('Claude Code')) === 'idle');
  });

  test('what an action is doing shows on the card while it runs', async () => {
    const B = new BrowserClient('Cursor');
    try {
      await B.call('tabs_create', { url: `${base}/form.html` });
      await sleep(300);
      // The first action on a tab waits for the debugger to attach, so it names itself well after it started.
      const waiting = B.call('computer', { action: 'wait', duration: 1.5 });
      await within(400, 'the action on the card', async () => { const c = await look(panel, 'Cursor'); return c?.state === 'working' && c.activity === 'Waiting'; });
      await waiting;
    } finally { B.close(); }
  });

  test('a page renaming itself, a tab the user closes and an agent that disconnects show up within 400 ms', async () => {
    const B = new BrowserClient('Cursor'), C = new BrowserClient('Codex');
    try {
      await B.call('navigate', { url: `${base}/list.html` });
      await C.call('navigate', { url: `${base}/item.html?i=Kiln` });
      const page = ctx.pages().find(p => p.url().includes('/list.html'));
      await page.evaluate(() => { document.title = 'Renamed by the page'; });
      await within(400, 'the new title', async () => (await look(panel, 'Cursor'))?.tab === 'Renamed by the page');
      await page.close();
      await within(400, 'the card of an agent with no tab left to go', async () => !(await look(panel, 'Cursor')));
      C.close();                                                  // the session is over, and its tab goes with it
      await within(400, 'the card of the agent that left', async () => !(await look(panel, 'Codex')));
    } finally { B.close(); C.close(); }
  });

  test('a tab that moves to another window gets its new window id to the panel', async () => {
    const B = new BrowserClient('Cursor');
    try {
      await B.call('navigate', { url: `${base}/big.html` });
      const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, `${base}/big.html`);
      await sw.evaluate(id => chrome.tabs.ungroup(id), tabId);       // a grouped tab announces the move by leaving its group
      await sleep(300);
      await sw.evaluate(id => chrome.windows.create({ tabId: id }), tabId);      // as if the user dragged it out
      const windowId = await sw.evaluate(async id => (await chrome.tabs.get(id)).windowId, tabId);
      await within(400, 'the new window id', async () =>
        (await spy.evaluate(() => window.snaps.at(-1).s.sessions.find(s => s.label === 'Cursor')?.tabs[0]?.windowId)) === windowId);
    } finally {
      B.close();
      await ctx.pages().find(p => p.url().includes('/big.html'))?.close();
    }
  });

  test('a site prompt shows on the card while it is open, with a way to it, and clears when answered', async () => {
    await sw.evaluate(() => chrome.storage.local.set({ permMode: 'ask' }));
    const D = new BrowserClient('Windsurf');
    try {
      const prompt = ctx.waitForEvent('page', { predicate: p => p.url().includes('permission.html'), timeout: 10000 });
      const nav = D.call('navigate', { url: `${base}/form.html` }).then(() => null, e => e);
      await within(500, 'the prompt on the card', async () => { const c = await look(panel, 'Windsurf'); return c?.state === 'waiting' && /^Allow 127\.0\.0\.1:\d+$/.test(c.activity); });
      assert.equal((await look(panel, 'Windsurf')).text.match(/Waiting for you/g)?.length, 1, '"Waiting for you" is said once, by the badge');
      const page = await prompt;
      await page.waitForSelector('#host:not(:empty)');
      await within(400, 'the way to the prompt', async () => /Answer the prompt/.test((await look(panel, 'Windsurf'))?.text));
      await page.click('#deny');
      assert.match((await nav)?.message, /did not allow Windsurf/);
      await within(400, 'the card no longer waiting', async () => (await state('Windsurf')) !== 'waiting');
    } finally {
      D.close();
      await sw.evaluate(() => chrome.storage.local.set({ permMode: 'act' }));
    }
  });

  test('a page cannot subscribe: the port from a content script is closed and gets nothing', async () => {
    const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, `${base}/form.html`);
    const [{ result }] = await sw.evaluate(id => chrome.scripting.executeScript({
      target: { tabId: id },
      func: () => new Promise(done => {
        let got = 0;
        const port = chrome.runtime.connect({ name: 'status' });
        port.onMessage.addListener(() => got++);
        port.onDisconnect.addListener(() => done({ closed: true, got }));
        setTimeout(() => done({ closed: false, got }), 1500);
      }),
    }), tabId);
    assert.deepEqual(result, { closed: true, got: 0 });
  });

  // Last: the restart drops the worker's sessions.
  test('after the service worker restarts, the panel says so, reconnects by itself and carries on', async () => {
    const cdp = await ctx.newCDPSession(panel);
    await cdp.send('ServiceWorker.enable');
    await cdp.send('ServiceWorker.stopAllWorkers');
    await within(1000, 'the panel to notice', async () => /not connected/.test(await bridgeText(panel)));
    await within(10000, 'the panel to be connected again', async () => /Coding agents connected/.test(await bridgeText(panel)));
    await A.call('navigate', { url: `${base}/form.html` });
    await within(400, 'the agent\'s card on the new worker', async () => (await actions()) > 0);
  });
});
