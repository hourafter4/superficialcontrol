# Agent browser: a Chrome of its own for agents

Status: built 2026-12-15 on branch agent-browser; manual checks pending. Updated 2026-12-22 with main (0.3.4):

- The Chrome Web Store listing exists, so approach C is in: from the npm copy of the bridge, `sc browser` opens the store page. In a clone it
  prints the Load unpacked steps, the first being to type `chrome://extensions`: Chrome drops a chrome:// address given on its command line.
  Either build's ID counts as installed.
- Preloading the store build through the profile's `External Extensions` folder was tried with Chrome 159 and dropped: Chrome installs it, but asks
  only through a small "Action Required" button, and the store page takes the same two clicks.
- The first start writes the new profile's `Preferences` with the icon pinned (`extensions.pinned_extensions`; checked with Chrome 159: it lasts until
  the user has added the extension). An extension cannot pin itself.
- An agent's start adds `--no-startup-window`: with a window, Chrome came to the front for one to two seconds in spite of `open -g` (measured).
- `SC_BROWSER` unset means the agent browser only on a Mac with Google Chrome (`/Applications` or `~/Applications`); elsewhere, and on a Mac
  with only another browser, it means `main`, as before this branch.

## 2026-12-22: the user chooses (replaces "Agents use the agent browser by default")

The agent browser is optional. Each new agent session is asked about once, in the Chrome the user is in, and can be moved to the other browser
at any time. Setup has no step for it.

**The question**, in a small window like the one for site access, before the session's first call does anything:

> **Where should Claude Code work?**
> - **In this Chrome** (the primary button): with your sign-ins, in its own tab group.
> - **In a separate browser**: a Chrome window of its own. You sign in there to what it needs.
> - [ ] Do this for every agent, and don't ask again

- Asked only where a separate browser can run (a Mac with Google Chrome), only for agents that come through the bridge, and never for a client
  with `SC_BROWSER` set. Closing the window means this Chrome, for this session.
- **In a separate browser**: the same call goes on there, with no error for the agent. If that browser is not set up yet it is opened in front
  (the user just asked for it) on the extension's store page, and the call waits for it.

**Switching.** The agent's card in the side panel (both browsers have it) has a button: "Move to separate browser", or "Move to everyday Chrome".
The agent's next call goes there. An agent that was at work is told that it was moved and which page it was on, so that it opens it again; the
tabs it leaves are closed by the rules for the end of a session (a tab the user is using stays).

**Settings** (the side panel, both browsers): "Where agents work": Ask for each agent (the default) / Everyday Chrome / Separate browser. This is
what the tick in the question sets. It is one word, `agent` or `main`, in `~/.superficialcontrol/browser` (no file: ask), so every agent and both
browsers see the same. It is for new sessions: one that was asked about or moved stays where the user put it. `SC_BROWSER` goes before it.
`sc browser` opens the separate browser, and changes nothing else.

**Tabs in the separate browser.** It is the agents' place, so an agent's tabs are closed when it is done (tabs_close, the end of its session,
"Close tabs", a move to the other browser) also if the user looked at them. In the everyday Chrome a tab the user looked at stays, out of the
group, as before. A setting shown only in the separate browser, "When an agent is done", chooses: "Close its tabs" (the default there) or "Leave
tabs you looked at". Two things always keep a tab, in both browsers: the user pinned it, or took it out of the agent's group.

## Why

Agents that drive the user's everyday Chrome take over the browser the user is working in. The user wants agents to have
a browser of their own, separate from the main Chrome, that keeps its logins between runs. It has to pass Google and
Apple sign-in and use the macOS keychain: passwords, iCloud Keychain passkeys, and Apple's iCloud Passwords extension.

This was weighed against building a custom browser on Electron in the Fastbrowse repo. Electron used about 400–500 MB
less memory with one page open (a single measurement), and actions ran at the same speed. But Google refused sign-in in
Fastbrowse's Electron browser on 2026-09-19. Electron also has no iCloud passkeys without a restricted Apple entitlement,
and no iCloud passwords at all. Real Chrome has all of these, so the agent browser is real Chrome in a dedicated profile,
with this extension inside. Fastbrowse stays as it is (frozen); nothing in it changes.

## Goals

1. **`sc browser`** opens the agent browser: Google Chrome running on its own profile, `~/.superficialcontrol/agent-browser`
   (the user data dir), with this extension inside. If the agent browser is already running, the command brings it to
   the front.
2. **Agents use the agent browser by default.** MCP and CLI calls go to it, never to the main Chrome, unless the user
   asks for the main one. If the agent browser isn't running, the first call starts it and waits for it.
3. **Logins last.** The profile keeps Chrome's normal password manager and passkeys. The user can install the iCloud
   Passwords extension and sign in to Chrome there. Restarts keep every login.
4. **The main Chrome stays available on request**: `SC_BROWSER=main`. A host pid in `SC_BROWSER`, as today, still works.
5. **UI pass with the Apple design rules.** Run the `appllama-app-design-skill` rules on the side panel's Agents view,
   the hand-over card and the first-run steps for the agent browser: HIG fidelity, motion and anti-slop. The source is
   an extension page, not React Native, so take those rules but not its stack. Do at least two review passes, each with
   screenshots, and fix what each finds.
   - Scope: markup, CSS and copy on the Agents view, the welcome page, the connect card and the hand-over card.
   - No logic changes in `content.js`.
   - The overlay's pixel tests and `status-push.test.js` are updated to match the new text.

## Non-goals

- Electron, Fastbrowse, Jev.
- Chrome Web Store publishing. When the store listing exists, installing from the store replaces the one-time manual
  step below; until then that step stays.
- Windows and Linux. macOS first; paths stay in `paths.js` so others can follow.
- Changes to the built-in side-panel agent, the tools, or the page reader.

## Anti-goals (failure even if it works)

- Touching the main Chrome profile's files.
- An open TCP debugging port on the signed-in agent profile, which any local program could use.
- Any automation flag that makes Chrome look automated (`--enable-automation`, Chrome for Testing,
  `navigator.webdriver`). Google refuses sign-in for those.
- Closing the agent browser, or tabs the user is using in it, on the user's behalf. Existing tab ownership and cleanup
  rules apply unchanged.
- A second agent browser starting because several agents called at once.

## Facts that shape it (checked 2026-12-15, Chrome 159)

- Branded Chrome ignores `--load-extension`.
- `Extensions.loadUnpacked` over `--remote-debugging-pipe` (how `scripts/chrome-demo.js` loads the extension) lasts only
  for that run of Chrome. After a restart the extension is gone. Chrome also quits when the process holding the pipe
  exits.
- An extension loaded through **Load unpacked** in `chrome://extensions` stays in that profile. But Chrome may keep an
  old `sw.js` while the manifest version is unchanged (`chrome-demo.js` clears `Default/Service Worker` for this reason).
  So in this work: bump the manifest version with each extension change, and document **Reload** in
  `chrome://extensions`. Never delete anything from the agent profile.
- The extension ID is pinned by `key` in `manifest.json`, so it is the same in every profile. The native host must be
  registered in the profile's own `NativeMessagingHosts` (`install.js --profile DIR` does that).
- `BrowserClient.openSocket` takes the newest `RUN_DIR/<pid>.sock`, whichever browser it belongs to.
- Chrome launches the native host as a child of its main process, so the host can read its parent's command line
  (`--user-data-dir=...`).
- While Chrome shows a "Save password?" prompt it silently blocks `alert()` and `confirm()` in that tab. The demo profile
  turns the password manager off for this reason. The agent profile keeps it on, so this stays a documented limitation.

## Approaches

- **A. A keeper process with the pipe.** `sc browser` starts a detached keeper. The keeper launches Chrome with
  `--remote-debugging-pipe --enable-unsafe-extension-debugging`, loads the extension at each start, and lives as long
  as the browser.
  - For: no manual step at all.
  - Against: an extra process that must never die before Chrome, an "unsafe" debugging flag on the profile that signs in
    to Google, and the welcome tab opening on every start (`onInstalled` fires each load).
- **B. A one-time Load unpacked, then plain Chrome (chosen).** The first `sc browser` opens the profile and prints
  short steps: type `chrome://extensions`, turn on Developer mode, Load unpacked, choose the `extension/` folder. After
  that, every launch is plain `open -na "Google Chrome" --args --user-data-dir=<profile> --no-first-run
  --no-default-browser-check`.
  - For: no flags, no extra process, and the browser looks to sites like any Chrome. Nothing about the browser is
    unusual, which matters most for sign-in.
  - Against: one manual step per profile.
- **C. Install from the Chrome Web Store.** The same as B without the manual step, once the listing exists. B carries
  over to it unchanged.

Chose B (Claude's call): it is the simplest, and it carries over to C. A stays the fallback if the manual step proves to
be a problem in practice.

## Design

**Profile and launch** (`bridge/agent-browser.js`, new; `sc browser` in `cli.js`).
- The profile is `HOME_DIR/agent-browser`, created `0700`.
- Before launching, run `install.js --profile <profile>` so the native host is registered there.
- **Launching:** `open -na "Google Chrome" --args --user-data-dir=<absolute profile> --no-first-run
  --no-default-browser-check`. Absolute path, no `~`.
- **First launch:** if the extension isn't installed in that profile yet, open the profile (from the npm copy, on the
  store page) and print the steps. How to tell it isn't installed is the builder's call. One way is to read
  `<profile>/Default/Preferences` `extensions.settings` for the pinned ID, or `Secure Preferences` if that is where
  Chrome keeps it; verify which.
- **Already running:** if a Chrome process exists with that `--user-data-dir`, don't launch again; bring that process to
  the front (for example via System Events and its unix id).
- Leave the profile's password-manager preferences at Chrome's defaults.

**Starts an agent causes vs starts the user asks for.** The user has complained about windows taking keyboard focus.
- Only an explicit `sc browser` does any of the following:
  - brings the browser to the front;
  - opens the extension's store page;
  - makes sure a window exists. Chrome stays running with no window after the last one closes.
- An automatic start from an agent call uses `open -g`, in the background, and never raises a browser that is already
  running.
- If the extension isn't installed in the profile, an agent call fails at once and launches nothing. The error carries
  the command to run.
- Every message names the command as `<node's full path> <absolute repo path>/bridge/cli.js browser`, because neither
  `sc` nor `node` may be on the PATH (`sc browser` works once the user has linked it).

**Which browser a host serves** (`host.js`).
- At start, the host reads its parent's command line (`ps -o command= -p <ppid>`). If it contains
  `--user-data-dir=<agent profile>`, its role is `agent`; otherwise `main`.
- The host also sends its role to the extension in its `hello`. The welcome page and the side panel's connect card
  then show agent-browser text, not "git clone and npm run setup", and the status snapshot carries it.
- Its `hello` carries `cmd`, what starts the agent browser, only where agents use that browser by default. The welcome
  page in the user's own Chrome goes by it: without it, no agent-browser step and no line about it.
- The host publishes its role next to its socket. Whether that is a name such as `agent-<pid>.sock` or a sidecar file
  is the builder's call. The stale-socket sweep and the client's lookup must both understand it.

**Choosing a browser** (`client.js`).
- `SC_BROWSER` `agent`, or unset on a Mac with Google Chrome: use only agent sockets. If there are none, start the agent
  browser (as above) and wait for an agent socket. The wait is up to 30 s, polling every 250 ms. On timeout, say plainly what to do:
  - if the extension isn't installed, run `sc browser` and follow the steps;
  - otherwise the browser didn't connect.
- `SC_BROWSER=main`: only main sockets (today's behaviour, newest first).
- `SC_BROWSER=<pid>`: that host, as today.
- **Concurrent auto-starts:** guard them with an exclusive lock file in `RUN_DIR`, such as `agent-launch.lock` created
  with `O_EXCL` and holding the launcher's pid, removed after the wait and treated as stale if that pid is dead or the
  file is over a minute old. Only the lock holder launches, and only while no Chrome is on the profile (one that is may
  be quitting, so it looks again); the others just wait for the socket.

**Setup and docs.**
- `npm run setup` also registers the host in the agent profile and tells the user to run `sc browser` once, on a Mac with
  Google Chrome.
- Update the MCP server's instructions to say it drives a separate agent browser.
- Update the README:
  - what the agent browser is, and the one-time step;
  - `SC_BROWSER=main`;
  - limits: the second Chrome icon in the Dock, the dialog-suppression note, and that it is macOS only for now.

**What the user sees.** A second Google Chrome window and Dock icon, signed in wherever they signed in there.
Everything else is as today: tab groups per agent, the overlay, hand-overs and the side panel.

## Verification

- **Automated** (Node test runner, headless where possible, `SC_HOME` in a temp dir):
  - The role is detected from the parent's command line (unit test with a fake `ps`).
  - The client picks agent over main, `main` picks main, and a pid pins that host.
  - Auto-start with no agent socket launches once under 3 concurrent clients. The launch command is stubbed, and the
    lock is checked.
  - The stale lock and socket sweep works.
  - Existing tests still pass (`npm test`).
- **Manual, with the user at the keyboard:**
  1. Fresh `sc browser`: do the one-time step.
  2. An MCP call (`navigate example.com`) lands in the agent browser and not the main Chrome.
  3. Sign in to Google and App Store Connect there, including a passkey through iCloud Keychain. Do it twice:
     - by hand, in a tab no agent has touched;
     - through an agent's `request_user`. The debugger is attached to that tab, with Chrome's "debugging this browser"
       bar showing.

     Report both results. If only the hand-over fails, detaching the debugger during `request_user` is a follow-up the
     user approves separately; until then, signing in by hand once is the accepted flow.
  4. Quit and run `sc browser` again: still signed in, and the extension still connected.
  5. `SC_BROWSER=main` reaches the main Chrome.
  6. No `DevToolsActivePort` appears in the agent profile.

**Tests never launch the real agent browser.** `test/launch.js`, `test/raw.js`, the bench and the scripts that use
`BrowserClient` set `SC_BROWSER=main`.

## Left to the builder

- How the role is published.
- How to detect that the extension is installed.
- How to bring the existing window to the front.
- The wording of the first-run steps.
- Test structure.
