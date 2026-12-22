// Service worker: sessions, tab ownership, and the two ways in —
// the native bridge (external harnesses via MCP/CLI) and the side panel (built-in agent).
import { tools, notes, note, call, aimIn, ov, pageOpener, busy, keepUp, lights, pillTab, ACTIONS, actionOf, urlOf, usage, bind, foreign, dialogOf, dialogLine, answers, release, drawing, stayed, reacted, DialogOpen, expectOf, expectProblem, beforehand, verify, verdict, EXPECT_MS, undelivered, reaches } from './tools.js';
import { downloadSays, downloadUrl, nameOf, related } from './downloads.js';
import { sensitiveUrl } from './sensitive.js';
import { riskyAction } from './risky.js';
import { entryOf, pruned } from './actionlog.js';

const HOST = 'com.superficialcontrol.bridge';
const COLORS = [['#8958FE', 'purple'], ['#2F6FEB', 'blue'], ['#0D9488', 'cyan'], ['#D97706', 'yellow'], ['#DB2777', 'pink']];   // an agent's colour and the tab group colour that matches it
// What this extension does that an older one does not, for the bridge to ask for (tabs_context with caps: true) before it sends an argument
// that needs it: an older extension would ignore the argument and report success (bridge/compat.js).
const CAPS = ['to_text', 'find', 'expect', 'fields', 'download', 'within'];
const sessions = new Map();   // id -> { id, label, title, color, groupColor, tabs:Set, tabId, groupId }
let colorIdx = 0;

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

function session(id, label) {
  let s = sessions.get(id);
  if (!s) {
    const [color, groupColor] = COLORS[colorIdx++ % COLORS.length];
    s = { id, label: clean(label, 40) || id, color, groupColor, tabs: new Set(), tabId: null, who: {}, said: {}, title: '',
      busy: 0, actions: 0, activity: '', activityAt: 0, error: null, stopped: false, since: Date.now(),
      place: undefined, clicked: false, pinned: false,              // see "where agents work"
      lacks: 0,                                                     // its calls that wait for Chrome's site access (see needAccess)
      opened: new Set(), pageOpened: new Map(), grouped: new Set(), kept: new Set(), named: '', collapsed: false,   // see "the end of a session"
      tabsTold: new Set(),                                          // the tabs whose id the agent has been told (see mention)
      downloads: new Set(), acting: new Map(), catching: null,      // see "downloads"
      flying: new Map(),                                            // tabId -> the action log's record of the call at work there (see "the action log")
      onActivity: pushStatus,     // tools.js calls it when `activity` changes
      gate: (tabId, step) => gate(s, tabId, step),     // and this before each input (see "asking before an action")
      allow: url => checkSite(s, url),                 // and this before a frame of another site is read or acted in: the user is asked about it as about a page
      due: url => sayso(s, url) };                     // and this before a reply quotes a page it was not asked about (a title)
    sessions.set(id, s);
  }
  return s;
}

// What an agent says about itself: `who` comes from the bridge, `said` from its own tool arguments (which win).
// Untrusted text: one line, capped, and only ever shown with textContent or as a group title.
const clean = (v, max) => typeof v === 'string' ? [...v.replace(/[\s\p{C}]+/gu, ' ').trim()].slice(0, max).join('').trim() : '';
function learn(into, v) {
  for (const [k, max] of [['task', 40], ['model', 60], ['project', 40]]) into[k] = clean(v[k], max) || into[k];
}
const known = (s, k) => s.said[k] || s.who[k] || '';
const live = s => s.tabs.size > 0 || s.busy > 0 || s.last != null;       // (last: where the side panel's agent worked, a tab that is the user's again: see handBack)

// Title of the session's tab group and panel card: "Claude Code · Compare desks", numbered when two would look the same.
function retitle(s) {
  const what = known(s, 'task') || known(s, 'project');
  const base = what ? `${s.label} · ${what}` : s.label;
  const taken = new Set([...sessions.values()].filter(o => o !== s && live(o)).map(o => o.title));
  if (s.base === base && !taken.has(s.title)) return;
  s.base = s.title = base;
  for (let n = 2; taken.has(s.title); n++) s.title = `${base} ${n}`;
  if (s.groupId) { const title = s.title; chrome.tabGroups.update(s.groupId, { title }).then(() => { s.named = title; persist(); }, () => {}); }
}

const outsiders = new Set();   // tabIds created in the last second that aren't an agent's
const made = new Set();        // tabIds the extension itself made for an agent (newTab): they never "appeared from nowhere", whoever owns them by then

// Links with target=_blank and window.open() land in the opener's session and become its current tab.
// Any other tab that appears inside an agent's group is moved out of it.
// Front tab per window, and the one before it: Chrome may report the new tab as active before onCreated runs.
const fronts = new Map();   // windowId -> { cur, prev }
chrome.tabs.query({ active: true }).then(ts => { for (const t of ts) if (!fronts.has(t.windowId)) fronts.set(t.windowId, { cur: t.id, prev: null }); });
chrome.tabs.onActivated.addListener(({ tabId, windowId }) => fronts.set(windowId, { cur: tabId, prev: fronts.get(windowId)?.cur ?? null }));

chrome.tabs.onCreated.addListener(async tab => {
  const born = Date.now();
  const f = fronts.get(tab.windowId);
  const before = f?.cur === tab.id ? f.prev : f?.cur;   // the tab the user was on when this one appeared
  const opener = await pageOpener(tab.pendingUrl || tab.url);
  if (made.has(tab.id)) return;                          // (newTab has it by now: a call of the agent's own, not a tab that appeared)
  const s = opener != null && [...sessions.values()].find(x => x.tabs.has(opener));
  if (s) {                                               // else opened by the user or another program: not ours
    s.opened.add(tab.id);
    // Where the user is put back (below), Chrome brought the tab to the front for a moment: that is not the user going there (see onActivated). Where they were
    // on the opener, watching, the tab opens in front of them as any link does and nothing puts them back: that is a visit.
    if (before != null && before !== opener) s.pageOpened.set(tab.id, born);
    await adopt(s, tab.id);
    persist();
    (s.linked ??= new Set()).add(tab.id);
    // Chrome brings the new tab to the front. If the user wasn't watching the agent's tab, put them back where they were.
    if (before != null && before !== opener) chrome.tabs.update(before, { active: true }).catch(() => {});
    s.tabsTold.add(tab.id);
    note(opener, `The page opened a new tab (tabId=${tab.id}); it is now this session's current tab.`);
    return;
  }
  outsiders.add(tab.id);
  setTimeout(() => outsiders.delete(tab.id), 1000);
  eject(tab.id);
});
// Chrome can assign the group just after creation. Later changes are the user dragging a tab in: those stay.
chrome.tabs.onUpdated.addListener((tabId, info) => { if (info.groupId != null && outsiders.has(tabId)) eject(tabId); });

// An agent's own new tab can't be lost here: ungroup() is only sent before adopt() has claimed the tab, and adopt() groups it after.
async function eject(tabId) {
  try {
    const { groupId } = await chrome.tabs.get(tabId);
    const all = [...sessions.values()];
    if (all.some(s => s.groupId === groupId) && !all.some(s => s.tabs.has(tabId))) { await chrome.tabs.ungroup(tabId); pushStatus(); }
  } catch { /* closed meanwhile, or the user is dragging tabs */ }
}

chrome.tabs.onRemoved.addListener(tabId => {
  made.delete(tabId);
  const a = asks.get(tabId);
  if (a) { a.result = 'declined'; for (const w of a.waiters) w(); asks.delete(tabId); }
  let ours = false;
  for (const s of sessions.values()) {
    if (s.tabs.delete(tabId)) ours = true;
    if (s.last === tabId) { s.last = null; ours = true; }
    s.opened.delete(tabId); s.pageOpened.delete(tabId); s.grouped.delete(tabId); s.kept.delete(tabId);
    if (s.tabId === tabId) s.tabId = [...s.tabs].pop() ?? null;
  }
  if (ours) { pushStatus(); persist(); }
});

function adopt(s, tabId) {
  if (s.ended) { chrome.tabs.remove(tabId).catch(() => {}); return Promise.resolve(); }      // a call that was still running when its session ended
  s.tabs.add(tabId);
  bind(tabId, s);
  s.tabId = tabId;
  pushStatus();
  return s.grouping = (s.grouping || Promise.resolve()).then(() => group(s, tabId));   // one at a time: parallel calls share one group
}

async function group(s, tabId) {
  try {
    if (s.groupId && await chrome.tabGroups.get(s.groupId).catch(() => null)) {
      await chrome.tabs.group({ tabIds: [tabId], groupId: s.groupId });
      s.grouped.add(tabId);
      return;
    }
    const { windowId } = await chrome.tabs.get(tabId);   // without it Chrome uses the focused window, even a popup
    s.groupId = await chrome.tabs.group({ tabIds: [tabId], createProperties: { windowId } });
    s.grouped.add(tabId);
    await chrome.tabGroups.update(s.groupId, { title: s.title, color: s.groupColor });
    s.named = s.title;
    persist();
    // A new group starts at the far left, after pinned tabs. After that its place is the user's to choose.
    const pinned = await chrome.tabs.query({ windowId, pinned: true });
    await chrome.tabGroups.move(s.groupId, { index: pinned.length });
  } catch { /* popup windows have no groups, and Chrome refuses while the user drags tabs: work on without */ }
}

// With no normal window to put a tab in (the user closed the last one, and Chrome stays up), tabs.create makes a window of its own accord and may
// bring it to the front: a window is made on purpose instead, and takes the focus only if the agent asked for the front.
async function createTab(url, foreground) {
  if ((await chrome.windows.getAll({ windowTypes: ['normal'] })).length) return chrome.tabs.create({ url, active: foreground });
  return (await chrome.windows.create({ url, focused: foreground })).tabs[0];
}

// Agent tabs open in the background so they don't pull the user away, unless the agent asks for the front.
async function newTab(s, url = 'about:blank', foreground = false) {
  const t = await createTab(url, !!foreground);
  made.add(t.id);
  s.opened.add(t.id);
  if (foreground) s.kept.add(t.id);                     // opened for the user to watch: the end of the session does not close it (but in the agent browser, see theirs)
  await adopt(s, t.id);
  persist();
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
  return newTab(s, undefined, args.foreground);
}

// The address of a tab's page. One whose page has not come yet (a popup that is still loading) has none: it is the one it is going to.
const address = t => t.url || t.pendingUrl || '';
// A tab as tabs_context and the end of a hand-over say it: its title and address. Of a page on a site that the user has not allowed yet, only the site: both can carry what is on the page.
async function pageLine(s, t) {
  const q = await sayso(s, address(t));
  return q ? `(not allowed by the user yet) — ${q.host}` : `${t.title || '(untitled)'} — ${address(t)}`;
}

// ---------- handing control to the user (login, 2FA, CAPTCHA, decisions) ----------
const asks = new Map();   // tabId -> { why, session, result, waiters: Set<fn> }
const READ_ONLY = new Set(['tabs_context', 'read_page', 'get_page_text', 'find', 'request_user']);

async function showAsk(tabId, a) {
  lights(a.session, tabId);                              // the agent's overlay is in this tab now: its calls keep it up, once the card is gone
  await ov(tabId, 'show', [a.session.label, a.session.color]);
  await ov(tabId, 'ask', [a.session.label, a.why, a.session.color], 1500);
}

// Pause or resume an agent: from its card in the side panel, or the Pause button on the page's status pill. The pill that says so is in the tab where the agent works (the
// other tabs of the session keep only their outline); the Resume goes to the tabs that were told of the pause.
function setPaused(s, on) {
  s.stopped = !!on;
  const front = pillTab(s), here = s.tabs.has(front) ? front : s.tabId, told = s.pausedIn ??= new Set();
  if (on && s.tabs.has(here)) told.add(here);
  for (const id of told) ov(id, 'paused', [s.stopped, s.label]);
  if (!on) told.clear();
  pushStatus();
}
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.sc !== 'user-pause' || sender.id !== chrome.runtime.id || sender.tab?.id == null) return;
  const s = [...sessions.values()].find(x => x.tabs.has(sender.tab.id));
  if (s) setPaused(s, msg.pause);
});
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const a = asks.get(sender.tab?.id);
  if (a && msg?.sc === 'user-active') a.seen = Date.now();
  if (msg?.sc !== 'user') return;
  if (!a) { reply({ heard: false }); return; }          // no agent waits for it (a worker that restarted has forgotten the question): the card says to tell the agent
  a.result = msg.choice;
  reply({ heard: a.waiters.size > 0 || Date.now() < (a.expectUntil || 0) });          // is a request_user call waiting, or about to be? If not, the card tells the user to tell the agent
  for (const w of a.waiters) w();
  pushStatus();
});
// Sign-in flows navigate (SSO redirects): put the card back on every page until the user answers.
chrome.tabs.onUpdated.addListener((tabId, info) => {
  const a = asks.get(tabId);
  if (a && !a.result && info.status === 'complete') showAsk(tabId, a);
});

const NOBODY_MS = 15000;   // "Don't wait" in settings: no input in the tab for this long after a call: assume the user is away
// How long the agent keeps waiting for a user who has not come to the tab (settings, minutes; 0 = NOBODY_MS, then it asks in its chat).
// The user got a notification: a few minutes is ordinary, and an agent that stopped cannot be woken when they press Done.
const toAskWait = v => v == null || v === '' || !Number.isFinite(+v) ? 10 : Math.max(0, +v);
let askWait = 10;
chrome.storage.local.get('askWait').then(v => { askWait = toAskWait(v.askWait); }, () => {});
chrome.storage.onChanged.addListener(c => { if (c.askWait) askWait = toAskWait(c.askWait.newValue); });

async function requestUser(s, tabId, args) {
  let a = asks.get(tabId);
  if (args.user_done) {                  // the user said so in the agent's own chat
    if (!a) return 'Nothing was pending in this tab; carry on.';
    a.result = 'done';
    for (const w of a.waiters) w();
    pushStatus();
  }
  if (!a) {
    a = { why: args.reason || 'Please take over in this tab.', session: s, result: null, waiters: new Set(), start: Date.now(), seen: 0 };
    asks.set(tabId, a);
    pushStatus();
    s.kept.add(tabId);                                   // handed over: it stays when the session ends (in the agent browser only while the question is open, see theirs)
    persist();
    const tab = await chrome.tabs.update(tabId, { active: true });
    chrome.windows.update(tab.windowId, { focused: true, drawAttention: true }).catch(() => {});
    chrome.notifications?.create(`ask-${tabId}`, { type: 'basic', iconUrl: 'icon128.png', priority: 2, requireInteraction: true,
      title: `${s.label} needs you`, message: a.why }, () => void chrome.runtime.lastError);
    await showAsk(tabId, a);
  }
  // Wait in chunks: some harnesses (e.g. Codex) time out MCP calls at 60 s. The request stays open between calls.
  // If nobody touches the tab for the wait set in settings (askWait minutes since asking; with 0, NOBODY_MS in this call), stop so the agent can ask in its own chat.
  const start = Date.now(), wait = Math.min(Math.max(1, args.timeout_s ?? 50), 50) * 1000;
  const present = () => Date.now() - a.seen < 60000;
  const over = () => askWait > 0 ? Date.now() - a.start >= askWait * 60000 : Date.now() - start >= NOBODY_MS;
  while (!a.result && Date.now() - start < wait && (present() || !over())) {
    await new Promise(res => { const t = setTimeout(done, 1000); function done() { clearTimeout(t); a.waiters.delete(done); res(); } a.waiters.add(done); });
  }
  const ago = () => { const sec = Math.round((Date.now() - a.start) / 1000); return sec < 120 ? `${sec} s` : `${Math.round(sec / 60)} min`; };
  if (!a.result && !present() && over()) {
    a.expectUntil = 0;                                   // told to stop: an answer from here on is not heard
    return `Nobody has come to the tab (asked ${ago()} ago); the user is probably away. `
      + `Stop here and tell them in your reply what you need ("${a.why}"); the card stays up in the tab. `
      + 'When they say they are done, call request_user with user_done: true. Call it without that only if they are expected at the browser now.';
  }
  if (!a.result) {
    a.expectUntil = Date.now() + 30000;                  // told to call again: an answer in the gap before it does is heard (its next call has it)
    return `Still waiting for the user ("${a.why}"; asked ${ago()} ago${present() ? '' : ', they were notified and have not come to the tab yet'}). `
      + "Call request_user again now. Don't end your turn or ask the user in your reply: they were told in the browser, and pressing Done there reaches you only "
      + "while you wait. This says when to stop. Don't act in this tab meanwhile.";
  }
  asks.delete(tabId);
  persist();
  chrome.notifications?.clear(`ask-${tabId}`);
  ov(tabId, 'clearAsk');
  let t = await chrome.tabs.get(tabId);                  // (throws for a tab that was closed meanwhile: that is what is told)
  if (a.result === 'declined') return `The user declined ("${a.why}"). Don't retry this; tell the user what you couldn't do.`;
  const listing = await dispatch(s, 'read_page', { tabId, full: true }, null).catch(() => '');       // (first: it asks about a site not allowed yet, and the line says what they chose)
  t = await chrome.tabs.get(tabId).catch(() => t);
  return `The user is done ("${a.why}"). Page now: ${await pageLine(s, t)}\n${listing}`;
}

// ---------- site permissions ----------
// Like Claude in Chrome: before an agent first reads or acts on a site, the user allows it (for this agent's
// session, or always) or says no. The prompt is an extension window: page scripts can't reach it, and agents
// can't either (it isn't in any session, and the window id is checked).
// Settings, "Site access": ask for every new site ('ask'), ask only for a sensitive one (sensitive.js) and before the agent types a password, a card or a one-time code, or presses the
// submit of a form that has one, on a site that is not allowed yet ('sensitive'; see guard), or never ('act').
// The same window asks before an action that "Before an agent acts for you" names (confirmActions, see guard): kind 'act', answered Allow (this one action) or Don't allow.
const prompts = new Map();   // id -> { id, key, kind, host, line, what, why, tabId, s, windowId, choice, fresh, taken, waiters: Set<fn> }
const hostOf = url => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.host : null; } catch { return null; } };
// A host and a port (localhost:3000, example.com:8080, [::1]:3000) is an address, not a scheme. javascript:, data:, file: and the like have no dot, and are left as they are, to be refused.
const HOST_PORT = /^(?:localhost|(?:[a-z0-9-]+\.)+[a-z0-9-]+|\[[0-9a-f:.]+\]):\d+(?=$|[/?#])/i;
// An address as it is opened: with https when it names no scheme, but for this computer's names and for addresses given as numbers, which are mostly served without it.
function fullUrl(url) {
  if (!HOST_PORT.test(url) && /^[a-z][a-z0-9+.-]*:/i.test(url)) return url;
  let host = '';
  try { host = new URL(`http://${url}`).hostname; } catch { /* not an address: the browser says so */ }
  return `${/(^|\.)localhost$|^\d+(\.\d+){3}$|^\[/.test(host) ? 'http' : 'https'}://${url}`;
}
const settle1s = p => new Promise(res => { const t = setTimeout(done, 1000); function done() { clearTimeout(t); p.waiters.delete(done); res(); } p.waiters.add(done); });
const ANSWERS = { site: ['session', 'always', 'deny'], field: ['session', 'always', 'deny'], act: ['allow', 'deny'], browser: ['main', 'agent'], access: ['deny'] };       // browser: where agents work (see below); access: Chrome's (see needAccess)
const KEEP_ANSWER_MS = 120000;   // an answer that its call did not wait for (the agent gave up at 45 s) is kept this long for the call that comes again

// The mode, the confirm level, the always-allowed sites and what becomes of tabs in the agent browser (see theirs) are read from storage once and kept current by onChanged,
// so checkSite doesn't wait on a storage read in front of every tool call. A read that fails is not kept:
// the next checkSite reads again.
let permMode, confirmActions, doneTabs, sites = {}, permsLoaded;
const loadPerms = () => permsLoaded ||= chrome.storage.local.get(['permMode', 'confirmActions', 'sites', 'doneTabs'])
  .then(v => { permMode = v.permMode; confirmActions = v.confirmActions; sites = v.sites || {}; doneTabs = v.doneTabs; }, e => { permsLoaded = null; throw e; });
loadPerms().catch(() => {});
chrome.storage.onChanged.addListener(c => {
  if (c.permMode) permMode = c.permMode.newValue;
  if (c.confirmActions) confirmActions = c.confirmActions.newValue;
  if (c.doneTabs) { doneTabs = c.doneTabs.newValue; pushStatus(); }       // (the card's Close tabs button says what it keeps)
  if (c.sites) {
    sites = c.sites.newValue || {};
    // A site that the user takes off the list is off it for every agent, also for one that had allowed it for its own session before.
    for (const host of Object.keys(c.sites.oldValue || {})) if (!sites[host]) for (const s of sessions.values()) s.allowed?.delete(host);
  }
});
const confirmLevel = () => confirmActions === 'all' || confirmActions === 'off' ? confirmActions : 'money';       // (not set: the default, which asks before it buys, pays or deletes)

function answer(p, choice) {
  if (p.choice) return;
  p.choice = choice;
  p.fresh = Date.now() + KEEP_ANSWER_MS;
  if (p.kind !== 'act' && choice === 'session') (p.s.allowed ||= new Set()).add(p.host);
  if (choice === 'always') {
    sites = { ...sites, [p.host]: true };       // at once: the call that waited goes on before the storage has told of it
    chrome.storage.local.get('sites').then(v => chrome.storage.local.set({ sites: { ...v.sites, [p.host]: true } }));
  }
  if (p.kind === 'browser') {                           // where agents work: the answer is the session's place (a closed window: this browser), and nothing else is kept of the question
    prompts.delete(p.id);
    placed(p.s, choice === 'deny' ? bridge.role : choice);
  }
  for (const w of p.waiters) w();
  pushStatus();
  chrome.notifications?.clear(`perm-${p.id}`);
  if (p.windowId != null) chrome.windows.remove(p.windowId).catch(() => {});
}

// One window for each question, shared by the calls that ask it (an agent that gave up waiting calls again and finds it, answered or not), and the answer of a call that waited.
// Up to 45 s per call: harnesses time out tool calls at about 60 s, and the prompt stays open if this call gives up first. spec: { kind, key, host, line, what, why, waiting, no, tabId }.
// An allowed action is allowed once: the call that takes the answer is the one that goes on. spec.until: when to stop waiting, when the call waited for something before this.
// spec.ready: whether this call needs no answer any more (Chrome's site access, which can be given elsewhere).
async function askUser(s, spec) {
  for (const [id, x] of prompts) if (x.choice && Date.now() >= x.fresh) prompts.delete(id);       // (an answer that nobody came back for)
  let p = [...prompts.values()].find(x => x.key === spec.key && !x.taken && (!x.choice || Date.now() < x.fresh));
  if (!p) {
    // What the user decides on is the tab as it is: while one question about a tab is open, another action there does not open a second window (a pile of them), it is told to wait.
    const open = spec.tabId != null && [...prompts.values()].find(x => x.tabId === spec.tabId && !x.choice);
    if (open) throw new Error(`The user is deciding whether to allow ${open.what} on ${open.host}: wait for their answer, then try again.`);
    p = { id: crypto.randomUUID(), ...spec, s, windowId: null, choice: null, waiters: new Set() };
    prompts.set(p.id, p);
    pushStatus();
    // The prompt takes the focus only from a user who is in the browser. With no Chrome window in front they are probably in the terminal the
    // agent runs in, and what they type there must not land in the prompt: it opens behind, and a notification says it is waiting.
    const away = (await chrome.windows.getLastFocused().catch(() => null))?.focused !== true;
    const w = await chrome.windows.create({ url: `permission.html?id=${p.id}`, type: 'popup', width: 440, height: spec.kind === 'browser' ? 420 : 360, focused: !away });
    p.windowId = w.id;
    if (p.choice) chrome.windows.remove(w.id).catch(() => {});       // (answered while it was opening: where agents work can be chosen elsewhere)
    else if (away) chrome.notifications?.create(`perm-${p.id}`, { type: 'basic', iconUrl: 'icon128.png', priority: 2, requireInteraction: true,
      title: `${s.label} wants to ${spec.what || `use ${spec.host}`}`,
      message: { browser: 'Click to choose where it works.', access: 'Chrome has to allow Superficial first. Click to answer.' }[spec.kind] ?? 'Click to allow or decline.' }, () => void chrome.runtime.lastError);
    pushStatus();
  }
  const until = spec.until ?? Date.now() + 45000;
  while (!p.choice && Date.now() < until) {
    await settle1s(p);
    if (await spec.ready?.()) return;
  }
  if (!p.choice) throw new Error(spec.waiting);
  if (p.taken && p.choice === 'allow') return askUser(s, spec);       // (two calls waited for one action, and the other took the Allow: this one asks again)
  p.taken = true;
  prompts.delete(p.id);
  if (p.choice === 'deny' && spec.kind !== 'browser') throw Object.assign(new Error(spec.no), { refusal: spec.kind === 'act' ? 'act' : 'site' });       // (the action log tells a site that was refused from an action)
}

// While the user is deciding about an action in a tab (a question about it is open), the tab holds still: another action there waits for the answer, up to the wait of a question, and goes on
// after it (the page it finds then is looked at again: see gate). The call that asked is one of them when it comes again, and takes its answer (it is kept for it, see askUser). Reads go on.
async function holds(tabId) {
  const open = () => [...prompts.values()].find(x => x.tabId === tabId && !x.choice);
  for (let p = open(), until = Date.now() + 45000; p; p = open()) {
    if (Date.now() >= until) throw new Error(`The user is still deciding whether to allow ${p.what} on ${p.host}: a prompt is open in the browser. Tell the user, or call again to keep waiting.`);
    await settle1s(p);
  }
}

// Is the user asked before this page is used? null: no. Else { host, why }: the site, and what its address looks like when it is a sensitive one.
// before: set when the call is about a field or a form that 'sensitive' mode asks about even on a site that is not sensitive: what the agent is about to do ("type into a password field").
async function sayso(s, url, before) {
  const host = hostOf(url);
  if (!host || s.allowed?.has(host)) return null;
  await loadPerms();
  if (permMode === 'act' || sites[host]) return null;
  let why = '';
  if (permMode === 'sensitive') {
    const sens = sensitiveUrl(url);
    if (!sens.sensitive && !before) return null;
    why = sens.sensitive ? sens.why : '';
  }
  return { host, why };
}

// true: the user was asked (and said yes) before this returned.
async function checkSite(s, url, before) {
  const q = await sayso(s, url, before);
  if (!q) return;
  const { host, why } = q, doing = before ? ` to ${before}` : '';
  await askUser(s, {
    kind: before && !why ? 'field' : 'site', key: `${s.id}|${host}`, host, why, what: before || '', line: before ? `${before} on ${host}` : host,
    waiting: `Waiting for the user to allow ${s.label}${doing} on ${host}: a prompt is open in the browser. Tell the user, or call again to keep waiting.`,
    no: `The user did not allow ${s.label}${doing} on ${host}. Don't retry; tell the user what you couldn't do.`,
  });
  return true;
}

// ---------- Chrome's site access ----------
// Chrome can keep the extension from websites (see reaches in tools.js). Before a call needs such a page the user is asked: one question for every agent that waits, over once access is there,
// however it was given (the question's button, the side panel's or the welcome page's, or chrome://extensions). The question for the site itself comes after it, as ever. true: the user was asked.
async function needAccess(s, url) {
  if (await reaches(url)) return false;
  s.lacks++;                                       // (its card says that it waits, whichever agent's call opened the question)
  pushStatus();
  try {
    do await askUser(s, {
      kind: 'access', key: 'access', url, host: hostOf(url), line: 'Superficial access to websites', what: 'use websites', ready: () => reaches(url),
      waiting: 'Waiting for the user to give Superficial access to websites in Chrome: a prompt is open in the browser (or chrome://extensions: Superficial, Site access, On all sites). Tell the user, or call again to keep waiting.',
      no: 'Chrome keeps Superficial from this website, so nothing was done there, and the user did not give it access. They turn it on in chrome://extensions: Superficial, Site access, On all sites. Don\'t retry until they have; tell them what you couldn\'t do.',
    });
    while (!s.ended && !await reaches(url));       // (access to another site than the one this call is about)
  } finally { s.lacks--; }
  if (s.ended) throw new Error('this session has ended');       // (the question went on for others: this agent is gone, and its tabs with it)
  return true;
}
chrome.permissions.onAdded.addListener(async () => {
  for (const p of prompts.values()) if (p.kind === 'access' && !p.choice && await reaches(p.url)) answer(p, 'granted');
});
// The page that a call is about: Chrome's access to it first, then the user's own question for its site. true: the user was asked.
async function openSite(s, url) {
  const asked = await needAccess(s, url);
  return await checkSite(s, url) || asked;
}

const MOVED = 'The page changed while the user was deciding, so it was not done. Look at the page again, then try again.';
// The site of the page the tab is on is allowed, as far as settings ask. A question takes the user's time, and the page has it too (a redirect, a link): what they allowed may not be where the
// tab is by then, so after a question the address is read again, until it needs none (a page that keeps moving is given up on). url: the address as it was read before. Returns the one that needed none.
async function allowSite(s, tabId, url) {
  for (let i = 0; i < 3; i++) {
    if (!await openSite(s, url)) return url;
    url = address(await chrome.tabs.get(tabId));
  }
  if (await sayso(s, url)) throw new Error(MOVED);
  return url;
}

chrome.windows.onRemoved.addListener(id => {
  for (const p of prompts.values()) if (p.windowId === id) { p.windowId = null; answer(p, 'deny'); }
});
// A click on the notification of a prompt that opened behind brings its window up. Other notifications are left as they are.
chrome.notifications?.onClicked.addListener(id => {
  const p = id.startsWith('perm-') && prompts.get(id.slice(5));
  if (!p) return;
  chrome.notifications.clear(id);
  if (p.windowId != null) chrome.windows.update(p.windowId, { focused: true }).catch(() => {});
});
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const p = msg?.sc?.startsWith?.('perm') && prompts.get(msg.id);
  if (!p || sender.id !== chrome.runtime.id || sender.tab?.windowId !== p.windowId) return;   // only the prompt window itself
  if (msg.sc === 'perm-info') reply({ kind: p.kind, host: p.host, why: p.why, what: p.what, label: p.s.label, color: p.s.color, panel: p.s.id === 'panel' });
  if (msg.sc === 'perm' && ANSWERS[p.kind].includes(msg.choice)) {
    answer(p, msg.choice);
    if (p.kind === 'browser' && msg.every === true) choose(msg.choice);        // (the tick: for every agent, from now on)
  }
});

// ---------- asking before an action ----------
// gate runs for each input that does something, right before it goes in (tools.js calls it: the press of a click, each key of a sequence, the typed text, a field that is set, both ends of a
// drag), and asks the user when settings say so:
//   'sensitive' site access: typing into a password, card, PIN or one-time-code field (or into a sign-in or payment frame of another site), and pressing the submit of a form that has one,
//     on a site that is not allowed yet;
//   "Before an agent acts for you": a click, or an Enter or Space that presses a button, or an Enter in a field that submits a form, on a control whose name says it buys, pays or deletes
//     (and, at the stricter level, sends, posts, publishes or changes settings; see risky.js), and a click or a key inside a payment frame of another site, whose buttons cannot be read.
//     The user allows that one action, or refuses it.
// What the input reaches is asked of the page at that moment (aim in content.js): the element at the point it is aimed at, or what has the focus, whatever tool the call was and whatever
// ref it gave. The look comes with the call that finds the control (locate, hit, view and watch answer with it, see FRESH_MS), so that the check has no round trip of its own. A control is called by everything it says about itself (its aria-label, its text, its title, the alt of an image in it), so a page that labels its buy button "Continue"
// does not get by. What the user allowed is the control they were shown: it is looked at again after the answer, and if it is another (or the page has moved) the user is asked again.
// A page that cannot say what an input reaches (it is busy, or it answers with an error) is not acted on. It is a safety net on names and field types, not a fence: a page that calls its
// buy button something else in every way, or draws it in a frame of another site that does not look like a payment, gets by.
const lastOf = k => String(k).split('+').pop();                                  // "shift+Enter" is an Enter
const isEnter = k => /^(?:enter|return)$/i.test(lastOf(k));
const isSpace = k => /^(?:space|spacebar)$/i.test(lastOf(k));
// A key that puts a character in the box that has the focus: a character (with shift or alt, as in shift+x), a space, a paste. Not a combination with ctrl or cmd (select all, copy), by any of the
// names that pressKey takes for them (MOD in tools.js), not Enter or Tab.
const isTyped = k => {
  const mods = String(k).split('+').slice(0, -1).map(m => m.toLowerCase()), last = lastOf(k);
  return mods.some(m => ['ctrl', 'control', 'cmd', 'meta', 'command', 'controlormeta', 'super', 'win'].includes(m)) ? /^v$/i.test(last) : [...last].length === 1 || isSpace(k);
};
const FIELD_NAMES = { password: 'a password', card: 'a card', otp: 'a one-time code', pin: 'a PIN' };
const into = kind => kind === 'login' ? 'a sign-in form from another site' : `${FIELD_NAMES[kind] ?? 'a secret'} field`;
const shortName = n => { const t = [...clean(n, 61)]; return t.length > 60 ? `${t.slice(0, 59).join('')}…` : t.join(''); };       // (a page's words, shown in a window of the extension's: one line, not long)
const GERUND = { click: 'clicking', 'right-click': 'right-clicking', 'double-click': 'double-clicking', 'triple-click': 'triple-clicking', 'drag from': 'dragging from', 'drag onto': 'dragging onto',
  'press Enter': 'pressing Enter', 'press Space': 'pressing Space' };

// A frame of another site, whose page cannot be read: what it is is told by its title, its name and its address. A payment form (Stripe, Braintree and Adyen draw the card fields in a frame),
// or a sign-in (an address that sensitive.js knows).
const PAYMENT_FRAME = /card|cvc|cvv|expir|payment|stripe|braintree|adyen|checkout|secure/i;
const frameKind = f => !f ? '' : PAYMENT_FRAME.test(`${f.title} ${f.name} ${f.src}`) ? 'card' : sensitiveUrl(f.src).sensitive ? 'login' : '';

const AIM_MS = 1500;       // what an input reaches is looked at for this long: a page that does not say is not acted on (its click would wait for the same page, and land late)
const FRESH_MS = 300;      // a look that came with the call that found the control is taken for this long; after it the page is asked again (the pace that glides slowly, a page that is busy)
const couldNot = why => `The extension could not look at what this would reach (${why}), so it was not done. If the page is busy, wait a moment and try again; if it keeps failing, ask the user to do this step.`;
// What the page says an input reaches. A ref that is gone is the one thing that may go unanswered: the action says so itself. Any other failure (the page is busy, the look throws) refuses.
async function lookAt(tabId, ref, at, withNear) {
  const got = await Promise.race([aimIn(tabId, ref, at, withNear).then(v => ({ v }), e => ({ e })), sleep(AIM_MS)]);
  const e = got?.e;
  if (e instanceof DialogOpen) throw e;                                          // (the page asks a question: that is what this call ends with)
  if (e && /^fn is not a function/.test(e.message)) throw new Error('the check before an action needs this page reloaded: it was open before the extension was updated');
  if (e && ref && /is stale or not found|is not a ref/.test(e.message)) return null;
  if (!got || e) throw new Error(couldNot(e ? e.message : 'the page did not answer in time'));
  return got.v;
}

async function gate(s, tabId, step) {
  await loadPerms();
  const level = confirmLevel(), act = step.act, key = step.key ?? '';
  const press = act === 'key' && (isEnter(key) || isSpace(key));
  const typing = act === 'type' || act === 'set' || (act === 'key' && isTyped(key));
  const pressing = act === 'click' || act === 'drag' || press;
  const confirms = level !== 'off' && pressing;                                      // it may buy, pay, delete
  const watching = permMode === 'sensitive' && (pressing || typing);             // it may type a secret, or press the submit of a form that has one
  let url;                                                                       // the page's address, read when it is needed
  const here = async () => url ??= (await chrome.tabs.get(tabId)).url;
  let secrets = false;                                                           // secrets are asked about: this site is not allowed yet
  // Where the tab is now: unless any site may be used, its site is allowed first (the page may have moved on since the call began, or while the user was deciding: a link, a redirect).
  const site = async () => {
    url = permMode === 'act' ? undefined : await allowSite(s, tabId, address(await chrome.tabs.get(tabId)));
    const host = watching && url && hostOf(url);
    secrets = !!host && !s.allowed?.has(host) && !sites[host];
  };
  await site();
  if (!confirms && !secrets) return;                                             // nothing to look at, and the page is not asked: a Tab, an input with the check off, a click in 'ask' mode

  // The question this input comes to, for what it reaches: { ask } for a secret (the site's own question), { ask, key } for an action (key: the control and the words, as the user is shown them).
  const question = async (seen, how) => {
    if (level === 'all') await here();                                           // (a bare Save is a settings change on a page of settings, and nowhere else)
    const names = seen.names ?? [seen.name], frame = frameKind(seen.frame);
    // 1. a secret: typing into one, or pressing the submit of the form that has it
    if (secrets) {
      const field = seen.field || (frame === 'card' || frame === 'login' ? frame : '');
      const submitting = (act === 'click' && seen.submits) || (press && ((isEnter(key) && (seen.input || seen.submits)) || (isSpace(key) && seen.submits)));
      if (typing && field) return { ask: () => checkSite(s, url, `type into ${into(field)}`) };
      if (submitting && seen.form?.field) return { ask: () => checkSite(s, url, `submit a form that has ${into(seen.form.field)}`) };
      if (press && field && !seen.field) return { ask: () => checkSite(s, url, field === 'login' ? `submit ${into(field)}` : `submit a form that has ${into(field)}`) };       // (Enter in a frame of another site: its form is not ours to read)
    }
    // 2. a control that buys, pays, deletes (and at the stricter level sends, posts, publishes, changes settings), or a payment frame, whose buttons cannot be read
    if (!confirms) return null;
    const click = step.button === 'right' ? 'right-click' : step.clicks === 3 ? 'triple-click' : step.clicks === 2 ? 'double-click' : 'click';
    const verb = act === 'click' ? click : act === 'drag' ? how : `press ${isEnter(key) ? 'Enter' : 'Space'}`;
    let said = [], rest = (n => `${act === 'key' ? 'on ' : ''}“${n}”`);
    if (act === 'click' || act === 'drag') said = seen.acts ? names : [];
    else if (isEnter(key) && seen.editable) {
      // Enter in a box to type in: a one-line field presses its form's button; a box for several lines, or a field that has no form, may send what is typed when the page's script says so
      // (a chat, a comment box): the buttons round it are asked about, at the stricter level only (it is a guess), and not for shift+Enter (a new line).
      if (seen.input && seen.form) { said = [seen.form.submit]; rest = n => `to submit “${n}”`; }
      else if (level === 'all' && !/(?:^|\+)(?:shift|alt|option)\+/i.test(key)) { said = [seen.form?.submit, ...seen.near]; rest = n => `(it may press “${n}”)`; }
    } else if (seen.acts && !(seen.role === 'link' && isSpace(key))) said = names;       // (Space does not follow a link)
    let shown = said.find(n => n && riskyAction(n, level, url));
    if (shown == null && frame === 'card' && (act === 'click' || press)) {
      shown = seen.frame.title || 'payment form';
      rest = n => `in the payment form “${n}” of another site`;
    }
    if (shown == null) return null;
    const where = hostOf(await here()) ?? 'this page', name = shortName(shown), will = `${verb} ${rest(name)}`, doing = `${GERUND[verb]} ${rest(name)}`;
    const spec = {
      kind: 'act', tabId, key: `${s.id}|act|${where}|${tabId}|${seen.id}|${will}`, host: where, why: '', what: will, line: `${will} on ${where}`,
      waiting: `Waiting for the user to allow ${doing} on ${where}: a prompt is open in the browser. Tell the user, or call again to keep waiting.`,
      no: `The user did not allow ${doing}. Don't retry; tell the user what you couldn't do.`,
    };
    return { ask: () => askUser(s, spec), key: spec.key };
  };

  // The look that came with the call that found the control (a locate, a hit, a view) is the first look, if it is fresh: the check costs no round trip of its own, and the page is asked
  // only for a look after an answer, or when the call brought none.
  const given = Array.isArray(step.seen) && Date.now() - step.seenAt < FRESH_MS ? step.seen : [];
  const ref = act === 'set' ? step.ref : step.frameRef ?? null;       // (a click on a control of a frame of another site is looked at by its ref, there, each time)
  const near = act === 'key';                                                    // (an Enter in a box to type in asks for the buttons round it)
  const first = (i, at) => given[i] === undefined ? lookAt(tabId, ref, at, near) : given[i]?.error ? Promise.reject(new Error(couldNot(given[i].error))) : given[i];
  let points = act === 'drag' ? [[step.from, 'drag from'], [step.to, 'drag onto']] : [[step.at ?? null, '']];
  if (act === 'drag' && (await first(0, step.from))?.id === (await first(1, step.to))?.id) points = points.slice(0, 1);       // (it starts and ends on one control: a click on it, and one question)
  let waited = false;                                                            // (the user was asked: what came with the call is old)
  for (let round = 0; round < 3; round++) {
    let moved = false;
    for (const [i, [at, how]] of points.entries()) {
      const seen = waited ? await lookAt(tabId, ref, at, near) : await first(i, at), q = seen && await question(seen, how);
      if (!q) continue;
      await q.ask();
      waited = true;
      const rec = q.key && s.flying.get(tabId);
      if (rec) rec.allowed = true;                                                 // (the user was asked about this action and said Allow: the action log says so)
      // What the user allowed is what they were shown. The page had its time while they decided (45 s, or the two minutes an answer is kept): where it is now is checked, and what the input reaches
      // is looked at again. If it is another control, or says other words, or there is a further question (another site, a field or a button that came meanwhile), the answer is not for it.
      await site();
      const now = await lookAt(tabId, ref, at, near), next = now && await question(now, how);
      if (!now && step.frameRef) throw new Error(MOVED);                           // (the control's frame has gone on to another page: the click would land on what came instead)
      if (q.key ? next?.key !== q.key : next) { moved = true; break; }
    }
    if (!moved) return;
  }
  throw new Error(MOVED);
}

// A tab that closes while a call is working on it (the user closed it, or pressed Close tabs) fails the call with whatever the browser says at that moment:
// "No tab with id: 41157742", "Frame with ID 0 was removed.", "No tab with given id 41157742.", "Detached while handling command.". Say what happened instead:
// the tab was the session's when the call began, and is gone now. (A debugger the user cancelled on a tab that is still there keeps its own text.)
async function closedUnder(e, tab) {
  if (tab == null || await chrome.tabs.get(tab).then(() => true, () => false)) return e;
  return new Error(`tab ${tab} was closed while this call was running; tabs_context lists the tabs you have`);
}

// What the call said must be true (expect), checked after the action: said on a line after its own reply when it holds. When it does not: an Unmet, whose message is the reply, that
// the action was done, and what the page shows instead (a batch stops there, and the agent need not read the page to find out what happened).
class Unmet extends Error {}
async function expected(s, args, r, before) {                  // before: { tab, held }: what already held, in the tab the call began in
  const tabId = args.tabId ?? s.tabId, said = typeof r === 'string' ? r : r.text;
  const add = extra => typeof r === 'string' ? `${r}\n${extra}` : { ...r, text: `${r.text}\n${extra}` };
  if (tabId == null || !s.tabs.has(tabId)) return add('Expect not checked: the tab is not open any more.');
  if (dialogOf(tabId)) return add('Expect not checked: the page is waiting on that dialog.');
  let got, failed;
  const tab = await chrome.tabs.get(tabId), not = await sayso(s, tab.url);          // (the page it ended on: what the expect reads from it is told, so the user has to have allowed it)
  const unread = q => add(`Expect not checked: the page is on ${q.host}, which the user has not allowed yet. read_page asks them.`);
  if (not) return unread(not);
  const done = await drawing(tabId, tab);          // (a tab nobody is looking at draws nothing, and the page cannot answer late there: it is drawn while it is waited for)
  try { got = await verify(tabId, expectOf(args.expect), before.tab === tabId ? before.held : new Set()); } catch (e) { failed = e; } finally { done(); }
  // The page had the 3 s to move on (a redirect): nothing that was read, whether it held or not, is said of a site the user has not allowed.
  const late = await chrome.tabs.get(tabId).then(t => sayso(s, address(t)), () => null);
  if (late) return unread(late);
  if (failed) {
    if (failed instanceof DialogOpen) return add('Expect not checked: the page is waiting on that dialog.');
    throw new Unmet(`${said}\nExpect not checked (the action above was done): ${failed.message}.`);
  }
  if (got.ok) return add(verdict(got));
  throw new Unmet(`${said}\nExpect failed after ${EXPECT_MS / 1000} s (the action above was done): ${got.bad.join('; ')}.${got.seen ? ` ${got.seen}` : ''} The page may still be working: read it again before repeating the action.`);
}

// What already holds, in the tab the call is about, before it does anything: a check that holds for that reason proves nothing about the action (expected() says so). Not read
// from a site the user has not allowed yet, and not before navigate, whose page is replaced.
async function holding(s, args, name, expect, rec = {}) {
  const tab = args.tabId ?? s.tabId, none = { tab, held: new Set() };
  if (expect == null || name === 'navigate' || expectProblem(expect) || tab == null || !s.tabs.has(tab) || dialogOf(tab) || busy(tab)) return none;
  const t = await chrome.tabs.get(tab).catch(() => null);
  if (!t) return none;
  rec.url ||= t.url || '';
  await allowSite(s, tab, address(t));                             // (what is read here is the page that the tab is on after the answer)
  return { tab, held: await beforehand(tab, expectOf(expect)) };
}

// ---------- the action log ----------
// One entry for each call an agent makes (each action of a batch too): when, which agent, what it did, on which page and to which element, and how it went (actionlog.js says what is
// written and what never is). It stays on this computer: no tool reads it and nothing sends it anywhere, and the side panel reads it over a port of its own. A call fills in a record as it
// goes (rec: act, url, el, note; allowed, when the user was asked about it and said Allow; error), and the entry is made from that as the call ends, in memory, with no wait for anything.
// It is written to chrome.storage.local a moment later, with the others that came by then.
const LOG_KEY = 'actionLog', LOG_WRITE_MS = 2000;
let trail = [];                     // the entries, oldest first
let writing = null;                 // the timer of the next write to storage
const readers = new Set();          // the side panel's open ports
const trailRead = chrome.storage.local.get(LOG_KEY).then(v => { trail = [...(Array.isArray(v[LOG_KEY]) ? v[LOG_KEY] : []), ...trail]; prune(); }, () => {});
// None older than a week is kept or shown, also when nothing new comes to be written: looked at when the log is read, with each heartbeat, and before it is sent to the side panel.
function prune() {
  const kept = pruned(trail, Date.now());
  if (kept.length === trail.length) return;
  trail = kept;
  writing ??= setTimeout(writeTrail, LOG_WRITE_MS);
}

const LOG_ACTS = { left_click: 'click', left_click_drag: 'drag' };
function startRecord(name, args) {
  const a = name === 'computer' ? actionOf(args) : '';
  return { act: ACTIONS.includes(a) ? LOG_ACTS[a] ?? a : name, skip: name === 'browser_batch' || name === 'tabs_context', url: '', el: '', note: '', allowed: false, error: null };
}
// The name the Agents view gives the agent's card.
const agentName = s => s.id === 'panel' ? `Built-in agent · ${s.label}` : s.title.startsWith(`${s.label} · `) ? s.label : s.title || s.label;
function record(s, rec) {
  if (rec.skip) return;
  const entry = entryOf(rec, agentName(s), s.color, rec.error instanceof Unmet ? null : rec.error, Date.now());       // (an expect that did not hold: the action was done)
  trail.push(entry);
  for (const p of readers) { try { p.postMessage({ add: entry }); } catch { readers.delete(p); } }
  writing ??= setTimeout(writeTrail, LOG_WRITE_MS);
}
async function writeTrail() {
  writing = null;
  await trailRead;                  // (what was stored is in front of what came since)
  trail = pruned(trail, Date.now());
  chrome.storage.local.set({ [LOG_KEY]: trail }).catch(() => {});
}
async function clearTrail() {
  await trailRead;
  trail = [];
  clearTimeout(writing);
  writing = null;
  chrome.storage.local.remove(LOG_KEY).catch(() => {});
  for (const p of readers) { try { p.postMessage({ cleared: true }); } catch { readers.delete(p); } }
}
// Only the side panel (an extension page) reads it: a content script shares the extension's id, so the page's address is checked too.
chrome.runtime.onConnect.addListener(p => {
  if (p.name !== 'actionlog') return;
  if (p.sender?.id !== chrome.runtime.id || !p.sender.url?.startsWith(`chrome-extension://${chrome.runtime.id}/`)) { p.disconnect(); return; }
  readers.add(p);
  p.onDisconnect.addListener(() => readers.delete(p));
  p.onMessage.addListener(m => { if (m?.clear) clearTrail(); });
  trailRead.then(() => { prune(); try { p.postMessage({ all: trail }); } catch { readers.delete(p); } });
});

// part: undefined for a call of an agent (it has a record of its own, made into an entry as it ends); the record of the call that this one is a part of (the click that download makes with
// a ref); null for a read that is only part of a reply (the listing after an action), which is an entry only when the user did not allow the page it asked about.
async function dispatch(s, name, args = {}, part) {
  if (s.ended) throw new Error('this session has ended');          // a call that was running when it did goes on to its end; what it would start after (a batch's next action, the listing) does not
  if (s.stopped && name !== 'tabs_context') throw new Error(`The user paused ${s.label} in the browser. Stop and tell the user; they resume it with the Resume button on the page or in the side panel, then tell you to go on.`);
  const rec = part ?? startRecord(name, args);
  s.busy++;
  if (s.collapsed) expand(s);
  if (name === 'navigate' || name === 'tabs_create') { args = { ...args, url: urlOf(args.url) }; learn(s.said, { task: args.task, model: args.model }); }
  retitle(s);
  pushStatus();
  const working = s.tabs.has(args.tabId ?? s.tabId) ? args.tabId ?? s.tabId : null;       // the tab this call is about, if the session has it
  if (working != null && part !== null && !READ_ONLY.has(name)) s.flying.set(working, rec);   // (gate says on it that the user allowed the action: a read does not come to gate)
  try {
    const own = args.expect != null && name !== 'browser_batch';                              // (a batch's own is its last action's)
    const before = await holding(s, args, name, own ? args.expect : null, rec);
    let r = await dispatchTool(s, name, args, rec);
    if (own) r = await expected(s, args, r, before);
    s.error = null;
    return r;
  } catch (e) {
    const said = await closedUnder(e, working);
    s.error = said.message;
    rec.error = said;
    throw said;
  } finally {
    if (s.flying.get(working) === rec) s.flying.delete(working);
    s.busy--;
    s.actions++;
    s.activityAt = Date.now();
    keepUp(s);                                      // (whatever the call was, and whether it worked)
    pushStatus();
    if (part === undefined || (part === null && rec.error?.refusal)) try { record(s, rec); } catch { /* the log is not the call: whatever goes wrong in it, the agent's call is as it was */ }
  }
}

// Only these can make the page open a tab (a popup or target=_blank), and tabs.onCreated reports it a moment later.
// They wait for it after running; every other tool returns as soon as it is done.
const OPENS_TABS = new Set(['left_click', 'double_click', 'triple_click', 'right_click', 'key', 'left_click_drag', 'type']);
const mayOpenTab = (name, args) => name === 'navigate' || name === 'form_input' || (name === 'computer' && OPENS_TABS.has(args.action));

// Pages an extension can neither open nor read: the browser's own, view-source: and the Web Store. A read of one hangs for the
// page deadline or fails with a raw error, and models go looking for hidden controls in view-source: first, so they are told at once.
const OFF_LIMITS = [
  [/^view-source:/i, 'view-source: pages are off limits: extensions cannot open or read them. Use get_page_text or read_page on the page itself'],
  [/^(chrome|chrome-extension|devtools|chrome-untrusted|edge|brave):|^about:(?!blank)/i, 'browser and extension pages are off limits'],
  [/^https?:\/\/(chromewebstore\.google\.com(?![\w.-])|chrome\.google\.com\/webstore)/i, 'the Chrome Web Store is off limits: extensions cannot read it'],
];
const offLimits = url => OFF_LIMITS.find(([re]) => re.test(url))?.[1];

// What an agent may open with navigate or tabs_create: a web page, or the blank page. javascript: would run a script in the page that the tab is on (checkSite sees no site in it), file:
// would let get_page_text read the user's disk, and data: and blob: draw pages that no site stands behind. (The browser's own pages are told by offLimits.) An address that is not one is
// left for the browser to say so.
function webOnly(url) {
  let u;
  try { u = new URL(fullUrl(String(url))); } catch { return ''; }
  if (/^https?:$/.test(u.protocol) || (u.protocol === 'about:' && u.pathname === 'blank')) return '';
  return `${u.protocol} addresses are not opened: an agent opens web pages (http: or https:) and about:blank. (javascript: would run a script in the page the tab is on, file: would read the user's disk.)`;
}

// What a call gives back is from the page: what it read, or what an action ended on. The page may not be the one whose site was looked at before the call (a link led on, a redirect, a
// click to a checkout, a tab that was still loading), so its address is looked at once more. Of a page that the user has not allowed yet nothing is given: what it shows is for read_page
// to give, after their answer. `was`: the address that was looked at.
async function vetted(s, tabId, was, r) {
  const now = await chrome.tabs.get(tabId).then(address, () => null);
  if (!now || now === was) return r;
  const q = await sayso(s, now);
  return q ? `Done. The page it ended on is on ${q.host}, which the user has not allowed yet, so what it shows is not given here: read_page asks them.` : r;
}
// The first reply that uses a tab says which tab it is, on its first line (a model cannot close or switch to "its tab" without the number, and spent 6.5% of its
// calls on finding it out): once for each tab. The side panel's agent works on the user's own tab and is not told.
function mention(s, tabId, r) {
  if (s.id === 'panel' || s.tabsTold.has(tabId)) return r;
  s.tabsTold.add(tabId);
  const tag = ` (tabId=${tabId})`;
  return typeof r === 'string' ? r.replace(/\n|$/, `${tag}$&`) : { ...r, text: r.text.replace(/\n|$/, `${tag}$&`) };
}

// tabs_close with no tabId: every tab this session opened is closed, grouped by Chrome or not, by the rules of tabs_close with a tabId (not those of the end of a session,
// which keeps what it is in doubt about: here the agent asked). A tab the user is using is handed over, not closed, and a tab that waits for the user (request_user) is left
// as it is. The reply says which went and which stayed, and why.
async function closeOwn(s) {
  if (!s.tabs.size) return 'No tabs to close: this session has none open.';
  const closed = [], left = [];
  for (const id of [...s.tabs]) {
    const g = s.groupId ? await chrome.tabGroups.get(s.groupId).catch(() => null) : null;      // (read again for each tab: the user may be at work meanwhile)
    const t = await chrome.tabs.get(id).catch(() => null);
    if (!t) continue;
    if (asks.has(id)) left.push(`Tab ${id} is not closed: it is waiting for the user (request_user).`);
    else if (theirs(s, t, g)) { await leave(s, t, g); disown(s, id); left.push(`Kept tab ${id}: the user is using it. It is no longer yours.`); }
    else if (!s.opened.has(id)) left.push(`Tab ${id} is not closed: this session did not open it.`);
    else if (await chrome.tabs.remove(id).then(() => true, () => false)) closed.push(id);
  }
  for (const id of closed) { s.tabs.delete(id); if (s.tabId === id) s.tabId = [...s.tabs].pop() ?? null; }       // (as onRemoved does, a moment later)
  persist();
  pushStatus();
  return [closed.length ? `Closed ${closed.map(id => `tabId=${id}`).join(', ')}. Current tab: ${s.tabId ?? 'none'}` : 'Closed no tabs.', ...left].join('\n');
}

// ---------- downloads ----------
// download: a file that the browser fetches for an agent (the user's sign-ins and cookies apply) and the absolute path it is saved at, so that an agent that can read the disk can use it.
// A session sees only the downloads it started, by id: with a url, by the click of a ref, or by an action of its own that started one (ownerOf). The user's other downloads are never listed
// to an agent, and a file that Chrome flags as dangerous is left for the user to keep or not (downloadSays).
const ACT_MS = 3000;           // a download that starts while a call acts on a tab, or this long after it did, is that call's
const CATCH_MS = 5000;         // how long download with a ref waits for its click to start one
const sleep = ms => new Promise(r => setTimeout(r, ms));
const starting = new Set();    // { url } of each download that the tool is starting: the item that opens for it is its own, not an action's (its event comes before the answer)
const attributing = new Set(); // downloads that are being traced to a session: a call that ends waits for them, so that its result has the note

// The calls that act on a tab (all but the reads), and when the last one on it ended. The built-in agent has no download tool to ask about one.
function acts(s, tabId, name) {
  if (READ_ONLY.has(name) || s.id === 'panel') return () => {};
  const a = s.acting.get(tabId) ?? s.acting.set(tabId, { n: 0, end: 0 }).get(tabId);
  a.n++;
  return () => { a.n--; a.end = Date.now(); };
}

// The session that started a download nobody asked for by name: the one with a call that acts, or acted a moment ago (ACT_MS), on a tab of the page it came from (or on any tab, when it
// says nothing of its page). Of two such sessions, the one that is waiting for a download (download with a ref) has it; else, and when there is none: nobody's, and not told to anyone.
async function ownerOf(item) {
  const now = Date.now(), found = [];
  for (const s of sessions.values()) {
    if (s.id === 'panel') continue;
    const tabs = new Set([...s.acting].filter(([, a]) => a.n > 0 || now - a.end < ACT_MS).map(([id]) => id));
    if (s.catching?.tabId != null) tabs.add(s.catching.tabId);
    for (const id of tabs) {
      const t = await chrome.tabs.get(id).catch(() => null);
      if (t && related(item, t.url)) { found.push({ s, tabId: id }); break; }
    }
  }
  const waiting = found.filter(f => f.s.catching), pick = waiting.length ? waiting : found;
  return pick.length === 1 ? pick[0] : null;
}

// Its name, for the note: a download has none for a moment (Chrome names it once it has the headers), so it is given a few tenths of a second.
async function named(item) {
  let now = item;
  for (let i = 0; i < 6 && !now?.filename; i++) { await sleep(50); [now] = await chrome.downloads.search({ id: item.id }); }
  return nameOf(now ?? item);
}

// A download has started: if an action of a session started it, the session has it (download with a ref is waiting for exactly this), else its next result says so.
async function attribute(item) {
  if ([...starting].some(m => m.url === item.url) || [...sessions.values()].some(x => x.downloads.has(item.id))) return;      // the tool's own
  const owner = await ownerOf(item);
  if (!owner) return;                                          // the user's or another program's
  const { s, tabId } = owner;
  s.downloads.add(item.id);
  if (s.catching) { s.catching.res(item); return; }
  note(tabId, `A download started: ${await named(item)} (id ${item.id}). Call download with id: ${item.id} to wait for it and get its path.`);
}
chrome.downloads.onCreated.addListener(item => {
  const p = attribute(item).catch(() => {}).finally(() => attributing.delete(p));
  attributing.add(p);
});

// download with a url: relative to the session's page, http(s) or data: only, and the site is allowed first, as for navigate. Chrome saves it in the Downloads folder (named by `filename`
// there, when given, and never over a file: it adds a number).
async function fetchDownload(s, args, rec) {
  const no = offLimits(args.url);
  if (no) throw new Error(no);
  if (args.tabId != null && !s.tabs.has(args.tabId)) throw new Error(`tab ${args.tabId} is not in this session; call tabs_context`);
  const tab = args.tabId ?? s.tabId;
  const got = downloadUrl(args.url, tab != null && s.tabs.has(tab) ? (await chrome.tabs.get(tab).catch(() => null))?.url : undefined);
  if (got.error) throw new Error(got.error);
  rec.url = got.url;                                                   // (the address of the file)
  await checkSite(s, got.url);
  const mark = { url: got.url };
  starting.add(mark);
  try {
    const id = await chrome.downloads.download({ url: got.url, saveAs: false, conflictAction: 'uniquify', ...(args.filename ? { filename: args.filename } : {}) });
    s.downloads.add(id);
    return id;
  } catch (e) {
    throw new Error(`Chrome would not start the download: ${e.message}`);
  } finally { starting.delete(mark); }
}

// download with a ref: the click is the computer tool's own, and the download it starts is the one that attribute() hands over, within CATCH_MS of the click.
async function clickDownload(s, args, rec) {
  let found;
  const caught = new Promise(res => { found = res; });
  s.catching = { tabId: args.tabId ?? s.tabId, res: found };
  try {
    const said = await dispatch(s, 'computer', { action: 'left_click', ref: args.ref, tabId: args.tabId }, rec);
    const item = await Promise.race([caught, sleep(CATCH_MS)]);
    if (!item) throw new Error(`The click was done, but no download started within ${CATCH_MS / 1000} s of it. The click said: ${said}`);
    return item.id;
  } finally { s.catching = null; }
}

// Wait in chunks, as request_user does: some harnesses time a call out at 60 s, and the download goes on in Chrome between calls. The wait is counted from the start of the call,
// which may have waited for the user to allow the site, or for a click.
async function download(s, args, rec) {
  const secs = Number(args.timeout_s ?? 50), ms = (Number.isFinite(secs) ? Math.min(Math.max(1, secs), 50) : 50) * 1000, start = Date.now();
  let id;
  if (args.id != null) {
    id = Number(args.id);
    if (!s.downloads.has(id)) throw new Error(`download ${id} is not a download of this session`);
  } else id = args.url != null ? await fetchDownload(s, args, rec) : await clickDownload(s, args, rec);
  s.activity = 'Waiting for a download';
  s.activityAt = Date.now();
  pushStatus();
  for (;;) {
    const item = (await chrome.downloads.search({ id }))[0], said = downloadSays(item);
    if (item) rec.note = nameOf(item);                                 // (the file's name, for the action log: not what is in it)
    if (said.end || Date.now() - start >= ms) return said.text;
    await sleep(250);
  }
}

async function dispatchTool(s, name, args, rec) {
  if ((name === 'navigate' || name === 'tabs_create') && typeof args.url === 'string' && !/^(back|forward)$/.test(args.url)) rec.url = fullUrl(args.url);       // (the address it asks for: the log has it when it is refused too)
  const hint = usage(name, args);
  if (hint) throw new Error(hint);
  if (name === 'tabs_context') {
    if (args.caps) return `sc-caps ${JSON.stringify({ caps: CAPS })}`;
    const list = await Promise.all([...s.tabs].map(id => chrome.tabs.get(id).then(async t =>
      `${t.id === s.tabId ? '* ' : '  '}tabId=${t.id} ${await pageLine(s, t)}`)));
    for (const id of s.tabs) s.tabsTold.add(id);
    return list.length ? list.join('\n') : 'No tabs yet. Any tool call (or tabs_create) opens one.';
  }
  if (name === 'tabs_create') {
    const no = offLimits(args.url || '') || (args.url ? webOnly(args.url) : '');
    if (no) throw new Error(no);
    if (args.url) await openSite(s, fullUrl(args.url));
    const id = await newTab(s, args.url && fullUrl(args.url), args.foreground);
    s.tabsTold.add(id);
    return `Created tabId=${id}`;
  }
  if (name === 'tabs_close') {
    if (args.tabId == null) { rec.note = 'all of the tabs this agent opened'; return closeOwn(s); }
    if (!s.tabs.has(args.tabId)) throw new Error(`tab ${args.tabId} is not in this session`);
    // The agents are told to close their tabs when they are done, so this is asked for often, and a tab the user is using is not the agent's to close: it is
    // handed over instead, as at the end of a session. Read straight before the close, as there.
    const g = s.groupId ? await chrome.tabGroups.get(s.groupId).catch(() => null) : null;
    const t = await chrome.tabs.get(args.tabId).catch(() => null);
    rec.url = t?.url || t?.pendingUrl || '';            // (a tab closed before its page has come has no address yet, only the one it is going to)
    if (t && theirs(s, t, g)) {
      dropAsk(t.id);
      await leave(s, t, g);
      disown(s, t.id);
      persist();
      return `Kept tab ${t.id}: the user is using it. It is no longer yours.`;
    }
    await chrome.tabs.remove(args.tabId);
    return `Closed tabId=${args.tabId}. Current tab: ${s.tabId ?? 'none'}`;
  }
  if (name === 'browser_batch') {
    // (A batch's reply is text: the picture of a screenshot is not in it, and the line that gives its size says so.)
    const noImage = t => t.replace(/^Screenshot \d+x\d+.*/, '$& No image: a batch gives none, so call screenshot on its own.');
    const lines = [];
    const actions = args.actions;
    for (let i = 0; i < actions.length; i++) {
      if (!actions[i]?.tool) { lines.push(`${i + 1}. FAILED an action needs a tool, e.g. {tool: "computer", args: {action: "left_click", ref: "ref_3"}}`); break; }
      // Accept {tool, args:{...}} and the flat {tool, action, ref, ...} that models often write, and a computer action as the tool:
      // {tool: "wait"} is {tool: "computer", action: "wait"}.
      let { tool, args: own, ...flat } = actions[i];
      let a = { ...flat, ...(own || {}) };
      const last = i === actions.length - 1 && args.expect != null, both = last && a.expect != null;       // an expect of the batch itself is the last action's, checked after its own
      if (last && !both) a.expect = args.expect;
      const act = actionOf({ action: tool });
      if (ACTIONS.includes(act)) { a = { action: act, ...a }; tool = 'computer'; }
      // What a list of results (find's matches, each field of form_input) or an expect says reads as the item's own: under it.
      const nest = t => tool === 'find' || (tool === 'form_input' && a.fields != null) || a.expect != null ? t.replace(/\n/g, '\n   ') : t;
      try {
        const before = both ? await holding(s, a, tool, args.expect) : null;
        let r = await dispatch(s, tool, tool === 'form_input' ? { ...a, inBatch: true } : a);       // (a field that is typed and not chosen is a failure here: more follows)
        if (both) r = await expected(s, { ...a, expect: args.expect }, r, before);
        lines.push(`${i + 1}. ${tool}${a.action ? ' ' + a.action : ''}: ${nest(noImage(typeof r === 'string' ? r : r.text))}`);
        if (dialogOf(a.tabId ?? s.tabId) && i + 1 < actions.length) { lines.push(`Stopped; ${actions.length - i - 1} later action(s) not run: the page is waiting on that dialog.`); break; }
      } catch (e) {
        lines.push(`${i + 1}. ${tool}${a.action ? ' ' + a.action : ''}: ${nest(e instanceof Unmet ? noImage(e.message) : `FAILED ${e.message}`)}`);
        if (i + 1 < actions.length) lines.push(`Stopped; ${actions.length - i - 1} later action(s) not run.`);
        break;
      }
    }
    return lines.join('\n');
  }
  if (name === 'request_user') {
    const tabId = await resolveTab(s, args);
    if (asks.has(tabId) && !args.user_done) rec.skip = true;                 // (the agent calls again while the user has not come: one hand-over, not a line for each call that waits)
    rec.note = args.user_done ? 'the user said they are done' : clean(args.reason, 100);
    const at = await chrome.tabs.get(tabId).catch(() => null);
    rec.url = at?.url ?? '';
    if (at) await needAccess(s, address(at));                                  // (the card is drawn in the page)
    return requestUser(s, tabId, args);
  }
  if (name === 'download') return download(s, args, rec);
  const fn = Object.hasOwn(tools, name) && tools[name];       // not a name every object has
  if (!fn) throw new Error(`unknown tool "${name}"`);
  const to = name === 'navigate' && !/^(back|forward)$/.test(args.url);        // (an address to open, not a step in the history)
  const no = name === 'navigate' && (offLimits(args.url || '') || (to ? webOnly(args.url) : ''));
  if (no) throw new Error(no);
  if (to) args = { ...args, url: fullUrl(args.url) };                          // (the tab is told the address that was looked at, and checked, here)
  const tabId = await resolveTab(s, args);
  if (!READ_ONLY.has(name) && !(name === 'computer' && args.action === 'screenshot') && !dialogOf(tabId)) await holds(tabId);       // (a screenshot is a read)
  const tab = await chrome.tabs.get(tabId);
  rec.url ||= tab.url || '';                           // (the page the call was made on: for navigate, the address it asks for)
  if (offLimits(tab.url || '') && !(name === 'computer' && args.action === 'screenshot')) {
    throw new Error('extensions cannot read this page (a browser page, view-source: or the Web Store). Open another tab with tabs_create, or close this one with tabs_close.');
  }
  const asked = dialogOf(tabId);                       // a confirm or prompt the page is waiting on: nothing else gets through
  if (asked && (!asked.told || !answers(name, args, asked))) return dialogLine(asked);        // (a question the agent has not been shown is shown first)
  await foreign(s, tabId, args, s.linked);
  let seen = args.url;                                         // (the address whose site was looked at: what the reply tells of another is looked at again, below)
  if (to) await openSite(s, args.url);                         // (the address it goes to: what is on the page it leaves is not read)
  else seen = await allowSite(s, tabId, address(tab));
  if (asks.has(tabId) && !READ_ONLY.has(name)) throw new Error(asks.get(tabId).result
    ? 'The user has answered your request_user in the browser. Call request_user to get their answer and the page they ended on.'
    : 'The user is handling this tab (request_user is pending). Call request_user again to wait for them, or with user_done: true if they told you they are finished.');
  const done = asked ? () => {} : await drawing(tabId, tab);       // (a page held by a dialog answers nothing but the dialog's answer, and the switch would wait for it)
  const over = acts(s, tabId, name);
  let r;
  try { r = await fn(tabId, args, s, rec); } catch (e) { if (e instanceof DialogOpen) return dialogLine(e.dialog); throw e; } finally { done(); over(); }       // the page opened a dialog meanwhile: that is the result
  if (!rec.stays) {                                            // (a navigate that turned out to be a download stays on its page, which it says by the same rule)
    const read = r;
    r = await vetted(s, tabId, seen, r);
    if (r !== read) undelivered(tabId);                      // (the page may count as shown what was not given: the next listing is whole, with its title and address)
  }
  await Promise.all(attributing);                      // a download that this call started is told in its result (attribute)
  if (mayOpenTab(name, args)) await new Promise(res => setTimeout(res, 50));   // let tabs.onCreated land for popups
  r = mention(s, tabId, r);
  const extra = [...(notes.get(tabId) || []), ...(s.tabId !== tabId ? notes.get(s.tabId) || [] : [])];
  notes.delete(tabId);
  const raised = dialogOf(tabId);                       // one this call raised (or the next one, after an answer): its question ends the result
  if (raised && raised !== asked) extra.push(dialogLine(raised));
  if (!extra.length) return r;
  return typeof r === 'string' ? `${r}\n${extra.join('\n')}` : { ...r, text: `${r.text}\n${extra.join('\n')}` };
}

// For harness calls, actions that can change the page return the fresh listing too,
// so the model doesn't spend a whole turn on read_page. Not while the page is still busy with the action's input.
const CHANGES_PAGE = new Set(['left_click', 'double_click', 'triple_click', 'key', 'scroll']);
async function withPage(s, tool, args, r) {
  const tab = args.tabId ?? s.tabId;
  // (type is one of them only when the page drew something while the text was typed: a suggestion list, a count; into a plain box it is one line, and no wait for the page.)
  const changes = tool === 'navigate' || tool === 'browser_batch' || (tool === 'computer' && (CHANGES_PAGE.has(args.action) || (args.action === 'type' && reacted(tab))));
  if (!changes || typeof r !== 'string' || busy(tab) || dialogOf(tab)) return r;       // a dialog blocks the page: a read would wait for nothing
  // After navigate, everything near the viewport; after any other action, only what is new or changed since the agent last saw the page.
  // Going back or forward is such an action when the page is the same document (a single-page app's own history): a new one is listed whole by itself.
  const whole = tool === 'navigate' && !/^(back|forward)$/.test(args.url);
  // (A dialog that the page opens while it is listed, after a fetch or a timer, ends that listing with its question: see call().)
  try {
    const listing = await dispatch(s, 'read_page', { tabId: args.tabId, filter: 'viewport', now: true, full: whole }, null);
    return `${r}${unchanged(tool, args, tab, listing)}\n\n${listing}`;
  } catch (e) {
    // The action started a navigation (a link, a form): wait for the new page and list it whole, rather than leave the agent guessing (it would take a screenshot).
    for (let i = 0; i < 20 && /did not respond/.test(e.message); i++) {
      await new Promise(res => setTimeout(res, 250));
      try { return `${r}\n\nA new page loaded:\n${await dispatch(s, 'read_page', { tabId: args.tabId, filter: 'viewport', now: true, full: true }, null)}`; } catch (e2) { e = e2; }
    }
    return `${r}\n\n(The page could not be listed after that: ${e.message})`;
  }
}

// A key press after which nothing is new or changed in the listing, and the page did not scroll, move its focus or change what is in the field that has it (tools.js says
// so): it did nothing that can be seen. Said as far as it was compared: the listing says what it compared (the controls and messages, the text of a small page), this says
// the rest, and no more ("nothing changed" is for the page, and a key may change its text, or its answer may be on the way).
// Models read "Pressed ctrl+r" as a reload; keys go to the page, so browser shortcuts do nothing: said of such a key whatever it did.
const NOTHING_NEW = /^Page now: no new or changed /m;
function unchanged(tool, args, tab, listing) {
  if (tool !== 'computer' || args.action !== 'key') return '';
  const stayed1 = stayed(tab), still = !!stayed1 && NOTHING_NEW.test(listing);
  const shortcut = /(^|\s)(ctrl|control|cmd|meta|alt)\+/i.test(String(args.text ?? args.value ?? args.key ?? ''));
  // (The focus in a frame of another site: its keys go there, and this page cannot tell what they did.)
  const said = [still && (stayed1.frame ? 'The page did not scroll. The focus is in a frame of another site: keys go there, and this page cannot say what they did (read_page lists the frame\'s controls).' : 'The page did not scroll and its focus did not move.'), shortcut && 'Keys go to the page, not to the browser: reload, find, zoom and new tab do nothing here.'].filter(Boolean);
  return said.length ? `\n${said.join(' ')}` : '';
}

const toContent = r => typeof r === 'string'
  ? [{ type: 'text', text: r }]
  : [{ type: 'text', text: r.text }, { type: 'image', data: r.image.data, mimeType: r.image.mimeType }];

// ---------- the end of a session ----------
// A session ends when its harness is gone: the MCP client exits (the host tells us with session_end) or the bridge goes (the host, and every
// client's connection with it). A Claude Code session is one MCP client for as long as Claude Code runs, so most never end by themselves
// while the user works: an idle one has its group collapsed instead, and the agent is told to close its tabs when its task is done.
// The tabs of a session that ends are closed, and with the last one the group, but only the tabs that nothing says are the user's (closable()).
// Everything else is left to the user, ungrouped: closing a tab loses the page the user may be in, so when in doubt it stays. The agent browser is the agents' own place: there, looking at
// a tab does not make it the user's (see theirs).
const IDLE_MS = 10 * 60 * 1000;      // a model's turn or a test run between two browser calls is a minute or three; ten is a task that has been left

// Sessions whose tabs are being looked at one by one (see tidy), and how many cleanups of each are running (the Close tabs button can overlap the end of the
// session): a tab the user goes to meanwhile is theirs even if they have left it again by the time its turn comes.
const winding = new Map();
// Going to a tab is the user's doing, with one exception: a tab that a page of the agent's has just opened, which Chrome brings to the front for a moment
// (the extension then puts the user back where they were). Only a visit more than a second after it opened counts for such a tab.
const byChrome = (s, tabId) => Date.now() - (s.pageOpened.get(tabId) ?? -Infinity) < 1000;
chrome.tabs.onActivated.addListener(({ tabId }) => {
  for (const s of [...sessions.values(), ...winding.keys()]) if (s.tabs.has(tabId) && !byChrome(s, tabId) && !s.kept.has(tabId)) { s.kept.add(tabId); persist(); }
});

// In the agent browser, unless settings say otherwise, looking at a tab does not keep it.
const closesLooked = () => bridge.role === 'agent' && doneTabs !== 'leave';
// Has the user made this tab theirs? By what they do on purpose, in either browser: they pinned it, made the group it is in their own (renamed or recoloured it), or took it out of the group
// the extension put it in. So does a hand-over they have not answered. And by looking at it (they are on it, have been to it, or selected it, or it was opened in front for them), except where
// closesLooked. A tab that nobody has touched is not theirs.
const theirs = (s, t, g) => t.pinned || (!!g && (g.title !== s.named || g.color !== s.groupColor)) || (s.grouped.has(t.id) && t.groupId !== s.groupId)
  || asks.has(t.id) || !!s.handed?.has(t.id) || (!closesLooked() && (s.kept.has(t.id) || t.active || t.highlighted));

// May this tab be closed when its session ends? Only if the agent opened it (or a page of the agent's did), it is still in the agent's group, and the
// group is as the extension left it, and the tab is not the user's (see theirs). g: the agent's group as it is now.
const closable = (s, t, g) => s.opened.has(t.id) && !!s.groupId && t.groupId === s.groupId && !!g && !theirs(s, t, g);

// A tab that stays with the user: the extension lets go of it (the debugger, and the glow, cursor and status line the agent left in it) and takes it out of
// the agent's group, unless the user has made that group their own, which is left whole with the name they gave it. gone: false for the side panel's agent, whose pause stays up.
async function leave(s, t, g, gone = true) {
  ov(t.id, 'hide', [gone]);
  await release(t.id);
  const claimed = !!g && (g.title !== s.named || g.color !== s.groupColor);
  if (!claimed && s.groupId && t.groupId === s.groupId) await chrome.tabs.ungroup(t.id).catch(() => {});
}
// ... and it is no longer the agent's, in a session that goes on.
function disown(s, id) {
  for (const set of [s.tabs, s.opened, s.grouped, s.kept]) set.delete(id);
  s.pageOpened?.delete(id);
  if (s.tabId === id) s.tabId = [...s.tabs].pop() ?? null;
}

// The session's tabs, one at a time, each read again just before it is closed: what is closable goes, the rest stays (see leave). live: the session goes
// on (the Close tabs button): a tab where the agent waits for the user is left as it is, and what stays is no longer the agent's.
async function tidy(s, live = false) {
  winding.set(s, (winding.get(s) ?? 0) + 1);
  const closed = [], kept = [];                                     // (what was done, for tabs_close to say)
  try {
    await loadPerms().catch(() => {});                              // (closesLooked goes by a setting: the sweep of a worker that has just started asks first)
    for (const id of [...s.tabs]) {
      if (live && asks.has(id)) continue;
      const g = s.groupId ? await chrome.tabGroups.get(s.groupId).catch(() => null) : null;
      const t = await chrome.tabs.get(id).catch(() => null);
      if (!t) continue;
      if (closable(s, t, g)) { await chrome.tabs.remove(id).then(() => closed.push(id), () => {}); continue; }
      await leave(s, t, g);
      kept.push(id);
      if (live) disown(s, id);
    }
  } finally { const running = winding.get(s) - 1; if (running) winding.set(s, running); else winding.delete(s); }
  return { closed, kept };
}

async function wrapUp(s) {
  s.ended = true;                                                                // a call that is still running must not open a tab for a session that is gone
  sessions.delete(s.id);
  persist();
  pushStatus();
  for (const p of [...prompts.values()]) if (p.s === s) {
    const other = p.kind === 'access' && [...sessions.values()].find(x => x.lacks);
    if (other) { p.s = other; continue; }                                        // (others wait for it too: it goes on as theirs)
    if (!p.choice) answer(p, 'deny');
    prompts.delete(p.id);
  }
  await tidy(s);                                                                 // (a tab where the user is answering a hand-over stays, see theirs)
  for (const tabId of s.tabs) dropAsk(tabId);
  pushStatus();
}

// The Close tabs button of an agent's card in the side panel: the same cleanup, now, for a session that goes on.
async function closeTabs(s) {
  await tidy(s, true);
  persist();
  pushStatus();
}

// Chrome stops a service worker now and then, and the sessions of the one that goes are gone with it: the host, and every client's connection with it,
// is the worker's own. The tabs those sessions opened are still in the browser, so what a session owns is written to chrome.storage.session (it outlives a
// worker, not the browser session or an extension reload, which is as long as a tab id means the same tab) under the key of the worker that wrote it. A worker
// that starts finds the keys of the workers before it, and cleans up the sessions the bridge no longer knows by the same rules (tidy): the bridge's clients
// are the old worker's, so none of those can be there, but for a named session (the CLI's), whose client comes back by name and has nothing to end.
const EPOCH = crypto.randomUUID();
let saving = null;
function persist() {
  saving ??= setTimeout(() => {
    saving = null;
    const mine = Object.fromEntries([...sessions.values()].filter(s => s.id !== 'panel' && s.opened.size).map(s =>
      [s.id, { id: s.id, groupId: s.groupId ?? null, groupColor: s.groupColor, named: s.named, tabs: [...s.tabs], opened: [...s.opened], kept: [...s.kept], handed: [...s.tabs].filter(id => asks.has(id)) }]));
    chrome.storage.session.set({ [`sessions:${EPOCH}`]: mine }).catch(() => {});
  }, 150);
}
async function sweepBefore() {
  const stored = await chrome.storage.session.get(null);
  await bridgeKept;                              // (what stays goes by which browser this is, see theirs)
  for (const [key, was] of Object.entries(stored)) {
    if (!key.startsWith('sessions:') || key === `sessions:${EPOCH}`) continue;
    for (const rec of Object.values(was)) {
      if (/^c\d+$/.test(rec.id)) await tidy({ ...rec, tabs: new Set(rec.tabs), opened: new Set(rec.opened), kept: new Set(rec.kept), handed: new Set(rec.handed), grouped: new Set(), pageOpened: new Map() });
    }
    await chrome.storage.session.remove(key);
  }
}
sweepBefore().catch(() => {});

// A card in a tab for an agent that is gone: the tab stays with the user, the question goes.
function dropAsk(tabId) {
  const a = asks.get(tabId);
  if (!a) return;
  a.result = 'declined';
  for (const w of a.waiters) w();
  asks.delete(tabId);
  chrome.notifications?.clear(`ask-${tabId}`);
  ov(tabId, 'clearAsk');
}

// A session that has made no call for IDLE_MS has its group collapsed: out of the way, not closed, and open again by the agent's next call.
// Not one waiting for the user, and never a group with the tab a window is showing: Chrome would take the user to another tab to hide it.
async function collapseIdle() {
  const now = Date.now();
  const shown = new Set((await chrome.tabs.query({ active: true })).map(t => t.id));
  for (const s of sessions.values()) {
    if (s.id === 'panel' || !s.groupId || s.collapsed || s.busy || now - Math.max(s.activityAt, s.since) < IDLE_MS) continue;
    if ([...asks.values()].some(a => a.session === s) || [...prompts.values()].some(p => p.s === s && !p.choice)) continue;
    if ([...s.tabs].some(id => shown.has(id))) continue;
    s.collapsed = true;
    chrome.tabGroups.update(s.groupId, { collapsed: true }).catch(() => { s.collapsed = false; });
  }
}
function expand(s) {
  s.collapsed = false;
  if (s.groupId) chrome.tabGroups.update(s.groupId, { collapsed: false }).catch(() => {});
}

// ---------- where agents work ----------
// In this Chrome, or in a separate browser of their own (the agent browser). Each agent session has a place (s.place: 'agent', 'main', or none yet): asked of the user at its first call, or
// taken from the choice for every agent (the question's tick, or settings), and changed by "Move to ..." on its card. A call that is for the other browser is answered `moved`, and the bridge
// sends it there. The host keeps the choice in a file that the hosts of both browsers read, and says it with its hello, with each call and after it has written it ({type: 'choice'}). Only
// where the host says that a separate browser can run (canChoose) is anything asked or moved, and never for a client that names its browser (SC_BROWSER: pinned).
// The choice told to the host that it has not said back yet (undefined: none is on its way; null: "ask each" is): a call may still carry the one it replaces, read before the host wrote it.
let sent;

// The choice as it is now: shown by settings, kept for a worker that starts with no host, and the answer to a question that is open.
function learnChoice(choice) {
  if (choice) for (const p of prompts.values()) if (p.kind === 'browser') answer(p, choice);
  if (choice === bridge.choice) return;
  bridge.choice = choice;
  chrome.storage.local.set({ bridgeChoice: choice });
  pushStatus();
}
// The user's choice for every agent (null: each is asked), made here: the host writes it down.
function choose(choice) {
  sent = choice;
  try { port?.postMessage({ type: 'choose', choice }); } catch { /* the host is gone: the next one says what its file holds */ }
  learnChoice(choice);
}

const otherRole = () => bridge.role === 'agent' ? 'main' : 'agent';
const choosing = s => [...prompts.values()].some(p => p.kind === 'browser' && p.s === s);       // (its question is open)
// The card's "Move to ..." button: for a bridge's agents (not the side panel's own) where a separate browser can run, but for those that SC_BROWSER pins.
const movable = s => bridge.canChoose && s.id !== 'panel' && !s.pinned && !choosing(s);
// A session's place (s.place), with the mark of a "Move to ..." that is not carried out yet (s.clicked: true; 'told' once its agent was told). Of a named one (the CLI's: each call is a
// process of its own that starts at the default browser again, so it is sent on every time) both are also in storage, as what is kept of sessions is, for a worker that starts over.
function keep(s) {
  if (s.id.startsWith('n:')) chrome.storage.session.set({ [`place:${s.id}`]: s.place, [`clicked:${s.id}`]: s.clicked }).catch(() => {});
  pushStatus();
}
function placed(s, where) {
  if (s.place === where) return;
  s.place = where;
  keep(s);
}
// What a worker before this one kept of a named session (a call that came with this one may have placed it meanwhile).
async function recall(s) {
  const at = `place:${s.id}`, mark = `clicked:${s.id}`, kept = await chrome.storage.session.get([at, mark]);
  if (s.place === undefined) { s.place = kept[at] ?? null; s.clicked = kept[mark] ?? false; }
}

// Where a call of a harness goes, before it does anything: null, it runs here; else the other browser. A paused agent stays: it is told to stop.
// moved: true, which the host says with the first call of a connection, is a connection that the client opened for this browser because one answered `moved`, so by the user's decision: the
// session is placed here, never asked about or sent back. But a "Move to ..." clicked here that is not carried out yet goes first: then this is a named session, sent on by a browser that
// does not know of the click, and it is sent back.
async function otherBrowser(s, msg) {
  if (s.place === undefined && s.id.startsWith('n:')) await recall(s);
  if (msg.moved && !s.clicked) placed(s, bridge.role);
  if (!bridge.canChoose || msg.pinned || (msg.tool === 'tabs_context' && msg.args?.caps)) return null;       // (caps: the bridge finds out what the extension can do)
  if (!s.place) {                                    // its first call: the choice for every agent, or the question; the agent browser takes it as here
    if (bridge.choice || bridge.role !== 'main') placed(s, bridge.choice || bridge.role);
    else await askWhere(s, msg);
  }
  return s.place && s.place !== bridge.role && !s.stopped ? s.place : null;
}

// The question, one window at a time: another session's is waited for first, and its tick answers this one too. The answer is the session's place (see answer).
async function askWhere(s, msg) {
  const key = `browser|${s.id}`, until = Date.now() + 45000;
  const waiting = 'Waiting for the user to choose where agents work: a question is open in the browser. Tell the user, or call again to keep waiting.';
  learn(s.said, msg.args || {});                     // (its card says that it waits, with the task and model of a first navigate)
  retitle(s);
  for (let other; !bridge.choice && (other = [...prompts.values()].find(p => p.kind === 'browser' && p.key !== key)); ) {
    if (Date.now() >= until) throw new Error(waiting);
    await settle1s(other);
  }
  if (s.ended || s.place) return;
  if (bridge.choice) placed(s, bridge.choice);
  else await askUser(s, { kind: 'browser', key, what: 'use the browser', waiting, until });
}

const PLACES = { agent: 'a separate browser', main: 'their everyday Chrome' };
// `moved`: not run, it is for the other browser. An agent at work here (it has tabs) was moved by the user: it is told so, and where it was, to open that page again there, unless its call
// stands on its own and simply goes on there. It is told once: the next call of it, which a named session starts at the default browser and brings here again, goes on without a word, and
// with that the click is carried out. A named session's tabs are closed by the rules for the end of a session (an MCP client's connection ends, which does that).
async function movedAway(s, msg, to) {
  const alone = msg.tool === 'tabs_create' || msg.tool === 'tabs_context' || (msg.tool === 'navigate' && !/^(back|forward)$/.test(msg.args?.url));
  let told;
  if (s.tabs.size && !alone && s.clicked === true) {       // (once for a click: a tab may still be here afterwards, of a session that was busy or in a hand-over)
    const t = await chrome.tabs.get(s.tabId).catch(() => null);
    told = `The user moved you to ${PLACES[to]}, which has its own sign-ins. This call was not run, and your tabs did not come with you.`
      + `${t ? ` You were on: ${await pageLine(s, t)}.` : ''} Open what you need again with navigate, then go on.`;
  }
  const mark = told ? 'told' : false;
  if (s.clicked !== mark) { s.clicked = mark; keep(s); }
  if (s.id.startsWith('n:') && s.tabs.size && !s.busy) closeTabs(s);       // (a tab where the user is answering a hand-over stays, as with the Close tabs button)
  // (error: for a bridge that does not know `moved`, an older copy of it)
  return { id: msg.id, moved: to, ...(told && { told }), error: `This was not done: the user wants you in ${PLACES[to]}, and these browser tools are too old to go there. `
    + 'Ask the user to run `npx superficial-control setup` and restart this agent, or to move it back on its card in the Superficial side panel.' };
}

// ---------- native bridge ----------
let port = null, retry = null;
// Shown on the welcome page and in the side panel. `role` is which browser this is: 'agent' (the agent browser, a Chrome of its own
// for agents), 'main' (the user's own Chrome) or null (no host has said, and none did before). `cmd` is what opens the agent browser.
// canChoose and choice: see "where agents work".
const bridge = { connected: false, error: null, role: null, cmd: null, canChoose: false, choice: null };
// The host's hello says which browser this is, and it is kept in storage: a snapshot from a worker that has just started, or whose host
// is away, still says so, and the pages keep their wording. Every snapshot waits for this read; a hello that came first is newer.
// A read that fails leaves the role unknown (the user's own Chrome's wording) until a hello says otherwise: it must not fail the snapshots.
const bridgeKept = chrome.storage.local.get(['bridgeRole', 'bridgeCmd', 'bridgeCanChoose', 'bridgeChoice']).then(k => {
  if (bridge.role) return;
  bridge.role = k.bridgeRole ?? null;
  bridge.cmd = k.bridgeCmd ?? null;
  bridge.canChoose = !!k.bridgeCanChoose;
  bridge.choice = k.bridgeChoice ?? null;
}).catch(() => {});
function connect() {
  if (port) return;
  clearTimeout(retry);
  const p = port = chrome.runtime.connectNative(HOST);
  let greeted = false;                                // this host has said hello: it is installed, and it starts
  // An answer goes back over the port that its call came from. A host that takes over counts its calls from 1 again and would hand one agent another's page; the one that is gone takes nothing.
  const reply = m => { try { p.postMessage(m); } catch { /* that host is gone, and its clients with it */ } };
  p.onMessage.addListener(async msg => {
    if (msg.type === 'hello') {
      greeted = true; bridge.connected = true; bridge.error = null;
      bridge.role = msg.role === 'agent' ? 'agent' : 'main';      // a host from before roles only ever served the user's own Chrome
      bridge.cmd = msg.cmd || null;
      bridge.canChoose = !!msg.canChoose;                          // a host from before the choice says nothing of it: all is as it was
      sent = undefined;
      learnChoice(msg.choice ?? null);
      chrome.storage.local.set({ bridgeRole: bridge.role, bridgeCmd: bridge.cmd, bridgeCanChoose: bridge.canChoose, bridgeChoice: bridge.choice });
      pushStatus();
      return;
    }
    if (msg.type === 'choice') { sent = undefined; learnChoice(msg.choice ?? null); return; }
    if (msg.type === 'session_end') { const gone = sessions.get(msg.session); if (gone) await wrapUp(gone); return; }
    const s = session(msg.session, msg.name);
    if (msg.who) { learn(s.who, msg.who); s.who.via = msg.who.via || s.who.via; }
    s.pinned = !!msg.pinned;
    learnChoice(sent !== undefined ? sent : msg.choice ?? null);       // (as the host's file has it for this call)
    try {
      const to = await otherBrowser(s, msg);
      if (to) return reply(await movedAway(s, msg, to));
      const r = await dispatch(s, msg.tool, msg.args);
      reply({ id: msg.id, content: toContent(await withPage(s, msg.tool, msg.args || {}, r)) });
    } catch (e) {
      reply({ id: msg.id, error: e instanceof Unmet ? await withPage(s, msg.tool, msg.args || {}, e.message) : e.message });       // (an expect that failed: the action was done, and the page is listed as after any action)
    }
  });
  p.onDisconnect.addListener(() => {
    console.log('bridge disconnected:', chrome.runtime.lastError?.message);
    bridge.connected = false;
    bridge.error = chrome.runtime.lastError?.message || null;
    for (const gone of [...sessions.values()]) if (/^c\d+$/.test(gone.id)) wrapUp(gone);       // the host took every client's connection with it (named ones, the CLI's, reconnect by name)
    pushStatus();
    port = null;
    // A host that had said hello is tried again soon. One that never did (not installed, or it fails as it starts) is left to the heartbeat, and to a page that shows the status (see below).
    if (greeted || watchers.size) retry = setTimeout(connect, 2000);
  });
}
connect();
chrome.runtime.onStartup.addListener(connect);
// Status for the welcome page and the side panel's agent list: pushed over a "status" port (see below), or asked for
// with {sc:'bridge'} by pages from before the port. Only extension pages may have either (content scripts share the
// extension id, so the sender URL is checked too).
async function sessionInfo(s) {
  const ask = [...asks.values()].find(a => a.session === s && !a.result);
  const perm = [...prompts.values()].find(p => !p.choice && (p.s === s || (p.kind === 'access' && s.lacks)));
  const ids = s.last != null && !s.tabs.has(s.last) ? [s.last, ...s.tabs] : [...s.tabs];
  const tabs = (await Promise.all(ids.map(id => chrome.tabs.get(id).catch(() => null)))).filter(Boolean)
    .map(t => ({ id: t.id, windowId: t.windowId, title: t.title, url: t.url, icon: t.favIconUrl, current: t.id === (s.tabId ?? s.last), loading: t.status === 'loading' }));
  const state = ask || perm ? 'waiting' : s.stopped ? 'paused' : s.busy ? 'working' : 'idle';
  const activity = ask ? `Waiting for you: ${ask.why}` : perm ? `Waiting for you to ${perm.kind === 'browser' ? 'choose where this agent works' : `allow ${perm.line}`}` : s.activity;
  return { id: s.id, label: s.label, title: s.title, task: known(s, 'task'), project: known(s, 'project'),
    model: s.id === 'panel' ? s.label : known(s, 'model'), via: s.who.via, color: s.color, panel: s.id === 'panel', state, activity, activityAt: s.activityAt,
    actions: s.actions, error: s.error, since: s.since, paused: s.stopped, tabs, waitTab: ask ? [...asks].find(([, a]) => a === ask)?.[0] ?? null : null, permWindow: perm?.windowId ?? null,
    moveTo: movable(s) ? otherRole() : null, going: movable(s) && !!s.place && s.place !== bridge.role,       // (its card: see "where agents work")
    closesLooked: closesLooked() };
}
async function statusSnapshot() {
  await bridgeKept;
  const list = (await Promise.all([...sessions.values()].filter(s => live(s) || choosing(s)).map(sessionInfo))).filter(x => x.tabs.length || x.state !== 'idle');       // (choosing: its first call has not run)
  return { ...bridge, agents: [...new Set(list.filter(x => !x.panel).map(x => x.label))], sessions: list };
}
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!['bridge', 'session-pause', 'session-close', 'session-move', 'choose'].includes(msg?.sc) || sender.id !== chrome.runtime.id || !sender.url?.startsWith(`chrome-extension://${chrome.runtime.id}/`)) return;
  if (msg.sc === 'choose') { if (msg.choice === null || ANSWERS.browser.includes(msg.choice)) choose(msg.choice); reply(true); return; }       // (the side panel's settings)
  if (msg.sc === 'session-move') {       // (the card's "Move to ..."; again takes it back)
    const s = sessions.get(msg.id);
    if (s && movable(s)) {
      s.place = s.place === otherRole() ? bridge.role : otherRole();
      s.clicked = s.place !== bridge.role;       // (not carried out yet: see otherBrowser)
      keep(s);
    }
    reply(true); return;
  }
  if (msg.sc === 'session-pause') { const s = sessions.get(msg.id); if (s) setPaused(s, msg.pause); reply(true); return; }
  if (msg.sc === 'session-close') {
    const s = sessions.get(msg.id);
    if (!s || s.id === 'panel') { reply(false); return; }                  // the built-in agent works on the user's own tabs
    closeTabs(s).then(() => reply(true), () => reply(false));
    return true;
  }
  statusSnapshot().then(reply);
  return true;
});

// ---------- status push ----------
// Extension pages that show the status (the side panel, the welcome page) keep a "status" port open. They get a
// snapshot when they connect and another whenever something they show may have changed; with no port open, nothing is built.
const watchers = new Set();
let pushTimer = null, pushing = false, pushStale = false, pushedAt = 0;

// Ask for a snapshot. At most one goes out per 100 ms: a change that comes while one is waiting or being built is
// covered by it or by the one right after, so the last state always gets sent.
function pushStatus() {
  if (!watchers.size) return;
  pushStale = true;
  if (!pushTimer && !pushing) pushTimer = setTimeout(sendStatus, Math.max(0, pushedAt + 100 - performance.now()));
}
async function sendStatus() {
  pushTimer = null;
  if (!watchers.size) return;
  pushing = true; pushStale = false;
  try {
    const snapshot = await statusSnapshot();
    for (const p of watchers) { try { p.postMessage(snapshot); } catch { watchers.delete(p); } }   // the page closed just now
    pushedAt = performance.now();
  } finally {
    pushing = false;
    if (pushStale) pushStatus();
  }
}
chrome.runtime.onConnect.addListener(p => {
  if (p.name !== 'status') return;
  if (p.sender?.id !== chrome.runtime.id || !p.sender.url?.startsWith(`chrome-extension://${chrome.runtime.id}/`)) { p.disconnect(); return; }
  watchers.add(p);
  p.onDisconnect.addListener(() => watchers.delete(p));
  connect();                        // a page that looks has the host tried at once (right after the setup there is one), and every 2 s while it is open
  pushStatus();
});
// A tab of an agent got a new title, icon, address or load state, or moved to another window.
const inSession = id => [...sessions.values()].some(s => s.tabs.has(id) || s.last === id);
chrome.tabs.onUpdated.addListener(id => { if (watchers.size && inSession(id)) pushStatus(); });
chrome.tabs.onAttached.addListener(id => { if (watchers.size && inSession(id)) pushStatus(); });

// First install: show how to connect coding agents (the side panel's own agent is optional).
chrome.runtime.onInstalled.addListener(d => { if (d.reason === 'install') chrome.tabs.create({ url: 'welcome.html' }); });

// Keep the bridge up. Chrome stops an idle service worker (which closes the native port and the host);
// a periodic message resets the idle timer, and an alarm wakes a stopped worker so it reconnects.
setInterval(() => { try { port?.postMessage({ type: 'ping' }); } catch { /* reconnect handles it */ } }, 20000);
chrome.alarms.create('bridge-heartbeat', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'bridge-heartbeat') { connect(); collapseIdle().catch(() => {}); trailRead.then(prune); } });

// ---------- side panel ----------
const panels = new Set();                 // the ports of the side panels that are open
// A run of the side panel's agent is over, and the tab it worked on is the user's own: the debugger (which answers its alerts for them), the agent's group (tabs they open from it would
// join it) and the session's hold on it go, and the next message takes the tab again. A pause is the user's: a paused agent keeps the tab, where its card and its pill have the Resume button.
async function handBack(s, tabId) {
  if (!s.stopped) { disown(s, tabId); s.last = tabId; }       // (before the first wait: a message that comes now takes the tab again. Its card goes on saying where it worked)
  const t = await chrome.tabs.get(tabId).catch(() => null);
  if (t) await leave(s, t, s.groupId ? await chrome.tabGroups.get(s.groupId).catch(() => null) : null, false);
  pushStatus();
}
chrome.runtime.onConnect.addListener(p => {
  if (p.name !== 'panel') return;
  if (p.sender?.id !== chrome.runtime.id || !p.sender.url?.startsWith(`chrome-extension://${chrome.runtime.id}/`)) { p.disconnect(); return; }
  panels.add(p);
  // "Allow for this session" lasts, for the built-in agent, as long as a side panel is open.
  p.onDisconnect.addListener(() => { panels.delete(p); if (!panels.size) sessions.get('panel')?.allowed?.clear(); });
  p.onMessage.addListener(async msg => {
    if (msg.ended) {                    // its run is over (answered, failed or stopped): the overlay goes at once, as a session's does when it ends (a pause stays: it is the user's)
      const s = sessions.get('panel');
      if (s?.tabs.has(msg.tabId)) await handBack(s, msg.tabId);
      return;
    }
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
