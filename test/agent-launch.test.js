// Which browser a client uses, and how the agent browser is started for it when none is connected. A client with no SC_BROWSER
// drives the agent browser and, if it is not there, starts it (in the background, once, under a lock); "main" and a host pid
// never start anything. All of it runs in a throwaway SC_HOME with SC_OPEN pointing at a stub that only writes down how it was
// called: the real `open`, the real agent browser and the user's Chrome are never touched.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const sleep = ms => new Promise(r => setTimeout(r, ms));
// paths.js reads SC_HOME once, when it is first loaded: it is set before the bridge is.
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-al-'));
const CALLS = `${HOME}/calls.log`, STUB = `${HOME}/open-stub.sh`;
fs.writeFileSync(STUB, `#!/bin/sh\necho "$*" >> '${CALLS}'\n`, { mode: 0o755 });
process.env.SC_HOME = HOME;
process.env.SC_OPEN = STUB;
delete process.env.SC_BROWSER;
const { HOME_DIR, RUN_DIR, AGENT_PROFILE, sockPath } = await import('../bridge/paths.js');
assert.equal(HOME_DIR, HOME);                          // with the user's real home here, a test could start the real agent browser
const { EXT_ID, LOCK, extensionInstalled, agentChromePid, launchAgentBrowser, ensureAgentBrowser, browserCommand } = await import('../bridge/agent-browser.js');
const { BrowserClient, chooseSockets } = await import('../bridge/client.js');

const stops = new Set();                               // fake hosts still listening
after(() => { for (const stop of stops) stop(); fs.rmSync(HOME, { recursive: true, force: true }); });

// Nothing connected, no profile, no lock, no calls. Only ever empties this file's own throwaway home.
function reset() {
  assert.ok(HOME_DIR === HOME && HOME.startsWith(os.tmpdir()));
  for (const p of [RUN_DIR, AGENT_PROFILE, CALLS]) fs.rmSync(p, { recursive: true, force: true });
  fs.mkdirSync(RUN_DIR, { recursive: true, mode: 0o700 });
}
const has = id => JSON.stringify({ extensions: { settings: { [id]: {} } } });
// The agent profile as Chrome leaves it once the extension has been loaded in it.
function install(file = 'Secure Preferences') {
  fs.mkdirSync(`${AGENT_PROFILE}/Default`, { recursive: true });
  fs.writeFileSync(`${AGENT_PROFILE}/Default/${file}`, has(EXT_ID));
}
const calls = () => (fs.existsSync(CALLS) ? fs.readFileSync(CALLS, 'utf8').trim().split('\n') : []);
const use = want => { if (want === undefined) delete process.env.SC_BROWSER; else process.env.SC_BROWSER = want; };
const NOT_SET_UP = () => `The agent browser is not set up yet. Run \`${browserCommand()}\` and follow the steps it prints.`;
const DID_NOT_CONNECT = () => `The agent browser did not connect within 30 s. Check that the Superficial Control extension is on in its chrome://extensions, or run \`${browserCommand()}\`.`;

// A stand-in for a host: answers every call line with `reply`, as a connected browser would.
function fakeHost(file = sockPath('agent'), reply = 'ok') {
  const conns = new Set();
  const server = net.createServer(sock => {
    conns.add(sock);
    let buf = '';
    sock.on('data', d => {
      buf += d;
      for (let i; (i = buf.indexOf('\n')) >= 0;) {
        const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
        if (!m.hello) sock.write(JSON.stringify({ id: m.id, content: [{ type: 'text', text: reply }] }) + '\n');
      }
    });
    sock.on('error', () => {});
    sock.on('close', () => conns.delete(sock));
  });
  const stop = () => { for (const s of conns) s.destroy(); server.close(); stops.delete(stop); };
  stops.add(stop);
  return new Promise(resolve => server.listen(file, () => resolve({ stop })));
}

// One call from a fresh client in this process, with SC_BROWSER as given; the reply text.
async function call(want) {
  use(want);
  const client = new BrowserClient('t');
  try { return (await client.call('tabs_context')).map(c => c.text).join(''); } finally { client.close(); }
}

// A client in a process of its own, as an agent's shim is, with no SC_BROWSER.
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('SC_')));
const fixture = path.join(import.meta.dirname, 'fixtures/launch-client.mjs');
function client() {
  const p = spawn(process.execPath, [fixture], { env: { ...clean, SC_HOME: HOME, SC_OPEN: STUB }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  p.stdout.on('data', d => { out += d; });
  p.stderr.on('data', d => { err += d; });
  return new Promise(done => p.on('close', code => done({ code, out: out.trim(), err: err.trim() })));
}

// Starts `n` clients, waits until the stub has been run (a client started the "browser"), then brings the agent host up.
// Returns what the clients printed.
async function runClients(n) {
  let ended = false;
  const all = Promise.all(Array.from({ length: n }, client)).then(results => { ended = true; return results; });
  for (let i = 0; i < 750 && !ended && !fs.existsSync(CALLS); i++) await sleep(20);
  if (!fs.existsSync(CALLS)) assert.fail(`${ended ? 'every client ended' : 'nothing was launched'}: ${JSON.stringify(await all)}`);
  const host = await fakeHost();
  try { return await all; } finally { host.stop(); }
}

test('chooseSockets: the agent browser by default, "main" for the user\'s Chrome, a pid for that host, anything else is an error', () => {
  const entries = [['1.sock', 1], ['2.agent.sock', 2], ['3.agent.sock', 3], ['4.sock', 4], ['junk.txt', 5], ['agent-launch.lock', 6]].map(([name, mtimeMs]) => ({ name, mtimeMs }));
  const at = (...names) => names.map(n => `${RUN_DIR}/${n}`);
  const agents = at('3.agent.sock', '2.agent.sock'), mains = at('4.sock', '1.sock');
  for (const list of [entries, [...entries].reverse()]) {          // newest first, whatever the order they were listed in
    assert.deepEqual(chooseSockets(list, undefined), agents);
    assert.deepEqual(chooseSockets(list, ''), agents);
    assert.deepEqual(chooseSockets(list, 'agent'), agents);
    assert.deepEqual(chooseSockets(list, 'main'), mains);
    assert.deepEqual(chooseSockets(list, '2'), at('2.agent.sock'));   // a pid: that host, of either role
    assert.deepEqual(chooseSockets(list, '1'), at('1.sock'));
    assert.deepEqual(chooseSockets(list, '99'), []);
  }
  assert.deepEqual(chooseSockets([], 'agent'), []);
  for (const bad of ['firefox', 'Main', ' main', '12x', '-1', '1.5']) assert.throws(() => chooseSockets(entries, bad), /SC_BROWSER must be "agent", "main" or a host pid/, bad);
  // Read when called, not when the client is loaded: the test and bench harnesses set it after importing it.
  use('main');
  assert.deepEqual(chooseSockets(entries), mains);
  use(undefined);
  assert.deepEqual(chooseSockets(entries), agents);
});

test('extensionInstalled: the pinned ID in Secure Preferences or in Preferences; a file it cannot read counts as no', () => {
  const profile = files => {
    const dir = fs.mkdtempSync(`${HOME}/p-`);
    fs.mkdirSync(`${dir}/Default`);
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(`${dir}/Default/${name}`, text);
    return dir;
  };
  assert.equal(extensionInstalled(`${HOME}/no-such-profile`), false);
  assert.equal(extensionInstalled(profile({})), false);
  assert.equal(extensionInstalled(profile({ 'Secure Preferences': has(EXT_ID) })), true);
  assert.equal(extensionInstalled(profile({ Preferences: has(EXT_ID) })), true);
  assert.equal(extensionInstalled(profile({ Preferences: '{nope' })), false);
  assert.equal(extensionInstalled(profile({ 'Secure Preferences': '{nope', Preferences: has(EXT_ID) })), true);
  assert.equal(extensionInstalled(profile({ 'Secure Preferences': has('a'.repeat(32)), Preferences: has('b'.repeat(32)) })), false);
  for (const text of ['', 'null', '[]', '{}', '{"extensions":null}', '{"extensions":{}}', '{"extensions":{"settings":null}}']) {
    assert.equal(extensionInstalled(profile({ 'Secure Preferences': text, Preferences: text })), false, text);
  }
  reset();                                                         // with no argument it looks in the agent profile
  assert.equal(extensionInstalled(), false);
  install();
  assert.equal(extensionInstalled(), true);
});

test('agentChromePid: the main process on the profile, never a helper, never another profile', () => {
  const P = '/h/agent-browser';
  const ps = [
    '    1 /sbin/launchd',
    '  101 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome --no-first-run',
    `  202 /A/Google Chrome Helper (Renderer).app/Contents/MacOS/Google Chrome Helper (Renderer) --type=renderer --user-data-dir=${P} --lang=en`,
    `  250 /A/Google Chrome Helper (GPU) --user-data-dir=${P} --type=gpu-process`,
    `  303 /A/Google Chrome.app/Contents/MacOS/Google Chrome --user-data-dir=${P} --no-first-run --no-default-browser-check`,
    '  404 /bin/ps -axo pid=,command=',
  ].join('\n');
  assert.equal(agentChromePid(P, ps), 303);
  assert.equal(agentChromePid(P, ps.split('\n').filter(l => !l.includes('303 ')).join('\n')), null);   // only helpers are left
  assert.equal(agentChromePid(P, `  5 /A/Google Chrome --user-data-dir=${P}-old --no-first-run`), null);
  assert.equal(agentChromePid(P, `  5 /A/Google Chrome --user-data-dir="${P}"`), null);
  assert.equal(agentChromePid('/h/other', ps), null);
  assert.equal(agentChromePid(P, ''), null);
});

test('launchAgentBrowser makes the profile private, registers the host in it and opens Chrome on it', () => {
  reset();
  fs.mkdirSync(AGENT_PROFILE, { mode: 0o755 });
  launchAgentBrowser({ url: 'chrome://extensions' });
  assert.equal(fs.statSync(AGENT_PROFILE).mode & 0o777, 0o700);
  assert.ok(fs.existsSync(`${AGENT_PROFILE}/NativeMessagingHosts/com.superficialcontrol.bridge.json`));
  launchAgentBrowser({ background: true });
  assert.deepEqual(calls(), [
    `-na Google Chrome --args --user-data-dir=${AGENT_PROFILE} --no-first-run --no-default-browser-check chrome://extensions`,
    `-g -na Google Chrome --args --user-data-dir=${AGENT_PROFILE} --no-first-run --no-default-browser-check`,
  ]);
});

test('with both browsers connected: an agent client gets the agent browser, SC_BROWSER=main the user\'s own, a pid that host', async () => {
  reset();
  const agent = sockPath('agent', 4001), main = sockPath('main', 4002);
  const hosts = [await fakeHost(agent, 'agent'), await fakeHost(main, 'main')];
  try {
    fs.utimesSync(agent, 1000, 1000);
    fs.utimesSync(main, 2000, 2000);                               // the user's Chrome connected last: it is the newest
    assert.deepEqual([await call(undefined), await call('agent'), await call('4001')], ['agent', 'agent', 'agent']);
    assert.deepEqual([await call('main'), await call('4002')], ['main', 'main']);
  } finally { for (const h of hosts) h.stop(); }
  assert.deepEqual(calls(), []);                                   // nothing was started
});

test('not installed: fails at once and launches nothing', async () => {
  reset();
  const t0 = Date.now();
  await assert.rejects(call(undefined), { message: NOT_SET_UP() });
  assert.ok(Date.now() - t0 < 1000, `took ${Date.now() - t0} ms`);
  assert.equal(fs.existsSync(CALLS), false);
  assert.equal(fs.existsSync(LOCK), false);
});

test('SC_BROWSER=main, a pid or nonsense never starts the agent browser, even where it could', async () => {
  reset();
  install();                                                       // set up: an auto-start would be possible
  const old = 'No browser connected. Open Chrome with the Superficial Control extension (and run `npm run install-host` once).';
  await assert.rejects(call('main'), { message: `No main Chrome connected. ${old}` });
  await assert.rejects(call('4242'), { message: `No browser with host pid 4242. ${old}` });
  await assert.rejects(call('firefox'), { message: 'SC_BROWSER must be "agent", "main" or a host pid' });
  assert.equal(fs.existsSync(CALLS), false);
  assert.equal(fs.existsSync(LOCK), false);
});

test('auto-start launches once under 3 concurrent clients', async () => {
  reset();
  install();
  const results = await runClients(3);
  assert.deepEqual(results.map(r => [r.code, r.out]), Array(3).fill([0, 'ok']), JSON.stringify(results));
  assert.deepEqual(calls(), [`-g -na Google Chrome --args --user-data-dir=${HOME}/agent-browser --no-first-run --no-default-browser-check`]);
  assert.equal(fs.existsSync(LOCK), false);
});

test('a lock held by a live launcher is respected: the client only waits for the socket, and leaves the lock', async () => {
  reset();
  install();
  fs.writeFileSync(LOCK, String(process.pid));                     // this test is the launcher, and it is alive
  const kid = client();
  await sleep(700);                                                // time enough for it to have started something, if it were going to
  assert.equal(fs.existsSync(CALLS), false);
  const host = await fakeHost();
  try {
    const r = await kid;
    assert.deepEqual([r.code, r.out], [0, 'ok'], JSON.stringify(r));
  } finally { host.stop(); }
  assert.equal(fs.existsSync(CALLS), false);
  assert.equal(fs.readFileSync(LOCK, 'utf8'), String(process.pid));
});

for (const [what, content] of [['a dead pid', '999999'], ['no pid in it', 'garbage'], ['empty', '']]) {
  test(`stale lock is taken over: ${what}`, async () => {
    reset();
    install();
    fs.writeFileSync(LOCK, content);
    const [r] = await runClients(1);
    assert.deepEqual([r.code, r.out], [0, 'ok'], JSON.stringify(r));
    assert.equal(calls().length, 1);
    assert.equal(fs.existsSync(LOCK), false);
  });
}

test('a host that is already up when the lock is taken is used, not started over', async () => {
  reset();
  install();
  await ensureAgentBrowser({ ready: async () => true });
  assert.equal(fs.existsSync(CALLS), false);
  assert.equal(fs.existsSync(LOCK), false);
});

test('times out with a plain message', async () => {
  reset();
  install();
  const lockSeen = [];
  const ready = async () => { lockSeen.push(fs.readFileSync(LOCK, 'utf8')); return false; };
  await assert.rejects(ensureAgentBrowser({ ready, timeoutMs: 600, intervalMs: 50 }), { message: DID_NOT_CONNECT() });
  assert.deepEqual([...new Set(lockSeen)], [String(process.pid)]);   // while it waited, the lock named the launcher
  assert.equal(calls().length, 1);                                 // it started the browser, in the background; that never came up
  assert.equal(fs.existsSync(LOCK), false);
});

test('a Chrome already running on the profile is not started again', async () => {
  reset();
  install();
  // Stands in for Chrome's main process: `ps` lists this command line, flag and all.
  const chrome = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)', '--', `--user-data-dir=${AGENT_PROFILE}`, '--no-first-run'], { stdio: 'ignore' });
  try {
    for (let i = 0; i < 250 && agentChromePid() !== chrome.pid; i++) await sleep(20);
    assert.equal(agentChromePid(), chrome.pid);
    await assert.rejects(ensureAgentBrowser({ ready: async () => false, timeoutMs: 400, intervalMs: 50 }), { message: DID_NOT_CONNECT() });
    assert.equal(fs.existsSync(CALLS), false);                     // no second Chrome
    assert.equal(fs.existsSync(LOCK), false);
  } finally { chrome.kill(); }
});
