import { REPO, SETUP, HARNESSES, copyOnClick, setCommand, watchBridge } from './onboard.js';

setCommand(document.getElementById('cmd'), SETUP);
document.getElementById('harnesses').textContent = HARNESSES;
document.getElementById('repo').href = REPO;
document.getElementById('privacy').href = `${REPO}/blob/main/PRIVACY.md`;
copyOnClick(document.getElementById('copy'), SETUP);
// Connected, with nobody in it yet: the user's own Chrome is not where agents work by default, the agent browser is.
const connected = (s, idle) => s.agents.length ? `Connected. In use by ${s.agents.join(', ')}.` : idle;
const MAIN_IDLE = 'Connected. Agents use the agent browser; set SC_BROWSER=main to send them here.';
const AGENT_IDLE = 'Connected. Your agents can use this browser now.';

// Both intros start hidden. The role this browser was last told it has (kept in storage by the service worker) decides at once; with none kept,
// the first status does, and no word on it means the user's own Chrome. Written only when it changes, so the intro that is not shown is never shown.
const mainIntro = document.getElementById('mainIntro'), agentIntro = document.getElementById('agentIntro');
const hide = (node, v) => { if (node.hidden !== v) node.hidden = v; };
const showIntro = agent => { hide(mainIntro, agent); hide(agentIntro, !agent); };
chrome.storage.local.get('bridgeRole').then(k => { if (k.bridgeRole && mainIntro.hidden && agentIntro.hidden) showIntro(k.bridgeRole === 'agent'); });

watchBridge(s => {
  showIntro(s.role === 'agent');             // the agent browser has steps of its own; the user's own Chrome, or no word yet, gets the setup ones
  document.getElementById('status').classList.toggle('on', s.connected);
  document.getElementById('statusText').textContent = !s.connected
    ? 'Waiting for the bridge… this turns green when setup is done.' : connected(s, MAIN_IDLE);
  document.getElementById('agentStatus').classList.toggle('on', s.connected);
  document.getElementById('agentStatusText').textContent = !s.connected
    ? `Not connected. In a terminal, run: ${s.cmd || 'sc browser'}` : connected(s, AGENT_IDLE);
});
