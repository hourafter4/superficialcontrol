// The extension knows which browser it is in. The host's hello says whether it serves the agent browser or the user's own Chrome, and the
// welcome page and the side panel's connect card then speak of the agent browser, also while its host is away. The agent browser here is
// headless Chromium on <SC_HOME>/agent-browser, which is what makes its host an agent host. SC_HOME is a throwaway and SC_OPEN a stub that
// only writes down how it was called: the real agent browser, its profile and the user's Chrome are never touched. SC_BROWSER is unset on
// purpose: the default client has to find the agent socket by itself.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const SC_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-agent-role-'));
const PROFILE = `${SC_HOME}/agent-browser`;
const CALLS = `${SC_HOME}/calls.log`, STUB = `${SC_HOME}/open-stub.sh`;
fs.writeFileSync(STUB, `#!/bin/sh\necho "$*" >> '${CALLS}'\n`, { mode: 0o755 });
process.env.SC_HOME = SC_HOME;
process.env.SC_OPEN = STUB;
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

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx } = await launch({ scHome: SC_HOME, profile: PROFILE }));
  sock = await until(15000, 'the agent host\'s socket', () => fs.existsSync(RUN_DIR) && fs.readdirSync(RUN_DIR).find(f => /^\d+\.agent\.sock$/.test(f)));
});
after(async () => {
  await ctx?.close();
  srv?.close();
  fs.rmSync(SC_HOME, { recursive: true, force: true });  // only this file's own throwaway home
});

test('the default client reaches the agent-profile browser without launching', async () => {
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
    assert.match(await p.locator('#agentIntro').innerText(), /iCloud Passwords[^]*Ask your agent/);
    assert.match(await p.locator('#agentStatusText').innerText(), /^Connected\./);
  } finally { await p.close(); }
});

test('a disconnected agent browser still shows agent copy', async () => {
  const p = await page('sidepanel.html');
  try {
    await within(5000, 'the panel to say the agent browser is connected', async () => /^Agent browser · (connected|in use by )/.test(await bridgeText(p)));
    assert.equal(await connectShown(p), false);

    // The host this test's own browser started, on the throwaway profile: nothing else is ever killed.
    const host = Number(/^(\d+)\./.exec(sock)[1]);
    assert.match(ps('command', host), /bridge\/host\.js/);
    assert.ok(ps('command', ps('ppid', host)).includes(`--user-data-dir=${PROFILE}`));
    process.kill(host);

    await within(2000, 'the connect card', () => connectShown(p));
    assert.match(await p.locator('#connect').innerText(), /Agent browser not connected/);
    assert.match(await p.locator('#cmd').innerText(), /cli\.js browser$/);
    // Copy gives what the card shows.
    const copied = await p.evaluate(() => { let got; navigator.clipboard.writeText = async t => { got = t; }; document.getElementById('copy').click(); return got; });
    assert.equal(copied, await p.locator('#cmd').innerText());

    await within(10000, 'the worker to reconnect', async () => !(await connectShown(p)) && /^Agent browser · (connected|in use by )/.test(await bridgeText(p)));
  } finally { await p.close(); }
  assert.equal(fs.existsSync(CALLS), false, 'nothing was opened');
});

// Chrome stops a service worker now and then, and the one that starts may find no host to talk to. What it was told is kept in
// chrome.storage.local, so it (and the pages, in the moment between workers) still say which browser this is.
test('a worker that restarts with no host to reach still knows it is the agent browser', async () => {
  const p = await page('sidepanel.html');
  const hostJson = `${PROFILE}/NativeMessagingHosts/com.superficialcontrol.bridge.json`;
  try {
    await within(5000, 'the panel to say the agent browser is connected', async () => /^Agent browser · (connected|in use by )/.test(await bridgeText(p)));
    const kept = await p.evaluate(() => chrome.storage.local.get(['bridgeRole', 'bridgeCmd']));
    assert.equal(kept.bridgeRole, 'agent');
    assert.match(kept.bridgeCmd, /cli\.js browser$/);

    fs.renameSync(hostJson, `${hostJson}.off`);          // Chrome can find no host to start: the next worker comes up with nobody to talk to
    try {
      const cdp = await ctx.newCDPSession(p);
      await cdp.send('ServiceWorker.enable');
      await cdp.send('ServiceWorker.stopAllWorkers');
      await within(1000, 'the panel to notice', async () => /not connected/.test(await bridgeText(p)));
      assert.equal(await bridgeText(p), 'Agent browser · not connected');   // the page has no snapshot, and still says which browser it is
      const s = await until(10000, 'a new worker with no host', async () =>
        p.evaluate(() => chrome.runtime.sendMessage({ sc: 'bridge' })).then(v => v && !v.connected && v, () => null));
      assert.equal(s.role, 'agent');                      // read back from storage
      assert.match(s.cmd, /cli\.js browser$/);
      assert.match(await p.locator('#connect').innerText(), /Agent browser not connected/);
    } finally { fs.renameSync(`${hostJson}.off`, hostJson); }
    await within(10000, 'the worker to find its host again', async () => !(await connectShown(p)) && /^Agent browser · (connected|in use by )/.test(await bridgeText(p)));
  } finally { await p.close(); }
});
