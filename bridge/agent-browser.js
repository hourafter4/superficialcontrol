// The agent browser: a Chrome profile of its own that agents drive, so the user's own browser is left alone.
// Loaded by the host, the client and the CLI: nothing may run at import.
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AGENT_PROFILE } from './paths.js';

const here = path.dirname(fileURLToPath(import.meta.url));

// 'agent' iff the command line has --user-data-dir=<profile> as a whole argument. Plain text on both sides:
// ps joins arguments with spaces and nothing is resolved, so a profile with spaces in its path still matches.
export const roleOf = (command, profile = AGENT_PROFILE) =>
  command.split(`--user-data-dir=${profile}`).slice(1).some(rest => /^(\s|$)/.test(rest)) ? 'agent' : 'main';

// The command line of our parent (Chrome, when it starts the host); '' when ps will not say.
export function parentCommand(ppid = process.ppid) {
  try { return execFileSync('ps', ['-o', 'command=', '-p', String(ppid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch { return ''; }
}

// What the user types to start the agent browser; `sc` is only on their PATH if they linked it.
export const browserCommand = () => `node ${path.join(here, 'cli.js')} browser`;
