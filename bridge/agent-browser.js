// The agent browser: a Chrome profile of its own that agents drive where the user chose that, so their own browser is left alone.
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
const UNPACKED = path.resolve(here, '../extension');        // a clone has it; the npm package does not (the store has it)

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

// Is the extension loaded in the profile? Chrome records it under extensions.settings. Which of its two preference files holds
// that is (Secure Preferences for Chrome 159 on a Mac) is not promised, so either counts; a file that cannot be read or parsed says no.
const installed = profile => ['Secure Preferences', 'Preferences'].flatMap(file => {
  try { const { settings } = JSON.parse(fs.readFileSync(`${profile}/Default/${file}`, 'utf8')).extensions; return EXT_IDS.filter(id => id in settings).map(id => settings[id]?.path ?? ''); }
  catch { return []; }
});
export const extensionInstalled = (profile = AGENT_PROFILE) => installed(profile).length > 0;
// The store build is in <id>/<version>_<n>. One from before 0.4.0 fails to open a tab where there is no window ("No current window").
const needsWindow = () => installed(AGENT_PROFILE).some(dir => /^[a-p]{32}\/0\.[0-3]\./.test(dir));

// The page a window of the agent browser opens on for the extension to be added: the store's. A clone loads its folder instead, and Chrome
// drops a chrome:// address given on its command line, so its window opens on the New Tab page and the first step is to type it.
const addPage = () => fs.existsSync(UNPACKED) ? undefined : STORE;
// What the user does once, in that window.
const setupSteps = () => `${fs.existsSync(UNPACKED) ? `One-time setup, in the agent browser:
  1. Type chrome://extensions in the address bar and press Return.
  2. Turn on Developer mode (top right).
  3. Click Load unpacked.
  4. Choose this folder: ${UNPACKED}` : `One-time setup, in the agent browser's Chrome Web Store tab:
  1. Click Add to Chrome.
  2. Click Add extension.`}
Then sign in to the sites your agents need. Logins stay in this browser.`;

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

// A new profile starts with the extension's icon on the toolbar, where the side panel is opened from: Chrome puts it behind the puzzle icon,
// and an extension cannot pin itself. Only before Chrome's first start there: after that the toolbar is as the user has it.
function pinIcon() {
  try {
    fs.mkdirSync(`${AGENT_PROFILE}/Default`, { recursive: true });
    fs.writeFileSync(`${AGENT_PROFILE}/Default/Preferences`, JSON.stringify({ extensions: { pinned_extensions: EXT_IDS } }), { flag: 'wx', mode: 0o600 });
  } catch { /* there is one already (or it cannot be written: then the icon is not pinned, no more) */ }
}

// Opens Chrome on the agent profile; false if it could not be started (no host registered, or `open` failed). An agent's call asks
// for it in the background (-g) and with no window: a Chrome that opens one as it starts comes to the front for a second or two all the
// same. The extension makes the window when an agent needs a tab, and that takes no focus. The user's own `sc browser` leaves both out,
// and may pass a page to open.
export function launchAgentBrowser({ background = false, url } = {}) {
  if (!registerHost()) return false;
  pinIcon();
  const open = spawnSync(process.env.SC_OPEN || '/usr/bin/open', [...(background ? ['-g'] : []), '-na', 'Google Chrome', '--args',
    `--user-data-dir=${AGENT_PROFILE}`, '--no-first-run', '--no-default-browser-check', ...(background && !needsWindow() ? ['--no-startup-window'] : []), ...(url ? [url] : [])], { stdio: 'ignore' });
  return open.status === 0;
}

const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const lockPid = () => {
  try { const pid = Number.parseInt(fs.readFileSync(LOCK, 'utf8'), 10); return pid > 0 ? pid : 0; } catch { return 0; }
};
// A wait is 50 s at most: a lock older than a minute was left behind, whatever its pid names now (pids are given out again).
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
// While the extension is not in it, the call fails at once, but for a user who is on it: `asked` is that they chose this browser just now, for
// this call, so it is opened in front of them on the page to add the extension from; and one that is open is waited for. It is never opened
// in front of them again by itself: they may have thought better of it.
export async function ensureAgentBrowser({ ready, asked = false, timeoutMs, intervalMs = 250 }) {
  const setUp = extensionInstalled();
  const notSetUp = () => new Error(`The agent browser is not set up yet. Ask the user to run \`${browserCommand()}\` and follow the steps it prints${process.env.SC_BROWSER ? '' : ', or to choose their own browser again under "Where agents work" in the Superficial side panel\'s settings'}.`);
  if (!setUp && !asked && agentChromePid() === null) throw notSetUp();
  timeoutMs ??= setUp ? 30000 : 50000;                    // (the user has two clicks to make)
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
          if (!setUp && !asked) throw notSetUp();
          launched = true;
          if (!launchAgentBrowser(setUp ? { background: true } : { url: addPage() })) throw new Error(`${COULD_NOT_START} Ask the user to run \`${browserCommand()}\` to see why, or to set SC_BROWSER=main to use their own browser.`);
        }
      }
      if (Date.now() >= deadline) throw new Error(setUp ? `The agent browser did not connect within 30 s. Ask the user to check that the Superficial Control extension is on in its chrome://extensions, or to run \`${browserCommand()}\`. If it is on, and Superficial was updated since this agent started, restart the agent (or reconnect its sc tools).`
        : `The user is adding the Superficial Control extension in the agent browser that opened: call again to wait for them. If they do not see it, ask them to run \`${browserCommand()}\`.\n${setupSteps()}`);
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
// and say what to do next (addPage, setupSteps). It changes nothing else: where agents work is asked in the browser. Every run registers
// the native host again (launchAgentBrowser does, and so does raising a running browser), because the side panel sends the user here when
// the browser does not connect. Throws if that or starting Chrome fails.
export async function openAgentBrowser({ print = console.log } = {}) {
  const ready = extensionInstalled();
  const url = ready ? undefined : addPage();
  const pid = agentChromePid();
  let started;
  if (pid === null) started = launchAgentBrowser({ url });
  else if (!ready) started = launchAgentBrowser({ url });   // Chrome hands the page to the one that is running, or opens it a window
  else started = registerHost() && (bringToFront(pid) || launchAgentBrowser());        // no window to raise: starting it again opens one
  if (!started) throw new Error(`${COULD_NOT_START} Check that Google Chrome is installed and that ${AGENT_PROFILE} can be written to, or set SC_BROWSER=main to have your agents use your own browser.`);
  print(ready ? `Agent browser is open (profile ${AGENT_PROFILE}).` : setupSteps());
}
