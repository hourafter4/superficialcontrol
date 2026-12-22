// A Chromium of its own, started the way a user starts Chrome, with the extension loaded and the native host registered in a throwaway
// profile. launch.js drives Chromium through Playwright, which tells every page it knows that it is visible and focused: a tab the
// extension opens in the background is never hidden there. Here it is (document.visibilityState === 'hidden'), as in the user's Chrome.
// dpr: the display's scale factor (2 for a Retina display).
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { profileDir, registerHost } from './launch.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));
// As in launch.js: this browser is a "main" one, so a client of these tests must not go looking for, or start, the agent browser.
process.env.SC_BROWSER ||= 'main';

// One DevTools websocket to a target, with evaluate().
async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); pending.get(m.id)?.(m); pending.delete(m.id); };
  const send = async (method, params) => {
    const m = await new Promise(res => { pending.set(++id, res); ws.send(JSON.stringify({ id, method, params })); });
    if (m.error) throw new Error(`${method}: ${m.error.message}`);
    return m.result;
  };
  return {
    send,
    async eval(expression) {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result?.value;
    },
    close: () => ws.close(),
  };
}

export async function launchRaw({ profile = '.profiles/raw', scHome, dpr = 1, permMode = 'act', confirmActions = 'off' } = {}) {
  const dir = profileDir(profile);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  registerHost(dir);
  const ext = path.join(root, 'extension');
  const proc = spawn(chromium.executablePath(), [`--user-data-dir=${dir}`, '--remote-debugging-port=0', '--headless=new', '--window-size=1280,800',
    '--no-first-run', '--no-default-browser-check', '--use-mock-keychain', '--password-store=basic',
    `--disable-extensions-except=${ext}`, `--load-extension=${ext}`, ...(dpr !== 1 ? [`--force-device-scale-factor=${dpr}`] : []), 'about:blank'],
  { env: { ...process.env, ...(scHome ? { SC_HOME: scHome } : {}) }, stdio: 'ignore' });
  // A run that is killed (a test timeout) never gets to close(): do not leave the browser, and the native host it started, behind.
  const reap = () => { if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL'); };
  process.once('exit', reap);
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => { reap(); process.exit(1); });
  let port;
  for (let i = 0; i < 100 && !port; i++) {                       // the browser writes the port it got to this file
    try { port = Number(fs.readFileSync(path.join(dir, 'DevToolsActivePort'), 'utf8').split('\n')[0]); } catch { await sleep(100); }
  }
  const targets = async () => (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const raw = {
    proc, port, targets,
    // Evaluate in the page (main world) of the first tab whose address contains `part`.
    async page(part, expression) {
      const t = (await targets()).find(x => x.type === 'page' && x.url.includes(part));
      if (!t) throw new Error(`no tab with ${part}`);
      const c = await connect(t.webSocketDebuggerUrl);
      try { return await c.eval(expression); } finally { c.close(); }
    },
    // The classes of the agent's overlay in a tab ('root on still'): it is in a closed shadow root, which the DevTools protocol can see into.
    async overlay(part) {
      const t = (await targets()).find(x => x.type === 'page' && x.url.includes(part));
      const c = await connect(t.webSocketDebuggerUrl);
      try {
        const { root } = await c.send('DOM.getDocument', { depth: -1, pierce: true });
        const all = (n, out = []) => { out.push(n); for (const k of [...(n.shadowRoots || []), ...(n.children || [])]) all(k, out); return out; };
        const el = all(root).find(n => n.nodeName === 'DIV' && n.attributes?.[n.attributes.indexOf('class') + 1]?.split(' ').includes('root'));
        return el?.attributes[el.attributes.indexOf('class') + 1].split(' ');
      } finally { c.close(); }
    },
    async worker(expression) {
      let t;
      for (let i = 0; i < 100 && !t; i++) { t = (await targets()).find(x => x.type === 'service_worker' && /sw\.js/.test(x.url)); if (!t) await sleep(100); }
      const c = await connect(t.webSocketDebuggerUrl);
      try { return await c.eval(expression); } finally { c.close(); }
    },
    async close() {
      if (proc.exitCode === null) {
        const gone = new Promise(r => proc.once('exit', r));
        proc.kill();
        await Promise.race([gone, sleep(5000)]);
        if (proc.exitCode === null) proc.kill('SIGKILL');
      }
    },
  };
  // The worker is listed before its code has run: ask until it has `chrome`.
  for (let i = 0; i < 50; i++) {
    try { await raw.worker(`chrome.storage.local.set(${JSON.stringify({ permMode, ...(confirmActions === null ? {} : { confirmActions }) })})`); break; } catch (e) { if (i === 49) throw e; await sleep(100); }
  }
  return raw;
}
