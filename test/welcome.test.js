// The welcome page the extension opens on install: two ways to connect agents (Quick setup from npm, From source), each with its own command to
// copy, and the status that turns green when the bridge is up. And the name: "Superficial" in the UI, "Superficial Control" in the manifest.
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
const QUICK = 'npx -y superficial-control setup';
const SOURCE = 'git clone https://github.com/hourafter4/superficialcontrol && cd superficialcontrol && npm install --omit=dev && npm run setup';

let ctx, page;
before(async () => {
  ({ ctx } = await launch({ scHome: SC_HOME, profile: '.profiles/welcome' }));
  page = await ctx.newPage();
  await page.goto(`chrome-extension://${EXT_ID}/welcome.html`);
});
after(async () => { await ctx?.close(); });

test('offers Quick setup and From source as two separate choices, each with its own command and Copy button', async () => {
  assert.match(await page.locator('#quick h3').innerText(), /^Quick setup/);
  assert.match(await page.locator('#source h3').innerText(), /^From source/);
  assert.equal(await page.locator('#quickCmd').innerText(), QUICK);
  assert.equal(await page.locator('#sourceCmd').innerText(), SOURCE);
  assert.equal(await page.locator('#quick button').count(), 1);
  assert.equal(await page.locator('#source button').count(), 1);
  assert.equal(await page.locator('#quick #quickCmd').count() + await page.locator('#source #sourceCmd').count(), 2, 'each command is in its own choice');
});

test('says what each needs, and where to get Node.js when it is missing', async () => {
  assert.match(await page.locator('#quick').innerText(), /needs only Node\.js 22 or newer/i);
  assert.match(await page.locator('#quick').innerText(), /command not found/);
  assert.match(await page.locator('#source').innerText(), /Node\.js 22\+ and git/);
  const links = await page.locator('#quick a').evaluateAll(a => a.map(x => x.href));
  assert.ok(links.length >= 1 && links.every(h => h === 'https://nodejs.org/'), links.join(' '));
});

test('each Copy button copies the command of its own choice', async () => {
  await page.evaluate(() => { window.copied = []; navigator.clipboard.writeText = async text => { window.copied.push(text); }; });
  await page.click('#copySource');
  await page.click('#copyQuick');
  assert.deepEqual(await page.evaluate(() => window.copied), [SOURCE, QUICK]);
  await page.locator('#copyQuick', { hasText: 'Copied' }).waitFor({ timeout: 2000 });
});

test('the status turns green once the bridge is connected', async () => {
  await page.locator('#status.on').waitFor({ timeout: 15000 });
  assert.match(await page.locator('#statusText').innerText(), /^Connected\./);
});

test('the manifest keeps the formal name and adds the short one; the pages say Superficial', async () => {
  assert.equal(manifest.name, 'Superficial Control');
  assert.equal(manifest.short_name, 'Superficial');
  assert.ok(manifest.short_name.length <= 12, 'Chrome shows a short name in no more than 12 characters');
  assert.equal(manifest.action.default_title, 'Superficial');
  assert.equal(await page.title(), 'Welcome to Superficial');
  assert.match(await page.locator('.brandline').innerText(), /^Superficial · by LYSIU$/);
  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${EXT_ID}/sidepanel.html`);
  assert.equal(await panel.title(), 'Superficial');
  assert.match(await panel.locator('.brand').innerText(), /^Superficial\s*by LYSIU$/);
  await panel.close();
});
