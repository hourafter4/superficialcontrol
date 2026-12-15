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
  await card().locator('.badge', { hasText: /^Idle$/ }).waitFor({ timeout: 5000 });          // (the call has returned; the card can still say Working for a moment)
  assert.match(await card().locator('.activity').innerText(), /Opening .*form\.html|Reading page/);
  assert.match(await card().locator('.meta').innerText(), /\d+ s ago · \d+ actions/);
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
  assert.match(await card().locator('.activity').innerText(), /Waiting for you: Sign in to the test site/);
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
