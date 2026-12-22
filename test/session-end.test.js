// The end of a session. A Claude Code session is one MCP client for as long as Claude Code runs, so a session rarely ends by itself, and when
// one did, its tabs and its group stayed in the user's browser. Now: a session that ends takes its tabs and group with it, except what the
// user has taken over; one that has been idle for long has its group collapsed; the Agents view follows.
import os from 'node:os';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const SC_HOME = `${os.tmpdir()}/sc-session-end`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch, profileDir, EXT_ID } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, sw, srv, base, user, panel;
const clients = [];
const agent = (name, session) => { const c = new BrowserClient(name, session); clients.push(c); return c; };
const text = c => c.map(x => x.text || '').join('');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tabIds = async c => [...text(await c.call('tabs_context', {})).matchAll(/tabId=(\d+)/g)].map(m => Number(m[1]));
const state = () => sw.evaluate(async () => ({
  tabs: (await chrome.tabs.query({})).map(t => ({ id: t.id, url: t.url, groupId: t.groupId, active: t.active, pinned: t.pinned, highlighted: t.highlighted, index: t.index, windowId: t.windowId })),
  groups: (await chrome.tabGroups.query({})).map(g => ({ id: g.id, title: g.title, color: g.color, collapsed: g.collapsed })),
}));
// A test that says "this stays" has to know the end of the session has been through it. A session of its own, started before and ended after, is the clock:
// the worker has finished with the sessions that ended before it when the tab of this one is gone.
async function marker(name) {
  const M = agent(name);
  await M.call('navigate', { url: `${base}/form.html?${name.replace(/\W/g, '')}` });
  const [m] = await tabIds(M);
  return async () => { await sleep(500); M.close(); await gone(m); };
}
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
// The Close tabs button of an agent's card: the side panel asks the worker, by the agent's label. true once it is done.
const closeTabs = label => panel.evaluate(async label => {
  const status = await chrome.runtime.sendMessage({ sc: 'bridge' });
  return chrome.runtime.sendMessage({ sc: 'session-close', id: status.sessions.find(s => s.label === label)?.id });
}, label);
const backToNow = () => sw.evaluate(() => { if (globalThis.realNow) Date.now = globalThis.realNow; });

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/session-end' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
  user = await ctx.newPage();
  await user.goto(`${base}/item.html?i=User`);
  panel = await ctx.newPage();                         // the side panel, opened before any session, so that no agent adopts it
  await panel.goto(`chrome-extension://${EXT_ID}/sidepanel.html`);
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

test('a tab handed over with request_user stays, and its question goes with the agent', async tc => {
  await sw.evaluate(() => chrome.storage.local.set({ overlayIdle: 1000 }));       // the navigation's own ring stays for the idle time (a minute): here, 1 s
  tc.after(() => sw.evaluate(() => chrome.storage.local.remove('overlayIdle')));
  await sleep(150);
  const A = agent('Wrap Three');
  await A.call('navigate', { url: `${base}/login.html?w3` });
  const [t] = await tabIds(A);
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
  await until(async () => !(await ringOn()), 'the navigation\'s own ring to go: what is up in the tab after that is what request_user puts up');
  assert.match(text(await A.call('request_user', { reason: 'Sign in', timeout_s: 1 })), /Still waiting for the user/);     // the card is up, and nobody is waiting on it now
  assert.equal((await tab(t)).active, true, 'the tab came to the front');
  await user.bringToFront();
  const card = () => sw.evaluate(id => chrome.scripting.executeScript({ target: { tabId: id }, func: () => window.__sc.overlay.askRect('go') }).then(([r]) => r.result), t);
  assert.notDeepEqual(await card(), { x: 0, y: 0 }, 'the card is showing its button');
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

// What the user has done to a tab, or to the group it is in, says it is theirs. Closing is the exception, made only when nothing says so (see wrapUp).
test('a group the user renamed is theirs: its tabs stay, and so does its name', async () => {
  const A = agent('Wrap Name'), over = await marker('Wrap Name Clock');
  await A.call('navigate', { url: `${base}/form.html?n1` });
  await A.call('tabs_create', { url: `${base}/form.html?n2` });
  const [a, b] = await tabIds(A);
  const group = (await tab(a)).groupId;
  await sw.evaluate(g => chrome.tabGroups.update(g, { title: 'KEEP: my taxes', color: 'grey' }), group);
  A.close();
  await over();
  assert.ok(await tab(a) && await tab(b), 'both tabs are still open');
  assert.deepEqual((await state()).groups.filter(g => g.id === group).map(g => g.title), ['KEEP: my taxes'], 'and so is the group, with the name the user gave it');
  await sw.evaluate(ids => chrome.tabs.remove(ids), [a, b]);
});

test('a pinned tab stays, even one that was never in the group', async () => {
  const A = agent('Wrap Pin');
  const real = () => sw.evaluate(() => { chrome.tabs.group = globalThis.realGroup ?? chrome.tabs.group; });
  await sw.evaluate(() => { globalThis.realGroup = chrome.tabs.group; chrome.tabs.group = () => Promise.reject(new Error('Tabs cannot be edited right now (user may be dragging a tab).')); });
  try { await A.call('navigate', { url: `${base}/form.html?p1` }); } finally { await real(); }       // Chrome refused to group the first tab
  await A.call('tabs_create', { url: `${base}/form.html?p2` });
  const [a, b] = await tabIds(A);
  assert.equal((await tab(a)).groupId, -1, 'the first tab was not grouped');
  await sw.evaluate(id => chrome.tabs.update(id, { pinned: true }), a);
  A.close();
  await gone(b);
  assert.ok(await tab(a), 'the pinned tab is still open');
  await sw.evaluate(id => chrome.tabs.remove(id), a);
});

test('tabs the user has selected together are theirs: the one that is not in front stays too', async () => {
  const A = agent('Wrap Select'), over = await marker('Wrap Select Clock');
  await A.call('navigate', { url: `${base}/form.html?m1` });
  await A.call('tabs_create', { url: `${base}/form.html?m2` });
  const [a, b] = await tabIds(A);
  const [ta, tb] = [await tab(a), await tab(b)];
  await sw.evaluate(([w, i, j]) => chrome.tabs.highlight({ windowId: w, tabs: [j, i] }), [ta.windowId, ta.index, tb.index]);       // ctrl-click: b is in front, a is selected with it
  const now = await state();
  assert.deepEqual([now.tabs.find(t => t.id === a), now.tabs.find(t => t.id === b)].map(t => [t.active, t.highlighted]), [[false, true], [true, true]], 'a is selected, b is in front');
  A.close();
  await over();
  assert.ok(await tab(a) && await tab(b), 'both tabs are still open');
  await sw.evaluate(ids => chrome.tabs.remove(ids), [a, b]);
  await user.bringToFront();
});

test('a tab the user goes to while the session is being wrapped up stays, even if they have left it again by the time it is looked at', async () => {
  const A = agent('Wrap Stall');
  await A.call('navigate', { url: `${base}/form.html?s1`, foreground: true });        // opened in front: it stays, and its ungroup is what takes the time
  await A.call('tabs_create', { url: `${base}/form.html?s2` });
  const [a, b] = await tabIds(A);
  await user.bringToFront();
  await sw.evaluate(() => { globalThis.realUngroup ??= chrome.tabs.ungroup; chrome.tabs.ungroup = async (...x) => { await new Promise(r => setTimeout(r, 700)); return globalThis.realUngroup.apply(chrome.tabs, x); }; });
  try {
    A.close();
    await sleep(250);                                  // the worker is in the slow ungroup now
    await activate(b);                                 // the user clicks the tab that was about to be closed ...
    await sleep(100);
    await user.bringToFront();                         // ... and goes on to their own
    await until(async () => (await tab(a)).groupId === -1, 'the first tab to be ungrouped');
    await sleep(500);
    assert.ok(await tab(b), 'the tab the user went to is still open');
  } finally { await sw.evaluate(() => { chrome.tabs.ungroup = globalThis.realUngroup; }); }
  await sw.evaluate(ids => chrome.tabs.remove(ids), [a, b]);
});

// Chrome brings a tab that a page opened to the front for a moment, and the extension puts the user back where they were. That is not the user going there.
const popup = async (A, opener, what) => {
  const tree = text(await A.call('read_page', { tabId: opener, full: true }));
  const r = text(await A.call('computer', { tabId: opener, action: 'left_click', ref: tree.match(new RegExp(`(?:link|button) "${what}" \\[(ref_\\d+)\\]`))[1] }));
  return Number((r.match(/opened a new tab \(tabId=(\d+)\)/) ?? assert.fail(`no new tab after clicking "${what}": ${r}`))[1]);
};
const onUserTab = () => until(async () => /i=User/.test((await state()).tabs.find(t => t.active)?.url), 'the user to be back on their own tab');

test('a tab that a page opened closes with the session when the user never went to it: a link, and window.open', async () => {
  const A = agent('Wrap Pop'), over = await marker('Wrap Pop Clock');
  await A.call('navigate', { url: `${base}/popups.html?pop` });
  const [page] = await tabIds(A);
  await popup(A, page, 'Open a link tab');
  await popup(A, page, 'Open a window');
  await onUserTab();
  const mine = await tabIds(A);
  assert.equal(mine.length, 3, 'the agent\'s tab and the two it opened');
  A.close();
  await over();
  await gone(...mine);
});

test('a tab that a page opened stays when the user goes to it later', async () => {
  const A = agent('Wrap Pop Later'), over = await marker('Wrap Pop Later Clock');
  await A.call('navigate', { url: `${base}/popups.html?later` });
  const [page] = await tabIds(A);
  const link = await popup(A, page, 'Open a link tab');
  await onUserTab();
  await sleep(1300);                                   // the user, not Chrome
  await activate(link);
  await user.bringToFront();
  A.close();
  await over();
  await gone(page);
  assert.equal((await tab(link)).groupId, -1, 'the tab the user went to is ungrouped, and stays');
  await sw.evaluate(id => chrome.tabs.remove(id), link);
});

// Where the user was watching the agent's tab, a tab its page opens comes to the front as any link does, and nothing puts the user back: they have been there.
test('a tab that opened in front of a user who was watching the agent\'s tab is one they have been to: it stays when they leave it', async () => {
  const A = agent('Wrap Pop Watch'), over = await marker('Wrap Pop Watch Clock');
  await A.call('navigate', { url: `${base}/popups.html?watch`, foreground: true });        // the user is on the agent's tab
  const [page] = await tabIds(A);
  const link = await popup(A, page, 'Open a link tab');
  assert.equal((await tab(link)).active, true, 'the new tab is in front of them');
  await sleep(300);                                    // they read it ...
  await user.bringToFront();                           // ... and go back to their own
  A.close();
  await over();
  assert.ok(await tab(link), 'the tab they watched open is still there');
  assert.equal((await tab(link)).groupId, -1, 'and it is ungrouped, theirs');
  await sw.evaluate(ids => chrome.tabs.remove(ids), [page, link]);
});

// The agents are told to close their tabs when their task is done. A tab the user is using is not the agent's to close: it is handed over, not closed
// (the same rules as the end of a session, except that the agent opened it: here it asks for the close).
const KEPT = id => `Kept tab ${id}: the user is using it. It is no longer yours.`;
async function twoTabs(name) {
  const A = agent(name);
  await A.call('navigate', { url: `${base}/form.html?${name.replace(/\W/g, '')}a` });
  await A.call('tabs_create', { url: `${base}/form.html?${name.replace(/\W/g, '')}b` });
  const [a, b] = await tabIds(A);
  return { A, a, b };
}
async function handedOver(A, a, b) {
  assert.equal((await tab(a)).groupId, -1, 'the tab is out of the agent\'s group');
  assert.deepEqual(await tabIds(A), [b], 'and no longer in the session');
}

test('tabs_close keeps a tab the user is on, and says so in one line', async () => {
  const { A, a, b } = await twoTabs('Close On');
  await activate(a);
  assert.equal(text(await A.call('tabs_close', { tabId: a })), KEPT(a));
  assert.ok(await tab(a), 'it is still open');
  await handedOver(A, a, b);
  await sw.evaluate(ids => chrome.tabs.remove(ids), [a, b]);
  await user.bringToFront();
});

test('tabs_close keeps a tab the user has been to', async () => {
  const { A, a, b } = await twoTabs('Close Visited');
  await activate(a);
  await user.bringToFront();                           // they went there, and left
  assert.equal(text(await A.call('tabs_close', { tabId: a })), KEPT(a));
  assert.ok(await tab(a));
  await handedOver(A, a, b);
  await sw.evaluate(ids => chrome.tabs.remove(ids), [a, b]);
});

test('tabs_close keeps a tab the user pinned', async () => {
  const { A, a, b } = await twoTabs('Close Pinned');
  await sw.evaluate(id => chrome.tabs.update(id, { pinned: true }), a);
  assert.equal(text(await A.call('tabs_close', { tabId: a })), KEPT(a));
  assert.equal((await tab(a))?.pinned, true, 'it is still open, and pinned');
  await handedOver(A, a, b);
  await sw.evaluate(ids => chrome.tabs.remove(ids), [a, b]);
});

test('tabs_close keeps a tab the user selected with others', async () => {
  const { A, a, b } = await twoTabs('Close Selected');
  const [ta, tb] = [await tab(a), await tab(b)];
  await sw.evaluate(([w, i, j]) => chrome.tabs.highlight({ windowId: w, tabs: [j, i] }), [ta.windowId, ta.index, tb.index]);      // b in front, a selected with it
  assert.equal(text(await A.call('tabs_close', { tabId: a })), KEPT(a));
  assert.ok(await tab(a));
  await handedOver(A, a, b);
  await sw.evaluate(ids => chrome.tabs.remove(ids), [a, b]);
  await user.bringToFront();
});

test('tabs_close keeps a tab of a group the user renamed, and leaves the group whole', async () => {
  const { A, a, b } = await twoTabs('Close Renamed');
  const group = (await tab(a)).groupId;
  await sw.evaluate(g => chrome.tabGroups.update(g, { title: 'KEEP: my taxes' }), group);
  assert.equal(text(await A.call('tabs_close', { tabId: b })), KEPT(b));
  assert.equal((await tab(b)).groupId, group, 'it is still in the group the user named');
  assert.deepEqual(await tabIds(A), [a], 'but it is not the agent\'s any more');
  await sw.evaluate(ids => chrome.tabs.remove(ids), [a, b]);
});

test('tabs_close closes a tab that is the agent\'s alone, as it always did', async () => {
  const { A, a, b } = await twoTabs('Close Plain');
  assert.equal(text(await A.call('tabs_close', { tabId: b })), `Closed tabId=${b}. Current tab: ${a}`);
  await gone(b);
  assert.ok(await tab(a), 'the other tab is untouched');
  A.close();
  await gone(a);
});

test('tabs_close closes a tab that Chrome would not put in the group: it is the agent\'s, nobody has touched it', async () => {
  const A = agent('Close Ungrouped');
  await sw.evaluate(() => { globalThis.realGroup = chrome.tabs.group; chrome.tabs.group = () => Promise.reject(new Error('Tabs cannot be edited right now (user may be dragging a tab).')); });
  try { await A.call('navigate', { url: `${base}/form.html?CloseUngrouped` }); } finally { await sw.evaluate(() => { chrome.tabs.group = globalThis.realGroup; }); }
  const [a] = await tabIds(A);
  assert.equal((await tab(a)).groupId, -1, 'the tab was not grouped');
  assert.match(text(await A.call('tabs_close', { tabId: a })), /^Closed tabId=/);
  await gone(a);
});

test('tabs_close with no tabId closes a tab that Chrome would not put in the group, and one that is still in it, like the same call with a tabId', async () => {
  const A = agent('Close All Ungrouped');
  await sw.evaluate(() => { globalThis.realGroup = chrome.tabs.group; chrome.tabs.group = () => Promise.reject(new Error('Tabs cannot be edited right now (user may be dragging a tab).')); });
  try { await A.call('navigate', { url: `${base}/form.html?CloseAllUngrouped` }); } finally { await sw.evaluate(() => { chrome.tabs.group = globalThis.realGroup; }); }
  await A.call('tabs_create', { url: `${base}/form.html?CloseAllUngroupedB` });
  const [a, b] = await tabIds(A);
  assert.equal((await tab(a)).groupId, -1, 'the first tab was not grouped');
  assert.notEqual((await tab(b)).groupId, -1, 'the second is');
  assert.equal(text(await A.call('tabs_close', {})), `Closed tabId=${a}, tabId=${b}. Current tab: none`);
  await gone(a, b);
  assert.deepEqual(await tabIds(A), []);
});

test('tabs_close with no tabId leaves a tab that waits for the user (request_user), and says so, and does not let go of it', async () => {
  const { A, a, b } = await twoTabs('Close All Asking');
  const asking = A.call('request_user', { reason: 'Sign in', tabId: a, timeout_s: 2 }).then(() => 'answered', e => e.message);
  await until(() => panel.evaluate(async () => (await chrome.runtime.sendMessage({ sc: 'bridge' })).sessions.find(s => s.label === 'Close All Asking')?.waitTab), 'the question to be asked');
  assert.equal(text(await A.call('tabs_close', {})), `Closed tabId=${b}. Current tab: ${a}\nTab ${a} is not closed: it is waiting for the user (request_user).`);
  await gone(b);
  assert.ok(await tab(a), 'the tab that waits is still open');
  assert.deepEqual(await tabIds(A), [a], 'and still the agent\'s: the user has not answered');
  await asking;
  await A.call('request_user', { tabId: a, user_done: true }).catch(() => {});
  await sw.evaluate(ids => chrome.tabs.remove(ids), [a]);
  await user.bringToFront();
});

// A weak model could not close "its tab": no reply ever said which tab it was, and tabs_close wanted the number (6.5% of the calls of the real-site benchmark went on that).
test('the first reply that uses a tab says which tab it is, once for each tab', async () => {
  const A = agent('Tab Said');
  const first = text(await A.call('navigate', { url: `${base}/form.html?TabSaid` }));
  const [a] = await tabIds(A);
  assert.match(first.split('\n')[0], new RegExp(`^Navigated\\. .* — \\S+ \\(tabId=${a}\\)$`));
  assert.doesNotMatch(text(await A.call('read_page', {})).split('\n')[0], /tabId=/, 'said once');
  assert.doesNotMatch(text(await A.call('navigate', { url: `${base}/list.html?TabSaid` })).split('\n')[0], /tabId=/);
  const B = agent('Tab Said First Shot');                                // a session whose first call is not a navigate: a tab is opened for it
  const read = text(await B.call('computer', { action: 'screenshot' }));
  const [b] = await tabIds(B);
  assert.match(read.split('\n')[0], new RegExp(`\\(tabId=${b}\\)$`));
  A.close(); B.close();
  await gone(a, b);
});

test('tabs_close with no tabId closes every tab the session opened and says which; with none open it says so', async () => {
  const A = agent('Close All');
  await A.call('navigate', { url: `${base}/form.html?CloseAll` });
  await A.call('tabs_create', { url: `${base}/form.html?CloseAllB` });
  await A.call('tabs_create', { url: `${base}/form.html?CloseAllC` });
  const ids = await tabIds(A);
  assert.equal(ids.length, 3);
  assert.equal(text(await A.call('tabs_close', {})), `Closed ${ids.map(id => `tabId=${id}`).join(', ')}. Current tab: none`);
  await gone(...ids);
  assert.deepEqual(await tabIds(A), []);
  assert.equal(text(await A.call('tabs_close', {})), 'No tabs to close: this session has none open.');
});

test('tabs_close with no tabId keeps a tab the user is on, as with a tabId, and says so', async () => {
  const { A, a, b } = await twoTabs('Close All User');
  await activate(a);
  assert.equal(text(await A.call('tabs_close', {})), `Closed tabId=${b}. Current tab: none\n${KEPT(a)}`);
  await gone(b);
  assert.ok(await tab(a), 'the tab the user is on is still open');
  assert.equal((await tab(a)).groupId, -1, 'and it is theirs: out of the agent\'s group');
  assert.deepEqual(await tabIds(A), []);
  await sw.evaluate(ids => chrome.tabs.remove(ids), [a]);
  await user.bringToFront();
});

// A tab that closes while a call is working on it (the user closed it, or pressed Close tabs) used to fail the call with Chrome's own text.
test('a call that is working on a tab when Close tabs closes it fails with a sentence, not Chrome\'s "No tab with id"', async () => {
  const A = agent('Wrap Midcall');
  await A.call('navigate', { url: `${base}/long.html?mid` });
  const [t] = await tabIds(A);
  const call = A.call('computer', { action: 'scroll', scroll_direction: 'down', to_text: 'a phrase that is not in the page', tabId: t }).then(() => 'it returned', e => e.message);
  await sleep(800);                                    // it is searching the page, screen by screen
  assert.equal(await closeTabs('Wrap Midcall'), true);
  const said = await call;
  assert.match(said, /was closed/, said);
  assert.doesNotMatch(said, /No tab with id/, said);
  await gone(t);
});

// What the browser says of a tab that closed under a call depends on the moment it closed: "No tab with id: N", "Frame with ID 0 was removed.", "No tab with
// given id N.", "Detached while handling command." (all four seen, from closing a tab at random moments of nine kinds of call). The call says what happened.
test('a call whose tab closed under it says so, whatever words the browser used', async () => {
  const A = agent('Wrap Midwords');
  await A.call('navigate', { url: `${base}/form.html?midwords` });
  const [t] = await tabIds(A);
  await sw.evaluate(() => {                            // the page call of read_page: the tab goes, and the browser says what it said of a script that was in it
    globalThis.realExec = chrome.scripting.executeScript;
    chrome.scripting.executeScript = async o => {
      if (o.args?.[0] !== 'readPage') return globalThis.realExec.call(chrome.scripting, o);
      await chrome.tabs.remove(o.target.tabId);
      throw new Error('Frame with ID 0 was removed.');
    };
  });
  try {
    const said = await A.call('read_page', { tabId: t, full: true }).then(() => 'it returned', e => e.message);
    assert.match(said, new RegExp(`^tab ${t} was closed while this call was running`), said);
  } finally { await sw.evaluate(() => { chrome.scripting.executeScript = globalThis.realExec; }); }
  await gone(t);
});

// A tab the agent has just made is, for a second, one that "appeared" and might be nobody's: a tab that is in an agent's group and in no session is put out of it.
// Close tabs makes the tabs of a session nobody's, so a tab it let go of in that second was put out of the group the user had named.
test('Close tabs just after a tab was made leaves it in the group the user renamed', async () => {
  const A = agent('Wrap Fresh');
  await A.call('navigate', { url: `${base}/form.html?fresh1` });
  await A.call('tabs_create', { url: `${base}/form.html?fresh2` });
  const [a, b] = await tabIds(A);
  const group = (await tab(a)).groupId;
  await sw.evaluate(g => chrome.tabGroups.update(g, { title: 'KEEP: fresh' }), group);
  assert.equal(await closeTabs('Wrap Fresh'), true);
  await sleep(600);
  assert.deepEqual([(await tab(a)).groupId, (await tab(b)).groupId], [group, group], 'both tabs are still in the group the user named');
  await sw.evaluate(ids => chrome.tabs.remove(ids), [a, b]);
});

// Chrome stops a service worker now and then, and the sessions of the one that goes are gone with it: the host, and with it every client's connection,
// is the worker's own. What those sessions opened is still in the browser, so the next worker finds it where the last one wrote it down
// (chrome.storage.session) and cleans up by the same rules. A named session (the CLI's) is not over: its client comes back by name.
async function restartWorker() {
  await sw.evaluate(() => { globalThis.generation = 'the first worker'; });
  const page = await ctx.newPage(), cdp = await ctx.newCDPSession(page);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await page.close();
  await sleep(500);
  const wake = await ctx.newPage();                    // an event the worker listens for starts it again
  await wake.close();
  sw = await until(async () => { for (const w of ctx.serviceWorkers()) if (await w.evaluate(() => globalThis.generation === undefined).catch(() => false)) return w; }, 'a new worker', 15000);
}

test('a worker that starts over cleans up what the one before it left, by the same rules, and leaves a named session alone', async () => {
  const A = agent('Wrap Restart'), N = agent('Wrap Restart Cli', 'wrap-restart-cli');
  await A.call('navigate', { url: `${base}/form.html?x1` });
  await A.call('tabs_create', { url: `${base}/form.html?x2` });
  await A.call('tabs_create', { url: `${base}/form.html?x3` });
  await N.call('navigate', { url: `${base}/form.html?x4` });
  const [a, b, c] = await tabIds(A), [n] = await tabIds(N);
  await activate(b);                                   // the user goes to the second tab, and back to their own
  await user.bringToFront();
  await sleep(700);                                    // (what the worker knows is written to storage a moment after it changes)
  await restartWorker();
  await gone(a, c);
  assert.ok(await tab(b) && await tab(n), 'the tab the user went to stays, and so does the named session\'s');
  assert.equal((await tab(b)).groupId, -1, 'the tab the user went to is ungrouped');
  assert.notEqual((await tab(n)).groupId, -1, 'the named session\'s tab is not touched');
  await sw.evaluate(ids => chrome.tabs.remove(ids), [b, n]);
  await user.bringToFront();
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

// The side panel's own agent, over its port, from a page of the extension (one call at a time).
const asPanel = (page, id, tabId, args) => page.evaluate(([id, tabId, args]) => new Promise(res => {
  const port = window.sc ??= chrome.runtime.connect({ name: 'panel' });
  port.onMessage.addListener(m => { if (m.id === id) res(m.result ?? m.error); });
  port.postMessage({ id, tool: 'computer', args, tabId, label: 'Test model' });
}), [id, tabId, args]);

test("when the side panel's run is over the tab is the user's again (no debugger, no agent group, not the panel's), and the next message takes it again", async t => {
  const page = await ctx.newPage(), side = await ctx.newPage();
  t.after(async () => { await side.close(); await page.close(); await user.bringToFront(); });
  await page.goto(`${base}/popups.html?run`);
  const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, `${base}/popups.html?run`);
  await side.goto(`chrome-extension://${EXT_ID}/welcome.html`);
  await page.bringToFront();
  // Whether the extension's debugger is on the tab: a command goes through only then (getTargets says "attached" for Playwright's own connection too).
  const attached = () => sw.evaluate(id => chrome.debugger.sendCommand({ tabId: id }, 'Runtime.evaluate', { expression: '1' }).then(() => true, () => false), tabId);
  const card = async () => (await side.evaluate(() => chrome.runtime.sendMessage({ sc: 'bridge' }))).sessions.find(x => x.panel);
  const ended = () => side.evaluate(tabId => window.sc.postMessage({ ended: true, tabId }), tabId);

  assert.match(await asPanel(side, 1, tabId, { action: 'key', text: 'Tab' }), /Pressed Tab/);
  assert.deepEqual([await attached(), (await tab(tabId)).groupId !== -1], [true, true], 'while the run goes on');
  await ended();
  await until(async () => !(await attached()) && (await tab(tabId)).groupId === -1, 'the debugger and the group to be gone');
  assert.deepEqual((await card()).tabs.map(x => x.id), [tabId], 'its card still says where it worked');
  await page.click('a');                                    // the user opens a link of the page in a new tab: it is theirs
  const opened = await until(async () => (await state()).tabs.find(x => x.url.includes('item.html?i=Link')), 'the new tab');
  await sleep(500);
  assert.equal((await tab(opened.id)).groupId, -1, 'not put in the agent\'s group');
  await sw.evaluate(id => chrome.tabs.remove(id), opened.id);

  await page.bringToFront();
  assert.match(await asPanel(side, 2, tabId, { action: 'key', text: 'Tab' }), /Pressed Tab/);
  assert.notEqual((await tab(tabId)).groupId, -1, 'taken again');

  // Paused by the user: the debugger goes all the same, and the tab stays the panel's, so that the Resume button of the pill on the page still finds its agent.
  await side.evaluate(() => chrome.runtime.sendMessage({ sc: 'session-pause', id: 'panel', pause: true }));
  await ended();
  await until(async () => !(await attached()) && (await tab(tabId)).groupId === -1, 'the debugger and the group to be gone');
  await sw.evaluate(id => chrome.scripting.executeScript({ target: { tabId: id }, func: () => { chrome.runtime.sendMessage({ sc: 'user-pause', pause: false }); } }), tabId);
  await until(async () => (await card()).paused === false, 'resumed from the page');
});

test('an answer on a card that no agent waits for any more (the worker restarted and forgot it) is not taken as heard: the card says to tell the agent', async t => {
  const A = agent('Forgotten', 'forgotten-cli');            // a named one: what a restarted worker leaves alone, card and all
  await A.call('navigate', { url: `${base}/form.html?forgotten` });
  const [tabId] = await tabIds(A);
  const page = ctx.pages().find(p => p.url().includes('form.html?forgotten'));
  t.after(async () => { await page.close(); await user.bringToFront(); });
  await A.call('request_user', { reason: 'Sign in', timeout_s: 1 });
  await restartWorker();
  const inTab = func => sw.evaluate(([id, src]) => chrome.scripting.executeScript({ target: { tabId: id }, func: src === 'rect' ? () => window.__sc.overlay.askRect('go') : () => {
    for (const host of document.documentElement.children) { const ask = chrome.dom.openOrClosedShadowRoot(host)?.querySelector('.ask'); if (ask) return `${ask.className}: ${ask.textContent}`; }
  } }), [tabId, func]).then(r => r[0].result);
  const at = await inTab('rect');
  await page.mouse.click(at.x, at.y);                       // the user presses Done
  await until(async () => (await inTab('card'))?.includes('told'), 'the card to say that the agent is to be told');
  assert.match(await inTab('card'), /stopped waiting/);
});

// The hosts this test's browser has running (their sockets are in this test's SC_HOME).
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const hosts = () => fs.readdirSync(`${SC_HOME}/run`).filter(f => f.endsWith('.sock')).map(f => Number(f.split('.')[0])).filter(alive);
async function newHost() {
  const [was] = await until(() => hosts().length && hosts(), 'a host', 15000);
  process.kill(was);                                        // started by this test's browser, in this test's SC_HOME
  await until(() => hosts().some(p => p !== was), 'Chrome to start a new host', 15000);
}

test('a call that was still running when the bridge went is not answered into the next host, which counts its calls from 1 again: another agent would get its answer', async () => {
  await newHost();                                          // (one of its own, so that both count from 1)
  const A = agent('Left behind');
  await A.call('tabs_context', {});                         // call 1 of this host
  const running = A.call('browser_batch', { actions: [{ tool: 'computer', args: { action: 'wait', duration: 5 } }] }).catch(e => e.message);     // call 2, still running
  await sleep(500);
  await newHost();
  const B = agent('Newcomer');
  await B.call('tabs_context', {});                         // call 1 of the next host
  const out = text(await B.call('computer', { action: 'wait', duration: 3 }));                  // call 2: it is still waiting when A's call ends
  assert.match(out, /^Waited\./, 'B gets its own answer');
  assert.doesNotMatch(out, /computer wait/);
  await running;
});

// Last: it takes the bridge's registration away.
test('with no host to start, the worker does not try every 2 s for ever: it leaves it to the heartbeat, and to a page that shows the status', async () => {
  const manifest = path.join(profileDir('.profiles/session-end'), 'NativeMessagingHosts/com.superficialcontrol.bridge.json');
  const saved = fs.readFileSync(manifest);
  await panel.close();                                      // (the side panel shows the status)
  for (const p of ctx.pages().filter(p => p.url().startsWith('chrome-extension://'))) await p.close();
  await sw.evaluate(() => { const real = globalThis.realConnect = chrome.runtime.connectNative; globalThis.connects = 0; chrome.runtime.connectNative = function (...a) { globalThis.connects++; return real.apply(this, a); }; });
  const tries = () => sw.evaluate(() => globalThis.connects);
  try {
    fs.rmSync(manifest);
    for (const host of hosts()) process.kill(host);         // the host that had said hello goes: one try 2 s on
    await until(async () => await tries() >= 1, 'a try after the host that had greeted', 6000);
    await sleep(5000);
    assert.ok(await tries() <= 2, `${await tries()} tries in 5 s (the heartbeat may come once)`);
    const page = await ctx.newPage();
    await page.goto(`chrome-extension://${EXT_ID}/welcome.html`);      // it keeps a "status" port open
    const before = await tries();
    await until(async () => await tries() >= before + 2, 'two more tries, one every 2 s while a page shows the status', 5000);
    fs.writeFileSync(manifest, saved);                      // the setup has run
    await until(async () => (await page.evaluate(() => chrome.runtime.sendMessage({ sc: 'bridge' }))).connected, 'the page to see the bridge', 6000);
    await page.close();
  } finally {
    fs.writeFileSync(manifest, saved);
    await sw.evaluate(() => { chrome.runtime.connectNative = globalThis.realConnect; });
  }
});
