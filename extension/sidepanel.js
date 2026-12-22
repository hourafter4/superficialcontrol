import { runAgent, observePage, describe, refNames } from './agent.js';
import { LOG_MAX, LOG_DAYS } from './actionlog.js';
import { REPO, QUICK_SETUP, bridgeStatus, copyOnClick, setCommand, watchAccess, watchBridge } from './onboard.js';
import { PROVIDERS, byAddress, checkConnection, exchangeCode, newSession, openRouterAuthUrl, pkceChallenge, pkceVerifier, presetOf } from './providers.js';

const $ = id => document.getElementById(id);
const FIELDS = ['provider', 'baseUrl', 'apiKey', 'model'];
let cfg = {};
let savedFields = {};                // every settings field as last saved: closing settings without saving puts these back
let running = null;
let chatSession = newSession();       // OpenCode Go wants one id per chat; New chat makes another

// ---------- settings ----------
const SETTINGS = ['animate', 'permMode', 'confirmActions', 'askWait', 'doneTabs'];       // what Save writes
const storedModel = s => ({ provider: s.provider || 'openai', baseUrl: s.baseUrl || '', apiKey: s.apiKey || '', model: s.model || '', preset: s.preset || '' });
// Every field as settings show it, from what is stored.
const storedFields = s => ({ ...modelFields(storedModel(s)), animate: s.animate === false ? 'off' : s.animate === 'smooth' ? 'smooth' : 'fast', permMode: ['act', 'sensitive'].includes(s.permMode) ? s.permMode : 'ask',
  confirmActions: ['all', 'off'].includes(s.confirmActions) ? s.confirmActions : 'money', askWait: ['0', '2', '5', '10', '30'].includes(String(s.askWait)) ? String(s.askWait) : '10',
  doneTabs: s.doneTabs === 'leave' ? 'leave' : 'close' });
async function loadSettings() {
  const s = await chrome.storage.local.get([...FIELDS, 'preset', ...SETTINGS, 'sites']);
  cfg = storedModel(s);
  // A model saved before the picker (or its address typed under Other) has no preset that names its provider, and agent.js decides
  // from the preset whether OpenCode Go's session header goes along. The address says which provider it is: write that back.
  const found = byAddress(cfg);
  if (!needsModel() && found !== 'other' && !(providerOf(cfg.preset) && cfg.preset !== 'other')) {
    cfg.preset = found;
    await chrome.storage.local.set({ preset: found });
  }
  savedFields = storedFields(s);
  fillFields();
  renderSites(s.sites || {});
  applyModel();
}
const modelFields = c => Object.fromEntries(FIELDS.map(f => [f, c[f]]));
// A model is saved (at start-up, or by Connect): everything that shows or uses it follows.
function applyModel() {
  showModel();
  renderPicker();
}
function showModel() {
  $('modelTag').textContent = cfg.model ? `${cfg.model}` : 'No model set';
  renderHere();
  $('modelHint').hidden = true;
  $('task').required = !needsModel();          // with no model, Run opens settings even on an empty box
}
function needsModel() { return !cfg.model || (cfg.provider === 'openai' && !cfg.baseUrl); }
function fillFields() {
  for (const [id, v] of Object.entries(savedFields)) $(id).value = v;
  $('where').value = savedWhere;
  syncProvider();
}
// "Where agents work", shown where a separate browser can run: the choice for every agent, which the tick in the question sets too. It is the host's, not a setting of this browser: the
// status says it, and Save tells the worker, which tells the host. A choice made elsewhere shows, but not over an edit of one's own; with no host to tell, the control is off and shows
// what is chosen.
let savedWhere = '';
function syncWhere(s) {
  patchHidden($('whereRow'), !s.canChoose);
  patchHidden($('doneTabsRow'), s.role !== 'agent');   // (what becomes of the tabs of an agent in the agent browser: in the everyday Chrome, the ones looked at stay)
  const now = s.choice || '';                         // (none: each agent is asked)
  if (!s.connected || $('where').value === savedWhere) $('where').value = now;
  savedWhere = now;
  $('where').disabled = !s.connected;
  patchHidden($('whereWhy'), !!s.connected);
}

// ---------- views: Agents (who controls which tabs), Ask (the agent here) and Log (what each agent did) ----------
const VIEWS = { agents: ['viewAgents', 'agents'], ask: ['viewAsk', 'log'], log: ['viewLog', 'actionLog'] };       // view -> its tab and its panel
function showView(view) {
  if (!Object.hasOwn(VIEWS, view)) view = 'agents';
  for (const [name, [tab, pane]] of Object.entries(VIEWS)) {
    $(pane).hidden = name !== view;
    $(tab).setAttribute('aria-selected', String(name === view));
    $(tab).tabIndex = name === view ? 0 : -1;     // roving tabindex: only the selected tab is a Tab stop
  }
  $('ask').hidden = view !== 'ask';
  try { localStorage.setItem('view', view); } catch { /* storage blocked: the choice just isn't remembered */ }
}
for (const [name, [tab]] of Object.entries(VIEWS)) $(tab).onclick = () => showView(name);
document.querySelector('[role=tablist]').addEventListener('keydown', e => {   // Left/Right move between the tabs; the view follows focus
  const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (!step) return;
  e.preventDefault();
  const tabs = [...e.currentTarget.querySelectorAll('[role=tab]')];
  const next = tabs[(tabs.indexOf(e.target) + step + tabs.length) % tabs.length];
  next.click();
  next.focus();
});
try { showView(localStorage.getItem('view')); } catch { showView('agents'); }

function renderHere() {
  if (!$('empty')) return;
  $('hereLead').textContent = cfg.model ? 'Tell the agent what to do on the current tab.' : 'Use the agent here';
  $('hereSub').hidden = !!cfg.model;
}
setCommand($('cmd'), QUICK_SETUP);
$('repo').href = REPO;
copyOnClick($('copy'), () => $('cmd').textContent);     // what the card shows: the setup command, or in the agent browser the one that opens it
$('guide').onclick = e => { e.preventDefault(); chrome.tabs.create({ url: 'welcome.html' }); };
$('addModel').onclick = () => { $('settings').hidden = false; ($('picks').hidden ? $('change') : $('picks').firstElementChild).focus(); };

// ---------- Agents view ----------
// One card per session (keyed by session id) with one row per tab (keyed by tab id). An update patches what is there:
// a node, text, attribute or class is written only when its value changed, so hover, focus, favicons and a click
// in flight all survive it. Titles, URLs, labels and activity come from pages and agents: text only ever goes in
// through textContent and attributes.
const STATE = { working: 'Working', waiting: 'Waiting for you', paused: 'Paused', idle: 'Idle' };
const VIA = { mcp: 'MCP', cli: 'CLI' };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const ago = t => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 10 ? 'just now' : s < 60 ? `${s} s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : `${Math.floor(s / 3600)} h ago`; };
// A waiting card says why on its activity line and "Waiting for you" on its badge, once each. The service worker words the activity as a sentence
// ("Waiting for you: <reason>", "Waiting for you to allow <site>"), so for display the lead-in goes and what is left starts with a capital.
const reasonOf = a => a.replace(/^Waiting for you: /, '').replace(/^Waiting for you to (.)/, (_, c) => c.toUpperCase());
const hostOf = url => { try { return new URL(url).host || url; } catch { return url || ''; } };
const focusTab = (id, windowId) => { chrome.tabs.update(id, { active: true }); chrome.windows.update(windowId, { focused: true }); };

const TABS_SHOWN = 5;                         // a session with more tabs shows the current one and the latest others, plus a toggle
const patchText = (n, v) => { if (n.textContent !== v) n.textContent = v; };
const patchAttr = (n, k, v) => { if (n.getAttribute(k) !== v) n.setAttribute(k, v); };
const patchClass = (n, v) => { if (n.className !== v) n.className = v; };
const patchHidden = (n, v) => { if (n.hidden !== v) n.hidden = v; };

// Make `parent`'s children exactly `nodes` (falsy entries are skipped), in that order. Strays go first and a node is
// inserted only where it is missing or out of place, because a node that gets moved loses focus.
function placeNodes(parent, nodes) {
  nodes = nodes.filter(Boolean);
  const keep = new Set(nodes);
  for (const n of [...parent.childNodes]) if (!keep.has(n)) n.remove();
  let at = parent.firstChild;
  for (const n of nodes) { if (n === at) at = at.nextSibling; else parent.insertBefore(n, at); }
}

const agentCards = new Map();                 // session id -> card: its nodes, its tab rows, and the session as last shown
const allTabsOpen = new Set();                // ids of sessions whose tab list is open in full, kept while the panel is open
const pausePending = new Map();               // session id -> { want, timer } while a Pause/Resume request is out
let agentWaiting = false;                     // is any agent waiting for the user?

function newTabRow() {
  const r = { li: el('li'), b: el('button'), title: el('span', 'title'), host: el('span', 'host'), ico: null, kind: '' };
  r.b.onclick = () => focusTab(r.t.id, r.t.windowId);
  r.li.append(r.b);
  return r;
}

function patchTabRow(r, t) {
  r.t = t;
  patchClass(r.b, `tab${t.current ? ' current' : ''}`);
  patchAttr(r.b, 'title', t.current ? `Current tab: ${t.url || ''}` : t.url || '');
  const fav = !t.loading && /^(https?|data):/.test(t.icon || '');
  const kind = t.loading ? 'spin' : fav ? 'img' : 'none';
  if (r.kind !== kind) {                      // a spinner, a favicon and the placeholder are different elements
    r.kind = kind;
    r.ico = el(fav ? 'img' : 'span', { spin: 'ico spin', img: 'ico', none: 'ico none' }[kind]);
    if (fav) r.ico.alt = '';
  }
  if (fav) patchAttr(r.ico, 'src', t.icon);   // the favicon reloads only when its URL changed
  patchText(r.title, t.title || t.url || 'New tab');
  patchText(r.host, hostOf(t.url));
  placeNodes(r.b, [r.ico, r.title, r.host]);
  return r.li;
}

function patchTabs(c, s) {
  const open = allTabsOpen.has(s.id), long = s.tabs.length > TABS_SHOWN;
  let shown = s.tabs;
  if (long && !open) {                        // the current tab and the most recent others, in list order
    const cur = s.tabs.find(t => t.current);
    const recent = s.tabs.filter(t => t !== cur).slice(cur ? 1 - TABS_SHOWN : -TABS_SHOWN);
    shown = s.tabs.filter(t => t === cur || recent.includes(t));
  }
  const ids = new Set(shown.map(t => t.id));
  for (const id of c.rows.keys()) if (!ids.has(id)) c.rows.delete(id);
  placeNodes(c.tabs, shown.map(t => {
    if (!c.rows.has(t.id)) c.rows.set(t.id, newTabRow());
    return patchTabRow(c.rows.get(t.id), t);
  }));
  if (long) {
    patchText(c.more, open ? 'Show fewer' : `Show ${s.tabs.length - TABS_SHOWN} more`);
    patchAttr(c.more, 'aria-expanded', String(open));
  }
}

// Pause/Resume: after a click the button stays disabled and says what it is doing until a status shows the new
// state, or 2 s pass and it goes back to the real one.
function patchPause(c, s) {
  let p = pausePending.get(s.id);
  if (p && s.paused === p.want) { clearTimeout(p.timer); pausePending.delete(s.id); p = null; }
  patchText(c.pause, p ? (p.want ? 'Pausing…' : 'Resuming…') : s.paused ? 'Resume' : 'Pause');
  if (c.pause.disabled !== !!p) c.pause.disabled = !!p;
  if (!p && c.refocus) {                      // Chrome drops focus from a button that gets disabled: give it back
    c.refocus = false;
    if (!document.activeElement || document.activeElement === document.body) c.pause.focus();
  }
}

async function togglePause(c) {
  const s = c.s, want = !s.paused;
  pausePending.set(s.id, { want, timer: setTimeout(() => { pausePending.delete(s.id); patchPause(c, c.s); }, 2000) });
  c.refocus = c.pause.matches(':focus-visible');   // a keyboard user's focus is given back; after a mouse click it would only draw a ring
  patchPause(c, s);
  await chrome.runtime.sendMessage({ sc: 'session-pause', id: s.id, pause: want });
  renderAgents(await bridgeStatus());
}

// Close tabs: the agent's cleanup, run now (which tabs close and which stay is the extension's rule: see tidy() in sw.js). The agent goes on; its card
// goes when it has no tab left.
async function closeTabs(c) {
  c.close.disabled = true;
  try { await chrome.runtime.sendMessage({ sc: 'session-close', id: c.s.id }); } finally { c.close.disabled = false; }
  renderAgents(await bridgeStatus());
}

function newCard(id) {
  const c = {
    id, rows: new Map(), refocus: false, count: document.createTextNode(''),
    el: el('article'), head: el('div', 'head'), dot: el('span', 'dot'), name: el('span', 'name'), badge: el('span', 'badge'),
    task: el('span', 'task'), who: el('span', 'who'), model: el('span', 'model'), from: el('span', 'from'),
    activity: el('p', 'activity'), moving: el('p', 'moving'), err: el('p', 'err'), row: el('div', 'row'), meta: el('span', 'meta'), ago: el('span'), btns: el('div', 'btns'),
    go: el('button', 'primary'), pause: el('button', 'pause'), move: el('button', 'move'), close: el('button', 'close'), tabs: el('ul', 'tabs'), more: el('button', 'link more'),
  };
  c.go.onclick = () => c.s.waitTab != null
    ? chrome.tabs.get(c.s.waitTab).then(t => focusTab(t.id, t.windowId))
    : chrome.windows.update(c.s.permWindow, { focused: true });
  c.pause.onclick = () => togglePause(c);
  c.move.onclick = async () => { await chrome.runtime.sendMessage({ sc: 'session-move', id }); renderAgents(await bridgeStatus()); };
  c.close.onclick = () => closeTabs(c);
  c.more.onclick = () => { if (!allTabsOpen.delete(id)) allTabsOpen.add(id); patchTabs(c, c.s); };
  return c;
}

function patchCard(c, s) {
  c.s = s;
  // The title is the tab group's: "harness · task" (or project), numbered when two agents would look the same.
  const what = s.title.startsWith(`${s.label} · `) ? s.title.slice(s.label.length + 3) : '';
  patchClass(c.el, `sess ${s.state}`);
  if (c.el.style.getPropertyValue('--c') !== s.color) c.el.style.setProperty('--c', s.color);
  patchText(c.name, s.panel ? `Built-in agent · ${s.label}` : what ? s.label : s.title);
  patchText(c.badge, STATE[s.state] || s.state);
  if (!s.panel) {                             // the built-in agent's model is in its name
    patchText(c.task, what);
    patchText(c.model, s.model || '');
    patchText(c.from, [!s.model && 'model not reported', s.task ? s.project : what, VIA[s.via]].filter(Boolean).join(' · '));
  }
  placeNodes(c.who, [s.model && c.model, c.from]);
  placeNodes(c.head, [c.dot, c.name, c.badge, !s.panel && s.task && c.task, !s.panel && c.who]);
  patchText(c.activity, s.state === 'waiting' ? reasonOf(s.activity || '') : s.activity || '');
  patchText(c.err, s.error || '');
  if (s.activityAt) { patchAttr(c.ago, 'data-at', String(s.activityAt)); patchText(c.ago, ago(s.activityAt)); }
  patchText(c.count, `${s.activityAt ? ' · ' : ''}${s.actions} action${s.actions === 1 ? '' : 's'}`);
  placeNodes(c.meta, [s.activityAt && c.ago, c.count]);
  patchText(c.go, s.waitTab != null ? 'Go to tab' : 'Answer the prompt');
  patchPause(c, s);
  // "Move to ..." sends the agent to the other browser with its next call; until then the card says so, and the button takes it back.
  const apart = s.moveTo === 'agent';
  patchText(c.move, s.going ? 'Stay here' : apart ? 'Move to separate browser' : 'Move to everyday Chrome');
  patchText(c.moving, s.going ? `Goes to ${apart ? 'a separate browser' : 'your everyday Chrome'} with its next call.` : '');
  patchText(c.close, 'Close tabs');
  patchAttr(c.close, 'title', s.closesLooked ? 'Close the tabs this agent opened. Any you pinned or took out of its group stay.'
    : 'Close the tabs this agent opened. Any you have been to stay, out of its group.');
  placeNodes(c.btns, [(s.waitTab != null || s.permWindow != null) && c.go, c.pause, s.moveTo && c.move, !s.panel && s.tabs.length > 0 && c.close]);
  placeNodes(c.row, [c.meta, c.btns]);
  patchTabs(c, s);
  placeNodes(c.el, [c.head, s.activity && c.activity, s.going && c.moving, s.error && c.err, c.row, c.tabs, s.tabs.length > TABS_SHOWN && c.more]);
}

// While an agent waits for the user and the Agents view is not in front, the Agents tab shows a pulsing dot.
const needDot = el('span', 'need');
needDot.hidden = true;
needDot.setAttribute('role', 'img');
needDot.setAttribute('aria-label', 'An agent needs you');
needDot.title = 'An agent needs you';
$('viewAgents').append(needDot);
const syncNeedDot = () => patchHidden(needDot, !(agentWaiting && $('viewAgents').getAttribute('aria-selected') !== 'true'));
new MutationObserver(syncNeedDot).observe($('viewAgents'), { attributes: true, attributeFilter: ['aria-selected'] });   // however the view was switched

// In the agent browser (s.role) the status line and the connect card speak of it, and the card shows the command that opens it. In the user's
// own Chrome, or while no host has said which it is, they are as the page has them: coding agents and the setup command.
const mainConnect = { lead: $('connectLead').textContent, sub: $('connectSub').textContent };
const agentConnect = { lead: 'Start the agent browser', sub: 'Run this in a terminal:' };      // the status line above already says it is not connected

function renderAgents(s) {
  const list = s.sessions || [];
  const agent = s.role === 'agent', inUse = s.connected && s.agents.length ? `in use by ${s.agents.join(', ')}` : '';
  $('bridge').classList.toggle('on', !!s.connected);
  patchText($('bridgeText'), agent ? `Agent browser · ${!s.connected ? 'not connected' : inUse || 'connected'}`
    : !s.connected ? 'Coding agents: not connected' : inUse ? `Connected · ${inUse}` : 'Coding agents connected');
  patchHidden($('connect'), !!s.connected);
  patchText($('connectLead'), (agent ? agentConnect : mainConnect).lead);
  patchText($('connectSub'), (agent ? agentConnect : mainConnect).sub);
  setCommand($('cmd'), agent ? s.cmd || 'sc browser' : QUICK_SETUP);
  patchText($('count'), String(list.length || ''));
  const ids = new Set(list.map(x => x.id));
  for (const id of [...agentCards.keys()]) if (!ids.has(id)) { agentCards.delete(id); clearTimeout(pausePending.get(id)?.timer); pausePending.delete(id); }
  placeNodes($('sessions'), list.map(x => {
    if (!agentCards.has(x.id)) agentCards.set(x.id, newCard(x.id));
    const c = agentCards.get(x.id);
    patchCard(c, x);
    return c.el;
  }));
  patchHidden($('noSessions'), !s.connected || list.length > 0);
  agentWaiting = list.some(x => x.state === 'waiting');
  syncNeedDot();
  syncWhere(s);
}
watchBridge(renderAgents);
watchAccess($('access'), $('allowAccess'));
setInterval(() => { for (const t of document.querySelectorAll('[data-at]')) patchText(t, ago(Number(t.dataset.at))); }, 1000);

// ---------- Log view: what each agent did ----------
// One line for each call an agent made, newest first. The service worker keeps the log (see "the action log" in sw.js) and sends it over a port of its own: all of it when the panel connects,
// then each entry as it is made. Every word of an entry came from a page or an agent, so it only ever goes in through textContent and attributes.
const ACTS = { click: 'click', double_click: 'double-click', triple_click: 'triple-click', right_click: 'right-click', hover: 'hover', drag: 'drag', type: 'type', key: 'key', scroll: 'scroll', wait: 'wait',
  screenshot: 'screenshot', navigate: 'navigate', form_input: 'form input', file_upload: 'upload', download: 'download', request_user: 'hand over', tabs_create: 'new tab', tabs_close: 'close tab',
  read_page: 'read page', get_page_text: 'read text', find: 'find' };
const READS = new Set(['read_page', 'get_page_text', 'find', 'screenshot']);
const plainRead = e => READS.has(e.act) && e.out === 'done';        // a read that went through: a lighter line, hidden until asked for (one the user refused, or that failed, is not)
const OUTCOMES = {                          // outcome -> [what the row says, its look, what it means]
  allowed: ['Allowed by you', 'ok', 'You chose Allow in the window that asked before this action.'],
  refused: ['Site not allowed', 'bad', 'You did not allow this site in the window that asked (or closed it).'],
  denied: ['Not allowed by you', 'bad', "You chose Don't allow in the window that asked before this action."],
  covered: ['Covered, not done', 'bad', 'Something was on top of the control, so the action was not made.'],
  error: ['Error', 'bad', ''],
};
const LOG_PAGE = 300;                       // rows drawn at first, and for each press of Show older
const clock = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const dayOf = new Intl.DateTimeFormat([], { day: 'numeric', month: 'short' });
const when = t => { const d = new Date(t); return new Date().toDateString() === d.toDateString() ? clock.format(d) : `${dayOf.format(d)} ${clock.format(d)}`; };

let trail = [], trailLimit = LOG_PAGE, trailPort = null;      // the entries, oldest first
let showReads = false;
try { showReads = localStorage.getItem('logReads') === '1'; } catch { /* storage blocked */ }
$('logReads').checked = showReads;
$('logHint').textContent = `Kept on this computer only: no agent and no model is given it. The last ${LOG_MAX} actions, up to ${LOG_DAYS} days. What was typed is never kept, only how much.`;

function logRow(e) {
  const li = el('li', `ev${plainRead(e) ? ' read' : ''}`), what = el('span', 'what'), out = OUTCOMES[e.out], sub = el('span', 'under');
  if (/^#[0-9a-f]{6}$/i.test(e.c)) li.style.setProperty('--c', e.c);
  what.append(el('span', 'did', ACTS[e.act] ?? e.act));
  if (e.el) what.append(' ', el('span', 'el', e.el));
  if (e.note) what.append(' ', el('span', 'note', `· ${e.note}`));
  if (e.err) what.append(' ', el('span', 'err', `· ${e.err}`));
  if (out) { const tag = el('span', `tag ${out[1]}`, out[0]); if (out[2]) tag.title = out[2]; sub.append(tag); }
  sub.append(el('span', 'who', e.a));
  if (e.url) sub.append(el('span', 'where', e.url.replace(/^https:\/\//, '')));
  li.append(el('span', 'dot'), what, el('time', 'when', when(e.t)), sub);
  li.title = [new Date(e.t).toLocaleString(), e.a, [ACTS[e.act] ?? e.act, e.el, e.note].filter(Boolean).join(' · '), e.url, out?.[0], e.err].filter(Boolean).join('\n');
  return li;
}
const listed = e => (!$('logAgent').value || e.a === $('logAgent').value) && (showReads || !plainRead(e));
function syncLog() {
  const reads = trail.filter(plainRead).length;
  patchText($('logReadsText'), reads ? `Show reads (${reads})` : 'Show reads');
  const first = $('logRows').firstElementChild;
  patchHidden($('logEmpty'), !!first);
  patchText($('logEmpty'), trail.length ? 'Nothing to show with these choices.' : 'Nothing yet. Every action an agent takes in the browser is listed here, with the page and the element.');
}
// The agents in the list: the ones in the log, the latest first. The choice stays while its agent is in the log.
function syncAgents() {
  const names = [];
  for (let i = trail.length - 1; i >= 0; i--) if (!names.includes(trail[i].a)) names.push(trail[i].a);
  const was = $('logAgent').value;
  $('logAgent').replaceChildren(new Option('All agents', ''), ...names.map(n => new Option(n, n)));
  $('logAgent').value = names.includes(was) ? was : '';
}
function renderLog() {
  const rows = [];
  let more = false;
  for (let i = trail.length - 1; i >= 0; i--) {
    if (!listed(trail[i])) continue;
    if (rows.length === trailLimit) { more = true; break; }
    rows.push(logRow(trail[i]));
  }
  $('logRows').replaceChildren(...rows);
  patchHidden($('logMore'), !more);
  syncLog();
}
function addEntry(e) {
  trail.push(e);
  if (trail.length > LOG_MAX) trail.shift();
  if (![...$('logAgent').options].some(o => o.value === e.a)) syncAgents();
  if (listed(e)) {
    $('logRows').prepend(logRow(e));
    if ($('logRows').children.length > trailLimit) { $('logRows').lastElementChild.remove(); patchHidden($('logMore'), false); }
  }
  syncLog();
}
function watchTrail() {
  const port = trailPort = chrome.runtime.connect({ name: 'actionlog' });
  port.onMessage.addListener(m => {
    if (m.all) { trail = m.all; syncAgents(); renderLog(); }
    else if (m.add) addEntry(m.add);
    else if (m.cleared) { trail = []; trailLimit = LOG_PAGE; syncAgents(); renderLog(); }
  });
  port.onDisconnect.addListener(() => { void chrome.runtime.lastError; trailPort = null; setTimeout(watchTrail, 1000); });       // the worker stopped or restarted: connect again
}
watchTrail();
$('logAgent').onchange = () => { trailLimit = LOG_PAGE; renderLog(); };
$('logReads').onchange = () => {
  showReads = $('logReads').checked;
  try { localStorage.setItem('logReads', showReads ? '1' : '0'); } catch { /* storage blocked */ }
  trailLimit = LOG_PAGE;
  renderLog();
};
$('logMore').onclick = () => { trailLimit += LOG_PAGE; renderLog(); };
// Clear log asks once more, in the line itself: the log is the user's record, and there is no taking it back.
const askClear = on => { patchHidden($('logClear'), on); patchHidden($('logSure'), !on); (on ? $('logNo') : $('logClear')).focus(); };
$('logClear').onclick = () => askClear(true);
$('logNo').onclick = () => askClear(false);
$('logYes').onclick = () => { trailPort?.postMessage({ clear: true }); askClear(false); };

function renderSites(sites) {
  const ul = $('sites');
  ul.replaceChildren();
  const hosts = Object.keys(sites).sort();
  if (!hosts.length) { const li = document.createElement('li'); li.className = 'none'; li.textContent = 'None yet'; ul.append(li); }
  for (const host of hosts) {
    const li = document.createElement('li'), b = document.createElement('button');
    li.textContent = host;
    b.textContent = 'Remove'; b.className = 'link';
    b.onclick = async () => { const { sites: cur = {} } = await chrome.storage.local.get('sites'); delete cur[host]; await chrome.storage.local.set({ sites: cur }); renderSites(cur); };
    li.append(b); ul.append(li);
  }
}
// Every window has a panel of its own: what another one saves (or disconnects) shows here too. A field edited here and not saved stays as it is.
async function followSaved() {
  const s = await chrome.storage.local.get([...FIELDS, 'preset', ...SETTINGS]);
  const next = storedModel(s), fields = storedFields(s), was = savedFields, open = card;
  const newModel = [...FIELDS, 'preset'].some(f => next[f] !== cfg[f]);
  const from = needsModel() ? '' : presetOf(cfg);     // whose key and model an open card may be showing
  cfg = next; savedFields = fields;
  for (const [id, v] of Object.entries(fields)) {
    if ($(id).value !== was[id] || (open && v && FIELDS.includes(id))) continue;     // an open card is emptied, never given another connection's key
    $(id).value = v;
  }
  syncProvider();
  if (!newModel) return;
  showModel();
  if (!open) renderPicker();
  else if (!open.touched && open.p.id === from) openCard(open.p);
}
chrome.storage.onChanged.addListener(c => {
  if (c.sites) renderSites(c.sites.newValue || {});
  if ([...FIELDS, 'preset', ...SETTINGS].some(k => k in c)) followSaved();
});
function syncProvider() {
  $('baseUrl').placeholder = $('provider').value === 'anthropic' ? 'https://api.anthropic.com' : 'https://openrouter.ai/api/v1';
}
$('provider').onchange = syncProvider;
$('gear').onclick = () => { $('settings').hidden = !$('settings').hidden; };
// Save keeps the rest of settings (animation, site access, what an agent is asked about, how long an agent waits for the user). The model is saved by Connect, after its check; a card
// that was filled in is connected first, so pressing Save never drops what was typed. If it does not connect, nothing says Saved and settings stay open on it.
$('save').onclick = async () => {
  // Only what was changed here: a panel that has been open since before must not put another window's safety settings back.
  const changed = Object.fromEntries(SETTINGS.filter(id => $(id).value !== savedFields[id]).map(id => [id, $(id).value]));
  await chrome.storage.local.set({ ...changed, ...(changed.animate === 'off' && { animate: false }), ...(changed.askWait && { askWait: +changed.askWait }) });
  Object.assign(savedFields, changed);
  if (!$('where').disabled && $('where').value !== savedWhere) {
    savedWhere = $('where').value;
    await chrome.runtime.sendMessage({ sc: 'choose', choice: savedWhere || null });
  }
  if (card?.touched && !$('connectModel').hidden && !(await connect())) return;
  $('save').textContent = 'Saved';
  clearTimeout(saveTimer);                     // a second Save before the first one closes settings must not leave two timers
  saveTimer = setTimeout(closeSettings, 1000);
};

// ---------- settings: closing, Escape, Base URL check, key reveal ----------
let saveTimer = 0;
const isHttpUrl = s => { try { return /^https?:$/.test(new URL(s).protocol); } catch { return false; } };
function baseError(on) {
  const f = $('baseUrl');
  $('baseErr').hidden = !on;
  if (on) { f.setAttribute('aria-invalid', 'true'); f.setAttribute('aria-describedby', 'baseErr'); }
  else { f.removeAttribute('aria-invalid'); f.removeAttribute('aria-describedby'); }
}
function showKey(on) {
  $('apiKey').type = on ? 'text' : 'password';
  $('reveal').textContent = on ? 'Hide' : 'Show';
  $('reveal').setAttribute('aria-label', on ? 'Hide API key' : 'Show API key');   // the name carries the state, so no aria-pressed
}
$('reveal').onclick = () => showKey($('apiKey').type === 'password');
// Settings open from the gear, "Add a model key" and Run without a model, and close from the gear, Escape and Save.
// One observer covers them all: the gear follows (aria-expanded) and a close puts the saved values back.
new MutationObserver(() => {
  const open = !$('settings').hidden;
  $('gear').setAttribute('aria-expanded', String(open));
  for (const id of ['agents', 'log', 'actionLog']) $(id).inert = open;     // the sheet covers them: no Tab stops underneath
  if (open) return;
  clearTimeout(saveTimer);
  $('save').textContent = 'Save';
  fillFields(); baseError(false); showKey(false); renderPicker();
  $('modelHint').hidden = true;                // the Run-without-a-model hint is for that one opening
}).observe($('settings'), { attributes: true, attributeFilter: ['hidden'] });
function closeSettings(refocus = $('settings').contains(document.activeElement)) {
  $('settings').hidden = true;
  if (refocus) $('gear').focus();
}
// With a run active Escape belongs to Stop, so this does nothing then. It listens in the capture phase on window so it
// sees `running` as it was when the key went down, whatever Stop's own handler does to it afterwards.
window.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('settings').hidden && !running) closeSettings(true); }, true);
$('settings').addEventListener('input', e => {   // editing again: the message is stale, and a pending auto-close must not discard the edit
  if (e.target === $('baseUrl')) baseError(false);
  if (card && e.target.closest('#card')) { card.touched = true; clearMsg(); }
  clearTimeout(saveTimer);
  $('save').textContent = 'Save';
});

// ---------- settings: the model picker ----------
// One place, three states: the grid of providers (nothing connected, or after Change), one provider's card of steps that ends in
// Connect, and the row that says what is connected. Connect asks the model a small question first and saves only if it answers.
let card = null;                              // the open card: { p: provider, mode, verifier }; mode is 'signin', 'signedin', 'code' or 'key'
let checkSeq = 0;                             // anything that comes back after the card was left or closed is dropped
const OLLAMA_CMD = 'OLLAMA_ORIGINS=chrome-extension://* ollama serve';
const REFUSED = {
  key: () => 'The key was refused. Check it and try again.',
  model: where => `That model isn't available on ${where}. Pick another.`,
  error: where => `${where[0].toUpperCase()}${where.slice(1)} answered with an error.`,
  network: where => `Couldn't reach ${where}.`,
};
const providerOf = id => PROVIDERS.find(p => p.id === id);
// Show a state with a short rise. The class comes off again, so opening settings later does not replay it.
function reveal(n) {
  n.hidden = false;
  n.classList.remove('enter'); void n.offsetWidth; n.classList.add('enter');
  n.onanimationend = () => n.classList.remove('enter');
}
$('picks').replaceChildren(...PROVIDERS.map(p => {
  const b = el('button', 'pick');
  b.type = 'button'; b.dataset.provider = p.id;
  b.append(el('span', 'name', p.name), el('span', 'about', p.hint));
  b.onclick = () => openCard(p);
  return b;
}));
$('ollamaCmd').textContent = OLLAMA_CMD;
copyOnClick($('ollamaCopy'), OLLAMA_CMD);

// How the section looks when settings open: the row when a model is saved, the grid when not.
function renderPicker() {
  card = null; checkSeq++;
  const on = !needsModel();
  $('card').hidden = true; $('current').hidden = !on; $('picks').hidden = on;
  if (on) { $('currentName').textContent = providerOf(presetOf(cfg)).name; $('currentModel').textContent = cfg.model; }
}
function showPicks(focusId) {                 // Change, and the back button
  card = null; checkSeq++;
  $('current').hidden = true; $('card').hidden = true; reveal($('picks'));
  ($('picks').querySelector(`[data-provider="${focusId}"]`) || $('picks').firstElementChild).focus();
}
$('change').onclick = () => showPicks(presetOf(cfg));
$('disconnect').onclick = async () => {       // the key and the model leave this browser; animation and site access stay
  await chrome.storage.local.remove([...FIELDS, 'preset']);
  cfg = { provider: 'openai', baseUrl: '', apiKey: '', model: '', preset: '' };
  Object.assign(savedFields, modelFields(cfg));
  applyModel();
  showPicks();
};
$('back').onclick = () => showPicks(card.p.id);

function openCard(p) {
  const mine = !needsModel() && presetOf(cfg) === p.id ? cfg : null;    // back to the connected provider: its key and model are already in
  card = { p, mode: p.kind === 'oauth' && !mine?.apiKey ? 'signin' : 'key', verifier: '', touched: false };   // touched: something was typed or minted here
  checkSeq++;
  const custom = p.kind === 'custom', model = mine?.model || p.models[0] || '';
  $('provider').value = custom ? mine?.provider || 'openai' : p.provider; syncProvider();
  $('baseUrl').value = custom ? mine?.baseUrl || '' : p.baseUrl;
  $('apiKey').value = mine?.apiKey || '';
  $('code').value = '';
  $('modelPick').replaceChildren(...p.models.map(m => new Option(m, m)), new Option('Other…', ''));
  $('modelPick').value = p.models.includes(model) ? model : '';
  $('model').value = model;
  $('cardName').textContent = p.name;
  $('keyPageText').textContent = `Open ${p.name} keys page`;
  $('keyHelp').textContent = p.keyHelp;
  showKey(false); baseError(false); clearMsg(); refocus = false; busy(false);
  $('signin').disabled = false; $('signin').textContent = 'Sign in with OpenRouter';
  $('picks').hidden = true; $('current').hidden = true; reveal($('card'));
  layoutCard();
  focusCard();
}
// Which steps show, top to bottom, follows the provider and, for OpenRouter, how the key is coming.
function layoutCard() {
  const { p, mode } = card, custom = p.kind === 'custom';
  const keyPage = p.kind === 'key' || (p.kind === 'oauth' && mode === 'key');
  const show = {
    stepSignin: mode === 'signin', stepCode: mode === 'code', stepLocal: p.kind === 'local', stepKeyPage: keyPage,
    stepProvider: custom, stepBase: custom, stepKey: custom || keyPage, stepModel: mode !== 'signin',
  };
  let steps = 0;
  for (const [id, on] of Object.entries(show)) { $(id).hidden = !on; steps += on; }
  $('steps').classList.toggle('plain', custom || steps < 2);   // numbers only where there is more than one step
  $('signedIn').hidden = mode !== 'signedin';
  $('connectModel').hidden = mode === 'signin';
  $('viaKey').hidden = !(p.kind === 'oauth' && (mode === 'signin' || mode === 'key'));
  $('viaKey').textContent = mode === 'key' ? `or sign in with ${p.name}` : 'or paste a key';
  $('keyHelp').hidden = !p.keyHelp;
  $('keyLabel').textContent = custom ? 'API key' : 'Paste the key';
  $('modelStep').textContent = custom ? 'Model' : 'Pick a model';
  $('modelStep').htmlFor = custom ? 'model' : 'modelPick';
  syncModel();
}
function focusCard() {                        // the first thing there is to do
  const { p, mode } = card;
  $(p.kind === 'custom' ? 'baseUrl' : mode === 'signin' ? 'signin' : mode === 'code' ? 'code' : p.kind === 'local' || mode === 'signedin' ? 'modelPick' : 'apiKey').focus();
}
// The model field holds the model that will be saved. It shows when the model is typed: on the Other card, or with "Other…" picked.
function syncModel() {
  const custom = card.p.kind === 'custom';
  $('modelPick').hidden = custom;
  $('model').hidden = !(custom || !$('modelPick').value);
}
$('modelPick').onchange = () => {
  $('model').value = $('modelPick').value;
  syncModel();
  if (!$('modelPick').value) $('model').focus();
};
$('keyPage').onclick = () => chrome.tabs.create({ url: card.p.keyUrl });
$('viaKey').onclick = () => { card.mode = card.mode === 'key' ? 'signin' : 'key'; clearMsg(); layoutCard(); focusCard(); };
$('card').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input') && !$('connectModel').hidden) { e.preventDefault(); connect(); } });

// What went wrong, in one line under the button; the server's own words follow.
const say = (text, detail = '') => {
  $('connectMsg').textContent = detail ? `${text} ${detail}` : text;
  $('connectMsg').hidden = false;
  $('connectMsg').scrollIntoView({ block: 'nearest' });       // the sheet scrolls: the line must not be left below the edge
};
function clearMsg() { $('connectMsg').hidden = true; $('connectMsg').textContent = ''; $('saveAnyway').hidden = true; }
function complain(text, fieldId) { say(text); $(fieldId).focus(); return false; }
// A disabled button that had the focus drops it to the page: it is given back when the button can be pressed again.
let refocus = false;
function busy(on) {
  if (on) refocus = document.activeElement === $('connectModel');
  $('connectModel').disabled = on; $('connectModel').textContent = on ? 'Connecting…' : 'Connect';
  if (!on && refocus) { refocus = false; $('connectModel').focus(); }
}
// The line under Connect for a check that failed. Ollama has no key, so there a refusal means the browser was not let in.
function refusal(r, p, c) {
  const local = p.kind === 'local', where = local ? 'Ollama' : p.kind === 'custom' ? 'that address' : p.name;
  if (r.reason === 'key') return local ? 'Ollama refused the browser. Quit the Ollama app, then start it with the command above.' : c.apiKey ? REFUSED.key() : 'That address wants a key. Paste one and try again.';
  if (r.reason === 'model') return local ? `Ollama doesn't have that model. Run ollama pull ${c.model}, or pick another.` : REFUSED.model(where);
  if (r.reason === 'network' && local) return r.timeout ? 'Ollama is still loading the model. Wait a moment and press Connect again.' : "Couldn't reach Ollama. Is it running?";
  return REFUSED[r.reason](where);
}

// Sign in with OpenRouter. The window opens from this click. If it cannot finish (the user closes it, or OpenRouter would not take
// the callback address this extension is given), OpenRouter's own page opens in a tab and shows a code to paste instead.
async function signIn() {
  const mine = card, had = document.activeElement === $('signin');
  clearMsg();
  $('signin').disabled = true; $('signin').textContent = 'Signing in…';
  mine.verifier = pkceVerifier();
  const challenge = await pkceChallenge(mine.verifier);
  let code = '';
  try {
    const back = await chrome.identity.launchWebAuthFlow({ url: openRouterAuthUrl(challenge, chrome.identity.getRedirectURL('openrouter')), interactive: true });
    code = new URL(back).searchParams.get('code') || '';
  } catch { /* the window was closed, or the address was refused: the pasted code needs neither */ }
  if (card !== mine) return;
  const got = code && await takeKey(code);               // still "Signing in…" while the key is fetched: a second press would start a second sign-in
  if (card !== mine) return;
  $('signin').disabled = false; $('signin').textContent = 'Sign in with OpenRouter';
  if (got) return $('modelPick').focus();
  if (code) { if (had) $('signin').focus(); return; }    // refused or not reachable: the line is under the button, and it can be pressed again
  chrome.tabs.create({ url: openRouterAuthUrl(challenge) });
  mine.mode = 'code'; layoutCard(); $('code').focus();
}
$('signin').onclick = signIn;
// OpenRouter's code for the user's own key. True when the key is in the card.
async function takeKey(code) {
  const mine = card;
  try {
    const key = await exchangeCode(code, mine.verifier);
    if (card !== mine) return false;
    $('apiKey').value = key; mine.mode = 'signedin'; mine.touched = true; layoutCard();
    return true;
  } catch (e) {
    if (card === mine) say(e.status ? "OpenRouter didn't accept the code. Sign in again." : REFUSED.network('OpenRouter'), e.message);
    return false;
  }
}

// Connect: check, then save. "Save anyway" is the same without the check. True when the model was saved.
async function connect({ anyway = false } = {}) {
  if ($('connectModel').disabled) return false;
  const mine = card, p = mine.p, seq = ++checkSeq, custom = p.kind === 'custom';
  clearMsg();
  if (mine.mode === 'code') {                 // the code OpenRouter showed becomes the key first
    const code = $('code').value.trim();
    if (!code) return complain('Paste the code first.', 'code');
    busy(true);
    const got = await takeKey(code);
    if (seq !== checkSeq) return false;
    busy(false);
    if (!got) return false;
  }
  const provider = custom ? $('provider').value : p.provider, baseUrl = custom ? $('baseUrl').value.trim() : p.baseUrl;
  // The address of a provider that has its own button counts as that provider, whichever way it was typed in.
  const c = { provider, baseUrl, apiKey: p.kind === 'local' ? '' : $('apiKey').value.trim(), model: $('model').value.trim(), preset: custom ? byAddress({ provider, baseUrl }) : p.id };
  if (custom && !(c.baseUrl ? isHttpUrl(c.baseUrl) : c.provider === 'anthropic')) { baseError(true); $('baseUrl').focus(); return false; }   // Anthropic may leave it out
  if (!c.apiKey && (p.kind === 'key' || p.kind === 'oauth')) return complain('Paste the key first.', 'apiKey');
  if (!c.model) return complain('Add a model first.', 'model');
  busy(true);
  const r = anyway ? { ok: true } : await checkConnection({ ...c, session: chatSession });
  if (seq !== checkSeq) return false;
  busy(false);
  if (!r.ok) {
    say(refusal(r, p, c), r.message);
    $('saveAnyway').hidden = false;
    if (document.activeElement === $('save')) $('connectModel').focus();   // pressed from Save: the way on is Connect, and the line is right under it
    return false;
  }
  await chrome.storage.local.set(c);
  cfg = c;
  Object.assign(savedFields, modelFields(c));
  applyModel();
  reveal($('current'));
  $('change').focus();
  return true;
}
$('connectModel').onclick = () => connect();
$('saveAnyway').onclick = () => connect({ anyway: true });

// ---------- browser bridge (through the service worker) ----------
const waiting = new Map();
let port, nextId = 0;
function connectWorker() {
  port = chrome.runtime.connect({ name: 'panel' });
  port.onMessage.addListener(m => {
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    m.error ? w.reject(new Error(m.error)) : w.resolve(m.result);
  });
  port.onDisconnect.addListener(() => {     // the service worker stopped or restarted: what was asked on this port gets no answer, and the next call needs a new one
    void chrome.runtime.lastError;
    for (const w of waiting.values()) w.reject(new Error('The extension restarted while this was running.'));
    waiting.clear();
    connectWorker();
  });
}
connectWorker();
function tool(name, args, tabId) {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    port.postMessage({ id, tool: name, args, tabId, label: cfg.model || 'Agent' });
  });
}
// A run is over (answered, failed or stopped): the overlay on its tab is not "thinking" any more, so the worker takes it down at once.
function runEnded(tabId) {
  try { port.postMessage({ ended: true, tabId }); } catch { /* the worker restarted and the port is gone: the page takes its overlay down itself after its idle time */ }
}

async function targetTab() {
  const forced = new URLSearchParams(location.search).get('tab');   // tests open the panel as a tab
  if (forced) return Number(forced);
  const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return t?.id;
}

// ---------- Ask view: the tab the agent acts on ----------
// While a run is active the row stays on the run's tab (runTab): that is the tab the agent keeps working in.
let runTab = null, actsId, actsSeq = 0;
async function showTarget() {
  const seq = ++actsSeq;
  let t = null;
  try { t = await chrome.tabs.get(runTab ?? await targetTab()); } catch { /* no tab, or it is gone */ }
  if (seq !== actsSeq) return;                 // a newer lookup is in flight
  actsId = t?.id;
  $('actsOn').hidden = !t;
  if (!t) return;
  const fav = t.status !== 'loading' && /^(https?|data):/.test(t.favIconUrl || '');   // same rule as the Agents tab rows
  $('actsIcon').hidden = !fav; $('actsDot').hidden = fav;
  if (fav && $('actsIcon').getAttribute('src') !== t.favIconUrl) $('actsIcon').src = t.favIconUrl;
  $('actsTitle').textContent = t.title || t.url || 'New tab';
  $('actsHost').textContent = hostOf(t.url);
  $('actsOn').title = `Acts on this tab: ${t.url}`;
}
chrome.tabs.onActivated.addListener(showTarget);
chrome.tabs.onUpdated.addListener(id => { if (id === actsId) showTarget(); });
chrome.windows.onFocusChanged.addListener(showTarget);
showTarget();

// ---------- log rendering ----------
const log = $('log');
const emptyState = $('empty');                 // kept so New chat can put it back
const add = (cls, html) => {
  $('empty')?.remove();
  const el = document.createElement('div');
  el.className = cls;
  if (html != null) el.textContent = html;
  log.appendChild(el);
  log.scrollTop = log.scrollHeight;
  return el;
};

// One model call is one card: a sentence per action, and behind "Details" what a user does not need to read: the raw
// commands with their refs and replies, how long the model took, the tokens.
function render(ev, state) {
  if (ev.type === 'step') {
    state.card = add('step');
    state.acts = new Map();                        // command's number in the reply -> its row
    state.outs = new Map();                        // command's number -> its reply, in Details
    state.think = el('div', 'think');
    state.think.append(el('span', 'st'), el('span', null, 'Thinking…'));
    state.raw = el('div', 'raw');
    state.meta = el('div', 'meta');
    state.meta.append(el('span', null, `Step ${ev.step}`), el('span', 't', 'thinking…'));
    const more = el('details');
    more.append(el('summary', null, 'Details'), state.raw, state.meta);
    state.card.append(state.think, more);
  }
  if (ev.type === 'line') {
    const a = el('div', 'act run');
    a.append(el('span', 'st'), el('span', 'say', describe(ev.line, state.names)));
    state.card.insertBefore(a, state.think);
    const raw = el('div');
    raw.append(el('code', null, ev.line), el('span'));
    state.raw.append(raw);
    state.acts.set(ev.row, a);
    state.outs.set(ev.row, raw.lastChild);
    log.scrollTop = log.scrollHeight;
  }
  if (ev.type === 'result') {
    let a = state.acts?.get(ev.row);
    if (!a) { render({ type: 'line', row: ev.row, line: ev.line }, state); a = state.acts.get(ev.row); }
    a.className = 'act ' + (ev.ok ? 'ok' : 'bad');
    state.outs.get(ev.row).textContent = ev.text.length > 300 ? ev.text.slice(0, 299) + '…' : ev.text;
    if (!ev.ok) a.append(el('span', 'why', ev.text.length > 140 ? ev.text.slice(0, 139) + '…' : ev.text));   // a failure is said where it happened
  }
  if (ev.type === 'timing') {
    state.think.remove();
    for (const a of state.acts.values()) if (a.classList.contains('run')) a.className = 'act ok';
    const tok = ev.usage?.input ? ` · ${ev.usage.input}→${ev.usage.output} tok` : '';
    state.meta.querySelector('.t').textContent =
      `model ${(ev.llmMs / 1000).toFixed(1)}s${ev.firstActionMs != null ? ` · first action at ${(ev.firstActionMs / 1000).toFixed(1)}s` : ''}${tok}`;
    if (!state.acts.size) state.card.remove();     // a reply that only gave the answer has nothing to show here
  }
  if (ev.type === 'answer') {
    const card = add('answer', ev.text);
    const m = document.createElement('div');
    m.className = 'meta';
    m.textContent = `${ev.steps} model call${ev.steps > 1 ? 's' : ''} · ${(ev.ms / 1000).toFixed(1)}s`;
    const copy = el('button', 'copy', 'Copy');
    copyOnClick(copy, ev.text);
    m.append(copy);
    card.appendChild(m);
    log.scrollTop = log.scrollHeight;             // the footer was added after the card scrolled into view
  }
  if (ev.type === 'stopped') {                    // the user stopped the run: quiet, and a step cut short is not "thinking…"
    state.think?.remove();
    const t = state.meta?.querySelector('.t');
    if (t?.textContent === 'thinking…') t.textContent = '';
    for (const a of state.acts?.values() ?? []) if (a.classList.contains('run')) a.className = 'act';   // never finished: neither pulsing nor ok
    if (state.acts && !state.acts.size) state.card.remove();
    add('stopped', 'Stopped.');
  }
}

// ---------- run ----------
// Run and Stop swap while a run is active; New chat is offered when the log has content and nothing is running.
// Once Stop is pressed the button reads Stopping… and stays disabled until the run has ended.
const syncRun = () => {
  const stopping = !!running?.signal.aborted;
  $('go').hidden = !!running; $('stop').hidden = !running;
  $('stop').disabled = stopping; $('stop').textContent = stopping ? 'Stopping…' : 'Stop';
  $('newChat').hidden = !!running || !!$('empty');
};
// The Stop button and Escape both end up here. A tool call that is already under way can't be cancelled and may take
// a moment to return, so the panel says it is stopping straight away.
function stopRun() {
  if (!running) return;
  running.abort();
  syncRun();
}
$('ask').onsubmit = async e => {
  e.preventDefault();
  if (running) return;
  if (needsModel()) { $('modelHint').hidden = false; $('settings').hidden = false; return; }
  const task = $('task').value.trim();
  if (!task) return;
  $('task').value = ''; growTask();
  add('msg user', task);
  const tabId = await targetTab();
  running = new AbortController();
  runTab = tabId;
  syncRun();
  const state = { names: new Map() };               // ref -> what the page listing called it, for the log's sentences
  try {
    await runAgent({
      task, cfg: { ...cfg, session: chatSession }, signal: running.signal,
      exec: (name, args) => tool(name, args, tabId),
      observe: async () => {
        const listing = await observePage((name, args) => tool(name, args, tabId));
        refNames(listing, state.names);
        return listing;
      },
      emit: ev => render(ev, state),
    });
  } catch (err) {
    // Stop or Escape aborts the signal; whatever error that surfaces as (agent.js throws 'stopped'), it is not a failure.
    if (running.signal.aborted) render({ type: 'stopped' }, state);
    else add('error', err.message);
  } finally {
    running = null; runTab = null;
    syncRun(); showTarget();
    runEnded(tabId);
  }
};
$('stop').onclick = stopRun;
$('task').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('ask').requestSubmit(); } });

// ---------- Ask view: New chat, Escape, growing task box ----------
$('newChat').onclick = () => { chatSession = newSession(); log.replaceChildren(emptyState); renderHere(); syncRun(); $('task').focus(); };
// Escape stops a run from anywhere in the panel; with nothing running it does nothing.
document.addEventListener('keydown', e => { if (e.key === 'Escape') stopRun(); });
// The task box starts at 2 rows (CSS min-height) and grows with its text up to 6 (CSS max-height), then scrolls.
function growTask() {
  const t = $('task');
  t.style.height = 'auto';
  t.style.height = `${t.scrollHeight + t.offsetHeight - t.clientHeight}px`;     // scrollHeight excludes the borders
}
$('task').addEventListener('input', growTask);

loadSettings();
