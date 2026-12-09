import os from 'node:os';
import fs from 'node:fs';

export const HOME_DIR = process.env.SC_HOME || `${os.homedir()}/.superficialcontrol`;
export const RUN_DIR = `${HOME_DIR}/run`;

// Logs go to a file: stdout belongs to the protocol in both the host and the MCP shim.
export function log(...a) {
  try {
    fs.mkdirSync(HOME_DIR, { recursive: true, mode: 0o700 });
    fs.appendFileSync(`${HOME_DIR}/bridge.log`, `${new Date().toISOString()} ${a.join(' ')}\n`);
  } catch { /* logging must never break the bridge */ }
}
