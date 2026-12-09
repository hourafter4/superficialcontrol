# Superficial Control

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
- `computer`: `left_click`, `double_click`, `triple_click`, `right_click`, `hover`, `type`, `key`, `scroll`, `wait`, `screenshot`
- `form_input`
- `browser_batch`
- `tabs_context`
- `tabs_create`

## Verified

**Harnesses driving the bridge.** Each of these filled a form or found an item correctly through MCP, on local fixture pages:

- Claude Code with Haiku 5.5
- Codex CLI with gpt-6-luna (it chose `browser_batch` on its own)
- OpenCode with DeepSeek v4.1 Flash, GLM 5.3 Flash and Qwen 3.8 Flash

Gemini CLI wasn't tested: its credentials on the test machine returned 401.

**Tests.** `npm test` runs 17 tests in a throwaway Chromium profile (it never touches your real profile):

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
  - Cross-origin iframes aren't read yet; use coordinates for those.
- **Native host is Node.** It needs Node on the machine. A single static binary is the plan.
- **Not packaged for the Chrome Web Store.** The research report covers the review risks.

## Layout

| Path | What it does |
|---|---|
| `extension/` | MV3 extension |
| `bridge/` | Native host, MCP shim, CLI, installer |
| `test/` | Node test-runner suites, fixture pages, mock LLM |
| `scripts/` | `browser.js` runs a long-lived test browser; `demo-video.js` records `docs/demo.gif` |
| `bench/` | Harness benchmark |
