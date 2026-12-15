#!/usr/bin/env node
// One-command setup: registers the browser bridge with Chrome, then adds the "sc" MCP server to every
// agent harness found on this machine.
//   npm run setup                      everything found, pointing at this clone
//   npm run setup -- --dry-run         show what would change, change nothing
//   npm run setup -- --only claude,codex
//   npm run setup -- --remove          take "sc" out of every harness again
//   npx superficial-control setup      the same, from npm (bridge/superficial-control.js adds --copy, below; same options)
// Harnesses with their own `mcp add` command are configured through it; for the rest a JSON config is
// merged (existing servers kept, a .bak copy written first).
// --copy: npx runs from a cache that npm may empty, but Chrome and every agent need a path that lasts. So the bridge is first copied
// to ~/.superficialcontrol/bridge (stage.js), and Chrome and the agents are pointed there. Run it again to update the copy.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HOME_DIR } from './paths.js';
import { stage } from './stage.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const NAME = 'sc';
const STORE = 'https://chromewebstore.google.com/detail/superficial-control/febdmenhgffmgafdjbnnlkpdcpikcmhh';
const NODE = process.execPath;                 // absolute: GUI apps start servers with a minimal PATH
const H = process.env.HOME || os.homedir();

const args = process.argv.slice(2);
const dry = args.includes('--dry-run');
const remove = args.includes('--remove');
const copy = args.includes('--copy');
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
const BRIDGE = copy ? path.resolve(HOME_DIR, 'bridge') : here;     // where Chrome and the agents are pointed
const MCP = path.join(BRIDGE, 'mcp.js');

const has = bin => spawnSync('which', [bin], { encoding: 'utf8' }).status === 0;
const run = (bin, argv) => {
  if (dry) return { ok: true, note: `would run: ${bin} ${argv.join(' ')}` };
  const r = spawnSync(bin, argv, { encoding: 'utf8', env: process.env });
  return { ok: r.status === 0, note: (r.stderr || r.stdout || '').trim().split('\n').pop() };
};

// Merge (or remove) our server in a JSON config file whose servers live under `key`.
function jsonConfig(file, key, entry) {
  const exists = fs.existsSync(file);
  let data = {};
  if (exists) {
    try { data = JSON.parse(fs.readFileSync(file, 'utf8') || '{}'); }
    catch { return { ok: false, note: `${file} is not plain JSON; add the server by hand` }; }
  }
  const servers = data[key] ||= {};
  if (remove) {
    if (!servers[NAME]) return { ok: true, note: 'not configured' };
    delete servers[NAME];
  } else {
    servers[NAME] = entry;
  }
  if (dry) return { ok: true, note: `would ${remove ? 'remove from' : 'write'} ${file}` };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (exists) fs.copyFileSync(file, `${file}.bak`);
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
  return { ok: true, note: file };
}

const stdio = { command: NODE, args: [MCP] };
const HARNESSES = [
  { id: 'claude', name: 'Claude Code', found: () => has('claude'),
    apply: () => { run('claude', ['mcp', 'remove', '-s', 'user', NAME]); return remove ? { ok: true } : run('claude', ['mcp', 'add', '-s', 'user', NAME, '--', NODE, MCP]); } },
  { id: 'codex', name: 'Codex (CLI, app)', found: () => has('codex'),
    apply: () => { run('codex', ['mcp', 'remove', NAME]); return remove ? { ok: true } : run('codex', ['mcp', 'add', NAME, '--', NODE, MCP]); } },
  { id: 'gemini', name: 'Gemini CLI', found: () => has('gemini'),
    apply: () => { run('gemini', ['mcp', 'remove', '-s', 'user', NAME]); return remove ? { ok: true } : run('gemini', ['mcp', 'add', '-s', 'user', NAME, NODE, MCP]); } },
  // OpenCode's global config is JSONC (comments), so it is changed only through its own command.
  { id: 'opencode', name: 'OpenCode', found: () => has('opencode'),
    apply: () => remove ? { ok: true, manual: `has no remove command: delete "${NAME}" from ~/.config/opencode/opencode.json(c) by hand` }
      : run('opencode', ['mcp', 'add', '--global', NAME, '--', NODE, MCP]) },
  { id: 'omp', name: 'omp (Oh My Pi)', found: () => has('omp') || fs.existsSync(`${H}/.omp`),
    apply: () => jsonConfig(`${H}/.omp/agent/mcp.json`, 'mcpServers', stdio) },
  { id: 'cursor', name: 'Cursor', found: () => fs.existsSync(`${H}/.cursor`),
    apply: () => jsonConfig(`${H}/.cursor/mcp.json`, 'mcpServers', stdio) },
  { id: 'claude-desktop', name: 'Claude Desktop', found: () => fs.existsSync(`${H}/Library/Application Support/Claude`),
    apply: () => jsonConfig(`${H}/Library/Application Support/Claude/claude_desktop_config.json`, 'mcpServers', stdio) },
  { id: 'windsurf', name: 'Windsurf', found: () => fs.existsSync(`${H}/.codeium/windsurf`),
    apply: () => jsonConfig(`${H}/.codeium/windsurf/mcp_config.json`, 'mcpServers', stdio) },
  { id: 'vscode', name: 'VS Code', found: () => fs.existsSync(`${H}/Library/Application Support/Code/User`),
    apply: () => jsonConfig(`${H}/Library/Application Support/Code/User/mcp.json`, 'servers', { type: 'stdio', ...stdio }) },
  { id: 'lmstudio', name: 'LM Studio', found: () => fs.existsSync(`${H}/.lmstudio`),
    apply: () => jsonConfig(`${H}/.lmstudio/mcp.json`, 'mcpServers', stdio) },
  { id: 'antigravity', name: 'Antigravity', found: () => fs.existsSync(`${H}/.gemini/antigravity`),
    apply: () => jsonConfig(`${H}/.gemini/antigravity/mcp_config.json`, 'mcpServers', stdio) },
  { id: 'kiro', name: 'Kiro', found: () => fs.existsSync(`${H}/.kiro`),
    apply: () => jsonConfig(`${H}/.kiro/settings/mcp.json`, 'mcpServers', stdio) },
];

console.log(`${remove ? 'Removing' : 'Setting up'} Superficial${dry ? ' (dry run: nothing is changed)' : ''}\n`);

if (!remove) {
  if (copy) {
    if (dry) console.log(`  bridge copy      would copy to ${BRIDGE}`);
    else console.log(`  bridge copy      ${BRIDGE} (version ${stage(here, BRIDGE)})`);
  }
  if (dry) console.log('  browser bridge   would register the native host with every Chromium browser found');
  else {
    const out = execFileSync(NODE, [path.join(BRIDGE, 'install.js')], { encoding: 'utf8' });
    const n = out.split('\n').filter(l => l.startsWith('installed')).length;
    console.log(`  browser bridge   registered with ${n} browser profile dir(s); restart the browser once`);
  }
}

let failed = 0;
for (const h of HARNESSES) {
  if (only && !only.includes(h.id)) continue;
  if (!h.found()) { console.log(`  ${h.name.padEnd(16)} not found, skipped`); continue; }
  let r;
  try { r = h.apply(); } catch (e) { r = { ok: false, note: e.message }; }
  if (!r.ok) failed++;
  const status = r.manual ? '' : r.ok ? (dry ? '' : remove ? 'removed' : 'added') : 'FAILED';
  console.log(['  ' + h.name.padEnd(16), status, r.manual || r.note].filter(Boolean).join(' '));
}

const unpacked = path.resolve(here, '../extension');             // a clone has it; the npm package does not (the store has it)
if (!remove && !dry) {
  console.log(fs.existsSync(unpacked)
    ? `\nNext: load the extension (chrome://extensions → Developer mode → Load unpacked → ${unpacked}),`
    : `\nNext: install the extension from the Chrome Web Store (${STORE}),`);
  console.log('restart the browser, then ask any of these agents to "use the sc browser tools".');
}
if (remove && copy && fs.existsSync(BRIDGE)) console.log(`\nThe bridge copy is still in ${BRIDGE}. Delete that folder to remove it too.`);
process.exitCode = failed ? 1 : 0;
