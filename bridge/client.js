// Connects a harness shim to the running native host (one per browser that has the extension).
// SC_BROWSER says which browser: "agent" (the default on a Mac with Google Chrome) is the agent browser, started if it is not up, "main"
// (the default elsewhere) the user's own browser, a number that host's pid.
import net from 'node:net';
import fs from 'node:fs';
import { RUN_DIR, browserWanted, parseSock } from './paths.js';
import { ensureAgentBrowser } from './agent-browser.js';

// The sockets SC_BROWSER allows, newest first, as full paths. `entries` is what RUN_DIR holds, each with its age.
export function chooseSockets(entries, want = browserWanted()) {
  const pid = /^\d+$/.test(want || '') ? Number(want) : null;
  if (want && want !== 'agent' && want !== 'main' && pid === null) throw new Error('SC_BROWSER must be "agent", "main" or a host pid');
  const role = want === 'main' ? 'main' : 'agent';
  return entries
    .filter(e => { const s = parseSock(e.name); return s && (pid === null ? s.role === role : s.pid === pid); })
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .map(e => `${RUN_DIR}/${e.name}`);
}

// What RUN_DIR holds now (a file that goes while we look, as a host's socket does, is left out).
const listRun = () => (fs.existsSync(RUN_DIR) ? fs.readdirSync(RUN_DIR) : []).flatMap(name => {
  try { return [{ name, mtimeMs: fs.statSync(`${RUN_DIR}/${name}`).mtimeMs }]; } catch { return []; }
});

// The first socket SC_BROWSER allows that answers; null if none does.
async function openFirst(want) {
  for (const path of chooseSockets(listRun(), want)) {
    try { return await open(path); } catch { /* stale socket, try the next */ }
  }
  return null;
}

export class BrowserClient {
  constructor(name, session, who) { this.name = name; this.session = session; this.who = who; this.sock = null; this.next = 0; this.waiting = new Map(); }

  // Calls made in parallel must share one connection: each connection is its own session.
  connect() {
    if (this.sock) return;
    return this.connecting ??= this.openSocket().finally(() => { this.connecting = null; });
  }

  async openSocket() {
    const want = browserWanted();          // read per call, not when this file loads: tests and scripts set it after importing it
    let sock = await openFirst(want);
    // Nothing to talk to. Starting the agent browser is ours to do (once, under a lock); the user's own Chrome we leave alone.
    if (!sock && want === 'agent') await ensureAgentBrowser({ ready: async () => !!(sock = await openFirst(want)) });
    if (!sock) throw new Error(`${want === 'main' ? 'No main Chrome connected.' : `No browser with host pid ${want}.`} Open Chrome with the Superficial extension installed. If you have not run the setup yet, run \`npx superficial-control setup\` once (in a clone: \`npm run setup\`) and restart Chrome.`);
    let buf = '';
    sock.setEncoding('utf8');                             // a character split over two chunks is put together, not decoded in halves
    sock.on('data', d => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
        const w = this.waiting.get(m.id);
        if (w) { this.waiting.delete(m.id); m.error ? w.reject(new Error(m.error)) : w.resolve(m.content); }
      }
    });
    sock.on('close', () => {
      for (const w of this.waiting.values()) w.reject(new Error('browser disconnected'));
      this.waiting.clear();
      this.sock = null;
    });
    sock.write(JSON.stringify({ hello: { name: this.name, session: this.session, who: this.who } }) + '\n');
    this.sock = sock;
  }

  async call(tool, args = {}) {
    await this.connect();
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.sock.write(JSON.stringify({ id, tool, args }) + '\n');
    });
  }

  close() { this.sock?.end(); }
}

function open(path) {
  return new Promise((resolve, reject) => {
    const s = net.createConnection(path);
    s.once('connect', () => resolve(s));
    s.once('error', reject);
  });
}
