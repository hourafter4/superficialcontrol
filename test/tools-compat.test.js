import os from 'node:os';
// The tools that came with find, expect and fields, as the MCP shim lists and sends them: the schema says them in few words, and an extension that is older than the
// shim (reloaded later) is not sent what it would ignore or refuse in a way the agent cannot read. The extension here is a stand-in on the host's socket (as in
// compat.test.js): no browser is needed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const SC_HOME = `${os.tmpdir()}/sc-tools-compat`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
fs.mkdirSync(`${SC_HOME}/run`, { recursive: true, mode: 0o700 });

// caps: what a new extension says when asked; an older one answers tabs_context with its list of tabs.
let caps = null, got = [];
const server = net.createServer(sock => {
  let buf = '';
  sock.on('data', d => {
    buf += d;
    for (let i; (i = buf.indexOf('\n')) >= 0;) {
      const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
      if (m.hello) continue;
      got.push({ tool: m.tool, args: m.args });
      const text = m.tool === 'tabs_context' && m.args.caps && caps ? `sc-caps ${JSON.stringify({ caps })}` : m.tool === 'tabs_context' ? 'No tabs yet.' : `ok ${m.tool}`;
      sock.write(JSON.stringify({ id: m.id, content: [{ type: 'text', text }] }) + '\n');
    }
  });
});
let client;
const call = (name, args) => client.callTool({ name, arguments: args });
const sent = () => got.filter(c => !(c.tool === 'tabs_context' && c.args.caps));
const tool = async name => (await client.listTools()).tools.find(t => t.name === name);

before(async () => {
  await new Promise(r => server.listen(`${SC_HOME}/run/${process.pid}.sock`, r));
  client = new Client({ name: 'tools-compat-test', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ['bridge/mcp.js'], env: { ...process.env, SC_HOME } }));
});
after(async () => { await client?.close(); server.close(); });

test('find takes one required argument, the words, and its description is short and says what comes back', async () => {
  const find = await tool('find');
  assert.deepEqual(find.inputSchema.required, ['query']);
  assert.equal(find.inputSchema.properties.query.type, 'string');
  assert.ok(find.description.length < 330, `${find.description.length} characters`);
  assert.match(find.description, /Up to 20 matches in read_page's format, with refs and the row or section each is in; says so when none match or several do/);
});

test('find, alone or in a batch, is not sent to an extension that does not say it has it; once it does, it is', async () => {
  caps = null; got = [];
  const r = await call('find', { query: 'add to cart' });
  assert.equal(r.isError, true);
  assert.equal(r.content[0].text, "this browser's Superficial Control is older than this tool: reload the extension to use find");
  assert.deepEqual(sent(), [], 'nothing was sent');
  const b = await call('browser_batch', { actions: [{ tool: 'computer', args: { action: 'left_click', ref: 'ref_1' } }, { tool: 'find', args: { query: 'x' } }] });
  assert.equal(b.isError, true);
  assert.deepEqual(sent(), [], 'not even the first action of the batch');
  caps = ['find']; got = [];                                   // the extension is reloaded
  const ok = await call('find', { query: 'add to cart' });
  assert.notEqual(ok.isError, true);
  assert.deepEqual(sent(), [{ tool: 'find', args: { query: 'add to cart' } }]);
});
