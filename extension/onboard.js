// First-run help shared by the welcome page and the side panel: how to connect coding agents.
export const REPO = 'https://github.com/hourafter4/superficialcontrol';
export const SETUP = `git clone ${REPO} && cd superficialcontrol && npm install --omit=dev && npm run setup`;
export const HARNESSES = 'Claude Code, Codex, Gemini CLI, OpenCode, omp, Cursor, Claude Desktop and Windsurf';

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

// Keep a status element in sync with the bridge, every `ms` (2 s by default) while the page is open.
export function watchBridge(onChange, ms = 2000) {
  let last = '';
  const tick = async () => {
    const s = await bridgeStatus();
    const key = JSON.stringify(s);
    if (key !== last) { last = key; onChange(s); }
  };
  tick();
  return setInterval(tick, ms);
}
