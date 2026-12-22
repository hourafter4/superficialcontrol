import os from 'node:os';
// The bridge and the browser extension are updated apart: the extension only when its owner reloads it. So what the bridge sends has to
// work for an extension that is older than it (the slips models make are fixed in the bridge), and an argument only a newer extension
// understands must not be sent to an older one, which would ignore it and report success. The extensions here are stand-ins on the
// host's socket that write down what they get: no browser is needed, and a real older extension would answer the same.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const SC_HOME = `${os.tmpdir()}/sc-compat`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
fs.mkdirSync(`${SC_HOME}/run`, { recursive: true, mode: 0o700 });

// What the stand-in answers: `caps` is what a new extension says when asked (an older one answers tabs_context with its list of tabs).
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

before(async () => {
  await new Promise(r => server.listen(`${SC_HOME}/run/${process.pid}.sock`, r));
  client = new Client({ name: 'compat-test', version: '0' });
  fs.mkdirSync(`${SC_HOME}/home`);                     // the server's home folder, for "~/"
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ['bridge/mcp.js'], env: { ...process.env, SC_HOME, SC_BROWSER: 'main', HOME: `${SC_HOME}/home` } }));   // the stand-in is on a main socket
});
after(async () => { await client?.close(); server.close(); });

test('a click written as "click", a ref as a number, and a key as value or key reach an older extension in the form it knows', async () => {
  got = [];
  await call('computer', { action: 'click', ref: 27 });
  await call('computer', { action: 'Double-Click', ref: 'ref28' });
  await call('computer', { action: 'key', key: 'Escape' });
  await call('computer', { action: 'key', value: 'Down' });
  await call('computer', { action: 'type', ref: '[ref_3]', value: 'Ada' });
  await call('form_input', { ref: 4, value: 'x' });
  assert.deepEqual(sent().map(c => c.args).map(({ action, ref, text }) => ({ action, ref, text })), [
    { action: 'left_click', ref: 'ref_27', text: undefined },
    { action: 'double_click', ref: 'ref_28', text: undefined },
    { action: 'key', ref: undefined, text: 'Escape' },
    { action: 'key', ref: undefined, text: 'Down' },
    { action: 'type', ref: 'ref_3', text: 'Ada' },
    { action: undefined, ref: 'ref_4', text: undefined },
  ]);
});

test('an item of a batch that names a computer action as its tool is sent as the computer call it is', async () => {
  got = [];
  await call('browser_batch', { actions: [{ tool: 'wait', duration: 0.1 }, { tool: 'click', ref: 5 }, { tool: 'computer', args: { action: 'click', ref: '6' } }, { tool: 'key', value: 'Tab' }] });
  assert.deepEqual(sent()[0].args.actions, [
    { tool: 'computer', args: { action: 'wait', duration: 0.1 } },
    { tool: 'computer', args: { action: 'left_click', ref: 'ref_5' } },
    { tool: 'computer', args: { action: 'left_click', ref: 'ref_6' } },
    { tool: 'computer', args: { action: 'key', value: 'Tab', text: 'Tab' } },
  ]);
});

test('a key without text is told in one line by the bridge, as an older extension would end in a TypeError', async () => {
  got = [];
  const r = await call('computer', { action: 'key' });
  assert.equal(r.isError, true);
  assert.equal(r.content[0].text, 'key needs text, e.g. {action: "key", text: "Escape"}');
  assert.deepEqual(sent(), [], 'nothing was sent');
});

test('an argument only a newer extension understands is not sent to one that does not say it has it; once it does, it is, and asked once', async () => {
  caps = null; got = [];
  const r = await call('computer', { action: 'scroll', to_text: 'Order #10237' });
  assert.equal(r.isError, true);
  assert.equal(r.content[0].text, "this browser's Superficial Control is older than this tool: reload the extension to use to_text");
  assert.deepEqual(sent(), [], 'nothing was sent');
  const b = await call('browser_batch', { actions: [{ tool: 'computer', args: { action: 'left_click', ref: 'ref_1' } }, { tool: 'scroll', to_text: 'x' }] });
  assert.equal(b.isError, true);
  assert.deepEqual(sent(), [], 'not even the first action of the batch');
  got = [];
  await call('computer', { action: 'scroll', scroll_direction: 'down' });
  assert.deepEqual(got.map(c => c.tool), ['computer'], 'what an older extension understands is sent without asking it anything');
  caps = ['to_text']; got = [];                        // the extension is reloaded
  const ok = await call('computer', { action: 'scroll', to_text: 'x' });
  assert.notEqual(ok.isError, true);
  assert.deepEqual(got.map(c => c.tool), ['tabs_context', 'computer']);
  assert.equal(sent()[0].args.to_text, 'x');
  got = [];
  await call('computer', { action: 'scroll', to_text: 'y' });
  assert.deepEqual(got.map(c => c.tool), ['computer'], 'it said so once');
});

test('a url wrapped in JSON, as weak models write it, is sent as the address inside; any other is sent as it is', async () => {
  got = [];
  for (const url of ['{"url":"https://example.com/a"}', '"https://example.com/b"', ' {"url": " https://example.com/c "} ', '"{\\"url\\":\\"https://example.com/d\\"}"',
    'https://example.com/e?q={"a":1}', 'back', 'example.com/f', '{"url":5}', '{not json']) await call('navigate', { url });
  await call('tabs_create', { url: '{"url":"https://example.com/g"}' });
  await call('browser_batch', { actions: [{ tool: 'navigate', args: { url: '"https://example.com/h"' } }, { tool: 'navigate', url: '{"url":"https://example.com/i"}' }] });
  assert.deepEqual(sent().filter(c => c.tool !== 'browser_batch').map(c => c.args.url), [
    'https://example.com/a', 'https://example.com/b', 'https://example.com/c', 'https://example.com/d',
    'https://example.com/e?q={"a":1}', 'back', 'example.com/f', '{"url":5}', '{not json', 'https://example.com/g']);
  assert.deepEqual(sent().at(-1).args.actions.map(a => a.args.url), ['https://example.com/h', 'https://example.com/i']);
});

// A server of its own for each of these: the rules come with the first reply of a session, and the one above has had its first long ago.
async function freshSession(run) {
  const c = new Client({ name: 'rules-test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: ['bridge/mcp.js'], env: { ...process.env, SC_HOME } }));
  try { return await run(c); } finally { await c.close(); }
}
test('the first reply of a session carries a few short rules, once: not the replies after it, nor an error', async () => {
  caps = ['to_text']; got = [];
  await freshSession(async c => {
    const bad = await c.callTool({ name: 'computer', arguments: { action: 'key' } });
    assert.equal(bad.isError, true);
    assert.doesNotMatch(bad.content[0].text, /Rules for this browser/, 'an error is not the first reply');
    const first = await c.callTool({ name: 'computer', arguments: { action: 'scroll', to_text: 'x' } });       // (asks the extension what it can do first: that is not a reply to the model)
    assert.equal(first.content.length, 1);
    const [head, ...note] = first.content[0].text.split('\n\n');
    assert.equal(head, 'ok computer', 'the reply itself comes first and is as it was');
    const lines = note.join('\n\n').split('\n');
    assert.ok(lines.length <= 6 && note.join('').length < 480, `${lines.length} lines, ${note.join('').length} characters`);
    for (const re of [/trust the listing and use its refs/, /return only what changed, so don't re-read the page after an action/, /No screenshots unless the question is visual/,
      /browser_batch/, /page's own forms and filters, not guessed URL parameters/, /request_user/]) assert.match(first.content[0].text, re);
    for (const name of ['read_page', 'navigate', 'tabs_context']) {
      const later = await c.callTool({ name, arguments: name === 'navigate' ? { url: 'https://example.com' } : {} });
      assert.doesNotMatch(later.content[0].text, /Rules for this browser/, `${name} after it`);
    }
  });
  await freshSession(async c => {                    // another session says them again, and in the first text of the reply
    const r = await c.callTool({ name: 'tabs_context', arguments: {} });
    assert.match(r.content[0].text, /^No tabs yet\.\n\nRules for this browser/);
  });
});

test('the schema says the actions one way and the refs as strings, whatever it takes', async () => {
  const { tools } = await client.listTools();
  const props = tools.find(t => t.name === 'computer').inputSchema.properties;
  assert.deepEqual(props.action.enum, ['left_click', 'double_click', 'triple_click', 'right_click', 'hover', 'left_click_drag', 'type', 'key', 'scroll', 'wait', 'screenshot']);
  assert.equal(props.ref.type, 'string');
  assert.equal(tools.find(t => t.name === 'form_input').inputSchema.properties.ref.type, 'string');
});

// Chrome takes a path that is not there, or a folder: it puts an unreadable empty file in the input, and the tool says "Attached".
test('file_upload is sent only with files that exist, by absolute path ("~/" is the home folder), alone or in a batch', async () => {
  got = [];
  const file = `${SC_HOME}/home/x.pdf`, link = `${SC_HOME}/link.pdf`;
  fs.writeFileSync(file, 'x');
  fs.symlinkSync(file, link);
  for (const bad of [`${SC_HOME}/none.pdf`, '~/none.pdf', 'package.json', SC_HOME, '~', `${file}/y`]) {       // (package.json is in the server's folder: relative)
    for (const r of [await call('file_upload', { ref: 'ref_1', paths: [file, bad] }),
      await call('browser_batch', { actions: [{ tool: 'computer', args: { action: 'left_click', ref: 'ref_1' } }, { tool: 'file_upload', ref: 'ref_1', paths: [bad] }] })]) {
      assert.equal(r.isError, true, bad);
      assert.ok(r.content[0].text.startsWith(`file_upload: ${JSON.stringify(bad)} is not a file`), r.content[0].text);
    }
  }
  assert.deepEqual(sent(), [], 'nothing was sent, not even the click before the upload in a batch');
  await call('file_upload', { ref: 'ref_1', paths: ['~/x.pdf', link] });
  await call('browser_batch', { actions: [{ tool: 'file_upload', args: { ref: 'ref_1', paths: ['~/x.pdf'] } }] });
  assert.deepEqual(sent()[0].args.paths, [file, link]);
  assert.deepEqual(sent()[1].args.actions[0].args.paths, [file]);
});

test('a tabId written as a string of digits is sent as the number, in a single call and in a batch', async () => {
  got = [];
  for (const name of ['read_page', 'tabs_close']) assert.notEqual((await call(name, { tabId: '123' })).isError, true, name);
  await call('browser_batch', { actions: [{ tool: 'computer', args: { action: 'left_click', ref: 'ref_1', tabId: '123' } }, { tool: 'get_page_text', tabId: '7' }, { tool: 'click', ref: 2, tabId: '8' }] });
  assert.deepEqual([sent()[0].args.tabId, sent()[1].args.tabId, ...sent()[2].args.actions.map(a => a.args.tabId)], [123, 123, 123, 7, 8]);
  const { tools } = await client.listTools();
  for (const name of ['read_page', 'tabs_close']) {
    const { properties, required = [] } = tools.find(t => t.name === name).inputSchema;
    assert.deepEqual([properties.tabId.type, required.includes('tabId')], ['number', false], name);
  }
  assert.equal((await call('read_page', { tabId: 'the first' })).isError, true, 'anything else is still refused');
});

test('request_user names the buttons that its card has', async () => {
  const { tools } = await client.listTools();
  assert.match(tools.find(t => t.name === 'request_user').description, /a card with "Done" \/ "Decline"\./);                        // (extension/content.js)
});

test('the schema of computer says that one wait takes at most 10 seconds', async () => {
  const { tools } = await client.listTools();
  assert.match(tools.find(t => t.name === 'computer').inputSchema.properties.duration.description, /wait.*at most 10 seconds/);
});
