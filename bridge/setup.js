#!/usr/bin/env node
// One-command setup: registers the browser bridge with Chrome and with the agent browser's profile, then adds the "sc" MCP server to
// every agent harness found on this machine.
//   npm run setup                      everything found, pointing at this clone
//   npm run setup -- --dry-run         show what would change, change nothing
//   npm run setup -- --only claude,codex
//   npm run setup -- --remove          take "sc" out of every harness again (and the memory note, below)
//   npm run setup -- --no-memory       leave the agents' memory files (CLAUDE.md, AGENTS.md, GEMINI.md) alone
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
import { AGENT_PROFILE, HOME_DIR, defaultBrowser, stableNode } from './paths.js';
import { EXT_IDS, STORE, browserCommand, extensionInstalled } from './agent-browser.js';
import { stage } from './stage.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const NAME = 'sc';
const NODE = stableNode();                     // absolute: GUI apps start servers with a minimal PATH (and one a Homebrew upgrade keeps)
const H = process.env.HOME || os.homedir();
const APPS = process.env.SC_APPS_DIR ?? '/Applications';     // where a Mac app is before its first start made its folders (tests: their own)

const agentBrowser = defaultBrowser() === 'agent';   // what agents use here unless SC_BROWSER says otherwise: a Mac with Google Chrome
const args = process.argv.slice(2);
const dry = args.includes('--dry-run');
const remove = args.includes('--remove');
const copy = args.includes('--copy');
const list = args.includes('--only') ? args[args.indexOf('--only') + 1] ?? '' : null;
if (list !== null && (!list || list.startsWith('-'))) { console.error('usage: --only needs a list of agents, e.g. --only claude,cursor'); process.exit(2); }
const only = list?.split(',');
const memory = !args.includes('--no-memory');
const BRIDGE = copy ? path.resolve(HOME_DIR, 'bridge') : here;     // where Chrome and the agents are pointed
const MCP = path.join(BRIDGE, 'mcp.js');

// An agent's command, on PATH or where installers put it: a terminal whose PATH was never set up (no Homebrew line in
// ~/.zprofile, a fresh Mac) still finds Claude Code in ~/.local/bin. SC_BIN_DIRS replaces that list (tests).
// The Codex app alone puts no command anywhere: it is inside the app (under APPS, which tests point at their own).
const BIN_DIRS = (process.env.SC_BIN_DIRS ?? [`${H}/.local/bin`, '/opt/homebrew/bin', '/usr/local/bin', `${H}/.npm-global/bin`, `${H}/.bun/bin`, `${H}/.opencode/bin`].join(':'))
  .split(':').filter(Boolean).concat(`${APPS}/Codex.app/Contents/Resources`);
const which = bin => {
  const r = spawnSync('which', [bin], { encoding: 'utf8' });
  if (r.status === 0) return r.stdout.trim();
  return BIN_DIRS.map(d => path.join(d, bin)).find(f => { try { fs.accessSync(f, fs.constants.X_OK); return true; } catch { return false; } }) || null;
};
const has = bin => !!which(bin);
const run = (bin, argv) => {
  if (dry) return { ok: true, note: `would run: ${bin} ${argv.join(' ')}` };
  const r = spawnSync(which(bin) || bin, argv, { encoding: 'utf8', env: process.env });
  return { ok: r.status === 0, note: (r.stderr || r.stdout || '').trim().split('\n').pop(), out: `${r.stdout}${r.stderr}`, stdout: r.stdout };
};
// What --remove reports for an agent's own `mcp remove`: its failure, or that there was no server to take out (each words it its own way,
// and only Claude Code fails on it).
const removed = r => /no (user-scoped )?mcp server (named|found)|server "sc" not found/i.test(r.out) ? { ok: true, note: 'not configured' } : r.ok ? { ok: true } : r;

// `mcp remove` takes our whole entry, so the env on it (README: SC_BROWSER=main) is read first and given back to `mcp add` with that agent's
// own env option. `read` gives the env; no entry, or nothing that can be read, gives none.
function keptEnv(flag, read) {
  try { return Object.entries(read() ?? {}).flatMap(([k, v]) => [flag, `${k}=${v}`]); } catch { return []; }
}
const envInFile = file => () => JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers[NAME].env;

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
    const env = servers[NAME]?.env;                       // the user's own (SC_BROWSER=main): kept over an update
    servers[NAME] = env ? { ...entry, env } : entry;
  }
  if (dry) return { ok: true, note: `would ${remove ? 'remove from' : 'write'} ${file}` };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (exists) fs.copyFileSync(file, `${file}.bak`);
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
  return { ok: true, note: file };
}

const stdio = { command: NODE, args: [MCP] };
const HARNESSES = [
  // Claude Code in the Claude app has no `claude` command; it reads the same ~/.claude.json, so that file is written directly then.
  { id: 'claude', name: 'Claude Code', found: () => has('claude') || fs.existsSync(`${H}/.claude.json`),
    apply: () => {
      if (!has('claude')) return jsonConfig(`${H}/.claude.json`, 'mcpServers', { type: 'stdio', ...stdio });
      const env = keptEnv('-e', envInFile(`${H}/.claude.json`));
      const r = run('claude', ['mcp', 'remove', '-s', 'user', NAME]); return remove ? removed(r) : run('claude', ['mcp', 'add', '-s', 'user', NAME, ...env, '--', NODE, MCP]);
    } },
  { id: 'codex', name: 'Codex (CLI, app)', found: () => has('codex'),
    apply: () => {
      const env = keptEnv('--env', () => JSON.parse(run('codex', ['mcp', 'get', NAME, '--json']).stdout).transport.env);
      const r = run('codex', ['mcp', 'remove', NAME]); return remove ? removed(r) : run('codex', ['mcp', 'add', NAME, ...env, '--', NODE, MCP]);
    } },
  { id: 'gemini', name: 'Gemini CLI', found: () => has('gemini'),
    apply: () => {
      const env = keptEnv('-e', envInFile(`${H}/.gemini/settings.json`));
      const r = run('gemini', ['mcp', 'remove', '-s', 'user', NAME]); return remove ? removed(r) : run('gemini', ['mcp', 'add', '-s', 'user', ...env, NAME, NODE, MCP]);
    } },
  // OpenCode's global config is JSONC (comments), so it is changed only through its own command.
  { id: 'opencode', name: 'OpenCode', found: () => has('opencode'),
    apply: () => remove ? { ok: true, manual: `has no remove command: delete "${NAME}" from ~/.config/opencode/opencode.json(c) by hand` }
      : run('opencode', ['mcp', 'add', '--global', NAME, '--', NODE, MCP]) },
  { id: 'omp', name: 'omp (Oh My Pi)', found: () => has('omp') || fs.existsSync(`${H}/.omp`),
    apply: () => jsonConfig(`${H}/.omp/agent/mcp.json`, 'mcpServers', stdio) },
  { id: 'cursor', name: 'Cursor', found: () => fs.existsSync(`${H}/.cursor`),
    apply: () => jsonConfig(`${H}/.cursor/mcp.json`, 'mcpServers', stdio) },
  { id: 'claude-desktop', name: 'Claude app', found: () => fs.existsSync(`${H}/Library/Application Support/Claude`) || fs.existsSync(`${APPS}/Claude.app`),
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

let browsers = [];                                              // the browsers' data folders the bridge was registered in
if (!remove) {
  if (copy) {
    if (dry) console.log(`  bridge copy      would copy to ${BRIDGE}`);
    else console.log(`  bridge copy      ${BRIDGE} (version ${stage(here, BRIDGE)})`);
  }
  if (dry) console.log('  browser bridge   would register the native host with every Chromium browser found');
  else {
    const out = execFileSync(NODE, [path.join(BRIDGE, 'install.js')], { encoding: 'utf8', env: { ...process.env, SC_NODE: NODE } });
    browsers = out.split('\n').filter(l => l.startsWith('installed ')).map(l => path.dirname(path.dirname(l.slice(10))));
    console.log(`  browser bridge   registered with ${browsers.length} browser(s)`);
  }
  if (agentBrowser && dry) console.log(`  agent browser    would register the native host in ${AGENT_PROFILE}`);
  else if (agentBrowser) {
    fs.mkdirSync(AGENT_PROFILE, { recursive: true, mode: 0o700 });
    execFileSync(NODE, [path.join(BRIDGE, 'install.js'), '--profile', AGENT_PROFILE], { encoding: 'utf8', env: { ...process.env, SC_NODE: NODE } });
    console.log(`  agent browser    registered in ${AGENT_PROFILE}`);
  }
}

// A short note in the agent's own memory file, so that it reaches for these tools when a task is in the browser (the server's
// instructions say so too, but not every agent reads them). Between markers: run again, it is replaced; --remove takes it out.
// --no-memory leaves the files alone.
const MEMORY = { claude: `${H}/.claude/CLAUDE.md`, codex: `${H}/.codex/AGENTS.md`, gemini: `${H}/.gemini/GEMINI.md`, opencode: `${H}/.config/opencode/AGENTS.md` };
const NOTE = `<!-- superficial:start (added by Superficial setup; running setup with --remove takes it out) -->
## Browser
For anything in the user's web browser (visiting sites, signing in, filling forms, reading pages behind a login), use the \`sc\` tools (Superficial) first: they drive a real Chrome that the user keeps signed in for you and can watch. When a page needs the user (a password, a code, a captcha), call \`request_user\` and wait.
<!-- superficial:end -->
`;
// (Never across another start marker: a note whose end marker was edited away is left alone, not joined to the next one with the user's text between.)
const BLOCK = /\n*<!-- superficial:start(?:(?!<!-- superficial:start)[\s\S])*?<!-- superficial:end -->\n?/g;
function memoryNote(file) {
  const was = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const kept = was.replace(BLOCK, '\n').replace(/\n+$/, '');
  const next = remove ? (kept ? kept + '\n' : '') : (kept ? `${kept}\n\n${NOTE}` : NOTE);
  if (next === was) return 'unchanged';
  if (dry) return `would ${remove ? 'remove the note from' : 'add a note to'} ${file}`;
  if (remove && !kept && was) { fs.copyFileSync(file, `${file}.bak`); fs.rmSync(file); return `note removed (${file} was only the note)`; }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (was) fs.copyFileSync(file, `${file}.bak`);
  fs.writeFileSync(file, next);
  return `${remove ? 'note removed from' : 'note in'} ${file}`;
}

let failed = 0;
const done = [], missing = [];
for (const h of HARNESSES) {
  if (only && !only.includes(h.id)) continue;
  if (!h.found()) { missing.push(h.name); continue; }
  let r;
  try { r = h.apply(); } catch (e) { r = { ok: false, note: e.message }; }
  if (!r.ok) failed++;
  else done.push(h.id);
  const status = r.manual ? '' : r.ok ? (dry || r.note === 'not configured' ? '' : remove ? 'removed' : 'added') : 'FAILED';
  console.log(['  ' + h.name.padEnd(16), status, r.manual || r.note].filter(Boolean).join(' '));
  if (r.ok && memory && MEMORY[h.id]) {
    try { console.log(`  ${''.padEnd(16)} ${memoryNote(MEMORY[h.id])}`); } catch (e) { console.log(`  ${''.padEnd(16)} memory note not written: ${e.message}`); }
  }
}

if (missing.length) console.log(`  ${'not found'.padEnd(16)} ${missing.join(', ')}`);

const unpacked = path.resolve(here, '../extension');             // a clone has it; the npm package does not (the store has it)
const hasExtension = browsers.some(dir => { try {
  return fs.readdirSync(dir).some(p => EXT_IDS.some(id => fs.existsSync(path.join(dir, p, 'Extensions', id))));
} catch { return false; } });
if (!remove && !dry) {
  const step = (() => { let n = 0; return t => console.log(`  ${++n}. ${t}`); })();
  console.log('\nNext:');
  if (agentBrowser) step(extensionInstalled() ? 'Agent browser: nothing to do. It starts by itself when an agent needs it.'
    : `Agent browser: run this and follow the steps it prints. Your agents work in this Chrome of their own, not in your everyday one.\n       ${browserCommand(path.join(BRIDGE, 'cli.js'))}`);
  else if (hasExtension) step('Chrome: nothing to do, no restart needed. The Superficial welcome page turns green now.');
  else if (fs.existsSync(unpacked)) step(`Chrome: load the extension (chrome://extensions → Developer mode → Load unpacked → ${unpacked}).`);
  else step(`Chrome: add the extension from the Chrome Web Store: ${STORE}`);
  if (!done.length) step('No coding agent was found on this computer. Install one (Claude, Claude Code, Codex, Cursor…) and run this command again, or use the agent in the Superficial side panel.');
  else {
    step('Restart your agents so they load the browser tools:');
    const tip = {
      'claude-desktop': ['Claude (app)', 'quit it fully (Claude menu → Quit Claude, or ⌘Q) and open it again. The first time it uses a browser tool, choose to always allow it.'],
      claude: ['Claude Code', 'start a new session. To stop it asking before each browser step: /permissions → Allow → add mcp__sc.'],
    };
    for (const id of done) if (tip[id]) console.log(`       ${tip[id][0].padEnd(14)} ${tip[id][1]}`);
    const rest = HARNESSES.filter(h => done.includes(h.id) && !tip[h.id]).map(h => h.name);
    if (rest.length) console.log(`       ${'Others'.padEnd(14)} ${rest.join(', ')}: quit and reopen, or start a new session.`);
  }
  if (done.length) step('Ask it: "Use the sc browser tools to open example.com and tell me the headline."');
}
if (remove && copy && fs.existsSync(BRIDGE)) console.log(`\nThe bridge copy is still in ${BRIDGE}. Delete that folder to remove it too.`);
process.exitCode = failed ? 1 : 0;
