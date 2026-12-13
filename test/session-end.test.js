// The end of a session. A Claude Code session is one MCP client for as long as Claude Code runs, so a session rarely ends by itself, and when
// one did, its tabs and its group stayed in the user's browser. Now: a session that ends takes its tabs and group with it, except what the
// user has taken over; one that has been idle for long has its group collapsed; the Agents view follows.
import os from 'node:os';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const SC_HOME = `${os.tmpdir()}/sc-session-end`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch, EXT_ID } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, sw, srv, base, user;
const clients = [];
const agent = (name, session) => { const c = new BrowserClient(name, session); clients.push(c); return c; };
const text = c => c.map(x => x.text || '').join('');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tabIds = async c => [...text(await c.call('tabs_context', {})).matchAll(/tabId=(\d+)/g)].map(m => Number(m[1]));
const state = () => sw.evaluate(async () => ({
  tabs: (await chrome.tabs.query({})).map(t => ({ id: t.id, url: t.url, groupId: t.groupId, active: t.active })),
  groups: (await chrome.tabGroups.query({})).map(g => ({ id: g.id, title: g.title, collapsed: g.collapsed })),
}));
const tab = async id => (await state()).tabs.find(t => t.id === id);
const activate = id => sw.evaluate(i => chrome.tabs.update(i, { active: true }), id);
async function until(probe, what, ms = 6000) {
  const t0 = Date.now();
  for (;;) {
    const v = await probe();
    if (v) return v;
    if (Date.now() - t0 > ms) assert.fail(`${what}: not there after ${ms} ms`);
    await sleep(50);
  }
}
const gone = (...ids) => until(async () => !(await state()).tabs.some(t => ids.includes(t.id)), `tabs ${ids} to be closed`);
// Time passes in the worker: it thinks `minutes` have gone by, and runs its periodic check now.
const later = minutes => sw.evaluate(m => {
  globalThis.realNow ??= Date.now;
  Date.now = () => globalThis.realNow() + m * 60000;
  return chrome.alarms.create('bridge-heartbeat', { when: globalThis.realNow() + 100, periodInMinutes: 0.5 });
}, minutes).then(() => sleep(800));
const backToNow = () => sw.evaluate(() => { if (globalThis.realNow) Date.now = globalThis.realNow; });

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/session-end' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
  user = await ctx.newPage();
  await user.goto(`${base}/item.html?i=User`);
  await user.bringToFront();
});
after(async () => { for (const c of clients) c.close(); await backToNow().catch(() => {}); await ctx?.close(); srv?.close(); });

test('a client that exits takes its tabs and its group with it, and leaves the user on their own tab', async () => {
  const A = agent('Wrap One');
  await A.call('navigate', { url: `${base}/form.html?w1`, task: 'wrap one' });
  await A.call('tabs_create', { url: `${base}/list.html?w1` });
  const ids = await tabIds(A);
  assert.equal(ids.length, 2);
  const group = (await tab(ids[0])).groupId;
  assert.notEqual(group, -1);
  A.close();
  await gone(...ids);
  await until(async () => !(await state()).groups.some(g => g.id === group), 'the group to go');
  assert.match((await state()).tabs.find(t => t.active).url, /i=User/);
});

test('an MCP server that exits, as it does when its harness does, takes its tabs and its group with it', async () => {
  const mcp = new Client({ name: 'claude-code', version: '0' });
  await mcp.connect(new StdioClientTransport({ command: process.execPath, args: ['bridge/mcp.js'], env: { ...process.env, SC_HOME } }));
  await mcp.callTool({ name: 'navigate', arguments: { url: `${base}/form.html?w0`, task: 'harness exit' } });
  const mine = (await state()).tabs.find(t => t.url.includes('form.html?w0'));
  assert.notEqual(mine.groupId, -1);
  await mcp.close();
  await gone(mine.id);
  await until(async () => !(await state()).groups.some(g => g.id === mine.groupId), 'the group to go');
});

test('what the user has taken over stays, ungrouped: a tab they switched to, one opened in front; the rest of the group closes', async () => {
  const A = agent('Wrap Two');
  await A.call('navigate', { url: `${base}/form.html?w2a` });
  await A.call('tabs_create', { url: `${base}/form.html?w2b` });
  await A.call('tabs_create', { url: `${base}/form.html?w2c` });
  await A.call('tabs_create', { url: `${base}/form.html?w2d`, foreground: true });
  const [a, b, c, d] = await tabIds(A);
  await activate(b);                                   // the user looks at it, then goes back to their own
  await user.bringToFront();
  A.close();
  await gone(a, c);
  await until(async () => (await tab(b)).groupId === -1 && (await tab(d)).groupId === -1, 'the two tabs to be ungrouped');
  assert.equal((await state()).groups.length, 0, 'no group is left');
  await sw.evaluate(ids => chrome.tabs.remove(ids), [b, d]);
  await user.bringToFront();
});

test('a tab handed over with request_user stays, and its question goes with the agent', async () => {
  const A = agent('Wrap Three');
  await A.call('navigate', { url: `${base}/login.html?w3` });
  const [t] = await tabIds(A);
  await sleep(4300);                                   // the navigation's own ring goes after 4 s: what is left in the tab is what request_user puts up
  assert.match(text(await A.call('request_user', { reason: 'Sign in', timeout_s: 1 })), /Still waiting for the user/);     // the card is up, and nobody is waiting on it now
  assert.equal((await tab(t)).active, true, 'the tab came to the front');
  await user.bringToFront();
  const card = () => sw.evaluate(id => chrome.scripting.executeScript({ target: { tabId: id }, func: () => window.__sc.overlay.askRect('go') }).then(([r]) => r.result), t);
  assert.notDeepEqual(await card(), { x: 0, y: 0 }, 'the card is showing its button');
  const page = ctx.pages().find(p => p.url().includes('login.html?w3'));
  // The overlay lives in a closed shadow root: the DevTools protocol can see into it. 'on' is the ring, the cursor and the status line.
  const ringOn = async () => {
    const cdp = await ctx.newCDPSession(page);
    try {
      const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
      const all = (n, out = []) => { out.push(n); for (const c of [...(n.shadowRoots || []), ...(n.children || [])]) all(c, out); return out; };
      const el = all(root).find(n => n.nodeName === 'DIV' && n.attributes?.[n.attributes.indexOf('class') + 1]?.split(' ').includes('root'));
      return el.attributes[el.attributes.indexOf('class') + 1].split(' ').includes('on');
    } finally { await cdp.detach(); }
  };
  assert.equal(await ringOn(), true, 'the agent\'s ring is on');
  A.close();
  await until(async () => (await tab(t)).groupId === -1, 'the tab to be ungrouped');
  assert.ok(await tab(t), 'still open');
  // The card asks "Done, continue" / "I won't" of a user whom nobody is waiting for any more: it is taken down.
  await until(async () => { const { x, y } = await card(); return x === 0 && y === 0; }, 'the card to be taken down');
  await until(async () => !(await ringOn()), 'the ring to go: the tab is the user\'s now');
  await sw.evaluate(id => chrome.tabs.remove(id), t);
});

test('a tab the window is showing is not closed, whatever opened it: a page\'s pop-up that came to the front', async () => {
  const A = agent('Wrap Four');
  await A.call('navigate', { url: `${base}/extras.html?w4`, foreground: true });
  const tree = text(await A.call('read_page', {}));
  const r = text(await A.call('computer', { action: 'left_click', ref: tree.match(/link "Open Anvil in new tab" \[(ref_\d+)\]/)[1] }));
  const popup = Number(r.match(/opened a new tab \(tabId=(\d+)\)/)[1]);
  assert.equal((await tab(popup)).active, true, 'the pop-up is in front, as it is when the user was on the page that opened it');
  const mine = await tabIds(A);
  A.close();
  await until(async () => (await tab(popup)).groupId === -1, 'the pop-up to be ungrouped');
  assert.ok(await tab(popup) && await tab(mine[0]), 'both stay');
  await sw.evaluate(ids => chrome.tabs.remove(ids), mine);
  await user.bringToFront();
});

test('a tab the user dragged out of the group stays', async () => {
  const A = agent('Wrap Five');
  await A.call('navigate', { url: `${base}/form.html?w5a` });
  await A.call('tabs_create', { url: `${base}/form.html?w5b` });
  const [a, b] = await tabIds(A);
  await sw.evaluate(id => chrome.tabs.ungroup(id), b);
  A.close();
  await gone(a);
  assert.equal((await tab(b)).groupId, -1);
  await sw.evaluate(id => chrome.tabs.remove(id), b);
});

test('the Agents view drops the card when the session ends', async () => {
  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${EXT_ID}/sidepanel.html`);
  await user.bringToFront();
  const A = agent('Wrap Six');
  const card = panel.locator('.sess', { hasText: 'Wrap Six' });
  try {
    await A.call('navigate', { url: `${base}/form.html?w6` });
    await card.waitFor({ timeout: 5000 });
    const before = Number(await panel.locator('#count').innerText());
    A.close();
    await card.waitFor({ state: 'detached', timeout: 5000 });
    assert.equal(Number(await panel.locator('#count').innerText() || 0), before - 1);
  } finally { await panel.close(); }
});

test('an idle session has its group collapsed, not closed; the agent\'s next call opens it again', async () => {
  const A = agent('Wrap Seven');
  try {
    await A.call('navigate', { url: `${base}/form.html?w7` });
    const [t] = await tabIds(A);
    const group = (await tab(t)).groupId;
    const collapsed = async () => (await state()).groups.find(g => g.id === group)?.collapsed;
    assert.equal(await collapsed(), false);
    await later(5);
    assert.equal(await collapsed(), false, 'five minutes is not long');
    await later(11);
    await until(collapsed, 'the idle group to be collapsed');
    assert.ok(await tab(t), 'the tab is still there');
    await backToNow();
    await A.call('tabs_context', {});
    await until(async () => (await collapsed()) === false, 'the group to open again');
  } finally { await backToNow(); A.close(); }
});

test('a group is not collapsed over the tab a window is showing, nor while its agent waits for the user', async () => {
  const A = agent('Wrap Eight'), B = agent('Wrap Nine'), C = agent('Wrap Control');
  try {
    await A.call('navigate', { url: `${base}/form.html?w8`, foreground: true });
    await B.call('navigate', { url: `${base}/login.html?w9` });
    await C.call('navigate', { url: `${base}/form.html?w9c` });                    // nothing holds it back: when it is collapsed, the sweep has run
    const [ta] = await tabIds(A), [tb] = await tabIds(B), [tc] = await tabIds(C);
    assert.match(text(await B.call('request_user', { reason: 'Sign in', timeout_s: 1 })), /Still waiting for the user/);       // no call of B's is running now, its question is open
    await activate(ta);                                // A's tab is the one in front, B's question is open in the background
    await later(11);
    const collapsed = async t => (await state()).groups.find(g => g.id === t.groupId)?.collapsed;
    await until(async () => collapsed(await tab(tc)), 'the group nothing holds back to be collapsed');
    assert.equal(await collapsed(await tab(ta)), false, 'the front tab\'s group');
    assert.equal(await collapsed(await tab(tb)), false, 'the group of the agent that waits for the user');
    await A.call('request_user', { user_done: true }).catch(() => {});
    await B.call('request_user', { user_done: true });
  } finally { await backToNow(); A.close(); B.close(); C.close(); await user.bringToFront(); }
});

// Last: it kills the host this browser started, and Chrome starts another.
test('when the bridge goes, the sessions that came through it end; a named one (the CLI\'s) is still there when it reconnects', async () => {
  const A = agent('Wrap Ten'), N = agent('Wrap Cli', 'wrap-cli');
  await A.call('navigate', { url: `${base}/form.html?w10` });
  await N.call('navigate', { url: `${base}/form.html?w11` });
  const [ta] = await tabIds(A), [tn] = await tabIds(N);
  const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const hosts = () => fs.readdirSync(`${SC_HOME}/run`).filter(f => f.endsWith('.sock')).map(f => Number(f.split('.')[0])).filter(alive);
  const [host] = hosts();
  assert.ok(host, 'the bridge is up');
  process.kill(host);                                  // started by this test's browser, in this test's SC_HOME
  await gone(ta);
  assert.ok(await tab(tn), 'the named session\'s tab stays');
  await until(() => hosts().some(p => p !== host), 'Chrome to start a new host', 15000);
  assert.match(text(await N.call('tabs_context', {})), new RegExp(`tabId=${tn} `), 'the CLI\'s next call finds its tab');
});
