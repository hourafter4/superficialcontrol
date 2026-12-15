#!/usr/bin/env node
// One-command setup: registers the browser bridge with Chrome and with the agent browser's profile, then adds the "sc" MCP
// server to every agent harness found on this machine.
//   npm run setup                      everything found
//   npm run setup -- --dry-run         show what would change, change nothing
//   npm run setup -- --only claude,codex
//   npm run setup -- --remove          take "sc" out of every harness again
// Harnesses with their own `mcp add` command are configured through it; for the rest a JSON config is
// merged (existing servers kept, a .bak copy written first).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AGENT_PROFILE } from './paths.js';
import { browserCommand } from './agent-browser.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const NAME = 'sc';
const NODE = process.execPath;                 // absolute: GUI apps start servers with a minimal PATH
const MCP = path.join(here, 'mcp.js');
const H = process.env.HOME || os.homedir();

const args = process.argv.slice(2);
const dry = args.includes('--dry-run');
const remove = args.includes('--remove');
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;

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
    apply: () => { run('claude', ['mcp', 'remove', '-s', 'user', NAME]); return remove ? { ok: true, note: 'removed' } : run('claude', ['mcp', 'add', '-s', 'user', NAME, '--', NODE, MCP]); } },
  { id: 'codex', name: 'Codex (CLI, app)', found: () => has('codex'),
    apply: () => { run('codex', ['mcp', 'remove', NAME]); return remove ? { ok: true, note: 'removed' } : run('codex', ['mcp', 'add', NAME, '--', NODE, MCP]); } },
  { id: 'gemini', name: 'Gemini CLI', found: () => has('gemini'),
    apply: () => { run('gemini', ['mcp', 'remove', '-s', 'user', NAME]); return remove ? { ok: true, note: 'removed' } : run('gemini', ['mcp', 'add', '-s', 'user', NAME, NODE, MCP]); } },
  // OpenCode's global config is JSONC (comments), so it is changed only through its own command.
  { id: 'opencode', name: 'OpenCode', found: () => has('opencode'),
    apply: () => remove ? { ok: false, note: `remove "${NAME}" from ~/.config/opencode/opencode.json(c) by hand` }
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

console.log(`${remove ? 'Removing' : 'Setting up'} Superficial Control${dry ? ' (dry run: nothing is changed)' : ''}\n`);

if (!remove) {
  if (dry) console.log('  browser bridge   would register the native host with every Chromium browser found');
  else {
    const out = execFileSync(NODE, [path.join(here, 'install.js')], { encoding: 'utf8' });
    const n = out.split('\n').filter(l => l.startsWith('installed')).length;
    console.log(`  browser bridge   registered with ${n} browser profile dir(s) (restart Chrome only if you use SC_BROWSER=main)`);
  }
  if (dry) console.log(`  agent browser    would register the native host in ${AGENT_PROFILE}`);
  else {
    fs.mkdirSync(AGENT_PROFILE, { recursive: true, mode: 0o700 });
    execFileSync(NODE, [path.join(here, 'install.js'), '--profile', AGENT_PROFILE], { encoding: 'utf8' });
    console.log(`  agent browser    registered in ${AGENT_PROFILE}`);
  }
}

let failed = 0;
for (const h of HARNESSES) {
  if (only && !only.includes(h.id)) continue;
  if (!h.found()) { console.log(`  ${h.name.padEnd(16)} not found, skipped`); continue; }
  let r;
  try { r = h.apply(); } catch (e) { r = { ok: false, note: e.message }; }
  if (!r.ok) failed++;
  const status = r.ok ? (dry ? '' : remove ? 'removed' : 'added') : 'FAILED';
  console.log(['  ' + h.name.padEnd(16), status, r.note].filter(Boolean).join(' '));
}

if (!remove && !dry) {
  console.log(`\nNext: run ${browserCommand()} once and follow its steps; agents then use that browser. Restart your agents so they pick up the tools.`);
}
process.exitCode = failed ? 1 : 0;
