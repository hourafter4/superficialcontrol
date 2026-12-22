import { REPO, QUICK_SETUP, NPX_SETUP, SOURCE_SETUP, HARNESSES, copyOnClick, setCommand, watchBridge } from './onboard.js';

for (const [id, cmd] of [['quickCmd', QUICK_SETUP], ['npxCmd', NPX_SETUP], ['sourceCmd', SOURCE_SETUP]]) setCommand(document.getElementById(id), cmd);
document.getElementById('harnesses').textContent = HARNESSES;
document.getElementById('repo').href = REPO;
document.getElementById('privacy').href = `${REPO}/blob/main/PRIVACY.md`;
copyOnClick(document.getElementById('copyQuick'), QUICK_SETUP);
copyOnClick(document.getElementById('copyNpx'), NPX_SETUP);
copyOnClick(document.getElementById('copySource'), SOURCE_SETUP);
// Connected, with nobody in it yet: where agents use the agent browser by default, the user's own Chrome is not where they work.
const connected = (s, idle) => s.agents.length ? `Connected. In use by ${s.agents.join(', ')}.` : idle;
const MAIN_IDLE = 'Connected. By default, agents use the agent browser; set SC_BROWSER=main to send them here.';
const AGENT_IDLE = 'Connected. Your agents can use this browser now.';

// Both intros start hidden. The role this browser was last told it has (kept in storage by the service worker) decides at once; with none kept,
// the first status that has one does. A first load has none until the host's hello comes, so for up to a second the page waits for it; after
// that, no word means the user's own Chrome. Written only when it changes, so the intro that is not shown is never shown.
const mainIntro = document.getElementById('mainIntro'), agentIntro = document.getElementById('agentIntro');
const hide = (node, v) => { if (node.hidden !== v) node.hidden = v; };
const showIntro = agent => { hide(mainIntro, agent); hide(agentIntro, !agent); };
chrome.storage.local.get('bridgeRole').then(k => { if (k.bridgeRole && mainIntro.hidden && agentIntro.hidden) showIntro(k.bridgeRole === 'agent'); });
let waiting = true;
setTimeout(() => { waiting = false; if (mainIntro.hidden && agentIntro.hidden) showIntro(false); }, 1000);

const browserCmd = document.getElementById('browserCmd'), ownWindow = document.getElementById('ownWindow');
const browserStep = document.getElementById('browserStep'), askNum = document.getElementById('askNum');
const mac = navigator.platform.startsWith('Mac');
watchBridge(s => {
  if (s.role || s.connected || !waiting) showIntro(s.role === 'agent');   // the agent browser has steps of its own; the user's own Chrome, or no word, the setup ones
  setCommand(browserCmd, s.cmd || 'sc browser');                          // in the user's own Chrome's step 2: what setup printed, when a host has said
  // Whether the user's own Chrome's intro speaks of the agent browser: a connected host says agents use it by default by sending its command
  // (a host from before roles sends none, as one does where there is no Google Chrome); before one is connected, a Mac may be such a place.
  const byDefault = s.connected ? !!s.cmd : mac;
  hide(ownWindow, !byDefault);
  hide(browserStep, !byDefault);
  askNum.textContent = byDefault ? 'Step 3' : 'Step 2';
  document.getElementById('status').classList.toggle('on', s.connected);
  document.getElementById('statusText').textContent = !s.connected
    ? 'Waiting for the bridge… this turns green when setup is done.' : connected(s, byDefault ? MAIN_IDLE : AGENT_IDLE);
  document.getElementById('agentStatus').classList.toggle('on', s.connected);
  document.getElementById('agentStatusText').textContent = !s.connected
    ? `Not connected. In a terminal, run: ${s.cmd || 'sc browser'}` : connected(s, AGENT_IDLE);
});
