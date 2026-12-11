import { runAgent, observePage } from './agent.js';
import { REPO, SETUP, bridgeStatus, copyOnClick, watchBridge } from './onboard.js';

const $ = id => document.getElementById(id);
const FIELDS = ['provider', 'baseUrl', 'apiKey', 'model'];
let cfg = {};
let savedFields = {};                // every settings field as last saved: closing settings without saving puts these back
let running = null;

// ---------- settings ----------
async function loadSettings() {
  const s = await chrome.storage.local.get([...FIELDS, 'animate', 'permMode', 'sites']);
  cfg = { provider: s.provider || 'openai', baseUrl: s.baseUrl || '', apiKey: s.apiKey || '', model: s.model || '' };
  savedFields = { ...cfg, animate: s.animate === false ? 'off' : s.animate === 'smooth' ? 'smooth' : 'fast', permMode: s.permMode === 'act' ? 'act' : 'ask' };
  fillFields();
  renderSites(s.sites || {});
  $('modelTag').textContent = cfg.model ? `${cfg.model}` : 'No model set';
  renderHere();
}
function fillFields() {
  for (const [id, v] of Object.entries(savedFields)) $(id).value = v;
  syncProvider();
}

// ---------- views: Agents (who controls which tabs) and Ask (the agent here) ----------
function showView(view) {
  const ask = view === 'ask';
  $('agents').hidden = ask; $('log').hidden = !ask; $('ask').hidden = !ask;
  $('viewAgents').setAttribute('aria-selected', String(!ask));
  $('viewAsk').setAttribute('aria-selected', String(ask));
  $('viewAgents').tabIndex = ask ? -1 : 0;     // roving tabindex: only the selected tab is a Tab stop
  $('viewAsk').tabIndex = ask ? 0 : -1;
  try { localStorage.setItem('view', view); } catch { /* storage blocked: the choice just isn't remembered */ }
}
$('viewAgents').onclick = () => showView('agents');
$('viewAsk').onclick = () => showView('ask');
document.querySelector('[role=tablist]').addEventListener('keydown', e => {   // Left/Right move between the tabs; the view follows focus
  const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (!step) return;
  e.preventDefault();
  const tabs = [...e.currentTarget.querySelectorAll('[role=tab]')];
  const next = tabs[(tabs.indexOf(e.target) + step + tabs.length) % tabs.length];
  next.click();
  next.focus();
});
try { showView(localStorage.getItem('view') === 'ask' ? 'ask' : 'agents'); } catch { showView('agents'); }

function renderHere() {
  if (!$('empty')) return;
  $('hereLead').textContent = cfg.model ? 'Tell the agent what to do on the current tab.' : 'Use the agent here';
  $('hereSub').hidden = !!cfg.model;
}
$('cmd').textContent = SETUP;
$('repo').href = REPO;
copyOnClick($('copy'), SETUP);
$('guide').onclick = e => { e.preventDefault(); chrome.tabs.create({ url: 'welcome.html' }); };
$('addModel').onclick = () => { $('settings').hidden = false; $('baseUrl').focus(); };

// ---------- Agents view ----------
// Titles, URLs, labels and activity come from pages and agents: every node is built with textContent.
const STATE = { working: 'Working', waiting: 'Waiting for you', paused: 'Paused', idle: 'Idle' };
const VIA = { mcp: 'MCP', cli: 'CLI' };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const ago = t => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? `${s} s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : `${Math.floor(s / 3600)} h ago`; };
const hostOf = url => { try { return new URL(url).host || url; } catch { return url || ''; } };
const focusTab = (id, windowId) => { chrome.tabs.update(id, { active: true }); chrome.windows.update(windowId, { focused: true }); };

function sessionCard(s) {
  const c = el('article', `sess ${s.state}`);
  c.style.setProperty('--c', s.color);
  // The title is the tab group's: "harness · task" (or project), numbered when two agents would look the same.
  const what = s.title.startsWith(`${s.label} · `) ? s.title.slice(s.label.length + 3) : '';
  const head = el('div', 'head');
  head.append(el('span', 'dot'), el('span', 'name', s.panel ? `Built-in agent · ${s.label}` : what ? s.label : s.title), el('span', 'badge', STATE[s.state] || s.state));
  c.append(head);
  if (!s.panel) {                              // the built-in agent's model is in its name
    if (s.task) head.append(el('span', 'task', what));
    const who = el('span', 'who');
    if (s.model) who.append(el('span', 'model', s.model));
    who.append(el('span', 'from', [!s.model && 'model not reported', s.task ? s.project : what, VIA[s.via]].filter(Boolean).join(' · ')));
    head.append(who);
  }
  if (s.activity) c.append(el('p', 'activity', s.activity));
  if (s.error) c.append(el('p', 'err', s.error));
  const row = el('div', 'row');
  const meta = el('span', 'meta');
  if (s.activityAt) { const t = el('span', null, ago(s.activityAt)); t.dataset.at = s.activityAt; meta.append(t, ' · '); }
  meta.append(`${s.actions} action${s.actions === 1 ? '' : 's'}`);
  row.append(meta);
  if (s.waitTab != null || s.permWindow != null) {
    const go = el('button', 'primary', s.waitTab != null ? 'Go to tab' : 'Answer the prompt');
    go.onclick = () => s.waitTab != null
      ? chrome.tabs.get(s.waitTab).then(t => focusTab(t.id, t.windowId))
      : chrome.windows.update(s.permWindow, { focused: true });
    row.append(go);
  }
  const pause = el('button', 'pause', s.paused ? 'Resume' : 'Pause');
  pause.onclick = async () => {
    await chrome.runtime.sendMessage({ sc: 'session-pause', id: s.id, pause: !s.paused });
    renderAgents(await bridgeStatus());
  };
  row.append(pause);
  c.append(row);
  const tabs = el('ul', 'tabs');
  for (const t of s.tabs) {
    const li = el('li'), b = el('button', `tab${t.current ? ' current' : ''}`);
    b.title = t.current ? `Current tab: ${t.url}` : t.url;
    const fav = !t.loading && /^(https?|data):/.test(t.icon || '');
    const ico = el(fav ? 'img' : 'span', t.loading ? 'ico spin' : fav ? 'ico' : 'ico none');
    if (fav) { ico.alt = ''; ico.src = t.icon; }
    b.append(ico, el('span', 'title', t.title || t.url || 'New tab'), el('span', 'host', hostOf(t.url)));
    b.onclick = () => focusTab(t.id, t.windowId);
    li.append(b); tabs.append(li);
  }
  c.append(tabs);
  return c;
}

function renderAgents(s) {
  const list = s.sessions || [];
  $('bridge').classList.toggle('on', s.connected);
  $('bridgeText').textContent = !s.connected ? 'Coding agents: not connected'
    : s.agents.length ? `Connected · in use by ${s.agents.join(', ')}` : 'Coding agents connected';
  $('connect').hidden = s.connected;
  $('count').textContent = list.length || '';
  $('sessions').replaceChildren(...list.map(sessionCard));
  $('noSessions').hidden = !s.connected || list.length > 0;
}
watchBridge(renderAgents, 1000);
setInterval(() => { for (const t of document.querySelectorAll('[data-at]')) t.textContent = ago(Number(t.dataset.at)); }, 1000);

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
chrome.storage.onChanged.addListener(c => { if (c.sites) renderSites(c.sites.newValue || {}); });
function syncProvider() {
  $('baseUrl').placeholder = $('provider').value === 'anthropic' ? 'https://api.anthropic.com' : 'https://openrouter.ai/api/v1';
}
$('provider').onchange = syncProvider;
$('gear').onclick = () => { $('settings').hidden = !$('settings').hidden; };
$('save').onclick = async () => {
  const v = Object.fromEntries(FIELDS.map(f => [f, $(f).value.trim()]));
  if (v.baseUrl && !isHttpUrl(v.baseUrl)) { baseError(true); $('baseUrl').focus(); return; }
  const pace = $('animate').value;
  await chrome.storage.local.set({ ...v, animate: pace === 'off' ? false : pace, permMode: $('permMode').value });
  await loadSettings();
  $('save').textContent = 'Saved';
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
  $('gear').setAttribute('aria-expanded', String(!$('settings').hidden));
  if (!$('settings').hidden) return;
  clearTimeout(saveTimer);
  $('save').textContent = 'Save';
  fillFields(); baseError(false); showKey(false);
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
  clearTimeout(saveTimer);
  $('save').textContent = 'Save';
});

// ---------- browser bridge (through the service worker) ----------
const port = chrome.runtime.connect({ name: 'panel' });
const waiting = new Map();
let nextId = 0;
port.onMessage.addListener(m => {
  const w = waiting.get(m.id);
  if (!w) return;
  waiting.delete(m.id);
  m.error ? w.reject(new Error(m.error)) : w.resolve(m.result);
});
function tool(name, args, tabId) {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    port.postMessage({ id, tool: name, args, tabId, label: cfg.model || 'Agent' });
  });
}

async function targetTab() {
  const forced = new URLSearchParams(location.search).get('tab');   // tests open the panel as a tab
  if (forced) return Number(forced);
  const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return t?.id;
}

// ---------- log rendering ----------
const log = $('log');
const add = (cls, html) => {
  $('empty')?.remove();
  const el = document.createElement('div');
  el.className = cls;
  if (html != null) el.textContent = html;
  log.appendChild(el);
  log.scrollTop = log.scrollHeight;
  return el;
};

function render(ev, state) {
  if (ev.type === 'step') {
    state.card = add('step');
    state.meta = document.createElement('div');
    state.meta.className = 'meta';
    state.meta.innerHTML = `<span>Step ${ev.step}</span><span class="t">thinking…</span>`;
    state.card.appendChild(state.meta);
    state.acts = new Map();
  }
  if (ev.type === 'line') {
    const a = document.createElement('div');
    a.className = 'act run';
    a.innerHTML = '<span class="st"></span><span class="cmd"></span>';
    a.querySelector('.cmd').textContent = ev.line;
    state.card.appendChild(a);
    state.acts.set(ev.line, a);
    log.scrollTop = log.scrollHeight;
  }
  if (ev.type === 'result') {
    let a = state.acts?.get(ev.line);
    if (!a) { render({ type: 'line', line: ev.line }, state); a = state.acts.get(ev.line); }
    a.className = 'act ' + (ev.ok ? 'ok' : 'bad');
    const why = document.createElement('span');
    why.className = 'why';
    why.textContent = ev.text.length > 140 ? ev.text.slice(0, 139) + '…' : ev.text;
    a.appendChild(why);
  }
  if (ev.type === 'timing') {
    for (const a of state.acts.values()) if (a.classList.contains('run')) a.className = 'act ok';
    const tok = ev.usage?.input ? ` · ${ev.usage.input}→${ev.usage.output} tok` : '';
    state.meta.querySelector('.t').textContent =
      `model ${(ev.llmMs / 1000).toFixed(1)}s${ev.firstActionMs != null ? ` · first action at ${(ev.firstActionMs / 1000).toFixed(1)}s` : ''}${tok}`;
  }
  if (ev.type === 'answer') {
    const el = add('answer', ev.text);
    const m = document.createElement('div');
    m.className = 'meta';
    m.textContent = `${ev.steps} model call${ev.steps > 1 ? 's' : ''} · ${(ev.ms / 1000).toFixed(1)}s`;
    el.appendChild(m);
  }
}

// ---------- run ----------
$('ask').onsubmit = async e => {
  e.preventDefault();
  if (running) return;
  if (!cfg.model || (cfg.provider === 'openai' && !cfg.baseUrl)) { $('settings').hidden = false; return; }
  const task = $('task').value.trim();
  if (!task) return;
  $('task').value = '';
  add('msg user', task);
  const tabId = await targetTab();
  running = new AbortController();
  $('go').hidden = true; $('stop').hidden = false;
  const state = {};
  try {
    await runAgent({
      task, cfg, signal: running.signal,
      exec: (name, args) => tool(name, args, tabId),
      observe: () => observePage((name, args) => tool(name, args, tabId)),
      emit: ev => render(ev, state),
    });
  } catch (err) {
    add('error', err.message);
  } finally {
    running = null;
    $('go').hidden = false; $('stop').hidden = true;
  }
};
$('stop').onclick = () => running?.abort();
$('task').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('ask').requestSubmit(); } });

loadSettings();
