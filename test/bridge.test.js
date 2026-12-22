// The native host with this test in Chrome's place, and scripts/store.js with a stand-in for the store: the real browser, bridge and store are never touched.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = path.resolve(import.meta.dirname, '..');
const SC_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-bridge-'));
process.env.SC_HOME = SC_HOME;
process.env.SC_BROWSER = 'main';                    // (the host here is not on the agent profile)
const { BrowserClient } = await import('../bridge/client.js');

// Long enough to cross the socket in many pieces, and full of characters of two and three bytes that a piece can end inside.
const TEXT = 'Ąžuolas šlama, čiulba žvirblių pulkelis. 日本語の長い文章です。'.repeat(3000);
const PAGE = 'Expected "Paid" but the page shows: Account balance 1234';
const seen = [];                                        // the calls Chrome got
const said = [];                                        // and the rest of what it got (hello, choice)
let host;
// What Chrome sends the host: a 4-byte length and JSON.
function toHost(msg) {
  const body = Buffer.from(JSON.stringify(msg));
  const head = Buffer.alloc(4); head.writeUInt32LE(body.length);
  host.stdin.write(Buffer.concat([head, body]));
}
before(async () => {
  host = spawn(process.execPath, [path.join(root, 'bridge/host.js')], { env: { ...process.env }, stdio: ['pipe', 'pipe', 'inherit'] });
  let buf = Buffer.alloc(0);
  await new Promise(ready => host.stdout.on('data', d => {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) {
      const end = 4 + buf.readUInt32LE(0);
      const m = JSON.parse(buf.subarray(4, end)); buf = buf.subarray(end);
      if (m.type === 'hello') ready();
      if (!m.tool) { said.push(m); continue; }
      seen.push(m);
      const answer = m.args.elsewhere ? { moved: 'agent', error: 'This call is for the other browser.', ...(m.args.told && { told: m.args.told }) }
        : m.tool === 'get_page_text' ? { error: PAGE } : { content: [{ type: 'text', text: m.tool === 'read_page' ? TEXT : 'ok' }] };
      toHost({ id: m.id, ...answer });
    }
  }));
});
after(() => { host.kill(); fs.rmSync(SC_HOME, { recursive: true, force: true }); });

async function call(tool, args) {
  const c = new BrowserClient('Test');
  try { return await c.call(tool, args); } finally { c.close(); }
}

test('a long text in Lithuanian and Japanese reaches Chrome as it was sent', async () => {
  assert.ok(Buffer.byteLength(TEXT) > 100 * 1024);
  await call('computer', { text: TEXT });
  assert.ok(seen.at(-1).args.text === TEXT, 'what Chrome got is what was sent');
});

test('and one from Chrome reaches the client as it was', async () => {
  const [r] = await call('read_page');
  assert.ok(r.text === TEXT, 'what the client got is what Chrome sent');
});

// Chrome drops a native host that sends it more than 1 MB, and with it every agent's tabs.
test('a call too big for Chrome gets an error that says what to do and is not sent; other clients go on', async () => {
  const from = seen.length;
  await assert.rejects(call('computer', { text: 'x'.repeat(1024 * 1024) }), /shorter text.*smaller pieces/);
  assert.deepEqual(await call('tabs_context'), [{ type: 'text', text: 'ok' }]);
  assert.deepEqual(seen.slice(from).map(m => m.tool), ['tabs_context']);
});

test('the bridge log names the tool that failed but not its message, which can hold page text; only the user can read the log', async () => {
  const client = new Client({ name: 'bridge-test', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'bridge/mcp.js')], env: { ...process.env } }));
  try {
    const r = await client.callTool({ name: 'get_page_text', arguments: {} });
    assert.equal(r.content[0].text, PAGE, 'the agent still gets the message');
  } finally { await client.close(); }
  const log = fs.readFileSync(`${SC_HOME}/bridge.log`, 'utf8');
  assert.match(log, /mcp get_page_text error$/m);
  assert.doesNotMatch(log, /Account balance/);
  assert.equal(fs.statSync(`${SC_HOME}/bridge.log`).mode & 0o777, 0o600);
});

// The user's choice of browser (paths.js): the extension writes it through the host, and each call carries it, so that both browsers see the
// same one. A client with SC_BROWSER says so in its hello, and the extension never moves it.
const CHOICE = `${SC_HOME}/browser`;
const rawCall = async (hello, args = {}) => {          // one call over a socket of its own, as a shim would; the answer as it came
  const sock = net.createConnection(`${SC_HOME}/run/${host.pid}.sock`);
  sock.write(`${JSON.stringify({ hello })}\n${JSON.stringify({ id: 7, tool: 'tabs_context', args })}\n`);
  const reply = JSON.parse(await new Promise(r => sock.once('data', r)));
  sock.end();
  return reply;
};

test('each call carries pinned, as the client said it, and the choice as the file has it at that moment', async () => {
  fs.rmSync(CHOICE, { force: true });
  await call('tabs_context');                           // this process has SC_BROWSER=main
  assert.deepEqual([seen.at(-1).pinned, seen.at(-1).choice], [true, null]);
  fs.writeFileSync(CHOICE, 'agent');
  await call('tabs_context');
  assert.deepEqual([seen.at(-1).pinned, seen.at(-1).choice], [true, 'agent']);
  await rawCall({ name: 't', pinned: false });          // no SC_BROWSER
  assert.deepEqual([seen.at(-1).pinned, seen.at(-1).choice], [false, 'agent']);
  await rawCall({ name: 'old' });                       // a client from before all this could not follow a move: as one that is pinned
  assert.deepEqual([seen.at(-1).pinned, seen.at(-1).choice], [true, 'agent']);
  fs.rmSync(CHOICE);
});

// Said once: a browser that heard it with every call would take each for a fresh decision, and undo a move the user makes there later.
test('the first call of a connection that a move made says moved; the ones after it do not, nor does any other connection', async () => {
  const from = seen.length;
  const sock = net.createConnection(`${SC_HOME}/run/${host.pid}.sock`);
  sock.write([{ hello: { name: 'x', moved: true } }, { id: 1, tool: 'tabs_context' }, { id: 2, tool: 'tabs_context' }].map(m => `${JSON.stringify(m)}\n`).join(''));
  for (let i = 0; i < 500 && seen.length < from + 2; i++) await new Promise(r => setTimeout(r, 10));
  sock.end();
  assert.deepEqual(seen.slice(from).map(m => m.moved), [true, undefined]);
  await rawCall({ name: 'x' });
  assert.equal('moved' in seen.at(-1), false);
});

test('"choose" from the extension writes the choice for the user alone (null removes it), and is answered with it', async () => {
  const answers = () => said.filter(m => m.type === 'choice');
  for (const choice of ['agent', 'main', null, null]) {
    const before = answers().length;
    toHost({ type: 'choose', choice });
    for (let i = 0; i < 500 && answers().length === before; i++) await new Promise(r => setTimeout(r, 10));
    assert.deepEqual(answers().at(-1), { type: 'choice', choice });
    if (choice === null) assert.equal(fs.existsSync(CHOICE), false);
    else {
      assert.equal(fs.readFileSync(CHOICE, 'utf8'), choice);
      assert.equal(fs.statSync(CHOICE).mode & 0o777, 0o600);
    }
  }
});

test('a call that the extension did not run, for the other browser, reaches the client as it came, with what is to be told', async () => {
  assert.deepEqual(await rawCall({ name: 'x' }, { elsewhere: true }), { id: 7, moved: 'agent', error: 'This call is for the other browser.' });
  assert.deepEqual(await rawCall({ name: 'x' }, { elsewhere: true, told: 'You were moved.' }), { id: 7, moved: 'agent', error: 'This call is for the other browser.', told: 'You were moved.' });
});

// The README says `upload && submit`: an upload that did not go through must not be followed by the submit of an older draft.
// The script runs from a copy (it takes the zip from the folder above it), with a fetch that answers in the store's place and no waiting between checks.
test('store.js upload exits 1 unless the store says the upload succeeded', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-store-'));
  const put = (file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
  put('scripts/store.js', fs.readFileSync(path.join(root, 'scripts/store.js')));
  put('package.json', '{"type":"module"}');
  put('extension/manifest.json', '{"version":"1.0.0"}');
  put('dist/superficial-control-1.0.0.zip', 'zip');
  put('store.mjs', `globalThis.fetch = async url => new Response(/oauth2/.test(url) ? '{"access_token":"a"}' : /fetchStatus|projection/.test(url) ? process.env.STATUS : process.env.UPLOAD);
const later = setTimeout; globalThis.setTimeout = f => later(f, 0);`);
  const upload = (UPLOAD, STATUS = {}, publisherId = 'p') => {
    put('home/store.json', JSON.stringify({ clientId: 'i', clientSecret: 's', refreshToken: 't', publisherId }));
    return spawnSync(process.execPath, ['--import', path.join(dir, 'store.mjs'), path.join(dir, 'scripts/store.js'), 'upload'], { encoding: 'utf8',
      env: { HOME: path.join(dir, 'home'), SC_HOME: path.join(dir, 'home'), UPLOAD: JSON.stringify(UPLOAD), STATUS: JSON.stringify(STATUS) } });
  };
  const going = { uploadState: 'IN_PROGRESS' };
  for (const [status, r] of [
    [0, upload({ uploadState: 'SUCCEEDED' })],
    [0, upload(going, { lastAsyncUploadState: 'SUCCEEDED' })],
    [0, upload({ uploadState: 'SUCCESS' }, {}, '')],                  // the v1.1 API's word
    [1, upload({ uploadState: 'FAILURE' }, {}, '')],
    [1, upload(going, { lastAsyncUploadState: 'FAILED' })],
    [1, upload(going, { lastAsyncUploadState: 'IN_PROGRESS' })],      // still going after the wait
  ]) {
    assert.equal(r.status, status, r.stdout + r.stderr);
    assert.match(r.stdout, /upload of 1\.0\.0: \{[\s\S]*"uploadState"/, 'the reply is printed either way');
  }
  fs.rmSync(dir, { recursive: true, force: true });
});
