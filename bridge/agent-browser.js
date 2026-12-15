// The agent browser: a Chrome profile of its own that agents drive, so the user's own browser is left alone.
// Loaded by the host, the client and the CLI: nothing may run at import.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AGENT_PROFILE, RUN_DIR } from './paths.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const sleep = ms => new Promise(r => setTimeout(r, ms));

export const EXT_ID = 'gpphbacnojlglabncfbmmcinlnhghbfb';   // pinned by "key" in extension/manifest.json: the same in every profile
export const LOCK = `${RUN_DIR}/agent-launch.lock`;        // holds the pid of the client that is starting the agent browser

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

// Is the extension loaded in the profile? Chrome records it under extensions.settings. Which of its two preference files holds
// that has not been checked against a real Chrome, so either counts; a file that cannot be read or parsed says no.
export const extensionInstalled = (profile = AGENT_PROFILE) => ['Secure Preferences', 'Preferences'].some(file => {
  try { return EXT_ID in JSON.parse(fs.readFileSync(`${profile}/Default/${file}`, 'utf8')).extensions.settings; }
  catch { return false; }
});

const processList = () => {
  try { return execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] }); }
  catch { return ''; }                                     // no ps: nothing is known to be running
};

// The pid of Chrome's main process on the profile, or null. Its helpers carry the same --user-data-dir plus --type=, and can
// outlive the browser: only the main process says the browser is up.
export function agentChromePid(profile = AGENT_PROFILE, psOut = processList()) {
  for (const line of psOut.split('\n')) {
    const m = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (m && !/(^|\s)--type=/.test(m[2]) && roleOf(m[2], profile) === 'agent') return Number(m[1]);
  }
  return null;
}

// Opens Chrome on the agent profile. An agent's call asks for it in the background (-g), so it never takes focus; the user's own
// `sc browser` leaves that out, and may pass a page to open.
export function launchAgentBrowser({ background = false, url } = {}) {
  fs.mkdirSync(AGENT_PROFILE, { recursive: true, mode: 0o700 });
  fs.chmodSync(AGENT_PROFILE, 0o700);
  execFileSync(process.execPath, [path.join(here, 'install.js'), '--profile', AGENT_PROFILE], { stdio: 'ignore' });   // the native host, in this profile
  spawnSync(process.env.SC_OPEN || '/usr/bin/open', [...(background ? ['-g'] : []), '-na', 'Google Chrome', '--args',
    `--user-data-dir=${AGENT_PROFILE}`, '--no-first-run', '--no-default-browser-check', ...(url ? [url] : [])], { stdio: 'ignore' });
}

const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const lockPid = () => {
  try { const pid = Number.parseInt(fs.readFileSync(LOCK, 'utf8'), 10); return pid > 0 ? pid : 0; } catch { return 0; }
};

// Create the lock exclusively (wx), with our pid in it. A lock whose launcher is gone, or that holds no pid, is removed and
// taken once more; one whose launcher is alive is theirs, and we get false.
async function takeLock(retry = true) {
  try { fs.writeFileSync(LOCK, String(process.pid), { flag: 'wx' }); return true; }
  catch (e) { if (e.code !== 'EEXIST') throw e; }
  let pid = lockPid();
  if (!pid) { await sleep(50); pid = lockPid(); }          // its holder may be between creating the file and writing its pid
  if (pid && alive(pid)) return false;
  if (!retry) return false;
  fs.rmSync(LOCK, { force: true });
  return takeLock(false);
}

// Waits until ready() says a host of the agent browser answers. Whoever holds the lock starts the browser, once, unless a
// Chrome is already on the profile (its extension is off, or not connected yet: starting another would only add a window);
// the others only wait. `ready` is asked first, and again each interval.
export async function ensureAgentBrowser({ ready, timeoutMs = 30000, intervalMs = 250 }) {
  if (!extensionInstalled()) throw new Error(`The agent browser is not set up yet. Run \`${browserCommand()}\` and follow the steps it prints.`);
  fs.mkdirSync(RUN_DIR, { recursive: true, mode: 0o700 });
  const holder = await takeLock();
  const deadline = Date.now() + timeoutMs;
  let launched = !holder;
  try {
    while (!(await ready())) {
      if (!launched) { launched = true; if (agentChromePid() === null) launchAgentBrowser({ background: true }); }
      if (Date.now() >= deadline) throw new Error(`The agent browser did not connect within 30 s. Check that the Superficial Control extension is on in its chrome://extensions, or run \`${browserCommand()}\`.`);
      await sleep(intervalMs);
    }
  } finally { if (holder) fs.rmSync(LOCK, { force: true }); }
}
