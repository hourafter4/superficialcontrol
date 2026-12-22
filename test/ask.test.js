// The side panel's Ask view: the acts-on row, New chat, Copy, stopping a run, the no-model hint, the growing task box.
// Same setup as panel.test.js: the panel opens as a tab with ?tab=<id> and a mock model plays the agent.
import os from 'node:os';
import http from 'node:http';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-ask`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch, EXT_ID } = await import('./launch.js');
const { serve } = await import('./server.js');
const { mockLLM } = await import('./mockllm.js');

const TASK = 'Sign up as Ada on the Team plan with news';
let ctx, sw, srv, base, llm, slow, page, tabId;
const opened = [];
before(async () => {
  ({ srv, base } = await serve());
  llm = await mockLLM();
  slow = await mockLLM({ msPerChunk: 150 });           // slow enough to stop in the middle of a reply
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/ask' }));
  page = await ctx.newPage();                          // the tab the panel acts on
  await page.goto(`${base}/form.html`);
  tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, `${base}/form.html`);
});
afterEach(async () => { for (const p of opened.splice(0)) await p.close().catch(() => {}); });
after(async () => { await ctx?.close(); srv?.close(); llm?.srv.close(); slow?.srv.close(); });

const useModel = url => sw.evaluate(u => chrome.storage.local.set({ provider: 'openai', baseUrl: u, model: 'mock-agent' }), url);
const clearModel = () => sw.evaluate(() => chrome.storage.local.remove(['provider', 'baseUrl', 'apiKey', 'model']));
const freshForm = () => page.goto(`${base}/form.html`);

// The panel as a 360x720 tab on the Ask view, once its settings have loaded. With tab = null it picks the active tab
// itself, like the real side panel.
async function openPanel(tab = tabId) {
  const p = await ctx.newPage();
  opened.push(p);
  await p.setViewportSize({ width: 360, height: 720 });
  await p.goto(`chrome-extension://${EXT_ID}/sidepanel.html${tab == null ? '' : `?tab=${tab}`}`);
  await p.click('#viewAsk');
  await p.waitForFunction(() => document.getElementById('modelTag').textContent);
  return p;
}
// A colour resolved against the panel's tokens, to tell the quiet Stopped line from the red error style.
const colours = (panel, sel) => panel.evaluate(s => {
  const probe = document.createElement('i');
  probe.style.color = 'var(--bad)';
  document.body.append(probe);
  const bad = getComputedStyle(probe).color;
  probe.remove();
  return { bad, got: getComputedStyle(document.querySelector(s)).color };
}, sel);

test('the acts-on row shows the target tab and follows its title and page', async () => {
  await freshForm();
  const panel = await openPanel();
  await panel.locator('#actsOn').waitFor();
  assert.equal(await panel.locator('#actsTitle').innerText(), 'Signup form');
  assert.equal(await panel.locator('#actsHost').innerText(), new URL(base).host);
  assert.equal(await panel.locator('#actsIcon').isVisible(), false, 'no favicon: a quiet dot instead');
  assert.equal(await panel.locator('#actsDot').isVisible(), true);

  await page.goto(`${base}/result.html`);               // another page, same tab
  await panel.locator('#actsTitle', { hasText: 'Account created' }).waitFor({ timeout: 5000 });
  await page.evaluate(() => { document.title = 'Renamed by the page'; });          // a title change alone is picked up too
  await panel.locator('#actsTitle', { hasText: 'Renamed by the page' }).waitFor({ timeout: 5000 });

  await page.evaluate(() => { document.title = 'A very long page title '.repeat(20); });
  await panel.locator('#actsTitle', { hasText: 'A very long page title' }).waitFor({ timeout: 5000 });
  const fit = await panel.evaluate(() => {
    const t = document.getElementById('actsTitle');
    return { rowHeight: document.getElementById('actsOn').offsetHeight, cut: t.scrollWidth > t.clientWidth, css: getComputedStyle(t).textOverflow,
      page: document.documentElement.scrollWidth <= document.documentElement.clientWidth };
  });
  assert.ok(fit.rowHeight < 24, `a long title stays on one line (row is ${fit.rowHeight}px)`);
  assert.equal(fit.css, 'ellipsis');
  assert.ok(fit.cut && fit.page, 'the title is cut, the panel does not scroll sideways');
});

test('the acts-on row shows a data: favicon once the page has one', async () => {
  const icon = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'%3E%3Crect width='1' height='1' fill='%238958FE'/%3E%3C/svg%3E";
  await page.route(`${base}/icon.html`, r => r.fulfill({ contentType: 'text/html', body: `<title>Has an icon</title><link rel="icon" href="${icon}">` }));
  try {
    await page.goto(`${base}/icon.html`);
    const panel = await openPanel();
    await panel.locator('#actsIcon').waitFor({ timeout: 5000 });      // the icon arrives after the page, as a tab update
    assert.equal(await panel.locator('#actsIcon').getAttribute('src'), icon);
    assert.equal(await panel.locator('#actsDot').isVisible(), false);
    await freshForm();                                                // back to a page without one
    await panel.locator('#actsDot').waitFor({ timeout: 5000 });
    assert.equal(await panel.locator('#actsIcon').isVisible(), false);
  } finally { await page.unroute(`${base}/icon.html`); }
});

test('without a pinned tab the acts-on row follows the active tab', async () => {
  await freshForm();
  const panel = await openPanel(null);                  // no ?tab=: it picks the active tab, which is the panel page itself
  await panel.locator('#actsTitle', { hasText: 'Superficial' }).waitFor({ timeout: 5000 });
  assert.equal(await panel.locator('#actsHost').innerText(), EXT_ID);
  await sw.evaluate(id => chrome.tabs.update(id, { active: true }), tabId);
  await panel.locator('#actsTitle', { hasText: 'Signup form' }).waitFor({ timeout: 5000 });
  assert.equal(await panel.locator('#actsHost').innerText(), new URL(base).host);
});

test('New chat clears the log back to the empty state; each answer has a Copy button', async () => {
  await useModel(llm.base);
  await freshForm();
  const panel = await openPanel();
  assert.equal(await panel.locator('#newChat').isVisible(), false, 'nothing to clear yet');

  await panel.fill('#task', TASK);
  await panel.click('#go');
  await panel.locator('#stop').waitFor();
  assert.equal(await panel.locator('#newChat').isVisible(), false, 'not while a run is active');
  await panel.locator('.answer').waitFor({ timeout: 30000 });
  await panel.locator('#newChat').waitFor({ timeout: 5000 });
  assert.equal(await panel.locator('#stop').isVisible(), false);
  assert.ok(await panel.evaluate(() => document.querySelector('.answer').getBoundingClientRect().bottom <= document.getElementById('log').getBoundingClientRect().bottom),
    'the answer, footer included, is scrolled into view');

  // Copy: the label confirms for a moment and the answer text (not its footer) goes to the clipboard.
  await panel.evaluate(() => {
    window.copied = [];
    const real = navigator.clipboard.writeText.bind(navigator.clipboard);
    navigator.clipboard.writeText = text => { window.copied.push(text); return real(text); };
  });
  const copy = panel.locator('.answer .copy');
  assert.equal(await copy.count(), 1);
  assert.equal(await copy.innerText(), 'Copy');
  await copy.click();
  await panel.locator('.answer .copy', { hasText: /^Copied$/ }).waitFor({ timeout: 2000 });
  assert.deepEqual(await panel.evaluate(() => window.copied), ['Signed up as Ada']);
  await panel.locator('.answer .copy', { hasText: /^Copy$/ }).waitFor({ timeout: 3000 });
  await copy.dblclick();                                // two quick clicks must not leave it stuck on "Copied"
  await panel.locator('.answer .copy', { hasText: /^Copied$/ }).waitFor({ timeout: 2000 });
  await new Promise(r => setTimeout(r, 2200));
  assert.equal(await copy.innerText(), 'Copy');

  // New chat.
  await panel.click('#newChat');
  assert.equal(await panel.locator('.msg, .step, .answer, .error, .stopped').count(), 0, 'the log is empty');
  assert.equal(await panel.locator('#empty').isVisible(), true);
  assert.match(await panel.locator('#hereLead').innerText(), /Tell the agent what to do on the current tab/);
  assert.equal(await panel.locator('#newChat').isVisible(), false);
  assert.equal(await panel.evaluate(() => document.activeElement.id), 'task', 'ready for the next task');

  // The log works again after that.
  await freshForm();
  await panel.fill('#task', TASK);
  await panel.click('#go');
  await panel.locator('.answer').waitFor({ timeout: 30000 });
  assert.equal(await panel.locator('.msg.user').count(), 1, 'only the new task is in the log');
  assert.equal(await panel.locator('#empty').count(), 0);
  await panel.locator('#newChat').waitFor({ timeout: 5000 });
});

test('Escape and Stop end a run with a quiet "Stopped." line, not a red error', async () => {
  await useModel(slow.base);
  await freshForm();
  const panel = await openPanel();
  await panel.focus('#task');
  await panel.keyboard.press('Escape');                 // nothing is running: nothing happens
  assert.equal(await panel.locator('.stopped, .error').count(), 0);

  const calls = slow.calls.length;
  await panel.fill('#task', TASK);
  await panel.click('#go');
  await panel.locator('.step').waitFor({ timeout: 15000 });
  for (let i = 0; i < 100 && slow.calls.length === calls; i++) await new Promise(r => setTimeout(r, 50));   // the model has the request
  await panel.focus('#task');
  await panel.keyboard.press('Escape');
  const stopped = panel.locator('.stopped');
  await stopped.waitFor({ timeout: 15000 });
  assert.equal(await stopped.innerText(), 'Stopped.');
  assert.equal(await panel.locator('.error').count(), 0, 'a stop is not an error');
  assert.equal(await panel.locator('.step .meta .t', { hasText: 'thinking' }).count(), 0, 'the cut-off step is not still "thinking…"');
  const { bad, got } = await colours(panel, '.stopped');
  assert.notEqual(got, bad, 'muted, not the error red');
  await panel.locator('#go').waitFor();
  assert.equal(await panel.locator('#stop').isVisible(), false);
  assert.equal(slow.calls.length - calls, 1, 'the run ended after the model call it was in');
  await panel.locator('#newChat').waitFor({ timeout: 5000 });

  // The Stop button gives the same result.
  await panel.click('#newChat');
  await freshForm();
  await panel.fill('#task', TASK);
  await panel.click('#go');
  await panel.locator('.step').waitFor({ timeout: 15000 });
  await panel.click('#stop');
  await panel.locator('.stopped').waitFor({ timeout: 15000 });
  assert.equal(await panel.locator('.stopped').innerText(), 'Stopped.');
  assert.equal(await panel.locator('.error').count(), 0);
});

// The model writes three navigations in one reply and the first page is slow, so the other two are still queued when
// the run is stopped. A tool call that is already under way may finish; nothing after it may start.
test('Stop and Escape skip the commands still queued from the reply, and Stop reads Stopping… until the run ends', async () => {
  const asked = [];
  const site = http.createServer((req, res) => {
    asked.push(req.url);
    const page = () => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(`<title>${req.url}</title><p>${req.url}</p>`); };
    if (req.url === '/slow') setTimeout(page, 3000); else page();
  });
  await new Promise(r => site.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${site.address().port}`;
  const writer = await mockLLM({ script: () => `N ${origin}/slow\nN ${origin}/second\nN ${origin}/third\n<<END>>` });
  try {
    await useModel(writer.base);
    const panel = await openPanel();
    const stop = panel.locator('#stop');
    for (const how of ['the Stop button', 'Escape']) {
      asked.length = 0;
      await freshForm();
      await panel.fill('#task', 'Visit the three pages');
      await panel.click('#go');
      await panel.locator('.step').last().locator('.act').nth(2).waitFor({ timeout: 20000 });   // all three are written and queued, the first is under way
      if (how === 'Escape') await panel.keyboard.press('Escape'); else await stop.click();

      assert.equal(await stop.innerText(), 'Stopping…', `${how}: the button says so at once`);
      assert.equal(await stop.isDisabled(), true);
      await panel.locator('.stopped').waitFor({ timeout: 20000 });
      assert.equal(await panel.locator('.stopped').innerText(), 'Stopped.');
      assert.equal(await panel.locator('.error').count(), 0);
      assert.deepEqual(asked.filter(u => /^\/(slow|second|third)$/.test(u)), ['/slow'], `${how}: the browser never went on to the queued pages`);
      assert.match(page.url(), /\/slow$/);
      const rows = await panel.locator('.act').evaluateAll(els => els.map(e => e.className));
      assert.equal(rows.length, 3);
      assert.match(rows[0], /\bok\b/, 'the call that was under way finished and says so');
      assert.deepEqual(rows.slice(1), ['act', 'act'], 'the queued ones never ran: neutral, not pulsing and not ok');
      assert.equal(await panel.locator('.act.run').count(), 0, 'nothing is left pulsing in a stopped run');

      await panel.locator('#go').waitFor();
      assert.equal(await stop.textContent(), 'Stop', 'back to itself for the next run');
      assert.equal(await stop.isDisabled(), false);
      await panel.click('#newChat');
    }
  } finally { site.closeAllConnections(); site.close(); writer.srv.close(); }
});

test('an error that is not a stop stays red', async () => {
  const dead = await new Promise(res => { const s = http.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });
  await useModel(`http://127.0.0.1:${dead}/v1`);        // nothing listens there
  await freshForm();
  const panel = await openPanel();
  await panel.fill('#task', TASK);
  await panel.click('#go');
  const error = panel.locator('.error');
  await error.waitFor({ timeout: 15000 });
  assert.notEqual((await error.innerText()).trim(), '');
  assert.equal(await panel.locator('.stopped').count(), 0);
  const { bad, got } = await colours(panel, '.error');
  assert.equal(got, bad);
  await panel.locator('#go').waitFor();
});

test('Run with no model opens settings with a hint that goes away once saved', async () => {
  await clearModel();
  const panel = await openPanel();
  assert.equal(await panel.locator('#modelHint').isVisible(), false);
  await panel.click('#gear');                           // opening settings by hand does not show it
  assert.equal(await panel.locator('#settings').isVisible(), true);
  assert.equal(await panel.locator('#modelHint').isVisible(), false);
  await panel.click('#gear');
  assert.equal(await panel.locator('#settings').isVisible(), false);

  await panel.fill('#task', 'Find the cheapest lathe');
  await panel.click('#go');
  await panel.locator('#modelHint').waitFor();
  assert.equal(await panel.locator('#modelHint').innerText(), 'Add a model to run tasks here.');
  assert.equal(await panel.locator('#settings').isVisible(), true);
  assert.equal(await panel.evaluate(() => document.getElementById('settings').firstElementChild.id), 'modelHint', 'at the top of settings');
  assert.equal(await panel.inputValue('#task'), 'Find the cheapest lathe', 'the task is kept');

  await panel.click('#picks [data-provider=other]');
  await panel.fill('#baseUrl', llm.base);
  await panel.fill('#model', 'mock-agent');
  await panel.click('#connectModel');
  await panel.locator('#modelHint').waitFor({ state: 'hidden' });   // the model answered the check and is saved
  await panel.keyboard.press('Escape');
  await panel.locator('#settings').waitFor({ state: 'hidden' });
  await panel.click('#gear');
  assert.equal(await panel.locator('#settings').isVisible(), true);
  assert.equal(await panel.locator('#modelHint').isVisible(), false, 'not shown again once a model is saved');

  // With no model, Run on an empty box gives the same hint rather than a browser validation bubble.
  await clearModel();
  const again = await openPanel();
  await again.click('#go');
  await again.locator('#modelHint').waitFor({ timeout: 5000 });
});

test('the no-model hint goes away when settings close without saving, by Escape or by the gear', async () => {
  await clearModel();
  const panel = await openPanel();
  for (const [how, close] of [['Escape', () => panel.keyboard.press('Escape')], ['the gear', () => panel.click('#gear')]]) {
    await panel.fill('#task', 'Find the cheapest lathe');
    await panel.click('#go');
    await panel.locator('#modelHint').waitFor();
    await close();
    await panel.locator('#settings').waitFor({ state: 'hidden' });
    await panel.click('#gear');                         // opened by hand: the hint belongs to a Run that found no model
    assert.equal(await panel.locator('#settings').isVisible(), true);
    assert.equal(await panel.locator('#modelHint').isVisible(), false, `closed by ${how}: the hint is not left over for the next time`);
    await panel.click('#gear');
    await panel.locator('#settings').waitFor({ state: 'hidden' });
  }
});

test('the task box grows from 2 rows to at most 6, and shrinks back after Run', async () => {
  await useModel(llm.base);
  await freshForm();
  const panel = await openPanel();
  const box = () => panel.evaluate(() => {
    const t = document.getElementById('task'), cs = getComputedStyle(t);
    const chrome = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
    return { h: t.offsetHeight, lh: parseFloat(cs.lineHeight), chrome, scrolls: t.scrollHeight > t.clientHeight };
  });
  const rows = async n => { const { h, lh, chrome } = await box(); return Math.abs(h - (n * lh + chrome)) <= 1 ? n : `${h}px (${((h - chrome) / lh).toFixed(2)} rows)`; };
  const lines = n => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n');

  assert.equal(await rows(2), 2, 'starts at 2 rows');
  await panel.fill('#task', 'one line');
  assert.equal(await rows(2), 2);
  await panel.fill('#task', lines(4));
  assert.equal(await rows(4), 4, 'grows with its text');
  await panel.fill('#task', lines(12));
  assert.equal(await rows(6), 6, 'stops at 6 rows');
  assert.equal((await box()).scrolls, true, 'and scrolls from there');
  await panel.fill('#task', lines(3));
  assert.equal(await rows(3), 3, 'shrinks when the text does');
  await panel.fill('#task', '');
  assert.equal(await rows(2), 2);

  await panel.fill('#task', lines(5));
  assert.equal(await rows(5), 5);
  await panel.click('#go');
  await panel.locator('.msg.user').waitFor();
  assert.equal(await rows(2), 2, 'back to 2 rows once the task is sent');
  await panel.locator('.answer').waitFor({ timeout: 30000 });         // let the run finish before the next test
});

test('two identical commands in one reply: the failure of the first is shown on the first', async () => {
  // The whole reply arrives at once, so that both commands have a row before the first one fails.
  const writer = await mockLLM({ chunk: 1000, script: messages => messages.length === 2 ? 'C ref_999\nC ref_999\n<<END>>' : 'A done\n<<END>>' });
  try {
    await useModel(writer.base);
    await freshForm();
    const panel = await openPanel();
    await panel.fill('#task', 'Click it twice');
    await panel.click('#go');
    await panel.locator('.answer').waitFor({ timeout: 30000 });
    const rows = await panel.locator('.step .act').evaluateAll(els => els.map(e => ({ bad: e.classList.contains('bad'), why: !!e.querySelector('.why') })));
    assert.deepEqual(rows, [{ bad: true, why: true }, { bad: false, why: false }]);
  } finally { writer.srv.close(); }
});

// Chrome stops a service worker now and then, and the panel's port goes with it. These two are last: `sw` is the worker that was stopped. Each acts on a
// tab of its own, one that no worker has a debugger on yet (a new worker cannot attach to a tab the one before it left attached).
async function panelOnNewTab(url) {
  const target = await ctx.newPage();
  opened.push(target);
  await target.goto(url);
  const panel = await openPanel(null);
  const id = await panel.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, url);
  await panel.goto(`chrome-extension://${EXT_ID}/sidepanel.html?tab=${id}`);
  await panel.waitForFunction(() => document.getElementById('modelTag').textContent);
  return panel;
}
async function stopWorker(panel) {
  const cdp = await ctx.newCDPSession(panel);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await cdp.detach();
}

test('after the service worker restarts, Run works again in a panel that stayed open', async () => {
  await useModel(llm.base);
  const panel = await panelOnNewTab(`${base}/form.html?restarted`);
  await stopWorker(panel);
  await new Promise(r => setTimeout(r, 1500));
  await panel.fill('#task', TASK);
  await panel.click('#go');
  await panel.locator('.answer, .error').first().waitFor({ timeout: 30000 });
  assert.deepEqual(await panel.locator('.error').allInnerTexts(), []);
  assert.match(await panel.locator('.answer').innerText(), /Signed up as Ada/);
});

test('a tool call in flight when the service worker stops fails with a plain message, and the run goes on', async () => {
  const asked = [];
  const site = http.createServer((req, res) => {
    asked.push(req.url);
    setTimeout(() => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<title>Slow</title><p>slow</p>'); }, 3000);
  });
  await new Promise(r => site.listen(0, '127.0.0.1', r));
  let told = '';
  const writer = await mockLLM({ script: messages => {
    if (messages.length === 2) return `N http://127.0.0.1:${site.address().port}/slow\n<<END>>`;
    told = messages.at(-1).content;
    return 'A done\n<<END>>';
  } });
  try {
    const panel = await panelOnNewTab(`${base}/form.html?inflight`);
    await panel.evaluate(u => chrome.storage.local.set({ provider: 'openai', baseUrl: u, model: 'mock-agent' }), writer.base);
    await panel.locator('#modelTag', { hasText: 'mock-agent' }).waitFor();
    await panel.fill('#task', 'Open the slow page');
    await panel.click('#go');
    for (let i = 0; i < 200 && !asked.includes('/slow'); i++) await new Promise(r => setTimeout(r, 50));
    await stopWorker(panel);
    await panel.locator('.answer, .error').first().waitFor({ timeout: 20000 });
    assert.equal(await panel.locator('.act.bad .why').innerText(), 'The extension restarted while this was running.');
    assert.match(told, /Current page:\n/);
    assert.doesNotMatch(told, /disconnected port/, 'what was asked after it went over a new port');
    await panel.locator('#go').waitFor({ timeout: 5000 });
  } finally { site.closeAllConnections(); site.close(); writer.srv.close(); }
});
