import os from 'node:os';
// The tools that came with find, expect, fields and download, as the MCP shim lists and sends them: the schema says them in few words, and an extension that is older than the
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

// A server of its own for each of these: what the bridge has learned about the extension (its caps) is kept for the life of the server.
async function fresh(run) {
  const c = new Client({ name: 'tools-compat-fresh', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: ['bridge/mcp.js'], env: { ...process.env, SC_HOME } }));
  try { return await run(c); } finally { await c.close(); }
}

test('download takes a url, a ref or an id, with none of them required by the schema, and its description is short and says what comes back', async () => {
  const dl = await tool('download');
  assert.deepEqual(dl.inputSchema.required ?? [], [], 'the extension says which one is missing');
  assert.deepEqual(Object.keys(dl.inputSchema.properties).sort(), ['filename', 'id', 'ref', 'tabId', 'timeout_s', 'url']);
  assert.equal(dl.inputSchema.properties.id.type, 'number');
  assert.equal(dl.inputSchema.properties.ref.type, 'string');
  assert.ok(dl.description.length < 420, `${dl.description.length} characters`);
  assert.match(dl.description, /^Download a file with the user's browser \(their sign-ins apply\) and get its path on disk: url \(a link's address\), ref \(click what starts the download\), or id \(wait for one a click started; replies say when a click starts one\)\. Waits up to 50 s, then says to call again with id\. filename \(with url\) names it inside the Downloads folder\.$/);
});

test('download, alone or in a batch, is not sent to an extension that does not say it has it; once it does, it is, as the extension takes it', async () => {
  caps = null; got = [];
  await fresh(async c => {
    const r = await c.callTool({ name: 'download', arguments: { url: 'https://example.com/a.zip' } });
    assert.equal(r.isError, true);
    assert.equal(r.content[0].text, "this browser's Superficial Control is older than this tool: reload the extension to use download");
    const b = await c.callTool({ name: 'browser_batch', arguments: { actions: [{ tool: 'computer', args: { action: 'left_click', ref: 'ref_1' } }, { tool: 'download', args: { id: 3 } }] } });
    assert.equal(b.isError, true);
    assert.deepEqual(sent(), [], 'nothing was sent, not even the first action of the batch');
    caps = ['download']; got = [];                             // the extension is reloaded
    await c.callTool({ name: 'download', arguments: { ref: 7 } });
    await c.callTool({ name: 'download', arguments: { url: 'https://example.com/a.zip', filename: 'reports/a.zip', timeout_s: 5, tabId: 4 } });
    await c.callTool({ name: 'download', arguments: { id: 12 } });
    await c.callTool({ name: 'browser_batch', arguments: { actions: [{ tool: 'download', ref: '[ref_4]' }] } });
    assert.deepEqual(sent().map(c => [c.tool, c.args]), [
      ['download', { ref: 'ref_7' }],
      ['download', { url: 'https://example.com/a.zip', filename: 'reports/a.zip', timeout_s: 5, tabId: 4 }],
      ['download', { id: 12 }],
      ['browser_batch', { actions: [{ tool: 'download', args: { ref: 'ref_4' } }] }],
    ]);
  });
});

test('expect is a few named keys on computer and on the batch and its items, form_input takes fields, and a key the schema has not is refused, not ignored', async () => {
  const props = async name => (await tool(name)).inputSchema.properties;
  const shape = { type: 'object', properties: { text: { type: 'string' }, gone: { type: 'string' }, url: { type: 'string', description: 'The address contains this, in its origin, path or hash (in the query string only if this has ? = or &)' }, ref: { type: 'string' }, value: { type: ['string', 'boolean', 'number'] } }, additionalProperties: false };
  const want = { ...shape, description: 'Check after the action, waiting up to 3 s; if it fails, the reply says what the page shows instead' };
  assert.deepEqual((await props('computer')).expect, want);
  const batch = await props('browser_batch');
  assert.deepEqual(batch.expect, want);
  assert.deepEqual(batch.actions.items.properties.expect, want);
  const form = await props('form_input');
  assert.deepEqual(Object.keys(form).sort(), ['expect', 'fields', 'ref', 'tabId', 'value'], 'a field or fields, and what to check after');
  assert.deepEqual(form.expect, want);
  assert.deepEqual((await props('navigate')).expect, want);
  assert.deepEqual((await tool('form_input')).inputSchema.required ?? [], [], 'neither ref nor value is required on its own');
  assert.deepEqual(form.fields.items.required, ['ref', 'value']);
  assert.equal(form.ref.type, 'string');
  assert.match((await tool('browser_batch')).description, /Add expect to an item to check its result in the same call: \{text: "Thank you"\} must be on the page \(gone, url, or ref with value work too\); if it does not hold, the batch stops there and says what the page shows\./);
  assert.match((await tool('browser_batch')).description, /\(form_input, find and the other tools work too\)/);
  assert.match((await tool('form_input')).description, /Several fields in one call: fields \[\{ref, value\}, \.\.\.\]; each result is said, and it stops at the first that fails\.$/);
  const r = await call('computer', { action: 'left_click', ref: 'ref_1', expect: { title: 'x' } });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /Unrecognized key: "title"/);
});

test('expect and fields are sent to an extension that says it has them, as the extension takes them; to one that does not, they are not sent', async () => {
  caps = null; got = [];
  await fresh(async c => {
    for (const [name, args] of [['computer', { action: 'left_click', ref: 'ref_1', expect: 'Thanks' }], ['form_input', { fields: [{ ref: 3, value: 'x' }] }],
      ['browser_batch', { actions: [{ tool: 'wait', duration: 0.1 }], expect: { text: 'x' } }], ['browser_batch', { actions: [{ tool: 'form_input', args: { ref: 'ref_1', value: 'x' }, expect: 'y' }] }]]) {
      const r = await c.callTool({ name, arguments: args });
      assert.equal(r.isError, true, name);
      assert.match(r.content[0].text, /^this browser's Superficial Control is older than this tool: reload the extension to use (expect|fields)$/, name);
    }
    assert.deepEqual(sent(), [], 'nothing was sent');
    caps = ['expect', 'fields']; got = [];
    await c.callTool({ name: 'computer', arguments: { action: 'click', ref: 7, expect: 'Thanks' } });
    await c.callTool({ name: 'computer', arguments: { action: 'left_click', ref: 7, expect: { contains: 'Thanks', absent: 'Loading', url_contains: '/done' } } });
    await c.callTool({ name: 'form_input', arguments: { fields: [{ ref: '[ref_3]', value: 'x' }, { ref: 4, value: true }] } });
    await c.callTool({ name: 'browser_batch', arguments: { actions: [{ tool: 'click', ref: 5, expect: 'Done' }, { tool: 'form_input', args: { ref: 6, value: 'x' } }], expect: { ref: 6, value: 'x' } } });
    assert.deepEqual(sent().map(c => c.args), [
      { action: 'left_click', ref: 'ref_7', expect: { text: 'Thanks' } },
      { action: 'left_click', ref: 'ref_7', expect: { text: 'Thanks', gone: 'Loading', url: '/done' } },
      { fields: [{ ref: 'ref_3', value: 'x' }, { ref: 'ref_4', value: true }] },
      { actions: [{ tool: 'computer', args: { action: 'left_click', ref: 'ref_5', expect: { text: 'Done' } } }, { tool: 'form_input', args: { ref: 'ref_6', value: 'x' } }], expect: { ref: 'ref_6', value: 'x' } },
    ]);
  });
});

test('fields may be written as an object of refs and values, as models do; without expect or fields nothing is asked of the extension', async () => {
  caps = ['expect', 'fields']; got = [];
  await fresh(async c => {
    const r = await c.callTool({ name: 'form_input', arguments: { fields: { 3: 'a', ref_4: 'b' } } });
    assert.notEqual(r.isError, true, r.content?.[0]?.text);
    assert.deepEqual(sent()[0].args.fields, [{ ref: 'ref_3', value: 'a' }, { ref: 'ref_4', value: 'b' }]);
    const one = await c.callTool({ name: 'form_input', arguments: { fields: { ref: 7, value: 'c' } } });
    assert.notEqual(one.isError, true, one.content?.[0]?.text);
    assert.deepEqual(sent()[1].args.fields, [{ ref: 'ref_7', value: 'c' }], 'one {ref, value} is one field, not a map of two');
  });
  caps = null; got = [];
  await fresh(async c => {
    await c.callTool({ name: 'form_input', arguments: { ref: 'ref_1', value: 'x' } });
    await c.callTool({ name: 'browser_batch', arguments: { actions: [{ tool: 'wait', duration: 0.1 }] } });
    assert.deepEqual(got.map(g => g.tool), ['form_input', 'browser_batch'], 'what an older extension understands is sent without asking it anything');
  });
});

test('a key that a tool has not is refused on every tool, not dropped: find, read_page and the others are told so, and nothing is sent', async () => {
  caps = ['find', 'expect', 'fields']; got = [];
  const valid = { navigate: { url: 'https://example.com' }, read_page: {}, get_page_text: {}, find: { query: 'x' }, computer: { action: 'wait' }, file_upload: { ref: 'ref_1', paths: ['/x'] },
    download: { url: 'https://example.com/a.zip' }, form_input: { ref: 'ref_1', value: 'x' }, browser_batch: { actions: [{ tool: 'wait' }] }, request_user: {}, tabs_context: {}, tabs_close: {}, tabs_create: {} };
  const names = (await client.listTools()).tools.map(t => t.name);
  assert.deepEqual(names.sort(), Object.keys(valid).sort(), 'every tool is checked here');
  await fresh(async c => {
    for (const name of names) {
      const r = await c.callTool({ name, arguments: { ...valid[name], junk: 1 } });
      assert.equal(r.isError, true, name);
      assert.match(r.content[0].text, /Unrecognized key: "junk"/, name);
    }
    for (const name of ['find', 'read_page', 'get_page_text', 'file_upload', 'download', 'tabs_close']) {
      const r = await c.callTool({ name, arguments: { ...valid[name], expect: { text: 'x' } } });
      assert.equal(r.isError, true, `${name} takes no expect`);
      assert.match(r.content[0].text, /Unrecognized key: "expect"/, name);
    }
    assert.deepEqual(sent(), [], 'nothing was sent');
    const nav = await c.callTool({ name: 'navigate', arguments: { url: 'https://example.com', expect: 'Example' } });
    const form = await c.callTool({ name: 'form_input', arguments: { ref: 3, value: 'x', expect: { ref: 3, value: 'x' } } });
    assert.notEqual(nav.isError, true);
    assert.notEqual(form.isError, true);
    assert.deepEqual(sent().map(c => c.args), [{ url: 'https://example.com', expect: { text: 'Example' } }, { ref: 'ref_3', value: 'x', expect: { ref: 'ref_3', value: 'x' } }], 'navigate and form_input send their expect');
  });
  caps = null; got = [];
  await fresh(async c => {
    const r = await c.callTool({ name: 'navigate', arguments: { url: 'https://example.com', expect: 'Example' } });
    assert.equal(r.isError, true);
    assert.equal(r.content[0].text, "this browser's Superficial Control is older than this tool: reload the extension to use expect", 'an older extension is not sent an expect it would drop');
  });
});

test('read_page takes within, a ref in the ways models write one; an extension that does not say it has it is not sent it; a key that read_page has not is refused with the keys it has', async () => {
  const read = await tool('read_page');
  assert.deepEqual(Object.keys(read.inputSchema.properties).sort(), ['filter', 'full', 'tabId', 'within']);
  assert.match(read.description, /within: ref lists one part of the page/);
  caps = null; got = [];
  const old = await call('read_page', { within: 'ref_51' });
  assert.equal(old.isError, true);
  assert.equal(old.content[0].text, "this browser's Superficial Control is older than this tool: reload the extension to use within");
  assert.deepEqual(sent(), [], 'nothing was sent');
  const plain = await call('read_page', { full: true });
  assert.notEqual(plain.isError, true, 'a read_page without within goes to any extension');
  caps = ['within']; got = [];
  await fresh(async c => {
    for (const within of ['ref_51', 51, '[ref_51]']) await c.callTool({ name: 'read_page', arguments: { within } });
    assert.deepEqual(sent().map(c => c.args), [{ within: 'ref_51' }, { within: 'ref_51' }, { within: 'ref_51' }]);
    const bad = await c.callTool({ name: 'read_page', arguments: { ref: 'ref_51' } });
    assert.equal(bad.isError, true);
    assert.match(bad.content[0].text, /Unrecognized key: "ref"\. read_page takes filter, full, within, tabId/, 'the keys it has are said: a model that sent ref is told to send within');
    const two = await c.callTool({ name: 'read_page', arguments: { ref: 1, junk: 2 } });
    assert.match(two.content[0].text, /Unrecognized keys: "ref", "junk"\. read_page takes /);
  });
});
