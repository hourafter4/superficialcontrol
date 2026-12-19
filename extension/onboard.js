// First-run help shared by the welcome page and the side panel: how to connect coding agents.
export const REPO = 'https://github.com/hourafter4/superficialcontrol';
// Needs nothing installed: install.sh brings its own Node.js when the computer has none, then runs the npx setup below.
export const QUICK_SETUP = `curl -fsSL https://raw.githubusercontent.com/hourafter4/superficialcontrol/main/install.sh | sh`;
export const NPX_SETUP = 'npx -y superficial-control setup';         // from npm: for people who have Node.js 22+
export const SOURCE_SETUP = `git clone ${REPO} && cd superficialcontrol && npm install --omit=dev && npm run setup`;
export const HARNESSES = 'the Claude app, Claude Code, Codex, Cursor, Gemini CLI, OpenCode, Windsurf and more';

export const bridgeStatus = () => new Promise(res =>
  chrome.runtime.sendMessage({ sc: 'bridge' }, v => { void chrome.runtime.lastError; res(v || { connected: false }); }));

export function copyOnClick(button, text) {
  const was = button.textContent;          // read once: a second click during "Copied" must not restore "Copied"
  button.addEventListener('click', async () => {
    await navigator.clipboard.writeText(text);
    button.textContent = 'Copied';
    setTimeout(() => { button.textContent = was; }, 1400);
  });
}

// Keep a status element in sync with the bridge while the page is open. The service worker pushes a snapshot over a
// port whenever something changes. A worker from before that port (the extension was updated but not reloaded yet)
// sends nothing: if no snapshot comes within 1.5 s, ask it every second as before.
export function watchBridge(onChange) {
  let last = '', poll = null;
  const show = s => { const key = JSON.stringify(s); if (key !== last) { last = key; onChange(s); } };
  const tick = async () => { const s = await bridgeStatus(); if (poll) show(s); };    // not after a snapshot has taken over
  const stopPolling = () => { clearInterval(poll); poll = null; };
  const connect = () => {
    const port = chrome.runtime.connect({ name: 'status' });
    const noSnapshot = setTimeout(() => { poll = setInterval(tick, 1000); tick(); }, 1500);
    port.onMessage.addListener(s => { clearTimeout(noSnapshot); stopPolling(); show(s); });
    port.onDisconnect.addListener(() => {         // the service worker stopped or restarted: say so, and try again
      void chrome.runtime.lastError;
      clearTimeout(noSnapshot); stopPolling();
      show({ connected: false });
      setTimeout(connect, 1000);
    });
  };
  connect();
}
