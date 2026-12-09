// Brand QA screenshots of the test browser only (Playwright page screenshots, never the real screen).
//   node docs/brand/screens.mjs
// Writes docs/brand/screens/{panel-settings,panel-run}-{dark,light}.png, overlay-mid-action.png, overlay-handoff.png.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, 'screens');
fs.mkdirSync(out, { recursive: true });
const SC_HOME = `${os.tmpdir()}/sc-brand-screens`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch, EXT_ID } = await import('../../test/launch.js');
const { serve } = await import('../../test/server.js');
const { mockLLM } = await import('../../test/mockllm.js');
const { BrowserClient } = await import('../../bridge/client.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const { srv, base } = await serve();
const llm = await mockLLM();
const { ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/brand' });
for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);

try {
  // On-page overlay first, so it shows the default (first) session colour. Driven through the bridge like test/overlay.test.js.
  const C = new BrowserClient('Claude Code');
  await C.call('navigate', { url: `${base}/form.html` });
  const tree = (await C.call('read_page', {})).filter(x => x.type === 'text').map(x => x.text).join('\n');
  const ref = tree.match(/textbox "Name" \[(ref_\d+)\]/)[1];
  const form = ctx.pages().find(p => p.url().includes('form.html'));
  const pending = C.call('computer', { action: 'left_click', ref });
  await sleep(150);
  await form.screenshot({ path: path.join(out, 'overlay-mid-action.png') });
  await pending;

  // The "needs you" handoff card.
  await C.call('navigate', { url: `${base}/login.html` });
  const ask = C.call('request_user', { reason: 'Sign in to the test site, then press Done.', kind: 'login', timeout_s: 3 });
  await sleep(800);
  const login = ctx.pages().find(p => p.url().includes('login.html'));
  await login.screenshot({ path: path.join(out, 'overlay-handoff.png') });
  await ask;
  C.close();

  // Side panel, opened as a tab the way test/panel.test.js does.
  const page = await ctx.newPage();
  await page.goto(`${base}/form.html`);
  const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, `${base}/form.html`);
  const panel = await ctx.newPage();
  await panel.setViewportSize({ width: 380, height: 640 });
  await panel.goto(`chrome-extension://${EXT_ID}/sidepanel.html?tab=${tabId}`);
  await panel.evaluate(() => document.fonts.ready);
  const both = async name => {
    for (const scheme of ['dark', 'light']) {
      await panel.emulateMedia({ colorScheme: scheme });
      await sleep(350);
      await panel.screenshot({ path: path.join(out, `${name}-${scheme}.png`) });
    }
  };
  await both('panel-settings');                       // first run: no model yet, settings open
  await panel.fill('#baseUrl', llm.base);
  await panel.fill('#model', 'mock-agent');
  await panel.click('#save');
  await panel.fill('#task', 'Sign up as Ada on the Team plan with news');
  await panel.click('#go');
  await panel.locator('.answer').waitFor({ timeout: 30000 });
  await both('panel-run');
  await panel.close();
} finally {
  await ctx.close(); srv.close(); llm.srv.close();
}
console.log('screens written to', out);
