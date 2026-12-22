import os from 'node:os';
import fs from 'node:fs';

export const HOME_DIR = process.env.SC_HOME || `${os.homedir()}/.superficialcontrol`;
export const RUN_DIR = `${HOME_DIR}/run`;
export const AGENT_PROFILE = `${HOME_DIR}/agent-browser`;   // the Chrome profile agents drive

// Google Chrome, which the agent browser is: in /Applications (SC_APPS_DIR: the tests' own, as in setup.js) or in ~/Applications.
const hasChrome = () => [process.env.SC_APPS_DIR ?? '/Applications', `${os.homedir()}/Applications`].some(dir => fs.existsSync(`${dir}/Google Chrome.app`));
// Where the user can have a separate browser for agents, and so is asked which browser they are to use: a Mac (the only place it runs, for
// now) that has Google Chrome.
export const canChoose = () => process.platform === 'darwin' && hasChrome();

// The browser the user chose for every agent (the tick in the question, or the settings): one word, "agent" or "main", so that both browsers
// see the same one. No file, or anything else in it, means not chosen: each new agent is asked.
export const CHOICE = `${HOME_DIR}/browser`;
export function readChoice() {
  try { const word = fs.readFileSync(CHOICE, 'utf8').trim(); return word === 'agent' || word === 'main' ? word : null; } catch { return null; }
}
// Written whole (a rename), and for the user alone. null takes the choice back: no file.
export function writeChoice(choice) {
  if (choice === null) return fs.rmSync(CHOICE, { force: true });
  fs.mkdirSync(HOME_DIR, { recursive: true, mode: 0o700 });
  const half = `${CHOICE}.${process.pid}`;
  fs.writeFileSync(half, choice, { mode: 0o600 });
  fs.renameSync(half, CHOICE);
}

// Which browser a client is to use: "agent", "main" or a host's pid.
export const browserWanted = () => process.env.SC_BROWSER || readChoice() || 'main';

// The role is in the socket's name: <pid>.sock serves the user's own Chrome, <pid>.agent the agent browser. That one must not end in
// ".sock": a client from before roles (0.3.4 and earlier, still running its old code) takes the newest of those, whatever browser it is of.
export const sockPath = (role, pid = process.pid) => `${RUN_DIR}/${pid}.${role === 'agent' ? 'agent' : 'sock'}`;
export function parseSock(name) {
  const m = /^(\d+)\.(sock|agent|agent\.sock)$/.exec(name);     // agent.sock: a host from before the name changed
  return m && { pid: Number(m[1]), role: m[2] === 'sock' ? 'main' : 'agent' };
}

// Logs go to a file: stdout belongs to the protocol in both the host and the MCP shim.
export function log(...a) {
  try {
    fs.mkdirSync(HOME_DIR, { recursive: true, mode: 0o700 });
    fs.appendFileSync(`${HOME_DIR}/bridge.log`, `${new Date().toISOString()} ${a.join(' ')}\n`, { mode: 0o600 });
  } catch { /* logging must never break the bridge */ }
}

// The node to write into Chrome's and the agents' configs. Homebrew's node runs from a versioned folder (Cellar/node/24.1.0/bin/node)
// that the next `brew upgrade` deletes, and the browser tools would stop with no word. Its opt/ link follows the formula across upgrades.
export function stableNode(exe = process.execPath, exists = fs.existsSync) {
  const m = exe.match(/^(.*)\/Cellar\/(node(?:@\d+)?)\/[^/]+\/bin\/node$/);
  const opt = m && `${m[1]}/opt/${m[2]}/bin/node`;
  return opt && exists(opt) ? opt : exe;
}
