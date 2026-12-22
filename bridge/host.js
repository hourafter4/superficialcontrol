#!/usr/bin/env node
// Native messaging host. Chrome launches this when the extension calls connectNative().
// stdout is reserved for length-prefixed frames to Chrome: never console.log here.
// Harness shims (mcp.js, cli.js) reach us over a unix socket in a 0700 directory; no TCP port is opened.
import net from 'node:net';
import fs from 'node:fs';
import { RUN_DIR, log, sockPath, parseSock, defaultBrowser } from './paths.js';
import { roleOf, parentCommand, browserCommand } from './agent-browser.js';

fs.mkdirSync(RUN_DIR, { recursive: true, mode: 0o700 });
fs.chmodSync(RUN_DIR, 0o700);
for (const f of fs.readdirSync(RUN_DIR)) {             // clear sockets left by dead hosts, of either role
  const p = parseSock(f);
  if (p && !alive(p.pid)) fs.rmSync(`${RUN_DIR}/${f}`, { force: true });
}
// Our parent is Chrome: its --user-data-dir says which browser we serve (a ps that fails means main).
const ROLE = roleOf(parentCommand());
const SOCK = sockPath(ROLE);

function alive(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }

// ---- Chrome side: 4-byte little-endian length + JSON ----
// Chrome disconnects a host that sends it more than 1 MB, which drops every agent and closes their tabs: false, and nothing sent.
function toChrome(msg) {
  const body = Buffer.from(JSON.stringify(msg));
  if (body.length > 1024 * 1024) return false;
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length);
  process.stdout.write(Buffer.concat([head, body]));
  return true;
}

let inBuf = Buffer.alloc(0);
process.stdin.on('data', chunk => {
  inBuf = Buffer.concat([inBuf, chunk]);
  while (inBuf.length >= 4) {
    const len = inBuf.readUInt32LE(0);
    if (inBuf.length < 4 + len) break;
    const msg = JSON.parse(inBuf.subarray(4, 4 + len).toString());
    inBuf = inBuf.subarray(4 + len);
    fromChrome(msg);
  }
});
process.stdin.on('end', shutdown);

const pending = new Map();   // global id -> { sock, id }
let gid = 0, cid = 0;

function fromChrome(msg) {
  const p = pending.get(msg.id);
  if (!p) return;
  pending.delete(msg.id);
  p.sock.write(JSON.stringify({ id: p.id, content: msg.content, error: msg.error }) + '\n');
}

// ---- harness side: newline-delimited JSON ----
const server = net.createServer(sock => {
  // A connection is its own session unless the client names one (the CLI does, so one-shot calls share tabs).
  let session = `c${++cid}`, named = false;
  let name = session, who, buf = '';
  sock.setEncoding('utf8');                             // a character split over two chunks is put together, not decoded in halves
  sock.on('data', d => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      const m = JSON.parse(line);
      if (m.hello) {
        name = m.hello.name || name;
        who = m.hello.who;                              // absent from older clients
        if (m.hello.session) { session = `n:${m.hello.session}`; named = true; }
        continue;
      }
      const id = ++gid;
      if (toChrome({ id, session, name, who, tool: m.tool, args: m.args || {} })) pending.set(id, { sock, id: m.id });
      else sock.write(JSON.stringify({ id: m.id, error: 'This call is too big for the browser (over 1 MB): send shorter text, or do it in smaller pieces.' }) + '\n');
    }
  });
  sock.on('close', () => {
    for (const [k, p] of pending) if (p.sock === sock) pending.delete(k);
    if (!named) toChrome({ type: 'session_end', session });
  });
  sock.on('error', () => {});
});
server.listen(SOCK, () => {
  log(`host ${process.pid} (${ROLE}) listening on ${SOCK}`);
  // "bridge connected", plus which browser this is. `cmd`, which starts the agent browser, in that browser itself, and where agents use
  // it by default: the welcome page goes by it.
  toChrome({ type: 'hello', role: ROLE, ...((ROLE === 'agent' || defaultBrowser() === 'agent') && { cmd: browserCommand() }) });
});

function shutdown() {
  fs.rmSync(SOCK, { force: true });
  process.exit(0);
}
process.on('uncaughtException', e => { log(`host ${process.pid} crashed: ${e.stack}`); shutdown(); });
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
