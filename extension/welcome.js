import { REPO, SETUP, HARNESSES, copyOnClick, watchBridge } from './onboard.js';

document.getElementById('cmd').textContent = SETUP;
document.getElementById('harnesses').textContent = HARNESSES;
document.getElementById('repo').href = REPO;
document.getElementById('privacy').href = `${REPO}/blob/main/PRIVACY.md`;
copyOnClick(document.getElementById('copy'), SETUP);
const connected = s => s.agents.length ? `Connected. In use by ${s.agents.join(', ')}.` : 'Connected. Your agents can use this browser now.';
watchBridge(s => {
  const agent = s.role === 'agent';          // the agent browser has steps of its own; the user's own Chrome, or no word yet, gets the setup ones
  document.getElementById('mainIntro').hidden = agent;
  document.getElementById('agentIntro').hidden = !agent;
  document.getElementById('status').classList.toggle('on', s.connected);
  document.getElementById('statusText').textContent = !s.connected
    ? 'Waiting for the bridge… this turns green when setup is done.' : connected(s);
  document.getElementById('agentStatus').classList.toggle('on', s.connected);
  document.getElementById('agentStatusText').textContent = !s.connected
    ? `Not connected. In a terminal, run: ${s.cmd || 'sc browser'}` : connected(s);
});
