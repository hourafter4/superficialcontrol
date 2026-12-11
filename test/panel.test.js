import os from 'node:os';
// Side panel agent end to end: panel UI -> agent loop -> streaming model -> service worker -> page.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-panel`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch, EXT_ID } = await import('./launch.js');
const { serve } = await import('./server.js');
const { mockLLM } = await import('./mockllm.js');

let ctx, sw, srv, base, llm;
before(async () => {
  ({ srv, base } = await serve());
  llm = await mockLLM();
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/panel' }));
});
after(async () => { await ctx?.close(); srv?.close(); llm?.srv.close(); });

test('panel agent fills and submits the form from a streamed command batch', async () => {
  const page = await ctx.newPage();
  await page.goto(`${base}/form.html`);
  const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, `${base}/form.html`);

  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${EXT_ID}/sidepanel.html?tab=${tabId}`);
  assert.equal(await panel.locator('#settings').isVisible(), false, 'first run shows setup help, not key fields');
  assert.match(await panel.locator('#cmd').innerText(), /npm run setup/);
  assert.equal(await panel.locator('#agents').isVisible(), true, 'the panel opens on the Agents view');
  await panel.click('#viewAsk');
  await panel.click('#addModel');
  await panel.fill('#baseUrl', llm.base);
  await panel.fill('#model', 'mock-agent');
  await panel.click('#save');
  await panel.locator('#settings').waitFor({ state: 'hidden' });   // Save reads "Saved" for a second, then settings close
  await panel.fill('#task', 'Sign up as Ada on the Team plan with news');
  await panel.click('#go');

  await panel.locator('.answer').waitFor({ timeout: 30000 });
  assert.match(await panel.locator('.answer').innerText(), /Signed up as Ada/);
  assert.match(page.url(), /name=Ada\+Lovelace.*plan=team.*news=yes/);
  assert.equal(llm.calls.length, 2, 'one model call for the whole form, one to confirm');
  assert.equal(await panel.locator('.act.ok').count(), 5);

  // The first action started well before the model finished writing the batch.
  const meta = await panel.locator('.step .meta .t').first().innerText();
  const [, model, first] = meta.match(/model ([\d.]+)s · first action at ([\d.]+)s/);
  assert.ok(Number(first) < Number(model) / 2, meta);
  fs.mkdirSync('test-results', { recursive: true });
  await panel.setViewportSize({ width: 380, height: 640 });
  await panel.screenshot({ path: 'test-results/panel.png' });

  // The Agents view lists the panel's own session, on the tab it worked in.
  await panel.click('#viewAgents');
  const card = panel.locator('.sess', { hasText: 'Built-in agent · mock-agent' });
  await card.waitFor({ timeout: 5000 });
  assert.match(await card.locator('.tab .title').innerText(), /Account created|Signup form/);
});
