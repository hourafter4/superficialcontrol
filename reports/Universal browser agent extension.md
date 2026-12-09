# Rebuilding Claude in Chrome for any harness

Claude in Chrome is a Manifest V3 (MV3) extension that does most of its work in the browser. As of the last public teardown, the agent loop, the permission gate and the tool executor all ran inside the extension. It drives pages through `chrome.debugger` (the Chrome DevTools Protocol, CDP). It describes each page to the model mainly as an accessibility-tree text snapshot with stable `ref_N` handles, and uses screenshots as a fallback. Claude Code reaches it through a Chrome native-messaging host plus a cloud relay that is tied to the user's claude.ai account. None of that design is specific to Claude. Anthropic has since published the same tool vocabulary as a client-side, executor-implemented API toolset (`browser_toolset_20260801`), which gives any competitor a ready-made, documented tool contract. The open-source field has two kinds of product that rarely meet. Some extensions are agents with their own LLM where you bring your own model (Nanobrowser, page-agent). Others are bridges with no LLM inside that let an external agent drive your browser (Browser MCP, Playwright's extension, chrome-use). **No widely adopted product is a stock Chrome extension that offers both a bring-your-own-model side panel and a first-class endpoint any harness can attach to, with Claude-grade safety layers.** The opening exists, but bare tool exposure is already commoditised, and a Show HN with exactly this pitch drew 4 points. Our recommendation is one MV3 extension, one per-user local daemon reached over native messaging, a thin stdio MCP shim plus a CLI for every harness, and a tool contract that copies Anthropic's published names. The product should compete on safety, cross-harness polish and honest per-model measurement rather than on raw automation.

## Claude in Chrome runs its agent loop inside the browser

The product moved quickly from pilot to general availability (GA). Anthropic announced a **1,000-user Max-only research preview on Aug 25, 2025**. It opened to all Max users on Nov 24, 2025, and to Pro, Team and Enterprise (along with the Claude Code integration) on Dec 18, 2025 ([Claude blog](https://claude.com/blog/claude-for-chrome)). It reached **GA on every paid plan on Aug 26, 2026** ([GA blog](https://claude.com/blog/claude-in-chrome-generally-available)). By December 2026 the side panel runs as a "Cowork session" with skills, plugins, connectors, synced history, tab groups, saved shortcuts, scheduled tasks and background workflows. Claude Desktop also ships a built-in browser that new users get by default ([claude.com/claude-in-chrome](https://claude.com/claude-in-chrome); [help center](https://support.claude.com/en/articles/12012173-get-started-with-claude-in-chrome)). The extension has drifted from "a Chrome agent" toward "Chrome as one place where the Claude agent can act", and Anthropic is hedging with its own browser.

The only detailed look inside comes from a **single third-party source-code teardown of v1.0.56 (March 2026)** ([sshh12 gist](https://gist.github.com/sshh12/e352c053627ccbe1636781f73d6d715b)). It describes a React MV3 side-panel extension. The extension runs the Anthropic JS SDK in the browser with `dangerouslyAllowBrowser: true` and authenticates with OAuth PKCE (scopes `user:profile user:inference`). It controls tabs with **`chrome.debugger` attached at CDP 1.3**, plus `chrome.scripting` injections. The system prompt comes from a server config key (`chrome_ext_system_prompt`), with tab context and "domain skills" appended. In that build the default model was `claude-sonnet-4-5-20250929`, streamed with `max_tokens: 10000`. Every `tool_use` passes a permission check before it executes, and tab changes are re-injected into the conversation as a `<system-reminder>`.

The teardown also describes a "quick mode". There the model gets no tools and instead emits a compact single-letter command language (`C x y` to click, `N url` to navigate), terminated by `\n<<END>>`, and the extension takes a screenshot after each batch. Message compaction starts around 25 MB by replacing old base64 images with placeholders. Workflow recording uses rrweb plus Haiku-generated step descriptions. Two native-messaging host names appear in the bundle: `com.anthropic.claude_browser_extension` for Desktop and `com.anthropic.claude_code_browser_extension` for Claude Code ([sshh12 gist](https://gist.github.com/sshh12/e352c053627ccbe1636781f73d6d715b)).

**No teardown of a late-2026 build (≥1.0.100) exists in the notes.** So it is unconfirmed whether the Cowork side panel still runs the loop in the extension or partly on Anthropic's servers. The default model and the system prompt text are also unknown.

The extension asks for broad Chrome permissions: `sidePanel, storage, scripting, debugger, tabGroups, tabs, alarms, notifications, system.display, webNavigation, declarativeNetRequestWithHostAccess, offscreen, nativeMessaging, downloads, unlimitedStorage` ([help center](https://support.claude.com/en/articles/12012173-get-started-with-claude-in-chrome)). Officially it supports "Google Chrome only". The Claude Code docs nonetheless say the bridge works with Edge and auto-detects Brave, Arc, Vivaldi and Opera ([Claude Code docs](https://code.claude.com/docs/en/chrome)). In practice, then, it is Chromium-wide, with Chrome as the only officially supported browser.

For anyone copying the design, the important point is that the classic architecture is a **thick client**. Only inference, the system prompt, domain classification and (later) the safety classifiers live on Anthropic's servers. A model-agnostic clone mostly needs to replace one SDK call.

## Thirty-one tools, one accessibility tree and stable refs

### The tool set became a public API spec

The v1.0.56 teardown counts **21 extension tools**:

- page tools: `computer`, `navigate`, `read_page`, `find`, `form_input`, `get_page_text`, `javascript_tool`
- tab tools: `tabs_context`/`tabs_create` and their `_mcp` variants
- diagnostics: `read_console_messages`, `read_network_requests`
- files and media: `upload_image`, `file_upload`, `gif_creator`
- other: `resize_window`, plus product tools such as `update_plan` (plan approval) and `turn_answer_start` (final-answer marker)

`find` is itself a nested Sonnet call capped at 800 tokens that returns up to 20 matches ([sshh12 gist](https://gist.github.com/sshh12/e352c053627ccbe1636781f73d6d715b)). Claude Code's `claude-in-chrome` MCP server adds `browser_batch`, `tabs_close_mcp`, `switch_browser`, `list_connected_browsers` and `select_browser` ([Claude Code docs](https://code.claude.com/docs/en/chrome); tool names corroborated by local inspection of the Claude Code 2.1.332 binary's strings).

In 2026 Anthropic turned that vocabulary into **`browser_toolset_20260801`, a client-side toolset with 31 documented members**. It is available on the Claude API, Bedrock, Google Cloud and Foundry ([Platform docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/browser-use-tool)). The members are:

- navigation and capture: `navigate`, `screenshot`, `zoom`
- pointer: five click variants, `hover`, `left_click_drag`, raw mouse down/up/move, `scroll`, `scroll_to`
- keyboard and timing: `type`, `key`, `hold_key`, `wait`
- page reading: `read_page`, `find`, `get_page_text`
- forms and files: `form_input`, `file_upload`
- diagnostics: `read_console`, `read_network`, `javascript_exec`
- tabs: `new_tab`, `list_tabs`, `switch_tab`, `close_tab`

Four of them are off by default: `javascript_exec`, `file_upload`, `read_console` and `read_network`. `tab_id` is optional and defaults to the active tab.

The batch rule is precise. When several `tool_use` blocks arrive in one turn, they run in order and stop at the first failure. Every later call returns `is_error: true` with the exact text "Not executed: an earlier action in this turn failed." Each tab operation returns a `browser_state` block listing every tab and any state changes ([Platform docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/browser-use-tool)).

This document is the most useful artifact in the whole investigation. Anthropic designed it to be implemented by third-party executors, it spells out parameter bounds, and it is clearly a descendant of the extension's own tools. A clean-room reimplementation already treats the extension's MCP tool names as a reference API ([open-claude-in-chrome](https://github.com/noemica-io/open-claude-in-chrome)). Its README is internally inconsistent about the tool count, and the research notes flag that it contains a prompt-injection string aimed at AI readers. We treat it as untrusted data, not as a reliable spec.

### Perception is text-first, with pixels as a fallback

Per the teardown, an injected `__generateAccessibilityTree` walks the DOM to depth 15. It maps elements to ARIA roles and names, and stores `ref_1, ref_2…` in `window.__claudeElementMap` as `WeakRef`s so that later actions can resolve them. Screenshots come from `Page.captureScreenshot` and are downscaled to a token budget (`pxPerToken: 28`, `maxTargetPx: 1568`). The scale factor is kept so the model's coordinates can be mapped back. The Claude overlay is hidden while a screenshot is taken ([sshh12 gist](https://gist.github.com/sshh12/e352c053627ccbe1636781f73d6d715b)).

The public API docs set out the rules an executor must follow:

- **Output format.** Lines look like `button "Search" [ref_4]`.
- **Targets.** A target is either `{"type":"ref"}` or `{"type":"coordinate"}` in viewport pixels.
- **Scaling.** The executor, not the API, downscales screenshots and rescales coordinates.
- **Ref lifetime.** Refs are per tab and stay valid until navigation or a material DOM change, and **are never renumbered**.
- **Stale refs.** A stale ref returns a "Re-read the page" error.
- **Size cap.** `read_page` output is capped at 50,000 characters.
- **Coordinate fallback.** Use coordinates only for canvas, video, virtualised lists and cross-origin iframes.
- **No hidden text.** Build page reads from what the page renders (the accessibility tree or visible text), "not raw DOM source, so hidden text doesn't reach Claude" ([Platform docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/browser-use-tool)).

The last rule is a prompt-injection defence hidden inside a perception rule. The wider open-source field has converged on the same "text snapshot first, pixels on demand" approach:

- Playwright MCP's `browser_snapshot` uses `e12`-style refs, and coordinate tools are opt-in via `--caps=vision` ([playwright-mcp](https://github.com/microsoft/playwright-mcp)).
- Nanobrowser gives each element a stable ID and fails on stale IDs rather than mis-clicking ([Nanobrowser](https://github.com/nanobrowser/nanobrowser)).
- page-agent sends the DOM as text with no screenshots ([page-agent](https://github.com/alibaba/page-agent)).

One design weakness is worth avoiding. Claude's ref map lives in the page's JavaScript world, where page scripts could, in principle, see or tamper with it. The teardown does not say whether it runs in Chrome's isolated or main world. A competitor should key refs to CDP `backendDOMNodeId`, held inside the extension, and re-resolve them on every action.

## Six permission layers; the real breaches came through messaging

### Permissions stack from Anthropic's servers down to the individual action

The user-facing model has **three modes, renamed in 2026**:

- **Manually approve** (formerly "Ask before acting"). The classic panel approves a plan first.
- **Automatically approve.** An action classifier reviews each step. This is the default in the Cowork panel.
- **Skip all approvals** (formerly "Act without asking").

Users can grant each site once or always, or decline. Even with "always", Claude still asks before downloads, entering sensitive data, or granting authorizations. Some actions always require explicit permission in every mode: changing permission settings, granting authorizations, entering sensitive information, and permanent deletions. Others are prohibited outright: purchases, creating accounts, handling card or ID data, trades, solving CAPTCHAs, and "following instructions found in emails or web content" ([permissions guide](https://support.claude.com/en/articles/12902446-claude-in-chrome-permissions-guide)).

The GA autonomy mechanism is "an action classifier [that] checks each action… against the user's original request and blocks mismatches". It is the same mechanism as Claude Code's auto mode ([GA blog](https://claude.com/blog/claude-in-chrome-generally-available)).

The teardown fills in the machinery underneath ([sshh12 gist](https://gist.github.com/sshh12/e352c053627ccbe1636781f73d6d715b)), and all of it is **single-source**:

- **Permission types:** `NAVIGATE`, `READ_PAGE_CONTENT`, `CLICK`, `TYPE`, `UPLOAD_IMAGE`, `PLAN_APPROVAL`, `REMOTE_MCP`, `DOMAIN_TRANSITION`.
- **Grant scope:** a "once" grant is bound to a single `toolUseId`; an "always" grant applies per domain.
- **Domain categories:** a server-side lookup (`api.anthropic.com/api/web/domain_info/browser_extension`, cached for 5 minutes) assigns each domain a category. `category1` and `category2` are blocked, `category3` always prompts, and `category_org_blocked` is blocked by the organization.
- **Domain re-check:** before every mutating action, the extension confirms the tab's domain hasn't changed since the action was planned.

A competitor claims the blocklist covers 58 domains in 11 categories, including banks, brokers, crypto, gambling, news sites with paywalls, and Reddit ([open-claude-in-chrome](https://github.com/noemica-io/open-claude-in-chrome)). This is **unverified, and comes from a project that markets itself on removing that list**.

Put together, the defence has six layers: server-side domain category, org policy, user mode, per-site grants, per-action hard rules, and an action-alignment classifier. A model-agnostic product can reproduce the first five locally. The sixth needs a classifier model of its own.

### Prompt-injection rates have fallen, but the benchmarks keep changing

Anthropic's published attack-success rates (ASR, the share of attacks that work) fell steeply, but each figure comes from a different evaluation and they cannot be compared directly:

| Date | Evaluation | Result | Source |
|---|---|---|---|
| Aug 2025 pilot | 123 cases across 29 scenarios | **23.6% with no mitigations, 11.2% with them**; a browser-specific challenge set fell from 35.7% to 0% | [Claude blog](https://claude.com/blog/claude-for-chrome) |
| Nov 2025 | Adaptive Best-of-N attacker, 100 attempts per environment | Opus 4.5 fell from 8.0% to **1.4%**; Sonnet 4.5 1.9%; Haiku 4.5 2.4% | [Anthropic research](https://www.anthropic.com/research/prompt-injection-defenses) |
| GA, Aug 2026 | Old eval retired as saturated; new, harder eval | Before safeguards: Opus 4.5 17.6%, Opus 5 3.8%. **With probes plus the classifier: 0% for Sonnet 5, Opus 5 and Mythos 5; 0.3% for Fable 5** | [GA blog](https://claude.com/blog/claude-in-chrome-generally-available) |

Anthropic names four layers of defence:

1. RL training on injected content.
2. Classifiers, or "probes", that scan all untrusted content entering the context and add a warning when they fire.
3. The action classifier.
4. Human red teaming.

Anthropic itself says "a 1% attack success rate… still represents meaningful risk" ([Anthropic research](https://www.anthropic.com/research/prompt-injection-defenses)). Simon Willison called 11.2% "a catastrophic failure rate" and doubts the concept "can be built safely" ([simonwillison.net](https://simonwillison.net/2025/Aug/26/piloting-claude-for-chrome/)). A third-party measurement puts Opus 4.5 at 4.7% on a single attempt, rising to 63% at 100 attempts. That figure comes from an unverified secondary summary ([aitoolsreview](https://aitoolsreview.co.uk/insights/claude-in-chrome)).

The lesson for a model-agnostic product is uncomfortable. The RL robustness layer cannot be transferred: it lives in Anthropic's model weights. Any non-hardened model plugged into our extension should be assumed **more** vulnerable than these figures. No published injection-success numbers exist for open-weight or small local models.

### The serious exploits went through the extension's messaging channel

The worst real-world failures were not cases of the model being talked into misbehaving. They came through the extension's **`externally_connectable` channel**, which lets pages on claude.ai send the extension prompts directly:

- **ShadowPrompt.** The extension trusted any `*.claude.ai` subdomain. A DOM-XSS bug in an Arkose CAPTCHA component on `a-cdn.claude.ai` let any web page inject prompts with **zero clicks**. Version 1.0.41 fixed it by matching the exact origin ([CSA](https://labs.cloudsecurityalliance.org/research/csa-research-note-shadowprompt-xss-prompt-injection-hosted-a/); [The Hacker News](https://thehackernews.com/2026/03/claude-extension-flaw-enabled-zero.html)).
- **ClaudeBleed (LayerX, May 2026).** Any zero-permission extension that injected script into claude.ai could drive Claude, because the extension trusted the page origin rather than the execution context ([CSO Online](https://www.csoonline.com/article/4168867/claude-in-chrome-is-taking-orders-from-the-wrong-extensions.html)).
- **Manifold's follow-up (July 2026).** Anthropic's mitigation, a fixed list of pre-approved tasks, did not verify that a real user clicked. A URL parameter could also open the side panel straight into no-confirmation mode. Manifold said the issue was **unfixed through 1.0.80** ([SecurityWeek](https://www.securityweek.com/unpatched-claude-for-chrome-flaw-lets-extensions-read-gmail-calendar/); [Malwarebytes](https://www.malwarebytes.com/blog/news/2026/07/claude-for-chrome-flaw-could-let-rogue-extensions-access-your-gmail)).

The notes find no confirmation that it was fixed after July, and these accounts rest on press coverage rather than the researchers' primary write-ups. The operational limits are documented ([Claude Code docs](https://code.claude.com/docs/en/chrome)):

- JavaScript alert, confirm and prompt dialogs block the debugger.
- The MV3 service worker goes idle and drops connections ("Receiving end does not exist").
- The agent hands logins and CAPTCHAs back to the user.
- GIF recordings capture logged-in account details.

## Claude Code connects through a local native host and a cloud relay

### Claude's local path and cloud path

Claude Code registers a native-messaging host, `com.anthropic.claude_code_browser_extension`, in each browser's `NativeMessagingHosts` directory (registry keys on Windows). Chrome reads that manifest only at startup, so the first install needs a browser restart. The integration needs extension v1.0.36 or later and a direct Anthropic plan signed in with `/login`. **API-key, Bedrock, Vertex and Foundry users cannot use it, and it is off under zero data retention** ([Claude Code docs](https://code.claude.com/docs/en/chrome)).

The model sees an MCP server named `claude-in-chrome`, so tools appear as `mcp__claude-in-chrome__<tool>`. Tabs opened during a session are gathered into a Chrome tab group tied to that session, and `/clear` closes the group. If several browsers are connected, `/chrome` lets the user pick one. One security rule stands out: a project's `.claude/settings.json` cannot switch the integration on, because "a repository you check out must not be able to connect Claude to your browser" ([Claude Code docs](https://code.claude.com/docs/en/chrome)).

The wiring below the docs comes from **inspecting strings in the local Claude Code 2.1.332 binary**. These are inferences, not documented behaviour:

- **Launch.** Chrome starts a generated `#!/bin/sh` wrapper that runs `claude --chrome-native-host`.
- **Local socket.** The host listens on a per-process Unix socket at `/tmp/claude-mcp-browser-bridge-<user>/<pid>.sock`, or `\\.\pipe\claude-mcp-browser-bridge-<user>` on Windows.
- **Discovery.** The `claude-in-chrome` MCP server lists every `*.sock` file to find all connected browsers.
- **Cloud relay.** A separate client connects to `wss://bridge.claudeusercontent.com/devices/mcp` using the claude.ai OAuth token. A `ws://localhost:8765` endpoint exists for development.

The docs confirm the relay indirectly. They list two causes of connection failures: the extension being "signed in to a different claude.ai account or organization", and an IP allowlist blocking `bridge.claudeusercontent.com` ([Claude Code docs](https://code.claude.com/docs/en/chrome)). The relay explains how remote and cloud sessions can drive a local browser. It also explains why file uploads send file contents rather than paths. Several details are unknown: how the local and cloud paths are prioritised, the socket framing, and where the wrapper script lives.

### Four other ways to attach, compared

OpenAI's Codex extension uses the same native-messaging family as Claude Code, with tighter local checks. Local inspection of the installed plugin (v26.527, proprietary) shows:

- **Host.** The manifest `com.openai.codexextension` points at a ~1.1 MB Rust `extension-host`. It speaks length-prefixed JSON-RPC 2.0 to Chrome.
- **Local pipe.** The host serves `/tmp/codex-browser-use` or a Windows named pipe.
- **Peer checks.** Strings in the binary suggest it checks the connecting process's macOS audit token and process ancestry, and keeps an allowlist of SHA-256 hashes of trusted client builds.
- **Client.** The pipe is only reachable from Codex's privileged `node_repl` runtime.
- **Tools.** The model gets a `control-chrome` skill plus raw CDP (`executeCdp`) inside a session-scoped remote-call interface that carries a `session_id` and `turn_id` on every request. There is no MCP tool list.

The public docs add per-host approvals (once, this site, all sites, decline) ([learn.chatgpt.com](https://learn.chatgpt.com/docs/chrome-extension.md)).

The open-source bridges take the other route: the extension dials out to a loopback WebSocket.

- **Playwright MCP's `--extension` mode.** The MCP server listens on an ephemeral 127.0.0.1 port and opens a `connect.html?mcpRelayUrl=ws://127.0.0.1:<port>` page in the extension. The extension connects back and then serves flat-session CDP over `chrome.debugger`. The user approves the connection, or a token skips approval. Each client gets its own tab group, and a tab belongs to one client at a time. Cookie- and permission-mutating CDP methods are refused ([design.md](https://github.com/microsoft/playwright/blob/main/packages/extension/design.md); [README](https://github.com/microsoft/playwright/blob/main/packages/extension/README.md)).
- **Browser MCP.** It runs a per-user daemon on ports 9010–9012 that checks the Host header (against DNS rebinding), the Origin, and a token. Pairing uses a **signed challenge plus a six-digit code the user compares** in both places. It supports up to eight browsers ([BrowserMCP README](https://github.com/BrowserMCP/mcp/blob/main/packages/mcp/README.md)).
- **Chrome DevTools MCP `--autoConnect`.** It skips extensions entirely. It uses Chrome 144+'s `chrome://inspect` remote-debugging toggle and a consent dialog for each connection ([chrome-devtools-mcp docs](https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/docs/advanced-usage.md)). It cannot fall back to the classic port flag: since Chrome 136, `--remote-debugging-port` is ignored for the default profile, a change made to stop cookie theft ([Chrome blog](https://developer.chrome.com/blog/remote-debugging-port)).

| Approach | Who listens | How the caller is trusted | Keeps the MV3 worker alive | Install cost | Used by |
|---|---|---|---|---|---|
| Native messaging → local socket/pipe | Chrome-spawned host serves IPC | Chrome checks `allowed_origins` (exact extension ID); OS peer checks are optional | Yes, since Chrome 105 | Manifest per browser, plus a restart | Claude Code, Codex, chrome-use, open-claude-in-chrome |
| Loopback WebSocket | Daemon or MCP server; the extension dials out | Must be built: Origin + Host + token, ideally a pairing code | Yes, since Chrome 116 | None in Chrome | Playwright ext, Browser MCP |
| Cloud relay | Vendor server | Account login (OAuth) | n/a | Account required | Claude Code (`bridge.claudeusercontent.com`) |
| Chrome remote debugging (`--autoConnect`) | Chrome itself | Chrome consent dialog | n/a (no extension) | Toggle per profile | chrome-devtools-mcp |

Every extension-based design here shows Chrome's **"started debugging this browser" warning bar in every window** while `chrome.debugger` is attached. Clicking Cancel ends the session, and opening DevTools on the tab detaches it. The notes found no documented way to suppress the bar for tab targets ([chrome.debugger docs](https://developer.chrome.com/docs/extensions/reference/api/debugger)). Since Chrome 125, flat child sessions let one attach drive cross-origin iframes. Auto-attach does not recurse into nested frames, though. The service worker is killed after 30 seconds idle and when a `fetch()` response takes more than 30 seconds to arrive. An open native port (Chrome 105+), an open WebSocket (116+) or an active debugger session (118+) keeps it alive ([SW lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)). That 30-second fetch limit is why an in-extension LLM loop belongs in the side-panel page, not the service worker.

## The gap: a stock Chrome extension that is both agent and harness endpoint

The landscape falls into three groups:

- **In-browser agents where you bring your own model.** Nanobrowser (Apache-2.0, 14.5k stars) offers BYO models, tab groups for each task, ask and auto modes, and per-site allow/ask/block rules, but **no MCP server or API for outside harnesses** ([Nanobrowser](https://github.com/nanobrowser/nanobrowser)). page-agent has only a beta MCP server ([page-agent](https://github.com/alibaba/page-agent)).
- **Bridges with no LLM inside:** Playwright MCP, Browser MCP, chrome-devtools-mcp (62.6k stars), mcp-chrome (stale since January 2026), OpenCLI and Browser Use's extension-free Browser Harness ([browser-use.com](https://browser-use.com/claude-in-chrome)).
- **Forked or vendor browsers that let outside agents in.** BrowserOS is an AGPL Chromium fork with one-click MCP setup for Claude Code, Codex, Cursor, OpenCode and others ([BrowserOS README](https://raw.githubusercontent.com/browseros-ai/BrowserOS/main/README.md)). Opera Neon made its MCP Connector free in August 2026 ([Opera Neon](https://operaneon.com/news/your-ai-agents-can-use-opera-neon-free-of-charge)).

The closest match in architecture is **chrome-use** (Apache-2.0, 285 stars). It is a `chrome.debugger` extension, a CLI and an MCP stdio server joined by native messaging. Each session gets its own tab group. Its side panel runs Codex, Claude Code, OpenCode or Pi as the brain ([chrome-use](https://github.com/leeguooooo/chrome-use)). It already sketches the target product, but almost nobody uses it. "Yurei", pitched as "like Claude in Chrome but for any model and harness", drew **4 points and no comments** on Show HN ([ClawdBytes](https://clawdbytes.com/article/2026-09-07-show-hn-yurei-like-claude-in-chrome-but-for-any-model-and-harness)). The pitch alone does not sell.

The demand signals are real but scattered:

- the stars on CLI-style browser control (agent-browser at 55.9k, OpenCLI at 33k)
- BrowserOS's pivot to "the browser built for your agents"
- Opera giving its connector away free
- the lock-in complaints: Claude in Chrome needs a Claude subscription and `/login`, uses the same quota as chat and may burn it faster, and blocks a list of domains ([Claude support](https://support.claude.com/ko/articles/12902405-chrome에서-claude-문제-해결); [landscape notes via NoHacks](https://nohacks.co/blog/agentic-browser-landscape-2026))

The benchmarks set realistic expectations for "any model".

**Live-web leaderboards are saturated.** Online-Mind2Web and WebVoyager scores sit at 93–99%, mostly self-reported. Stagehand's results swung from 55% to 65% on the model pairing alone ([Steel leaderboard](https://leaderboard.steel.dev/results/); [Digital Applied](https://www.digitalapplied.com/blog/open-source-browser-computer-use-agents-2026)).

**Small local models collapse on web tasks:**

- Untuned Qwen-2.5-7B scores about 8% on WebArena ([arXiv 2506.03533](https://arxiv.org/pdf/2506.03533)).
- Qwen 3.5 9B scores 3.8% on WebArena-Pro ([arXiv 2611.17955](https://arxiv.org/pdf/2611.17955)).
- Gemma-4-31B scores 25% on web tasks ([arXiv 2604.00073](https://arxiv.org/pdf/2604.00073)).

**Large open-weight models are competitive.** DeepSeek v3.2 leads WebArena at 74.3% ([Steel leaderboard](https://leaderboard.steel.dev/results/)). "Local model" support is a privacy feature, not a promise that local models will match frontier ones.

New platform features open new angles. WebMCP, which lets sites register structured tools for agents, is in a Chrome origin trial from Chrome 149, and **Chrome extensions can query and execute WebMCP tools via content scripts** ([Chrome docs: WebMCP](https://developer.chrome.com/docs/ai/webmcp)). Chrome's Prompt API (its built-in on-device model) is stable since Chrome 148, which gives a zero-config on-device model for classification ([Chrome I/O 2026](https://developer.chrome.com/blog/chrome-at-io26)).

## Proposal: one extension, one daemon, one tool contract

What follows is our recommendation. Each choice is tied to the evidence above.

### Four components with clear roles

**1. The extension (MV3, Chrome/Edge/Brave/Arc/Vivaldi/Opera).**

- **Service worker.** Holds exactly two long-lived things: the bridge port to the daemon, and the `chrome.debugger` sessions. Both keep the worker alive (Chrome 105/118).
- **Tool executor.** Implements the tool contract below. It owns the ref table, keyed by `backendDOMNodeId` inside the extension, never in the page's JavaScript world. It does screenshot scaling, batch semantics and a serialised CDP queue per tab.
- **Content-script path.** A fallback that needs no debugger, for read-only perception and simple clicks. It also covers WebMCP discovery and keeps the product working when the debugger is blocked. The debugger attaches lazily and detaches after idle, so the warning bar shows only while an agent is acting.
- **Side panel.** Hosts the built-in agent loop (an extension page, not the worker, because of the 30-second fetch rule). It is also the **single approval surface for every client, including external harnesses**.

**2. The local daemon, `browserd`.** One per user, shipped as a single static binary. We would pick Go for development speed; Codex's 1.1 MB Rust host shows Rust works equally well.

- It owns browser registration (up to N browsers or profiles), leases, the policy engine, the audit log and API-key storage in the OS keychain.
- It can proxy LLM calls so provider keys never sit in `chrome.storage.local`.
- The native-messaging host Chrome spawns is the same binary in `--native-host` mode. It either becomes the daemon (single-instance lockfile) or relays to the running daemon, because Chrome kills the host when the port closes.

**3. The harness shim.**

- `browserd mcp` is a stdio MCP server that each harness spawns (Claude Code, Codex CLI, Gemini CLI, Cursor, OpenCode, Hermes, Goose). It connects to the daemon over a Unix socket or named pipe.
- The daemon also serves **Streamable HTTP at `127.0.0.1:<port>/mcp`** for harnesses that prefer a URL.
- A **CLI (`browserctl`) and plain HTTP JSON** cover scripts and agents without MCP. Playwright's maintainers note that CLI workflows "are more token-efficient" than MCP ([playwright-mcp](https://github.com/microsoft/playwright-mcp)).
- **Caveat:** the notes did not re-verify each harness's MCP transport support as of December 2026, Hermes especially. Phase 1 must test every one.

**4. The side-panel agent.**

- Three provider adapters cover almost every model: OpenAI-compatible Chat Completions (OpenAI, OpenRouter, Groq, DeepSeek, vLLM, LM Studio, Ollama `/v1`, LiteLLM), Anthropic Messages, and Gemini.
- A probe call at configuration time sets capability flags.
- A second "harness-as-brain" mode (the chrome-use pattern) lets the panel start a local CLI agent through the daemon and stream its turns. Users who already pay for Claude Code or Codex can then use them from the panel.

### Native messaging first, loopback WebSocket only with pairing

**Extension ↔ daemon: native messaging is the default.**

- It is the only option where **Chrome itself enforces caller identity** (`allowed_origins`, exact extension IDs, no wildcards).
- It opens no listening port that a web page or other process could probe.
- It keeps the worker alive.
- Anthropic, OpenAI, chrome-use and open-claude-in-chrome all converged on it.

The costs are known and manageable:

- **Browser coverage.** The installer must write manifests for all seven Chromium browsers, as Claude Code does. Codex's installer covers only three.
- **First-install restart.** Chrome reads host manifests only at startup.
- **Message-size cap.** Chrome limits host→extension messages to **1 MB** (extension→host allows 64 MiB) ([native messaging docs](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)), so uploads and injected payloads must be chunked.

**The fallback is a loopback WebSocket, and only with Browser MCP-grade pairing:** Host and Origin checks plus a signed challenge and a six-digit code compared on both sides. It is for zero-install trials and browsers without a manifest. Whether Chrome 142+'s Local Network Access prompts (Chrome's permission gate for pages reaching local addresses) apply to WebSocket connections from an extension's service worker is **untested**. Measure that in Phase 0.

**Daemon ↔ shim: a Unix socket in a per-user 0700 directory** (not world-listable `/tmp`, unlike both Anthropic and OpenAI), or a Windows named pipe with an ACL. The daemon checks the peer's UID. One codec everywhere: 32-bit length-prefixed JSON-RPC 2.0, the same framing as native messaging.

**MCP versions:** support both the 2025-11-25 `initialize` handshake and the stateless 2026-07-28 `server/discover`. The 2026 revision **removed protocol sessions** and tells servers to use "explicit, server-minted handles passed as ordinary tool arguments" ([MCP changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog.md)). The lease design below fits that exactly.

**No cloud relay in the MVP.** Anthropic's `bridge.claudeusercontent.com` shows the value of driving the browser from remote sessions. It also brings an account system, a server to run, and a new attack surface. If added later, make it end-to-end encrypted, with a daemon-held key, so the relay cannot read the traffic.

### Tool contract: copy Anthropic's published names, add leases and WebMCP

Our recommendation is to **adopt `browser_toolset_20260801` member names, parameters, ref format, error strings and batch semantics as-is**, for three reasons:

- It is a documented, neutral, executor-implemented spec.
- Prompts and skills written for Claude carry over.
- Claude models are presumably tuned toward it. That last point is our inference, not something Anthropic states.

Where Claude Code's extension-era MCP names differ (`computer`, `javascript_tool`, `read_console_messages`, `tabs_context_mcp`), ship an optional "claude-in-chrome compatibility" profile of aliases rather than making them the default.

| Our tool | Anthropic API member | Claude in Chrome MCP name | Default | Notes |
|---|---|---|---|---|
| `session_open(task, origins?)` → `lease_id` | — | `tabs_context_mcp(createIfEmpty)` | on | Creates a named, coloured tab group; records the task string for the alignment classifier |
| `navigate` | `navigate` | `navigate` | on | http/https/back/forward/reload only |
| `read_page(filter, depth, ref)` | `read_page` | `read_page` | on | AX text, `ref_N`, 50k char cap, "interactive" filter for small models |
| `find(query)` | `find` | `find` | on | Cheap-model sub-call over the AX tree, ≤20 matches |
| `get_page_text` | `get_page_text` | `get_page_text` | on | Rendered text only |
| `screenshot`, `zoom` | same | `computer` actions | on | Executor-side downscale, consistent viewport frame |
| click variants, `hover`, `scroll`, `scroll_to`, `type`, `key`, `wait`, drag | same | `computer` actions | on | Trusted CDP input; domain re-check before every mutation |
| `form_input(target, value)` | `form_input` | `form_input` | on | Credential fields refused, routed to user/password manager |
| `new_tab`, `list_tabs`, `switch_tab`, `close_tab` | same | `tabs_create_mcp` / `tabs_close_mcp` | on | Scoped to the lease's tab group; return a `browser_state` block |
| `browser_batch` | implicit (multi tool_use) | `browser_batch` | on | Stop at first failure with the exact Anthropic error text |
| `list_browsers`, `select_browser` | — | `list_connected_browsers` / `select_browser` | on | Multi-browser and multi-profile |
| `file_upload`, `read_console`, `read_network` | same | `file_upload` / `read_console_messages` / `read_network_requests` | off | Capability flags per lease; 10 MB cap; credential-path refusals as in Claude Code |
| `javascript_exec` | `javascript_exec` | `javascript_tool` | off | Remote code execution in the page's origin; per-origin opt-in only |
| `webmcp_list`, `webmcp_call` | — | — | on | Our differentiator; tool descriptions and results marked untrusted |

Every tool takes `lease_id`, plus an optional `tab_id`. The daemon maps each lease to its harness, tab group, origin allowlist, mode and time-to-live. It rejects any access across leases and releases a lease when its stdio stream closes (EOF). `tools/list` must be deterministic so prompt caches keep hitting. A default "core" profile of about 16 tools serves weaker models; a "full" profile serves frontier models.

### Model tiers set autonomy, not just accuracy

The built-in agent gets one of three tiers from a probe call at configuration time:

- **T1, native tools plus vision:** AX snapshot plus an optional set-of-marks screenshot.
- **T2, native tools without vision:** AX text only.
- **T3, no tool calling:** a strict JSON action grammar with repair, one action per turn, and a click/type/scroll/navigate/done vocabulary.

The AI SDK's provider matrix shows why the tiers are needed: many models have vision without tool use, or tool use without vision ([AI SDK providers](https://ai-sdk.dev/providers/ai-sdk-providers)).

Tier also sets **maximum autonomy**. Small local models (under ~30B) are limited to read, summarise and extract, with confirmation on every mutation. Large open-weight and frontier models can unlock auto-approve on allowlisted sites. That limit follows directly from the 4–25% WebArena-class scores above.

Inside one task, split the work by role, as Anthropic does (Sonnet for `find`, Haiku for workflow descriptions):

- a capable model plans and acts
- a cheap model handles `find` and snapshot summarisation
- a separate cheap model, or Chrome's on-device Prompt API where good enough, runs the injection and alignment classifiers, so the safety layer never depends on the acting model's own judgment

External harnesses bring their own model. Tiering does not apply to them, but the policy engine and classifiers still do.

### Security: lock down the bridge, then layer the permissions

**Bridge hardening.** These rules come straight from the incidents described earlier:

- **No `externally_connectable` at all.** ShadowPrompt and ClaudeBleed both came through it.
- **No permission mode can be selected by URL parameter.** That was Manifold's finding.
- **Externally triggered tasks require `isTrusted` user gestures.**
- **Repo-level config cannot enable the bridge.** This copies Claude Code's rule against `CLAUDE_CODE_ENABLE_CFC` in project settings.
- **The HTTP endpoint is locked down:**
  - it binds to 127.0.0.1 only
  - it rejects requests whose Host header is not `127.0.0.1:<port>` or `localhost:<port>`
  - it returns 403 for any request that carries a browser `Origin`; the MCP spec makes Origin validation a MUST ([MCP transports](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports))
  - it requires a 256-bit token per harness, stored in a 0600 file, so every action can be attributed
- **Raw `Runtime.evaluate` and `javascript_exec` sit behind per-origin opt-in.** Playwright's maintainers call the equivalent tool "RCE-equivalent".

Treat the daemon as protecting the same asset Chrome 136 locked down: the logged-in profile's cookies and sessions.

**Permissions.** Mirror Claude's layers locally:

- org/managed policy (honour `ExtensionSettings runtime_blocked_hosts`)
- user mode: manual, auto or skip, with skip requiring a frontier-tier model
- per-site allow/ask/block, with **new origins read-only by default**
- an always-confirm list: form submits, sends, purchases, credential fields, downloads, uploads, permission prompts, deletions, and cross-origin navigations started by page content
- a never-do list: CAPTCHA solving, account creation, financial transactions by default
- a domain re-check before every mutation

Ship a small, transparent default blocklist that the user can edit, rather than a hidden server-side one.

**Approvals for external harnesses.** These pause the tool call and raise the prompt in the side panel. That is the only trustworthy surface, because the bridge cannot see or clean up a harness's reasoning.

**Prompt-injection layers:**

1. Build reads only from rendered/AX content, never raw DOM.
2. Wrap all page-derived text in untrusted-content markers.
3. Run an injection classifier over tool results that adds a warning on detection, Anthropic's "probe" pattern, here with a model we choose.
4. Run an action-alignment classifier that checks each mutation against the `task` string given at `session_open`. The threat model is the page, not the harness, which is why trusting the harness's task string is acceptable.
5. Add an **egress guard** that blocks navigations carrying data derived from other origins or long encoded query strings. This cuts the exfiltration leg of Willison's "lethal trifecta" ([Willison](https://simonwillison.net/2025/jun/16/the-lethal-trifecta/)).
6. Offer a "plan-locked" mode modelled on CaMeL, in which page content can only fill typed slots. Google DeepMind's CaMeL solved 77% of AgentDojo tasks with provable security, against 84% undefended ([arXiv 2503.18813](https://arxiv.org/abs/2503.18813)).
7. Never let the model generate passwords. Fill them from a password-manager integration after the user confirms.
8. Keep an audit log, tab groups that show which agent owns which tab, and a single kill switch.

### Chrome Web Store and platform risks are real but manageable

The permission set (`debugger`, `nativeMessaging`, `<all_urls>`) will draw heavy review, and one rating site already labels Claude's debugger access "critical risk" ([chromeboard](https://chromeboard.com/extension/claude-fcoeoabgfenejglbffodgkkbkcdhcgfn)). Five specific risks follow.

**1. The remote-code rule.** MV3 bans "building an interpreter to run complex commands fetched from a remote source, even if… fetched as data". A harness sending commands over the bridge arguably fits that wording. The Debugger API is explicitly exempt "solely to the specific section of code covered by these APIs" ([CWS MV3 requirements](https://developer.chrome.com/docs/webstore/program-policies/mv3-requirements)).

Our defence has three parts:
- all executor logic is packaged with the extension
- the bridge is local and started by the user
- every command maps to a fixed, typed tool rather than an open-ended script

This is a **review risk, not a settled matter**. The notes found no store rule that speaks directly to externally driven agents.

**2. The 2026-08-01 policy.** It reportedly bans extensions "built to bypass the safety guardrails or usage limits of AI services". This is known **only from a secondary blog** ([Extensibility Radar](https://toddschiller.com/blog/extensibility-radar-2026-07-17.html)). Marketing must never say "Claude in Chrome without a subscription".

**3. Enterprise debugger blocking.** Chrome 155 reportedly lets admins block `chrome.debugger.attach()` on managed browsers. This comes from a **single secondary source** ([extensionlaunch](https://extensionlaunch.com/blog/chrome-155-extension-developers)). The content-script and WebMCP fallback is our insurance.

**4. The warning bar.** It cannot be suppressed and will cost store ratings. Claude in Chrome sat at 2.8 stars during beta ([Gigazine](https://gigazine.net/gsc_news/en/20260827-claude-chrome-available/)).

**5. Distribution.** Firefox has no `chrome.debugger` ([MDN](https://developer.mozilla.org/en-US/Add-ons/WebExtensions/Chrome_incompatibilities)). Keep Edge Add-ons and enterprise force-install as parallel channels from day one, so a Web Store rejection does not kill the product.

### Differentiation: safety and measurement, not tool count

| Product | Form factor | Model choice | External harness access | Safety stack | Licence |
|---|---|---|---|---|---|
| Claude in Chrome | Extension | Claude only | Claude Code only (`/login` plan) | Full six layers | Proprietary |
| Codex / ChatGPT extension | Extension | OpenAI only | Codex only | Per-host approvals, peer checks | Proprietary |
| BrowserOS | Chromium fork | BYO | MCP for 7+ harnesses | Tab groups; local data | AGPL-3.0 |
| Opera Neon | Vendor browser | Gemini/GPT (own AI) | Free MCP Connector | Authenticated URL | Proprietary |
| Nanobrowser | Extension | BYO | None | Ask/auto, per-site rules | Apache-2.0 |
| chrome-use | Extension + CLI | Via harness | MCP + CLI, native messaging | Tab ownership, approval gates | Apache-2.0 |
| Playwright MCP ext / Browser MCP | Extension bridge | Via harness | MCP | Token/pairing; "not a security boundary" | Apache-2.0 |
| chrome-devtools-mcp | No extension | Via harness | MCP | Chrome consent dialog | Apache-2.0 |
| **Proposed** | Stock extension + daemon | BYO, tiered | MCP + HTTP + CLI for every harness | Six layers, applied to any model | Apache-2.0/MIT |

Our edge has five parts:

1. **Both modes in the user's existing Chrome profile.** No browser switch, no debug profile.
2. **The Claude-grade safety stack applied to any model and any harness,** including approvals surfaced in the side panel for external agents. No open-source project does this today.
3. **WebMCP passthrough** that re-exposes site-registered tools as MCP tools to any harness. The only first-party WebMCP consumers are demos and a "soon" Gemini.
4. **A published scorecard comparing models inside the same harness,** covering both task success and injection ASR. No vendor publishes one, and no open-source project markets a measured injection-resistance number.
5. **A permissive licence,** unlike the AGPL on BrowserOS and Skyvern.

Plain tool exposure is not an edge. Google, Microsoft and Opera give it away.

### A phased MVP with a test that proves each phase

The week estimates assume a two-to-three-engineer team and are our own judgment.

| Phase | Scope | Exit criterion (verifiable) |
|---|---|---|
| 0 — Spike (wk 1–2) | MV3 extension + `browserd --native-host` + `browserctl navigate/read_page/screenshot` | Script runs 10 commands, idles 15 min, runs 10 more with zero reconnects on Chrome and Edge; Local Network Access behaviour for an extension-worker WebSocket documented on Chrome 142+ |
| 1 — Harness endpoint (wk 3–6) | stdio MCP shim, HTTP endpoint, core tool profile, leases + tab groups, per-site permissions, approval prompts in the side panel | One scripted logged-in task (e.g. read a Gmail label, draft a reply) passes from Claude Code, Codex CLI, Gemini CLI, Cursor, OpenCode and a Python script; two harnesses run at once and access across leases is rejected; conformance tests pass for stale-ref errors and stop-at-first-failure batch text |
| 2 — BYO side panel (wk 7–10) | Three provider adapters, T1–T3 probe, `find` sub-model, compaction | Fixed 30-task suite (self-hosted WebArena subset + 10 logged-in tasks) run on at least 5 models incl. one local ≤30B; results published as a scorecard with run-to-run variance |
| 3 — Safety stack (wk 11–14) | Injection classifier, alignment classifier, egress guard, always-confirm list, audit log, kill switch | Own red-team suite using Anthropic's published attack routes (hidden DOM fields, URL text, tab titles, malicious email) reports ASR per model with and without layers; bridge penetration checklist all rejected (DNS rebinding, foreign Origin, other-UID socket, extension-to-extension message, URL-param mode switch) |
| 4 — Ship (wk 15–18) | Installer for 7 Chromium browsers, CWS + Edge submission, WebMCP passthrough, harness-as-brain panel mode | Store approval; clean machine reaches first agent action in under 3 minutes including Chrome restart; a WebMCP demo site's tools callable from Claude Code |
| 5 — Later | E2E-encrypted relay for remote sessions; Firefox content-script mode; plan-locked mode | Driven from a cloud sandbox session without exposing plaintext to the relay |

### Claims to treat with caution

| Claim | Status |
|---|---|
| Agent loop in the extension, default Sonnet 4.5, quick mode, permission enum names, domain categories `category0–3` | Single third-party teardown of v1.0.56 (Mar 2026); unknown for Dec 2026 builds |
| Whether the Cowork side panel runs the loop server-side | Unconfirmed inference |
| 58-domain, 11-category blocklist | Single competitor README with a motive to overstate; that README also contained a prompt-injection string |
| Claude Code socket paths, wrapper script, cloud-bridge endpoints and their priority | Inferred from binary strings; the docs only confirm the relay exists |
| Codex peer audit-token checks and client hash allowlist | Inferred from binary strings |
| Manifold bypass still unpatched; "nine fixed task IDs" | Press coverage only; no status after July 2026 |
| Chrome 155 managed-browser debugger restrictions | Single secondary source |
| CWS 2026-08-01 "bypass usage limits" policy wording | Secondary blog; official text not retrieved |
| Claude in Chrome ratings (2.8 beta, ~3.6 Dec) and "3+ million users" | Secondary sources |
| WebMCP API rename (`navigator` → `document.modelContext`), trial end Chrome 156 vs 162 | Conflicting secondary sources |
| BrowserOS "63% faster, 40% fewer tokens"; open-claude-in-chrome 11/12 vs 8/12 | Self-reported vendor numbers |
| Zenity incidents (Grand Theft Atlas, PleaseFix, Claude account takeover) | Single aggregator ([NoHacks](https://nohacks.co/blog/agentic-browser-landscape-2026)) |
| Current MCP transport support in each harness (esp. Hermes) and their adoption of MCP 2026-07-28 | Not re-verified for Dec 2026 |
| Browser support (Chrome-only per help center vs Edge plus other Chromium browsers per Claude Code docs) | Official sources conflict |

## Conclusion

The research changes where the hard problem sits. Driving a logged-in Chrome tab is solved and commoditised. The accessibility tree, refs, trusted CDP input and native messaging are all documented, and Anthropic has published the tool contract. Claude in Chrome's real differentiators are its six-layer permission stack and its classifiers. Even so, its worst breaches came through a messaging shortcut built for convenience, not through model persuasion. For a model-agnostic product this cuts both ways. We can match Claude's bridge security by simply refusing its shortcuts. Claude's headline 0–1% attack-success numbers, however, rest on model training we cannot import. Our product will therefore be **less safe per model, and must be safer by construction**: strict leases, read-only new origins, egress guards and approvals the harness cannot bypass.

The strategic implication is that the wedge is trust and evidence, not automation. A stock extension that lets any harness and any model into the user's real browser is only worth installing if it can show, in numbers, how often each model gets hijacked inside it, and stop the hijack anyway. No vendor will publish that comparison, because each sells one model. That is why the measurement work in Phases 2 and 3, not the bridge in Phase 1, is the real product.
