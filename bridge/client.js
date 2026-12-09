// Connects a harness shim to the running native host (one per browser that has the extension).
import net from 'node:net';
import fs from 'node:fs';
import { RUN_DIR } from './paths.js';

export class BrowserClient {
  constructor(name, session) { this.name = name; this.session = session; this.sock = null; this.next = 0; this.waiting = new Map(); }

  async connect() {
    if (this.sock) return;
    const socks = fs.existsSync(RUN_DIR)
      ? fs.readdirSync(RUN_DIR).filter(f => f.endsWith('.sock'))
        .map(f => `${RUN_DIR}/${f}`).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)
      : [];
    const want = process.env.SC_BROWSER;   // optional: pin to a host pid
    for (const path of want ? socks.filter(p => p.includes(`/${want}.sock`)) : socks) {
      try { this.sock = await open(path); break; } catch { /* stale socket, try the next */ }
    }
    if (!this.sock) throw new Error('No browser connected. Open Chrome with the Superficial Control extension (and run `npm run install-host` once).');
    let buf = '';
    this.sock.on('data', d => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
        const w = this.waiting.get(m.id);
        if (w) { this.waiting.delete(m.id); m.error ? w.reject(new Error(m.error)) : w.resolve(m.content); }
      }
    });
    this.sock.on('close', () => {
      for (const w of this.waiting.values()) w.reject(new Error('browser disconnected'));
      this.waiting.clear();
      this.sock = null;
    });
    this.sock.write(JSON.stringify({ hello: { name: this.name, session: this.session } }) + '\n');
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
