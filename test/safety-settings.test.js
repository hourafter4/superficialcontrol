// Side panel settings for what an agent is asked about: "Site access" has a third choice, "Ask only for sensitive sites", between the other two; "Before an agent acts for you" is
// new (ask before it buys, pays or deletes; also before it sends, posts, publishes or changes settings; don't ask). Both are kept by Save, shown again when settings open,
// and put back when settings close unsaved. (The worker follows storage as it changes: confirm.test.js and sensitive-mode.test.js switch the settings under it.)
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
const stored = () => sw.evaluate(() => chrome.storage.local.get(['permMode', 'confirmActions']));

test('Site access lists "Ask only for sensitive sites" between asking for every new site and asking for none', async t => {
  const page = await openPanel(t);
  assert.deepEqual(await options(page, 'permMode'), [
    ['ask', 'Ask before an agent uses a new site'],
    ['sensitive', 'Ask only for sensitive sites'],
    ['act', 'Let agents use any site without asking'],
  ]);
  assert.equal(await page.inputValue('#permMode'), 'ask', 'the default is still to ask for every new site');
});

test('"Before an agent acts for you" has three choices, and asks before it buys, pays or deletes unless told otherwise', async t => {
  const page = await openPanel(t);
  assert.deepEqual(await options(page, 'confirmActions'), [
    ['money', 'Ask before it buys, pays or deletes'],
    ['all', 'Also before it sends, posts, publishes or changes settings'],
    ['off', "Don't ask"],
  ]);
  assert.equal(await page.inputValue('#confirmActions'), 'money');
  assert.equal(await page.locator('label:has(#confirmActions)').innerText().then(s => s.split('\n')[0]), 'Before an agent acts for you');
});

test('Save keeps both, and settings show them again', async t => {
  const page = await openPanel(t);
  await page.click('#gear');
  await page.selectOption('#permMode', 'sensitive');
  await page.selectOption('#confirmActions', 'all');
  await page.click('#save');
  await page.waitForFunction(() => document.getElementById('save').textContent === 'Saved');
  assert.deepEqual(await stored(), { permMode: 'sensitive', confirmActions: 'all' });
  const again = await openPanelKeeping(t);
  assert.equal(await again.inputValue('#permMode'), 'sensitive');
  assert.equal(await again.inputValue('#confirmActions'), 'all');
  await again.selectOption('#confirmActions', 'off');
  await again.click('#save');
  await again.waitForFunction(() => document.getElementById('save').textContent === 'Saved');
  assert.deepEqual(await stored(), { permMode: 'sensitive', confirmActions: 'off' });
});
async function openPanelKeeping(t) {            // a new panel on what is stored
  const page = await ctx.newPage();
  t.after(() => page.close());
  await page.goto(`chrome-extension://${EXT_ID}/sidepanel.html`);
  await page.waitForFunction(() => document.getElementById('modelTag').textContent !== '');
  await page.click('#gear');
  return page;
}

test('closing settings without Save puts both back', async t => {
  const page = await openPanel(t, { permMode: 'sensitive', confirmActions: 'all' });
  await page.click('#gear');
  await page.selectOption('#permMode', 'act');
  await page.selectOption('#confirmActions', 'off');
  await page.keyboard.press('Escape');
  assert.deepEqual(await stored(), { permMode: 'sensitive', confirmActions: 'all' });
  await page.click('#gear');
  assert.equal(await page.inputValue('#permMode'), 'sensitive');
  assert.equal(await page.inputValue('#confirmActions'), 'all');
});

test('a value that is not one of the choices shows the default', async t => {
  const page = await openPanel(t, { permMode: 'whatever', confirmActions: 'sometimes' });
  assert.equal(await page.inputValue('#permMode'), 'ask');
  assert.equal(await page.inputValue('#confirmActions'), 'money');
});
