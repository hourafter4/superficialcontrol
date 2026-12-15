// Agent tabs open in the background unless the agent asks for the front; tabs its page opens join its group
// without pulling the user away from the tab they are on.
import os from 'node:os';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-background-tabs`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, sw, srv, base, user;
const clients = [];
const text = c => c.map(x => x.text || '').join('');
const agent = name => { const c = new BrowserClient(name); clients.push(c); return c; };
const front = () => sw.evaluate(async () => { return (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]; }).then(t => t.pendingUrl || t.url);
const current = async c => Number(text(await c.call('tabs_context', {})).match(/\* tabId=(\d+)/)[1]);

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/background-tabs' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await new Promise(r => setTimeout(r, 100));
  user = await ctx.newPage();
  await user.goto(`${base}/item.html?i=User`);
  await user.bringToFront();
});
after(async () => { for (const c of clients) c.close(); await ctx?.close(); srv?.close(); });

test('an agent\'s first navigate opens its tab in the background, in its group', async () => {
  const A = agent('Bg One');
  assert.match(text(await A.call('navigate', { url: `${base}/form.html?bg` })), /Navigated\./);
  assert.match(await front(), /i=User/);
  const id = await current(A);
  const t = await sw.evaluate(i => chrome.tabs.get(i), id);
  assert.equal(t.active, false);
  assert.notEqual(t.groupId, -1, 'in a tab group');
});

test('tabs_create opens in the background too; foreground: true brings it to the front', async () => {
  const A = agent('Bg Two');
  await A.call('tabs_create', { url: `${base}/item.html?i=Back` });
  assert.match(await front(), /i=User/);
  await A.call('tabs_create', { url: `${base}/item.html?i=Front`, foreground: true });
  assert.match(await front(), /i=Front/);
  await user.bringToFront();
});

test('navigate with foreground: true on first use opens the tab in front', async () => {
  const A = agent('Bg Three');
  await A.call('navigate', { url: `${base}/item.html?i=FirstFront`, foreground: true });
  assert.match(await front(), /i=FirstFront/);
  await user.bringToFront();
});

test('a link that opens a new tab joins the agent\'s group and leaves the user on their tab', async () => {
  const A = agent('Bg Four');
  await A.call('navigate', { url: `${base}/extras.html` });
  assert.match(await front(), /i=User/);
  const tree = text(await A.call('read_page', {}));
  const ref = tree.match(/link "Open Anvil in new tab" \[(ref_\d+)\]/)[1];
  const r = text(await A.call('computer', { action: 'left_click', ref }));
  const newId = Number(r.match(/opened a new tab \(tabId=(\d+)\)/)[1]);
  assert.equal(await current(A), newId, 'the new tab is the session\'s current tab');
  const [opened, opener] = await sw.evaluate(async ([n, o]) => [await chrome.tabs.get(n), await chrome.tabs.get(o)],
    [newId, Number(text(await A.call('tabs_context', {})).match(/ tabId=(\d+) .*extras\.html/)[1])]);
  assert.equal(opened.groupId, opener.groupId, 'same group as the agent\'s tab');
  assert.notEqual(opened.groupId, -1);
  assert.match(await front(), /i=User/, 'the user stays on their tab');
});

test('a link opened from an agent tab the user is watching comes to the front as usual', async () => {
  const A = agent('Bg Five');
  await A.call('navigate', { url: `${base}/extras.html`, foreground: true });
  const tree = text(await A.call('read_page', {}));
  const ref = tree.match(/link "Open Anvil in new tab" \[(ref_\d+)\]/)[1];
  const r = text(await A.call('computer', { action: 'left_click', ref }));
  const newId = Number(r.match(/opened a new tab \(tabId=(\d+)\)/)[1]);
  assert.equal(await sw.evaluate(async i => (await chrome.tabs.get(i)).active, newId), true);
  await user.bringToFront();
});

// A Chrome with no normal window (the user closed the last one, and the app is still up): chrome.tabs.create would open a window of its own accord,
// and may bring it to the front. The agent's tab is then given a window on purpose, unfocused unless the agent asked for the front. This browser
// has windows, so the worker is told it has none; tabs.create is made to fail, so a tab made that way shows.
test('with no normal window an agent\'s tab is made through windows.create: unfocused in the background, focused for the front', async () => {
  await sw.evaluate(() => {
    const w = chrome.windows, t = chrome.tabs, { getAll, create } = w, tabsCreate = t.create;
    globalThis.__made = [];
    globalThis.__restore = () => { w.getAll = getAll; w.create = create; t.create = tabsCreate; };
    w.getAll = function (q) { return q?.windowTypes?.join() === 'normal' ? Promise.resolve([]) : getAll.call(this, q); };
    w.create = function (o) { __made.push(o); return create.call(this, o); };
    t.create = () => Promise.reject(new Error('tabs.create with no window to put the tab in'));
  });
  try {
    const A = agent('Bg Six'), B = agent('Bg Seven');             // two sessions, so that each has a group, and a window, of its own
    const back = `${base}/item.html?i=NoWindowBack`, up = `${base}/item.html?i=NoWindowFront`;
    const backId = Number(text(await A.call('tabs_create', { url: back })).match(/tabId=(\d+)/)[1]);
    assert.match(await front(), /i=User/, 'the user stays on their tab');
    const upId = Number(text(await B.call('tabs_create', { url: up, foreground: true })).match(/tabId=(\d+)/)[1]);
    assert.match(await front(), /i=NoWindowFront/);
    assert.deepEqual(await sw.evaluate(() => __made), [{ url: back, focused: false }, { url: up, focused: true }]);
    // Each is its session's tab, in its group, alone in a window that is not the user's.
    assert.match(text(await A.call('tabs_context', {})), new RegExp(`\\* tabId=${backId} [^\\n]*i=NoWindowBack`));
    assert.match(text(await B.call('tabs_context', {})), new RegExp(`\\* tabId=${upId} [^\\n]*i=NoWindowFront`));
    const { tabs, userWindow } = await sw.evaluate(async ids => ({
      tabs: (await Promise.all(ids.map(i => chrome.tabs.get(i)))).map(t => ({ window: t.windowId, grouped: t.groupId !== -1 })),
      userWindow: (await chrome.tabs.query({ url: '*://*/*i=User*' }))[0].windowId,
    }), [backId, upId]);
    assert.deepEqual(tabs.map(t => t.grouped), [true, true]);
    assert.equal(new Set([...tabs.map(t => t.window), userWindow]).size, 3);
  } finally {
    await sw.evaluate(() => __restore());
    await user.bringToFront();
  }
});
