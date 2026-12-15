# Agent browser Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agents drive a dedicated real-Chrome profile (`~/.superficialcontrol/agent-browser`) by default, started by `sc browser` or automatically on the first call, while `SC_BROWSER=main` keeps today's behaviour.

**Architecture:** The native host learns its role (`agent`/`main`) from its parent Chrome's command line and publishes it in its socket name (`<pid>.agent.sock` vs `<pid>.sock`) and its `hello`. `client.js` picks sockets by role; with no agent socket it starts the agent browser in the background under an `O_EXCL` lock and waits for its socket. A new `bridge/agent-browser.js` holds role detection, install detection, the launcher and the lock; the extension shows agent-browser copy when its host says `role: 'agent'`.

**Tech Stack:** Node 22 ESM, `node:test`, Playwright Chromium (headless) for extension tests, MV3 extension.

**Spec:** `docs/design/agent-browser.md` (read it before any task).

## Global Constraints

- **This working tree is the live install.** The user's `sc` MCP server and `bridge/host.sh` run from this repo. Never run `node bridge/cli.js browser`, never use `mcp__sc__*` tools for checks, never construct a `BrowserClient` in a test without `SC_BROWSER=main` (or a stub launcher) and a temp `SC_HOME`.
- Never touch the main Chrome profile or the real `~/.superficialcontrol/agent-browser`. Every test sets `SC_HOME` to a temp dir and `SC_OPEN` to a stub.
- Never launch a visible browser window. Tests are headless (`launch()` default). Run each check once.
- Launch command, exactly: `open -na "Google Chrome" --args --user-data-dir=<absolute profile> --no-first-run --no-default-browser-check`; agent-caused starts add `-g` (`open -g -na …`). No `--enable-automation`, no debugging port or pipe, no Chrome for Testing.
- Profile: `HOME_DIR/agent-browser`, created mode `0700`. Never delete anything inside it. Leave its password-manager prefs alone.
- Auto-start wait: 30 s, polling every 250 ms. Lock: `RUN_DIR/agent-launch.lock`, created with `wx` (O_EXCL), content = launcher pid, stale when that pid is dead or unparseable, removed by its holder after the wait.
- User-facing command in every message: `node <absolute repo>/bridge/cli.js browser` (from `browserCommand()`).
- Extension ID: `gpphbacnojlglabncfbmmcinlnhghbfb` (pinned by `key`).
- `manifest.json` version bumps once, to `0.3.0`, in Task 4 only.
- No logic changes in `extension/content.js` (Task 5 may change its overlay CSS and copy only).
- Commit with explicit paths (`git add <files>`), never `git add -A`, never `git stash`. Stay on branch `agent-browser`; no push.
- Subagents: model sonnet, effort max; prompt says "Do NOT call the advisor tool".

## Review Focus

1. A running agent Chrome whose extension is off or not connected: auto-start must not launch a second Chrome (only the main process, without `--type=`, counts) and must time out with the "didn't connect" message. → Task 2 `agentChromePid` test with fake `ps` lines.
2. A profile path that is a prefix of another (`…/agent-browser-old`) or quoted differently must not be taken as the agent profile. → Task 1 `roleOf` test.
3. A launcher that crashed and left `agent-launch.lock` (dead or garbage pid): the next client must take over, not wait 30 s. → Task 2 stale-lock test.
4. `SC_BROWSER=<pid>` for an agent host (`<pid>.agent.sock`) and a nonsense `SC_BROWSER` value. → Task 2 `chooseSockets` test.
5. Corrupt or missing `Preferences` / `Secure Preferences`: `extensionInstalled` returns false, never throws. → Task 2 test.

---

### Task 1: Host role and socket names

**Files:**
- Modify: `bridge/paths.js` (add exports)
- Create: `bridge/agent-browser.js` (role part only)
- Modify: `bridge/host.js:9-15,79-82`
- Test: `test/roles.test.js` (new)

**Interfaces:**
- Produces (paths.js):
  - `AGENT_PROFILE: string` = `${HOME_DIR}/agent-browser`
  - `sockPath(role: 'agent'|'main', pid = process.pid): string` → `${RUN_DIR}/${pid}.agent.sock` or `${RUN_DIR}/${pid}.sock`
  - `parseSock(name: string): { pid: number, role: 'agent'|'main' } | null` for `/^(\d+)(\.agent)?\.sock$/`
- Produces (agent-browser.js):
  - `roleOf(command: string, profile = AGENT_PROFILE): 'agent'|'main'` — `agent` iff `command` contains `--user-data-dir=<profile>` followed by whitespace or end of string (no resolving of either side).
  - `parentCommand(ppid = process.ppid): string` — `execFileSync('ps', ['-o', 'command=', '-p', String(ppid)])`, `''` on failure.
  - `browserCommand(): string` → `node <abs repo>/bridge/cli.js browser`
- Host `hello` to Chrome becomes `{ type: 'hello', role, cmd: browserCommand() }`.

- [ ] **Step 1: Write failing tests in `test/roles.test.js`**
  - `roleOf`: `'/A/Google Chrome --user-data-dir=/h/agent-browser --no-first-run'` with profile `/h/agent-browser` → `'agent'`; same at end of string → `'agent'`; `--user-data-dir=/h/agent-browser-old` → `'main'`; no flag → `'main'`; `''` → `'main'`.
  - `parseSock`: `'123.sock'` → `{pid:123, role:'main'}`; `'123.agent.sock'` → `{pid:123, role:'agent'}`; `'agent-launch.lock'`, `'x.sock'` → `null`.
  - `host started by an agent-profile parent says agent`: temp `SC_HOME`; spawn `/bin/sh` with `['-c', `"${process.execPath}" "${hostJs}"; :`, 'sh', `--user-data-dir=${SC_HOME}/agent-browser`]` (the trailing `; :` keeps `sh` alive as the parent, and its command line carries the flag). Env `{ ...clean, SC_HOME }` (strip `SC_*`). Read the first native frame from stdout (4-byte LE length + JSON): `assert.equal(hello.role, 'agent')`, `assert.match(hello.cmd, /bridge\/cli\.js browser$/)`; `RUN_DIR` contains a file matching `/^\d+\.agent\.sock$/`. End stdin → the socket file is gone.
  - `host started by anything else says main`: spawn `host.js` directly from the test process → hello `role === 'main'`, file `/^\d+\.sock$/`.
  - `sweep clears dead sockets of both roles`: create `999999.sock` and `999998.agent.sock` (plain files) plus `${process.pid}.agent.sock`; start a host; after its hello the two dead ones are gone, the live-pid one stays.

- [ ] **Step 2: Run `node --test test/roles.test.js`** — Expected: FAIL (missing exports).

- [ ] **Step 3: Implement** the exports above; in `host.js` compute `ROLE` once via `roleOf(parentCommand())` (any throw → `'main'`), `SOCK = sockPath(ROLE)`, sweep with `parseSock` (`p && !alive(p.pid)`), log the role, send the new hello.

- [ ] **Step 4: Run `node --test test/roles.test.js test/identity.test.js`** — Expected: PASS.

- [ ] **Step 5: Commit** `git add bridge/paths.js bridge/agent-browser.js bridge/host.js test/roles.test.js && git commit -m "Host: learn the agent/main role from the parent Chrome and publish it in the socket name"`

---

### Task 2: Choosing a browser, auto-start, lock

**Files:**
- Modify: `bridge/agent-browser.js` (add exports)
- Modify: `bridge/client.js:15-25`
- Modify (SC_BROWSER=main for everything that is not the real agent browser): `test/launch.js`, `test/raw.js` (top of module: `process.env.SC_BROWSER ||= 'main'`), `test/identity.test.js` (add `SC_BROWSER: 'main'` to every env built from `clean`, and to the in-process section near line 164), `bench/harness-bench.js`, `bench/eval/sc-harness.mjs` (add `SC_BROWSER: 'main'` to each explicit env block), `bench/panel-bench.js`, `scripts/capability-check.js` (`process.env.SC_BROWSER ||= 'main'` before importing the client). After editing, `grep -rn "mcp.js\|cli.js\|BrowserClient" test bench scripts` and confirm each reaching path carries `SC_BROWSER=main`.
- Test: `test/agent-launch.test.js` (new), `test/fixtures/launch-client.mjs` (new child-process helper)

**Interfaces:**
- Consumes: Task 1 `AGENT_PROFILE`, `parseSock`, `browserCommand`.
- Produces (agent-browser.js):
  - `EXT_ID = 'gpphbacnojlglabncfbmmcinlnhghbfb'`
  - `extensionInstalled(profile = AGENT_PROFILE): boolean` — true iff `extensions.settings[EXT_ID]` exists in `<profile>/Default/Secure Preferences` or `<profile>/Default/Preferences`; any read/parse error → that file counts as no.
  - `agentChromePid(profile = AGENT_PROFILE, psOut = <ps -axo pid=,command=>): number|null` — the pid of a line whose command has `--user-data-dir=<profile>` (same boundary rule as `roleOf`) and no `--type=`.
  - `launchAgentBrowser({ background = false, url } = {}): void` — mkdir profile `0700` (+chmod), run `install.js --profile <profile>` (stdio ignored), then `spawnSync(process.env.SC_OPEN || '/usr/bin/open', [...(background ? ['-g'] : []), '-na', 'Google Chrome', '--args', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', ...(url ? [url] : [])])`.
  - `ensureAgentBrowser({ ready: () => Promise<boolean>, timeoutMs = 30000, intervalMs = 250 }): Promise<void>` — not installed → throw at once, before the lock, launching nothing; else take the lock (stale → remove, retry once), holder launches with `background: true` only if `agentChromePid()` is null; everyone polls `ready()`; holder removes the lock in `finally`; timeout → throw.
  - `LOCK = ${RUN_DIR}/agent-launch.lock`
- Produces (client.js): `chooseSockets(entries: {name: string, mtimeMs: number}[], want = process.env.SC_BROWSER): string[]` (full paths). unset/`'agent'` → agent sockets newest first; `'main'` → main sockets newest first; `/^\d+$/` → that pid's socket of either role; anything else → throw `SC_BROWSER must be "agent", "main" or a host pid`.
- Error copy (exact):
  - not installed: ``The agent browser is not set up yet. Run `${browserCommand()}` and follow the steps it prints.``
  - timeout: ``The agent browser did not connect within 30 s. Check that the Superficial Control extension is on in its chrome://extensions, or run `${browserCommand()}`.``
  - main / pid with no socket: keep today's message, prefixed `No main Chrome connected.` / `No browser with host pid <n>.` respectively.

- [ ] **Step 1: Write failing tests** in `test/agent-launch.test.js` (temp `SC_HOME` per test; `SC_OPEN` = a temp `sh` stub that appends `"$*"` to `calls.log`; never real `open`):
  - `chooseSockets`: entries `[1.sock@t1, 2.agent.sock@t2, 3.agent.sock@t3, 4.sock@t4, junk.txt]` → unset → `[3.agent, 2.agent]`; `'agent'` same; `'main'` → `[4, 1]`; `'2'` → `[2.agent.sock]`; `'1'` → `[1.sock]`; `'firefox'` throws `/SC_BROWSER must be/`.
  - `extensionInstalled`: missing dir → false; `Secure Preferences` with `{extensions:{settings:{[EXT_ID]:{}}}}` → true; only `Preferences` with it → true; `Preferences` = `'{nope'` → false (no throw); other ID only → false.
  - `agentChromePid`: psOut with a renderer line (`--type=renderer --user-data-dir=P`) and a main line (`/…/Google Chrome --user-data-dir=P --no-first-run`) → main pid; only `--user-data-dir=P-old` → null.
  - `not installed: fails at once and launches nothing`: `BrowserClient` with `SC_BROWSER` unset and no sockets → rejects `/not set up yet/` in < 1 s; `calls.log` absent; no lock file left.
  - `auto-start launches once under 3 concurrent clients`: profile has a fake `Secure Preferences` with `EXT_ID`; spawn 3 `node test/fixtures/launch-client.mjs` children (env: `SC_HOME`, `SC_OPEN`, no `SC_BROWSER`) that each `new BrowserClient('t').call('tabs_context')` and print the reply; the test polls `calls.log`, then serves a fake host: `net` server at `RUN_DIR/${process.pid}.agent.sock` answering each `{id}` line with `{id, content:[{type:'text',text:'ok'}]}`. Assert all 3 print `ok`; `calls.log` has exactly 1 line, containing `-g -na Google Chrome --args --user-data-dir=${SC_HOME}/agent-browser --no-first-run --no-default-browser-check`; `agent-launch.lock` gone afterwards.
  - `stale lock is taken over`: write `agent-launch.lock` = `999999` (and a second case `garbage`); one client → launches once and connects (same fake host), lock gone.
  - `times out with a plain message`: installed, stub launches nothing, call `ensureAgentBrowser({ ready: async () => false, timeoutMs: 600, intervalMs: 50 })` → rejects `/did not connect within 30 s/` and `/bridge\/cli\.js browser/`; lock gone.
  - `SC_BROWSER=main never auto-starts`: no sockets, `SC_BROWSER=main` → rejects `/No main Chrome connected/`, `calls.log` absent.

- [ ] **Step 2: Run `node --test test/agent-launch.test.js`** — Expected: FAIL.

- [ ] **Step 3: Implement** the exports; in `client.js` build the entries from `RUN_DIR`, try `chooseSockets()` paths in order, and in agent mode, when none opens, `await ensureAgentBrowser({ ready })` where `ready` re-lists and tries to open an agent socket (keeping the opened socket). Then the SC_BROWSER=main harness edits listed above.

- [ ] **Step 4: Run `node --test test/agent-launch.test.js test/roles.test.js test/identity.test.js test/mcp.test.js test/compat.test.js test/e2e.test.js`** — Expected: PASS, and `ls ~/.superficialcontrol/agent-browser 2>/dev/null` output unchanged from before the run (do not read inside it).

- [ ] **Step 5: Commit** the listed files with explicit paths: `"Client: use the agent browser by default, start it once under a lock; tests and benches pin SC_BROWSER=main"`

---

### Task 3: `sc browser`, setup, MCP instructions, README

**Files:**
- Modify: `bridge/agent-browser.js` (add `openAgentBrowser`, `bringToFront`)
- Modify: `bridge/cli.js` (handle `browser` before any client), `bridge/mcp.js:13-14` (instructions), `bridge/setup.js:88-111`, `README.md`
- Test: `test/agent-launch.test.js` (append), `test/setup.test.js` (append)

**Interfaces:**
- Consumes: Task 2 `extensionInstalled`, `agentChromePid`, `launchAgentBrowser`.
- Produces: `openAgentBrowser({ print = console.log } = {}): Promise<void>`:
  - not running → `launchAgentBrowser({ url: installed ? undefined : 'chrome://extensions' })` (no `-g`).
  - running, not installed → `launchAgentBrowser({ url: 'chrome://extensions' })` (Chrome hands the URL to the running instance).
  - running, installed → `bringToFront(pid)`; if it returns false → `launchAgentBrowser()` (hand-off opens a window).
  - prints, when not installed, the steps (exact copy):
    ```
    One-time setup, in the agent browser's chrome://extensions tab:
      1. Turn on Developer mode (top right).
      2. Click Load unpacked.
      3. Choose this folder: <abs repo>/extension
    Then sign in to the sites your agents need. Logins stay in this browser.
    ```
    otherwise `Agent browser is open (profile <AGENT_PROFILE>).`
- `bringToFront(pid): boolean` — `spawnSync(process.env.SC_OSASCRIPT || '/usr/bin/osascript', ['-e', `tell application "System Events" to tell (first process whose unix id is ${pid}) to set frontmost to true`, '-e', `tell application "System Events" to count windows of (first process whose unix id is ${pid})`])`; true iff exit 0 and count > 0.
- `cli.js`: `if (tool === 'browser') { await openAgentBrowser(); process.exit(0) }` before shorthand parsing; header comment lists `sc browser`.
- `mcp.js` instructions prepend: `Your tabs open in the agent browser, a separate Chrome the user keeps for agents (it starts on your first call), not in the user's own Chrome.`
- `setup.js`: when not `--remove`: dry → print `  agent browser    would register the native host in <AGENT_PROFILE>`; else mkdir `AGENT_PROFILE` 0700 and `install.js --profile AGENT_PROFILE`, print `  agent browser    registered in <AGENT_PROFILE>`. Final "Next:" text becomes: `Next: run ${browserCommand()} once and follow its steps; agents then use that browser. Restart your agents so they pick up the tools.`

- [ ] **Step 1: Write failing tests**
  - `agent-launch.test.js` › `sc browser on a fresh profile opens chrome://extensions and prints the steps`: spawn `node bridge/cli.js browser` with temp `SC_HOME`, `SC_OPEN` stub, `SC_OSASCRIPT` stub (`exit 1`) → exit 0; stdout matches `/Load unpacked/` and `/\/extension$/m`; `calls.log` line has `-na Google Chrome` without `-g` and ends with `chrome://extensions`; profile dir mode is `0700`; `<profile>/NativeMessagingHosts/com.superficialcontrol.bridge.json` exists.
  - `sc browser when installed and not running`: fake `Secure Preferences` → `calls.log` line has no `-g` and no URL; stdout `/Agent browser is open/`.
  - `setup.test.js` › `registers the host in the agent profile`: after `s.run()`, `${s.home}/.superficialcontrol/agent-browser/NativeMessagingHosts/com.superficialcontrol.bridge.json` exists and stdout matches `/cli\.js browser/`; `--dry-run` creates no `agent-browser` dir; `--remove` leaves it untouched. (The sandbox env must not carry an outer `SC_HOME`: delete it from the env passed to `spawnSync`.)

- [ ] **Step 2: Run `node --test test/agent-launch.test.js test/setup.test.js`** — Expected: FAIL.

- [ ] **Step 3: Implement** as specified. README: a section "The agent browser" (what it is, `sc browser`, the one-time Load unpacked, Reload in chrome://extensions after updating the repo, `SC_BROWSER=main` and `SC_BROWSER=<pid>`), and under "Security and limits": the second Chrome in the Dock, Chrome blocking `alert()`/`confirm()` in a tab while it offers to save a password, macOS only for now. Quick start points to `sc browser`.

- [ ] **Step 4: Run `node --test test/agent-launch.test.js test/setup.test.js test/mcp.test.js`** — Expected: PASS.

- [ ] **Step 5: Commit** explicit paths: `"sc browser opens the agent browser; setup registers its host; docs"`

---

### Task 4: The extension knows its role

**Files:**
- Modify: `extension/sw.js:566-576` (bridge state), `extension/onboard.js`, `extension/welcome.html`, `extension/welcome.js`, `extension/sidepanel.html:63-69`, `extension/sidepanel.js:56-58,226-231`, `extension/manifest.json` (version `0.3.0`)
- Test: `test/agent-role.test.js` (new)

**Interfaces:**
- Consumes: Task 1 hello `{ type:'hello', role, cmd }`; Task 2 default client.
- Produces:
  - `bridge` in `sw.js` gains `role: 'agent'|'main'|null` and `cmd: string|null`, set from `hello`, saved to `chrome.storage.local` as `{ bridgeRole, bridgeCmd }` and read back at worker start, so a disconnected snapshot still carries the last role. The status snapshot (`statusSnapshot()` spreads `bridge`) therefore has `role` and `cmd`.
  - `welcome.html`: two intros/step sets, `#mainIntro` (today's content) and `#agentIntro` (agent browser: what this window is, sign in once to the sites agents need, passwords/passkeys and the iCloud Passwords extension work as in Chrome, the save-password dialog note, then "Ask your agent"). `welcome.js` shows `#agentIntro` and hides `#mainIntro` iff `s.role === 'agent'`.
  - Side panel `#connect`: when `s.role === 'agent'` its lead is `Agent browser not connected`, its sub `Run this in a terminal:` and `#cmd` shows `s.cmd || 'sc browser'` (Copy copies the same); otherwise today's content. `#bridgeText` when connected as agent: `Agent browser · connected` / `Agent browser · in use by <agents>`; main role keeps today's strings.
  - Draft copy only; Task 5 polishes wording and visuals.

- [ ] **Step 1: Write the failing test** `test/agent-role.test.js`: `SC_HOME` temp; import `launch.js`, then `delete process.env.SC_BROWSER`; `SC_OPEN` = stub logging to `calls.log`. `launch({ scHome: SC_HOME, profile: `${SC_HOME}/agent-browser` })` (headless). Wait for `/^\d+\.agent\.sock$/` in `RUN_DIR`.
  - `the default client reaches the agent-profile browser without launching`: `new BrowserClient('t').call('navigate', { url: base + '/form.html' })` succeeds; `calls.log` absent.
  - `the status says role agent`: on `chrome-extension://${EXT_ID}/welcome.html`, `chrome.runtime.sendMessage({sc:'bridge'})` → `role === 'agent'`, `cmd` matches `/cli\.js browser$/`; `#agentIntro` visible, `#mainIntro` hidden.
  - `a disconnected agent browser still shows agent copy`: open `sidepanel.html`; `process.kill(<host pid from socket name>)`; within 2 s `#connect` is visible, its text matches `/Agent browser not connected/` and `#cmd` matches `/cli\.js browser$/`; then within 10 s `#bridgeText` matches `/Agent browser/` and `#connect` is hidden again (the worker reconnects).

- [ ] **Step 2: Run `node --test test/agent-role.test.js`** — Expected: FAIL.

- [ ] **Step 3: Implement** as specified; bump `manifest.json` to `0.3.0`.

- [ ] **Step 4: Run `node --test test/agent-role.test.js test/status-push.test.js test/agents-view.test.js test/panel.test.js`** — Expected: PASS.

- [ ] **Step 5: Commit** explicit paths: `"Extension: show agent-browser copy when its host is the agent browser; 0.3.0"`

---

### Task 5: UI pass (design goal 5) — controller-led, serial

**Files (only):** `extension/sidepanel.css`, `extension/sidepanel.html`, `extension/welcome.html`, `extension/welcome.js` (copy only), `extension/content.js` (overlay card CSS and copy strings only), and the tests that pin them: `test/overlay.test.js`, `test/status-push.test.js`, `test/agents-view.test.js`, `test/agent-role.test.js`. Screenshot script: `scripts/ui-shots.js` (new; headless `launch()` with temp `SC_HOME`, writes PNGs to a scratch dir passed as argv).

- [ ] **Step 1:** Load `appllama-app-design-skill`; take its HIG, motion and anti-slop rules (not its RN stack). Write `scripts/ui-shots.js`: shots of the Agents view (empty, one working agent, one waiting agent, disconnected main, disconnected agent), welcome page (main role and agent role, via an agent-profile launch), the hand-over card (light and dark via `colorScheme`), each at side-panel width 360 and page width 1280.
- [ ] **Step 2: Review pass 1** — run the shots once, review against the rules, list findings, fix (subagent with the file list above), update pinned tests.
- [ ] **Step 3: Review pass 2** — fresh shots, fresh review, fix.
- [ ] **Step 4: Run `npm test`** — Expected: all pass.
- [ ] **Step 5: Commit** explicit paths: `"UI pass: Agents view, welcome page, connect and hand-over cards"`

---

### Task 6: Verify and review

- [ ] `npm test` — all pass (record the count).
- [ ] superpowers:requesting-code-review on the branch diff from `8129113`; fix real findings; `npm test` again; commit.
- [ ] Hand over to the user for the design's manual steps 1–6, one at a time (they type their own passwords). Step 1 is also the real check of `extensionInstalled` against Chrome 159's prefs.
