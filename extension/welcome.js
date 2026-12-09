import { REPO, SETUP, HARNESSES, copyOnClick, watchBridge } from './onboard.js';

document.getElementById('cmd').textContent = SETUP;
document.getElementById('harnesses').textContent = HARNESSES;
document.getElementById('repo').href = REPO;
document.getElementById('privacy').href = `${REPO}/blob/main/PRIVACY.md`;
copyOnClick(document.getElementById('copy'), SETUP);
watchBridge(s => {
  document.getElementById('status').classList.toggle('on', s.connected);
  document.getElementById('statusText').textContent = !s.connected
    ? 'Waiting for the bridge… this turns green when setup is done.'
    : s.agents.length ? `Connected. In use by ${s.agents.join(', ')}.` : 'Connected. Your agents can use this browser now.';
});
