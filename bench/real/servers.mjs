// Browser MCP servers other than Superficial Control's own, for the head-to-head in COMPARISON.md:
//   node bench/real/run.mjs --server playwright --label cmp-playwright --env-file <file with OPENCODE_API_KEY>
// run.mjs and agent.mjs are the same ones that measure Superficial Control (same loop, prompt, caps, tasks and checks); a
// server only replaces "launch Chromium with the extension + bridge/mcp.js". --server takes a preset id below, or a command
// line (split on spaces; {dir} = the attempt's own folder, {chromium} = the Chromium build every run uses, {node}, {root}).
// A preset says how to start one server for one attempt. Everything is headless and in a throwaway profile; a server that
// needs somebody else to start its browser gets the same Chromium, started here. Nothing touches the user's own Chrome,
// profiles, ~/.superficialcontrol or a running bridge.
//
// Tools are installed once, outside the repo (SCC_TOOLS, default /tmp/scc-tools):
//   npm i --prefix $SCC_TOOLS/pw @playwright/mcp@0.0.87
//   npm i --prefix $SCC_TOOLS/dt chrome-devtools-mcp@1.16.0
//   uv venv --python 3.12 $SCC_TOOLS/bu && uv pip install --python $SCC_TOOLS/bu/bin/python browser-use==1.0.12
//   npm i --prefix $SCC_TOOLS/bm @browsermcp/mcp@2.5.0     and its Chrome extension (Web Store id bjfgambnhccakkhmkepdoekmckoijdlc, 2.2.3) unpacked to $SCC_TOOLS/bm-ext/unpacked
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';

export const TOOLS = process.env.SCC_TOOLS || '/tmp/scc-tools';
const ROOT = path.resolve(import.meta.dirname, '../..');
export const VIEWPORT = { width: 1280, height: 800 };

export async function chromiumPath() {
  if (process.env.SCC_CHROMIUM) return process.env.SCC_CHROMIUM;
  const { chromium } = await import('playwright');            // the build test/launch.js uses: Chrome for Testing, full (not the headless shell)
  const p = chromium.executablePath();
  if (!fs.existsSync(p)) throw new Error(`no Chromium at ${p}; run: npx playwright install chromium`);
  return p;
}

const need = f => { if (!fs.existsSync(f)) throw new Error(`${f} is missing; see the install lines at the top of bench/real/servers.mjs`); return f; };
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); s.on('error', rej); });
const sleep = ms => new Promise(r => setTimeout(r, ms));

// A Chromium for a server that attaches to a browser instead of starting one: headless (new), throwaway profile, remote debugging on
// a free loopback port. It is a child of the attempt's process, so the attempt's process-group kill ends it.
async function startChromium(dir, extraArgs = []) {
  // (several attempts start at once, so a port picked a moment ago may have been taken since: pick another, up to three times)
  for (let attempt = 1; ; attempt++) {
    const port = await freePort();
    // new headless counts the window as browser + page: the extra 143 px give the page the same 1280x800 viewport the other servers set.
    const c = spawn(await chromiumPath(), ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(dir, 'p')}`, '--no-first-run', '--no-default-browser-check',
      `--window-size=${VIEWPORT.width},${VIEWPORT.height + 143}`, ...extraArgs, 'about:blank'], { stdio: 'ignore' });
    for (let i = 0; i < 150; i++) {
      try { if ((await fetch(`http://127.0.0.1:${port}/json/version`)).ok) return { port, kill: () => { try { c.kill('SIGKILL'); } catch {} } }; } catch {}
      await sleep(100);
    }
    c.kill('SIGKILL');
    if (attempt >= 3) throw new Error('the Chromium did not open its debugging port');
  }
}

// browser-use keeps a background daemon per BU_NAME that outlives the MCP server and leaves the process group; its pid file is in HOME.
export function sweep(dir) {
  const run = path.join(dir, 'h/.config/browser-harness/runtime');
  let n = 0;
  try {
    for (const f of fs.readdirSync(run).filter(f => f.endsWith('.pid'))) {
      try { process.kill(JSON.parse(fs.readFileSync(path.join(run, f), 'utf8')).pid, 'SIGKILL'); n++; } catch {}
    }
  } catch {}
  sweepDaemon(path.join(dir, 'bm'));
  return n;
}


// ---- Browser MCP: its extension has to be paired with the server, which a person does by clicking Allow in the popup ----
// A few calls to the browser this process started, over its own debugging port (Node's built-in WebSocket).
async function cdpConnect(port) {
  const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const ws = new WebSocket(webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('the Chromium debugging socket failed')); });
  let id = 0;
  const pending = new Map();
  ws.onmessage = ev => { const m = JSON.parse(ev.data); const p = pending.get(m.id); if (p) { pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); } };
  return { close: () => ws.close(), send: (method, params = {}, sessionId) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params, sessionId })); }) };
}
// An unpacked extension's id is derived from the real path of its folder (Chrome for Testing also carries component extensions of its own, so the id is not guessed from the list).
const idOfFolder = dir => [...crypto.createHash('sha256').update(fs.realpathSync(dir)).digest('hex').slice(0, 32)].map(ch => String.fromCharCode(97 + parseInt(ch, 16))).join('');
async function extensionId(port, dir) {
  const id = idOfFolder(dir);
  for (let i = 0; i < 150; i++) {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    if (list.some(t => t.type === 'service_worker' && t.url.startsWith(`chrome-extension://${id}/`))) return id;
    await sleep(100);
  }
  throw new Error('the extension did not start');
}
// The extension only takes these messages from its own popup page, so a tab is opened on popup.html and the messages are sent from there.
async function popupMessenger(port, id) {
  const cdp = await cdpConnect(port);
  const { targetId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${id}/popup.html` });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  for (let i = 0; i < 100; i++) {
    const r = await cdp.send('Runtime.evaluate', { expression: `typeof chrome !== 'undefined' && !!chrome.runtime && !!chrome.runtime.sendMessage && location.pathname === '/popup.html'`, returnByValue: true }, sessionId).catch(() => null);
    if (r?.result?.value) break;
    await sleep(100);
  }
  const send = async msg => (await cdp.send('Runtime.evaluate', { expression: `chrome.runtime.sendMessage(${JSON.stringify(msg)})`, awaitPromise: true, returnByValue: true }, sessionId)).result.value;
  return { send, close: async () => { await cdp.send('Target.closeTarget', { targetId }).catch(() => {}); cdp.close(); } };
}

const NOTELEMETRY = { CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS: '1', CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: '1' };
const viewport = `${VIEWPORT.width}x${VIEWPORT.height}`;

export const PRESETS = {
  // Microsoft's Playwright MCP, defaults (accessibility snapshots, 25 tools), headless, in-memory profile.
  playwright: {
    label: 'Playwright MCP 0.0.87', reads: ['browser_snapshot'],
    start: async ({ dir }) => ({ command: process.execPath, cwd: dir, env: { TMPDIR: dir },
      args: [need(`${TOOLS}/pw/node_modules/@playwright/mcp/cli.js`), '--headless', '--isolated', '--executable-path', await chromiumPath(), '--viewport-size', viewport] }),
  },
  // Google's Chrome DevTools MCP, default tool set (37 tools), headless, temporary profile.
  devtools: {
    label: 'Chrome DevTools MCP 1.16.0', reads: ['take_snapshot'],
    start: async ({ dir }) => ({ command: process.execPath, cwd: dir, env: { TMPDIR: dir, ...NOTELEMETRY },
      args: [need(`${TOOLS}/dt/node_modules/chrome-devtools-mcp/out/Default/gen/src/bin/chrome-devtools-mcp.js`), '--headless', '--isolated', '--executablePath', await chromiumPath(),
        '--viewport', viewport, '--no-usage-statistics', '--no-performance-crux'] }),
  },
  // The same server with its own "slim" switch: 3 tools (navigate, evaluate, screenshot).
  'devtools-slim': {
    label: 'Chrome DevTools MCP 1.16.0 --slim', reads: [],
    start: async ctx => { const s = await PRESETS.devtools.start(ctx); s.args.push('--slim'); return s; },
  },
  // browser-use 1.0.12: `browser-use --cli-mcp`, one browser_exec tool that runs Python (helpers over raw CDP). It would attach to the Chrome the user has
  // open; so it gets its own HOME (nothing to discover) and an explicit endpoint, the throwaway Chromium started here.
  'browser-use': {
    label: 'browser-use 1.0.12 (MCP server)', reads: [],
    start: async ({ dir }) => {
      const b = await startChromium(dir);
      const home = path.join(dir, 'h');
      fs.mkdirSync(home, { recursive: true });
      return { command: need(`${TOOLS}/bu/bin/browser-use`), args: ['--cli-mcp'], cwd: dir,
        env: { HOME: home, TMPDIR: dir, BU_CDP_URL: `http://127.0.0.1:${b.port}`, BU_NAME: 's' + path.basename(dir), BH_OWNER_PID: String(process.pid), BH_IDLE_TIMEOUT: '300',
          ANONYMIZED_TELEMETRY: 'false', BROWSER_USE_NO_UPDATE_CHECK: '1' },
        teardown: async () => { sweep(dir); b.kill(); } };
    },
  },
  // Browser MCP 2.5.0: one `browser` tool that takes a command line. It drives the browser through its Chrome extension, which is loaded into the throwaway Chromium
  // started here (its analytics hosts and browsermcp.io are blocked: the extension opens a welcome page there on install). The pairing a person does by clicking Allow in the popup (the same code shows on both sides) is done by script
  // through the extension's own message handler once the server is up (ready), on a relay port of the attempt's own.
  browsermcp: {
    label: 'Browser MCP 2.5.0 (extension 2.2.3)', reads: [],
    start: async ({ dir }) => {
      const ext = need(`${TOOLS}/bm-ext/unpacked`);
      const b = await startChromium(dir, [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--host-resolver-rules=MAP *.amplitude.com ~NOTFOUND, MAP *.posthog.com ~NOTFOUND, MAP *.browsermcp.io ~NOTFOUND']);
      const relay = await freePort(), home = path.join(dir, 'bm');
      const id = await extensionId(b.port, ext);
      const popup = await popupMessenger(b.port, id);
      const bm = `${TOOLS}/bm/node_modules/@browsermcp/mcp/dist/index.js`;
      return { command: process.execPath, args: [need(bm), '--port', String(relay)], cwd: dir,
        env: { TMPDIR: dir, BROWSER_MCP_HOME: home, BROWSER_MCP_EXTENSION_IDS: id },
        ready: async () => {
          await popup.send({ browserControl: 'setRelayPort', input: { port: relay } });
          let c;
          for (let i = 0; i < 150; i++) {
            c = (await popup.send({ browserControl: 'getBrowserControl' }))?.output?.connection;
            if (c?.state === 'connected' && c.pairing === 'pending' && c.publicKey) await popup.send({ browserControl: 'allowDaemon', input: { publicKey: c.publicKey } });
            if (c?.state === 'connected' && c.pairing === 'paired') { await popup.close(); return; }
            await sleep(200);
          }
          throw new Error(`the Browser MCP extension did not pair with the server: ${JSON.stringify(c)}`);
        },
        teardown: async () => { sweepDaemon(home); b.kill(); } };
    },
  },
};

// Browser MCP's daemon is started by the MCP process and outlives it, in a group of its own; its pid is in <home>/daemon*.json.
function sweepDaemon(home) {
  try {
    for (const f of fs.readdirSync(home).filter(f => /^daemon.*\.json$/.test(f))) {
      try { process.kill(JSON.parse(fs.readFileSync(path.join(home, f), 'utf8')).pid, 'SIGKILL'); } catch {}
    }
  } catch {}
}

export async function resolveServer(spec, ctx) {
  const preset = PRESETS[spec];
  if (preset) return { id: spec, label: preset.label, reads: new Set(preset.reads), ...(await preset.start(ctx)) };
  const sub = { '{dir}': ctx.dir, '{chromium}': await chromiumPath(), '{node}': process.execPath, '{root}': ROOT };
  const [command, ...args] = spec.trim().split(/\s+/).map(t => Object.entries(sub).reduce((s, [k, v]) => s.split(k).join(v), t));
  return { id: 'custom', label: spec, reads: new Set(), command, args, cwd: ctx.dir, env: { TMPDIR: ctx.dir } };
}

export const serverLabel = spec => PRESETS[spec]?.label ?? spec;
