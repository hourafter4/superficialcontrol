<p align="center">
  <img src="docs/brand/banner.png" alt="Superficial Control by LYSIU: any agent harness and any model can drive your real browser, with every action shown on screen." width="100%">
</p>

# Superficial Control

**Any agent, any model, your real browser. Every action on screen.** · by [LYSIU](https://lysiu.com)

A Chrome extension that lets **any agent harness** (Claude Code, Codex CLI, OpenCode, Gemini CLI, Cursor, scripts) and **any LLM** drive your real browser, with every action shown on screen as it happens: a glowing border, a cursor that glides to the target, the element highlighted, a click ripple and a status pill.

Prototype. It answers one question: can the speed and feel of Claude in Chrome come from the *design* rather than the model, and be given to every harness and model? Background research: [`reports/Universal browser agent extension.md`](reports/Universal%20browser%20agent%20extension.md).

![demo](docs/demo.gif)

## How it works

```
 Claude Code / Codex / OpenCode / Gemini CLI / script
        │ stdio MCP                    │ shell
   bridge/mcp.js                   bridge/cli.js  (sc navigate …)
        └───────── unix socket (~/.superficialcontrol/run, 0700, no TCP port) ─────────┐
                                                                                       │
   bridge/host.js  ◄── Chrome native messaging (Chrome checks the extension ID) ──►  extension
                                                                                       │
        sw.js: sessions, one tab group per harness, tab ownership                      │
        tools.js: chrome.debugger → trusted mouse/keyboard (CDP Input.*)               │
        content.js: accessibility-tree reader with stable refs + the overlay           │
        sidepanel: built-in agent for any LLM (OpenAI-compatible or Anthropic)  ◄──────┘
```

Why it feels fast, and which parts we copied from Claude in Chrome:

- **Runs in your real browser.** No separate browser, no Python process. An action takes milliseconds.
- **Compact page reads.** `read_page` returns interactive elements only, one line each: `button "Search" [ref_4]`. Refs stay stable until the page navigates.
- **Fewer model round trips.**
  - Harnesses get `browser_batch`, which runs several actions in one tool call.
  - The side-panel agent uses a one-line command language, like Claude's "quick mode": `T ref_2 Ada`, `C ref_6`, `K Enter`.
  - **Each command runs as soon as its line has streamed in.** The browser starts moving while the model is still writing. A failing command stops the stream.
  - After a batch, the page is re-read automatically, so the model gets one observation per batch, not one per action.
- **Plain text, no tool calling.** The command language needs no tool-calling support, so weak and local models can use it.
- **The overlay is pure presentation.** It is drawn in a closed shadow root and doesn't block clicks. It is hidden during the model's own screenshots, and it works the same whoever is driving.

## Install (development)

1. `npm install`
2. Load the extension: open `chrome://extensions`, turn on Developer mode, click **Load unpacked** and pick `extension/`. Its ID is pinned to `gpphbacnojlglabncfbmmcinlnhghbfb`.
3. `npm run install-host`. This registers the native host for every Chromium browser it finds (Chrome, Edge, Brave, Arc, Vivaldi, Chromium). **Restart the browser** afterwards: Chrome only reads host manifests at startup.
4. Check it works: `node bridge/cli.js navigate example.com && node bridge/cli.js read_page`

### Attach a harness

**Claude Code**

```sh
claude mcp add sc -- node /path/to/superficialcontrol/bridge/mcp.js
```

**Codex CLI** (`~/.codex/config.toml`)

```toml
[mcp_servers.sc]
command = "node"
args = ["/path/to/superficialcontrol/bridge/mcp.js"]
```

**OpenCode** (`opencode.json`)

```json
{ "mcp": { "sc": { "type": "local", "command": ["node", "/path/to/superficialcontrol/bridge/mcp.js"] } } }
```

**Gemini CLI** (`.gemini/settings.json`)

```json
{ "mcpServers": { "sc": { "command": "node", "args": ["/path/to/superficialcontrol/bridge/mcp.js"] } } }
```

**Anything else.** Use `bridge/cli.js` (`sc navigate|read_page|click|type|key|scroll|screenshot`, or `sc <tool> '<json>'`). Set `SC_SESSION` to keep several CLI calls in the same tab.

Each connection gets its own coloured tab group. A session can only touch tabs it opened.

### Built-in agent

Click the extension icon to open the side panel, then click the gear.

- **OpenRouter:** base URL `https://openrouter.ai/api/v1`, plus your key and a model.
- **Gemini:** `https://generativelanguage.googleapis.com/v1beta/openai`.
- **Ollama:** `http://localhost:11434/v1`. Ollama must allow `chrome-extension://*` in `OLLAMA_ORIGINS`.
- **Anthropic:** pick Anthropic as the provider.

## Tool contract (MCP)

The names follow Claude's published browser toolset, so prompts written for Claude in Chrome carry over:

- `navigate`
- `read_page`
- `get_page_text`
- `computer`: `left_click`, `double_click`, `triple_click`, `right_click`, `hover`, `left_click_drag`, `type`, `key`, `scroll`, `wait`, `screenshot`
- `form_input`
- `file_upload`
- `browser_batch`
- `tabs_context`
- `tabs_create`
- `tabs_close`

The browser also handles these on its own:

- **JS dialogs.** `alert`, `confirm` and `beforeunload` are accepted; `prompt` is dismissed. Each is reported in the next result.
- **Pop-up tabs.** Links that open a new tab join the session and become its current tab.
- **Iframes.** Same-origin iframes are read and clicked like the main page. Cross-origin iframes are listed with their position, so the model can use a screenshot and coordinates.

## Verified

**Harnesses driving the bridge.** Each of these filled a form or found an item correctly through MCP, on local fixture pages:

- Claude Code with Haiku 5.5
- Codex CLI with gpt-6-luna (it chose `browser_batch` on its own)
- OpenCode with DeepSeek v4.1 Flash, GLM 5.3 Flash and Qwen 3.8 Flash

Gemini CLI wasn't tested: its credentials on the test machine returned 401.

**Real sites.** `node scripts/capability-check.js` drives 15 web patterns through the same tools a harness gets, on the-internet.herokuapp.com and TodoMVC (React): checkboxes, select, login form, `confirm()`, new window, hover reveal, dynamic loading, key presses, infinite scroll, context menu, same-origin iframe, shadow DOM, HTML5 drag and drop, file upload, React state. **15/15 pass** in real Google Chrome 158 (2026-12-09). To watch it, run `node scripts/chrome-demo.js` first: it opens a separate Chrome profile with the extension loaded.

**LLM end to end in real Chrome.** omp with Haiku 5.5 completed three runs, all with correct answers:

- Wikipedia search → article facts → Hacker News → comments, in 29 s;
- TodoMVC: add three todos and complete one; drag and drop; file upload, in 41 s.

OpenCode with DeepSeek v4.1 Flash searched GitHub issues in 41 s.

**Tests.** `npm test` runs 25 tests in a throwaway Chromium profile (it never touches your real profile):

- tools, refs, batch, keyboard, screenshots, session isolation
- the MCP protocol
- the overlay, verified by pixel checks: visible to you, absent from the model's screenshots
- the agent loop with a streaming mock model, which checks that actions start before the model has finished writing
- the side-panel UI end to end

**Benchmark.** `bench/harness-bench.js` runs the same harness, model and tasks against this bridge and against Playwright MCP. Results are under [Benchmark](#benchmark).

## Not done yet (prototype limits)

- **No permission layer.** There are no per-site grants, approval prompts or prompt-injection defences. **Only point it at sites you trust.**
- **Keys stay in the browser.** API keys for the panel sit in `chrome.storage.local`. The plan is to move them into the daemon and the OS keychain.
- **Browser support.**
  - Chromium only.
  - The debugger warning bar is shown while the agent acts.
  - Cross-origin iframes aren't read yet; use coordinates for those. File inputs inside iframes aren't supported.
- **Chrome password prompts suppress dialogs.** While Chrome shows its "Save password?" or "password found in a data breach" prompt, it silently suppresses `alert()` and `confirm()` in that tab (they return `false`), and the agent isn't told. The demo profile turns those prompts off.
- **`file_upload` can read any local file the harness names.** A permission layer must gate it before real use.
- **Native host is Node.** It needs Node on the machine. A single static binary is the plan.
- **Not packaged for the Chrome Web Store.** The research report covers the review risks.
- **Side panel tested only as a page.** It has been exercised as an extension page opened in a tab, not inside Chrome's real side panel, and not yet with a real model.
- **Refs reset with the service worker.** The per-tab ref counter lives in memory, so it restarts if Chrome suspends the worker between sessions.

## Layout

| Path | What it does |
|---|---|
| `extension/` | MV3 extension |
| `bridge/` | Native host, MCP shim, CLI, installer |
| `test/` | Node test-runner suites, fixture pages, mock LLM |
| `scripts/` | `browser.js` runs a long-lived test browser; `demo-video.js` records `docs/demo.gif` |
| `bench/` | Harness benchmark |

## Benchmark

`node scripts/browser.js` (in one terminal), then `node bench/harness-bench.js 3 haiku`.

Setup: the same harness (Claude Code, `-p`), the same model (Haiku 5.5) and the same two fixture tasks, run 3 times each and interleaved. The table shows medians from 2026-12-09.

| Task | Bridge | Success | Wall time | Turns | Cost |
|---|---|---|---|---|---|
| signup form | Superficial Control | 3/3 | 16.1 s | 7 | $0.0062 |
| signup form | Playwright MCP | 3/3 | 16.0 s | 8 | $0.0031 |
| search + open item | Superficial Control | 3/3 | 13.4 s | 8 | $0.0031 |
| search + open item | Playwright MCP | 3/3 | 16.7 s | 9 | $0.0037 |

What this shows:

- **When a harness drives, the harness loop sets the pace.** Each Claude Code turn carries about 180k cached input tokens of its own context, and Haiku didn't use `browser_batch`.
- **One change paid off.** Returning the page listing after clicks and keys took the search task from 10 turns to 8. Search came out about 3 s faster than Playwright MCP; signup is a tie.
- **This is a small sample.** n=3 on tiny local pages, and single runs ranged 13–20 s. Treat the result as parity.
- **Cost is cache noise.** Similar token counts were billed up to 2× apart depending on prompt-cache hits, so ignore the cost column.

**Page reads on real public pages** (2026-12-09, characters returned to the model):

| Page | `read_page` (full) | Auto listing after an action (near viewport) | Playwright MCP `browser_snapshot` |
|---|---|---|---|
| news.ycombinator.com | 6.2k | 6.4k | 43k |
| en.wikipedia.org/wiki/Web_browser | 17k | 3.4k | 138k |
| github.com/microsoft/playwright | 12.6k | 3.8k | 75k |
| bbc.com/news | 7.2k | 2.1k | 49k |

Playwright MCP 0.0.86 no longer puts the snapshot inline on navigate; it writes it to a file. So a model has to call `browser_snapshot` to see the page, and pays these sizes when it does.

**Design versus model, the side-panel claim: not yet measured.** `bench/panel-bench.js` gives the same model the same browser and tasks in two ways:

- streamed command batches: one call per batch, actions run while the model is still writing;
- classic one-action-per-turn tool calling.

That separates the effect of the design from the effect of the model. It needs an OpenAI-compatible endpoint (`SC_LLM_BASE`, `SC_LLM_KEY`, `SC_LLM_MODEL`). So far the streaming path is verified only against a mock streaming model: the first action came at 0.1 s of a 0.5 s stream, and one call produced five form actions.

The older run, before page listings were returned after actions, is in `bench/results/harness-haiku-2026-12-09-v1.json`.

## Brand

Superficial Control is a LYSIU project. The icon, palette, type and banner sources live in [`docs/brand/`](docs/brand/README.md).
