import os from 'node:os';
// The MCP shim speaks real MCP over stdio: list tools, call one through to the browser.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const SC_HOME = `${os.tmpdir()}/sc-mcp`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch } = await import('./launch.js');
const { serve } = await import('./server.js');
let ctx, srv, base, client;

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx } = await launch({ scHome: SC_HOME, profile: '.profiles/mcp' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await new Promise(r => setTimeout(r, 100));
  client = new Client({ name: 'mcp-test', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ['bridge/mcp.js'], env: { ...process.env, SC_HOME } }));
});
after(async () => { await client?.close(); await ctx?.close(); srv?.close(); });

test('lists the tool contract', async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(t => t.name).sort(),
    ['browser_batch', 'computer', 'file_upload', 'form_input', 'get_page_text', 'navigate', 'read_page', 'request_user', 'tabs_close', 'tabs_context', 'tabs_create']);
});

test('the agent is told to close its tabs when its task is done: in the server\'s instructions and where it opens and closes them', async () => {
  assert.match(client.getInstructions(), /close the tabs you opened \(tabs_close\)/);
  const { tools } = await client.listTools();
  for (const name of ['navigate', 'tabs_create', 'tabs_close']) assert.match(tools.find(t => t.name === name).description, /close .*when your task is done/i, name);
});

test('the agent is told its tabs open in the agent browser, not in the user\'s own Chrome', () => {
  assert.match(client.getInstructions(), /^Your tabs open in the agent browser, a separate Chrome the user keeps for agents \(it starts on your first call\), not in the user's own Chrome\. /);
});

test('read_page takes full: true, to list everything again when nothing changed', async () => {
  const { tools } = await client.listTools();
  assert.equal(tools.find(t => t.name === 'read_page').inputSchema.properties.full.type, 'boolean');
});

test('computer takes value as text and to_text to scroll to, and browser_batch takes a computer action as its tool', async () => {
  const { tools } = await client.listTools();
  const props = tools.find(t => t.name === 'computer').inputSchema.properties;
  assert.equal(props.value.type, 'string');
  assert.equal(props.to_text.type, 'string');
  const r = await client.callTool({ name: 'browser_batch', arguments: { actions: [{ tool: 'wait', duration: 0.1 }] } });
  assert.notEqual(r.isError, true);
  assert.match(r.content[0].text, /^1\. computer wait: Waited\./);
});

test('scroll to_text goes through to an extension that says it has it', async () => {
  await client.callTool({ name: 'navigate', arguments: { url: `${base}/list.html` } });
  const r = await client.callTool({ name: 'computer', arguments: { action: 'scroll', to_text: 'Catalogue' } });
  assert.notEqual(r.isError, true, r.content[0].text);
  assert.match(r.content[0].text, /^"Catalogue" is already on screen\./);
});

test('calls through to the browser; errors come back as isError', async () => {
  const r = await client.callTool({ name: 'navigate', arguments: { url: `${base}/list.html` } });
  assert.match(r.content[0].text, /Catalogue/);
  const bad = await client.callTool({ name: 'computer', arguments: { action: 'left_click', ref: 'ref_404' } });
  assert.equal(bad.isError, true);
  assert.match(bad.content[0].text, /stale or not found/);
});
