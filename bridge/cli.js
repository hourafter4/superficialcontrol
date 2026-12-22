#!/usr/bin/env node
// Plain CLI for scripts and agents without MCP.
//   sc navigate https://example.com
//   sc read_page            sc get_page_text          sc tabs_context
//   sc click ref_3          sc type ref_5 "hello"     sc key Enter
//   sc find add to cart
//   sc download https://example.com/report.pdf
//   sc screenshot out.jpg
//   sc <tool> '<json args>' (any tool, raw)
//   sc browser              open the agent browser; the first time, it says how to set it up
// Calls from one agent share tabs. SC_SESSION, SC_NAME, SC_MODEL and SC_TASK override or add to what is detected.
// Which browser: Chrome asks where each new agent should work (a tick there, or the side panel's settings, answers for every agent), and the
// agent's card in the side panel moves it to the other one. SC_BROWSER goes before all of that: "agent" is the agent browser (started if it is
// not up), "main" your everyday browser, and a number the host with that pid (the <pid> in ~/.superficialcontrol/run/<pid>.sock or <pid>.agent).
// A CLI session has no end the browser can see: when your task is done, close your tabs (sc tabs_context lists them, sc tabs_close '{"tabId":N}').
import fs from 'node:fs';
import { BrowserClient } from './client.js';
import { openAgentBrowser } from './agent-browser.js';
import { identify, ancestors, who } from './identity.js';
import { prepare } from './compat.js';

const [tool, ...rest] = process.argv.slice(2);
if (!tool) { console.error('usage: sc <tool> [args]  (see header of bridge/cli.js)'); process.exit(2); }

// Not a tool call: opens a browser, so there is no client to make and nobody to identify.
if (tool === 'browser') {
  try { await openAgentBrowser(); } catch (e) { console.error('error:', e.message); process.exit(1); }
  process.exit(0);
}

const shorthand = {
  navigate: ([url]) => ['navigate', { url }],
  read_page: ([filter]) => ['read_page', { filter, full: true }],      // each call is read on its own: never "unchanged"
  find: q => ['find', { query: q.join(' ') }],
  download: ([url]) => ['download', { url }],
  click: ([ref]) => ['computer', { action: 'left_click', ref }],
  type: ([ref, ...t]) => ['computer', { action: 'type', ref, text: t.join(' '), clear: true }],
  key: (k) => ['computer', { action: 'key', text: k.join(' ') }],
  scroll: ([dir]) => ['computer', { action: 'scroll', scroll_direction: dir || 'down' }],
  screenshot: () => ['computer', { action: 'screenshot' }],
};

let name = tool, args = {};
if (rest[0]?.startsWith('{')) args = JSON.parse(rest[0]);
else if (shorthand[tool]) [name, args] = shorthand[tool](rest);

const { SC_NAME, SC_SESSION } = process.env;
const found = SC_NAME && SC_SESSION ? {} : identify(process.env, ancestors);
const client = new BrowserClient(SC_NAME || found.name, SC_SESSION || found.session, who('cli'));
try {
  const content = await client.call(name, await prepare(client, name, args));
  for (const c of content) {
    if (c.type === 'text') console.log(c.text);
    if (c.type === 'image') {
      const out = (tool === 'screenshot' && rest[0]) || 'screenshot.jpg';
      fs.writeFileSync(out, Buffer.from(c.data, 'base64'));
      console.log(`saved ${out}`);
    }
  }
} catch (e) {
  console.error('error:', e.message);
  process.exitCode = 1;
} finally {
  client.close();
}
