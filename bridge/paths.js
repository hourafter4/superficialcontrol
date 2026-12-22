import os from 'node:os';
import fs from 'node:fs';

export const HOME_DIR = process.env.SC_HOME || `${os.homedir()}/.superficialcontrol`;
export const RUN_DIR = `${HOME_DIR}/run`;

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
