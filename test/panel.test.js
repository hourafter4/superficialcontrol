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
  assert.equal(await panel.locator('#cmd').innerText(), 'curl -fsSL https://raw.githubusercontent.com/hourafter4/superficialcontrol/main/install.sh | sh');
  assert.equal(await panel.locator('#agents').isVisible(), true, 'the panel opens on the Agents view');
  await panel.click('#viewAsk');
  await panel.click('#addModel');
  await panel.click('#picks [data-provider=other]');
  await panel.fill('#baseUrl', llm.base);
  await panel.fill('#model', 'mock-agent');
  await panel.click('#connectModel');
  await panel.locator('#current').waitFor();                       // Connect checked the model, saved it, and the section is now a row
  await panel.keyboard.press('Escape');
  await panel.locator('#settings').waitFor({ state: 'hidden' });
  await panel.fill('#task', 'Sign up as Ada on the Team plan with news');
  await panel.click('#go');

  await panel.locator('.answer').waitFor({ timeout: 30000 });
  assert.match(await panel.locator('.answer').innerText(), /Signed up as Ada/);
  assert.match(page.url(), /name=Ada\+Lovelace.*plan=team.*news=yes/);
  const checks = llm.calls.filter(c => c.messages.at(-1).content === 'Reply with OK');
  assert.equal(checks.length, 1, 'Connect asked the model once before saving it');
  assert.equal(llm.calls.length - checks.length, 2, 'one model call for the whole form, one to confirm');
  assert.equal(await panel.locator('.act.ok').count(), 5);

  // The log says what happened in words: no ref, no raw command. Those, the replies and the timings sit behind each step's Details.
  assert.deepEqual(await panel.locator('.act .say').allInnerTexts(),
    ['Typed “Ada Lovelace” into Name', 'Typed “ada@example.com” into Email', 'Chose “Team” in Plan', 'Checked “Send me news”', 'Clicked “Create account”']);
  assert.equal(await panel.locator('.act .say').first().evaluate(e => getComputedStyle(e, '::before').content), 'none', 'a step has no error dot: that style is for the Connect line only');
  assert.equal(await panel.locator('.step details').first().evaluate(d => d.open), false, 'Details start closed');
  assert.equal(await panel.locator('.step > .act, .step > .think').evaluateAll(els => els.filter(e => /ref_\d|\btok\b/.test(e.innerText)).length), 0, 'no ref or token count on show');
  assert.equal(await panel.locator('.step').count(), 1, 'the reply that only gave the answer has no card of its own');

  // The first action started well before the model finished writing the batch.
  await panel.locator('.step summary', { hasText: 'Details' }).first().click();
  assert.deepEqual(await panel.locator('.step .raw code').allInnerTexts().then(t => t.map(x => x.replace(/ref_\d+/, 'ref_N'))),
    ['T ref_N Ada Lovelace', 'T ref_N ada@example.com', 'S ref_N Team', 'S ref_N true', 'C ref_N']);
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
