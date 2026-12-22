// The welcome page the extension opens on install: one command that needs nothing installed first (install.sh), npx and From source folded under
// "Other ways", how to open Terminal and restart each agent, and the status that turns green when the bridge is up. And the name: "Superficial" in the UI.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const SC_HOME = `${os.tmpdir()}/sc-welcome`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch, EXT_ID } = await import('./launch.js');

const manifest = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../extension/manifest.json'), 'utf8'));
const QUICK = 'curl -fsSL https://raw.githubusercontent.com/hourafter4/superficialcontrol/main/install.sh | sh';
const NPX = 'npx -y superficial-control setup';
const SOURCE = 'git clone https://github.com/hourafter4/superficialcontrol && cd superficialcontrol && npm install --omit=dev && npm run setup';

let ctx, page;
before(async () => {
  ({ ctx } = await launch({ scHome: SC_HOME, profile: '.profiles/welcome' }));
  page = await ctx.newPage();
  await page.goto(`chrome-extension://${EXT_ID}/welcome.html`);
});
after(async () => { await ctx?.close(); });

test('leads with one command that needs nothing installed, and keeps npx and From source under "Other ways"', async () => {
  assert.match(await page.locator('#quick h3').innerText(), /^Quick setup/);
  assert.equal(await page.locator('#quickCmd').innerText(), QUICK);
  assert.equal(await page.locator('#quick button').count(), 1);
  assert.equal(await page.locator('#other').getAttribute('open'), null, 'the other ways start folded');
  await page.click('#other summary');
  assert.equal(await page.locator('#npxCmd').innerText(), NPX);
  assert.match(await page.locator('#source h3').innerText(), /^From source/);
  assert.equal(await page.locator('#sourceCmd').innerText(), SOURCE);
});

test('says how to open Terminal and paste, that Node.js comes with it, and that no browser restart is needed', async () => {
  const quick = await page.locator('#quick').innerText();
  assert.match(quick, /Open Terminal: press ⌘ Space, type Terminal/);
  assert.match(quick, /Paste with ⌘ V/);
  assert.match(quick, /no Node\.js, it downloads its own copy from nodejs\.org/);
  assert.match(await page.locator('#source').innerText(), /Node\.js 22\+ and git/);
  assert.match(await page.locator('.step').first().innerText(), /No browser restart needed/);
});

test('is the simple page: connect your agents, restart and ask, or use the built-in agent, with no step for an agent browser', async () => {
  assert.equal(await page.locator('#mainIntro h1').innerText(), 'Let your coding agents use this browser');
  assert.deepEqual(await page.locator('#mainIntro .num').allInnerTexts(), ['Step 1', 'Step 2', 'Optional']);
  assert.deepEqual(await page.locator('#mainIntro h2').allInnerTexts(), ['Connect your agents', 'Restart your agent and ask', 'Or use the built-in agent']);
  assert.doesNotMatch(await page.locator('#mainIntro').innerText(), /agent browser/i);
});

test('step 2 says how to restart the Claude app and Claude Code, and how to stop the questions', async () => {
  const how = await page.locator('#restart').innerText();
  assert.match(how, /Claude app: quit it fully/);
  assert.match(how, /always allow/);
  assert.match(how, /Claude Code: start a new session.*mcp__sc/);
});

test('each Copy button copies the command of its own choice', async () => {
  await page.evaluate(() => { window.copied = []; navigator.clipboard.writeText = async text => { window.copied.push(text); }; });
  await page.click('#copySource');
  await page.click('#copyNpx');
  await page.click('#copyQuick');
  assert.deepEqual(await page.evaluate(() => window.copied), [SOURCE, NPX, QUICK]);
  await page.locator('#copyQuick', { hasText: 'Copied' }).waitFor({ timeout: 2000 });
});

test('the status turns green once the bridge is connected', async () => {
  await page.locator('#status.on').waitFor({ timeout: 15000 });
  assert.equal(await page.locator('#statusText').innerText(), 'Connected. Your agents can use this browser now.');
});

test('the manifest keeps the formal name and adds the short one; the pages say Superficial', async () => {
  assert.equal(manifest.name, 'Superficial Control');
  assert.equal(manifest.short_name, 'Superficial');
  assert.ok(manifest.short_name.length <= 12, 'Chrome shows a short name in no more than 12 characters');
  assert.equal(manifest.action.default_title, 'Superficial');
  assert.equal(await page.title(), 'Welcome to Superficial');
  assert.match(await page.locator('#mainIntro .brandline').innerText(), /^Superficial · by LYSIU$/);
  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${EXT_ID}/sidepanel.html`);
  assert.equal(await panel.title(), 'Superficial');
  assert.match(await panel.locator('.brand').innerText(), /^Superficial\s*by LYSIU$/);
  await panel.close();
});
