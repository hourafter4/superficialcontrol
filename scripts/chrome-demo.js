// Opens a visible Google Chrome window in a separate profile (~/.superficialcontrol/chrome-demo)
// with the extension loaded and the native host registered. Your normal Chrome profile is untouched.
// Branded Chrome ignores --load-extension, so the extension is loaded over the DevTools pipe
// (Extensions.loadUnpacked, allowed only with --enable-unsafe-extension-debugging).
//   node scripts/chrome-demo.js [--port 9555]     (keep it running; Ctrl+C closes the window)
import { spawn, execFileSync } from 'node:child_process';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const profile = path.join(os.homedir(), '.superficialcontrol', 'chrome-demo');
const port = process.argv.includes('--port') ? process.argv[process.argv.indexOf('--port') + 1] : '9555';
fs.mkdirSync(profile, { recursive: true });
execFileSync(process.execPath, [path.join(root, 'bridge/install.js'), '--profile', profile], { stdio: 'inherit' });

// Demo profile only: no password-save or breached-password prompts. While Chrome shows those,
// it silently suppresses alert()/confirm() in the tab (found by scripts/capability-check.js).
const prefsFile = path.join(profile, 'Default', 'Preferences');
fs.mkdirSync(path.dirname(prefsFile), { recursive: true });
const prefs = fs.existsSync(prefsFile) ? JSON.parse(fs.readFileSync(prefsFile, 'utf8')) : {};
prefs.credentials_enable_service = false;
prefs.profile = { ...prefs.profile, password_manager_enabled: false, password_manager_leak_detection: false };
fs.writeFileSync(prefsFile, JSON.stringify(prefs));
// Chrome keeps the extension's old service-worker script while the manifest version is unchanged;
// clear the (demo-only) cache so the latest code from disk always runs.
fs.rmSync(path.join(profile, 'Default', 'Service Worker'), { recursive: true, force: true });

const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  `--user-data-dir=${profile}`, '--remote-debugging-pipe', `--remote-debugging-port=${port}`,
  '--enable-unsafe-extension-debugging', '--no-first-run', '--no-default-browser-check', '--window-size=1400,900',
  'about:blank',
], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });

const [, , , toChrome, fromChrome] = chrome.stdio;
let buf = '';
const waiting = new Map();
fromChrome.on('data', d => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\0')) >= 0) {
    const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    waiting.get(m.id)?.(m); waiting.delete(m.id);
  }
});
const send = (id, method, params) => new Promise(r => { waiting.set(id, r); toChrome.write(JSON.stringify({ id, method, params }) + '\0'); });

const res = await send(1, 'Extensions.loadUnpacked', { path: path.join(root, 'extension') });
console.log(res.error ? `load failed: ${res.error.message}` : `extension loaded: ${res.result.id}`);
console.log(`DevTools on 127.0.0.1:${port}. Close with Ctrl+C.`);
chrome.on('exit', () => process.exit(0));
process.on('SIGINT', () => chrome.kill());
process.on('SIGTERM', () => chrome.kill());
