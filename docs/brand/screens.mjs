// Brand QA screenshots of the test browser only (Playwright page screenshots, never the real screen).
//   node docs/brand/screens.mjs [--contrast=<file.json>]
// Every surface, light and dark, in docs/brand/screens/:
//   panel-first-run, panel-agents-empty, panel-agents, panel-ask-empty, panel-settings, panel-settings-error, panel-run, panel-run-details
//   permission, welcome
//   overlay-mid-action (light page), overlay-handoff (the ask card, with the page ring in its waiting state), overlay-colours (cursor and name pill of each agent colour)
// --contrast also audits the contrast of every piece of text in every shot (and of the name pill on each agent colour) and writes the rows
// to the file (a summary is printed). Needs 4.5:1, or 3:1 for text of 18 px and up.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditTree, summarize } from './contrast.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, 'screens');
fs.mkdirSync(out, { recursive: true });
const contrastOut = process.argv.find(a => a.startsWith('--contrast='))?.slice(11);
const SC_HOME = `${os.tmpdir()}/sc-brand-screens`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch, EXT_ID } = await import('../../test/launch.js');
const { serve } = await import('../../test/server.js');
const { mockLLM } = await import('../../test/mockllm.js');
const { BrowserClient } = await import('../../bridge/client.js');
const { chromium } = await import('playwright');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const SCHEMES = ['light', 'dark'];
const audits = [];
const file = (name, scheme) => path.join(out, scheme ? `${name}-${scheme}.png` : `${name}.png`);
const hostReady = async () => { for (let i = 0; i < 80 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100); };

// A page's text, measured: auditTree runs in the page.
const auditPage = page => page.evaluate(`(${auditTree.toString()})(document.body)`);

// A session's colour as the overlay was given it.
async function tabColor(sw, page) {
  const id = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, page.url());
  const [{ result }] = await sw.evaluate(tabId => chrome.scripting.executeScript({ target: { tabId }, func: () => {
    for (const host of document.documentElement.children) if (chrome.dom.openOrClosedShadowRoot(host)?.querySelector('.root')) return host.style.getPropertyValue('--c');
  } }), id);
  return result;
}

const { srv, base } = await serve();
const llm = await mockLLM();
const failing = await mockLLM({ script: m => m.length < 3 ? 'C ref_999\n<<END>>' : 'A Could not find that button, so I stopped\n<<END>>' });

// ---------------------------------------------------------------- 1. the main browser: panel, overlay, every agent colour
{
  const { ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/brand' });
  await hostReady();
  const tabIdOf = async page => sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, page.url().split('#')[0]);
  const shot = async (page, name, opts) => {                           // overridden below to audit pages
    for (const scheme of SCHEMES) {
      await page.emulateMedia({ colorScheme: scheme });
      await sleep(350);
      await page.screenshot({ path: file(name, scheme), ...(opts?.clip ? { clip: opts.clip } : {}) });
      if (contrastOut && opts?.audit !== false) audits.push({ surface: name, scheme, rows: await auditPage(page).catch(() => []) });
    }
    await page.emulateMedia({ colorScheme: 'light' });
  };
  // The overlay lives in a closed shadow root: the extension's own script world can read it. (The audit is inlined as source:
  // an extension's service worker may not eval.)
  const overlayRows = async page => {
    const id = await tabIdOf(page);
    const [{ result }] = await sw.evaluate(`chrome.scripting.executeScript({ target: { tabId: ${id} }, func: () => {
      const audit = ${auditTree.toString()};
      for (const host of document.documentElement.children) { const sh = chrome.dom.openOrClosedShadowRoot(host); if (sh?.querySelector('.root')) return audit(sh); }
    } })`);
    return result || [];
  };

  const opener = await ctx.newPage();                                    // the tab the panel acts on
  await opener.goto(`${base}/form.html`);
  const openerId = await tabIdOf(opener);
  const panel = await ctx.newPage();
  await panel.setViewportSize({ width: 380, height: 640 });
  await panel.goto(`chrome-extension://${EXT_ID}/sidepanel.html?tab=${openerId}`);
  await panel.evaluate(() => document.fonts.ready);
  await panel.locator('#bridgeText', { hasText: 'connected' }).waitFor({ timeout: 10000 });

  // First run on the Agents view. The harness is connected, so the not-connected card is shown by editing the real elements.
  await shot(panel, 'panel-agents-empty');
  await panel.evaluate(() => {
    document.getElementById('bridge').classList.remove('on');
    document.getElementById('bridgeText').textContent = 'Coding agents: not connected';
    document.getElementById('connect').hidden = false;
    document.getElementById('noSessions').hidden = true;
  });
  await shot(panel, 'panel-first-run');
  await panel.reload();

  // The built-in agent, first run: no model yet, so Settings are open on the Ask view, over its empty state.
  await panel.click('#viewAsk');
  await panel.click('#addModel');
  await shot(panel, 'panel-settings');                                   // the providers
  await panel.click('#picks [data-provider=other]');
  await panel.fill('#baseUrl', 'localhost:11434');
  await panel.click('#connectModel');
  await shot(panel, 'panel-settings-error');                             // an address that is not http(s) is refused under its field
  await panel.fill('#baseUrl', llm.base);
  await panel.fill('#model', 'mock-agent');
  await panel.click('#connectModel');
  await panel.locator('#current').waitFor();                             // the model answered the check: the section is a row
  await panel.keyboard.press('Escape');
  await panel.locator('#settings').waitFor({ state: 'hidden' });
  await shot(panel, 'panel-ask-empty');

  // ---- every agent colour: the first five sessions get the five colours in order. Each clicks the Name field on its own tab.
  const AGENTS = [
    ['Claude Code', { via: 'mcp', project: 'history-site', task: 'Research early computers', model: 'claude-opus-5-5' }],
    ['Codex', { via: 'cli', project: 'wiki-edits', task: 'Fix article links', model: 'gpt-6-luna' }],
    ['Gemini CLI', { via: 'mcp', project: 'docs', task: 'Summarise the changelog', model: 'gemini-3.6-flash' }],
    ['OpenCode', { via: 'cli', project: 'shop', task: 'Compare two desks' }],
    ['Cursor', { via: 'mcp', project: 'site', task: 'Check the signup form', model: 'composer-2' }],
  ];
  const clients = [], tiles = [], pages = [];
  for (const [i, [name, who]] of AGENTS.entries()) {
    const C = new BrowserClient(name, undefined, who);
    clients.push(C);
    await C.call('navigate', { url: `${base}/form.html?agent=${i + 1}` });
    const page = ctx.pages().find(p => p.url().includes(`agent=${i + 1}`));
    pages.push(page);
    await page.setViewportSize({ width: 760, height: 480 });
    const ref = text(await C.call('read_page', {})).match(/textbox "Name" \[(ref_\d+)\]/)[1];
    const target = await page.evaluate(() => { const r = document.querySelector('input[name=name]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    const pending = C.call('computer', { action: 'left_click', ref });
    if (i === 0) { await sleep(150); await page.screenshot({ path: file('overlay-mid-action') }); }
    await pending;
    await sleep(150);                                                    // the cursor has landed; the overlay stays up for a few seconds
    const color = await tabColor(sw, page);
    tiles.push({ name, color, clip: await page.screenshot({ clip: { x: Math.max(0, target.x - 24), y: Math.max(0, target.y - 20), width: 170, height: 80 } }), full: await page.screenshot() });
    if (contrastOut) audits.push({ surface: `overlay ${name} (${color})`, scheme: 'light', rows: await overlayRows(page) });
  }

  // ---- the ask card (agent 2, blue): the page ring is 3 px and has its soft inner edge while the agent waits
  await clients[1].call('navigate', { url: `${base}/login.html?agent=2` });
  const loginPage = ctx.pages().find(p => p.url().includes('login.html?agent=2'));
  await loginPage.setViewportSize({ width: 760, height: 480 });
  const ask = clients[1].call('request_user', { reason: 'Sign in to the test site, then press Done.', kind: 'login', timeout_s: 60 });
  await sleep(900);
  for (const scheme of SCHEMES) {
    await loginPage.emulateMedia({ colorScheme: scheme });
    await sleep(350);
    await loginPage.screenshot({ path: file('overlay-handoff', scheme) });
    if (contrastOut) audits.push({ surface: 'overlay ask card (blue)', scheme, rows: await overlayRows(loginPage) });
  }
  await loginPage.emulateMedia({ colorScheme: 'light' });

  // ---- the Agents view with five agents in different states: working, waiting, paused, failed, idle
  const working = clients[0].call('computer', { action: 'wait', duration: 12 }).catch(() => {});
  const bad = clients[3].call('computer', { action: 'left_click', ref: 'ref_999' }).catch(() => {});
  await panel.setViewportSize({ width: 380, height: 1240 });
  await panel.click('#viewAgents');
  await panel.locator('.sess').nth(4).waitFor({ timeout: 10000 });
  await panel.locator('.sess', { hasText: 'Gemini CLI' }).locator('button.pause').click();
  await panel.locator('.sess', { hasText: 'Gemini CLI' }).locator('.badge', { hasText: 'Paused' }).waitFor({ timeout: 5000 });
  await panel.locator('.sess.working').first().waitFor({ timeout: 5000 });
  await panel.locator('.ico.spin').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
  await sleep(400);
  await shot(panel, 'panel-agents');
  await panel.setViewportSize({ width: 380, height: 640 });
  await clients[1].call('request_user', { user_done: true }).catch(() => {});
  await ask.catch(() => {});
  await Promise.all([working, bad]);

  // ---- the agent colours sheet: cursor and name pill of each colour at 2x, and the whole viewport with its ring
  const sheet = await ctx.newPage();
  await sheet.setViewportSize({ width: 1780, height: 470 });
  const png = b => `data:image/png;base64,${b.toString('base64')}`;
  await sheet.setContent(`<style>
    body{margin:0;background:#fafafa;font:12px/1.4 system-ui,sans-serif;color:#52525b;padding:20px;display:grid;grid-template-columns:repeat(5,340px);gap:12px 20px;align-content:start}
    img{display:block;border:1px solid #e4e4e7;border-radius:12px}
    .zoom{width:340px;height:160px;image-rendering:pixelated}
    .full{width:300px;height:auto}
  </style>${tiles.map(t => `<img class="zoom" src="${png(t.clip)}">`).join('')}${tiles.map(t => `<img class="full" src="${png(t.full)}">`).join('')}${tiles.map(t => `<div>${t.name} · ${t.color}</div>`).join('')}`);
  await sheet.screenshot({ path: file('overlay-colours') });
  await sheet.close();

  // ---- the built-in agent: a run with one failed command, then the answer
  await sw.evaluate(u => chrome.storage.local.set({ baseUrl: u }), failing.base);
  await panel.reload();
  await panel.click('#viewAsk');
  await opener.goto(`${base}/form.html`);
  await panel.fill('#task', 'Sign up as Ada on the Team plan with news');
  await panel.click('#go');
  await panel.locator('.answer').waitFor({ timeout: 30000 });
  await sleep(300);
  await shot(panel, 'panel-run-failed');
  await sw.evaluate(u => chrome.storage.local.set({ baseUrl: u }), llm.base);
  await panel.reload();
  await panel.click('#viewAsk');
  await opener.goto(`${base}/form.html`);
  await panel.fill('#task', 'Sign up as Ada on the Team plan with news');
  await panel.click('#go');
  await panel.locator('.answer').waitFor({ timeout: 30000 });
  await sleep(300);
  await shot(panel, 'panel-run');
  await panel.locator('.step summary').first().click();
  await shot(panel, 'panel-run-details');
  await ctx.close();
}

// ---------------------------------------------------------------- 2. a browser that asks before a site: the permission window; and the welcome page
{
  const { ctx } = await launch({ scHome: SC_HOME, profile: '.profiles/brand-perm', permMode: 'ask' });
  await hostReady();
  const C = new BrowserClient('Claude Code');
  const prompt = ctx.waitForEvent('page', { predicate: p => p.url().includes('permission.html'), timeout: 15000 });
  const nav = C.call('navigate', { url: `${base}/form.html` }).catch(() => {});
  const win = await prompt;
  await win.waitForSelector('#host:not(:empty)');
  await win.setViewportSize({ width: 440, height: 270 });                // the popup's inner size: 440 x 340 outside, less its frame
  for (const scheme of SCHEMES) {
    await win.emulateMedia({ colorScheme: scheme });
    await sleep(300);
    await win.screenshot({ path: file('permission', scheme) });
    if (contrastOut) audits.push({ surface: 'permission window', scheme, rows: await auditPage(win) });
  }
  await win.click('#deny');
  await nav;
  C.close();

  const welcome = await ctx.newPage();
  await welcome.setViewportSize({ width: 1000, height: 900 });
  await welcome.goto(`chrome-extension://${EXT_ID}/welcome.html`);
  await welcome.locator('#statusText', { hasText: 'Connected' }).waitFor({ timeout: 10000 });
  for (const scheme of SCHEMES) {
    await welcome.emulateMedia({ colorScheme: scheme });
    await sleep(300);
    await welcome.screenshot({ path: file('welcome', scheme), fullPage: true });
    if (contrastOut) audits.push({ surface: 'welcome page', scheme, rows: await auditPage(welcome) });
  }
  await ctx.close();
}
srv.close(); llm.srv.close(); failing.srv.close();

if (contrastOut) {
  fs.writeFileSync(contrastOut, JSON.stringify(audits, null, 1));
  const pairs = summarize(audits);
  const fails = pairs.filter(p => p.ratio < p.need);
  console.log(`${pairs.length} colour pairs in ${audits.length} shots; lowest ${pairs[0].ratio.toFixed(2)}:1; ${fails.length} below their minimum`);
  for (const p of fails) console.log(`  FAIL ${p.ratio.toFixed(2)}:1 (needs ${p.need}) ${p.scheme} ${p.fg} on ${p.bg}  ${p.seen.join(' | ')}`);
}
console.log('screens written to', out);
