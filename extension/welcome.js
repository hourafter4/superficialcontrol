import { REPO, QUICK_SETUP, NPX_SETUP, SOURCE_SETUP, HARNESSES, copyOnClick, watchBridge } from './onboard.js';

document.getElementById('quickCmd').textContent = QUICK_SETUP;
document.getElementById('npxCmd').textContent = NPX_SETUP;
document.getElementById('sourceCmd').textContent = SOURCE_SETUP;
document.getElementById('harnesses').textContent = HARNESSES;
document.getElementById('repo').href = REPO;
document.getElementById('privacy').href = `${REPO}/blob/main/PRIVACY.md`;
copyOnClick(document.getElementById('copyQuick'), QUICK_SETUP);
copyOnClick(document.getElementById('copyNpx'), NPX_SETUP);
copyOnClick(document.getElementById('copySource'), SOURCE_SETUP);
watchBridge(s => {
  document.getElementById('status').classList.toggle('on', s.connected);
  document.getElementById('statusText').textContent = !s.connected
    ? 'Waiting for the bridge… this turns green when setup is done.'
    : s.agents.length ? `Connected. In use by ${s.agents.join(', ')}.` : 'Connected. Your agents can use this browser now.';
});
