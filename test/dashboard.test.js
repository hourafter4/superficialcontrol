// The side panel's Agents view: which agent controls which tabs, its status, and Pause/Resume.
import os from 'node:os';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-dashboard`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch, EXT_ID } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, sw, srv, base, A, panel;
before(async () => {
  ({ srv, base } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/dashboard' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await new Promise(r => setTimeout(r, 100));
  panel = await ctx.newPage();                 // opened before any session, so no agent adopts it
  await panel.goto(`chrome-extension://${EXT_ID}/sidepanel.html`);
  A = new BrowserClient('Claude Code');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

const card = () => panel.locator('.sess', { hasText: 'Claude Code' });

test('the Agents view lists a harness session with its tab, state and activity', async () => {
  await A.call('navigate', { url: `${base}/form.html` });
  await card().waitFor({ timeout: 5000 });
  await panel.locator('.sess .tab .title', { hasText: 'Signup form' }).waitFor({ timeout: 5000 });
  await panel.locator('.sess.idle', { hasText: 'Claude Code' }).waitFor({ timeout: 5000 });       // the status after the call is pushed up to 100 ms after it returns
  assert.equal(await card().locator('.badge').innerText(), 'Idle');
  assert.match(await card().locator('.activity').innerText(), /Opening .*form\.html|Reading page/);
  assert.match(await card().locator('.meta').innerText(), /^(just now|\d+ s ago) · \d+ actions$/);
  assert.equal(await panel.locator('#count').innerText(), '1');

  // Clicking the tab row brings that tab to the front.
  await card().locator('.tab').click();
  await new Promise(r => setTimeout(r, 300));
  const active = await sw.evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0].title);
  assert.equal(active, 'Signup form');
});

test('Pause makes the agent\'s next call fail, Resume lets it work again', async () => {
  await card().locator('button.pause').click();
  await card().locator('button.pause', { hasText: 'Resume' }).waitFor({ timeout: 3000 });
  assert.equal(await card().locator('.badge').innerText(), 'Paused');
  await assert.rejects(A.call('read_page', {}), /paused/);
  await card().locator('button.pause').click();
  await card().locator('button.pause', { hasText: 'Pause' }).waitFor({ timeout: 3000 });
  await A.call('read_page', {});
});

test('a pending request_user shows as Waiting for you, with a button to the tab', async () => {
  await A.call('navigate', { url: `${base}/login.html` });
  const pending = A.call('request_user', { reason: 'Sign in to the test site', timeout_s: 20 });
  await panel.locator('.sess.waiting', { hasText: 'Claude Code' }).waitFor({ timeout: 5000 });
  assert.equal(await card().locator('.activity').innerText(), 'Sign in to the test site', 'the activity line gives the reason');
  assert.equal(await card().locator('.badge').innerText(), 'Waiting for you', 'and the badge says who is waited for');
  assert.equal(await card().locator('button', { hasText: 'Go to tab' }).count(), 1);
  await A.call('request_user', { user_done: true });
  await pending;
  await panel.locator('.sess.idle', { hasText: 'Claude Code' }).waitFor({ timeout: 5000 });
});

test('cards show harness, model, task, project and how the agent connects, numbered like the tab groups', async () => {
  const open = [];
  const add = async (name, who, args) => { const c = new BrowserClient(name, undefined, who); open.push(c); await c.call('navigate', { url: `${base}/form.html`, ...args }); };
  try {
    await A.call('navigate', { url: `${base}/form.html`, task: 'Compare <b>desks</b>', model: 'claude-opus-5-5' });
    assert.equal(await card().locator('.task').innerText(), 'Compare <b>desks</b>');
    await add('Cursor', { via: 'mcp', project: 'shop', model: 'from-env' }, { task: 'Compare desks', model: 'gpt-6' });
    await add('Cursor', { via: 'cli', project: 'shop' }, { task: 'Compare desks' });
    await add('OpenCode', { via: 'mcp', project: 'shop' });
    await add('Codex');
    await panel.locator('.sess', { hasText: 'Codex' }).waitFor({ timeout: 5000 });
    const lines = await panel.locator('.sess').evaluateAll(l => l.slice(1).map(c => ['name', 'task', 'model', 'from'].map(k => c.querySelector(`.${k}`)?.innerText ?? null)));
    assert.deepEqual(lines, [
      ['Cursor', 'Compare desks', 'gpt-6', 'shop · MCP'],
      ['Cursor', 'Compare desks 2', null, 'model not reported · shop · CLI'],
      ['OpenCode', null, null, 'model not reported · shop · MCP'],
      ['Codex', null, null, 'model not reported'],
    ]);
    const titles = await sw.evaluate(async () => (await chrome.tabGroups.query({})).map(g => g.title));
    for (const t of ['Cursor · Compare desks', 'Cursor · Compare desks 2', 'OpenCode · shop', 'Codex']) assert.ok(titles.includes(t), `${t} in ${titles}`);
    await panel.setViewportSize({ width: 320, height: 720 });
    assert.equal(await panel.evaluate(() => Math.max(...[document.documentElement, document.getElementById('agents')].map(e => e.scrollWidth - e.clientWidth))), 0);
  } finally { for (const c of open) c.close(); }
});

// A status snapshot finds the agent's pending request_user first and looks its tabs up afterwards; the ask can end in
// between (here: its tab is closed during the first lookup). The worker must still answer.
test('a status request still answers when the agent\'s request_user ends while its tabs are being looked up', async () => {
  const S = new BrowserClient('Racer');
  try {
    await S.call('navigate', { url: `${base}/login.html?racer` });
    const pending = S.call('request_user', { reason: 'Sign in', timeout_s: 20 }).catch(() => {});
    await panel.locator('.sess.waiting', { hasText: 'Racer' }).waitFor({ timeout: 5000 });
    const tabId = await sw.evaluate(async () => (await chrome.tabs.query({})).find(t => t.url.endsWith('?racer')).id);
    await sw.evaluate(id => {
      globalThis.__tabsGet ??= chrome.tabs.get;
      const get = chrome.tabs.get.bind(chrome.tabs);
      chrome.tabs.get = async (...a) => {
        chrome.tabs.get = get;                                  // only the first lookup
        await chrome.tabs.remove(id);                           // closing the tab declines the ask, while the snapshot waits for the lookup
        await new Promise(r => setTimeout(r, 100));
        return get(...a);
      };
    }, tabId);
    const answer = await panel.evaluate(() => Promise.race([
      chrome.runtime.sendMessage({ sc: 'bridge' }),
      new Promise(r => setTimeout(() => r('no answer after 4 s'), 4000)),
    ]));
    assert.ok(Array.isArray(answer?.sessions), `the worker answered with ${JSON.stringify(answer)}`);
    await pending;
  } finally {
    await sw.evaluate(() => { if (globalThis.__tabsGet) chrome.tabs.get = globalThis.__tabsGet; });
    S.close();
  }
});

// The meta line ("just now · 3 actions") is shown whole. Beside Pause and Close tabs it shares their row; with Go to tab as well they leave it no
// room, so it takes the line above them instead of being cut short.
test('the meta line is never cut: beside two buttons when it fits, above three when it does not', async () => {
  await panel.setViewportSize({ width: 360, height: 720 });
  const S = new BrowserClient('Metter');
  try {
    await S.call('navigate', { url: `${base}/form.html?meta` });
    const c = panel.locator('.sess', { hasText: 'Metter' });
    await c.locator('button.pause').waitFor({ timeout: 5000 });
    assert.match(await c.locator('.meta').innerText(), /^just now · \d+ actions?$/, 'an action from the last seconds is "just now"');
    const layout = () => c.evaluate(card => {
      const meta = card.querySelector('.meta'), m = meta.getBoundingClientRect(), range = document.createRange();
      range.selectNodeContents(meta);
      const text = range.getBoundingClientRect(), buttons = [...card.querySelectorAll('.row button')].map(b => b.getBoundingClientRect());
      return { cut: getComputedStyle(meta).textOverflow !== 'clip' || getComputedStyle(meta).overflow !== 'visible' || text.right > m.right + 0.5 || meta.scrollWidth > meta.clientWidth,
        buttons: buttons.length, above: buttons.every(b => m.bottom <= b.top + 0.5), beside: buttons.every(b => m.top < b.bottom && b.top < m.bottom) };
    });
    assert.deepEqual(await layout(), { cut: false, buttons: 2, above: false, beside: true });

    const pending = S.call('request_user', { reason: 'Sign in to the test site', timeout_s: 20 });
    await c.locator('button', { hasText: 'Go to tab' }).waitFor({ timeout: 5000 });
    assert.deepEqual(await layout(), { cut: false, buttons: 3, above: true, beside: false });
    await S.call('request_user', { user_done: true });
    await pending;
  } finally { S.close(); }
});

// The page rewrites every [data-at] once a second, so the ages are checked on elements of the test's own.
test('ages read "just now" first, then seconds, minutes and hours', async () => {
  await panel.bringToFront();
  const ages = await panel.evaluate(async () => {
    const spans = [3, 20, 5 * 60, 3 * 3600].map(s => { const e = document.createElement('span'); e.dataset.at = String(Date.now() - s * 1000); document.body.append(e); return e; });
    for (let i = 0; i < 60 && spans.some(e => !e.textContent); i++) await new Promise(r => setTimeout(r, 50));
    const got = spans.map(e => e.textContent);
    for (const e of spans) e.remove();
    return got;
  });
  assert.equal(ages[0], 'just now');
  assert.match(ages[1], /^2\d s ago$/);
  assert.equal(ages[2], '5 min ago');
  assert.equal(ages[3], '3 h ago');
});

// A press shows at once: .97 in 100 to 150 ms on the strong ease-out, back on release. The mouse goes down on the button and is let go elsewhere, so no click is made.
test('a pressed button scales to .97 within 100 to 150 ms, and is back to size on release', async () => {
  const S = new BrowserClient('Presser');
  const until = async (fn, what) => { for (let i = 0; i < 100; i++) { if (await fn()) return; await new Promise(r => setTimeout(r, 50)); } throw new Error(`timed out waiting for ${what}`); };
  try {
    await S.call('navigate', { url: `${base}/form.html?press` });
    const pause = panel.locator('.sess', { hasText: 'Presser' }).locator('button.pause');
    await pause.waitFor({ timeout: 5000 });
    await panel.bringToFront();
    const look = () => pause.evaluate(b => {
      const cs = getComputedStyle(b), i = cs.transitionProperty.split(', ').indexOf('transform');
      return { transform: cs.transform, ms: parseFloat(cs.transitionDuration.split(', ')[i]) * 1000, ease: cs.transitionTimingFunction.includes('cubic-bezier(0.23, 1, 0.32, 1)') };
    });
    await pause.hover();
    await panel.mouse.down();
    try {
      await until(async () => (await look()).transform === 'matrix(0.97, 0, 0, 0.97, 0, 0)', 'the pressed button to scale to .97');
      const { ms, ease } = await look();
      assert.ok(ms >= 100 && ms <= 150, `the press takes ${ms} ms`);
      assert.ok(ease, 'on the strong ease-out');
    } finally { await panel.mouse.move(2, 2); await panel.mouse.up(); }
    await until(async () => (await look()).transform === 'none', 'the released button to be back to size');
  } finally { S.close(); }
});
