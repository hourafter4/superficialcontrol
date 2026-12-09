// Service worker: sessions, tab ownership, and the two ways in —
// the native bridge (external harnesses via MCP/CLI) and the side panel (built-in agent).
import { tools, notes, note } from './tools.js';

const HOST = 'com.superficialcontrol.bridge';
const COLORS = [['#ff7a3d', 'orange'], ['#3d8bff', 'blue'], ['#22b573', 'green'], ['#b04dff', 'purple'], ['#e0457b', 'pink']];
const sessions = new Map();   // id -> { id, label, color, groupColor, tabs:Set, tabId }
let colorIdx = 0;

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

function session(id, label) {
  let s = sessions.get(id);
  if (!s) {
    const [color, groupColor] = COLORS[colorIdx++ % COLORS.length];
    s = { id, label: label || id, color, groupColor, tabs: new Set(), tabId: null };
    sessions.set(id, s);
  }
  return s;
}

// Links with target=_blank and window.open() land in the opener's session and become its current tab.
chrome.tabs.onCreated.addListener(async tab => {
  if (tab.openerTabId == null) return;
  for (const s of sessions.values()) {
    if (!s.tabs.has(tab.openerTabId)) continue;
    await adopt(s, tab.id);
    note(tab.openerTabId, `The page opened a new tab (tabId=${tab.id}); it is now this session's current tab.`);
    return;
  }
});

chrome.tabs.onRemoved.addListener(tabId => {
  for (const s of sessions.values()) {
    s.tabs.delete(tabId);
    if (s.tabId === tabId) s.tabId = [...s.tabs].pop() ?? null;
  }
});

async function adopt(s, tabId) {
  s.tabs.add(tabId);
  s.tabId = tabId;
  try {
    const groupId = await chrome.tabs.group({ tabIds: [tabId], ...(s.groupId ? { groupId: s.groupId } : {}) });
    s.groupId = groupId;
    await chrome.tabGroups.update(groupId, { title: s.label, color: s.groupColor });
  } catch { s.groupId = undefined; }
}

async function newTab(s, url = 'about:blank') {
  const t = await chrome.tabs.create({ url, active: true });
  await adopt(s, t.id);
  return t.id;
}

// Each harness session only touches tabs it created or was handed. Unknown tabIds are refused.
async function resolveTab(s, args) {
  if (args.tabId != null) {
    if (!s.tabs.has(args.tabId)) throw new Error(`tab ${args.tabId} is not in this session; call tabs_context`);
    s.tabId = args.tabId;
    return args.tabId;
  }
  if (s.tabId != null) return s.tabId;
  return newTab(s);
}

async function dispatch(s, name, args = {}) {
  if (name === 'tabs_context') {
    const list = await Promise.all([...s.tabs].map(id => chrome.tabs.get(id).then(t =>
      `${t.id === s.tabId ? '* ' : '  '}tabId=${t.id} ${t.title || '(untitled)'} — ${t.url}`)));
    return list.length ? list.join('\n') : 'No tabs yet. Any tool call (or tabs_create) opens one.';
  }
  if (name === 'tabs_create') {
    const id = await newTab(s, args.url);
    return `Created tabId=${id}`;
  }
  if (name === 'tabs_close') {
    if (!s.tabs.has(args.tabId)) throw new Error(`tab ${args.tabId} is not in this session`);
    await chrome.tabs.remove(args.tabId);
    return `Closed tabId=${args.tabId}. Current tab: ${s.tabId ?? 'none'}`;
  }
  if (name === 'browser_batch') {
    const lines = [];
    const actions = args.actions || [];
    for (let i = 0; i < actions.length; i++) {
      const { tool, args: a = {} } = actions[i];
      try {
        const r = await dispatch(s, tool, a);
        lines.push(`${i + 1}. ${tool}${a.action ? ' ' + a.action : ''}: ${typeof r === 'string' ? r : r.text}`);
      } catch (e) {
        lines.push(`${i + 1}. ${tool}${a.action ? ' ' + a.action : ''}: FAILED ${e.message}`);
        if (i + 1 < actions.length) lines.push(`Stopped; ${actions.length - i - 1} later action(s) not run.`);
        break;
      }
    }
    return lines.join('\n');
  }
  const fn = tools[name];
  if (!fn) throw new Error(`unknown tool "${name}"`);
  const tabId = await resolveTab(s, args);
  const r = await fn(tabId, args, s);
  await new Promise(res => setTimeout(res, 50));            // let tabs.onCreated land for popups
  const extra = [...(notes.get(tabId) || []), ...(s.tabId !== tabId ? notes.get(s.tabId) || [] : [])];
  notes.delete(tabId);
  if (!extra.length) return r;
  return typeof r === 'string' ? `${r}\n${extra.join('\n')}` : { ...r, text: `${r.text}\n${extra.join('\n')}` };
}

// For harness calls, actions that can change the page return the fresh listing too,
// so the model doesn't spend a whole turn on read_page.
const CHANGES_PAGE = new Set(['left_click', 'double_click', 'triple_click', 'key', 'scroll']);
async function withPage(s, tool, args, r) {
  const changes = tool === 'navigate' || tool === 'browser_batch' || (tool === 'computer' && CHANGES_PAGE.has(args.action));
  if (!changes || typeof r !== 'string') return r;
  try { return `${r}\n\nPage now:\n${await dispatch(s, 'read_page', { tabId: args.tabId, filter: 'viewport' })}`; } catch { return r; }
}

const toContent = r => typeof r === 'string'
  ? [{ type: 'text', text: r }]
  : [{ type: 'text', text: r.text }, { type: 'image', data: r.image.data, mimeType: r.image.mimeType }];

// ---------- native bridge ----------
let port = null;
function connect() {
  if (port) return;
  port = chrome.runtime.connectNative(HOST);
  port.onMessage.addListener(async msg => {
    if (msg.type === 'session_end') { sessions.delete(msg.session); return; }
    const s = session(msg.session, msg.name);
    try {
      const r = await dispatch(s, msg.tool, msg.args);
      port?.postMessage({ id: msg.id, content: toContent(await withPage(s, msg.tool, msg.args || {}, r)) });
    } catch (e) {
      port?.postMessage({ id: msg.id, error: e.message });
    }
  });
  port.onDisconnect.addListener(() => {
    console.log('bridge disconnected:', chrome.runtime.lastError?.message);
    port = null;
    setTimeout(connect, 2000);
  });
}
connect();
chrome.runtime.onStartup.addListener(connect);

// Keep the bridge up. Chrome stops an idle service worker (which closes the native port and the host);
// a periodic message resets the idle timer, and an alarm wakes a stopped worker so it reconnects.
setInterval(() => { try { port?.postMessage({ type: 'ping' }); } catch { /* reconnect handles it */ } }, 20000);
chrome.alarms.create('bridge-heartbeat', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'bridge-heartbeat') connect(); });

// ---------- side panel ----------
chrome.runtime.onConnect.addListener(p => {
  if (p.name !== 'panel') return;
  p.onMessage.addListener(async msg => {
    const s = session('panel', msg.label || 'Agent');
    s.label = msg.label || s.label;
    try {
      if (msg.tabId != null && !s.tabs.has(msg.tabId)) await adopt(s, msg.tabId);
      const r = await dispatch(s, msg.tool, { ...msg.args, tabId: msg.tabId ?? msg.args?.tabId });
      p.postMessage({ id: msg.id, result: typeof r === 'string' ? r : r.text, image: r.image });
    } catch (e) {
      p.postMessage({ id: msg.id, error: e.message });
    }
  });
});
