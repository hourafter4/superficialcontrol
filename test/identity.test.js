// Who is driving: harness detection, CLI sessions, and what the host tells the extension.
// Uses its own SC_HOME and its own host process; the real browser and bridge are never touched.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { identify, mcpName, projectOf } from '../bridge/identity.js';

const root = path.resolve(import.meta.dirname, '..');
// [pid, comm, args, tty] rows, nearest ancestor first
const chain = (...rows) => () => rows.map(([pid, comm, args = comm, tty = '??']) => ({ pid: String(pid), comm, args, tty }));
const noPs = () => assert.fail('ps was not needed');

test('a harness\'s own session ID is used without looking at processes', () => {
  const a = identify({ CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'a' }, noPs);
  assert.equal(a.name, 'Claude Code');
  assert.deepEqual(identify({ CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'a' }, noPs), a);
  assert.notEqual(identify({ CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'b' }, noPs).session, a.session);
  assert.equal(identify({ CODEX_THREAD_ID: 't' }, noPs).name, 'Codex');
  assert.equal(identify({ OPENCODE_SESSION_ID: 's' }, noPs).name, 'OpenCode');
  assert.equal(identify({ OMPCODE: '1', CLAUDECODE: '1', PI_SESSION_ID: 'p' }, noPs).name, 'omp');
});

test('a harness started from another one is not taken for it', () => {
  const env = { CLAUDE_CODE_SESSION_ID: 'a' };
  const tree = chain([30, '/bin/zsh'], [20, '/opt/homebrew/bin/codex'], [15, '/bin/zsh'], [10, 'claude']);
  assert.deepEqual(identify({ ...env, CODEX_THREAD_ID: 't' }, tree), { name: 'Codex', session: 'Codex:t' });
  const gemini = chain([30, '/bin/bash'], [20, 'node', 'node /opt/homebrew/bin/gemini'], [10, 'claude']);
  assert.deepEqual(identify({ ...env, GEMINI_CLI: '1' }, gemini), { name: 'Gemini CLI', session: 'Gemini CLI:20' });
  // The sandbox refused ps: the IDs still tell agents apart.
  assert.deepEqual(identify({ ...env, CODEX_THREAD_ID: 't' }, chain()), { name: 'Codex', session: 'Codex:t' });
});

test('the nearest harness process names the agent; its pid is the session', () => {
  const codex = pid => identify({}, chain([pid + 1, '/bin/zsh'], [pid, '/opt/homebrew/bin/codex'], [5, '-zsh', '-zsh', 'ttys001']));
  assert.equal(codex(20).name, 'Codex');
  assert.deepEqual(codex(20), codex(20));
  assert.notEqual(codex(20).session, codex(40).session);
  const name = (comm, args) => identify({}, chain([2, comm, args])).name;
  assert.equal(name('/Applications/Cursor.app/Contents/Frameworks/Cursor Helper (Plugin).app/Contents/MacOS/Cursor Helper (Plugin)'), 'Cursor');
  assert.equal(name('/Applications/Claude.app/Contents/MacOS/Claude'), 'Claude Desktop');
  assert.equal(name('/Applications/Windsurf.app/Contents/MacOS/Windsurf'), 'Windsurf');
});

test('harnesses that run as node or bun are found by their script', () => {
  const name = (comm, args) => identify({}, chain([2, comm, args])).name;
  assert.equal(name('node', 'node /opt/homebrew/bin/gemini -p hi'), 'Gemini CLI');
  assert.equal(name('/opt/homebrew/bin/node', '/opt/homebrew/bin/node --max-old-space-size=8192 /x/node_modules/@google/gemini-cli/bundle/gemini.js'), 'Gemini CLI');
  assert.equal(name('node', 'node /usr/local/lib/node_modules/@openai/codex/bin/codex.js'), 'Codex');
  assert.equal(name('bun', 'bun /Users/me/.bun/bin/omp'), 'omp');
});

test('a path or argument that only mentions a harness does not match', () => {
  const name = (comm, args) => identify({}, chain([2, comm, args])).name;
  for (const [comm, args] of [
    ['/Users/me/claude/bin/server'], ['/Users/me/codex stuff/run'], ['/bin/zsh', '/bin/zsh -c codex exec hi'],
    ['node', 'node /Users/me/claude/server.js'], ['node', 'node /Users/me/codex/tool.js /opt/homebrew/bin/codex'],
    ['node', 'node build.js --for claude'], ['/Applications/CodexBar.app/Contents/MacOS/CodexBar'], ['vim', 'vim /opt/homebrew/bin/gemini'],
  ]) assert.equal(name(comm, args), 'Terminal', args || comm);
});

test('without a harness the terminal is the session, then "cli"', () => {
  assert.deepEqual(identify({}, chain([3, '-zsh', '-zsh', 'ttys004'], [2, 'login', 'login', 'ttys004'])), { name: 'Terminal', session: 'ttys004' });
  assert.deepEqual(identify({}, chain([3, '/bin/sh'])), { name: 'Terminal', session: 'cli' });
  assert.deepEqual(identify({}, chain()), { name: 'Terminal', session: 'cli' });
});

test('MCP client names become display names; unknown ones stay as they are', () => {
  assert.deepEqual(['claude-code', 'codex-mcp-client', 'opencode', 'gemini-cli-mcp-client', 'cursor-vscode', 'claude-ai', 'omp-coding-agent', 'my-claude-code-fork'].map(mcpName),
    ['Claude Code', 'Codex', 'OpenCode', 'Gemini CLI', 'Cursor', 'Claude Desktop', 'omp', 'my-claude-code-fork']);
});

test('the project is the folder name, left out for home, / and temp folders', () => {
  assert.equal(projectOf('/Users/me/my-app', '/Users/me'), 'my-app');
  assert.equal(projectOf('/Users/me/tmp', '/Users/me'), 'tmp');
  for (const d of ['/Users/me', '/', '/private/tmp', '/tmp/x/y', '/private/var/folders/ab/cd/T/job', os.tmpdir()]) assert.equal(projectOf(d, '/Users/me'), undefined, d);
});

// ---- a real host, with this test in Chrome's place ----
const SC_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-identity-'));
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(SC_|CLAUDE|CODEX|OPENCODE|GEMINI|CURSOR|PI_)/.test(k)));
const seen = [];                                        // messages the extension would get
let host;
before(async () => {
  host = spawn(process.execPath, [path.join(root, 'bridge/host.js')], { env: { ...clean, SC_HOME, SC_BROWSER: 'main' }, stdio: ['pipe', 'pipe', 'inherit'] });
  let buf = Buffer.alloc(0);
  await new Promise(ready => host.stdout.on('data', d => {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) {
      const end = 4 + buf.readUInt32LE(0);
      const m = JSON.parse(buf.subarray(4, end)); buf = buf.subarray(end);
      if (m.type === 'hello') ready();
      if (!m.tool) continue;
      seen.push(m);
      const body = Buffer.from(JSON.stringify({ id: m.id, content: [{ type: 'text', text: 'ok' }] }));
      const head = Buffer.alloc(4); head.writeUInt32LE(body.length);
      host.stdin.write(Buffer.concat([head, body]));
    }
  }));
});
after(() => { host.kill(); fs.rmSync(SC_HOME, { recursive: true, force: true }); });

// Runs the CLI `times` times from one shell; `argv0` is what ps shows for that shell.
async function cli({ env = {}, argv0 = 'sh', times = 1, cwd = root }) {
  const from = seen.length;
  const one = `"${process.execPath}" "${path.join(root, 'bridge/cli.js')}" tabs_context`;
  const p = spawn('/bin/sh', ['-c', `${Array(times).fill(one).join(' && ')}; exit $?`], { argv0, cwd, env: { ...clean, SC_HOME, SC_BROWSER: 'main', ...env }, stdio: 'ignore' });
  assert.equal(await new Promise(r => p.on('close', r)), 0);
  return seen.slice(from);
}

test('CLI calls from one agent share a session; another agent gets its own', async () => {
  const [a1, a2] = await cli({ argv0: 'codex', times: 2 });
  const [b] = await cli({ argv0: 'codex' });
  assert.equal(a1.name, 'Codex');
  assert.equal(a1.session, a2.session);
  assert.notEqual(a1.session, b.session);
  const [c] = await cli({ env: { CLAUDE_CODE_SESSION_ID: 'one' } });
  const [d] = await cli({ env: { CLAUDE_CODE_SESSION_ID: 'two' } });
  assert.equal(c.name, 'Claude Code');
  assert.notEqual(c.session, d.session);
});

test('the host forwards who; SC_* variables fill it in and override', async () => {
  const dir = fs.mkdtempSync(path.join(root, '.profiles-identity-'));
  try {
    const [m] = await cli({ cwd: dir, env: { SC_NAME: 'Bench', SC_SESSION: 's1', SC_MODEL: 'some-model', SC_TASK: 'find flights' } });
    assert.deepEqual(m, { id: m.id, session: 'n:s1', name: 'Bench', who: { via: 'cli', project: path.basename(dir), model: 'some-model', task: 'find flights' }, tool: 'tabs_context', args: {}, pinned: true, choice: null });
  } finally { fs.rmSync(dir, { recursive: true }); }
  const [bare] = await cli({ cwd: os.tmpdir(), env: { SC_SESSION: 's2' } });
  assert.deepEqual(bare.who, { via: 'cli' });
});

test('the MCP server names the harness and passes task and model through', async () => {
  const client = new Client({ name: 'claude-code', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'bridge/mcp.js')], env: { ...clean, SC_HOME, SC_BROWSER: 'main' }, cwd: '/' }));
  try {
    assert.match(client.getInstructions(), /task and model/);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.filter(t => t.inputSchema.properties.task && t.inputSchema.properties.model).map(t => t.name).sort(), ['navigate', 'tabs_create']);
    const args = { url: 'example.com', task: 'find flights', model: 'some-model' };
    await client.callTool({ name: 'navigate', arguments: args });
    const m = seen.at(-1);
    assert.deepEqual([m.name, m.who, m.args], ['Claude Code', { via: 'mcp' }, args]);
  } finally { await client.close(); }
});

test('a client from before "who" still works', async () => {
  const sock = net.createConnection(`${SC_HOME}/run/${host.pid}.sock`);
  sock.write(`${JSON.stringify({ hello: { name: 'old', session: 'x' } })}\n${JSON.stringify({ id: 7, tool: 'tabs_context' })}\n`);
  const reply = JSON.parse(await new Promise(r => sock.once('data', r)));
  sock.end();
  assert.deepEqual(reply, { id: 7, content: [{ type: 'text', text: 'ok' }] });
  const m = seen.at(-1);
  assert.deepEqual(m, { id: m.id, session: 'n:x', name: 'old', tool: 'tabs_context', args: {}, pinned: true, choice: null });      // (one that does not say is as one that is pinned)
});

test('calls made in parallel before the connection is up share one session', async () => {
  process.env.SC_HOME = SC_HOME;
  process.env.SC_BROWSER = 'main';
  const { BrowserClient } = await import('../bridge/client.js');
  const c = new BrowserClient('Parallel');
  const from = seen.length;
  await Promise.all([1, 2, 3].map(() => c.call('tabs_context')));
  c.close();
  const mine = seen.slice(from).filter(m => m.name === 'Parallel');
  assert.equal(mine.length, 3);
  assert.equal(new Set(mine.map(m => m.session)).size, 1);
});
