// The agent browser: a Chrome profile of its own that agents drive, so the user's own browser is left alone.
// Loaded by the host, the client and the CLI: nothing may run at import.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AGENT_PROFILE, RUN_DIR, stableNode } from './paths.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const sleep = ms => new Promise(r => setTimeout(r, ms));

// The Chrome Web Store build, and the one loaded from a clone (pinned by "key" in extension/manifest.json): each the same in every profile.
export const EXT_IDS = ['febdmenhgffmgafdjbnnlkpdcpikcmhh', 'gpphbacnojlglabncfbmmcinlnhghbfb'];
export const STORE = `https://chromewebstore.google.com/detail/superficial-control/${EXT_IDS[0]}`;
export const LOCK = `${RUN_DIR}/agent-launch.lock`;        // holds the pid of the client that is starting the agent browser
const COULD_NOT_START = 'Could not start Google Chrome for the agent browser.';

// 'agent' iff the command line has --user-data-dir=<profile> as a whole argument. Plain text on both sides:
// ps joins arguments with spaces and nothing is resolved, so a profile with spaces in its path still matches.
export const roleOf = (command, profile = AGENT_PROFILE) =>
  command.split(`--user-data-dir=${profile}`).slice(1).some(rest => /^(\s|$)/.test(rest)) ? 'agent' : 'main';

// The command line of our parent (Chrome, when it starts the host); '' when ps will not say. A host told '' takes its browser for the user's
// own Chrome for as long as it runs, so a ps that failed (it could not be run, or exited non-zero) is asked once more; an answer is believed.
export function parentCommand(ppid = process.ppid, run = execFileSync) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try { return run('/bin/ps', ['-o', 'command=', '-p', String(ppid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
    catch { /* ps itself failed: once more, then say nothing */ }
  }
  return '';
}

// What the user types to start the agent browser; `sc` is only on their PATH if they linked it. `node` may not be there either (Homebrew,
// Volta, nvm, or the Node.js install.sh brought), or be an old one there, so it is named by its full path. It goes into a shell, so a path
// with whitespace in it is quoted (as JSON.stringify writes a string); any other is left as it is.
export const browserCommand = (cli = path.join(here, 'cli.js'), node = stableNode()) =>
  [node, cli].map(p => /\s/.test(p) ? JSON.stringify(p) : p).join(' ') + ' browser';

// Is the extension loaded in the profile? Chrome records it under extensions.settings, in one of its two preference files (Secure Preferences
// for Chrome 159 on a Mac): either counts, and a file that cannot be read or parsed says no. So does an extension that preload() brought and
// the user has not enabled yet: Chrome keeps it off for that reason (8192) until they do.
const NOT_ENABLED_YET = 8192;
export const extensionInstalled = (profile = AGENT_PROFILE) => ['Secure Preferences', 'Preferences'].some(file => {
  try { const { settings } = JSON.parse(fs.readFileSync(`${profile}/Default/${file}`, 'utf8')).extensions; return EXT_IDS.some(id => settings[id] && ![settings[id].disable_reasons].flat().includes(NOT_ENABLED_YET)); }
  catch { return false; }
});

const processList = () => {
  try { return execFileSync('/bin/ps', ['-axo', 'pid=,command='], { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] }); }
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

// Registers the native host in the agent profile, so that Chrome on it can start the bridge. The profile is made first, private.
// False if that cannot be done (a file in the way, no permission), or if install.js failed or could not be run at all (status null).
function registerHost() {
  try {
    fs.mkdirSync(AGENT_PROFILE, { recursive: true, mode: 0o700 });
    fs.chmodSync(AGENT_PROFILE, 0o700);
  } catch { return false; }
  // SC_NODE: the node install.js writes into host.sh, which the user's own Chrome runs too: the one running this, by its stable path.
  return spawnSync(process.execPath, [path.join(here, 'install.js'), '--profile', AGENT_PROFILE],
    { stdio: 'ignore', env: { ...process.env, SC_NODE: stableNode() } }).status === 0;
}

// Has Chrome install the store build by itself as it starts on the profile: it reads this folder of a profile for the extensions other programs
// add (developer.chrome.com/docs/extensions/how-to/distribute/install-extensions), and asks the user to enable what it finds.
function preload() {
  const dir = path.join(AGENT_PROFILE, 'External Extensions');
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dir, `${EXT_IDS[0]}.json`), JSON.stringify({ external_update_url: 'https://clients2.google.com/service/update2/crx' }));
  } catch { /* the store's page is there */ }
}

// Opens Chrome on the agent profile; false if it could not be started (no host registered, or `open` failed). An agent's call asks
// for it in the background (-g), so it never takes focus; the user's own `sc browser` leaves that out, and may pass a page to open.
export function launchAgentBrowser({ background = false, url } = {}) {
  if (!registerHost()) return false;
  const open = spawnSync(process.env.SC_OPEN || '/usr/bin/open', [...(background ? ['-g'] : []), '-na', 'Google Chrome', '--args',
    `--user-data-dir=${AGENT_PROFILE}`, '--no-first-run', '--no-default-browser-check', ...(url ? [url] : [])], { stdio: 'ignore' });
  return open.status === 0;
}

const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const lockPid = () => {
  try { const pid = Number.parseInt(fs.readFileSync(LOCK, 'utf8'), 10); return pid > 0 ? pid : 0; } catch { return 0; }
};
// A wait is 30 s at most: a lock older than a minute was left behind, whatever its pid names now (pids are given out again).
const lockOld = () => { try { return Date.now() - fs.statSync(LOCK).mtimeMs > 60000; } catch { return false; } };
const lockLive = () => { const pid = lockPid(); return pid > 0 && alive(pid) && !lockOld(); };   // a launcher is there; none is if the file is gone, old, holds no pid, or names a dead one

// Create the lock exclusively (wx), with our pid in it; false if it is there already.
function createLock() {
  try { fs.writeFileSync(LOCK, String(process.pid), { flag: 'wx' }); return true; }
  catch (e) { if (e.code !== 'EEXIST') throw e; return false; }
}

// Take the lock. One whose launcher is alive is theirs, and we get false. One whose launcher is gone, that holds no pid or is old, is removed
// and created once more. Other clients may judge the same lock stale, and each removes it before making its own, so a new lock can be removed
// from under its maker: a takeover is ours only if our pid is still in the file a moment later (the last to make it keeps it).
async function takeLock() {
  if (createLock()) return true;
  let pid = lockPid();
  if (!pid) { await sleep(50); pid = lockPid(); }          // its holder may be between creating the file and writing its pid
  if (pid && alive(pid) && !lockOld()) return false;
  fs.rmSync(LOCK, { force: true });
  if (!createLock()) return false;
  await sleep(100);
  return lockPid() === process.pid;
}

// Waits until ready() says a host of the agent browser answers. Whoever holds the lock starts the browser, once, and only while no
// Chrome is on the profile (one there may have the extension off or not yet connected, and another would only add a window; or it
// may be quitting, so the holder looks again each interval); the others wait, and the first of them to find that the launcher is
// gone (it died, or ended with no browser up) takes the lock and starts it instead, if ready() is still false and no Chrome is on
// the profile. A start that fails ends the wait at once. `ready` is asked first, and again each interval. The errors are read by an
// agent. `sc browser` opens a Chrome in front of the user, so they ask the user to run it, not the agent.
export async function ensureAgentBrowser({ ready, timeoutMs = 30000, intervalMs = 250 }) {
  if (!extensionInstalled()) throw new Error(`The agent browser is not set up yet. Ask the user to run \`${browserCommand()}\` and follow the steps it prints.`);
  fs.mkdirSync(RUN_DIR, { recursive: true, mode: 0o700 });
  let holder = await takeLock();
  const deadline = Date.now() + timeoutMs;
  let launched = false;
  try {
    for (;;) {
      if (!holder && !lockLive()) holder = await takeLock();
      if (await ready()) return;
      if (holder && !launched) {
        const running = agentChromePid() !== null;
        if (lockPid() !== process.pid) holder = false;       // the lock was taken from us meanwhile: its new holder starts the browser
        else if (!running) {                                // one that is there may be quitting: we look again next time round
          launched = true;
          if (!launchAgentBrowser({ background: true })) throw new Error(`${COULD_NOT_START} Ask the user to run \`${browserCommand()}\` to see why, or to set SC_BROWSER=main to use their own browser.`);
        }
      }
      if (Date.now() >= deadline) throw new Error(`The agent browser did not connect within 30 s. Ask the user to check that the Superficial Control extension is on in its chrome://extensions, or to run \`${browserCommand()}\`.`);
      await sleep(intervalMs);
    }
  } finally { if (holder && lockPid() === process.pid) fs.rmSync(LOCK, { force: true }); }   // not if another launcher has taken it since
}

// Raises the window of the process with this unix id, through System Events. True only if that worked and the process has a window;
// osascript exits non-zero when it is refused (no permission) or finds no such process. It is killed after 15 s (status null, so
// false): macOS can hold it for minutes on a permission dialog nobody has answered.
export function bringToFront(pid) {
  const proc = `(first process whose unix id is ${pid})`;
  const r = spawnSync(process.env.SC_OSASCRIPT || '/usr/bin/osascript', [
    '-e', `tell application "System Events" to tell ${proc} to set frontmost to true`,
    '-e', `tell application "System Events" to count windows of ${proc}`,
  ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000 });
  return r.status === 0 && Number.parseInt(r.stdout, 10) > 0;
}

// `sc browser`: the user asks for the agent browser, so unlike an agent's call it may take focus, open the page to add the extension from
// and say what to do next. That page is the Chrome Web Store; in a clone, which has the extension's folder, it is chrome://extensions,
// which Chrome drops from its command line, so the first step there is to type it. Every run registers the native host again
// (launchAgentBrowser does, and so does raising a running browser), because the side panel sends the user here when the browser does
// not connect. Throws if that or starting Chrome fails.
export async function openAgentBrowser({ print = console.log } = {}) {
  const installed = extensionInstalled(), unpacked = path.resolve(here, '../extension'), clone = fs.existsSync(unpacked);
  const url = installed || clone ? undefined : STORE;
  if (url) preload();                                      // (it only saves a click: the store's page is opened all the same)
  const pid = agentChromePid();
  let started;
  if (pid === null) started = launchAgentBrowser({ url });
  else if (!installed) started = launchAgentBrowser({ url });   // Chrome hands the page to the one that is running, or opens it a window
  else started = registerHost() && (bringToFront(pid) || launchAgentBrowser());        // no window to raise: starting it again opens one
  if (!started) throw new Error(`${COULD_NOT_START} Check that Google Chrome is installed and that ${AGENT_PROFILE} can be written to, or set SC_BROWSER=main to have your agents use your own browser.`);
  print(installed ? `Agent browser is open (profile ${AGENT_PROFILE}).` : `${clone ? `One-time setup, in the agent browser:
  1. Type chrome://extensions in the address bar and press Return.
  2. Turn on Developer mode (top right).
  3. Click Load unpacked.
  4. Choose this folder: ${unpacked}` : `One-time setup: Chrome adds the Superficial extension to the agent browser by itself, and asks you about it.
  Click Enable extension. (If it does not ask, click the button on the Chrome Web Store page that is open there.)`}
Then sign in to the sites your agents need. Logins stay in this browser.`);
}
