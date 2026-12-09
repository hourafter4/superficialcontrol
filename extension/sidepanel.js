import { runAgent, observePage } from './agent.js';
import { REPO, SETUP, copyOnClick, watchBridge } from './onboard.js';

const $ = id => document.getElementById(id);
const FIELDS = ['provider', 'baseUrl', 'apiKey', 'model'];
let cfg = {};
let running = null;

// ---------- settings ----------
async function loadSettings() {
  const s = await chrome.storage.local.get([...FIELDS, 'animate', 'permMode', 'sites']);
  cfg = { provider: s.provider || 'openai', baseUrl: s.baseUrl || '', apiKey: s.apiKey || '', model: s.model || '' };
  for (const f of FIELDS) $(f).value = cfg[f];
  $('animate').value = s.animate === false ? 'off' : s.animate === 'smooth' ? 'smooth' : 'fast';
  $('permMode').value = s.permMode === 'act' ? 'act' : 'ask';
  renderSites(s.sites || {});
  syncProvider();
  $('modelTag').textContent = cfg.model ? `${cfg.model}` : 'No model set';
  renderHere();
}

// ---------- first run: connect coding agents, or add a model for the agent here ----------
let bridgeState = { connected: false, agents: [] };
function renderHere() {
  if (!$('empty')) return;
  $('hereLead').textContent = cfg.model ? 'Tell the agent what to do on the current tab.' : bridgeState.connected ? 'Use the agent here too' : 'Or use the agent here';
  $('hereSub').hidden = !!cfg.model;
}
$('cmd').textContent = SETUP;
$('repo').href = REPO;
copyOnClick($('copy'), SETUP);
$('guide').onclick = e => { e.preventDefault(); chrome.tabs.create({ url: 'welcome.html' }); };
$('addModel').onclick = () => { $('settings').hidden = false; $('baseUrl').focus(); };
watchBridge(s => {
  bridgeState = s;
  if (!$('empty')) return;
  $('bridge').classList.toggle('on', s.connected);
  $('bridgeText').textContent = !s.connected ? 'Coding agents: not connected'
    : s.agents.length ? `Connected · in use by ${s.agents.join(', ')}` : 'Coding agents connected';
  $('connect').hidden = s.connected;
  renderHere();
});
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
  const pace = $('animate').value;
  await chrome.storage.local.set({ ...v, animate: pace === 'off' ? false : pace, permMode: $('permMode').value });
  $('settings').hidden = true;
  await loadSettings();
};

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
