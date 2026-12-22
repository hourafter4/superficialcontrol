import os from 'node:os';
// Side panel agent end to end: panel UI -> agent loop -> streaming model -> service worker -> page.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-panel`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
process.env.SC_APPS_DIR = `${SC_HOME}/Applications`;   // a Google Chrome there, so agents use the agent browser by default and the host says how to open it
fs.mkdirSync(`${SC_HOME}/Applications/Google Chrome.app`, { recursive: true });
const { launch, EXT_ID } = await import('./launch.js');
const { serve } = await import('./server.js');
const { mockLLM } = await import('./mockllm.js');
const { QUICK_SETUP: SETUP } = await import('../extension/onboard.js');
const { browserCommand } = await import('../bridge/agent-browser.js');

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

  // Connected, with no agent at work yet: the Agents view suggests what to ask, with the example the welcome page gives (one phrasing per intent), whole.
  await panel.locator('#noSessions').waitFor({ state: 'visible', timeout: 10000 });
  const welcome = await ctx.newPage();
  await welcome.goto(`chrome-extension://${EXT_ID}/welcome.html`);
  assert.equal(await panel.locator('#noSessions code').innerText(), await welcome.locator('#mainIntro code', { hasText: 'Use the sc browser tools' }).textContent());

  // This is the user's own Chrome, and agents work in the agent browser unless told otherwise: neither the welcome page nor the connect card
  // may say that agents use this browser, and the page says where they do work and how to change it.
  await welcome.locator('#statusText', { hasText: 'Connected' }).waitFor({ timeout: 10000 });
  assert.equal(await welcome.locator('#browserCmd').innerText(), browserCommand(), 'step 2 gives the command setup printed, not just "sc browser"');
  assert.match(await welcome.locator('#statusText').textContent(), /agent browser[^]*SC_BROWSER=main/);
  const intro = await welcome.locator('#mainIntro').innerText();
  assert.match(intro, /agent browser/i);
  assert.doesNotMatch(intro, /use this browser|signed-in browser/);
  assert.doesNotMatch(await panel.locator('#connectSub').textContent(), /this browser/);
  await welcome.close();

  // The setup command (the first-run card, shown here over a connected browser) wraps at spaces and after a "/", never inside a word or a flag,
  // and still reads and copies as the plain command.
  await panel.setViewportSize({ width: 360, height: 720 });
  const wrap = await panel.evaluate(() => {
    const card = document.getElementById('connect'), cmd = document.getElementById('cmd'), chars = [];
    card.hidden = false;
    const walker = document.createTreeWalker(cmd, NodeFilter.SHOW_TEXT);
    for (let n; (n = walker.nextNode());) for (let i = 0; i < n.length; i++) {
      const r = document.createRange();
      r.setStart(n, i); r.setEnd(n, i + 1);
      chars.push({ ch: n.data[i], top: Math.round(r.getBoundingClientRect().top) });
    }
    const brokeAfter = chars.flatMap((c, i) => i && c.top > chars[i - 1].top ? [chars[i - 1].ch] : []);
    const got = { text: cmd.textContent, shown: cmd.innerText, lines: brokeAfter.length + 1, brokeAfter: [...new Set(brokeAfter)] };
    card.hidden = true;
    return got;
  });
  assert.equal(wrap.text, SETUP);
  assert.equal(wrap.shown, SETUP, 'no zero-width character in what is shown or copied');
  assert.ok(wrap.lines >= 3, `the command wraps in a narrow panel (${wrap.lines} lines)`);
  assert.deepEqual(wrap.brokeAfter.filter(ch => ch !== ' ' && ch !== '/'), [], 'a line breaks only after a space or a slash');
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
