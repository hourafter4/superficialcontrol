// Headless screenshots for a UI review: the side panel's Agents view and settings, the welcome page, the hand-over card, the question where agents
// work and what shows while Chrome keeps the extension from websites, each in light and dark, in the user's own Chrome ("main") and in the agent browser ("agent").
//   node scripts/ui-shots.js <outdir>        writes <name>-<light|dark>.png
// Both browsers are headless Chromium on throwaway profiles under a temp SC_HOME: no window opens, and nothing of the user's is touched (not their
// Chrome, its profile or ~/.superficialcontrol). SC_OPEN is a stub that exits 0, in case anything tried to open a real browser. Run it with the node
// that bridge/host.sh already names: install.js rewrites that file with the node that runs this.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const outDir = process.argv[2] && path.resolve(process.argv[2]);
if (!outDir) { console.error('usage: node scripts/ui-shots.js <outdir>'); process.exit(2); }

// The throwaway home, set before anything reads it.
const SC_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-shots-'));
const OPEN_STUB = `${SC_HOME}/open-stub.sh`;
fs.writeFileSync(OPEN_STUB, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
process.env.SC_HOME = SC_HOME;
process.env.SC_OPEN = OPEN_STUB;
process.env.SC_APPS_DIR = `${SC_HOME}/Applications`;          // a Google Chrome there: a separate browser can run, so agents are asked where to work
fs.mkdirSync(`${SC_HOME}/Applications/Google Chrome.app`, { recursive: true });

// Last resort, for only what this run started: a browser still on one of its profiles is killed, then the throwaway home goes.
function cleanup() {
  let list = '';
  try { list = execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { /* no ps: nothing is known to run */ }
  for (const line of list.split('\n')) {
    const m = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (m && Number(m[1]) !== process.pid && m[2].includes(`--user-data-dir=${SC_HOME}/`)) try { process.kill(Number(m[1]), 'SIGKILL'); } catch { /* gone already */ }
  }
  try { fs.rmSync(SC_HOME, { recursive: true, force: true, maxRetries: 3 }); } catch { /* the OS clears its temp dir in the end */ }
}
process.on('exit', cleanup);
setTimeout(() => { console.error('ui-shots: still running after 5 minutes, stopping'); process.exit(1); }, 5 * 60_000).unref();

const { launch, EXT_ID } = await import('../test/launch.js');
const { serve } = await import('../test/server.js');
const { BrowserClient } = await import('../bridge/client.js');
const { HOME_DIR, RUN_DIR, parseSock } = await import('../bridge/paths.js');
if (HOME_DIR !== SC_HOME) throw new Error(`the bridge home is ${HOME_DIR}, not the throwaway ${SC_HOME}`);   // with the user's real home here, something could start their agent browser

const SCHEMES = ['light', 'dark'];
const PANEL = { width: 360, height: 720 };
const WELCOME = { width: 1280, height: 900 };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ps = (field, pid) => execFileSync('ps', ['-o', `${field}=`, '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

// Polls from this process (a tab in the background can get its timers throttled); gives back the first truthy answer.
async function within(ms, what, probe) {
  const t0 = Date.now();
  for (;;) {
    const v = await probe();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`${what}: not there after ${ms} ms`);
    await sleep(25);
  }
}

const written = [];
function save(name, scheme, png) {
  fs.writeFileSync(path.join(outDir, `${name}-${scheme}.png`), png);
  written.push({ name: `${name}-${scheme}.png`, w: png.readUInt32BE(16), h: png.readUInt32BE(20) });
  console.log(`  ${name}-${scheme}.png`);
}

// Light, then dark. `ready` says the page shows what the shot is named for. It is asked before and after the screenshot, and a shot taken while
// it did not hold is taken again.
async function shoot(page, name, { ready = async () => true, fullPage = false } = {}) {
  await page.bringToFront();
  for (const scheme of SCHEMES) {
    for (let attempt = 1; ; attempt++) {
      await page.emulateMedia({ colorScheme: scheme });
      await sleep(400);                                        // colour transitions (150 ms) and entrances (200 ms) are over
      const held = await ready();
      const png = await page.screenshot({ fullPage, animations: 'disabled' });
      if (held && await ready()) { save(name, scheme, png); break; }
      if (attempt === 3) throw new Error(`${name}-${scheme}: the page was not in its state when the shot was taken`);
    }
  }
}

// ---- what the extension's pages show
const bridgeText = p => p.locator('#bridgeText').innerText();
const connectShown = p => p.locator('#connect').isVisible();
// The Agents view's cards: their state ("working", "waiting", ...), name, and whether a tab's icon is still a spinner.
const cards = p => p.evaluate(() => [...document.querySelectorAll('.sess')].map(c => ({ state: c.classList[1], name: c.querySelector('.name').textContent, loading: !!c.querySelector('.spin') })));
// Does the welcome page show the intro of this role, with the bridge connected?
const welcomeIs = (p, role) => async () => {
  const [shown, hidden, status] = role === 'agent' ? ['#agentIntro', '#mainIntro', '#agentStatusText'] : ['#mainIntro', '#agentIntro', '#statusText'];
  return await p.locator(shown).isVisible() && !(await p.locator(hidden).isVisible()) && /^Connected\./.test(await p.locator(status).innerText());
};
// The hand-over card in a tab, as the extension's own script world sees it (the overlay is in a closed shadow root); null if the tab has none.
const askCard = (sw, page) => sw.evaluate(async url => {
  const [tab] = await chrome.tabs.query({ url: `${url}*` });
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => {
    for (const host of document.documentElement.children) {
      const ask = chrome.dom.openOrClosedShadowRoot(host)?.querySelector('.ask');
      if (ask) return { on: ask.classList.contains('on'), who: ask.querySelector('.who').textContent, why: ask.querySelector('.why').textContent };
    }
    return null;
  } });
  return result;
}, page.url().split('?')[0]).catch(() => null);

async function open(ctx, file, size) {
  const page = await ctx.newPage();
  await page.setViewportSize(size);
  await page.goto(`chrome-extension://${EXT_ID}/${file}`);
  return page;
}
const closeWelcome = async ctx => { for (const p of ctx.pages()) if (p.url().includes('/welcome.html')) await p.close(); };   // the install tab: the shots open their own
const hostUp = role => within(15000, `the ${role} host's socket`, () => fs.existsSync(RUN_DIR) && fs.readdirSync(RUN_DIR).some(f => parseSock(f)?.role === role));

// The bridge host the browser on `profile` started: a host whose parent is that very browser, found by its command line. Nothing else is ever killed.
function hostOf(profile) {
  for (const f of fs.readdirSync(RUN_DIR)) {
    const sock = parseSock(f);
    if (!sock) continue;
    try { if (ps('command', sock.pid).includes('bridge/host.js') && ps('command', ps('ppid', sock.pid)).includes(`--user-data-dir=${profile}`)) return sock.pid; } catch { /* a host that went while we looked */ }
  }
  throw new Error(`no bridge host of the browser on ${profile}`);
}

// The panel with its host gone. The worker reconnects 2 s after losing it, so each shot is taken as soon as the connect card shows (with the
// scheme set before, so nothing is mid-transition), and the reconnection is awaited before the next one.
async function shootDisconnected(panel, name, profile, lead) {
  await panel.bringToFront();
  for (const scheme of SCHEMES) {
    for (let attempt = 1; ; attempt++) {
      await panel.emulateMedia({ colorScheme: scheme });
      await sleep(400);
      process.kill(hostOf(profile));
      await within(3000, 'the connect card', () => connectShown(panel));
      await sleep(250);
      const png = await panel.screenshot({ animations: 'disabled' });
      const held = await connectShown(panel) && (await panel.locator('#connectLead').innerText()) === lead;
      await within(15000, 'the worker to reconnect', async () => !(await connectShown(panel)));
      if (held) { save(name, scheme, png); break; }
      if (attempt === 3) throw new Error(`${name}-${scheme}: the connect card was gone before the shot`);
    }
  }
}

// The panel's settings, open on "Where agents work".
async function shootSettings(panel, name) {
  await panel.click('#gear');
  await panel.locator('#where').waitFor({ state: 'visible' });
  await shoot(panel, name, { ready: () => panel.locator('#where').isEnabled() });
  await panel.keyboard.press('Escape');
}

// The question of the first call, in the window it opens. Its size is what a Mac leaves of the window: some 80 px go to its title and address bars.
async function shootQuestion(ctx, sw, base) {
  const client = new BrowserClient('Claude Code', undefined, { via: 'mcp', project: 'acme-store' });
  // (The size asked for: Playwright gives every window the size of its own viewport.)
  await sw.evaluate(() => { const create = chrome.windows.create; chrome.windows.create = function (o) { globalThis.__asked = o; return create.call(this, o); }; });
  try {
    const opened = ctx.waitForEvent('page', { predicate: p => p.url().includes('permission.html'), timeout: 10000 });
    const call = client.call('navigate', { url: `${base}/list.html` });
    const q = await opened;
    await q.locator('#main:not([hidden])').waitFor();
    const { width, height } = await sw.evaluate(() => globalThis.__asked);
    await q.setViewportSize({ width, height: height - 80 });
    await within(2000, 'the buttons to come on', () => q.locator('#main').isEnabled());
    await shoot(q, 'question', { ready: () => q.locator('#main').isVisible() });
    await q.click('#main').catch(e => { if (!/closed/i.test(e.message)) throw e; });       // (the window goes as the answer is heard)
    await call;
  } finally { client.close(); }
}

// Chrome keeps the extension from websites, as a new install may start: the question at an agent's first call, the panel's notice with that agent waiting, and the welcome page.
async function shootAccess(ctx, sw, base, panel) {
  const extensions = await ctx.newPage();
  await extensions.goto('chrome://extensions');
  const access = hostAccess => extensions.evaluate(([id, hostAccess]) => new Promise(r => chrome.developerPrivate.updateExtensionConfiguration({ extensionId: id, hostAccess }, () => r())), [EXT_ID, hostAccess]);
  await access('ON_CLICK');
  const client = new BrowserClient('Claude Code', undefined, { via: 'mcp', project: 'acme-store' });
  try {
    const opened = ctx.waitForEvent('page', { predicate: p => p.url().includes('permission.html'), timeout: 10000 });
    const call = client.call('navigate', { url: `${base}/list.html`, task: 'Compare lathe prices', model: 'claude-opus-5-5' });
    const q = await opened;
    await q.locator('#grant:not([hidden])').waitFor();
    const { width, height } = await sw.evaluate(() => globalThis.__asked);       // (noted by shootQuestion's spy)
    await q.setViewportSize({ width, height: height - 80 });
    await within(2000, 'the buttons to come on', () => q.locator('#grant').isEnabled());
    await shoot(q, 'question-access', { ready: () => q.locator('#grant').isVisible() });
    const waiting = async () => await panel.locator('#access').isVisible() && (await cards(panel)).some(c => c.state === 'waiting' && !c.loading);
    await within(5000, 'the notice and the waiting card', waiting);
    await shoot(panel, 'panel-access', { ready: waiting });
    const welcome = await open(ctx, 'welcome.html', WELCOME);
    const notice = async () => await welcome.locator('#access').isVisible() && await welcome.locator('#pin').isVisible() && await welcomeIs(welcome, 'main')();
    await within(10000, 'the welcome page to say what is missing', notice);
    await shoot(welcome, 'welcome-access', { ready: notice });
    await welcome.close();
    await access('ON_ALL_SITES');
    await call;
  } finally { client.close(); await extensions.close(); }
}

// The user's own Chrome: the panel empty and with agents (one of them moved), the welcome page, the hand-over card, the question, settings, what shows without site access, the panel without its host.
async function mainBrowser(base) {
  console.log('main browser');
  // Clients that name no browser, with "everyday Chrome" chosen for every agent: they talk to this browser's host, start nothing, are not asked, and have "Move to" on their cards.
  delete process.env.SC_BROWSER;
  fs.writeFileSync(`${SC_HOME}/browser`, 'main');
  const profile = `${SC_HOME}/main-browser`;
  const { ctx, sw } = await launch({ scHome: SC_HOME, profile });
  const A = new BrowserClient('Claude Code', undefined, { via: 'mcp', project: 'acme-store' });
  const B = new BrowserClient('Codex', undefined, { via: 'mcp', project: 'acme-store' });
  try {
    await hostUp('main');
    await closeWelcome(ctx);
    const panel = await open(ctx, 'sidepanel.html', PANEL);    // opened before any agent, so nothing mistakes it for theirs
    await within(10000, 'the panel to say the bridge is connected', async () => (await bridgeText(panel)) === 'Coding agents connected');

    const empty = async () => !(await cards(panel)).length && await panel.locator('#noSessions').isVisible();
    await shoot(panel, 'panel-empty', { ready: empty });

    const welcome = await open(ctx, 'welcome.html', WELCOME);
    const intro = welcomeIs(welcome, 'main');
    await within(10000, 'the welcome page to show the main intro, connected', intro);
    await shoot(welcome, 'welcome-main', { fullPage: true, ready: intro });
    await welcome.close();

    // One agent at work (a long wait, three in one batch so it never idles between them), one waiting for the user on the sign-in page.
    await A.call('navigate', { url: `${base}/list.html`, task: 'Compare lathe prices', model: 'claude-opus-5-5' });
    await B.call('navigate', { url: `${base}/login.html`, task: 'Check pull requests', model: 'gpt-5.5' });
    A.call('browser_batch', { actions: [1, 2, 3].map(() => ({ tool: 'wait', duration: 10 })) }).catch(() => {});      // fails when its connection closes below: expected
    const asking = B.call('request_user', { reason: 'Sign in to GitHub', kind: 'login', timeout_s: 50 }).catch(() => {});
    const both = async () => {
      const c = await cards(panel);
      return c.length === 2 && c.every(x => !x.loading) && c.some(x => x.name === 'Claude Code' && x.state === 'working') && c.some(x => x.name === 'Codex' && x.state === 'waiting');
    };
    await within(15000, 'a working and a waiting card', both);
    await shoot(panel, 'panel-agents', { ready: both });
    const move = panel.locator('.sess', { hasText: 'Claude Code' }).locator('button.move');
    await move.click();
    const moving = () => panel.locator('.sess .moving').isVisible();
    await within(5000, 'the card to say that it goes', moving);
    await shoot(panel, 'panel-moving', { ready: moving });
    await move.click();                                          // ... and it stays after all

    // The waiting agent's own tab, with the card it put up. The fixture is plain, so it is told to follow the colour scheme, like most pages today.
    const login = ctx.pages().find(p => p.url().startsWith(`${base}/login.html`));
    await login.setViewportSize({ width: 1280, height: 800 });
    await login.addStyleTag({ content: ':root { color-scheme: light dark; }' });
    const cardUp = async () => { const c = await askCard(sw, login); return !!c?.on && c.who === 'Codex needs you' && c.why === 'Sign in to GitHub'; };
    await within(10000, 'the hand-over card', cardUp);
    await shoot(login, 'handover', { ready: cardUp });

    // The agents are done: the user answers (in the agent's chat), and the panel is empty again for the disconnected shots.
    await B.call('request_user', { user_done: true });
    await asking;
    A.close(); B.close();                                      // the ends of their sessions
    await within(15000, 'the cards to go', async () => !(await cards(panel)).length);
    fs.rmSync(`${SC_HOME}/browser`);                             // nothing chosen: the next agent is asked
    await shootQuestion(ctx, sw, base);
    await shootSettings(panel, 'settings-main');
    fs.writeFileSync(`${SC_HOME}/browser`, 'main');              // (not asked where to work again)
    await shootAccess(ctx, sw, base, panel);
    await shootDisconnected(panel, 'panel-disconnected-main', profile, 'Connect your coding agents');
  } finally {
    A.close(); B.close();
    await ctx.close().catch(() => {});
  }
}

// The agent browser: the host of a profile named <SC_HOME>/agent-browser is an agent host, which is all it takes for the pages to speak of it.
async function agentBrowser() {
  console.log('agent browser');
  const profile = `${SC_HOME}/agent-browser`;
  const { ctx } = await launch({ scHome: SC_HOME, profile });
  try {
    await hostUp('agent');
    await closeWelcome(ctx);
    const panel = await open(ctx, 'sidepanel.html', PANEL);
    await within(10000, 'the panel to say the agent browser is connected', async () => (await bridgeText(panel)) === 'Agent browser · connected');

    const welcome = await open(ctx, 'welcome.html', WELCOME);
    const intro = welcomeIs(welcome, 'agent');
    await within(10000, 'the welcome page to show the agent intro, connected', intro);
    await shoot(welcome, 'welcome-agent', { fullPage: true, ready: intro });
    await welcome.close();

    await shootSettings(panel, 'settings-agent');
    await shootDisconnected(panel, 'panel-disconnected-agent', profile, 'Start the agent browser');
  } finally { await ctx.close().catch(() => {}); }
}

fs.mkdirSync(outDir, { recursive: true });
const { srv, base } = await serve();
try {
  await mainBrowser(base);
  await agentBrowser();
} finally { srv.close(); }

if (written.length !== 28) throw new Error(`expected 28 shots, wrote ${written.length}`);
console.log(`wrote ${written.length} PNGs to ${outDir}`);
for (const { name, w, h } of written) console.log(`  ${name}  ${w}x${h}`);
process.exit(0);
