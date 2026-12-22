import { REPO, QUICK_SETUP, NPX_SETUP, SOURCE_SETUP, HARNESSES, copyOnClick, setCommand, watchAccess, watchBridge } from './onboard.js';

for (const [id, cmd] of [['quickCmd', QUICK_SETUP], ['npxCmd', NPX_SETUP], ['sourceCmd', SOURCE_SETUP]]) setCommand(document.getElementById(id), cmd);
document.getElementById('harnesses').textContent = HARNESSES;
document.getElementById('repo').href = REPO;
document.getElementById('privacy').href = `${REPO}/blob/main/PRIVACY.md`;
copyOnClick(document.getElementById('copyQuick'), QUICK_SETUP);
copyOnClick(document.getElementById('copyNpx'), NPX_SETUP);
copyOnClick(document.getElementById('copySource'), SOURCE_SETUP);
const connected = s => s.agents.length ? `Connected. In use by ${s.agents.join(', ')}.` : 'Connected. Your agents can use this browser now.';

// Both intros start hidden. The role this browser was last told it has (kept in storage by the service worker) decides at once; with none kept,
// the first status that has one does. A first load has none until the host's hello comes, so for up to a second the page waits for it; after
// that, no word means the user's own Chrome. Written only when it changes, so the intro that is not shown is never shown.
const mainIntro = document.getElementById('mainIntro'), agentIntro = document.getElementById('agentIntro');
const hide = (node, v) => { if (node.hidden !== v) node.hidden = v; };
const showIntro = agent => { hide(mainIntro, agent); hide(agentIntro, !agent); };
chrome.storage.local.get('bridgeRole').then(k => { if (k.bridgeRole && mainIntro.hidden && agentIntro.hidden) showIntro(k.bridgeRole === 'agent'); });
let waiting = true;
setTimeout(() => { waiting = false; if (mainIntro.hidden && agentIntro.hidden) showIntro(false); }, 1000);

watchAccess(document.getElementById('access'), document.getElementById('allowAccess'));
// No extension can pin its own icon: while it is not on the toolbar, a line says how the user does.
const pin = document.getElementById('pin'), showPin = u => hide(pin, u.isOnToolbar);
chrome.action.getUserSettings().then(showPin);
chrome.action.onUserSettingsChanged?.addListener(showPin);
// Nor can it give itself the files of uploads (see file_upload): a line says where the user does, while it is off. (Chrome restarts the extension as they do.)
chrome.extension.isAllowedFileSchemeAccess().then(allowed => hide(document.getElementById('files'), allowed));

const asksWhere = document.getElementById('asksWhere'), mac = navigator.platform.startsWith('Mac');
watchBridge(s => {
  if (s.role || s.connected || !waiting) showIntro(s.role === 'agent');   // the agent browser has steps of its own; the user's own Chrome, or no word, the setup ones
  // The question where an agent works comes only where a separate browser can run: a connected host says so; before one is connected, a Mac may be such a place.
  hide(asksWhere, s.connected ? !s.canChoose : !mac);
  document.getElementById('status').classList.toggle('on', s.connected);
  document.getElementById('statusText').textContent = !s.connected
    ? 'Waiting for the bridge… this turns green when setup is done.' : connected(s);
  document.getElementById('agentStatus').classList.toggle('on', s.connected);
  document.getElementById('agentStatusText').textContent = !s.connected
    ? `Not connected. In a terminal, run: ${s.cmd || 'sc browser'}` : connected(s);
});
