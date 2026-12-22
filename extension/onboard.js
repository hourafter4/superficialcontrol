// First-run help shared by the welcome page and the side panel: how to connect coding agents.
export const REPO = 'https://github.com/hourafter4/superficialcontrol';
// Needs nothing installed: install.sh brings its own Node.js when the computer has none, then runs the npx setup below.
export const QUICK_SETUP = `curl -fsSL https://raw.githubusercontent.com/hourafter4/superficialcontrol/main/install.sh | sh`;
export const NPX_SETUP = 'npx -y superficial-control setup';         // from npm: for people who have Node.js 22+
export const SOURCE_SETUP = `git clone ${REPO} && cd superficialcontrol && npm install --omit=dev && npm run setup`;
export const HARNESSES = 'the Claude app, Claude Code, Codex, Cursor, Gemini CLI, OpenCode, Windsurf and more';

export const bridgeStatus = () => new Promise(res =>
  chrome.runtime.sendMessage({ sc: 'bridge' }, v => { void chrome.runtime.lastError; res(v || { connected: false }); }));

// Show a command in a box that wraps. A line may break at a space or after a "/" (a <wbr> node, not a character, so selecting or copying the command
// still gives the plain text), which keeps paths in one piece; a flag such as --omit=dev is never split (it is a .nb span). The two slashes of
// "https://" stay together. Written only when the text changed.
export function setCommand(node, text) {
  if (node.textContent === text) return;
  const word = w => {
    if (!w.startsWith('-')) return w.split(/(?<=\/)(?!\/)/).flatMap((part, i) => i ? [document.createElement('wbr'), part] : [part]);
    const flag = document.createElement('span');
    flag.className = 'nb';
    flag.textContent = w;
    return [flag];
  };
  node.replaceChildren(...text.split(/( +)/).flatMap(word));
}

export function copyOnClick(button, text) {      // text: what to copy, or a function that gives it when the button is clicked
  const was = button.textContent;          // read once: a second click during "Copied" must not restore "Copied"
  button.addEventListener('click', async () => {
    await navigator.clipboard.writeText(typeof text === 'function' ? text() : text);
    button.textContent = 'Copied';
    setTimeout(() => { button.textContent = was; }, 1400);
  });
}

// Chrome can keep the extension from websites ("Site access" in chrome://extensions). The notice, hidden while it has every site, says so, and its button asks Chrome for them, which Chrome
// does in a dialog of its own.
export function watchAccess(notice, button) {
  const show = () => chrome.permissions.contains({ origins: ['<all_urls>'] }).then(all => { notice.hidden = all; });
  button.addEventListener('click', () => chrome.permissions.request({ origins: ['<all_urls>'] }).catch(() => {}));
  chrome.permissions.onAdded.addListener(show);
  chrome.permissions.onRemoved.addListener(show);
  show();
}

// Keep a status element in sync with the bridge while the page is open. The service worker pushes a snapshot over a
// port whenever something changes. A worker from before that port (the extension was updated but not reloaded yet)
// sends nothing: if no snapshot comes within 1.5 s, ask it every second as before. A worker that is gone does not say which browser
// this is, so what the last snapshot said about it (role and cmd, and where agents work) goes with the "not connected" shown in between.
export function watchBridge(onChange) {
  let last = '', poll = null, which = {};
  const show = s => {
    if ('role' in s) which = { role: s.role, cmd: s.cmd, canChoose: s.canChoose, choice: s.choice };
    s = { ...which, ...s };
    const key = JSON.stringify(s);
    if (key !== last) { last = key; onChange(s); }
  };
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
