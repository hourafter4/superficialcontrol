// Tab groups: named after the harness and its task, placed at the left once, and kept free of other tabs.
import os from 'node:os';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-groups`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, sw, srv, base, A, B;
const clients = [];
const client = name => { const c = new BrowserClient(name); clients.push(c); return c; };
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tabIds = async c => [...text(await c.call('tabs_context', {})).matchAll(/tabId=(\d+)/g)].map(m => Number(m[1]));
const tab = id => sw.evaluate(i => chrome.tabs.get(i), id);
// The tab group a client's tabs are in (asserts they are all in one).
async function groupOf(c) {
  const ids = new Set((await Promise.all((await tabIds(c)).map(tab))).map(t => t.groupId));
  assert.equal(ids.size, 1, 'one group per agent');
  assert.notEqual([...ids][0], -1, 'the agent\'s tabs are grouped');
  return sw.evaluate(g => chrome.tabGroups.get(g), [...ids][0]);
}
const title = async c => (await groupOf(c)).title;
// The window's tab strip, left to right: group titles, 'pinned' or '-'.
const strip = () => sw.evaluate(async () => {
  const names = new Map((await chrome.tabGroups.query({})).map(g => [g.id, g.title]));
  return (await chrome.tabs.query({})).sort((a, b) => a.index - b.index).map(t => t.pinned ? 'pinned' : names.get(t.groupId) ?? '-');
});

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/groups' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
  await sw.evaluate(async u => { await chrome.tabs.create({ url: u, pinned: true, active: false }); }, `${base}/list.html`);
  A = client('Claude Code');
  B = client('Claude Code');
});
after(async () => { for (const c of clients) c.close(); await ctx?.close(); srv?.close(); });

test('a new group starts at the left, after pinned tabs and without splitting another agent\'s group', async () => {
  await A.call('navigate', { url: `${base}/form.html` });
  assert.deepEqual((await strip()).slice(0, 2), ['pinned', 'Claude Code']);
  await A.call('tabs_create', { url: `${base}/list.html` });
  const C = client('Codex');
  await C.call('navigate', { url: `${base}/form.html` });
  assert.deepEqual((await strip()).slice(0, 4), ['pinned', 'Codex', 'Claude Code', 'Claude Code']);
});

test('moving a group by hand is not undone by the agent\'s next actions', async () => {
  const { id } = await groupOf(A);
  await sw.evaluate(g => chrome.tabGroups.move(g, { index: -1 }), id);
  await A.call('tabs_create', { url: `${base}/item.html?i=Moved` });
  await A.call('navigate', { url: `${base}/form.html` });
  const s = await strip();
  assert.deepEqual(s.slice(-3), ['Claude Code', 'Claude Code', 'Claude Code']);
  assert.equal(s.indexOf('Claude Code'), s.length - 3);
});

test('the title follows the task, also from inside a batch, and is cleaned and capped', async () => {
  await A.call('navigate', { url: `${base}/form.html`, task: '  Compare\n desks ', model: 'claude-opus-5-5' });
  assert.equal(await title(A), 'Claude Code · Compare desks');
  await A.call('read_page', {});
  assert.equal(await title(A), 'Claude Code · Compare desks');
  await A.call('browser_batch', { actions: [{ tool: 'navigate', args: { url: `${base}/list.html`, task: 'x'.repeat(300) } }] });
  assert.equal(await title(A), `Claude Code · ${'x'.repeat(40)}`);
  await A.call('navigate', { url: `${base}/form.html`, task: 'Compare desks' });
});

test('agents that would look the same are numbered, and keep their number', async () => {
  await B.call('navigate', { url: `${base}/form.html`, task: 'Compare desks' });
  assert.equal(await title(B), 'Claude Code · Compare desks 2');
  const C = client('Claude Code');
  await C.call('tabs_create', { url: `${base}/form.html`, task: 'Compare desks' });
  assert.equal(await title(C), 'Claude Code · Compare desks 3');
  await A.call('navigate', { url: `${base}/form.html`, task: 'Book a hotel' });
  await B.call('navigate', { url: `${base}/form.html` });
  assert.deepEqual([await title(A), await title(B)], ['Claude Code · Book a hotel', 'Claude Code · Compare desks 2']);
});

test('parallel first calls share one group, and closing every tab doesn\'t leave the next one ungrouped', async () => {
  const C = client('Cursor');
  await C.call('tabs_context', {});
  await Promise.all([C.call('tabs_create', { url: `${base}/form.html` }), C.call('tabs_create', { url: `${base}/list.html` })]);
  assert.equal(await title(C), 'Cursor');
  for (const tabId of await tabIds(C)) await C.call('tabs_close', { tabId });
  await C.call('tabs_create', { url: `${base}/form.html` });
  assert.equal(await title(C), 'Cursor');
});

test('a tab opened inside the group by someone else is moved out; the agent\'s own tabs stay', async () => {
  const D = client('OpenCode');
  await D.call('navigate', { url: `${base}/form.html` });
  await D.call('tabs_create', { url: `${base}/list.html` });
  const { id: groupId } = await groupOf(D);
  const [first] = await tabIds(D);
  // Between two grouped tabs, the way Chrome opens links and "New tab to the right".
  const outside = await sw.evaluate(async ([opener, url]) => {
    const { index } = await chrome.tabs.get(opener);
    return (await chrome.tabs.create({ url, openerTabId: opener, index: index + 1, active: false })).id;
  }, [first, `${base}/item.html?i=Between`]);
  // Grouped just after creation instead.
  const late = await sw.evaluate(async ([url, groupId]) => {
    const t = await chrome.tabs.create({ url, active: false });
    await new Promise(r => setTimeout(r, 150));
    await chrome.tabs.group({ tabIds: [t.id], groupId });
    return t.id;
  }, [`${base}/item.html?i=Late`, groupId]);
  await sleep(500);
  assert.equal((await tab(outside)).groupId, -1);
  assert.equal((await tab(late)).groupId, -1);

  await D.call('navigate', { url: `${base}/form.html?popup` });
  const page = ctx.pages().find(p => p.url().includes('form.html?popup'));
  await page.evaluate(u => { window.open(u); }, `${base}/item.html?i=Popup`);
  await sleep(1500);
  assert.equal((await tabIds(D)).length, 3);
  assert.equal((await groupOf(D)).id, groupId, 'own tabs and the page\'s popup are all still in the group');

  // A tab the user drags in later stays, and is still off limits to the agent.
  await sleep(1000);
  await sw.evaluate(([id, groupId]) => chrome.tabs.group({ tabIds: [id], groupId }), [outside, groupId]);
  await sleep(400);
  assert.equal((await tab(outside)).groupId, groupId);
  await assert.rejects(D.call('read_page', { tabId: outside }), /not in this session/);
});

test('the group is made in the tab\'s own window when a popup window is in front', async () => {
  const popup = await sw.evaluate(async () => (await chrome.windows.create({ url: 'about:blank', type: 'popup', focused: true })).id);
  const E = client('Gemini CLI');
  await E.call('navigate', { url: `${base}/form.html` });
  assert.equal(await title(E), 'Gemini CLI');
  await sw.evaluate(id => chrome.windows.remove(id), popup);
});
