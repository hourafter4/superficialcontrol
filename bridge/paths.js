import os from 'node:os';
import fs from 'node:fs';

export const HOME_DIR = process.env.SC_HOME || `${os.homedir()}/.superficialcontrol`;
export const RUN_DIR = `${HOME_DIR}/run`;
export const AGENT_PROFILE = `${HOME_DIR}/agent-browser`;   // the Chrome profile agents drive

// Google Chrome, which the agent browser is: in /Applications (SC_APPS_DIR: the tests' own, as in setup.js) or in ~/Applications.
const hasChrome = () => [process.env.SC_APPS_DIR ?? '/Applications', `${os.homedir()}/Applications`].some(dir => fs.existsSync(`${dir}/Google Chrome.app`));
// What agents drive when SC_BROWSER does not say: the agent browser, on a Mac (the only place it runs, for now) that has Google Chrome.
export const defaultBrowser = () => process.platform === 'darwin' && hasChrome() ? 'agent' : 'main';

// Which browser a client is to use: "agent", "main" or a host's pid.
export const browserWanted = () => process.env.SC_BROWSER || defaultBrowser();

// The role is in the socket's name: <pid>.sock serves the user's own Chrome, <pid>.agent.sock the agent browser.
export const sockPath = (role, pid = process.pid) => `${RUN_DIR}/${pid}${role === 'agent' ? '.agent' : ''}.sock`;
export function parseSock(name) {
  const m = /^(\d+)(\.agent)?\.sock$/.exec(name);
  return m && { pid: Number(m[1]), role: m[2] ? 'agent' : 'main' };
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
