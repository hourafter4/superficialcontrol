// Side panel settings for what an agent is asked about: "Site access" has a third choice, "Ask only for sensitive sites", between the other two. It is kept by Save, shown again when
// settings open, and put back when settings close unsaved. (The worker follows storage as it changes: sensitive-mode.test.js switches the setting under it.)
import os from 'node:os';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-safety-settings`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch, EXT_ID } = await import('./launch.js');

let ctx, sw;
before(async () => { ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/safety-settings' })); });
after(async () => { await ctx?.close(); });

async function openPanel(t, seed = {}) {
  await sw.evaluate(s => chrome.storage.local.clear().then(() => chrome.storage.local.set(s)), seed);
  const page = await ctx.newPage();
  t.after(() => page.close());
  await page.addInitScript(() => { try { localStorage.removeItem('view'); } catch { /* none */ } });
  await page.goto(`chrome-extension://${EXT_ID}/sidepanel.html`);
  await page.waitForFunction(() => document.getElementById('modelTag').textContent !== '');
  return page;
}
const options = (page, id) => page.evaluate(id => [...document.getElementById(id).options].map(o => [o.value, o.text]), id);
const stored = () => sw.evaluate(() => chrome.storage.local.get(['permMode']));

test('Site access lists "Ask only for sensitive sites" between asking for every new site and asking for none', async t => {
  const page = await openPanel(t);
  assert.deepEqual(await options(page, 'permMode'), [
    ['ask', 'Ask before an agent uses a new site'],
    ['sensitive', 'Ask only for sensitive sites'],
    ['act', 'Let agents use any site without asking'],
  ]);
  assert.equal(await page.inputValue('#permMode'), 'ask', 'the default is still to ask for every new site');
});

test('Save keeps it, and settings show it again', async t => {
  const page = await openPanel(t);
  await page.click('#gear');
  await page.selectOption('#permMode', 'sensitive');
  await page.click('#save');
  await page.waitForFunction(() => document.getElementById('save').textContent === 'Saved');
  assert.deepEqual(await stored(), { permMode: 'sensitive' });
  const again = await ctx.newPage();
  t.after(() => again.close());
  await again.goto(`chrome-extension://${EXT_ID}/sidepanel.html`);
  await again.waitForFunction(() => document.getElementById('modelTag').textContent !== '');
  await again.click('#gear');
  assert.equal(await again.inputValue('#permMode'), 'sensitive');
});

test('closing settings without Save puts it back', async t => {
  const page = await openPanel(t, { permMode: 'sensitive' });
  await page.click('#gear');
  await page.selectOption('#permMode', 'act');
  await page.keyboard.press('Escape');
  assert.deepEqual(await stored(), { permMode: 'sensitive' });
  await page.click('#gear');
  assert.equal(await page.inputValue('#permMode'), 'sensitive');
});

test('a value that is not one of the choices shows the default', async t => {
  const page = await openPanel(t, { permMode: 'whatever' });
  assert.equal(await page.inputValue('#permMode'), 'ask');
});
