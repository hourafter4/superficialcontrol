// bridge/setup.js against a throwaway HOME with stub harness CLIs: real configs are never touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { EXT_ID } from './launch.js';
import { stage } from '../bridge/stage.js';
import { stableNode } from '../bridge/paths.js';

const root = path.resolve(import.meta.dirname, '..');
// paths.js puts the agent profile under SC_HOME when that is set, and under the home directory otherwise: setup must find the throwaway HOME.
const outerEnv = { ...process.env };
delete outerEnv.SC_HOME;
// setup.js and superficial-control.js run install.js, which writes host.sh next to itself: here that is the file the user's own browser starts.
// So they run from a copy of bridge/, with package.json and node_modules beside it as in this repo.
const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sc-repo-')));
fs.cpSync(path.join(root, 'bridge'), path.join(repo, 'bridge'), { recursive: true });
fs.copyFileSync(path.join(root, 'package.json'), path.join(repo, 'package.json'));
fs.symlinkSync(path.join(root, 'node_modules'), path.join(repo, 'node_modules'));
function sandbox() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-setup-'));
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  for (const cli of ['claude', 'codex', 'gemini', 'opencode']) {
    fs.writeFileSync(path.join(bin, cli), `#!/bin/sh\necho "${cli} $*" >> "${home}/calls.log"\n`, { mode: 0o755 });
  }
  fs.mkdirSync(path.join(home, '.cursor'));
  fs.writeFileSync(path.join(home, '.cursor/mcp.json'), JSON.stringify({ mcpServers: { other: { command: 'x' } } }));
  fs.mkdirSync(path.join(home, '.omp'));
  fs.mkdirSync(path.join(home, 'Applications/Google Chrome.app'), { recursive: true });     // the agent browser is made from it
  const run = (...a) => spawnSync(process.execPath, [path.join(repo, 'bridge/setup.js'), ...a],
    { encoding: 'utf8', env: { ...outerEnv, HOME: home, PATH: `${bin}:/usr/bin:/bin`, SC_BIN_DIRS: '', SC_APPS_DIR: path.join(home, 'Applications') } });
  return { home, run, calls: () => fs.existsSync(`${home}/calls.log`) ? fs.readFileSync(`${home}/calls.log`, 'utf8') : '' };
}

test('adds sc to every harness found, keeping existing servers', () => {
  const s = sandbox();
  const r = s.run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const mcp = path.join(repo, 'bridge/mcp.js');
  assert.match(s.calls(), new RegExp(`claude mcp add -s user sc -- \\S+node ${mcp}`));
  assert.match(s.calls(), new RegExp(`codex mcp add sc -- \\S+node ${mcp}`));
  assert.match(s.calls(), new RegExp(`gemini mcp add -s user sc \\S+node ${mcp}`));
  assert.match(s.calls(), new RegExp(`opencode mcp add --global sc -- \\S+node ${mcp}`));
  const cursor = JSON.parse(fs.readFileSync(`${s.home}/.cursor/mcp.json`, 'utf8'));
  assert.deepEqual(Object.keys(cursor.mcpServers).sort(), ['other', 'sc']);
  assert.equal(cursor.mcpServers.sc.args[0], mcp);
  assert.ok(fs.existsSync(`${s.home}/.cursor/mcp.json.bak`));
  assert.equal(JSON.parse(fs.readFileSync(`${s.home}/.omp/agent/mcp.json`, 'utf8')).mcpServers.sc.args[0], mcp);
  assert.match(r.stdout, /not found\s+.*Windsurf/);
});

test('--dry-run changes nothing; --remove takes sc out again', () => {
  const s = sandbox();
  const before = fs.readFileSync(`${s.home}/.cursor/mcp.json`, 'utf8');
  const d = s.run('--dry-run');
  assert.match(d.stdout, /would run: claude mcp add/);
  assert.equal(s.calls(), '');
  assert.equal(fs.readFileSync(`${s.home}/.cursor/mcp.json`, 'utf8'), before);
  assert.ok(!fs.existsSync(`${s.home}/.omp/agent/mcp.json`));
  s.run();
  s.run('--remove');
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(`${s.home}/.cursor/mcp.json`, 'utf8')).mcpServers), ['other']);
  assert.match(s.calls(), /claude mcp remove -s user sc/);
});

test('--only limits which harnesses are touched', () => {
  const s = sandbox();
  s.run('--only', 'cursor');
  assert.equal(s.calls(), '');
  assert.ok(JSON.parse(fs.readFileSync(`${s.home}/.cursor/mcp.json`, 'utf8')).mcpServers.sc);
  assert.ok(!fs.existsSync(`${s.home}/.omp/agent/mcp.json`));
});

test('adds sc to VS Code, LM Studio, Antigravity and Kiro in their own config shapes', () => {
  const s = sandbox();
  const vscode = `${s.home}/Library/Application Support/Code/User`;
  fs.mkdirSync(vscode, { recursive: true });
  fs.writeFileSync(`${vscode}/mcp.json`, JSON.stringify({ servers: { other: { type: 'stdio', command: 'x' } } }));
  fs.mkdirSync(`${s.home}/.lmstudio`);
  fs.mkdirSync(`${s.home}/.gemini/antigravity`, { recursive: true });
  fs.mkdirSync(`${s.home}/.kiro`);
  const r = s.run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const mcp = path.join(repo, 'bridge/mcp.js');
  const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
  const code = read(`${vscode}/mcp.json`);
  assert.deepEqual(Object.keys(code.servers).sort(), ['other', 'sc']);
  assert.equal(code.servers.sc.type, 'stdio');
  assert.equal(code.servers.sc.args[0], mcp);
  assert.equal(read(`${s.home}/.lmstudio/mcp.json`).mcpServers.sc.args[0], mcp);
  assert.equal(read(`${s.home}/.gemini/antigravity/mcp_config.json`).mcpServers.sc.args[0], mcp);
  assert.equal(read(`${s.home}/.kiro/settings/mcp.json`).mcpServers.sc.args[0], mcp);
  s.run('--remove');
  assert.deepEqual(Object.keys(read(`${vscode}/mcp.json`).servers), ['other']);
});

const mac = process.platform === 'darwin' ? {} : { skip: 'the agent browser is macOS only' };
test('registers the host in the agent profile, and says to run sc browser', mac, () => {
  const s = sandbox();
  const profile = `${s.home}/.superficialcontrol/agent-browser`;
  const r = s.run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(fs.existsSync(`${profile}/NativeMessagingHosts/com.superficialcontrol.bridge.json`));
  assert.equal(fs.statSync(profile).mode & 0o777, 0o700);
  const lines = r.stdout.split('\n');
  assert.ok(lines.includes(`  agent browser    registered in ${profile}`), r.stdout);
  assert.match(r.stdout, /Next:\n  1\. Agent browser: run this and follow the steps it prints\./);
  assert.ok(lines.includes(`       ${stableNode()} ${path.join(repo, 'bridge/cli.js')} browser`), r.stdout);
  fs.mkdirSync(`${profile}/Default`);
  fs.writeFileSync(`${profile}/Default/Secure Preferences`, JSON.stringify({ extensions: { settings: { febdmenhgffmgafdjbnnlkpdcpikcmhh: {} } } }));
  assert.match(s.run().stdout, /1\. Agent browser: nothing to do\./, 'once the extension is there');
});

test('--dry-run creates no agent profile; --remove leaves it as it is', mac, () => {
  const s = sandbox();
  const profile = `${s.home}/.superficialcontrol/agent-browser`;
  const d = s.run('--dry-run');
  assert.equal(d.status, 0, d.stdout + d.stderr);
  assert.ok(d.stdout.split('\n').includes(`  agent browser    would register the native host in ${profile}`), d.stdout);
  assert.ok(!fs.existsSync(profile));
  s.run();
  const host = `${profile}/NativeMessagingHosts/com.superficialcontrol.bridge.json`;
  const tree = () => fs.readdirSync(profile, { recursive: true }).sort();
  const [files, text, stat] = [tree(), fs.readFileSync(host, 'utf8'), fs.statSync(host)];
  const rm = s.run('--remove');
  assert.match(rm.stdout, /^Removing Superficial\n/);
  assert.doesNotMatch(rm.stdout, /agent browser/);
  assert.deepEqual(tree(), files);
  assert.equal(fs.readFileSync(host, 'utf8'), text);
  assert.equal(fs.statSync(host).mtimeMs, stat.mtimeMs);          // not even written again
});

test('a Mac with no Google Chrome gets no agent browser: no profile, and the steps are for the browser it has', mac, () => {
  const s = sandbox();
  fs.rmSync(path.join(s.home, 'Applications/Google Chrome.app'), { recursive: true });
  const r = s.run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(!fs.existsSync(`${s.home}/.superficialcontrol/agent-browser`));
  assert.doesNotMatch(r.stdout, /agent browser/i);
  assert.match(r.stdout, /1\. Chrome: add the extension from the Chrome Web Store/);
});

// The browser tests register the host themselves (launch.js: the wrapper install.js writes is one file that every call rewrites), so this is where install.js is run.
// On a copy of bridge/: install.js writes its wrapper next to itself, and bridge/host.sh is the one the user's own browser starts.
test('install.js registers the host for the extension in a profile, with a wrapper that starts the bridge with this node', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sc-install-')));        // (install.js is run by its real path)
  fs.cpSync(path.join(root, 'bridge'), path.join(dir, 'bridge'), { recursive: true });
  const r = spawnSync(process.execPath, [path.join(dir, 'bridge/install.js'), '--profile', path.join(dir, 'profile')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'profile/NativeMessagingHosts/com.superficialcontrol.bridge.json'), 'utf8'));
  assert.deepEqual([manifest.name, manifest.type, manifest.allowed_origins], ['com.superficialcontrol.bridge', 'stdio', [`chrome-extension://${EXT_ID}/`, 'chrome-extension://febdmenhgffmgafdjbnnlkpdcpikcmhh/']], 'the unpacked build and the store build');
  assert.equal(manifest.path, path.join(dir, 'bridge/host.sh'));
  assert.equal(fs.readFileSync(manifest.path, 'utf8'), `#!/bin/sh\nexec "${process.execPath}" "${path.join(dir, 'bridge/host.js')}" "$@"\n`);
  assert.ok(fs.statSync(manifest.path).mode & 0o100, 'the wrapper can be run');
  fs.rmSync(dir, { recursive: true, force: true });
});


// `npx superficial-control setup` is bridge/superficial-control.js. Here it runs from the copy of this repo, which is laid out as the installed package is
// (bridge/ with package.json and node_modules beside it). The sandbox has a Chrome profile folder, so the native host gets registered somewhere to look at.
function npxSandbox() {
  const s = sandbox();
  const home = fs.realpathSync(s.home);                  // (install.js is run by its real path, and /tmp is a link)
  const chrome = process.platform === 'darwin' ? 'Library/Application Support/Google/Chrome' : '.config/google-chrome';
  fs.mkdirSync(path.join(home, chrome), { recursive: true });
  const scHome = path.join(home, '.superficialcontrol');
  const env = { ...process.env, HOME: home, SC_HOME: scHome, NODE_PATH: '', PATH: `${path.join(home, 'bin')}:/usr/bin:/bin`, SC_BIN_DIRS: '', SC_APPS_DIR: path.join(home, 'Applications') };
  return {
    ...s, home, env, scHome, stable: path.join(scHome, 'bridge'),
    manifest: path.join(home, chrome, 'NativeMessagingHosts/com.superficialcontrol.bridge.json'),
    npx: (...a) => spawnSync(process.execPath, [path.join(repo, 'bridge/superficial-control.js'), ...a], { encoding: 'utf8', env }),
  };
}

test('npx superficial-control setup copies the bridge to a folder that stays, and points Chrome and every agent at the copy', async () => {
  const s = npxSandbox();
  const r = s.npx('setup');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(`bridge copy +${s.stable} \\(version ${JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version}\\)`));
  // The copy is the bridge's files, the host's wrapper and the packages those import (the SDK's own dependencies too): no test, extension or store file.
  assert.deepEqual(fs.readdirSync(s.stable).filter(f => f.endsWith('.js')).sort(), fs.readdirSync(path.join(root, 'bridge')).filter(f => f.endsWith('.js')).sort());
  assert.deepEqual(fs.readdirSync(s.stable).filter(f => !f.endsWith('.js')).sort(), ['host.sh', 'node_modules', 'package.json']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.stable, 'package.json'), 'utf8')).type, 'module', 'the copy has its own package.json: its .js files are modules');
  const sdk = JSON.parse(fs.readFileSync(path.join(root, 'node_modules/@modelcontextprotocol/sdk/package.json'), 'utf8'));
  for (const pkg of ['@modelcontextprotocol/sdk', 'zod', ...Object.keys(sdk.dependencies)]) assert.ok(fs.existsSync(path.join(s.stable, 'node_modules', pkg, 'package.json')), pkg);
  assert.ok(!fs.existsSync(path.join(s.stable, 'node_modules/playwright')), 'a development dependency is not copied');
  // Chrome starts the copy, with the node that ran setup.
  const manifest = JSON.parse(fs.readFileSync(s.manifest, 'utf8'));
  assert.equal(manifest.path, path.join(s.stable, 'host.sh'));
  assert.equal(fs.readFileSync(manifest.path, 'utf8'), `#!/bin/sh\nexec "${process.execPath}" "${path.join(s.stable, 'host.js')}" "$@"\n`);
  // So does the agent browser, and the command that opens it is the copy's.
  if (process.platform === 'darwin') {
    assert.equal(JSON.parse(fs.readFileSync(path.join(s.scHome, 'agent-browser/NativeMessagingHosts/com.superficialcontrol.bridge.json'), 'utf8')).path, manifest.path);
    assert.ok(r.stdout.includes(`${stableNode()} ${path.join(s.stable, 'cli.js')} browser`), r.stdout);
  }
  // So does every agent.
  const mcp = path.join(s.stable, 'mcp.js');
  assert.match(s.calls(), new RegExp(`claude mcp add -s user sc -- \\S+node ${mcp}`));
  assert.match(s.calls(), new RegExp(`codex mcp add sc -- \\S+node ${mcp}`));
  assert.match(s.calls(), new RegExp(`gemini mcp add -s user sc \\S+node ${mcp}`));
  assert.match(s.calls(), new RegExp(`opencode mcp add --global sc -- \\S+node ${mcp}`));
  const cursor = JSON.parse(fs.readFileSync(`${s.home}/.cursor/mcp.json`, 'utf8'));
  assert.deepEqual(Object.keys(cursor.mcpServers).sort(), ['other', 'sc']);
  assert.equal(cursor.mcpServers.sc.args[0], mcp);
  // The copy runs on its own: its MCP server starts from there and lists the tools. Nothing above it holds a node_modules, so it used its own.
  const client = new Client({ name: 'setup-test', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [mcp], env: s.env }));
  try { assert.ok((await client.listTools()).tools.some(t => t.name === 'navigate')); } finally { await client.close(); }
});

test('npx superficial-control setup --dry-run changes nothing and says where the copy would go', () => {
  const s = npxSandbox();
  const before = fs.readFileSync(`${s.home}/.cursor/mcp.json`, 'utf8');
  const r = s.npx('setup', '--dry-run');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(`would copy to ${s.stable}`));
  assert.match(r.stdout, new RegExp(`would run: claude mcp add -s user sc -- \\S+node ${path.join(s.stable, 'mcp.js')}`));
  assert.ok(!fs.existsSync(s.scHome), 'no copy');
  assert.ok(!fs.existsSync(s.manifest), 'no host registered');
  assert.equal(s.calls(), '');
  assert.equal(fs.readFileSync(`${s.home}/.cursor/mcp.json`, 'utf8'), before);
});

test('running npx superficial-control setup again replaces the copy; --remove takes sc out of the agents and leaves the copy', () => {
  const s = npxSandbox();
  assert.equal(s.npx('setup').status, 0);
  fs.writeFileSync(path.join(s.stable, 'old.js'), '// from an earlier version');
  fs.rmSync(path.join(s.stable, 'node_modules/zod'), { recursive: true });
  const again = s.npx('setup', '--only', 'cursor,claude');
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.ok(!fs.existsSync(path.join(s.stable, 'old.js')), 'a file the new version does not have is gone');
  assert.ok(fs.existsSync(path.join(s.stable, 'node_modules/zod/package.json')), 'and what was damaged is whole again');
  assert.equal(fs.readFileSync(path.join(s.stable, 'mcp.js'), 'utf8'), fs.readFileSync(path.join(root, 'bridge/mcp.js'), 'utf8'));
  assert.ok(!fs.existsSync(`${s.stable}.new`), 'no half-built copy left beside it');
  const gone = s.npx('setup', '--remove');
  assert.match(s.calls(), /claude mcp remove -s user sc/);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(`${s.home}/.cursor/mcp.json`, 'utf8')).mcpServers), ['other']);
  assert.ok(fs.existsSync(path.join(s.stable, 'mcp.js')), 'the copy stays');
  assert.match(gone.stdout, new RegExp(`copy is still in ${s.stable}`));
});

test('superficial-control without "setup" says how to use it and changes nothing', () => {
  const s = npxSandbox();
  for (const [args, status] of [[[], 0], [['--help'], 0], [['bogus'], 2]]) {
    const r = s.npx(...args);
    assert.equal(r.status, status, args.join(' '));
    assert.match(r.stdout, /npx superficial-control setup/);
  }
  assert.ok(!fs.existsSync(s.scHome));
  assert.equal(s.calls(), '');
});

// stage() on a small tree laid out as npm does: dependencies beside the package, one with a nested copy of another package.
test('stage() copies the dependencies of the package and theirs, keeps a nested version where it was, and leaves out what is only for development', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-stage-'));
  const pkg = (at, json, files = {}) => {
    fs.mkdirSync(path.join(dir, at), { recursive: true });
    fs.writeFileSync(path.join(dir, at, 'package.json'), JSON.stringify(json));
    for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, at, f)), { recursive: true }); fs.writeFileSync(path.join(dir, at, f), text); }
  };
  const top = 'node_modules/superficial-control';
  pkg(top, { name: 'superficial-control', version: '9.9.9', dependencies: { a: '1', '@s/d': '1' }, devDependencies: { dev: '1' } }, { 'bridge/host.js': '// host', 'bridge/notes.txt': 'not code', 'bridge/host.sh': 'generated' });
  pkg('node_modules/a', { name: 'a', version: '1.0.0', dependencies: { b: '1' } }, { 'index.js': '// a' });
  pkg('node_modules/b', { name: 'b', version: '1.0.0', dependencies: { c: '1' }, peerDependencies: { opt: '1' }, peerDependenciesMeta: { opt: { optional: true } } });
  pkg('node_modules/b/node_modules/c', { name: 'c', version: '1.0.0' });                  // b's own c
  pkg('node_modules/@s/d', { name: '@s/d', version: '1.0.0', dependencies: { c: '2' } });
  pkg('node_modules/c', { name: 'c', version: '2.0.0' });                                   // the c that d gets
  pkg('node_modules/dev', { name: 'dev', version: '1.0.0' });
  const to = path.join(dir, 'kept/bridge');
  assert.equal(stage(path.join(dir, top, 'bridge'), to), '9.9.9');
  const version = at => JSON.parse(fs.readFileSync(path.join(to, 'node_modules', at, 'package.json'), 'utf8')).version;
  assert.deepEqual([version('a'), version('b'), version('b/node_modules/c'), version('@s/d'), version('c')], ['1.0.0', '1.0.0', '1.0.0', '1.0.0', '2.0.0']);
  assert.deepEqual(fs.readdirSync(path.join(to, 'node_modules')).sort(), ['@s', 'a', 'b', 'c']);
  assert.deepEqual(fs.readdirSync(to).sort(), ['host.js', 'node_modules', 'package.json'], 'only the .js files of bridge/');
  // a dependency that is not installed is an error, not a copy that fails later
  fs.rmSync(path.join(dir, 'node_modules/a'), { recursive: true });
  assert.throws(() => stage(path.join(dir, top, 'bridge'), to), /a is needed by .* but is not installed/);
  assert.ok(fs.existsSync(path.join(to, 'host.js')), 'the copy that was there still works');
  fs.rmSync(dir, { recursive: true, force: true });
});

// The note in the agents' memory files: added once beside what is there, replaced (not repeated) on a second run, taken out by --remove.
test('setup adds a "use the sc tools for the browser" note to each agent\'s memory file, once, and --remove takes it out', () => {
  const s = sandbox();
  fs.mkdirSync(`${s.home}/.claude`);
  fs.writeFileSync(`${s.home}/.claude/CLAUDE.md`, '# Mine\nKeep this.\n');
  assert.equal(s.run().status, 0);
  s.run();
  const claude = fs.readFileSync(`${s.home}/.claude/CLAUDE.md`, 'utf8');
  assert.ok(claude.startsWith('# Mine\nKeep this.\n\n<!-- superficial:start'), claude);
  assert.equal(claude.match(/superficial:start/g).length, 1, 'not repeated by a second run');
  assert.match(claude, /use the `sc` tools/);
  for (const f of ['.codex/AGENTS.md', '.gemini/GEMINI.md', '.config/opencode/AGENTS.md']) assert.match(fs.readFileSync(`${s.home}/${f}`, 'utf8'), /superficial:start/, f);
  s.run('--remove');
  assert.equal(fs.readFileSync(`${s.home}/.claude/CLAUDE.md`, 'utf8'), '# Mine\nKeep this.\n');
  assert.ok(!fs.existsSync(`${s.home}/.codex/AGENTS.md`), 'a file that was only the note is gone');
});

test('--no-memory leaves the memory files alone', () => {
  const s = sandbox();
  assert.equal(s.run('--no-memory').status, 0);
  assert.ok(!fs.existsSync(`${s.home}/.claude/CLAUDE.md`));
  assert.ok(!fs.existsSync(`${s.home}/.codex/AGENTS.md`));
});

test('an agent installed where PATH does not look (~/.local/bin on a fresh Mac) is still found, and run by its full path', () => {
  const s = sandbox();
  const local = path.join(s.home, '.local/bin');
  fs.mkdirSync(local, { recursive: true });
  fs.renameSync(path.join(s.home, 'bin/claude'), path.join(local, 'claude'));
  const r = spawnSync(process.execPath, [path.join(repo, 'bridge/setup.js'), '--only', 'claude'],
    { encoding: 'utf8', env: { ...process.env, HOME: s.home, PATH: `${path.join(s.home, 'bin')}:/usr/bin:/bin`, SC_BIN_DIRS: local, SC_APPS_DIR: path.join(s.home, 'Applications') } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(s.calls(), /claude mcp add -s user sc/);
});

test('the closing steps say what to do per agent, and no longer ask for a browser restart', () => {
  const s = sandbox();
  fs.mkdirSync(`${s.home}/Library/Application Support/Claude`, { recursive: true });
  const r = s.run();
  assert.match(r.stdout, /Claude \(app\)\s+quit it fully/);
  assert.match(r.stdout, /Claude Code\s+start a new session.*mcp__sc/);
  assert.match(r.stdout, /Ask it: "Use the sc browser tools/);
  assert.doesNotMatch(r.stdout, /restart the browser/i);
  const none = sandbox();
  for (const f of fs.readdirSync(path.join(none.home, 'bin'))) fs.rmSync(path.join(none.home, 'bin', f));
  fs.rmSync(`${none.home}/.cursor`, { recursive: true }); fs.rmSync(`${none.home}/.omp`, { recursive: true });
  assert.match(none.run().stdout, /No coding agent was found/);
});

// install.sh, the curl one-liner for a computer without Node.js: it downloads Node.js (here from a stand-in for nodejs.org), checks it against
// the published checksum, keeps it in ~/.superficialcontrol/node and runs setup with it. A download that does not match is not used.
test('install.sh fetches Node.js when there is none, checks it, and runs setup with it', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sc-curl-')));
  const home = path.join(dir, 'home'), dist = path.join(dir, 'dist'), scHome = path.join(home, '.superficialcontrol');
  const plat = process.platform === 'darwin' ? 'darwin' : 'linux', arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  const name = `node-v24.0.0-${plat}-${arch}`, bin = path.join(dir, 'build', name, 'bin');
  fs.mkdirSync(bin, { recursive: true }); fs.mkdirSync(dist); fs.mkdirSync(home);
  fs.writeFileSync(path.join(bin, 'node'), `#!/bin/sh\nexec "${process.execPath}" "$@"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'npx'), `#!/bin/sh\necho "npx $* | $(command -v node)" > "${dir}/npx.log"\necho "$npm_config_cache" > "${dir}/cache.log"\n`, { mode: 0o755 });
  spawnSync('tar', ['-czf', path.join(dist, `${name}.tar.gz`), '-C', path.join(dir, 'build'), name]);
  const sum = spawnSync('shasum', ['-a', '256', path.join(dist, `${name}.tar.gz`)], { encoding: 'utf8' }).stdout.split(' ')[0];
  const sh = (sums) => {
    fs.writeFileSync(path.join(dist, 'SHASUMS256.txt'), `${sums}  ${name}.tar.gz\n`);
    return spawnSync('sh', [path.join(root, 'install.sh'), '--dry-run'], { encoding: 'utf8',
      env: { HOME: home, SC_HOME: scHome, PATH: '/usr/bin:/bin', SC_NODE_DIST: `file://${dist}`, SC_NODE_SEARCH: '' } });
  };
  const bad = sh('0'.repeat(64));
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /did not match/);
  assert.ok(!fs.existsSync(path.join(scHome, 'node')), 'a download that does not match is not kept');
  const r = sh(sum);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(fs.existsSync(path.join(scHome, 'node/bin/node')));
  assert.equal(fs.statSync(scHome).mode & 0o777, 0o700, 'the folder holds the bridge\'s log and sockets: only the user\'s');
  assert.equal(fs.readFileSync(path.join(dir, 'npx.log'), 'utf8').trim(), `npx -y superficial-control@latest setup --dry-run | ${path.join(scHome, 'node/bin/node')}`);
  fs.rmSync(path.join(dir, 'npx.log'));
  const again = sh(sum);                                     // a second run uses the copy it already has: no download
  assert.equal(again.status, 0, again.stderr);
  assert.doesNotMatch(again.stderr, /downloading/);
  // A node that has no npx beside it (some systems and apps bring one) is not used: ours is, which has it.
  const bare = path.join(dir, 'bare');
  fs.mkdirSync(bare);
  fs.symlinkSync(process.execPath, path.join(bare, 'node'));
  fs.rmSync(path.join(scHome, 'node'), { recursive: true });
  const env = { HOME: home, SC_HOME: scHome, PATH: `${bare}:/usr/bin:/bin`, SC_NODE_DIST: `file://${dist}`, SC_NODE_SEARCH: '' };
  const own = spawnSync('sh', [path.join(root, 'install.sh'), '--dry-run'], { encoding: 'utf8', env });
  assert.equal(own.status, 0, own.stderr);
  assert.match(own.stderr, /downloading its own copy/);
  // npx keeps its files with ours: a ~/.npm with root's files in it stops npm.
  assert.equal(fs.readFileSync(path.join(dir, 'cache.log'), 'utf8').trim(), path.join(scHome, 'npm-cache'));
  // Cut off anywhere on its way (curl | sh runs what came), the script does nothing.
  const whole = fs.readFileSync(path.join(root, 'install.sh'), 'utf8');
  fs.rmSync(path.join(dir, 'npx.log'));
  for (const end of ['main "$@"\n', ' setup "$@"\n}', '-control@latest', '  NODE="$(find_node)"']) {
    spawnSync('sh', [], { encoding: 'utf8', env, input: whole.slice(0, whole.lastIndexOf(end)) });
    assert.ok(!fs.existsSync(path.join(dir, 'npx.log')), `cut before ${end}`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Homebrew\'s node is written as its opt/ link, which a brew upgrade keeps; any other node as it is', () => {
  const has = new Set(['/opt/homebrew/opt/node/bin/node', '/usr/local/opt/node@22/bin/node']);
  assert.equal(stableNode('/opt/homebrew/Cellar/node/26.13.0_2/bin/node', f => has.has(f)), '/opt/homebrew/opt/node/bin/node');
  assert.equal(stableNode('/usr/local/Cellar/node@22/22.9.0/bin/node', f => has.has(f)), '/usr/local/opt/node@22/bin/node');
  assert.equal(stableNode('/opt/homebrew/Cellar/node@24/24.1.0/bin/node', f => has.has(f)), '/opt/homebrew/Cellar/node@24/24.1.0/bin/node', 'no opt link: unchanged');
  assert.equal(stableNode('/Users/x/.superficialcontrol/node/bin/node', () => true), '/Users/x/.superficialcontrol/node/bin/node');
});

test('the Claude app is found before its first start, and Claude Code without its command is set up through ~/.claude.json', () => {
  const s = sandbox();
  fs.rmSync(path.join(s.home, 'bin/claude'));
  fs.writeFileSync(`${s.home}/.claude.json`, JSON.stringify({ numStartups: 3, mcpServers: { other: { command: 'x' } } }));
  fs.mkdirSync(path.join(s.home, 'Applications/Claude.app'), { recursive: true });
  const r = s.run('--only', 'claude,claude-desktop');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const cc = JSON.parse(fs.readFileSync(`${s.home}/.claude.json`, 'utf8'));
  assert.equal(cc.numStartups, 3, 'the rest of the file is kept');
  assert.deepEqual(Object.keys(cc.mcpServers).sort(), ['other', 'sc']);
  assert.equal(cc.mcpServers.sc.type, 'stdio');
  assert.ok(JSON.parse(fs.readFileSync(`${s.home}/Library/Application Support/Claude/claude_desktop_config.json`, 'utf8')).mcpServers.sc);
  assert.match(r.stdout, /Claude \(app\)\s+quit it fully/);
  s.run('--remove', '--only', 'claude');
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(`${s.home}/.claude.json`, 'utf8')).mcpServers), ['other']);
});

test('Codex is found when only its app is there, and run by the command inside it', () => {
  const s = sandbox();
  const inApp = path.join(s.home, 'Applications/Codex.app/Contents/Resources');
  fs.mkdirSync(inApp, { recursive: true });
  fs.renameSync(path.join(s.home, 'bin/codex'), path.join(inApp, 'codex'));
  const r = s.run('--only', 'codex');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(s.calls(), /codex mcp add sc -- /);
});

// The end marker edited away, then setup run twice: the second run must not take the old start marker and the new end marker for one note.
test('a note whose end marker is gone is left alone, and the text after it is kept by later runs and by --remove', () => {
  const s = sandbox();
  const file = `${s.home}/.claude/CLAUDE.md`;
  fs.mkdirSync(path.dirname(file));
  const read = () => fs.readFileSync(file, 'utf8');
  s.run('--only', 'claude');
  fs.writeFileSync(file, read().replace('<!-- superficial:end -->\n', '') + '\n## Mine\nKeep this.\n');
  const broken = read();
  s.run('--only', 'claude');
  s.run('--only', 'claude');
  assert.ok(read().startsWith(broken.trimEnd()), read());
  assert.equal(read().match(/superficial:start/g).length, 2, 'the unclosed one and one whole note');
  s.run('--remove', '--only', 'claude');
  assert.equal(read(), broken);
});

test('--remove says FAILED when the agent\'s own remove fails, and "not configured" when there was no such server', () => {
  const s = sandbox();
  const stub = (cli, say, status) => fs.writeFileSync(path.join(s.home, 'bin', cli),
    `#!/bin/sh\nif [ "$2" = remove ]; then echo '${say}' >&2; exit ${status}; fi\n`, { mode: 0o755 });
  stub('codex', 'Error: config.toml is not readable', 1);
  stub('claude', 'No MCP server named "sc" in user scope', 1);
  stub('gemini', 'Server "sc" not found in user settings.', 0);
  const r = s.run('--remove', '--only', 'claude,codex,gemini');
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /Codex \(CLI, app\) +FAILED Error: config\.toml is not readable/);
  assert.match(r.stdout, /Claude Code +not configured/);
  assert.match(r.stdout, /Gemini CLI +not configured/);
  // A normal setup removes before it adds, and does not care how that went.
  const add = s.run('--only', 'codex');
  assert.equal(add.status, 0, add.stdout + add.stderr);
  assert.match(add.stdout, /Codex \(CLI, app\) +added/);
});

// The README has the user put SC_BROWSER=main in the env of the agent's `sc` server: an update must not lose it.
test('the env on an agent\'s sc entry is kept when setup writes it again', () => {
  const s = sandbox();
  const env = { SC_BROWSER: 'main', SC_NAME: 'Ann' };
  const old = JSON.stringify({ mcpServers: { sc: { command: 'node', args: ['/old/mcp.js'], env } } });
  fs.writeFileSync(`${s.home}/.cursor/mcp.json`, old);
  // The agents with their own `mcp add` command: it is `mcp remove` first, so the env is read from their config before that.
  fs.writeFileSync(`${s.home}/.claude.json`, old);
  fs.mkdirSync(`${s.home}/.gemini`);
  fs.writeFileSync(`${s.home}/.gemini/settings.json`, old);
  const codex = JSON.stringify({ name: 'sc', transport: { type: 'stdio', env } });
  fs.writeFileSync(path.join(s.home, 'bin/codex'),
    `#!/bin/sh\necho "codex $*" >> "${s.home}/calls.log"\nif [ "$2" = get ]; then echo 'a warning' >&2; echo '${codex}'; fi\n`, { mode: 0o755 });
  const r = s.run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const node = stableNode(), mcp = path.join(repo, 'bridge/mcp.js');
  for (const line of [`claude mcp add -s user sc -e SC_BROWSER=main -e SC_NAME=Ann -- ${node} ${mcp}`,
    `codex mcp add sc --env SC_BROWSER=main --env SC_NAME=Ann -- ${node} ${mcp}`,
    `gemini mcp add -s user -e SC_BROWSER=main -e SC_NAME=Ann sc ${node} ${mcp}`]) assert.ok(s.calls().split('\n').includes(line), `${line}\n${s.calls()}`);
  assert.deepEqual(JSON.parse(fs.readFileSync(`${s.home}/.cursor/mcp.json`, 'utf8')).mcpServers.sc, { command: node, args: [mcp], env });
});

test('--only without a list is a usage error, and nothing is touched', () => {
  const s = sandbox();
  for (const args of [['--only'], ['--only', '--dry-run']]) {
    const r = s.run(...args);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /^usage: .*--only.*\n$/);
  }
  assert.equal(s.calls(), '');
  assert.ok(!fs.existsSync(`${s.home}/.omp/agent/mcp.json`));
});
