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

const root = path.resolve(import.meta.dirname, '..');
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
  const run = (...a) => spawnSync(process.execPath, [path.join(root, 'bridge/setup.js'), ...a],
    { encoding: 'utf8', env: { ...process.env, HOME: home, PATH: `${bin}:/usr/bin:/bin` } });
  return { home, run, calls: () => fs.existsSync(`${home}/calls.log`) ? fs.readFileSync(`${home}/calls.log`, 'utf8') : '' };
}

test('adds sc to every harness found, keeping existing servers', () => {
  const s = sandbox();
  const r = s.run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const mcp = path.join(root, 'bridge/mcp.js');
  assert.match(s.calls(), new RegExp(`claude mcp add -s user sc -- \\S+node ${mcp}`));
  assert.match(s.calls(), new RegExp(`codex mcp add sc -- \\S+node ${mcp}`));
  assert.match(s.calls(), new RegExp(`gemini mcp add -s user sc \\S+node ${mcp}`));
  assert.match(s.calls(), new RegExp(`opencode mcp add --global sc -- \\S+node ${mcp}`));
  const cursor = JSON.parse(fs.readFileSync(`${s.home}/.cursor/mcp.json`, 'utf8'));
  assert.deepEqual(Object.keys(cursor.mcpServers).sort(), ['other', 'sc']);
  assert.equal(cursor.mcpServers.sc.args[0], mcp);
  assert.ok(fs.existsSync(`${s.home}/.cursor/mcp.json.bak`));
  assert.equal(JSON.parse(fs.readFileSync(`${s.home}/.omp/agent/mcp.json`, 'utf8')).mcpServers.sc.args[0], mcp);
  assert.match(r.stdout, /Windsurf\s+not found, skipped/);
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
  const mcp = path.join(root, 'bridge/mcp.js');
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


// `npx superficial-control setup` is bridge/superficial-control.js. Here it runs from this repo, which is laid out as the installed package is
// (bridge/ with package.json and node_modules beside it). The sandbox has a Chrome profile folder, so the native host gets registered somewhere to look at.
function npxSandbox() {
  const s = sandbox();
  const home = fs.realpathSync(s.home);                  // (install.js is run by its real path, and /tmp is a link)
  const chrome = process.platform === 'darwin' ? 'Library/Application Support/Google/Chrome' : '.config/google-chrome';
  fs.mkdirSync(path.join(home, chrome), { recursive: true });
  const scHome = path.join(home, '.superficialcontrol');
  const env = { ...process.env, HOME: home, SC_HOME: scHome, NODE_PATH: '', PATH: `${path.join(home, 'bin')}:/usr/bin:/bin` };
  return {
    ...s, home, env, scHome, stable: path.join(scHome, 'bridge'),
    manifest: path.join(home, chrome, 'NativeMessagingHosts/com.superficialcontrol.bridge.json'),
    npx: (...a) => spawnSync(process.execPath, [path.join(root, 'bridge/superficial-control.js'), ...a], { encoding: 'utf8', env }),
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
