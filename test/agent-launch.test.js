// Which browser a client uses, and how the agent browser is started for it when none is connected. A client with no SC_BROWSER
// drives the agent browser and, if it is not there, starts it (in the background, once, under a lock); "main" and a host pid
// never start anything. `sc browser`, the user's own start, is covered at the end. All of it runs in a throwaway SC_HOME with SC_OPEN
// and SC_OSASCRIPT pointing at stubs that only write down how they were called: the real `open` and `osascript`, the real agent
// browser and the user's Chrome are never touched.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const sleep = ms => new Promise(r => setTimeout(r, ms));
// paths.js reads SC_HOME once, when it is first loaded: it is set before the bridge is.
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-al-'));
const CALLS = `${HOME}/calls.log`, STUB = `${HOME}/open-stub.sh`, OPEN_FAILS = `${HOME}/open-fails`;
const OSA_CALLS = `${HOME}/osascript.log`, OSA = `${HOME}/osascript-stub.sh`, OSA_COUNT = `${HOME}/osascript-count`, OSA_FAILS = `${HOME}/osascript-fails`;
// `open` that writes down its arguments, and exits 1 while OPEN_FAILS exists. `osascript` that writes down one argument a line,
// exits 1 unless OSA_COUNT exists, and then answers with what that file says (the number of windows), and also exits 1 while
// OSA_FAILS exists.
fs.writeFileSync(STUB, `#!/bin/sh\necho "$*" >> '${CALLS}'\n[ ! -f '${OPEN_FAILS}' ]\n`, { mode: 0o755 });
fs.writeFileSync(OSA, `#!/bin/sh\nprintf '%s\\n' "$@" >> '${OSA_CALLS}'\n[ -f '${OSA_COUNT}' ] || exit 1\ncat '${OSA_COUNT}'\n[ ! -f '${OSA_FAILS}' ]\n`, { mode: 0o755 });
process.env.SC_HOME = HOME;
process.env.SC_OPEN = STUB;
process.env.SC_OSASCRIPT = OSA;
delete process.env.SC_BROWSER;
// Where Mac apps are, for the default browser: a Google Chrome there, so agents get the agent browser whatever this machine has.
const APPS = `${HOME}/Applications`;
fs.mkdirSync(`${APPS}/Google Chrome.app`, { recursive: true });
process.env.SC_APPS_DIR = APPS;
const { HOME_DIR, RUN_DIR, AGENT_PROFILE, sockPath, browserWanted, stableNode } = await import('../bridge/paths.js');
assert.equal(HOME_DIR, HOME);                          // with the user's real home here, a test could start the real agent browser
const { EXT_IDS, STORE, LOCK, extensionInstalled, agentChromePid, launchAgentBrowser, ensureAgentBrowser, browserCommand, bringToFront, openAgentBrowser } = await import('../bridge/agent-browser.js');
const { BrowserClient, chooseSockets } = await import('../bridge/client.js');

const stops = new Set();                               // fake hosts still listening
after(() => { for (const stop of stops) stop(); fs.rmSync(HOME, { recursive: true, force: true }); });

// Nothing connected, no profile, no lock, no calls, every stub working, SC_BROWSER unset. Only ever empties this file's own
// throwaway home.
function reset() {
  assert.ok(HOME_DIR === HOME && HOME.startsWith(os.tmpdir()));
  for (const p of [RUN_DIR, AGENT_PROFILE, CALLS, OPEN_FAILS, OSA_CALLS, OSA_COUNT, OSA_FAILS]) fs.rmSync(p, { recursive: true, force: true });
  fs.mkdirSync(RUN_DIR, { recursive: true, mode: 0o700 });
  delete process.env.SC_BROWSER;
}
const [STORE_ID, EXT_ID] = EXT_IDS;
const has = id => JSON.stringify({ extensions: { settings: { [id]: {} } } });
// The agent profile as Chrome leaves it once the extension has been loaded in it.
function install(file = 'Secure Preferences') {
  fs.mkdirSync(`${AGENT_PROFILE}/Default`, { recursive: true });
  fs.writeFileSync(`${AGENT_PROFILE}/Default/${file}`, has(EXT_ID));
}
const calls = () => (fs.existsSync(CALLS) ? fs.readFileSync(CALLS, 'utf8').trim().split('\n') : []);
const use = want => { if (want === undefined) delete process.env.SC_BROWSER; else process.env.SC_BROWSER = want; };
// What an agent reads. `sc browser` takes the user's focus, so the agent is told to ask the user for it, never to run it.
const NOT_SET_UP = () => `The agent browser is not set up yet. Ask the user to run \`${browserCommand()}\` and follow the steps it prints.`;
const COULD_NOT_START = () => `Could not start Google Chrome for the agent browser. Ask the user to run \`${browserCommand()}\` to see why, or to set SC_BROWSER=main to use their own browser.`;
const CLI_COULD_NOT_START = () => `Could not start Google Chrome for the agent browser. Check that Google Chrome is installed and that ${AGENT_PROFILE} can be written to, or set SC_BROWSER=main to have your agents use your own browser.`;
const DID_NOT_CONNECT = () => `The agent browser did not connect within 30 s. Ask the user to check that the Superficial Control extension is on in its chrome://extensions, or to run \`${browserCommand()}\`.`;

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

// A node process of its own, with no SC_BROWSER and nothing from the outer SC_* but the throwaway home and the two stubs: without
// them it could start the real agent browser. Resolves to its exit code and what it printed.
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('SC_')));
const fixture = path.join(import.meta.dirname, 'fixtures/launch-client.mjs');
const cliJs = path.join(import.meta.dirname, '../bridge/cli.js');
function child(extra, ...argv) {
  const env = { ...clean, ...extra, SC_HOME: HOME, SC_OPEN: STUB, SC_OSASCRIPT: OSA, SC_APPS_DIR: APPS };
  assert.ok(env.SC_HOME.startsWith(os.tmpdir()) && env.SC_OPEN === STUB && env.SC_OSASCRIPT === OSA);
  const p = spawn(process.execPath, argv, { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  p.stdout.on('data', d => { out += d; });
  p.stderr.on('data', d => { err += d; });
  return new Promise(done => p.on('close', code => done({ code, out: out.trim(), err: err.trim() })));
}
const client = at => child({ LAUNCH_AT: at }, fixture);    // as an agent's shim is, calling at `at` (epoch ms) if given
const cli = (...args) => child({}, cliJs, ...args);

// Starts `n` clients, waits until the stub has been run (a client started the "browser"), waits `settle` ms more for any other
// client that starts one as well, then brings the agent host up. Returns what the clients printed. With `together` they all make
// their call at the same moment, a second after they were started: that is when the lock is contested.
async function runClients(n, { settle = 0, together = false } = {}) {
  let ended = false;
  const at = together ? Date.now() + 1000 : undefined;
  const all = Promise.all(Array.from({ length: n }, () => client(at))).then(results => { ended = true; return results; });
  for (let i = 0; i < 750 && !ended && !fs.existsSync(CALLS); i++) await sleep(20);
  if (!fs.existsSync(CALLS)) assert.fail(`${ended ? 'every client ended' : 'nothing was launched'}: ${JSON.stringify(await all)}`);
  await sleep(settle);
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

test('extensionInstalled: the ID of either build in Secure Preferences or in Preferences; a file it cannot read counts as no', () => {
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
  assert.equal(extensionInstalled(profile({ 'Secure Preferences': has(STORE_ID) })), true, 'the Chrome Web Store build');
  const off = reasons => JSON.stringify({ extensions: { settings: { [STORE_ID]: { disable_reasons: reasons } } } });
  assert.equal(extensionInstalled(profile({ 'Secure Preferences': off([8192]) })), false, 'preloaded, and the user has not enabled it yet');
  assert.equal(extensionInstalled(profile({ 'Secure Preferences': off([1]) })), true, 'one that the user switched off is there');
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
  assert.equal(launchAgentBrowser({ url: 'chrome://extensions' }), true);
  assert.equal(fs.statSync(AGENT_PROFILE).mode & 0o777, 0o700);
  assert.ok(fs.existsSync(`${AGENT_PROFILE}/NativeMessagingHosts/com.superficialcontrol.bridge.json`));
  assert.equal(launchAgentBrowser({ background: true }), true);
  assert.deepEqual(calls(), [
    `-na Google Chrome --args --user-data-dir=${AGENT_PROFILE} --no-first-run --no-default-browser-check chrome://extensions`,
    `-g -na Google Chrome --args --user-data-dir=${AGENT_PROFILE} --no-first-run --no-default-browser-check`,
  ]);
});

// Runs fn with SC_OPEN pointing somewhere else, then puts the stub back.
async function withOpen(file, fn) {
  process.env.SC_OPEN = file;
  try { return await fn(); } finally { process.env.SC_OPEN = STUB; }
}

test('launchAgentBrowser says false when Chrome was not started: `open` fails or is missing, or the profile cannot be made or the host registered in it', async () => {
  reset();
  fs.writeFileSync(OPEN_FAILS, '');
  assert.equal(launchAgentBrowser({ background: true }), false);        // open ran, and exited 1
  assert.equal(calls().length, 1);
  reset();
  await withOpen(`${HOME}/no-such-open`, () => assert.equal(launchAgentBrowser({ background: true }), false));
  reset();
  fs.mkdirSync(AGENT_PROFILE);
  fs.writeFileSync(`${AGENT_PROFILE}/NativeMessagingHosts`, 'a file where install.js wants a folder');
  assert.equal(launchAgentBrowser({ background: true }), false);        // install.js fails: no "Command failed" thrown, and Chrome is not opened
  assert.equal(fs.existsSync(CALLS), false);
  reset();
  fs.writeFileSync(AGENT_PROFILE, 'a file where the profile folder belongs');
  assert.equal(launchAgentBrowser({ background: true }), false);        // the folder cannot be made: no EEXIST (or EACCES) thrown at the caller either
  assert.equal(fs.existsSync(CALLS), false);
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

test('with no SC_BROWSER, agents get the agent browser only on a Mac with Google Chrome (/Applications or ~/Applications), else the user\'s own', async () => {
  reset();
  const none = fs.mkdtempSync(`${HOME}/none-`);                     // no apps here, and no ~/Applications
  const home = process.env.HOME;
  Object.assign(process.env, { HOME: none, SC_APPS_DIR: none });
  try {
    assert.equal(browserWanted(), 'main');
    const host = await fakeHost(sockPath('main', 4002), 'main');
    try { assert.equal(await call(undefined), 'main'); } finally { host.stop(); }
    assert.deepEqual(calls(), []);
    fs.mkdirSync(`${none}/Applications/Google Chrome.app`, { recursive: true });
    assert.equal(browserWanted(), 'agent');
  } finally { Object.assign(process.env, { HOME: home, SC_APPS_DIR: APPS }); }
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
  const tail = 'Open Chrome with the Superficial extension installed. If you have not run the setup yet, run `npx superficial-control setup` once (in a clone: `npm run setup`) and restart Chrome.';
  await assert.rejects(call('main'), { message: `No main Chrome connected. ${tail}` });
  await assert.rejects(call('4242'), { message: `No browser with host pid 4242. ${tail}` });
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

// Clients that all judge the same lock stale each remove it and make their own, and one that removes another's new lock believes it holds
// it too. A takeover therefore holds only if our pid is still in the file a moment later. The host is brought up after the clients have had
// time to start a Chrome each, so one that wrongly thinks it holds the lock shows in the count.
for (const [what, content] of [['no pid in it', 'garbage'], ['a dead pid', '999999']]) {
  test(`stale lock (${what}) found by ten clients at once: one of them starts Chrome`, async () => {
    reset();
    install();
    fs.writeFileSync(LOCK, content);
    const t0 = Date.now();
    const results = await runClients(10, { settle: 700, together: true });
    assert.deepEqual(results.map(r => [r.code, r.out]), Array(10).fill([0, 'ok']), JSON.stringify(results));
    assert.equal(calls().length, 1);
    assert.equal(fs.existsSync(LOCK), false);
    assert.ok(Date.now() - t0 < 10000, `took ${Date.now() - t0} ms`);
  });
}

test('a client that takes over a stale lock, and then finds another client\'s pid in it, does not start Chrome', async () => {
  reset();
  install();
  fs.writeFileSync(LOCK, '999999');
  const rival = spawn('sleep', ['30'], { stdio: 'ignore' });          // a launcher that is alive
  setTimeout(() => fs.writeFileSync(LOCK, String(rival.pid)), 30);    // it removes our new lock and makes its own, while we are still unsure of ours
  let asked = 0;
  try {
    await ensureAgentBrowser({ ready: async () => ++asked > 6, timeoutMs: 3000, intervalMs: 40 });
    assert.equal(fs.existsSync(CALLS), false);
    assert.equal(fs.readFileSync(LOCK, 'utf8'), String(rival.pid));   // and the lock is theirs: we do not remove it
  } finally { rival.kill(); }
});

test('a launcher that dies before it starts Chrome is replaced by a client that was waiting for it: one start, and no 30 s wait', async () => {
  reset();
  install();
  const launcher = spawn('sleep', ['60'], { stdio: 'ignore' });       // holds the lock, alive, and starts nothing
  fs.writeFileSync(LOCK, String(launcher.pid));
  try {
    const all = Promise.all(Array.from({ length: 3 }, () => client()));
    await sleep(700);
    assert.equal(fs.existsSync(CALLS), false);                        // it is alive: they wait for it
    const t0 = Date.now();
    launcher.kill('SIGKILL');
    for (let i = 0; i < 400 && !fs.existsSync(CALLS); i++) await sleep(20);
    assert.ok(fs.existsSync(CALLS), 'no client took over from the dead launcher');
    await sleep(500);                                                 // time for any other that took it over too to start its own
    const host = await fakeHost();
    let results;
    try { results = await all; } finally { host.stop(); }
    assert.deepEqual(results.map(r => [r.code, r.out]), Array(3).fill([0, 'ok']), JSON.stringify(results));
    assert.equal(calls().length, 1);
    assert.equal(fs.existsSync(LOCK), false);
    assert.ok(Date.now() - t0 < 10000, `took ${Date.now() - t0} ms`);
  } finally { launcher.kill('SIGKILL'); }
});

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

test('Chrome that does not start: the client fails at once, saying what to run, and leaves no lock', async () => {
  reset();
  install();
  fs.writeFileSync(OPEN_FAILS, '');                                // `open` exits 1, as it does with no Google Chrome on the machine
  const t0 = Date.now();
  await assert.rejects(call(undefined), { message: COULD_NOT_START() });
  assert.ok(Date.now() - t0 < 5000, `took ${Date.now() - t0} ms`);   // not the 30 s of a browser that never connects
  assert.equal(calls().length, 1);                                 // it tried once
  assert.equal(fs.existsSync(LOCK), false);
});

test('the lock is removed only if it still holds this process\'s pid', async () => {
  reset();
  install();
  const other = String(process.pid + 1);
  let asked = 0;
  const ready = async () => { if (++asked < 3) return false; fs.writeFileSync(LOCK, other); return true; };   // another launcher took the lock
  await ensureAgentBrowser({ ready, timeoutMs: 2000, intervalMs: 20 });
  assert.equal(fs.readFileSync(LOCK, 'utf8'), other);
});

// Stands in for Chrome's main process on the agent profile: `ps` lists this command line, flag and all. The caller stops it.
async function standInChrome() {
  const chrome = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)', '--', `--user-data-dir=${AGENT_PROFILE}`, '--no-first-run'], { stdio: 'ignore' });
  for (let i = 0; i < 250 && agentChromePid() !== chrome.pid; i++) await sleep(20);
  assert.equal(agentChromePid(), chrome.pid);
  return chrome;
}
const stopChrome = chrome => new Promise(done => { chrome.once('exit', done); chrome.kill(); });   // gone from `ps` before the next test looks

test('a Chrome already running on the profile is not started again', async () => {
  reset();
  install();
  const chrome = await standInChrome();
  try {
    await assert.rejects(ensureAgentBrowser({ ready: async () => false, timeoutMs: 400, intervalMs: 50 }), { message: DID_NOT_CONNECT() });
    assert.equal(fs.existsSync(CALLS), false);                     // no second Chrome
    assert.equal(fs.existsSync(LOCK), false);
  } finally { await stopChrome(chrome); }
});

test('a Chrome on the profile that is quitting is started again once it is gone', async () => {
  reset();
  install();
  const chrome = await standInChrome();
  try {
    const started = ensureAgentBrowser({ ready: async () => fs.existsSync(CALLS), timeoutMs: 3000, intervalMs: 50 });
    await sleep(300);
    assert.equal(fs.existsSync(CALLS), false);                     // it is still there: no second one
    await stopChrome(chrome);
    await started;
    assert.equal(calls().length, 1);
    assert.equal(fs.existsSync(LOCK), false);
  } finally { chrome.kill(); }
});

// The pid in a lock can be another process's by now (the launcher died and its pid was given out again), and every call would wait 30 s.
test('a lock older than a minute is taken over even if its pid is alive', async () => {
  reset();
  install();
  const other = spawn('sleep', ['60'], { stdio: 'ignore' });          // a live process that is no launcher
  try {
    fs.writeFileSync(LOCK, String(other.pid));
    const old = Date.now() / 1000 - 61;
    fs.utimesSync(LOCK, old, old);
    await ensureAgentBrowser({ ready: async () => fs.existsSync(CALLS), timeoutMs: 3000, intervalMs: 50 });
    assert.equal(calls().length, 1);
    assert.equal(fs.existsSync(LOCK), false);
  } finally { other.kill(); }
});

// ---- `sc browser`: what the user asks for may take focus, open the extension's store page and print what to do next ----------

const osa = () => (fs.existsSync(OSA_CALLS) ? fs.readFileSync(OSA_CALLS, 'utf8').trim().split('\n') : []);   // one argument a line
const raise = pid => ['-e', `tell application "System Events" to tell (first process whose unix id is ${pid}) to set frontmost to true`,
  '-e', `tell application "System Events" to count windows of (first process whose unix id is ${pid})`];
const OPEN_LINE = () => `-na Google Chrome --args --user-data-dir=${AGENT_PROFILE} --no-first-run --no-default-browser-check`;   // no -g: the user asked
const IS_OPEN = () => `Agent browser is open (profile ${AGENT_PROFILE}).`;
const STEPS = () => `One-time setup, in the agent browser:
  1. Type chrome://extensions in the address bar and press Return.
  2. Turn on Developer mode (top right).
  3. Click Load unpacked.
  4. Choose this folder: ${path.resolve(import.meta.dirname, '../extension')}
Then sign in to the sites your agents need. Logins stay in this browser.`;
const printed = async () => { const lines = []; await openAgentBrowser({ print: l => lines.push(l) }); return lines.join('\n'); };

test('bringToFront asks System Events for the process by its unix id: true only when that works and the process has a window', () => {
  reset();
  fs.writeFileSync(OSA_COUNT, '2\n');
  assert.equal(bringToFront(4321), true);
  assert.deepEqual(osa(), raise(4321));
  fs.writeFileSync(OSA_COUNT, '0\n');                              // found, but nothing to show
  assert.equal(bringToFront(4321), false);
  fs.writeFileSync(OSA_COUNT, 'missing value\n');
  assert.equal(bringToFront(4321), false);
  fs.writeFileSync(OSA_COUNT, '2\n');
  fs.writeFileSync(OSA_FAILS, '');                                 // a window counted, but osascript exits 1
  assert.equal(bringToFront(4321), false);
  fs.rmSync(OSA_COUNT);                                            // osascript exits 1: not allowed to, or no such process
  assert.equal(bringToFront(4321), false);
  process.env.SC_OSASCRIPT = `${HOME}/no-such-osascript`;
  try { assert.equal(bringToFront(4321), false); } finally { process.env.SC_OSASCRIPT = OSA; }
});

// Chrome drops a chrome:// address given on its command line: a window opens on the New Tab page, and the user types it.
test('sc browser on a fresh profile opens a window with no address and prints the steps', async () => {
  reset();
  const r = await cli('browser');
  assert.deepEqual([r.code, r.err], [0, ''], JSON.stringify(r));
  assert.match(r.out, /Load unpacked/);
  assert.match(r.out, /\/extension$/m);
  assert.equal(r.out, STEPS());
  assert.deepEqual(calls(), [OPEN_LINE()]);
  assert.equal(fs.statSync(AGENT_PROFILE).mode & 0o777, 0o700);
  assert.ok(fs.existsSync(`${AGENT_PROFILE}/NativeMessagingHosts/com.superficialcontrol.bridge.json`));
  assert.deepEqual(osa(), []);                                     // no browser to raise
  assert.equal(fs.existsSync(`${AGENT_PROFILE}/External Extensions`), false, 'a clone has its own build: the store one beside it would be a second');
  assert.equal(fs.existsSync(LOCK), false);                        // not an agent's start: no lock
});

// The npm package has no extension/ folder beside bridge/: there is nothing to load unpacked, and the store has the extension.
test('sc browser from the npm copy of the bridge opens the Chrome Web Store page and says to add the extension', () => {
  reset();
  const dir = `${HOME}/npm copy`;                                  // (a path with a space, as a home folder can have)
  fs.cpSync(path.join(import.meta.dirname, '../bridge'), `${dir}/bridge`, { recursive: true });
  fs.writeFileSync(`${dir}/package.json`, '{"type":"module"}');
  const r = spawnSync(process.execPath, [`${dir}/bridge/cli.js`, 'browser'], { encoding: 'utf8', env: process.env });
  assert.deepEqual([r.status, r.stderr], [0, '']);
  assert.equal(r.stdout.trim(), `One-time setup: Chrome adds the Superficial extension to the agent browser by itself, and asks you about it.
  Click Enable extension. (If it does not ask, click the button on the Chrome Web Store page that is open there.)
Then sign in to the sites your agents need. Logins stay in this browser.`);
  assert.deepEqual(calls(), [`${OPEN_LINE()} ${STORE}`]);
  assert.deepEqual(JSON.parse(fs.readFileSync(`${AGENT_PROFILE}/External Extensions/${STORE_ID}.json`, 'utf8')), { external_update_url: 'https://clients2.google.com/service/update2/crx' }, 'Chrome installs it as it starts');
  fs.rmSync(dir, { recursive: true, force: true });
});

// install.js writes SC_NODE, if set, into host.sh, which the user's own Chrome runs too: registering here always names the node that runs this.
test('the host is registered with the node that runs sc browser, not one SC_NODE holds', () => {
  reset();
  const dir = fs.mkdtempSync(`${HOME}/copy-`);                     // install.js writes host.sh next to itself: not this clone's
  fs.cpSync(path.join(import.meta.dirname, '../bridge'), `${dir}/bridge`, { recursive: true });
  fs.writeFileSync(`${dir}/package.json`, '{"type":"module"}');
  const r = spawnSync(process.execPath, [`${dir}/bridge/cli.js`, 'browser'], { encoding: 'utf8', env: { ...process.env, SC_NODE: '/old/node' } });
  assert.equal(r.status, 0, r.stderr);
  const wrapper = fs.readFileSync(`${dir}/bridge/host.sh`, 'utf8');
  assert.ok(wrapper.includes(`exec "${stableNode()}" `), wrapper);
});

test('sc browser when installed and not running: starts Chrome on the profile, not in the background, with no page', async () => {
  reset();
  install();
  const r = await cli('browser');
  assert.deepEqual([r.code, r.err, r.out], [0, '', IS_OPEN()], JSON.stringify(r));
  assert.deepEqual(calls(), [OPEN_LINE()]);
});

test('sc browser says plainly when Chrome cannot be started, and exits 1', async () => {
  reset();
  fs.writeFileSync(OPEN_FAILS, '');
  const r = await cli('browser');
  assert.equal(r.code, 1, JSON.stringify(r));
  assert.match(r.err, /^error: Could not start Google Chrome for the agent browser\./);
  assert.equal(r.out, '');                                         // no steps for a browser that is not there
  assert.equal(calls().length, 1);
});

test('sc browser says plainly when the profile folder cannot be made, and exits 1', async () => {
  reset();
  fs.writeFileSync(AGENT_PROFILE, 'a file where the profile folder belongs');
  const r = await cli('browser');
  assert.equal(r.code, 1, JSON.stringify(r));
  assert.equal(r.err, `error: ${CLI_COULD_NOT_START()}`);
  assert.equal(r.out, '');
  assert.equal(fs.existsSync(CALLS), false);
});

test('sc browser with the agent browser running and no extension in it: asks that Chrome for a window and prints the steps', async () => {
  reset();
  const chrome = await standInChrome();
  try {
    assert.equal(await printed(), STEPS());
    assert.deepEqual(calls(), [OPEN_LINE()]);
    assert.deepEqual(osa(), []);                                   // nothing to raise before the extension is in
  } finally { await stopChrome(chrome); }
});

test('sc browser with the agent browser running and the extension in it: raises that process, starts nothing', async () => {
  reset();
  install();
  fs.writeFileSync(OSA_COUNT, '1\n');
  const chrome = await standInChrome();
  try {
    assert.equal(await printed(), IS_OPEN());
    assert.deepEqual(osa(), raise(chrome.pid));
    assert.equal(fs.existsSync(CALLS), false);
  } finally { await stopChrome(chrome); }
});

// The side panel sends the user to `sc browser` when the agent browser does not connect, so even when it is up and set up, the
// command writes the native host registration again.
const HOST_FILE = () => `${AGENT_PROFILE}/NativeMessagingHosts/com.superficialcontrol.bridge.json`;
for (const [what, before] of [['missing', null], ['pointing at another checkout', '{"path":"/old/checkout/bridge/host.sh"}']]) {
  test(`sc browser with the agent browser running and the extension in it registers the native host again: it was ${what}`, async () => {
    reset();
    install();
    if (before) { fs.mkdirSync(path.dirname(HOST_FILE()), { recursive: true }); fs.writeFileSync(HOST_FILE(), before); }
    fs.writeFileSync(OSA_COUNT, '1\n');
    const chrome = await standInChrome();
    try {
      assert.equal(await printed(), IS_OPEN());
      assert.equal(JSON.parse(fs.readFileSync(HOST_FILE(), 'utf8')).path, path.resolve(import.meta.dirname, '../bridge/host.sh'));
      assert.deepEqual(osa(), raise(chrome.pid));                  // and it was still raised, not started again
      assert.equal(fs.existsSync(CALLS), false);
    } finally { await stopChrome(chrome); }
  });
}

test('sc browser with the agent browser running and the extension in it, but the host cannot be registered: says so, and raises nothing', async () => {
  reset();
  install();
  fs.writeFileSync(`${AGENT_PROFILE}/NativeMessagingHosts`, 'a file where install.js wants a folder');
  fs.writeFileSync(OSA_COUNT, '1\n');
  const chrome = await standInChrome();
  try {
    await assert.rejects(printed(), { message: CLI_COULD_NOT_START() });
    assert.deepEqual(osa(), []);
    assert.equal(fs.existsSync(CALLS), false);
  } finally { await stopChrome(chrome); }
});

for (const [why, count] of [['it cannot be raised', null], ['it has no window', '0\n']]) {
  test(`sc browser with the agent browser running and the extension in it, but ${why}: starts Chrome on the profile again, which opens a window`, async () => {
    reset();
    install();
    if (count) fs.writeFileSync(OSA_COUNT, count);
    const chrome = await standInChrome();
    try {
      assert.equal(await printed(), IS_OPEN());
      assert.deepEqual(osa(), raise(chrome.pid));
      assert.deepEqual(calls(), [OPEN_LINE()]);
    } finally { await stopChrome(chrome); }
  });
}
