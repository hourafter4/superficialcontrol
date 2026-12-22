// The extension knows which browser it is in. The host's hello says whether it serves the agent browser or the user's own Chrome, and the
// welcome page and the side panel's connect card then speak of the agent browser, also while its host is away. The agent browser here is
// headless Chromium on <SC_HOME>/agent-browser, which is what makes its host an agent host. SC_HOME is a throwaway and SC_OPEN a stub that
// only writes down how it was called: the real agent browser, its profile and the user's Chrome are never touched. SC_BROWSER is unset on
// purpose, and the choice file says "agent", as for a user who chose the agent browser: the default client has to find its socket by itself.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const SC_HOME = process.env.SC_TEST_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'sc-agent-role-'));   // (launch.js puts the profile in SC_TEST_DIR when there is one)
const PROFILE = `${SC_HOME}/agent-browser`;
const CALLS = `${SC_HOME}/calls.log`, STUB = `${SC_HOME}/open-stub.sh`;
fs.writeFileSync(STUB, `#!/bin/sh\necho "$*" >> '${CALLS}'\n`, { mode: 0o755 });
process.env.SC_HOME = SC_HOME;
process.env.SC_OPEN = STUB;
process.env.SC_APPS_DIR = `${SC_HOME}/Applications`;   // a Google Chrome there: agents get the agent browser by default, and a host says how to open it
fs.mkdirSync(`${SC_HOME}/Applications/Google Chrome.app`, { recursive: true });
fs.writeFileSync(`${SC_HOME}/browser`, 'agent');
const { launch, EXT_ID } = await import('./launch.js');
delete process.env.SC_BROWSER;                         // launch.js pins "main" for the other tests
const { serve } = await import('./server.js');
const { HOME_DIR, RUN_DIR } = await import('../bridge/paths.js');
const { BrowserClient } = await import('../bridge/client.js');
assert.equal(HOME_DIR, SC_HOME);                       // with the user's real home here, a test could start the real agent browser

const sleep = ms => new Promise(r => setTimeout(r, ms));
// Polls from the test process (a tab in the background can get its timers throttled); gives back the first truthy answer.
async function within(ms, what, probe) {
  const t0 = Date.now();
  for (let v; !(v = await probe());) {
    if (Date.now() - t0 > ms) assert.fail(`${what}: not there ${ms} ms later`);
    await sleep(20);
  }
}
async function until(ms, what, probe) {
  let got;
  await within(ms, what, async () => (got = await probe()));
  return got;
}
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const ps = (field, pid) => execFileSync('ps', ['-o', `${field}=`, '-p', String(pid)], { encoding: 'utf8' }).trim();

let ctx, srv, base, sock;
const page = url => ctx.newPage().then(async p => { await p.goto(`chrome-extension://${EXT_ID}/${url}`); return p; });
const bridgeText = p => p.locator('#bridgeText').innerText();
const connectShown = p => p.locator('#connect').isVisible();
// The panel's status line: which browser it speaks of, and whether it is connected (the line's `on` class). Neither depends on the wording.
const speaksOfAgent = async p => /agent browser/i.test(await bridgeText(p));
const bridgeOn = async p => (await p.locator('#bridge.on').count()) > 0;
const agentConnected = async p => (await speaksOfAgent(p)) && (await bridgeOn(p));

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx } = await launch({ scHome: SC_HOME, profile: PROFILE }));
  sock = await until(15000, 'the agent host\'s socket', () => fs.existsSync(RUN_DIR) && fs.readdirSync(RUN_DIR).find(f => /^\d+\.agent$/.test(f)));
});
after(async () => {
  await ctx?.close();
  srv?.close();
  fs.rmSync(SC_HOME, { recursive: true, force: true });  // only this file's own throwaway home
});

test('a client of a user who chose the agent browser reaches it without launching', async () => {
  const client = new BrowserClient('t');
  try {
    assert.match(text(await client.call('navigate', { url: `${base}/form.html` })), /Signup form/);
  } finally { client.close(); }
  assert.equal(fs.existsSync(CALLS), false, 'nothing was opened');
});

test('the status says role agent', async () => {
  const p = await page('welcome.html');
  try {
    const s = await until(5000, 'the worker to be connected', async () => { const v = await p.evaluate(() => chrome.runtime.sendMessage({ sc: 'bridge' })); return v.connected && v; });
    assert.equal(s.role, 'agent');
    assert.match(s.cmd, /cli\.js browser$/);
    await p.locator('#agentIntro').waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await p.locator('#mainIntro').isVisible(), false);
    assert.match(await p.locator('#agentIntro').innerText(), /agent browser/i);
    await p.locator('#agentStatus.on').waitFor({ state: 'visible', timeout: 5000 });       // connected
  } finally { await p.close(); }
});

test('a disconnected agent browser still shows agent copy', async () => {
  const p = await page('sidepanel.html');
  try {
    await within(5000, 'the panel to say the agent browser is connected', () => agentConnected(p));
    assert.equal(await connectShown(p), false);

    // The host this test's own browser started, on the throwaway profile: nothing else is ever killed.
    const host = Number(/^(\d+)\./.exec(sock)[1]);
    assert.match(ps('command', host), /bridge\/host\.js/);
    assert.ok(ps('command', ps('ppid', host)).includes(`--user-data-dir=${PROFILE}`));
    process.kill(host);

    await within(2000, 'the connect card', () => connectShown(p));
    assert.match(await p.locator('#connect').innerText(), /agent browser/i);
    assert.match(await p.locator('#cmd').innerText(), /cli\.js browser$/);
    // Copy gives what the card shows.
    const copied = await p.evaluate(() => { let got; navigator.clipboard.writeText = async t => { got = t; }; document.getElementById('copy').click(); return got; });
    assert.equal(copied, await p.locator('#cmd').innerText());

    await within(10000, 'the worker to reconnect', async () => !(await connectShown(p)) && await agentConnected(p));
  } finally { await p.close(); }
  assert.equal(fs.existsSync(CALLS), false, 'nothing was opened');
});

// Chrome stops a service worker now and then, and the one that starts may find no host to talk to. What it was told is kept in
// chrome.storage.local, so it (and the pages, in the moment between workers) still say which browser this is.
test('a worker that restarts with no host to reach still knows it is the agent browser', async () => {
  const p = await page('sidepanel.html');
  const hostJson = `${PROFILE}/NativeMessagingHosts/com.superficialcontrol.bridge.json`;
  try {
    await within(5000, 'the panel to say the agent browser is connected', () => agentConnected(p));
    const kept = await p.evaluate(() => chrome.storage.local.get(['bridgeRole', 'bridgeCmd']));
    assert.equal(kept.bridgeRole, 'agent');
    assert.match(kept.bridgeCmd, /cli\.js browser$/);

    fs.renameSync(hostJson, `${hostJson}.off`);          // Chrome can find no host to start: the next worker comes up with nobody to talk to
    try {
      const cdp = await ctx.newCDPSession(p);
      await cdp.send('ServiceWorker.enable');
      await cdp.send('ServiceWorker.stopAllWorkers');
      await within(1000, 'the panel to notice', async () => !(await bridgeOn(p)));
      assert.ok(await speaksOfAgent(p), 'the page has no snapshot, and still says which browser it is');
      const s = await until(10000, 'a new worker with no host', async () =>
        p.evaluate(() => chrome.runtime.sendMessage({ sc: 'bridge' })).then(v => v && !v.connected && v, () => null));
      assert.equal(s.role, 'agent');                      // read back from storage
      assert.match(s.cmd, /cli\.js browser$/);
      assert.match(await p.locator('#connect').innerText(), /agent browser/i);
    } finally { fs.renameSync(`${hostJson}.off`, hostJson); }
    await within(10000, 'the worker to find its host again', async () => !(await connectShown(p)) && await agentConnected(p));
  } finally { await p.close(); }
});

// The role is kept in storage, so a welcome page opened later knows which browser it is in before any status arrives. The intro that is not for
// this browser is never shown, not even for a frame: neither intro's `hidden` is ever lifted but the right one's.
test('the welcome page shows the agent intro without ever showing the setup one', async () => {
  const p = await ctx.newPage();
  try {
    await p.addInitScript(() => {
      window.__intros = [];
      new MutationObserver(ms => { for (const m of ms) if (m.target.id.endsWith('Intro')) window.__intros.push(`${m.target.id}:${m.target.hidden}`); })
        .observe(document, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
    });
    await p.goto(`chrome-extension://${EXT_ID}/welcome.html`);
    await p.locator('#agentIntro').waitFor({ state: 'visible', timeout: 5000 });
    await p.locator('#agentStatus.on').waitFor({ state: 'visible', timeout: 5000 });       // statuses have come in, and none of them changed the intro
    assert.deepEqual(await p.evaluate(() => window.__intros), ['agentIntro:false']);
    assert.equal(await p.locator('#mainIntro').isVisible(), false);
  } finally { await p.close(); }
});

// A first load has no role to go by until the host's hello comes: nothing is kept yet, and no host has spoken. For up to a second the page then holds
// both intros back, so the one that is not for this browser is never drawn first; after that, no word means the user's own Chrome. The status port
// and the kept role are stand-ins here (this page is made to look like a first load), so the test says when a snapshot comes.
async function firstLoad(platform) {
  const p = await ctx.newPage();
  if (platform) await p.addInitScript(v => Object.defineProperty(navigator, 'platform', { get: () => v }), platform);
  await p.addInitScript(() => {
    window.__intros = [];                              // [intro, hidden, ms since the page began] for every change of an intro's `hidden`
    new MutationObserver(ms => { for (const m of ms) if (m.target.id.endsWith('Intro')) window.__intros.push([m.target.id, m.target.hidden, performance.now()]); })
      .observe(document, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
    chrome.storage.local.get = async () => ({});
    const connect = chrome.runtime.connect;
    chrome.runtime.connect = function (info) {
      if (info?.name !== 'status') return connect.call(this, info);
      const listeners = [];
      window.__push = snapshot => listeners.forEach(f => f({ agents: [], sessions: [], ...snapshot }));
      return { onMessage: { addListener: f => listeners.push(f) }, onDisconnect: { addListener() {} } };
    };
  });
  await p.goto(`chrome-extension://${EXT_ID}/welcome.html`);
  return p;
}
const intros = p => p.evaluate(() => ['mainIntro', 'agentIntro'].map(id => document.getElementById(id).hidden));   // [main, agent]

test('the welcome page keeps both intros hidden for a second while it has no role, then shows the user\'s own Chrome\'s', async () => {
  const p = await firstLoad();
  try {
    await p.evaluate(() => window.__push({ connected: false, role: null, cmd: null }));
    assert.deepEqual(await intros(p), [true, true]);
    await sleep(500);
    await p.evaluate(() => window.__push({ connected: false, role: null, cmd: null, agents: [] }));   // another snapshot with no role changes nothing
    assert.deepEqual(await intros(p), [true, true]);
    await p.locator('#mainIntro').waitFor({ state: 'visible', timeout: 3000 });
    assert.equal(await p.locator('#agentIntro').isVisible(), false);
    const [[id, hidden, at], ...more] = await p.evaluate(() => window.__intros);
    assert.deepEqual([id, hidden, more.length], ['mainIntro', false, 0]);
    assert.ok(at >= 1000, `shown ${Math.round(at)} ms after the page began`);
    await p.evaluate(() => window.__push({ connected: true, role: 'agent', cmd: 'node /x/bridge/cli.js browser' }));   // a role that comes later still wins
    await p.locator('#agentIntro').waitFor({ state: 'visible', timeout: 3000 });
    assert.equal(await p.locator('#mainIntro').isVisible(), false);
  } finally { await p.close(); }
});

test('a role that arrives within that second is shown at once, and the other intro never is', async () => {
  for (const role of ['agent', 'main']) {
    const p = await firstLoad();
    try {
      await p.evaluate(() => window.__push({ connected: false, role: null, cmd: null }));
      await sleep(300);
      await p.evaluate(role => window.__push({ connected: true, role, cmd: 'node /x/bridge/cli.js browser' }), role);
      await p.locator(`#${role}Intro`).waitFor({ state: 'visible', timeout: 1000 });
      await sleep(1200);                               // past the second: the timer must not show the other one
      const changes = await p.evaluate(() => window.__intros);
      assert.deepEqual(changes.map(([id, hidden]) => [id, hidden]), [[`${role}Intro`, false]], role);
      assert.ok(changes[0][2] < 1000, `${role}: shown ${Math.round(changes[0][2])} ms after the page began`);
      assert.equal(await p.locator(`#${role === 'agent' ? 'main' : 'agent'}Intro`).isVisible(), false);
    } finally { await p.close(); }
  }
});

// The everyday Chrome's page is the simple one: connect your agents, restart and ask, or use the built-in agent; no step for an agent browser. Where a separate browser can run, it says that a
// new agent asks first which of the two it is to use: a host says so (canChoose), and before one is connected a Mac may be such a place.
test('the welcome page of the user\'s own Chrome has no step for an agent browser, and mentions the question where an agent works only where it can come', async () => {
  const seen = async p => ({
    steps: await p.locator('#mainIntro .num:visible').allInnerTexts(),
    status: await p.locator('#statusText').innerText(),
    question: /asked whether it should work in this Chrome or in a separate one/.test(await p.locator('#mainIntro').innerText()),
  });
  const steps = ['Step 1', 'Step 2', 'Optional'], here = 'Connected. Your agents can use this browser now.';
  const waiting = 'Waiting for the bridge… this turns green when setup is done.';
  let p = await firstLoad();
  try {
    await p.evaluate(() => window.__push({ connected: false, role: null, cmd: null }));
    await p.locator('#mainIntro').waitFor({ state: 'visible', timeout: 3000 });
    assert.deepEqual(await seen(p), { steps, status: waiting, question: true });
    await p.evaluate(() => window.__push({ connected: true, role: 'main', cmd: null }));        // a host from before the choice, or no Google Chrome
    assert.deepEqual(await seen(p), { steps, status: here, question: false });
    await p.evaluate(() => window.__push({ connected: true, role: 'main', cmd: 'node /x/bridge/cli.js browser', canChoose: true, choice: null }));
    assert.deepEqual(await seen(p), { steps, status: here, question: true });
    await p.evaluate(() => window.__push({ connected: true, role: 'main', canChoose: true, choice: 'agent', agents: ['Codex'] }));
    assert.deepEqual(await seen(p), { steps, status: 'Connected. In use by Codex.', question: true });
  } finally { await p.close(); }
  p = await firstLoad('Linux x86_64');                                       // no separate browser on another system
  try {
    await p.evaluate(() => window.__push({ connected: false, role: null, cmd: null }));
    await p.locator('#mainIntro').waitFor({ state: 'visible', timeout: 3000 });
    assert.deepEqual(await seen(p), { steps, status: waiting, question: false });
  } finally { await p.close(); }
});

// The worker reads the role it kept (bridgeRole, bridgeCmd) before it answers any status. A read that fails must leave the role unknown, not make every
// status fail. Here the worker of a copy of the extension has that read fail, in a browser of its own on a throwaway profile (the user's own Chrome kind).
test('a worker whose read of the kept role fails still answers the status', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-role-ext-'));
  fs.cpSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'extension'), dir, { recursive: true });
  const worker = path.join(dir, 'sw.js');
  fs.writeFileSync(worker, `{ const get = chrome.storage.local.get.bind(chrome.storage.local);
  chrome.storage.local.get = k => Array.isArray(k) && k.includes('bridgeRole') ? Promise.reject(new Error('storage is down')) : get(k); }\n${fs.readFileSync(worker, 'utf8')}`);
  const second = await launch({ profile: '.profiles/agent-role-storage', ext: dir });
  try {
    const p = await second.ctx.newPage();
    await p.goto(`chrome-extension://${EXT_ID}/welcome.html`);
    const answer = () => p.evaluate(() => Promise.race([chrome.runtime.sendMessage({ sc: 'bridge' }), new Promise(r => setTimeout(() => r(null), 1500))])).catch(() => null);
    const s = await until(8000, 'the worker to answer the status', async () => { const v = await answer(); return Array.isArray(v?.sessions) && v; });
    assert.notEqual(s.role, 'agent', 'nothing was read, so nothing says this is the agent browser');
  } finally {
    await second.ctx.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
