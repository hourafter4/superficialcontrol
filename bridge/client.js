// Connects a harness shim to the running native host (one per browser that has the extension).
// Which browser: SC_BROWSER if set ("agent" is the agent browser, started if it is not up; "main" the user's own; a number that host's
// pid), else the one the user chose for every agent (paths.js), else the user's own. A browser answers `moved` to a call whose session the
// user has in the other one: the client goes there and stays, until it is moved back, and sends the call again, unless the answer has
// something to tell the agent instead.
import net from 'node:net';
import fs from 'node:fs';
import { RUN_DIR, browserWanted, parseSock } from './paths.js';
import { ensureAgentBrowser } from './agent-browser.js';

// The sockets the wanted browser allows, newest first, as full paths. `entries` is what RUN_DIR holds, each with its age.
export function chooseSockets(entries, want = browserWanted()) {
  const pid = /^\d+$/.test(want || '') ? Number(want) : null;
  if (want && want !== 'agent' && want !== 'main' && pid === null) throw new Error('SC_BROWSER must be "agent", "main" or a host pid');
  const role = want === 'agent' ? 'agent' : 'main';
  return entries
    .filter(e => { const s = parseSock(e.name); return s && (pid === null ? s.role === role : s.pid === pid); })
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .map(e => `${RUN_DIR}/${e.name}`);
}

// What RUN_DIR holds now (a file that goes while we look, as a host's socket does, is left out).
const listRun = () => (fs.existsSync(RUN_DIR) ? fs.readdirSync(RUN_DIR) : []).flatMap(name => {
  try { return [{ name, mtimeMs: fs.statSync(`${RUN_DIR}/${name}`).mtimeMs }]; } catch { return []; }
});

// The first socket of the wanted browser that answers; null if none does.
async function openFirst(want) {
  for (const path of chooseSockets(listRun(), want)) {
    try { return await open(path); } catch { /* stale socket, try the next */ }
  }
  return null;
}

export class BrowserClient {
  constructor(name, session, who) { this.name = name; this.session = session; this.who = who; this.sock = null; this.moved = null; this.asked = false; this.next = 0; this.waiting = new Map(); }

  // Calls made in parallel must share one connection: each connection is its own session.
  connect() {
    if (this.sock) return;
    return this.connecting ??= this.openSocket().finally(() => { this.connecting = null; });
  }

  async openSocket() {
    // Where a `moved` sent this client, else read per connection, not when this file loads: tests and scripts set SC_BROWSER after importing it.
    const want = this.moved ?? browserWanted();
    let sock = await openFirst(want);
    // Nothing to talk to. Starting the agent browser is ours to do (once, under a lock); the user's own Chrome we leave alone. One the user
    // chose just now (a `moved`) is also opened for them to add the extension to, if it has none yet.
    const asked = this.asked;
    this.asked = false;                                  // (once for a move: the user may quit that browser instead)
    if (!sock && want === 'agent') await ensureAgentBrowser({ asked, ready: async () => !!(sock = await openFirst(want)) });
    if (!sock) throw new Error(`${want === 'main' ? 'No main Chrome connected.' : `No browser with host pid ${want}.`} Open Chrome with the Superficial extension installed. If you have not run the setup yet, run \`npx superficial-control setup\` once (in a clone: \`npm run setup\`) and restart Chrome.`);
    let buf = '';
    sock.setEncoding('utf8');                             // a character split over two chunks is put together, not decoded in halves
    sock.on('data', d => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
        const w = this.waiting.get(m.id);
        if (w) { this.waiting.delete(m.id); w.resolve(m); }
      }
      this.endIfLeft(sock);
    });
    sock.on('close', () => {
      for (const [id, w] of this.waiting) if (w.sock === sock) { this.waiting.delete(id); w.reject(new Error('browser disconnected')); }
      if (this.sock === sock) this.sock = null;
    });
    // pinned: SC_BROWSER says where this client goes, so it is never asked about or moved (false is said too: a host
    // takes a client that says nothing for one from before `moved`, which cannot follow it). moved: a `moved` sent it here, so the user's
    // decision comes with it.
    sock.write(JSON.stringify({ hello: { name: this.name, session: this.session, who: this.who, pinned: !!process.env.SC_BROWSER, moved: this.moved ? true : undefined } }) + '\n');
    this.sock = sock;
  }

  // The user has this session in the other browser: calls go there from now on. Calls answered `moved` together share the one move.
  move(to) {
    if (to === this.moved) return;
    const left = this.sock;
    this.moved = to;
    this.asked = to === 'agent';
    this.sock = null;
    this.caps = undefined;                              // (compat.js) the extension there may be another version
    if (left) this.endIfLeft(left);
  }

  // A connection that a move left behind is ended once no call waits on it: ended sooner, the answers on their way would be lost.
  endIfLeft(sock) { if (sock !== this.sock && ![...this.waiting.values()].some(w => w.sock === sock)) sock.end(); }

  // One call over the connection: resolves with the answer as it came.
  async send(tool, args) {
    while (!this.sock) await this.connect();             // (again if another call moved the client while this one waited)
    const id = ++this.next, sock = this.sock;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject, sock });
      sock.write(JSON.stringify({ id, tool, args }) + '\n');
    });
  }

  async call(tool, args = {}) {
    let m = await this.send(tool, args);
    // `moved`: not run, the session is for the other browser. The call is sent again there, unless there is something to tell the agent (the
    // user moved a session that was at work: what it was about to do was meant for this browser's page). Twice at most: a call of the CLI starts
    // at the default browser each time, which sends it to where the session was, and that one sends it back if the user has just moved it back.
    // A third `moved` is the error that it carries.
    for (let i = 0; i < 2 && m.moved && !m.told; i++) {
      this.move(m.moved);
      m = await this.send(tool, args);
    }
    if (m.told) this.move(m.moved);
    const error = m.told ?? m.error;
    if (error) throw new Error(error);
    return m.content;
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
