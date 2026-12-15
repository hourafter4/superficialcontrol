// What `npm publish` would send, from `npm pack --dry-run`: the bridge and nothing else, enough to run `npx superficial-control setup`.
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const bridge = fs.readdirSync(path.join(root, 'bridge')).filter(f => f.endsWith('.js')).map(f => `bridge/${f}`);

function pack() {
  const r = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: root, encoding: 'utf8', env: { ...process.env, PATH: `${path.dirname(process.execPath)}:${process.env.PATH}` } });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout)[0];
}

test('the package is public and named for npx, with the three commands and the Node version setup needs', () => {
  assert.equal(pkg.name, 'superficial-control');
  assert.notEqual(pkg.private, true);
  assert.deepEqual(pkg.bin, { sc: 'bridge/cli.js', 'sc-mcp': 'bridge/mcp.js', 'superficial-control': 'bridge/superficial-control.js' });
  assert.equal(pkg.engines.node, '>=22');
  assert.match(pkg.repository.url, /hourafter4\/superficialcontrol/);
  assert.match(pkg.homepage, /hourafter4\/superficialcontrol/);
  for (const file of Object.values(pkg.bin)) assert.match(read(file), /^#!\/usr\/bin\/env node\n/, `${file} starts with a shebang`);
});

test('the package holds the bridge, the licence and the readme, and no test, extension, store, bench or doc file', () => {
  const { files, size } = pack();
  assert.deepEqual(files.map(f => f.path).sort(), ['LICENSE', 'README.md', ...bridge, 'package.json'].sort());
  assert.ok(size < 100 * 1024, `${size} bytes packed`);
});

// The modules a file imports: `import x from 'm'`, `import 'm'` and `import('m')`.
const IMPORT = /^\s*import\s[^'"]*?from\s+['"]([^'"]+)['"]|^\s*import\s+['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/gm;
const importsOf = text => [...text.matchAll(IMPORT)].map(m => m[1] || m[2] || m[3]);

test('everything the packed bridge imports is in it or declared as a dependency', () => {
  const packed = new Set(pack().files.map(f => f.path));
  const needed = new Set();
  for (const file of bridge) {
    for (const spec of importsOf(read(file))) {
      if (spec.startsWith('node:')) continue;
      if (spec.startsWith('.')) assert.ok(packed.has(path.posix.join('bridge', spec)), `${file} imports ${spec}, which the package does not hold`);
      else needed.add(spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]);
    }
  }
  for (const dep of ['@modelcontextprotocol/sdk', 'zod']) assert.ok(needed.has(dep), `the scan finds the bridge's import of ${dep}`);
  for (const dep of needed) assert.ok(dep in pkg.dependencies, `${dep} is imported but is not in "dependencies"`);
});
