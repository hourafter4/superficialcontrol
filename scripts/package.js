#!/usr/bin/env node
// Builds the Chrome Web Store upload: dist/superficial-control-<version>.zip from extension/.
//   npm run package
// The manifest's "key" is removed: it only pins the extension ID for Load unpacked, and the store assigns its own.
// Dotfiles (.DS_Store and the like) are left out. Needs the `zip` command (macOS and most Linux have it).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'extension');
const manifest = JSON.parse(fs.readFileSync(path.join(src, 'manifest.json'), 'utf8'));
const out = path.join(root, 'dist', `superficial-control-${manifest.version}.zip`);

const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-package-'));
fs.cpSync(src, stage, { recursive: true, filter: f => !path.basename(f).startsWith('.') || f === src });
delete manifest.key;
fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.rmSync(out, { force: true });
execFileSync('zip', ['-r', '-X', '-q', out, '.'], { cwd: stage });
fs.rmSync(stage, { recursive: true, force: true });
console.log(`${path.relative(root, out)}  ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
