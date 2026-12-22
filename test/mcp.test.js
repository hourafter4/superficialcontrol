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
    ['browser_batch', 'computer', 'download', 'file_upload', 'find', 'form_input', 'get_page_text', 'navigate', 'read_page', 'request_user', 'tabs_close', 'tabs_context', 'tabs_create']);
});

test('the agent is told to close its tabs when its task is done: in the server\'s instructions and where it opens and closes them', async () => {
  assert.match(client.getInstructions(), /close the tabs you opened \(tabs_close\)/);
  const { tools } = await client.listTools();
  for (const name of ['navigate', 'tabs_create', 'tabs_close']) assert.match(tools.find(t => t.name === name).description, /close .*when your task is done/i, name);
});

test('the agent is told which browser it drives: the one SC_BROWSER or the user\'s choice says, else either', async () => {
  assert.match(client.getInstructions(), /they drive the user's own Chrome/);               // (launch.js sets SC_BROWSER=main)
  const { SC_BROWSER, ...unset } = process.env;
  const told = async env => {
    const c = new Client({ name: 't', version: '0' });
    await c.connect(new StdioClientTransport({ command: process.execPath, args: ['bridge/mcp.js'], env: { ...unset, SC_HOME, ...env } }));
    try { return c.getInstructions(); } finally { await c.close(); }
  };
  const agent = /your tabs open in the agent browser, a separate Chrome .*, not in the user's own Chrome\./;
  const moves = /The user can move you to the other browser at any time\./;    // not for a client that SC_BROWSER keeps in one
  const pinned = await told({ SC_BROWSER: 'agent' });
  assert.match(pinned, agent);
  assert.doesNotMatch(pinned, moves);
  assert.doesNotMatch(client.getInstructions(), moves);
  const free = await told({});
  assert.match(free, /they drive real Chrome: the user's own, or a separate one if the user chose that for this session\./);
  assert.match(free, moves);
  fs.writeFileSync(`${SC_HOME}/browser`, 'agent');                   // the answer for every agent
  try {
    const chosen = await told({});
    assert.match(chosen, agent);
    assert.match(chosen, moves);
  } finally { fs.rmSync(`${SC_HOME}/browser`); }
});

test('form_input and read_page say that a dropdown the page draws is chosen by the text of its option', async () => {
  const { tools } = await client.listTools();
  assert.match(tools.find(t => t.name === 'form_input').description, /dropdown the page draws itself.*visible text of the option, all of it as the listing says it \(a part of it is refused/);
  assert.match(tools.find(t => t.name === 'form_input').description, /A box you type in that offers a list takes the text only/);
  assert.match(tools.find(t => t.name === 'read_page').description, /dropdown the page draws is a combobox with its value/);
});

test('read_page takes full: true, to list everything again when nothing changed', async () => {
  const { tools } = await client.listTools();
  assert.equal(tools.find(t => t.name === 'read_page').inputSchema.properties.full.type, 'boolean');
});

test('computer takes value as text and to_text to scroll to', async () => {
  const { tools } = await client.listTools();
  const props = tools.find(t => t.name === 'computer').inputSchema.properties;
  assert.equal(props.value.type, 'string');
  assert.equal(props.to_text.type, 'string');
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

test('tabs_close needs no tabId and says so, and the model argument has no model name to copy', async () => {
  const { tools } = await client.listTools();
  const close = tools.find(t => t.name === 'tabs_close');
  assert.ok(!(close.inputSchema.required ?? []).includes('tabId'));
  assert.match(close.description, /with no tabId, all of them/);
  assert.match(client.getInstructions(), /It needs no tabId: it closes them all \(not a tab the user is using\) and says which\./);
  assert.doesNotMatch(tools.find(t => t.name === 'navigate').inputSchema.properties.model.description, /claude-/);
  await client.callTool({ name: 'navigate', arguments: { url: `${base}/list.html` } });         // a tab to close
  const r = await client.callTool({ name: 'tabs_close', arguments: {} });
  assert.notEqual(r.isError, true, r.content[0].text);
  assert.match(r.content[0].text, /^Closed tabId=\d+(, tabId=\d+)*\. Current tab: none$/);
  const none = await client.callTool({ name: 'tabs_close', arguments: {} });
  assert.equal(none.content[0].text, 'No tabs to close: this session has none open.');
});

// Told "still waiting" every 50 s, a model gives up after a few calls; Claude Code lets one call run long, so there the wait stays in the call, with progress
// notes between, until the user answers. Others (here, mcp-test) get each "still waiting".
test('request_user keeps waiting inside one call for Claude Code, with progress notes, and returns once the user is done; other clients get "still waiting"', async () => {
  const cc = new Client({ name: 'claude-code', version: '0' });
  await cc.connect(new StdioClientTransport({ command: process.execPath, args: ['bridge/mcp.js'], env: { ...process.env, SC_HOME } }));
  try {
    await cc.callTool({ name: 'navigate', arguments: { url: `${base}/login.html?long` } });
    let notes = 0;
    const waiting = cc.callTool({ name: 'request_user', arguments: { reason: 'Sign in', timeout_s: 1 } }, undefined, { onprogress: () => { notes++; }, timeout: 60000 });
    await new Promise(r => setTimeout(r, 3500));                      // three of the extension's 1 s waits go by inside the one call
    assert.ok(notes >= 2, `progress notes while it waits: ${notes}`);
    const done = await cc.callTool({ name: 'request_user', arguments: { user_done: true } });
    assert.match(done.content[0].text, /The user is done \("Sign in"\)/);
    assert.match((await waiting).content[0].text, /The user is done \("Sign in"\)/, 'the waiting call returns with the answer, not "still waiting"');
  } finally { await cc.close(); }
  await client.callTool({ name: 'navigate', arguments: { url: `${base}/login.html?short` } });
  const r = await client.callTool({ name: 'request_user', arguments: { reason: 'Sign in', timeout_s: 1 } });
  assert.match(r.content[0].text, /^Still waiting for the user[\s\S]*Call request_user again now\. Don't end your turn/);
  await client.callTool({ name: 'request_user', arguments: { user_done: true } });
});
