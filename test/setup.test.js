// bridge/setup.js against a throwaway HOME with stub harness CLIs: real configs are never touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
// paths.js puts the agent profile under SC_HOME when that is set, and under the home directory otherwise: setup must find the throwaway HOME.
const outerEnv = { ...process.env };
delete outerEnv.SC_HOME;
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
    { encoding: 'utf8', env: { ...outerEnv, HOME: home, PATH: `${bin}:/usr/bin:/bin` } });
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

test('registers the host in the agent profile, and says to run sc browser', () => {
  const s = sandbox();
  const profile = `${s.home}/.superficialcontrol/agent-browser`;
  const r = s.run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(fs.existsSync(`${profile}/NativeMessagingHosts/com.superficialcontrol.bridge.json`));
  assert.equal(fs.statSync(profile).mode & 0o777, 0o700);
  const lines = r.stdout.split('\n');
  assert.ok(lines.includes(`  agent browser    registered in ${profile}`), r.stdout);
  assert.ok(lines.includes(`Next: run node ${path.join(root, 'bridge/cli.js')} browser once and follow its steps; agents then use that browser. Restart your agents so they pick up the tools.`), r.stdout);
});

test('--dry-run creates no agent profile; --remove leaves it as it is', () => {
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
  assert.match(rm.stdout, /^Removing Superficial Control/);
  assert.doesNotMatch(rm.stdout, /agent browser/);
  assert.deepEqual(tree(), files);
  assert.equal(fs.readFileSync(host, 'utf8'), text);
  assert.equal(fs.statSync(host).mtimeMs, stat.mtimeMs);          // not even written again
});
