<p align="center">
  <img src="docs/brand/banner.png" alt="Superficial Control by LYSIU: any agent harness and any model can drive your real browser, with every action shown on screen." width="100%">
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/superficial-control/febdmenhgffmgafdjbnnlkpdcpikcmhh"><img src="https://img.shields.io/chrome-web-store/v/febdmenhgffmgafdjbnnlkpdcpikcmhh?label=Add%20to%20Chrome&logo=googlechrome&logoColor=white&color=1a1a1a&style=for-the-badge" alt="Add Superficial Control to Chrome from the Chrome Web Store" height="36"></a>
</p>

# Superficial Control

**Any agent, any model, your real browser. Every action on screen.** · by [LYSIU](https://lysiu.com)

Superficial Control (Superficial for short) is a Chrome extension and a small local bridge. Any agent harness can use it to work in the Chrome you already use, signed in to everything you're signed in to: Claude Code, Codex, OpenCode, Gemini CLI, Cursor, omp, or a plain script. If you would rather they stayed out of it, they can work in [a Chrome of their own](#the-agent-browser) that keeps its logins. The built-in side panel does the same with any model you bring. Whoever drives, you watch it happen:

- **an outline around the tab** in that agent's own colour;
- **a cursor** with the agent's name that glides to each target;
- **the target highlighted**, with a ripple on each click;
- **a status line** saying what it's doing.

When it hits a sign-in page or a decision it shouldn't make, it hands the tab to you and waits.

![Superficial driving a sign-up form and a catalogue search](docs/demo.gif)

> **Status: early.** The core works on real sites: a 15-pattern real-site check passes, and Claude Code, Codex, OpenCode and omp have all driven it. It asks you before it buys, pays or deletes, and can ask before it sends or posts (a setting), going by the names of buttons: a safety net, not a fence. Read [Security and limits](#security-and-limits) before pointing it at accounts you care about.

## Why

Claude in Chrome feels fast and smooth because of how it's built, not only because of its model. It works inside your real browser. It sends the model a compact page listing instead of the raw page. It does several actions per model call. It also shows its work on screen. Claude in Chrome only works with Claude, though. Superficial gives the same design to **any harness and any model**. The research behind it is in [`reports/`](reports/Universal%20browser%20agent%20extension.md).

## What it can do

- **Your real browser and logins.** It runs in your everyday Chrome, so there's no separate automation browser; or, [if you choose](#the-agent-browser), in a second real Chrome kept for agents. Each agent gets its own coloured tab group and can only touch tabs it opened. Agent tabs open in the background, so an agent starting work doesn't pull you away from the tab you're on, and a background tab is drawn while the agent works on it (lazy images load, slides finish moving, screenshots are of the finished page).
- **It tidies up after itself.** When an agent's session ends (its client exits, the bridge goes, or the extension's worker starts over), the tabs it opened close, and its group with them, including tabs its pages opened. Whatever something says is yours stays, out of the agent's group: a tab you've been to or are on (in front, or in another window), one you pinned or selected, one you dragged out of the group or were handed, one it opened in front for you, and every tab of a group you renamed or recoloured. Each agent's card in the side panel has a **Close tabs** button that does the same now. A group whose agent has made no call for 10 minutes collapses, and its next call opens it again; that is all that happens to a named session (the CLI's), which never ends. Agents are also told to close their tabs when their task is done; if one asks to close a tab you are using (one of those above), it is handed over to you instead and the agent is told so.
- **Real input.** Clicks, typing, keys, scrolling, hover and drag-and-drop arrive as real mouse and keyboard events through `chrome.debugger`, so websites can't tell them apart from yours.
- **Compact page reading.** The model gets one line per element, for example `button "Search" [ref_4]`. That's 5–8× smaller than Playwright MCP's snapshots on real pages (see [Evaluation](#evaluation)). Refs stay stable until the page changes and are never reused.
- **The awkward parts of the web, handled:**
  - an alert is accepted and reported; a confirm or prompt is held for the agent to answer (Enter accepts, Escape cancels), so it decides with the page's question in front of it;
  - links that open a new tab join the agent's session and tab group, without switching you away from your tab;
  - same-origin iframes are read and clicked like the main page; a big iframe of another site (a consent wall, an embedded form) is read too: its controls are listed under its `iframe` line with refs of their own (`ref_f4_27`) that click, type and form_input take, and the user is asked about its site as about a page;
  - shadow DOM is read;
  - file uploads, downloads (`download`, with your sign-ins) and HTML5 drag-and-drop work;
  - custom-styled checkboxes are found and named from their row's text, and radios named by a chip beside them;
  - sliders are listed with their value and range and set by number or by the page's own words; calendar days are buttons named by date, and a date field takes a date as people write it;
  - a page still fetching data is waited for briefly, and a listing says what is still loading;
  - a click on something covered by a pop-up is not made, and the agent is told what covers it;
  - long pages come back folded: runs of similar rows are shown three at a time, and `read_page` can read inside one box (`within`).
- **Handing over to you.** When a page needs your login, 2FA, a CAPTCHA, or a decision, the agent calls `request_user`:
  - the tab comes to the front, macOS shows a notification, and a card asks you to finish and press **Done**;
  - the card stays up through sign-in redirects;
  - only your real clicks count, and the agent can't act in that tab until you answer;
  - the agent keeps waiting while you get to it, up to 10 minutes by default (Settings → "When an agent needs you": 2, 5, 10 or 30 minutes, or don't wait). Press **Done** and it carries on by itself;
  - if you don't come within that time, it stops and asks you in its own chat. Tell it you're done there and it picks up again (`user_done: true`).
- **Fewer model calls.**
  - Harnesses get `browser_batch`, which runs several actions in one call.
  - Clicks and key presses return the updated page, so the agent doesn't spend a turn re-reading it.
  - The side panel agent writes one-line commands, and each runs as soon as it has streamed in.
- **Visible but not slow.** The cursor, highlights and status pill run alongside each action instead of before it, so the default **Fast** animation costs about as much as none (66 ms against 55 ms to type into a field). **Smooth** slows the cursor and typing down for demos and recordings; **Off** hides the overlay. Set it in the side panel.
- **Any model in the side panel.** Tap a provider (Claude, OpenAI, OpenRouter, OpenCode, DeepSeek, Gemini, Groq, Mistral, xAI, Ollama on this Mac, or any OpenAI-compatible address) and follow its steps; OpenRouter signs in with one button. The command language needs no tool-calling support, so small and local models can drive it too.

## Quick start

You need Chrome, or another Chromium browser such as Edge, Brave, Arc or Vivaldi, on macOS. Nothing else: setup brings Node.js if the computer has none.

### 1. Install the extension

**[Add Superficial to Chrome](https://chromewebstore.google.com/detail/superficial-control/febdmenhgffmgafdjbnnlkpdcpikcmhh)** from the Chrome Web Store. Its welcome page has the next step too.

(Or run it from a clone: open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the `extension/` folder.)

### 2. Connect your agents

Open Terminal (press <kbd>⌘</kbd> <kbd>Space</kbd>, type *Terminal*, press <kbd>Return</kbd>), paste this and press <kbd>Return</kbd>:

```sh
curl -fsSL https://raw.githubusercontent.com/hourafter4/superficialcontrol/main/install.sh | sh
```

It registers the bridge with Chrome and adds the `sc` browser tools to every agent it finds. If the computer has no Node.js 22 or later, it first downloads the official one from nodejs.org into `~/.superficialcontrol/node` and checks it against nodejs.org's published checksums: no password, no Homebrew. It also adds a short note to your agents' memory files (`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.gemini/GEMINI.md`, OpenCode's `AGENTS.md`) telling them to use these tools for browser tasks; `--no-memory` skips that. No browser restart is needed: the extension's welcome page turns green when it is connected.

**Have Node.js 22+ already?** The installer only runs this, which you can run yourself:

```sh
npx -y superficial-control setup
```

It keeps a copy of the bridge in `~/.superficialcontrol/bridge`, so Chrome and your agents always find it.

**From source** (for people who want the code). Keep the folder where it is, because setup points at it:

```sh
git clone https://github.com/hourafter4/superficialcontrol
cd superficialcontrol
npm install
npm run setup
```

### 3. Restart your agent and ask

- **Claude app:** quit it fully (Claude menu → Quit Claude, or <kbd>⌘</kbd> <kbd>Q</kbd>) and open it again. The first time it uses a browser tool, choose to always allow it.
- **Claude Code:** start a new session. To stop it asking before each browser step, type `/permissions`, choose Allow and add `mcp__sc`.
- **Codex, Cursor and others:** quit and reopen, or start a new session.

Then ask, for example: *Use the sc browser tools to open example.com and tell me the headline.*

On a Mac with Google Chrome, you are asked where a new agent should work when it first uses the browser: in this Chrome, or in [a separate browser](#the-agent-browser). Tick **Do this for every agent** to be asked once.

To check from a terminal instead:

```sh
node ~/.superficialcontrol/bridge/cli.js navigate example.com    # after Quick setup
node bridge/cli.js navigate example.com                          # in a clone
```

### Update, preview or undo

| Command | What it does |
|---|---|
| `npx -y superficial-control@latest setup` | Update to the latest version (or run the curl command again; in a clone: `git pull && npm run setup`) |
| `npx -y superficial-control setup --dry-run` | Show what setup would change, change nothing |
| `npx -y superficial-control setup --only claude,cursor` | Set up only these agents |
| `npx -y superficial-control setup --remove` | Take Superficial out of your agents, and the note out of their memory files (then delete `~/.superficialcontrol` to remove the copy and Node.js too, and with them your choice of browser and the agent browser's profile and logins) |
| `npx -y superficial-control setup --no-memory` | Set up without the note in the agents' memory files |

Without Node.js on your PATH (the installer brought its own), put the options after `sh -s --`: `curl -fsSL https://raw.githubusercontent.com/hourafter4/superficialcontrol/main/install.sh | sh -s -- --remove`. In a clone, put them after `--`: `npm run setup -- --dry-run`.

Setup finds Claude Code, Codex (CLI and desktop app, which share one config), Claude Desktop, Cursor, VS Code, Windsurf, Antigravity, Kiro, LM Studio, Gemini CLI, OpenCode and omp. Agents with their own `mcp add` command are set up through it; for the others, setup merges the server into their JSON config, keeps your existing servers and writes a `.bak` copy first.

**No coding agent?** Skip steps 2 and 3: click the Superficial icon in the toolbar, tap your model provider (Claude, OpenAI, OpenRouter, OpenCode and more), follow its steps and ask.

### Connect your agent by hand

Setup does this for you. To add it yourself: the bridge is a standard stdio MCP server, `node /path/to/superficialcontrol/bridge/mcp.js` (after Quick setup, `node ~/.superficialcontrol/bridge/mcp.js`).

| Harness | How to add it |
|---|---|
| Claude Code | `claude mcp add sc -- node /path/to/superficialcontrol/bridge/mcp.js` |
| Codex CLI | `~/.codex/config.toml`: `[mcp_servers.sc]`, then `command = "node"` and `args = ["/path/to/superficialcontrol/bridge/mcp.js"]` |
| OpenCode | `opencode.json`: `{ "mcp": { "sc": { "type": "local", "command": ["node", "/path/to/superficialcontrol/bridge/mcp.js"] } } }` |
| Gemini CLI, omp, Cursor and other MCP clients | `{ "mcpServers": { "sc": { "command": "node", "args": ["/path/to/superficialcontrol/bridge/mcp.js"] } } }` in the client's MCP config (`.gemini/settings.json`, `.mcp.json`, …) |
| Scripts, or agents without MCP | `node bridge/cli.js navigate\|read_page\|click\|type\|key\|scroll\|screenshot …`, or `node bridge/cli.js <tool> '<json args>'` for any tool. |

Then ask your agent something like *"use the sc browser tools to find …"*. Each agent gets its own coloured tab group and cursor.

### How agents are told apart

- **MCP:** each connection is its own session. Its name comes from the client, for example "Claude Code" or "Cursor".
- **CLI:** all calls from one agent share a session, so they stay in the same tabs. Two separate sessions, even of the same harness, get separate tabs. The CLI uses the session ID that Claude Code, Codex, OpenCode and omp give their shell commands. For other harnesses it uses the nearest harness process, then the terminal, so two agents in one Cursor window share tabs unless you set `SC_SESSION`.
- **Project:** the name of the folder the agent works in. It is left out for your home folder and temporary folders.

`navigate` and `tabs_create` take two optional arguments, meant for an agent's first call: `task` (2–4 words, shown as the tab group's name) and `model` (the agent's model ID). The bridge never guesses a model: if nobody reports it, it stays blank. Both also take `foreground: true` to open the new tab in front instead of in the background.

You can also set these environment variables, for the CLI or the MCP server:

| Variable | What it sets |
|---|---|
| `SC_SESSION` | The session (CLI only). Give subagents or parallel scripts different values to keep their tabs apart, or the same value to share tabs. |
| `SC_NAME` | The name shown for the agent |
| `SC_MODEL` | The model shown |
| `SC_TASK` | The task shown |
| `SC_BROWSER` | Keeps the agent in one browser: `agent`, `main` or a host process ID. See [The agent browser](#the-agent-browser). |

### Use the side panel

Click the toolbar icon. The panel opens on **Agents**: every agent using the browser, its tabs, and what it is doing now. An agent waiting for you stands out, with a button that takes you to its tab. Click a tab to go to it, or press **Pause** to stop an agent until you resume it. **Log** lists what each agent did, newest first.

To use the built-in agent, open **Ask**, click the gear, and press your provider: OpenRouter, OpenCode Go or Zen, Claude, ChatGPT models, DeepSeek, Gemini, Groq, Mistral, xAI, a model **On this Mac** (Ollama), or **Other** for any OpenAI-compatible or Anthropic address. Each one shows only the steps it needs: a button that opens the page where you make a key, a field to paste it in, a model to pick. OpenRouter also has **Sign in with OpenRouter**, which needs no key to paste. **Connect** asks the model one small question first and saves it only if it answers; if it doesn't, the panel says why and **Save anyway** keeps it regardless. **Disconnect**, under the row that shows what is connected, removes the key and the model from this browser. For a model on your Mac, start Ollama with `OLLAMA_ORIGINS=chrome-extension://* ollama serve` (the panel shows the command).

Then describe the task. It works on the active tab.

## The agent browser

An option: a Chrome of their own for your agents, so they don't work in the one you are using. It is real Google Chrome on a profile of its own (`~/.superficialcontrol/agent-browser`), with this extension in it. Sites see an ordinary Chrome: it has no automation flag and no debugging port. Chrome's password manager works in it, and what you sign in to there stays signed in between runs. It needs a Mac with Google Chrome.

**How it is offered.** When a new agent first uses the browser, a small window in your Chrome asks where it should work (not for the side panel's own agent):

- **In this Chrome:** with your sign-ins, in its own tab group.
- **In a separate browser:** a Chrome window of its own. The same call goes on there. The first time, that window opens on the extension's [Chrome Web Store](https://chromewebstore.google.com/detail/superficial-control/febdmenhgffmgafdjbnnlkpdcpikcmhh) page: click **Add to Chrome**, then **Add extension**, and the agent carries on. Sign in there to the sites your agents need.

Closing the window means this Chrome, for that agent. Tick **Do this for every agent, and don't ask again** to make your answer the one for all of them.

**Switching.** An agent's card in the side panel, in either browser, has a button: **Move to separate browser** or **Move to everyday Chrome**. The agent's next call goes there. An agent that was at work is told that it was moved and which page it was on, so that it opens it again; the tabs it leaves are closed as at the end of its session (a tab you are using stays).

**For every agent.** **Where agents work** in the side panel's settings is **Ask for each agent** (the default), **Everyday Chrome** or **Separate browser**. It is for new agents: one that you were asked about or moved stays where you put it. The choice is one word, `agent` or `main`, in `~/.superficialcontrol/browser` (no file: ask).

- **`sc browser`** opens the agent browser, or brings it to the front if it is already running, and changes nothing else. `sc` works if you have linked the CLI with `npm link`; otherwise run `node ~/.superficialcontrol/bridge/cli.js browser` (in a clone: `node bridge/cli.js browser`). The errors your agent gets name the full command.
- **Raising the window uses System Events.** If macOS asks to let your terminal control System Events, allow it. Otherwise `sc browser` opens a new window instead.
- **In a clone** there is no store page. Type `chrome://extensions` in the agent browser's address bar and press Return (Chrome does not open that page from a command line), turn on **Developer mode**, click **Load unpacked**, and choose the repo's `extension/` folder. `sc browser` prints these steps, and an agent that waits for you is told them.
- **After that, agents start it for you.** An agent's call starts the agent browser in the background, so it doesn't take your focus, and waits up to 30 seconds for it.
- **While the extension isn't in it yet,** choosing the separate browser (the question, or the card) opens it in front of you, and the call waits up to 50 seconds for you to add the extension, then tells the agent to call again. Only an agent you sent there opens it in front of you; any other is told to run `sc browser`, or waits if it is already open.
- **After you update a clone,** open `chrome://extensions` in the agent browser and click **Reload** on Superficial Control. Chrome can keep running the old extension code until you do.

**Keeping one agent in one browser.** Set `SC_BROWSER` in the `env` of its `sc` server: that agent goes there whatever you chose, is never asked and cannot be moved. Setup keeps it when you update (not for OpenCode: set it again there).

| `SC_BROWSER` | Browser the CLI or the MCP server uses |
|---|---|
| not set | The one you answer for that agent, or for every agent; you can move it later. |
| `agent` | The agent browser. It is started if it isn't running. |
| `main` | Your everyday browser. Nothing is started. |
| a host process ID | That bridge host: the number in the name of its socket in `~/.superficialcontrol/run` (`<pid>.sock`, or `<pid>.agent` for the agent browser). Nothing is started. |

## How it works

```
 Claude Code · Codex · OpenCode · Gemini CLI · omp · scripts
        │ stdio MCP                         │ shell
   bridge/mcp.js                        bridge/cli.js
        └──── unix socket in ~/.superficialcontrol/run (0700, no network port) ────┐
                                                                                   │
   bridge/host.js ◄── Chrome native messaging (Chrome checks the extension ID) ──► extension
                                                                                   │
     sw.js        sessions, a coloured tab group per agent, tab ownership, handoffs│
     tools.js     chrome.debugger: trusted mouse/keyboard, drag, upload, dialogs   │
     content.js   page reader with stable refs + the on-screen overlay             │
     sidepanel    built-in agent for any model (OpenAI-compatible or Anthropic) ◄──┘
```

- **No network port.** Harnesses reach the bridge over a Unix socket in a folder only you can read. Chrome itself checks the extension's identity on the native-messaging side.
- **Stays connected when idle.** A keepalive, plus an alarm that reconnects within about 30 s if Chrome suspends the extension.
- **Overlay hidden from the model.** It is drawn in a closed shadow root that doesn't block clicks, and it is removed from the model's own screenshots.

## Tools

The names follow Claude's published browser toolset, so prompts and skills written for Claude in Chrome carry over.

| Tool | What it does |
|---|---|
| `navigate` | Open a URL, or `back` / `forward`. Returns the elements near the viewport, and the page's text when it has few controls. Optional `task` and `model` tell you who is driving. |
| `read_page` | Every control, heading and (with `filter: "all"`) structure, one per line with a `ref_N` handle, plus alerts, status messages and field errors. A checkbox or radio that no label wraps is named by the chip that follows it. Flags password pages and bot-check pages (a provider's frame or script, or its words at the start of a short page: English, German, French, Spanish, Portuguese, Polish, Italian, Lithuanian); lists the controls of a big iframe of another site under its line, and flags the small ones (ads, players) with their position. A long listing is cut at 20000 characters (12000 after an action) by folding the runs of rows that are alike after the third (`… 57 more rows like these (8 lines each: link): find looks in them`), and a box of at most 300 controls gives its ref (`or read_page with within: "ref_51" lists them`); rows are the li, tr and articles of the page beside each other (eight or more, whatever is in each), else lines that come again and again. `within: "ref_N"` lists only what is inside that element, as far as the page goes (30000 characters): a list, a table, a form, a row, a frame; a heading lists its section. A key the tool does not have is refused with the keys it takes. |
| `get_page_text` | The page's visible text. |
| `find` | Look for controls, headings or text by their words (`query: "add to cart"`, `"button next"`), without reading the whole page: up to 20 matches in `read_page`'s format with refs, each with its row or section. Says so when nothing matches or several do. |
| `computer` | `left_click`, `double_click`, `triple_click`, `right_click`, `hover`, `left_click_drag`, `type`, `key`, `scroll` (also `to_text`: scroll until that text is on screen), `wait`, `screenshot`. Target by `ref` or `coordinate`; a click by coordinate says what it hit. After a click, key or scroll you get only what is new or changed; a click on a button that submits a form and disables itself while the page works waits (3 s at most) for what follows, an action waits up to 1.5 s (a navigation 2.5 s) for the fetch and XHR requests it started (not what a page sends to count its visitors), and a listing says when requests are still pending (`Still loading: 1 request pending, the oldest GET /path for 24 s`), and a key press says whether the page scrolled or moved its focus (and that browser shortcuts such as ctrl+r do not reach the browser). A click goes where the element takes it (not under a word the page draws over its middle), and when something else is on top of all of it (a consent wall in a frame of another site, a calendar over a button) it is not made: the reply says `Not clicked: ... is covered by ...`. `type` sends each character as a key (keydown, keypress, input, keyup: a tag box that shows its suggestions on keyup shows them) up to 80 printable characters, and as one insertion beyond that or for a newline or a character that is not on a US keyboard; it lists what the page drew meanwhile (suggestions, a count) as a click does, and says nothing more when it drew nothing; it fails, saying so, when the text did not go in (a field nothing can reach, a page that puts its own value back, no field with the focus). |
| `form_input` | Set a select, checkbox, switch or field directly, or choose from a dropdown the page draws itself by the text of its option, as a `<select>` takes it: all of it, not a part (it opens the list, clicks the option, checks that the page took it and says what the control shows; one that is not there, or is there twice, is refused with the options). Says what a field shows when it is not what it was given (a number box that refuses a comma, a mask). A slider (listed as `slider "Narrow by Price" value=13 min=0 max=13 shows="Any Price"`, whatever role the page gave it) takes a number, `min` or `max`, or the words the page shows for a value (`Free`), and is set with the input and change events a page listens to, or with the arrow keys when it is made of divs. A date input takes the date as people write it (`03/01/2022`, `28.06.2022`, `1 March 2022`, `March 1, 2022`), and a box that opens a calendar (listed with `date`) is given the date typed and Tab pressed, which is when most pages take it. The days, months and years of an open calendar are listed as buttons, a day named by its date (`button "15 March 2022"`, the neighbouring months' days too). Refuses read-only and disabled fields. `fields: [{ref, value}, ...]` sets several in one call and says each result; it stops at the first that fails. |
| `file_upload` | Attach local files to a file input, or through any button that opens a file picker (inputs built on click, inputs in shadow roots or in frames). A frame of another site takes no file: the agent is told to ask you to attach it. |
| `download` | Download a file with your browser, so your sign-ins apply, and get its absolute path on disk. Give `url` (a relative address is the page's; `http(s)` and `data:` only; the site must be allowed, as for `navigate`), `ref` (clicks the element that starts the download and catches it) or `id` (waits for one that an action started: the result of that click, key press, batch item or `navigate` says "A download started … (id N)"). `filename` (with `url`) names the file inside your Downloads folder, and Chrome never writes over a file. Waits up to 50 s (`timeout_s` for less), then says how far it is and to call again with `id`. A file that Chrome flags as dangerous is left for you to keep or not. |
| `browser_batch` | Several of the above in one call; stops at the first failure. An item (or the batch, for its last item) may carry `expect`: `{text}` must be on the page, `{gone}` must not, `{url}` the address has it (its path; its query string only when the words have `?`, `=` or `&`), `{ref, value}` the field shows it, waited for up to 3 s. If it does not hold the batch stops there and the reply says the action was done and what the page shows instead. `computer` takes `expect` too. |
| `request_user` | Hand the tab to you, for sign-in, 2FA, a CAPTCHA or a decision, and wait for your answer. |
| `tabs_context`, `tabs_create`, `tabs_close` | This session's tabs; the first reply on a tab says its `tabId`. Pass `tabId` to any tool to switch. `tabs_close` with no `tabId` closes every tab the session opened (a tab you are using is kept) and says which. |

### The side panel's command language

The model replies with plain lines, one command each:

| Command | Meaning |
|---|---|
| `N url` | Open a URL. |
| `C ref` | Click an element. |
| `T ref text` | Replace the text in a field. |
| `S ref value` | Choose an option or set a checkbox. |
| `K keys` | Press keys. |
| `U` / `D` | Scroll up or down. |
| `G` | Read the page's text. |
| `R` | Read the page again. |
| `A answer` | Finish with an answer. |

Each line runs as soon as it arrives. A failed command stops the rest of the batch and reports back. After each batch the page is re-read, and its text is included when the page has few controls.

## How it compares

| | Superficial | Claude in Chrome | Playwright MCP | Chrome DevTools MCP |
|---|---|---|---|---|
| Browser | your Chrome profile, or one kept for agents | your Chrome profile | its own browser, or yours through its extension | its own profile, or your Chrome with `--autoConnect` |
| Who decides each step | the harness's own model, or any model in the panel | Claude | the harness's model | the harness's model |
| Works with | any MCP harness, CLI, any model | Claude only | any MCP harness | any MCP harness |
| Shows actions on screen | yes, coloured per agent | yes | no | no |
| Hands over for sign-in and CAPTCHA | yes (`request_user`) | yes | no | no |

### Measured head to head

Same model (DeepSeek V4.1 Flash), same loop, prompt, caps and checkers, the same 10 real-site tasks 3 times each; only the MCP server changes. All rows ran at the same time on 2026-12-16, so they saw the same API speed. Method, caveats and traces: [bench/real/COMPARISON.md](bench/real/COMPARISON.md).

![Median time per task and model calls, Superficial against five other browser MCP servers](docs/brand/bench.png)

| server | passed | median calls | total calls | input tokens | median time | list cost |
|---|---|---|---|---|---|---|
| **Superficial 0.3.1** | 30/30 | 6.5 | 233 | 2.40M | 25.4 s | $0.17 |
| Playwright MCP 0.0.87 | 30/30 | 8.5 | 331 | 6.12M | 40.6 s | $0.31 |
| Chrome DevTools MCP 1.16.0 | 29/30 | 7.5 | 333 | 10.09M | 32.2 s | $0.39 |
| Chrome DevTools MCP `--slim` | 30/30 | 9 | 319 | 2.25M | 37.9 s | $0.16 |
| browser-use 1.0.12 (MCP server) | 30/30 | 9.5 | 336 | 1.86M | 45.3 s | $0.16 |
| Browser MCP 2.5.0 | 29/30 | 8 | 345 | 3.85M | 33.3 s | $0.19 |

- Every server finishes 29 or 30 of 30: on these tasks, capability doesn't separate them.
- Superficial needs the fewest model calls (the others need 37% to 48% more) and the least time, because each action's reply already shows the page.
- It is not the cheapest in tokens: browser-use and DevTools `--slim` send fewer, with tiny prompts and page reads done by JavaScript the model writes.
- Superficial was tuned on these same ten tasks, so read its row as a best case for sites it hasn't seen.
- 0.3.3 against 0.3.1 on these tasks, at the same time and with the default settings: both 30/30, median 6.5 calls.

### Harder tasks

Ten tasks picked because browser tools differ on them: long multi-step forms, date pickers, embedded frames of other sites, infinite scroll, long histories. Same model and loop; Superficial with its default settings. Details and the per-task table: [bench/real/HARD.md](bench/real/HARD.md).

| server | passed | calls per attempt | input tokens per attempt | median time |
|---|---|---|---|---|
| **Superficial 0.3.3** | 30/30 | 16.8 | 244k | 55 s |
| Playwright MCP 0.0.87 | 19/20 | 19.2 | 388k | 73 s |

- Superficial needs fewer calls on 6 of the 10 tasks. Playwright MCP needs fewer on 4, mostly where one JavaScript call can count or sum a page, or read a link's address; Superficial has no tool that runs page JavaScript.
- One attempt varies by about ten calls either way, so read the pass counts as a sign, not a measurement.

### Cheap models

The goal is for cheap, fast models to drive the browser well. The same 10 everyday tasks, 3 times each, with Superficial at 8e5fab2 and its default settings, through OpenCode Go on 2026-12-18. One run per model, so a single miss is noise.

| model | passed | median time per task | cost of all 30 | price per 1M tokens in / out |
|---|---|---|---|---|
| GPT-6 Luna | 29/30 | 7.6 s | $0.04 | $0.10 / $0.50 |
| Muse Ember 1.1 | 29/30 | 8.8 s | $0.04 | $0.07 / $0.35 |
| GLM-5.3 Flash | 30/30 | 10.8 s | $0.08 | $0.15 / $0.50 |
| Claude Haiku 5.5 | 30/30 | 13.7 s | $0.09 | $0.10 / $0.50 |
| DeepSeek V4.1 Flash | 30/30 | 15.9 s | $0.17 | $0.15 / $0.60 |
| MiniMax M3.1 Flash | 30/30 | 18.4 s | $0.15 | $0.15 / $0.60 |
| Hy4 Flash | 30/30 | 20.7 s | $0.03 | $0.07 / $0.28 |
| MiMo V2.6 Flash | 30/30 | 23 s | $0.05 | $0.14 / $0.28 |
| Qwen3.8 Flash | 30/30 | 37 s | $0.18 | $0.15 / $0.47 |

- Every one of them handles everyday tasks; they differ in speed and cost. GLM-5.3 Flash is the best balance here, GPT-6 Luna and Muse Ember the fastest and cheapest, Hy4 Flash the cheapest but slow.
- Harder tasks separate them. GPT-6 Luna passed 17/20 of the ten harder tasks above (median 29 s, $0.004 per attempt) against DeepSeek's 30/30 ($0.012 per attempt). Its misses: it stopped short of one count, ran out of calls on one long history, and asked the user to answer a cookie popup instead of answering it itself.
- On OpenCode Go ($10 a month), each model has its own allowance, so a cheaper model does not always mean more tasks: GPT-6 Luna's allowance covers about 12,000 everyday tasks a month, DeepSeek's about 18,000, Hy4 Flash's about 90,000.
- Results: `bench/results/real-model-*-8e5fab2.json`, `bench/results/real-hard-model-gpt-6-luna-8e5fab2.json`.

## Evaluation

Everything below was measured on 2026-12-09, unless noted.

- **Tests.** `npm test` runs 1026 end-to-end and unit tests in throwaway headless Chromium profiles. They cover:
  - tools, refs, batching, keys and screenshots;
  - session isolation and the MCP protocol;
  - dialogs, pop-up tabs, iframes, drag-and-drop and upload;
  - the handoff flow;
  - the overlay, checked by pixel tests: visible to you, absent from the model's screenshots;
  - the side-panel agent, against a streaming mock model;
  - site access, confirm before acting, the action log and downloads.
- **Real sites.** `node scripts/capability-check.js` drives 15 web patterns on the-internet.herokuapp.com and TodoMVC (React). **15/15 pass** in Google Chrome 158.
- **Real harnesses in real Chrome.** All tasks were completed with correct answers:
  - **omp with Haiku 5.5:** Wikipedia → Hacker News comments in 29 s; three TodoMVC todos, a drag and drop and a file upload in 41 s.
  - **OpenCode with DeepSeek v4.1 Flash:** a GitHub issue search in 41 s.
  - **Claude Code with Haiku 5.5** and **Codex with gpt-6-luna:** form and search tasks.
- **Page reads on real sites**, in characters sent to the model:

  | Page | `read_page` | Listing after an action | Playwright MCP snapshot |
  |---|---|---|---|
  | news.ycombinator.com | 6.2k | 6.4k | 43k |
  | en.wikipedia.org/wiki/Web_browser | 17k | 3.4k | 138k |
  | github.com/microsoft/playwright | 12.6k | 3.8k | 75k |
  | bbc.com/news | 7.2k | 2.1k | 49k |

- **Same harness, same model, against Playwright MCP.** Claude Code with Haiku 5.5, 3 runs each (`bench/harness-bench.js`):
  - search task: 13.4 s against 16.7 s;
  - sign-up form: a tie, 16.1 s against 16.0 s.

  When a harness drives, its own loop sets the pace.

The larger comparison, scored by checking each answer against the live site rather than taking the agent's word, is in [How it compares](#how-it-compares): [bench/real/COMPARISON.md](bench/real/COMPARISON.md) for the ten everyday tasks against five other servers, and [bench/real/HARD.md](bench/real/HARD.md) for the harder ten.

## Security and limits

Superficial lets software act in your signed-in browser. Treat it accordingly.

- **Chrome's own switches.** Chrome can keep an extension from websites ("Site access" in `chrome://extensions`). While it does, Superficial says so on its welcome page, in the side panel and when an agent needs a page, with a button that asks Chrome for access. File uploads need "Allow access to file URLs" there, which is off after an install and which no extension can ask for: the agent tells you when it needs it.
- **Site permissions.** The first time an agent reads or acts on a site, a prompt window asks you: **Always allow on this site**, **Allow for this session**, or **Don't allow**. Pages and agents can't answer it. In the side panel settings, **Site access** has three modes, and the list of allowed sites:
  - **Ask before an agent uses a new site** (the default).
  - **Ask only for sensitive sites:** no question for an ordinary page. Banks, brokers, payment and crypto services, webmail, sign-in and account-security pages, cloud, ad and store consoles, password managers, government, health and payroll sites, and the checkout, payment, billing, wallet, password, 2FA and admin pages of any site are asked about. So is typing into a password, card, PIN or one-time-code field (with a key too, also one with shift or alt, or a paste), or into a sign-in or payment frame of another site, or pressing the submit of a form that has one, on a site you have not allowed. What an action's reply, or its `expect`, would say about a page you have not allowed waits until you allow it. The check reads the address and the field types, on your machine, and sends nothing anywhere. [`bench/eval/sensitive`](bench/eval/sensitive) holds 511 labelled addresses it is measured on: none of the 274 sensitive ones is missed, and 5 of the 237 ordinary ones are asked about, all government information pages (a government host counts as sensitive as a whole).
  - **Let agents use any site without asking.**
- **Confirm before acting.** "Before an agent acts for you" (settings; on by default) asks you, in the same kind of window, before an agent clicks, double-clicks, drags from or onto, or presses Enter or Space on a control called "Place order", "Pay", "Delete account" and the like: **Allow** lets that one action through, **Don't allow** refuses it and tells the agent. The stricter level adds "Send", "Post", "Publish", "Share" and "Save changes" on a settings page, and Enter in a message box that has such a button next to it; it can also be turned off. The control is looked at where the input is made, whatever way the agent came to it (a click, a type that clicks first, a drag, an upload that clicks, an Enter that goes to what has the focus, every key of a sequence, a dropdown picked with clicks), at what is under that point as the page is at that moment, and it is called by all it says: its aria-label, its text, its title, the alt of an image in it. A click inside a payment frame of another site (Stripe and the like), whose buttons nobody can read, is asked about too. What you allow is the control you were shown: a page that swaps it while you decide asks you again, and the agent's other actions in that tab wait for your answer. A page that cannot say what an input reaches in time is not acted on. The names are read in English, Lithuanian, German, French, Spanish and Portuguese; [`bench/eval/risky`](bench/eval/risky) has 697 labelled names, none missed or asked wrongly at either level (18 of them were added after the rules, when a review found them missed, and are not in the held-out quarter).
  - **It is a safety net on names, not a fence.** A page that calls its buy button "Continue" in every way it says, spells "Pay" with letters that only look like it, puts it in a frame of another site that does not look like a payment, or gives it the role of a checkbox or a switch, gets through. It does not look at a key that is a page's own shortcut, at an upload that does not click, at a checkbox or switch that is toggled, or at a page's own "Are you sure?" dialog, which the agent answers itself; and a page can change between the look and the click (the look comes with the call that finds the control, so that it costs no round trip of its own, and is trusted for 0.3 s at most; after you answer it is taken again).
- **Action log.** The side panel's **Log** view lists every action an agent took, newest first, and updates as agents work: when, which agent, what it did, the address of the page (without its query string), the element in the words of the page listing (`button "Place order"`), and how it went: done, allowed or not allowed by you in a question window, a site you did not allow, not made because something covered the control, or an error in one short line. Reads (`read_page`, `get_page_text`, `find`, screenshots) that went through are lighter lines, hidden until you press **Show reads** (one that was refused or failed is always shown); each action of a `browser_batch` has a line of its own, and so does what the built-in agent does. What was typed or set is never written, only how many characters, and a password, card, PIN or one-time-code field is called one and not named; no page text, no screenshots, and a file only by its name. The log stays in this browser profile, on this computer: no tool gives it to an agent, and nothing sends it anywhere. It holds the last 2000 actions and none older than 7 days, and **Clear log** empties it.
- **What an agent can open.** `navigate` and `tabs_create` take web pages (`http:`, `https:`) and `about:blank`, not `javascript:` (it would run in the page the tab is on), `file:` (it would read your disk), `data:` or `blob:`.
- **Downloads.** The `downloads` permission lets the extension start downloads and read their progress. An agent can wait on, and get the path of, only the downloads it started (by `url`, by a click of its own, or by an action that started one); it is never shown your others. Only `http(s)` and `data:` addresses are fetched (not `file:`).
- **Still missing:**
  - no prompt-injection defence;
  - `file_upload` can attach any local file the agent names.
  - Only point it at sites and tasks you'd trust the agent with.
- **Chrome's password prompts suppress dialogs.** While Chrome shows "Save password?" or a data-breach warning, it silently blocks `alert()` and `confirm()` in that tab, and the agent isn't told. The agent browser keeps Chrome's password manager on, so this can happen there.
- **The agent browser is a second Chrome.** It has its own icon in the Dock and its own windows, and closing its last window doesn't quit it.
- **The agent browser is macOS only, for now.** `sc browser` uses macOS's `open` and `osascript`; the automatic start uses `open`. On other systems, and on a Mac without Google Chrome, you are not asked and agents use your everyday browser.
- **Iframes of other sites** are read only when they are big (300 x 300 or more on the screen) and are not an ad, a player, a map or a check; the others are flagged with their position, and a screenshot and coordinates are all there is. Of the ones that are read, at most three at a time, and only their controls and messages.
- **Chrome shows a "started debugging this browser" bar** on an agent's tab as soon as the agent reads or acts on it, even a tab in the background. That's how `chrome.debugger` works, and it can't be hidden.
- **A background tab an agent is working on sees itself as focused and visible.** That's how it gets drawn: lazy images load and slides finish moving. It lasts for the length of the call and two seconds after, so a page that reacts to being looked at (a chat that marks messages read, a video that pauses when hidden) may react then.
- **The side panel stores model keys in the browser profile** (`chrome.storage.local`). Moving them into the bridge and the OS keychain is planned.
- **The bridge needs Node.js on your machine.** A single native binary is planned.

## Roadmap

The near-term list is in [ROADMAP.md](ROADMAP.md). Further out:

- **A bridge without Node.js.** `npx superficial-control setup` already needs no clone; a single native binary would need no Node.js either.
- **More permission controls.** An egress guard, and gating for `file_upload`.
- **Published scorecards.** Speed and success per harness and model, and how often each model gets hijacked by prompt injection.
- **Later:** Firefox support, and an end-to-end-encrypted relay for remote agents.

## Development

| Path | What it is |
|---|---|
| `extension/` | MV3 extension: service worker, tools, page reader and overlay, side panel |
| `bridge/` | Native-messaging host, MCP server, CLI, installer |
| `test/` | Node test runner suites, local fixture pages, a mock streaming model |
| `scripts/chrome-demo.js` | Opens a visible Google Chrome in a separate profile with the extension loaded |
| `scripts/capability-check.js` | The real-site check |
| `scripts/demo-video.js` | Records `docs/demo.gif` |
| `bench/` | Harness benchmark, panel benchmark, evaluation runners |
| `docs/brand/` | Icon, banner and brand sheet |
| `store/` | Chrome Web Store listing, review answers, images and submission steps |
| `scripts/store.js` | Chrome Web Store releases from the terminal (upload, submit, status), with the API |
| `install.sh` | The curl installer: brings Node.js if needed, then runs setup |
| `reports/`, `research_notes/` | The research this started from |

```sh
npm test                               # 1026 tests, headless
node scripts/chrome-demo.js            # watch it in real Chrome (separate profile)
node scripts/capability-check.js       # real-site check, against that browser
npm run package                        # Chrome Web Store zip in dist/
node scripts/store.js upload && node scripts/store.js submit   # send it to the store (one-time: node scripts/store.js auth)
```

## Brand

Superficial Control is a [LYSIU](https://lysiu.com) project. The icon, palette, type and banner sources are in [`docs/brand/`](docs/brand/README.md).

## License

[Apache-2.0](LICENSE). The licence covers the code, not the Superficial Control or LYSIU names and logos.
