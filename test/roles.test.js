// Which browser a host serves: the role comes from its parent's command line and goes into its socket name and hello.
// Own SC_HOME and own host processes (a shell stands in for Chrome); the real browser and bridge are never touched.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { roleOf, parentCommand, browserCommand } from '../bridge/agent-browser.js';
import { HOME_DIR, RUN_DIR, sockPath, parseSock, stableNode } from '../bridge/paths.js';

const root = path.resolve(import.meta.dirname, '..');
const hostJs = path.join(root, 'bridge/host.js');
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('SC_')));
const homes = [];
after(() => { for (const d of homes) fs.rmSync(d, { recursive: true, force: true }); });
const tmpHome = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-roles-')); homes.push(d); return d; };
const apps = tmpHome();                                 // where the hosts look for Google Chrome: here it is
fs.mkdirSync(`${apps}/Google Chrome.app`);

test('roleOf says agent only for the whole --user-data-dir=<profile> argument', () => {
  const p = '/h/agent-browser';
  assert.equal(roleOf(`/A/Google Chrome --user-data-dir=${p} --no-first-run`, p), 'agent');
  assert.equal(roleOf(`/A/Google Chrome --no-first-run --user-data-dir=${p}`, p), 'agent');
  assert.equal(roleOf('/A/Google Chrome --user-data-dir=/h/My Profile/agent-browser --x', '/h/My Profile/agent-browser'), 'agent');
  assert.equal(roleOf(`/A/Google Chrome --user-data-dir=${p}-old --user-data-dir=${p} --x`, p), 'agent');
  for (const cmd of [
    `/A/Google Chrome --user-data-dir=${p}-old --no-first-run`, `/A/Google Chrome --user-data-dir="${p}"`,
    '/A/Google Chrome --user-data-dir=/h/other', '/A/Google Chrome --no-first-run', '',
  ]) assert.equal(roleOf(cmd, p), 'main', cmd);
});

test('socket names carry the role', () => {
  assert.equal(sockPath('main', 7), `${RUN_DIR}/7.sock`);
  assert.equal(sockPath('agent', 7), `${RUN_DIR}/7.agent`);
  assert.equal(sockPath('agent'), `${RUN_DIR}/${process.pid}.agent`);
  assert.deepEqual(parseSock('123.sock'), { pid: 123, role: 'main' });
  assert.deepEqual(parseSock('123.agent'), { pid: 123, role: 'agent' });
  assert.deepEqual(parseSock('123.agent.sock'), { pid: 123, role: 'agent' });    // a host from before the name changed
  for (const f of ['agent-launch.lock', 'x.sock', '.sock', '123', '123.agent.bak', '123.agent.sock.bak', '123.main.sock', '']) assert.equal(parseSock(f), null, f);
});

test('parentCommand reads a live process and gives "" when ps cannot', () => {
  assert.match(parentCommand(process.pid), /node/);
  assert.equal(parentCommand(spawnSync('/usr/bin/true').pid), '');   // a process that is gone
  assert.equal(parentCommand(999999999), '');
});

// A host that is told "" takes its browser for the user's own Chrome for as long as it runs, so a ps that failed (no process could be made, say)
// is asked again; a ps that answered is believed, whether or not the answer has the flag.
test('parentCommand asks /bin/ps, asks once more when ps itself fails, and believes any answer', () => {
  const ps = (...steps) => {
    const calls = [];
    const run = (file, argv) => { calls.push([file, ...argv]); const step = steps[calls.length - 1]; if (step instanceof Error) throw step; return step; };
    return { run, calls };
  };
  const ask = ['/bin/ps', '-o', 'command=', '-p', '42'];
  let t = ps(new Error('spawn EAGAIN'), '  /A/Google Chrome --user-data-dir=/h/agent-browser\n');
  assert.equal(parentCommand(42, t.run), '/A/Google Chrome --user-data-dir=/h/agent-browser');
  assert.deepEqual(t.calls, [ask, ask]);
  t = ps(new Error('ps exited 1'), new Error('ps exited 1'), '/never asked a third time');
  assert.equal(parentCommand(42, t.run), '');
  assert.equal(t.calls.length, 2);
  t = ps('/A/Google Chrome --no-first-run\n', '/never asked twice');
  assert.equal(parentCommand(42, t.run), '/A/Google Chrome --no-first-run');
  assert.deepEqual(t.calls, [ask]);
});

test('the command to start the agent browser names node and this repo\'s CLI by absolute path', () => {
  assert.equal(browserCommand(), browserCommand(path.join(root, 'bridge/cli.js')));
  assert.equal(browserCommand('/a/b/bridge/cli.js'), `${stableNode()} /a/b/bridge/cli.js browser`, 'node may not be on PATH (Homebrew, Volta, nvm), or be an old one there');
  assert.equal(browserCommand('/a/cli.js', `${HOME_DIR}/node/bin/node`), `${HOME_DIR}/node/bin/node /a/cli.js browser`, 'the Node.js install.sh brought is not on PATH');
});

// It is typed into a shell, so a path with a space in it is quoted, the way JSON.stringify writes a string; one without is left as it is.
test('the command to start the agent browser quotes a path only when it has whitespace', () => {
  const node = stableNode();
  assert.equal(browserCommand('/Users/ann lee/sc/bridge/cli.js'), `${node} "/Users/ann lee/sc/bridge/cli.js" browser`);
  assert.equal(browserCommand('/tmp/a\tb/bridge/cli.js'), `${node} ${JSON.stringify('/tmp/a\tb/bridge/cli.js')} browser`);
  assert.equal(browserCommand('/My "Code"/bridge/cli.js'), `${node} "/My \\"Code\\"/bridge/cli.js" browser`);
  assert.equal(browserCommand('/Users/ann/sc-1.0/bridge/cli.js'), `${node} /Users/ann/sc-1.0/bridge/cli.js browser`);
  assert.equal(browserCommand('/a/cli.js', '/Users/ann lee/node'), '"/Users/ann lee/node" /a/cli.js browser');
});

// ---- real hosts, with this test in Chrome's place ----
const socks = home => fs.readdirSync(`${home}/run`).filter(f => parseSock(f));

// With `parentFlag`, a shell carrying that argument is the host's parent (the `; :` keeps it alive, so ps shows the
// flag in its command line). Without, this test is the parent. `hello` is the host's first native frame.
function startHost(home, parentFlag, env) {
  const opts = { env: { ...clean, SC_HOME: home, SC_APPS_DIR: apps, ...env }, stdio: ['pipe', 'pipe', 'inherit'] };
  const proc = parentFlag
    ? spawn('/bin/sh', ['-c', `"${process.execPath}" "${hostJs}"; :`, 'sh', parentFlag], opts)
    : spawn(process.execPath, [hostJs], opts);
  const closed = new Promise(done => proc.once('close', done));
  const hello = new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);                          // 4-byte little-endian length + JSON
    proc.stdout.on('data', d => {
      buf = Buffer.concat([buf, d]);
      if (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) resolve(JSON.parse(buf.subarray(4, 4 + buf.readUInt32LE(0))));
    });
    closed.then(() => reject(new Error('the host ended before its hello')));
  });
  return { pid: proc.pid, hello, stop: () => { proc.stdin.end(); return closed; } };
}

test('a host started by an agent-profile parent says agent', async () => {
  const home = tmpHome();
  const host = startHost(home, `--user-data-dir=${home}/agent-browser`);
  try {
    const hello = await host.hello;
    assert.equal(hello.role, 'agent');
    assert.match(hello.cmd, /bridge\/cli\.js browser$/);
    assert.deepEqual(hello, { type: 'hello', role: 'agent', canChoose: true, choice: null, cmd: browserCommand() });
    assert.match(socks(home).join(), /^\d+\.agent$/);
  } finally { await host.stop(); }
  assert.deepEqual(socks(home), []);                    // Chrome ending its side of the pipe ends the host and its socket
});

test('a host started by anything else says main', async () => {
  const home = tmpHome();
  const host = startHost(home);
  try {
    const hello = await host.hello;
    assert.deepEqual(hello, { type: 'hello', role: 'main', canChoose: true, choice: null, cmd: browserCommand() });
    assert.deepEqual(socks(home), [`${host.pid}.sock`]);
  } finally { await host.stop(); }
  assert.deepEqual(socks(home), []);
});

// The extension asks only where a separate browser can run, and names what starts it only there.
test('where a separate browser cannot run (no Google Chrome here), a host says no one can choose, and names no command', async () => {
  const home = tmpHome(), none = tmpHome();                // `none`: no apps here, and no ~/Applications
  const host = startHost(home, undefined, { HOME: none, SC_APPS_DIR: none });
  try {
    assert.deepEqual(await host.hello, { type: 'hello', role: 'main', canChoose: false, choice: null });
  } finally { await host.stop(); }
});

test('the hello says what the user chose, as the file has it', async () => {
  const home = tmpHome();
  fs.writeFileSync(`${home}/browser`, 'agent');
  const host = startHost(home);
  try {
    assert.equal((await host.hello).choice, 'agent');
  } finally { await host.stop(); }
});

// A client from before roles (0.3.4 and earlier, still running its old code) takes the newest file in RUN_DIR that ends in ".sock",
// whatever browser it is of: it must never be given the agent browser's.
test('the agent browser\'s socket is no file that a client from before roles picks up', async () => {
  const home = tmpHome();
  const main = startHost(home), agent = startHost(home, `--user-data-dir=${home}/agent-browser`);
  try {
    await Promise.all([main.hello, agent.hello]);
    assert.equal(socks(home).length, 2);
    assert.deepEqual(fs.readdirSync(`${home}/run`).filter(f => f.endsWith('.sock')), [`${main.pid}.sock`]);   // what 0.3.4 lists
  } finally { await Promise.all([main.stop(), agent.stop()]); }
});

test('the sweep clears dead sockets of both roles and leaves live ones and the launch lock', async () => {
  const home = tmpHome(), run = `${home}/run`, live = `${process.pid}.agent`;
  fs.mkdirSync(run, { recursive: true });
  for (const f of ['999999.sock', '999998.agent', '999997.agent.sock', live, 'agent-launch.lock']) fs.writeFileSync(`${run}/${f}`, '');
  const host = startHost(home);
  try {
    await host.hello;
    assert.deepEqual(fs.readdirSync(run).sort(), ['agent-launch.lock', live, `${host.pid}.sock`].sort());
  } finally { await host.stop(); }
});
