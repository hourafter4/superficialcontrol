// Connects a harness shim to the running native host (one per browser that has the extension).
import net from 'node:net';
import fs from 'node:fs';
import { RUN_DIR } from './paths.js';

export class BrowserClient {
  constructor(name, session, who) { this.name = name; this.session = session; this.who = who; this.sock = null; this.next = 0; this.waiting = new Map(); }

  // Calls made in parallel must share one connection: each connection is its own session.
  connect() {
    if (this.sock) return;
    return this.connecting ??= this.openSocket().finally(() => { this.connecting = null; });
  }

  async openSocket() {
    const socks = fs.existsSync(RUN_DIR)
      ? fs.readdirSync(RUN_DIR).filter(f => f.endsWith('.sock'))
        .map(f => `${RUN_DIR}/${f}`).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)
      : [];
    let sock;
    const want = process.env.SC_BROWSER;   // optional: pin to a host pid
    for (const path of want ? socks.filter(p => p.includes(`/${want}.sock`)) : socks) {
      try { sock = await open(path); break; } catch { /* stale socket, try the next */ }
    }
    if (!sock) throw new Error('No browser connected. Open Chrome with the Superficial extension installed. If you have not run the setup yet, run `npx superficial-control setup` once (in a clone: `npm run setup`) and restart Chrome.');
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
