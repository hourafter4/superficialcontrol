// A frozen copy of the tree at one commit, so a benchmark run measures that commit and not whatever is being edited:
//   node bench/real/snapshot.mjs <ref> [dir]      (dir defaults to /tmp/scb-<sha7>; short, because a unix socket path is limited to ~100 bytes)
// = git archive <ref> | tar -x -C <dir>, plus a node_modules symlink and a .snapshot-sha file. An existing snapshot is never touched.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, execSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '../..');

export function makeSnapshot(ref, dir) {
  const sha = execFileSync('git', ['-C', ROOT, 'rev-parse', '--short=7', `${ref}^{commit}`], { encoding: 'utf8' }).trim();
  dir ??= `/tmp/scb-${sha}`;
  if (fs.existsSync(dir)) {
    const have = fs.existsSync(path.join(dir, '.snapshot-sha')) && fs.readFileSync(path.join(dir, '.snapshot-sha'), 'utf8').trim();
    if (have !== sha) throw new Error(`${dir} exists and is not a snapshot of ${sha} (it says ${have || 'nothing'}); pick another dir`);
    return { dir, sha };
  }
  fs.mkdirSync(dir, { recursive: true });
  execSync('git -C "$R" archive "$S" | tar -x -C "$D"', { env: { ...process.env, R: ROOT, S: sha, D: dir } });
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'));
  fs.writeFileSync(path.join(dir, '.snapshot-sha'), sha + '\n');
  return { dir, sha };
}

export function readSnapshot(dir) {
  for (const f of ['bridge/mcp.js', 'extension/manifest.json', 'test/launch.js', 'node_modules']) {
    if (!fs.existsSync(path.join(dir, f))) throw new Error(`${dir} is not a snapshot (no ${f}); make one with: node bench/real/snapshot.mjs <ref> ${dir}`);
  }
  const f = path.join(dir, '.snapshot-sha');
  return { dir: path.resolve(dir), sha: fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim() : 'unknown' };
}

if (import.meta.filename === process.argv[1]) {
  const [ref, dir] = process.argv.slice(2);
  if (!ref) { console.error('usage: node bench/real/snapshot.mjs <ref> [dir]'); process.exit(2); }
  const s = makeSnapshot(ref, dir);
  console.log(`${s.dir} (${s.sha})`);
}
