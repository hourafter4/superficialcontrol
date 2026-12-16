// Service worker: sessions, tab ownership, and the two ways in —
// the native bridge (external harnesses via MCP/CLI) and the side panel (built-in agent).
import { tools, notes, note, call, ov, pageOpener, busy, keepUp, lights, pillTab, ACTIONS, actionOf, urlOf, usage, bind, foreign, dialogOf, dialogLine, answers, release, drawing, stayed, DialogOpen, expectOf, expectProblem, beforehand, verify, verdict, fieldsOf, EXPECT_MS } from './tools.js';
import { downloadSays, downloadUrl, nameOf, related } from './downloads.js';
import { sensitiveUrl } from './sensitive.js';
import { riskyAction } from './risky.js';

const HOST = 'com.superficialcontrol.bridge';
const COLORS = [['#8958FE', 'purple'], ['#2F6FEB', 'blue'], ['#0D9488', 'cyan'], ['#D97706', 'yellow'], ['#DB2777', 'pink']];   // an agent's colour and the tab group colour that matches it
// What this extension does that an older one does not, for the bridge to ask for (tabs_context with caps: true) before it sends an argument
// that needs it: an older extension would ignore the argument and report success (bridge/compat.js).
const CAPS = ['to_text', 'find', 'expect', 'fields', 'download'];
const sessions = new Map();   // id -> { id, label, title, color, groupColor, tabs:Set, tabId, groupId }
let colorIdx = 0;

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

function session(id, label) {
  let s = sessions.get(id);
  if (!s) {
    const [color, groupColor] = COLORS[colorIdx++ % COLORS.length];
    s = { id, label: clean(label, 40) || id, color, groupColor, tabs: new Set(), tabId: null, who: {}, said: {}, title: '',
      busy: 0, actions: 0, activity: '', activityAt: 0, error: null, stopped: false, since: Date.now(),
      opened: new Set(), pageOpened: new Map(), grouped: new Set(), kept: new Set(), named: '', collapsed: false,   // see "the end of a session"
      tabsTold: new Set(),                                          // the tabs whose id the agent has been told (see mention)
      downloads: new Set(), acting: new Map(), catching: null,      // see "downloads"
      onActivity: pushStatus };   // tools.js calls it when `activity` changes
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
const live = s => s.tabs.size > 0 || s.busy > 0;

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

// Agent tabs open in the background so they don't pull the user away, unless the agent asks for the front.
async function newTab(s, url = 'about:blank', foreground = false) {
  const t = await chrome.tabs.create({ url, active: !!foreground });
  made.add(t.id);
  s.opened.add(t.id);
  if (foreground) s.kept.add(t.id);                     // opened for the user to watch: the end of the session does not close it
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
  if (!a || msg?.sc !== 'user') return;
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
    s.kept.add(tabId);                                   // handed over: it stays when the session ends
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
  chrome.notifications?.clear(`ask-${tabId}`);
  ov(tabId, 'clearAsk');
  const t = await chrome.tabs.get(tabId);
  if (a.result === 'declined') return `The user declined ("${a.why}"). Don't retry this; tell the user what you couldn't do.`;
  return `The user is done ("${a.why}"). Page now: ${t.title} — ${t.url}\n${await dispatch(s, 'read_page', { tabId, full: true }).catch(() => '')}`;
}

// ---------- site permissions ----------
// Like Claude in Chrome: before an agent first reads or acts on a site, the user allows it (for this agent's
// session, or always) or says no. The prompt is an extension window: page scripts can't reach it, and agents
// can't either (it isn't in any session, and the window id is checked).
// Settings, "Site access": ask for every new site ('ask'), ask only for a sensitive one (sensitive.js) and before the agent types a password, a card or a one-time code, or presses the
// submit of a form that has one, on a site that is not allowed yet ('sensitive'; see guard), or never ('act').
// The same window asks before an action that "Before an agent acts for you" names (confirmActions, see guard): kind 'act', answered Allow (this one action) or Don't allow.
const prompts = new Map();   // id -> { id, key, kind, host, line, what, why, s, windowId, choice, fresh, taken, waiters: Set<fn> }
const hostOf = url => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.host : null; } catch { return null; } };
const fullUrl = url => /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : 'https://' + url;
const settle1s = p => new Promise(res => { const t = setTimeout(done, 1000); function done() { clearTimeout(t); p.waiters.delete(done); res(); } p.waiters.add(done); });
const ANSWERS = { site: ['session', 'always', 'deny'], field: ['session', 'always', 'deny'], act: ['allow', 'deny'] };
const KEEP_ANSWER_MS = 120000;   // an answer that its call did not wait for (the agent gave up at 45 s) is kept this long for the call that comes again

// The mode, the confirm level and the always-allowed sites are read from storage once and kept current by onChanged,
// so checkSite doesn't wait on a storage read in front of every tool call. A read that fails is not kept:
// the next checkSite reads again.
let permMode, confirmActions, sites = {}, permsLoaded;
const loadPerms = () => permsLoaded ||= chrome.storage.local.get(['permMode', 'confirmActions', 'sites'])
  .then(v => { permMode = v.permMode; confirmActions = v.confirmActions; sites = v.sites || {}; }, e => { permsLoaded = null; throw e; });
loadPerms().catch(() => {});
chrome.storage.onChanged.addListener(c => {
  if (c.permMode) permMode = c.permMode.newValue;
  if (c.confirmActions) confirmActions = c.confirmActions.newValue;
  if (c.sites) sites = c.sites.newValue || {};
});
const confirmLevel = () => confirmActions === 'all' || confirmActions === 'off' ? confirmActions : 'money';       // (not set: the default, which asks before it buys, pays or deletes)

function answer(p, choice) {
  if (p.choice) return;
  p.choice = choice;
  p.fresh = Date.now() + KEEP_ANSWER_MS;
  if (p.kind !== 'act' && choice !== 'deny') (p.s.allowed ||= new Set()).add(p.host);
  if (choice === 'always') chrome.storage.local.get('sites').then(v => chrome.storage.local.set({ sites: { ...v.sites, [p.host]: true } }));
  for (const w of p.waiters) w();
  pushStatus();
  if (p.windowId != null) chrome.windows.remove(p.windowId).catch(() => {});
}

// One window for each question, shared by the calls that ask it (an agent that gave up waiting calls again and finds it, answered or not), and the answer of a call that waited.
// Up to 45 s per call: harnesses time out tool calls at about 60 s, and the prompt stays open if this call gives up first. spec: { kind, key, host, line, what, why, waiting, no }.
// An allowed action is allowed once: the call that takes the answer is the one that goes on.
async function askUser(s, spec) {
  for (const [id, x] of prompts) if (x.choice && Date.now() >= x.fresh) prompts.delete(id);       // (an answer that nobody came back for)
  let p = [...prompts.values()].find(x => x.key === spec.key && !x.taken && (!x.choice || Date.now() < x.fresh));
  if (!p) {
    p = { id: crypto.randomUUID(), ...spec, s, windowId: null, choice: null, waiters: new Set() };
    prompts.set(p.id, p);
    pushStatus();
    const w = await chrome.windows.create({ url: `permission.html?id=${p.id}`, type: 'popup', width: 440, height: 360, focused: true });
    p.windowId = w.id;
    pushStatus();
  }
  const until = Date.now() + 45000;
  while (!p.choice && Date.now() < until) await settle1s(p);
  if (!p.choice) throw new Error(spec.waiting);
  if (p.taken && p.choice === 'allow') return askUser(s, spec);       // (two calls waited for one action, and the other took the Allow: this one asks again)
  p.taken = true;
  prompts.delete(p.id);
  if (p.choice === 'deny') throw new Error(spec.no);
}

// before: set when the call is about a field or a form that 'sensitive' mode asks about even on a site that is not sensitive: what the agent is about to do ("type into a password field").
async function checkSite(s, url, before) {
  const host = hostOf(url);
  if (!host || s.allowed?.has(host)) return;
  await loadPerms();
  if (permMode === 'act' || sites[host]) return;
  let why = '';
  if (permMode === 'sensitive') {
    const sens = sensitiveUrl(url);
    if (!sens.sensitive && !before) return;
    why = sens.sensitive ? sens.why : '';
  }
  const doing = before ? ` to ${before}` : '';
  await askUser(s, {
    kind: before && !why ? 'field' : 'site', key: `${s.id}|${host}`, host, why, what: before || '', line: before ? `${before} on ${host}` : host,
    waiting: `Waiting for the user to allow ${s.label}${doing} on ${host}: a prompt is open in the browser. Tell the user, or call again to keep waiting.`,
    no: `The user did not allow ${s.label}${doing} on ${host}. Don't retry; tell the user what you couldn't do.`,
  });
}

chrome.windows.onRemoved.addListener(id => {
  for (const p of prompts.values()) if (p.windowId === id) { p.windowId = null; answer(p, 'deny'); }
});
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const p = msg?.sc?.startsWith?.('perm') && prompts.get(msg.id);
  if (!p || sender.id !== chrome.runtime.id || sender.tab?.windowId !== p.windowId) return;   // only the prompt window itself
  if (msg.sc === 'perm-info') reply({ kind: p.kind, host: p.host, why: p.why, what: p.what, label: p.s.label, color: p.s.color, panel: p.s.id === 'panel' });
  if (msg.sc === 'perm' && ANSWERS[p.kind].includes(msg.choice)) answer(p, msg.choice);
});

// ---------- asking before an action ----------
// guard runs before a click, a typed text, a key or a form field is set, with the page it is on, and asks the user when settings say so:
//   'sensitive' site access: typing into a password, card or one-time-code field, or pressing the submit of a form that has one, on a site that is not allowed yet;
//   "Before an agent acts for you": a click, or an Enter or Space that presses a button, or an Enter in a field that submits a form, on a control whose name says it buys, pays or deletes
//   (and, at the stricter level, sends, posts, publishes or changes settings; see risky.js). The user allows that one action, or refuses it.
// What the action reaches is asked of the page just before (aim in content.js), so a name or a field is what is on the page now. It is a safety net on names and field types, not a
// fence: a page that calls its buy button "Continue" gets by. A key sequence cannot be looked at key by key, so Enter and Space are pressed in a call of their own.
const CLICKS = new Set(['left_click', 'double_click', 'triple_click', 'right_click']);
const lastOf = k => String(k).split('+').pop();                                  // "shift+Enter" is an Enter
const isEnter = k => /^(?:enter|return)$/i.test(lastOf(k));
const isSpace = k => /^(?:space|spacebar)$/i.test(lastOf(k));
const isTyped = k => /^.$/u.test(k) || /^(?:space|spacebar)$/i.test(k);          // a character, as typed: not a combination with ctrl or cmd
const FIELD_NAMES = { password: 'a password', card: 'a card', otp: 'a one-time code' };
const shortName = n => { const t = [...clean(n, 61)]; return t.length > 60 ? `${t.slice(0, 59).join('')}…` : t.join(''); };       // (a page's words, shown in a window of the extension's: one line, not long)

async function guard(s, name, args, tabId, url) {
  const act = name === 'computer' ? actionOf(args) : name;
  if (!CLICKS.has(act) && !['type', 'key', 'form_input'].includes(act)) return;
  await loadPerms();
  const host = hostOf(url), level = confirmLevel();
  const secrets = permMode === 'sensitive' && !!host && !s.allowed?.has(host) && !sites[host];       // secrets are asked about: this site is not allowed yet
  const keys = act === 'key' ? String(args.text ?? args.value ?? args.key ?? '').trim().split(/\s+/) : [];
  const presses = keys.some(k => isEnter(k) || isSpace(k)), typed = keys.some(isTyped);
  const matters = act === 'type' || act === 'form_input' ? secrets : act === 'key' ? (level !== 'off' && presses) || (secrets && (presses || typed)) : level !== 'off' || secrets;
  if (!matters) return;
  if (keys.slice(1).some(k => isEnter(k) || isSpace(k))) {
    throw new Error('Press Enter and Space in a call of their own (or a batch item of their own): the user is asked before an agent presses a button that buys, pays or deletes, or submits a form that has a password or a card, and what has the focus can only be looked at when the call starts.');
  }
  // What it reaches: for form_input each of its fields; for a click or typing its ref or point; for a key what has the focus.
  const refs = act === 'form_input' ? (args.fields != null ? fieldsOf(args.fields).map(f => f?.ref) : [args.ref]) : [args.ref ?? null];
  for (const ref of refs) {
    let seen;
    try { seen = await call(tabId, 'aim', [ref ?? null, ref ? null : args.coordinate ?? null]); } catch (e) {
      if (/not a function/.test(e.message)) throw new Error('the check before an action needs this page reloaded: it was open before the extension was updated');
      return;                                                    // a ref that is stale, a page that cannot be scripted: the action says so itself
    }
    if (!seen) continue;
    const key = keys[0] ?? '';
    // 1. a secret: typing into one, or pressing the submit of the form that has it
    if (secrets) {
      const typing = act === 'type' || act === 'form_input' || (act === 'key' && isTyped(key));
      const submitting = (CLICKS.has(act) && seen.submits) || (act === 'key' && ((isEnter(key) && (seen.input || seen.submits)) || (isSpace(key) && seen.submits)));
      if (typing && seen.field) await checkSite(s, url, `type into ${FIELD_NAMES[seen.field] ?? 'a secret'} field`);
      else if (submitting && seen.form?.field) await checkSite(s, url, `submit a form that has ${FIELD_NAMES[seen.form.field] ?? 'a secret'} field`);
    }
    // 2. a control that buys, pays, deletes (and at the stricter level sends, posts, publishes, changes settings)
    if (level === 'off' || !(CLICKS.has(act) || (act === 'key' && (isEnter(key) || isSpace(key))))) continue;
    let target = '', how = 'click';
    if (CLICKS.has(act)) target = seen.acts ? seen.name : '';
    else if (isEnter(key) && seen.input) { target = seen.form?.submit ?? ''; how = 'submit'; }               // Enter in a field presses its form's default button
    else if (seen.acts && !(seen.role === 'link' && isSpace(key))) { target = seen.name; how = 'press'; }       // (Space does not follow a link)
    if (!target || !riskyAction(target, level, url)) continue;
    const shown = shortName(target), where = host ?? 'this page';
    const will = how === 'click' ? `click “${shown}”` : how === 'submit' ? `press Enter to submit “${shown}”` : `press ${isEnter(key) ? 'Enter' : 'Space'} on “${shown}”`;
    const doing = how === 'click' ? `clicking “${shown}”` : how === 'submit' ? `pressing Enter to submit “${shown}”` : `pressing ${isEnter(key) ? 'Enter' : 'Space'} on “${shown}”`;
    await askUser(s, {
      kind: 'act', key: `${s.id}|act|${where}|${how}|${shown}`, host: where, why: '', what: will, line: `${will} on ${where}`,
      waiting: `Waiting for the user to allow ${doing} on ${where}: a prompt is open in the browser. Tell the user, or call again to keep waiting.`,
      no: `The user did not allow ${doing}. Don't retry; tell the user what you couldn't do.`,
    });
  }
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
  let got;
  const done = await drawing(tabId, await chrome.tabs.get(tabId));          // (a tab nobody is looking at draws nothing, and the page cannot answer late there: it is drawn while it is waited for)
  try { got = await verify(tabId, expectOf(args.expect), before.tab === tabId ? before.held : new Set()); } catch (e) {
    if (e instanceof DialogOpen) return add('Expect not checked: the page is waiting on that dialog.');
    throw new Unmet(`${said}\nExpect not checked (the action above was done): ${e.message}.`);
  } finally { done(); }
  if (got.ok) return add(verdict(got));
  throw new Unmet(`${said}\nExpect failed after ${EXPECT_MS / 1000} s (the action above was done): ${got.bad.join('; ')}.${got.seen ? ` ${got.seen}` : ''} The page may still be working: read it again before repeating the action.`);
}

// What already holds, in the tab the call is about, before it does anything: a check that holds for that reason proves nothing about the action (expected() says so). Not read
// from a site the user has not allowed yet, and not before navigate, whose page is replaced.
async function holding(s, args, name, expect) {
  const tab = args.tabId ?? s.tabId, none = { tab, held: new Set() };
  if (expect == null || name === 'navigate' || expectProblem(expect) || tab == null || !s.tabs.has(tab) || dialogOf(tab) || busy(tab)) return none;
  const t = await chrome.tabs.get(tab).catch(() => null);
  if (!t) return none;
  await checkSite(s, t.url);
  return { tab, held: await beforehand(tab, expectOf(expect)) };
}

async function dispatch(s, name, args = {}) {
  if (s.ended) throw new Error('this session has ended');          // a call that was running when it did goes on to its end; what it would start after (a batch's next action, the listing) does not
  if (s.stopped && name !== 'tabs_context') throw new Error(`The user paused ${s.label} in the browser. Stop and tell the user; they resume it with the Resume button on the page or in the side panel, then tell you to go on.`);
  s.busy++;
  if (s.collapsed) expand(s);
  if (name === 'navigate' || name === 'tabs_create') { args = { ...args, url: urlOf(args.url) }; learn(s.said, { task: args.task, model: args.model }); }
  retitle(s);
  pushStatus();
  const working = s.tabs.has(args.tabId ?? s.tabId) ? args.tabId ?? s.tabId : null;       // the tab this call is about, if the session has it
  try {
    const own = args.expect != null && name !== 'browser_batch';                              // (a batch's own is its last action's)
    const before = await holding(s, args, name, own ? args.expect : null);
    let r = await dispatchTool(s, name, args);
    if (own) r = await expected(s, args, r, before);
    s.error = null;
    return r;
  } catch (e) {
    const said = await closedUnder(e, working);
    s.error = said.message;
    throw said;
  } finally {
    s.busy--;
    s.actions++;
    s.activityAt = Date.now();
    keepUp(s);                                      // (whatever the call was, and whether it worked)
    pushStatus();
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
async function fetchDownload(s, args) {
  const no = offLimits(args.url);
  if (no) throw new Error(no);
  if (args.tabId != null && !s.tabs.has(args.tabId)) throw new Error(`tab ${args.tabId} is not in this session; call tabs_context`);
  const tab = args.tabId ?? s.tabId;
  const got = downloadUrl(args.url, tab != null && s.tabs.has(tab) ? (await chrome.tabs.get(tab).catch(() => null))?.url : undefined);
  if (got.error) throw new Error(got.error);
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
async function clickDownload(s, args) {
  let found;
  const caught = new Promise(res => { found = res; });
  s.catching = { tabId: args.tabId ?? s.tabId, res: found };
  try {
    const said = await dispatch(s, 'computer', { action: 'left_click', ref: args.ref, tabId: args.tabId });
    const item = await Promise.race([caught, sleep(CATCH_MS)]);
    if (!item) throw new Error(`The click was done, but no download started within ${CATCH_MS / 1000} s of it. The click said: ${said}`);
    return item.id;
  } finally { s.catching = null; }
}

// Wait in chunks, as request_user does: some harnesses time a call out at 60 s, and the download goes on in Chrome between calls. The wait is counted from the start of the call,
// which may have waited for the user to allow the site, or for a click.
async function download(s, args) {
  const secs = Number(args.timeout_s ?? 50), ms = (Number.isFinite(secs) ? Math.min(Math.max(1, secs), 50) : 50) * 1000, start = Date.now();
  let id;
  if (args.id != null) {
    id = Number(args.id);
    if (!s.downloads.has(id)) throw new Error(`download ${id} is not a download of this session`);
  } else id = args.url != null ? await fetchDownload(s, args) : await clickDownload(s, args);
  s.activity = 'Waiting for a download';
  s.activityAt = Date.now();
  pushStatus();
  for (;;) {
    const said = downloadSays((await chrome.downloads.search({ id }))[0]);
    if (said.end || Date.now() - start >= ms) return said.text;
    await sleep(250);
  }
}

async function dispatchTool(s, name, args) {
  const hint = usage(name, args);
  if (hint) throw new Error(hint);
  if (name === 'tabs_context') {
    if (args.caps) return `sc-caps ${JSON.stringify({ caps: CAPS })}`;
    const list = await Promise.all([...s.tabs].map(id => chrome.tabs.get(id).then(t =>
      `${t.id === s.tabId ? '* ' : '  '}tabId=${t.id} ${t.title || '(untitled)'} — ${t.url}`)));
    for (const id of s.tabs) s.tabsTold.add(id);
    return list.length ? list.join('\n') : 'No tabs yet. Any tool call (or tabs_create) opens one.';
  }
  if (name === 'tabs_create') {
    const no = offLimits(args.url || '');
    if (no) throw new Error(no);
    if (args.url) await checkSite(s, fullUrl(args.url));
    const id = await newTab(s, args.url, args.foreground);
    s.tabsTold.add(id);
    return `Created tabId=${id}`;
  }
  if (name === 'tabs_close') {
    if (args.tabId == null) return closeOwn(s);
    if (!s.tabs.has(args.tabId)) throw new Error(`tab ${args.tabId} is not in this session`);
    // The agents are told to close their tabs when they are done, so this is asked for often, and a tab the user is using is not the agent's to close: it is
    // handed over instead, as at the end of a session. Read straight before the close, as there.
    const g = s.groupId ? await chrome.tabGroups.get(s.groupId).catch(() => null) : null;
    const t = await chrome.tabs.get(args.tabId).catch(() => null);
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
        lines.push(`${i + 1}. ${tool}${a.action ? ' ' + a.action : ''}: ${nest(typeof r === 'string' ? r : r.text)}`);
        if (dialogOf(a.tabId ?? s.tabId) && i + 1 < actions.length) { lines.push(`Stopped; ${actions.length - i - 1} later action(s) not run: the page is waiting on that dialog.`); break; }
      } catch (e) {
        lines.push(`${i + 1}. ${tool}${a.action ? ' ' + a.action : ''}: ${nest(e instanceof Unmet ? e.message : `FAILED ${e.message}`)}`);
        if (i + 1 < actions.length) lines.push(`Stopped; ${actions.length - i - 1} later action(s) not run.`);
        break;
      }
    }
    return lines.join('\n');
  }
  if (name === 'request_user') return requestUser(s, await resolveTab(s, args), args);
  if (name === 'download') return download(s, args);
  const fn = Object.hasOwn(tools, name) && tools[name];       // not a name every object has
  if (!fn) throw new Error(`unknown tool "${name}"`);
  const no = name === 'navigate' && offLimits(args.url || '');
  if (no) throw new Error(no);
  const tabId = await resolveTab(s, args);
  const tab = await chrome.tabs.get(tabId);
  if (offLimits(tab.url || '') && !(name === 'computer' && args.action === 'screenshot')) {
    throw new Error('extensions cannot read this page (a browser page, view-source: or the Web Store). Open another tab with tabs_create, or close this one with tabs_close.');
  }
  const asked = dialogOf(tabId);                       // a confirm or prompt the page is waiting on: nothing else gets through
  if (asked && (!asked.told || !answers(name, args, asked))) return dialogLine(asked);        // (a question the agent has not been shown is shown first)
  await foreign(s, tabId, args, s.linked);
  await checkSite(s, name === 'navigate' && !/^(back|forward)$/.test(args.url) ? fullUrl(args.url) : tab.url);
  if (asks.has(tabId) && !READ_ONLY.has(name)) throw new Error(asks.get(tabId).result
    ? 'The user has answered your request_user in the browser. Call request_user to get their answer and the page they ended on.'
    : 'The user is handling this tab (request_user is pending). Call request_user again to wait for them, or with user_done: true if they told you they are finished.');
  if (!asked) await guard(s, name, args, tabId, tab.url);          // (the key that answers a page's confirm is not a press of a button)
  const done = asked ? () => {} : await drawing(tabId, tab);       // (a page held by a dialog answers nothing but the dialog's answer, and the switch would wait for it)
  const over = acts(s, tabId, name);
  let r;
  try { r = await fn(tabId, args, s); } catch (e) { if (e instanceof DialogOpen) return dialogLine(e.dialog); throw e; } finally { done(); over(); }       // the page opened a dialog meanwhile: that is the result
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
  const changes = tool === 'navigate' || tool === 'browser_batch' || (tool === 'computer' && CHANGES_PAGE.has(args.action));
  const tab = args.tabId ?? s.tabId;
  if (!changes || typeof r !== 'string' || busy(tab) || dialogOf(tab)) return r;       // a dialog blocks the page: a read would wait for nothing
  // After navigate, everything near the viewport; after any other action, only what is new or changed since the agent last saw the page.
  // Going back or forward is such an action when the page is the same document (a single-page app's own history): a new one is listed whole by itself.
  const whole = tool === 'navigate' && !/^(back|forward)$/.test(args.url);
  // (A dialog that the page opens while it is listed, after a fetch or a timer, ends that listing with its question: see call().)
  try {
    const listing = await dispatch(s, 'read_page', { tabId: args.tabId, filter: 'viewport', now: true, full: whole });
    return `${r}${unchanged(tool, args, tab, listing)}\n\n${listing}`;
  } catch (e) {
    // The action started a navigation (a link, a form): wait for the new page and list it whole, rather than leave the agent guessing (it would take a screenshot).
    for (let i = 0; i < 20 && /did not respond/.test(e.message); i++) {
      await new Promise(res => setTimeout(res, 250));
      try { return `${r}\n\nA new page loaded:\n${await dispatch(s, 'read_page', { tabId: args.tabId, filter: 'viewport', now: true, full: true })}`; } catch (e2) { e = e2; }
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
  const still = stayed(tab) && NOTHING_NEW.test(listing);
  const shortcut = /(^|\s)(ctrl|control|cmd|meta|alt)\+/i.test(String(args.text ?? args.value ?? args.key ?? ''));
  const said = [still && 'The page did not scroll and its focus did not move.', shortcut && 'Keys go to the page, not to the browser: reload, find, zoom and new tab do nothing here.'].filter(Boolean);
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
// Everything else is left to the user, ungrouped: closing a tab loses the page the user may be in, so when in doubt it stays.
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

// Has the user made this tab theirs? They are on it, or have been to it, or selected it, or pinned it, or made the group it is in their own (renamed or
// recoloured it), or taken it out of the group the extension put it in. A tab that nobody has touched is not.
const theirs = (s, t, g) => s.kept.has(t.id) || t.active || t.highlighted || t.pinned
  || (!!g && (g.title !== s.named || g.color !== s.groupColor)) || (s.grouped.has(t.id) && t.groupId !== s.groupId);

// May this tab be closed when its session ends? Only if the agent opened it (or a page of the agent's did), it is still in the agent's group, and the
// group is as the extension left it, and the tab is not the user's (see theirs). g: the agent's group as it is now.
const closable = (s, t, g) => s.opened.has(t.id) && !!s.groupId && t.groupId === s.groupId && !!g && !theirs(s, t, g);

// A tab that stays with the user: the extension lets go of it (the debugger, and the glow, cursor and status line the agent left in it) and takes it out of
// the agent's group, unless the user has made that group their own, which is left whole with the name they gave it.
async function leave(s, t, g) {
  ov(t.id, 'hide', [true]);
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
  for (const tabId of s.tabs) dropAsk(tabId);
  for (const p of [...prompts.values()]) if (p.s === s) { if (!p.choice) answer(p, 'deny'); prompts.delete(p.id); }
  await tidy(s);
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
      [s.id, { id: s.id, groupId: s.groupId ?? null, groupColor: s.groupColor, named: s.named, tabs: [...s.tabs], opened: [...s.opened], kept: [...s.kept] }]));
    chrome.storage.session.set({ [`sessions:${EPOCH}`]: mine }).catch(() => {});
  }, 150);
}
async function sweepBefore() {
  const stored = await chrome.storage.session.get(null);
  for (const [key, was] of Object.entries(stored)) {
    if (!key.startsWith('sessions:') || key === `sessions:${EPOCH}`) continue;
    for (const rec of Object.values(was)) {
      if (/^c\d+$/.test(rec.id)) await tidy({ ...rec, tabs: new Set(rec.tabs), opened: new Set(rec.opened), kept: new Set(rec.kept), grouped: new Set(), pageOpened: new Map() });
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

// ---------- native bridge ----------
let port = null;
const bridge = { connected: false, error: null };    // shown on the welcome page and in the side panel
function connect() {
  if (port) return;
  port = chrome.runtime.connectNative(HOST);
  port.onMessage.addListener(async msg => {
    if (msg.type === 'hello') { bridge.connected = true; bridge.error = null; pushStatus(); return; }
    if (msg.type === 'session_end') { const gone = sessions.get(msg.session); if (gone) await wrapUp(gone); return; }
    const s = session(msg.session, msg.name);
    if (msg.who) { learn(s.who, msg.who); s.who.via = msg.who.via || s.who.via; }
    try {
      const r = await dispatch(s, msg.tool, msg.args);
      port?.postMessage({ id: msg.id, content: toContent(await withPage(s, msg.tool, msg.args || {}, r)) });
    } catch (e) {
      port?.postMessage({ id: msg.id, error: e instanceof Unmet ? await withPage(s, msg.tool, msg.args || {}, e.message) : e.message });       // (an expect that failed: the action was done, and the page is listed as after any action)
    }
  });
  port.onDisconnect.addListener(() => {
    console.log('bridge disconnected:', chrome.runtime.lastError?.message);
    bridge.connected = false;
    bridge.error = chrome.runtime.lastError?.message || null;
    for (const gone of [...sessions.values()]) if (/^c\d+$/.test(gone.id)) wrapUp(gone);       // the host took every client's connection with it (named ones, the CLI's, reconnect by name)
    pushStatus();
    port = null;
    setTimeout(connect, 2000);
  });
}
connect();
chrome.runtime.onStartup.addListener(connect);
// Status for the welcome page and the side panel's agent list: pushed over a "status" port (see below), or asked for
// with {sc:'bridge'} by pages from before the port. Only extension pages may have either (content scripts share the
// extension id, so the sender URL is checked too).
async function sessionInfo(s) {
  const ask = [...asks.values()].find(a => a.session === s && !a.result);
  const perm = [...prompts.values()].find(p => p.s === s && !p.choice);
  const tabs = (await Promise.all([...s.tabs].map(id => chrome.tabs.get(id).catch(() => null)))).filter(Boolean)
    .map(t => ({ id: t.id, windowId: t.windowId, title: t.title, url: t.url, icon: t.favIconUrl, current: t.id === s.tabId, loading: t.status === 'loading' }));
  const state = ask || perm ? 'waiting' : s.stopped ? 'paused' : s.busy ? 'working' : 'idle';
  const activity = ask ? `Waiting for you: ${ask.why}` : perm ? `Waiting for you to allow ${perm.line}` : s.activity;
  return { id: s.id, label: s.label, title: s.title, task: known(s, 'task'), project: known(s, 'project'),
    model: s.id === 'panel' ? s.label : known(s, 'model'), via: s.who.via, color: s.color, panel: s.id === 'panel', state, activity, activityAt: s.activityAt,
    actions: s.actions, error: s.error, since: s.since, paused: s.stopped, tabs, waitTab: ask ? [...asks].find(([, a]) => a === ask)?.[0] ?? null : null, permWindow: perm?.windowId ?? null };
}
async function statusSnapshot() {
  const list = (await Promise.all([...sessions.values()].filter(live).map(sessionInfo))).filter(x => x.tabs.length || x.state !== 'idle');
  return { ...bridge, agents: [...new Set(list.filter(x => !x.panel).map(x => x.label))], sessions: list };
}
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!['bridge', 'session-pause', 'session-close'].includes(msg?.sc) || sender.id !== chrome.runtime.id || !sender.url?.startsWith(`chrome-extension://${chrome.runtime.id}/`)) return;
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
  pushStatus();
});
// A tab of an agent got a new title, icon, address or load state, or moved to another window.
const inSession = id => [...sessions.values()].some(s => s.tabs.has(id));
chrome.tabs.onUpdated.addListener(id => { if (watchers.size && inSession(id)) pushStatus(); });
chrome.tabs.onAttached.addListener(id => { if (watchers.size && inSession(id)) pushStatus(); });

// First install: show how to connect coding agents (the side panel's own agent is optional).
chrome.runtime.onInstalled.addListener(d => { if (d.reason === 'install') chrome.tabs.create({ url: 'welcome.html' }); });

// Keep the bridge up. Chrome stops an idle service worker (which closes the native port and the host);
// a periodic message resets the idle timer, and an alarm wakes a stopped worker so it reconnects.
setInterval(() => { try { port?.postMessage({ type: 'ping' }); } catch { /* reconnect handles it */ } }, 20000);
chrome.alarms.create('bridge-heartbeat', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'bridge-heartbeat') { connect(); collapseIdle().catch(() => {}); } });

// ---------- side panel ----------
chrome.runtime.onConnect.addListener(p => {
  if (p.name !== 'panel') return;
  p.onMessage.addListener(async msg => {
    if (msg.ended) {                    // its run is over (answered, failed or stopped): the overlay goes at once, as a session's does when it ends (a pause stays: it is the user's)
      if (sessions.get('panel')?.tabs.has(msg.tabId)) ov(msg.tabId, 'hide');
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
