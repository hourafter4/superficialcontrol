# Universal browser-agent extension (Chrome MV3): technical building blocks and risks

Research date: 2026-12-09. Chrome versions are stated per finding. "Since Chrome 148" labels on developer.chrome.com refer to the new `browser.*` namespace alias, not to when the API first shipped.

---

## 1. Chrome extension APIs: chrome.debugger, scripting, sidePanel, offscreen, SW lifetime, native messaging, portability

### Takeaway
`chrome.debugger` gives an MV3 extension most of what a browser agent needs (Input, Page, Accessibility, DOMSnapshot, Runtime, Target, Fetch, Network) **inside the user's real, logged-in profile**. Since Chrome 125 it supports flat child sessions, so OOPIFs (cross-origin iframes) can be driven from one attach. Two costs come with it: a "started debugging this browser" warning bar that the user can't suppress, and a scary install-time permission. Service-worker lifetime is manageable since Chrome 116/118: an open WebSocket, a `connectNative` port or an active debugger session keeps the worker alive. Native messaging allows 1 MB per message host→extension and 64 MiB extension→host.

### Cited Findings

**chrome.debugger**
- CDP domains exposed to extensions are a fixed subset: Accessibility, Audits, CacheStorage, Console, CSS, Database, Debugger, DOM, DOMDebugger, DOMSnapshot, Emulation, Fetch, IO, Input, Inspector, Log, Network, Overlay, Page, Performance, Runtime, Storage, Target, Tracing, WebAudio, WebAuthn. "For security reasons, the API does not provide access to all Chrome DevTools Protocol Domains." Notably absent: Browser, SystemInfo, Security, etc. — [chrome.debugger docs](https://developer.chrome.com/docs/extensions/reference/api/debugger)
- Debuggee is identified by `tabId`, `extensionId` or `targetId`. Attaching to another extension's background page only works with the `--silent-debugger-extension-api` command-line switch — [chrome.debugger docs](https://developer.chrome.com/docs/extensions/reference/api/debugger)
- **Flat sessions (Chrome 125+)**: `DebuggerSession` with `sessionId` lets you call `Target.setAutoAttach({flatten:true})`, receive `Target.attachedToTarget`, and send commands to child targets (iframes, workers) without another `attach()`. Auto-attach is **not recursive**: for A→B→C you must call `setAutoAttach` on B as well — [chrome.debugger docs](https://developer.chrome.com/docs/extensions/reference/api/debugger)
- **Infobar**: "Chrome shows a warning bar in every browser window in the current profile whenever an extension attaches to a target." Clicking **Cancel** ends the debugging session (`onDetach` reason `canceled_by_user`), and the bar comes back on the next attach. `onDetach` also fires when the tab closes (`target_closed`) or when the user opens DevTools on the attached tab — [chrome.debugger docs](https://developer.chrome.com/docs/extensions/reference/api/debugger)
- **Enterprise blocking**: if the target or any of its frames matches `runtime_blocked_hosts` (ExtensionsSettings policy), `attach()` fails with "This page cannot be scripted due to an ExtensionsSettings policy." If an attached target navigates to a blocked host, "Chrome detaches the debugger" — [chrome.debugger docs](https://developer.chrome.com/docs/extensions/reference/api/debugger)
- `attach()` requires a `requiredVersion` (e.g., "0.1"). The major version must match and the minor version must be >= — [chrome.debugger docs](https://developer.chrome.com/docs/extensions/reference/api/debugger)
- Primitives an agent uses, from the CDP reference: `Input.dispatchMouseEvent`, `Input.dispatchKeyEvent`, `Input.insertText`, `Page.captureScreenshot`, `Accessibility.getFullAXTree`, `DOMSnapshot.captureSnapshot`, `Runtime.evaluate`. All of these are in domains on the allowed list above — [CDP reference](https://chromedevtools.github.io/devtools-protocol/) (method-level parameters were not re-verified in this session)
- **Why use the extension rather than the CDP port**: since Chrome 136, `--remote-debugging-port` / `--remote-debugging-pipe` "will no longer be respected if attempting to debug the default Chrome data directory". They need `--user-data-dir` pointing at a non-standard directory, a change made to stop cookie theft — [Chrome blog: remote debugging switches](https://developer.chrome.com/blog/remote-debugging-port). A GitHub issue reports the same behaviour on Chrome 151 — [trycua/cua #2916](https://github.com/trycua/cua/issues/2916)

**Service-worker lifetime (MV3)**
- Base rules: the worker is terminated after **30 s of inactivity** (events and extension API calls reset the timer), when **a single event or API call takes longer than 5 min**, or when **a `fetch()` response takes longer than 30 s to arrive** — [SW lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)
- Version history — [SW lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle):
  - Chrome 105: `runtime.connectNative()` keeps the SW alive. If the host exits, the port closes and the worker dies after its timers run out, so reconnect in `onDisconnect`.
  - Chrome 109: messages from an offscreen document reset the timers.
  - Chrome 110: extension API calls reset the timers.
  - Chrome 114: sending a message over a long-lived port keeps the SW alive. Merely opening a port no longer does.
  - Chrome 116: **active WebSocket connections extend SW lifetime**, and sending or receiving messages resets the idle timer. Some user-prompt APIs may run past 5 min.
  - Chrome 118: **active `chrome.debugger` sessions keep the SW alive.**
  - Chrome 120: alarms can be set to a minimum 30 s period.
- Gotcha: the 30 s `fetch()` response limit applies to LLM calls made directly from the SW. Streaming responses from a slow model, or a slow time-to-first-byte, can kill the worker. Run the in-extension agent loop in the side-panel page, not the SW (see Inferences).

**Native messaging**
- Framing: UTF-8 JSON preceded by a **32-bit length in native byte order**. Limits: **1 MB per message host→extension** (1024*1024 bytes) and **64 MiB extension→host**. stdout must be protocol-only, so log to stderr — [Native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)
- Host manifest fields: `name`, `description`, `path`, `type:"stdio"`, `allowed_origins` (**no wildcards**; list exact `chrome-extension://<ID>/`). Per-user macOS path: `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/<name>.json`. Linux: `~/.config/google-chrome/NativeMessagingHosts/`. Windows: registry key `HKCU\SOFTWARE\Google\Chrome\NativeMessagingHosts\<name>`. Chromium and Chrome for Testing use their own directories (Chrome for Testing has its own since Chrome 146) — [Native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)
- Launch: the working directory is the binary's directory. The first argument is the caller origin `chrome-extension://[ID]`. On Windows there is also `--parent-window=<handle>` (0 from a SW). `connectNative()` keeps one process alive for the life of the port, while `sendNativeMessage()` spawns a new process per message. The API is not available in content scripts. On Windows, set stdio to `O_BINARY`, or `\n`→`\r\n` translation corrupts the framing — [Native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)

**Side panel**
- `chrome.sidePanel`: Chrome 114+. `open()` is Chrome 116+ and **must be called in response to a user action**. `setOptions({tabId})` gives per-tab panels, and a per-tab panel with the same path as the default is a separate instance. `setPanelBehavior({openPanelOnActionClick:true})` lets the toolbar icon toggle the panel. `close()`, `onOpened` and `getLayout()` arrived in Chrome 141/141/140, and `onClosed` in Chrome 142. Chrome 145 changed `close()` semantics: it now rejects if only a global panel is open for that tab — [sidePanel API](https://developer.chrome.com/docs/extensions/reference/api/sidePanel)

**Offscreen documents**
- Chrome 109+. Reasons include DOM_SCRAPING, DOM_PARSER, IFRAME_SCRIPTING, BLOBS, CLIPBOARD, WORKERS, USER_MEDIA, DISPLAY_MEDIA, LOCAL_STORAGE and others. **Only one offscreen document per profile.** `runtime` is the only extension API available inside it. Only AUDIO_PLAYBACK has a lifetime limit (30 s without audio). `hasDocument()` is Chrome 150+ — [offscreen API](https://developer.chrome.com/docs/extensions/reference/api/offscreen)

**Chrome Web Store remote-code policy**
- MV3 prohibits remote `<script>`, `eval()` of fetched strings, and "building an interpreter to run complex commands fetched from a remote source, even if those commands are fetched as data". Remote config and non-logic resources are allowed. Code in sandboxed iframes or pages, isolated from extension APIs, is exempt. **The Debugger API and the User Scripts API are explicit exemptions** for remote logic, "solely to the specific section of code covered by these APIs" — [CWS MV3 requirements](https://developer.chrome.com/docs/webstore/program-policies/mv3-requirements)

**Portability**
- Firefox does **not** implement `chrome.debugger` ([MDN Chrome incompatibilities](https://developer.mozilla.org/en-US/Add-ons/WebExtensions/Chrome_incompatibilities)). Bugzilla 1316741 (CDP-style debugger API) is still open at low priority, and 1840132 asks for a `browser.debugger` built on WebDriver BiDi — [Bugzilla 1316741](https://bugzilla.mozilla.org/show_bug.cgi?id=1316741), [Bugzilla 1840132](https://bugzilla.mozilla.org/show_bug.cgi?id=1840132)
- Edge is Chromium-based. Playwright MCP's extension mode supports "Edge/Chrome only" — [playwright-mcp README](https://github.com/microsoft/playwright-mcp)

### Inferences
- **Architecture recommendation**: put the CDP connection (debugger attach) and the bridge connection (WebSocket to localhost, or connectNative) in the SW, since both keep it alive (Chrome 116/118/105). Run the **LLM loop for the built-in agent in the side-panel page**, which lives as long as the panel is open and isn't subject to the SW's 30 s fetch rule. The panel calls SW tools via `runtime.connect` ports.
- **Native messaging vs WebSocket**: the 1 MB host→extension cap rarely matters for commands, because screenshots and snapshots flow extension→host (64 MiB). It does bite if the bridge ever pushes large payloads (file uploads, injected scripts) to the extension, so chunk those. Native messaging needs no open port and no auth token (Chrome enforces `allowed_origins`), but it needs a per-browser installer step and `nativeMessaging` permission. WebSocket to 127.0.0.1 needs nothing installed into Chrome, but it needs auth (see §5).
- Keep a **content-script / `chrome.scripting` fallback** (no infobar) for read-only perception and simple clicks. Escalate to `chrome.debugger` only for trusted input events (`isTrusted`), screenshots of background tabs, OOPIFs and AX trees. Many extensions attach the debugger lazily and detach after idle to limit how long the infobar shows.
- A Firefox port would have to drop CDP. Use content scripts plus `tabs.captureVisibleTab` (or WebDriver BiDi through a native host driving Firefox with remote agent flags) and accept synthetic, untrusted events.

### Gaps
- I did not verify Safari Web Extension support details (Safari offers native messaging only to the containing app and has no debugger API, both from memory and unverified).
- I did not re-verify the `chrome.scripting` details (`world: "MAIN"`, `allFrames`, `injectImmediately`) or the `chrome.tabGroups` API pages this session. Both exist, but check version notes on developer.chrome.com.
- I found no official statement on whether the debugger infobar can be suppressed by enterprise policy. Only the `--silent-debugger-extension-api` switch (for extension targets) is documented.

---

## 2. Exposing tools to external harnesses: MCP, bridge process, concurrency, plain HTTP/CLI

### Takeaway
The current MCP revision is **2026-07-28** (stable since July 2026; the previous one was 2025-11-25). It made the protocol **stateless**: no `initialize` handshake, no `Mcp-Session-Id`, no SSE resumability, and server→client requests replaced by Multi Round-Trip Requests. The transports are still stdio and Streamable HTTP. For a bridge this means tab and session ownership must be modelled as explicit, server-minted handles passed in tool arguments. The best-fit shape is one local daemon. Each harness launches a thin `stdio` shim (or connects over Streamable HTTP), and the daemon talks to the extension over one authenticated WebSocket or native-messaging port.

### Cited Findings
- 2025-11-25 transports: stdio is newline-delimited JSON-RPC with no embedded newlines, nothing but MCP messages on stdout, and logs on stderr. Streamable HTTP uses a single endpoint supporting POST/GET, with optional SSE, `MCP-Session-Id`, `MCP-Protocol-Version` header and `Last-Event-ID` resumability. "Clients SHOULD support stdio whenever possible." — [MCP 2025-11-25 transports](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)
- **Streamable HTTP security (MUST)**: servers "MUST validate the `Origin` header on all incoming connections to prevent DNS rebinding attacks" and return 403 on an invalid Origin. They SHOULD bind to 127.0.0.1, not 0.0.0.0, and SHOULD authenticate all connections. "Without these protections, attackers could use DNS rebinding to interact with local MCP servers from remote websites." — [MCP 2025-11-25 transports](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)
- **2026-07-28 changes** — [MCP 2026-07-28 changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog.md):
  - Protocol-level sessions and the `Mcp-Session-Id` header are removed. "Servers that need cross-call state use explicit, server-minted handles passed as ordinary tool arguments" (SEP-2567).
  - The `initialize` handshake is removed. Each request carries `_meta` protocol version and client capabilities, and a new required `server/discover` RPC is added (SEP-2575).
  - The HTTP GET stream and resource subscribe are replaced by `subscriptions/listen` (a long-lived POST-response stream).
  - SSE resumability and `Last-Event-ID` are removed. A broken stream loses the in-flight request, and clients must re-issue it.
  - `ping` and `logging/setLevel` are removed.
  - Tasks moved to an extension, `io.modelcontextprotocol/tasks`, using `tasks/get` polling (SEP-2663).
  - Server-initiated `sampling/createMessage`, `elicitation/create` and `roots/list` are replaced by **Multi Round-Trip Requests** (`resultType:"input_required"`) (SEP-2322).
  - Roots, Sampling and Logging are deprecated, with a 12-month minimum deprecation window (SEP-2577, SEP-2596).
  - Streamable HTTP POSTs must carry `Mcp-Method` and `Mcp-Name` headers (SEP-2243).
  - `tools/list` SHOULD be deterministic, for prompt-cache hits.
  - The HTTP+SSE (2024-11-05) transport is formally Deprecated.
- Next revisions are targeted for 2027-03-30 and 2027-09-28 (SEP-3398 cadence). This comes from a secondary source — [Microsoft MCP Azure security guide: What's new](https://microsoft.github.io/mcp-azure-security-guide/whats-new/); see also [MCP blog 2026-07-28](https://blog.modelcontextprotocol.io/posts/2026-07-28/)
- **Reference implementation (Playwright MCP)**:
  - stdio is the default (`npx @playwright/mcp@latest`). `--port` enables HTTP (`http://localhost:8931/mcp`), and `--host` defaults to localhost.
  - `--extension` connects to a running Chrome/Edge through the "Playwright Extension" to "leverage your logged-in sessions and browser state", with `--no-tab-group` and `--background` options.
  - `--allowed-hosts` guards against DNS rebinding. `--allowed-origins` "does not serve as a security boundary".
  - "Playwright MCP is not a security boundary." `browser_run_code_unsafe` is "RCE-equivalent".
  - The README notes that CLI workflows "are more token-efficient" than MCP.
  - Source: [playwright-mcp README](https://github.com/microsoft/playwright-mcp)
- Since Chrome 142, Chrome's Local Network Access (LNA) prompt gates **public web origins** reaching loopback or private addresses, including WebSockets to `ws://127.0.0.1`. The permission splits into `local-network` and `loopback-network` — [Chrome blog: Local Network Access](https://developer.chrome.com/blog/local-network-access), [LNA guide](https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access). The extension-origin behaviour was not stated in what I retrieved (see Gaps).

### Inferences
- **Bridge design** (recommended):
  1. One long-lived daemon, `browserd`, that owns the single extension connection.
  2. Per-harness access comes in one of two ways. (a) `browserd mcp` is a stdio MCP server spawned by the harness, which is the universal path for Claude Code, Codex CLI, Gemini CLI, Cursor and OpenCode. It connects to the daemon over a Unix socket or named pipe. (b) The same daemon serves Streamable HTTP at `127.0.0.1:<port>/mcp` with a bearer token, for harnesses that prefer URLs.
  3. Expose the same tool surface as **plain HTTP JSON** (`POST /v1/tools/<name>`) and a **CLI** (`browserctl click --ref e12`) for scripts and agents without MCP. This matches Playwright's own observation that CLI is more token-efficient.
- If native messaging is used, Chrome spawns the host itself. So the "host" must be a thin relay that connects to the daemon (or becomes it via a lockfile), because Chrome kills it when the port closes. With WebSocket the extension dials out to the daemon instead. Either way the extension is the *client*, which avoids exposing an inbound surface in the browser.
- **Concurrency and tab ownership**: with MCP 2026-07-28 removing sessions, have a `session_open` (or `tab_claim`) tool return a server-minted `lease_id`. Every tool takes `lease_id` plus `tab_id`. The daemon keeps lease→{harness, tabGroupId, allowed origins, TTL}. Put each harness's tabs in its own **tab group** (named and coloured per harness) so the user can see who owns what. Reject cross-lease access, serialize CDP commands per tab with a queue, and allow parallel work across tabs. Release leases on TTL expiry or stdio EOF.
- Make `tools/list` deterministic and small. Fewer, composable tools improve weak-model accuracy and prompt-cache hits.

### Gaps
- I did not verify each harness's current transport support: Codex CLI, Gemini CLI, Cursor, OpenCode and Hermes all supported stdio MCP historically, and most support HTTP, but this wasn't re-checked for Dec 2026. Adoption of 2026-07-28 (stateless) by each harness and SDK is also unverified. Expect mixed-version clients and implement `server/discover` plus the old `initialize` path.
- I did not retrieve the internal relay mechanism of Playwright's extension mode (CDP-over-WebSocket relay from the extension). It is documented in the Playwright repo, not the README.
- Whether LNA prompts apply to **extension SW** connections to localhost, or only to web origins, was not confirmed. Test this on Chrome 142+.

---

## 3. Model-agnostic in-extension agent

### Takeaway
Use one provider abstraction (Vercel AI SDK, or a direct OpenAI-compatible client) with per-model capability flags (tools, vision, tool streaming). Capability support varies a lot across providers and models, so the agent must degrade from native tool calling plus vision, to a JSON-in-text action protocol, to text-only perception with numbered refs. Local models (Ollama, LM Studio) need CORS/origin configuration for `chrome-extension://` origins.

### Cited Findings
- The AI SDK provider matrix has the columns Image Input, Object Generation, Tool Usage and Tool Streaming. "Not all providers support all AI SDK features." Examples: Fireworks DeepSeek-R1 lacks all four, and Qwen2-VL-72B has image input but no tool usage. DeepInfra Llama-4 Maverick and Scout have image input but no tool usage. Most Mistral, Cohere, DeepSeek, Groq and Alibaba models lack image input — [AI SDK providers](https://ai-sdk.dev/providers/ai-sdk-providers)
- OpenRouter standardizes tool calling across providers. Find tool-capable models with `openrouter.ai/models?supported_parameters=tools`. "The `tools` parameter must be included in every request." Results go back as `role:"tool"` messages (Chat Completions) or `function_call_output` (Responses API) — [OpenRouter tool calling](https://openrouter.ai/docs/features/tool-calling)
- Ollama rejects browser-extension origins with 403 unless `OLLAMA_ORIGINS` includes them (e.g., `chrome-extension://*,moz-extension://*`). On macOS the GUI app needs `launchctl setenv OLLAMA_ORIGINS ...`. `OLLAMA_ORIGINS='*'` lets any website hit the local API — [objectgraph: Ollama CORS](https://objectgraph.com/blog/ollama-cors/), [Page Assist troubleshooting](https://www.mintlify.com/n4ze3m/page-assist/troubleshooting/connection-issues) (secondary sources, not official Ollama docs)

### Inferences
- **Provider layer**: three adapters cover nearly everything: (1) OpenAI-compatible Chat Completions (OpenAI, OpenRouter, Groq, Together, DeepSeek, vLLM, LM Studio, Ollama `/v1`, LiteLLM proxy), (2) Anthropic Messages, (3) Google Gemini. The AI SDK wraps all three, plus a community/OpenAI-compatible provider. LiteLLM is a Python proxy, useful only if the user runs it locally. The extension can talk to it as just another OpenAI-compatible base URL.
- Calling provider APIs directly from an extension page works when `host_permissions` include the API host. Prefer this over a backend, so keys stay local (see §5 for key storage).
- **Capability tiers** (detect them at config time with a probe call):
  - T1: native tools plus vision. Give the AX snapshot with refs, plus an optional set-of-marks screenshot.
  - T2: native tools, no vision. Text-only AX snapshot.
  - T3: no tools. A strict JSON action grammar in the prompt, parsed with a tolerant repair step. A small action set (click/type/scroll/navigate/done) and one action per turn.
- **Token budgeting**: cap snapshot output (e.g., 4–8k tokens for small local models). Filter to interactive and visible nodes in the viewport, truncate long text, collapse repeated list items ("…and 40 more rows"), and send diffs between steps. Use `depth` and `target` scoping like Playwright's `browser_snapshot`.

### Gaps
- I did not fetch current docs for LM Studio, LiteLLM, the AI SDK major version, or vision support on Ollama's OpenAI-compatible endpoint.
- I found no authoritative cross-provider benchmark of weak-model browser-agent accuracy by perception mode for Dec 2026.

---

## 4. Page perception: AX tree with refs, DOM distillation, vision, hybrid; iframes and shadow DOM

### Takeaway
The de facto standard (Playwright MCP) is an accessibility-tree snapshot with short stable refs (e.g., `e12`) that the model passes back to action tools. Vision and coordinate clicking are an opt-in fallback for elements the AX tree doesn't expose. browser-use uses a distilled DOM with numeric indices for visible interactive elements. Cross-origin iframes need per-OOPIF CDP sessions (flat sessions, Chrome 125+). browser-use still treats this as experimental and off by default.

### Cited Findings
- Playwright MCP "Uses Playwright's accessibility tree, not pixel-based input". `browser_snapshot` is "better than screenshot". Actions take an "Exact target element reference from the page snapshot". Coordinate tools (`browser_mouse_click_xy` etc.) are "opt-in via --caps=vision", for "elements not exposed in the accessibility snapshot". Token controls include `--snapshot-mode full|none`, `--snapshot-boxes`, `--image-responses omit`, `browser_find` ("cheaper than capturing the whole snapshot"), and snapshot `depth` and `target` params — [playwright-mcp README](https://github.com/microsoft/playwright-mcp)
- browser-use's `DomService` has a `cross_origin_iframes` option that defaults to off and is marked experimental. iframe limits are configurable (`max_iframes` defaults to 100, `max_iframe_depth` to 5) — [tessl browser-use DOM docs](https://tessl.io/registry/tessl/pypi-browser-use/0.7.0/files/docs/dom-processing.md), [mirrored service.py](https://glama.ai/mcp/servers/@dsouza-anush/browser-use-heroku/blob/430d35aa1e00a656b3bcf1f2292d05e41a40f657/browser_use/dom/service.py) (mirrors, not canonical repo)
- A Rust port's notes describe the same pattern: indices go only to visible, interactive elements, and a selector map links numeric index → selector — [browser-use crate 0.2.2 notes](https://docs.rs/crate/browser-use/0.2.2/source/CODEBUDDY.md)
- Cross-origin content can't be captured from the main frame. HyperAgent fetches OOPIF data through a separate CDP session — [HyperAgent docs](https://docsearch.algolia.com/mcp/docs/repo/hyperbrowserai/hyperagent). In an extension this maps to `Target.setAutoAttach({flatten:true})`, which is non-recursive — [chrome.debugger docs](https://developer.chrome.com/docs/extensions/reference/api/debugger)
- An emerging alternative is **WebMCP** (`navigator.modelContext`). Sites register tools imperatively in JS or declaratively via form attributes. A Chrome origin trial covers **M149–M156** (approved 2026-05-18), with a new WebMCP CDP domain to list and invoke tools. The proposal itself flags indirect prompt-injection risk — [blink-dev Intent to Experiment: WebMCP](https://groups.google.com/a/chromium.org/g/blink-dev/c/gmYffo5WOE8)

### Inferences
- **Recommended hybrid**:
  1. Primary: an AX tree from `Accessibility.getFullAXTree` per frame session, or a content-script walker. Assign refs keyed to `backendDOMNodeId`, and re-resolve them on each action. A ref is "stable" only within a snapshot generation, so return a "stale ref" error that forces a re-snapshot.
  2. Supplement: `DOMSnapshot.captureSnapshot` (layout bounds, paint order) for visibility and occlusion filtering and for bounding boxes.
  3. Vision: a screenshot with set-of-marks numbered overlays drawn from the same refs, for vision models and canvas-heavy pages.
  4. Text-only mode for non-vision models.
  5. When a page exposes WebMCP tools, prefer them over UI automation, but treat their descriptions as untrusted.
- **Shadow DOM**: CDP `DOM.getDocument({pierce:true})` and the AX tree traverse open shadow roots. Closed shadow roots are reachable via CDP but not via content scripts. This is a reason to keep the CDP path (based on general CDP knowledge, not re-verified this session).
- Click execution: prefer resolving ref→box center→`Input.dispatchMouseEvent` (trusted events), and fall back to `DOM.focus` plus `Input.insertText` for typing. Scroll the element into view first (`DOM.scrollIntoViewIfNeeded`).

### Gaps
- I did not read the canonical browser-use repository's current serializer (shadow DOM handling, paint-order filtering) or Playwright's `ariaSnapshot` ref-generation code. The findings above come from mirrors and the README.
- I found no quantitative comparison of AX-tree vs DOM vs vision token costs and success rates with Dec 2026 dates.

---

## 5. Security: prompt injection, localhost bridge, credentials, store policy, enterprise

### Takeaway
Prompt injection is unsolved. Even Anthropic's best Chrome agent results leave about 1–2% attack success under adaptive attack, and a simpler mitigated configuration sits at 11.2%. So layer the defences: per-site permissions, confirmations for high-risk actions, blocking sensitive categories, trusted and untrusted separation, cutting a leg of the "lethal trifecta", and (for high-assurance flows) a CaMeL-style plan/data split. A localhost bridge must validate Origin and Host, bind to 127.0.0.1 and require a token. Chrome 136's CDP-port restriction exists precisely because local debugging was used for cookie theft.

### Cited Findings
- **Claude for Chrome defences** — [Claude blog: Piloting Claude in Chrome](https://claude.com/blog/claude-for-chrome):
  - Site-level permissions that the user can grant or revoke.
  - Confirmation before high-risk actions, with some safeguards kept even in autonomous mode.
  - Blocked high-risk categories: "financial services, adult content, and pirated content".
  - Improved system prompts for sensitive data.
  - Classifiers "to detect suspicious instruction patterns and unusual data access requests".
  - Admin site allowlists and blocklists for Team and Enterprise (Dec 18, 2025).
  - Red-team vectors included hidden DOM form fields, URL text and tab titles.
  - Attack success rate: 23.6% with no mitigations, reduced to 11.2% with autonomous-mode mitigations (123 cases, 29 scenarios). A browser-specific challenge set went from 35.7% to 0%.
- Nov 2025 numbers with improved safeguards under an adaptive Best-of-N attacker: Opus 4.5 at about 1.4% (8.0% without), Sonnet 4.5 at 1.9%, Haiku 4.5 at 2.4%. Anthropic says a 1% ASR "still represents meaningful risk" — [Anthropic: prompt injection defenses](https://www.anthropic.com/research/prompt-injection-defenses)
- **Lethal trifecta**: private data + untrusted content + external communication. Remove one leg, and exfiltration is the easiest to cut — [Simon Willison, Jun 2025](https://simonwillison.net/2025/jun/16/the-lethal-trifecta/), [Willison, Sep 2025](https://simonwillison.net/2025/Sep/26/). The "Agents Rule of Two" (at most two of the three per session, or human approval) — [CSO Online](https://www.csoonline.com/article/4184681)
- **CaMeL** (Google DeepMind): a Privileged LLM plans from the trusted user query, and a Quarantined LLM parses untrusted data **without tool access**. A custom interpreter enforces capability and data-flow policies on tool calls. On AgentDojo it solved 77% of tasks with provable security vs 84% undefended (v2; v1 reported 67%) — [arXiv 2503.18813](https://arxiv.org/abs/2503.18813), [Willison on CaMeL](https://simonwillison.net/2025/Apr/11/camel/). A 2026 multi-agent evaluation found CaMeL substantially outperforms tool filtering, spotlighting and prompt sandwiching at a modest utility cost — [arXiv 2610.05640](https://arxiv.org/pdf/2610.05640)
- **Localhost bridge**: the MCP spec requires Origin validation (403) against DNS rebinding, and recommends binding to 127.0.0.1 and authenticating — [MCP transports](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports). Playwright MCP adds `--allowed-hosts` against DNS rebinding — [playwright-mcp README](https://github.com/microsoft/playwright-mcp). Chrome 142+ LNA prompts when public sites reach loopback, including WebSockets — [Chrome LNA blog](https://developer.chrome.com/blog/local-network-access)
- **Native messaging** has origin pinning built in: `allowed_origins` takes exact extension IDs with no wildcards, and Chrome passes the caller origin as argv[1]. Content-script messages must be validated (`sender.origin`/`sender.url`) before relaying to a native host — [Native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)
- **Cookie theft context**: Chrome 136 blocked remote debugging of the default profile because attackers used it to steal cookies after App-Bound Encryption shipped — [Chrome blog](https://developer.chrome.com/blog/remote-debugging-port). An extension holding `debugger` plus a local bridge is functionally an equivalent capability, so it must be protected to the same standard.
- **Store policy**: the remote-logic ban, and the Debugger API exemption that is limited to code covered by that API — [CWS MV3 requirements](https://developer.chrome.com/docs/webstore/program-policies/mv3-requirements)
- **Enterprise**: `ExtensionsSettings` `runtime_blocked_hosts` blocks debugger attach and scripting on matching hosts, and detaches on navigation to them — [chrome.debugger docs](https://developer.chrome.com/docs/extensions/reference/api/debugger). Managed devices can control LNA permissions — [UIC KB](https://help.uillinois.edu/TDClient/37/uic/KB/ArticleDet?ID=2993)
- **Ollama wildcard risk**: `OLLAMA_ORIGINS='*'` exposes the local model API to any website — [objectgraph](https://objectgraph.com/blog/ollama-cors/)

### Inferences
- **Bridge hardening checklist**:
  1. Bind 127.0.0.1 only. Never 0.0.0.0.
  2. Reject any request whose `Host` isn't `127.0.0.1:<port>`/`localhost:<port>` (DNS rebinding).
  3. Reject any `Origin` other than the extension's exact `chrome-extension://<id>` (for the WS) or absent (CLI and harness clients).
  4. Use a random 256-bit token generated at install and stored in a 0600 file in the user's config dir. The extension gets it once through native messaging or a user paste. Require it as a bearer header (HTTP) or a first-message auth (WS, since browsers can't set WS headers).
  5. Use per-harness tokens so leases are attributable.
  6. Prefer a Unix socket or named pipe for daemon↔shim traffic.
  7. Never expose raw `Runtime.evaluate` to harnesses without a capability flag, because it is RCE-equivalent in the page's origin.
- **Prompt-injection controls for both agent modes**:
  - (a) Wrap all page-derived text in explicit untrusted delimiters and tell the model it is data.
  - (b) Use a per-origin allowlist for actions, read-only by default for new origins.
  - (c) Require confirmation for submits, purchases, sends, credential fields, downloads, uploads, permission prompts and cross-origin navigation started by page content.
  - (d) Use an egress guard: block navigations or URLs carrying data derived from other origins (to cut the exfiltration leg), and flag URLs containing long encoded query strings.
  - (e) Run an optional classifier pass on snapshots for injected instructions.
  - (f) Offer a "plan-locked" mode (CaMeL-like) where the plan is fixed from the user's prompt and page content can only fill typed slots.
  - (g) Show the visible tab-group ownership and a global kill switch.
  - External harnesses bring their own LLM, so the bridge **cannot** sanitize their reasoning. Enforce policy at the tool layer (origin allowlist per lease, confirmation hooks surfaced in the side panel).
- **Credentials**: never send passwords or cookies to the model. Fill credential fields from a user-confirmed action rather than model-generated text. Store provider API keys in `chrome.storage.local` (unencrypted on disk) or, better, keep them in the native daemon or OS keychain and proxy LLM calls through it. Never use `storage.sync`.
- **CWS listing risk**: `debugger` + `nativeMessaging` + `<all_urls>` attracts heavy review. Justify each permission. Ship all agent logic in the package, and keep server-supplied prompts and config as data, not executable plans, so the "remote command interpreter" clause isn't triggered. Note the policy tension: a harness sending commands over the bridge is arguably "commands fetched from a remote source". The Debugger API exemption and the local, user-initiated nature are the defensible framing, but this is a review risk, not a certainty.

### Gaps
- I didn't fetch the exact current CWS policy text on "Limited Use", single-purpose, or remote-control/automation extensions. I found no official CWS statement specifically on extensions controlled by external AI agents.
- I didn't verify OWASP LLM Top 10 (2025) wording for LLM01 Prompt Injection and Excessive Agency, or OpenAI's Atlas/Operator safety posts this session.
- I found no published ASR numbers for open-weight or small local models as browser agents. Assume they are much more vulnerable than frontier models, an unverified inference.
- Whether an enterprise policy can block the `debugger` permission specifically (vs blocking whole extensions via `ExtensionInstallBlocklist`/`ExtensionSettings`) was not verified.
