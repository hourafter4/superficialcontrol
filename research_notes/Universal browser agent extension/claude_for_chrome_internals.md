# Claude for Chrome / Claude in Chrome: internals, tools, permissions, safety (as of Dec 2026)

Source-quality legend used below: **[OFFICIAL]** = Anthropic docs, blog or help center; **[TEARDOWN]** = third-party reading of the closed extension source (not verified by Anthropic); **[SECONDARY]** = press or blogs. The extension is closed source (Chrome Web Store id `fcoeoabgfenejglbffodgkkbkcdhcgfn`, listed simply as "Claude").

---

## 1. Release timeline, plans, browsers and current feature set

### Takeaway
It was announced Aug 25-26, 2025 as a 1,000-user Max-only pilot. It reached all Max users in beta on Nov 24, 2025, then Pro, Team and Enterprise on Dec 18, 2025, and became generally available on every paid plan on Aug 26, 2026. As of Dec 2026 the side panel runs as a "Cowork" session (skills, plugins, connectors, synced history). It has tab groups for multi-tab work, saved "shortcuts", scheduled tasks, background workflows and a Claude Code bridge. Claude Desktop also now has a built-in browser that new users get by default.

### Cited Findings
**Timeline [OFFICIAL]**
- **Aug 25, 2025:** pilot announced. Controlled research preview for 1,000 Max-plan users via a waitlist at claude.ai/chrome, aimed at "trusted testers" without sensitive setups. It included an experimental "autonomous mode" — [Claude blog: Piloting Claude in Chrome](https://claude.com/blog/claude-for-chrome) (formerly anthropic.com/news/claude-for-chrome)
- **Nov 24, 2025:** beta opened to all Max subscribers after three months of testing. Added scheduled tasks, multi-tab workflows and "smarter navigation on frequently used sites" — [Claude blog (update note)](https://claude.com/blog/claude-for-chrome). The prompt-injection research post of the same date says it "moved from research preview to beta and is available to all Max plan users" — [Anthropic: Mitigating the risk of prompt injections in browser use](https://www.anthropic.com/research/prompt-injection-defenses)
- **Dec 18, 2025:** expanded to Pro, Team and Enterprise, and the Claude Code integration was added. Team and Enterprise admins can enable or disable it org-wide and set site allowlists and blocklists — [Claude blog (update note)](https://claude.com/blog/claude-for-chrome)
- **Aug 26, 2026:** GA, "now generally available on every paid Claude plan". New at GA: autonomous action with per-action auto-approval through an action classifier ("same mechanism as auto mode in Claude Code"), which users can turn off. Prompt-injection "probes" scan tool results. It still does not run on other Chromium browsers or on mobile. Local files and other apps need the Claude desktop app — [Claude blog: Claude in Chrome is generally available](https://claude.com/blog/claude-in-chrome-generally-available); [changelog](https://claude.com/changelog/claude-in-chrome-generally-available); press: [Engadget](https://engadget.com/ai/claudes-chrome-plugin-is-now-available-to-all-paid-users-221024295.html)
- Some secondary guides mistakenly date the original pilot to 2026. The 2026-08-26 date is the GA date only — [cosupport.ai](https://cosupport.ai/articles/claude-chrome-extension) vs the official sources above.
- Status labels are inconsistent. The GA blog says GA, but the help-center permissions guide still calls it generally available in Cowork and Claude Code and "beta" in the Chrome browser itself — [support: permissions guide](https://support.claude.com/en/articles/12902446-claude-in-chrome-permissions-guide) (per search snippet)

**Plans and models [OFFICIAL]**
- Paid plans only: Pro, Max, Ultra, Team, Enterprise. It is "available on all public models" — [support: Get started with Claude in Chrome](https://support.claude.com/en/articles/12012173-get-started-with-claude-in-chrome)
- Enterprise "requires an owner to enable Claude in Chrome and Cowork in the cloud". Until then the side panel uses the "classic experience" — [support: Get started](https://support.claude.com/en/articles/12012173-get-started-with-claude-in-chrome)
- HIPAA-enabled Enterprise orgs have it off by default. Zero-data-retention orgs cannot use it from Claude Code at all — [Claude Code docs: Use Claude Code with Chrome](https://code.claude.com/docs/en/chrome)

**Browsers**
- The help center says "Google Chrome only… not supported on other Chromium-based web browsers or mobile devices" — [support: Get started](https://support.claude.com/en/articles/12012173-get-started-with-claude-in-chrome)
- The Claude Code docs say the integration "works with Google Chrome and Microsoft Edge" and that Claude Code "also detects the extension and sets up the connection" in Brave, Arc, Vivaldi and Opera. It is not supported in WSL — [Claude Code docs](https://code.claude.com/docs/en/chrome). This is a soft conflict: the official stance is Chrome-only, but the extension installs and is bridged on other Chromium browsers.

**Feature set, Dec 2026 [OFFICIAL]**
- **Side panel as a "Cowork session"** on Max, Ultra and Team; on Pro as the rollout reaches users; on Enterprise when an admin enables it. Conversations go to account history and can continue on web, Desktop or Mobile. Skills, plugins and connectors work as in desktop Cowork. A three-dot menu offers "Switch back to classic" — [support: Get started](https://support.claude.com/en/articles/12012173-get-started-with-claude-in-chrome)
- **Tab groups:** drag tabs into Claude's tab group to give it multi-tab access — [support: Get started](https://support.claude.com/en/articles/12012173-get-started-with-claude-in-chrome); [claude.com/claude-in-chrome](https://claude.com/claude-in-chrome)
- **Shortcuts:** saved prompts run by typing "/". **Scheduled tasks** run daily, weekly, monthly or annually (clock icon). **Workflow recording** is in the classic side panel only. **Background workflows** continue across tab switches while Chrome is open, with optional notifications. Built-in site knowledge covers Slack, Google Calendar, Gmail, Google Docs and GitHub — [support: Get started](https://support.claude.com/en/articles/12012173-get-started-with-claude-in-chrome)
- Logging out of the extension deletes the shortcuts and scheduled tasks saved in it, which implies they are stored locally in the extension — [Claude Code docs](https://code.claude.com/docs/en/chrome)
- **Surfaces:** the Chrome side panel, Claude (Desktop/Cowork; "Claude Cowork is now just 'Claude'") and Claude Code — [claude.com/claude-in-chrome](https://claude.com/claude-in-chrome)
- **Built-in browser:** "Claude also has its own built-in browser, which needs no installation. New users use it by default." Existing extension users keep Chrome. Switch under Settings → Capabilities → Preferred browser — [claude.com/claude-in-chrome](https://claude.com/claude-in-chrome); the help center describes Cowork's built-in browser in Claude Desktop as "rolling out gradually" — [support: Get started](https://support.claude.com/en/articles/12012173-get-started-with-claude-in-chrome)
- **Chrome manifest permissions requested:** sidePanel, storage, scripting, debugger, tabGroups, tabs, alarms, notifications, system.display, webNavigation, declarativeNetRequestWithHostAccess, offscreen, nativeMessaging, downloads, unlimitedStorage — [support: Get started](https://support.claude.com/en/articles/12012173-get-started-with-claude-in-chrome)
- **Version and popularity [SECONDARY]:** v1.0.110, about 3.6 stars from about 2,100 ratings, updated Dec 4, 2026, according to one guide. Another reports v1.0.109 with 17 permissions and all-sites host access — [search summary of ethanplus.ai / cosupport.ai guides](https://ethanplus.ai/guides/claude-in-chrome). CSA cites "3+ million users" as of early 2026 — [CSA research note](https://labs.cloudsecurityalliance.org/research/csa-research-note-shadowprompt-xss-prompt-injection-hosted-a/)

### Inferences
- The product has drifted from "a Chrome agent extension" toward "Chrome as one execution surface for the Claude/Cowork agent". The side panel is now a client of a server-side session (history sync, skills, connectors), and Anthropic is hedging with a built-in Desktop browser.
- The release cadence of roughly one minor version a week (1.0.41 in Jan 2026 → 1.0.70 in May → 1.0.80 in July → about 1.0.110 in Dec) suggests rapid iteration.

### Gaps
- The official release-notes page (support article 12306336) returned 404, so per-version feature dates are not confirmed.
- I could not load the exact current Chrome Web Store version or user count (consent redirect). The figures above are secondary.

---

## 2. Architecture: MV3, side panel, chrome.debugger/CDP, where the loop runs, which API/models

### Takeaway
According to a source teardown of v1.0.56 (Mar 2026), it is an MV3 React side-panel extension. The agent loop runs **in the extension**, which calls the Anthropic Messages API directly from the browser with the user's OAuth token. Browser control uses **`chrome.debugger` (CDP 1.3)** together with `chrome.scripting.executeScript` injections for the accessibility tree. The system prompt is fetched from server config. By Dec 2026 the default side panel runs as a Cowork session, so for that mode the loop likely runs at least partly server-side, but this is not confirmed.

### Cited Findings
- **[TEARDOWN v1.0.56, dated Mar 1, 2026]** — all from [sshh12 gist: Claude for Chrome Extension Internals (v1.0.56)](https://gist.github.com/sshh12/e352c053627ccbe1636781f73d6d715b):
  - MV3 extension built with React. A side panel sits alongside the active tab.
  - The Anthropic JS SDK runs in the browser with `dangerouslyAllowBrowser: true`. Auth is OAuth PKCE (scopes `user:profile user:inference`); a manual API key option sits behind an internal feature gate.
  - Browser control uses `chrome.debugger` attached with CDP v1.3, plus `chrome.scripting.executeScript`, `chrome.tabs`, `chrome.storage.local` and `chrome.alarms`.
  - **Agent loop, standard mode:**
    - The system prompt is loaded from server config key `chrome_ext_system_prompt`, then platform info, tab context and "domain skills" are appended.
    - The tool set is chosen by page type.
    - The default model was `claude-sonnet-4-5-20250929`, called via `beta.messages.stream()` with beta `oauth-2025-04-20` and `max_tokens: 10000`.
    - Each `tool_use` gets a permission check, then runs and returns a `tool_result`.
    - When tabs change, updated tab context is injected as a `<system-reminder>`.
    - The loop ends when the model stops calling tools, and then the debugger detaches. Cancelling returns error results for all pending tools.
  - **Quick mode:** `tools: []` with stop sequence `"\n<<END>>"`. The model emits a compact single-letter command language (e.g. `C x y` = click, `N url` = navigate, `J code` = JS). A screenshot follows each command batch. Optional `effort` param (`effort-2025-11-24` beta). A `[fast]` model suffix enables `fast-mode-2026-02-01`.
  - **Message compaction** triggers around 25MB. Older base64 images are replaced with placeholders, and `tokensSaved` is tracked for the UI.
  - **Domain classification:** an API call to `api.anthropic.com/api/web/domain_info/browser_extension`, cached for 5 minutes (details in §5).
  - **Native messaging hosts:** `com.anthropic.claude_browser_extension` (Claude Desktop) and `com.anthropic.claude_code_browser_extension` (Claude Code), connected via `chrome.runtime.connectNative()`. Message types include `ping`/`pong`, `get_status`, `tool_request`, `tool_response` and `mcp_connected`/`mcp_disconnected`.
  - **Remote MCP servers** are called via `tools/list`/`tools/call` (Zustand store) and gated by a `REMOTE_MCP` permission.
  - **Tab groups:** each session has a main tab plus optional secondary tabs, tracked by a `TabGroupManager` in `chrome.storage.local`.
  - **Workflow recording:** rrweb session recording plus screenshots with click overlays. Spoken narration is transcribed as the intent signal. Steps are described by `claude-haiku-4-5`, then summarized into a saved prompt with `<inputs>`. Saved prompts can be scheduled via `chrome.alarms`.
- **[OFFICIAL] Claude Code bridge:**
  - Claude Code installs the native messaging host manifest `com.anthropic.claude_code_browser_extension.json` in each browser's NativeMessagingHosts directory.
  - Connectivity also depends on `bridge.claudeusercontent.com`; errors arise if an org IP allowlist blocks it.
  - The extension and Claude Code must be signed in to the same claude.ai org.
  - The MCP server is named `claude-in-chrome`.
  - The "extension's service worker can go idle during extended sessions, which breaks the connection".
  - — [Claude Code docs](https://code.claude.com/docs/en/chrome)
- **[OFFICIAL]** "Tasks involving local files or the computer, or driving Chrome from another surface, require the Claude Desktop app to be open and connected" — [support: Get started](https://support.claude.com/en/articles/12012173-get-started-with-claude-in-chrome)
- **[OFFICIAL]** Org-level kill switch and settings live at claude.ai/admin-settings/browser-extension — [Claude Code docs](https://code.claude.com/docs/en/chrome)
- **[SECONDARY]** The extension exposes an `externally_connectable` privileged message interface reachable from claude.ai origins. This is how ShadowPrompt and ClaudeBleed reached it (§7) — [CSO Online](https://www.csoonline.com/article/4168867/claude-in-chrome-is-taking-orders-from-the-wrong-extensions.html); [CSA](https://labs.cloudsecurityalliance.org/research/csa-research-note-shadowprompt-xss-prompt-injection-hosted-a/)
- **[SECONDARY]** The side panel can be launched straight into the no-confirmation mode through a URL parameter (Manifold, July 2026) — [SecurityWeek](https://www.securityweek.com/unpatched-claude-for-chrome-flaw-lets-extensions-read-gmail-calendar/)

### Inferences
- The classic design is "fat client": the loop, tool execution and permission gating all live in the extension, and only inference, the system prompt, domain classification and (later) safety classifiers are server-side. This is the easiest pattern to replicate in a model-agnostic extension (swap the SDK call).
- The bridge transport has two paths: local native messaging, and a cloud relay (`bridge.claudeusercontent.com`) that lets remote or cloud sessions drive the local browser.
- Using `chrome.debugger` means the yellow "is debugging this browser" infobar, and it gives trusted input events (`Input.dispatchMouseEvent`/`dispatchKeyEvent`) rather than synthetic DOM events. That matters for sites that check `isTrusted`.

### Gaps
- I found no teardown of a late-2026 version (≥1.0.100). The model defaults, quick mode, and whether the Cowork side panel runs the loop server-side vs in the extension are unconfirmed for Dec 2026.
- The exact system prompt text was not found in any source I could read.

---

## 3. Exact tool set exposed to the model

### Takeaway
The v1.0.56 teardown lists 21 tools. The core page tools are `computer`, `navigate`, `read_page`, `find`, `form_input`, `get_page_text` and `javascript_tool`. The tab tools are `tabs_context*` and `tabs_create*`. The diagnostic tools are `read_console_messages` and `read_network_requests`. The file and media tools are `upload_image`, `file_upload` and `gif_creator`. The rest are `resize_window`, `update_plan`, `shortcuts_list`/`shortcuts_execute` and `turn_answer_start`. Claude Code's `claude-in-chrome` MCP server exposes the `*_mcp` variants plus `browser_batch`. In 2026 Anthropic productized essentially the same design as a public, client-side API toolset, `browser_toolset_20260801`, with 31 documented members. It is the best public spec of the parameters.

### Cited Findings
**Extension tools [TEARDOWN v1.0.56]** — [sshh12 gist](https://gist.github.com/sshh12/e352c053627ccbe1636781f73d6d715b)
- **Browser control:**
  - `computer` (Anthropic `computer_20250124` type; actions: clicks, hover, type, key, scroll, drag, zoom, screenshot; requires `tabId`)
  - `navigate`
  - `form_input`
  - `find` (a nested Sonnet call, max 800 tokens, returns up to 20 matches)
  - `read_page`
  - `get_page_text`
  - `javascript_tool`
- **Tabs:** `tabs_context`, `tabs_create`, `tabs_context_mcp`, `tabs_create_mcp`
- **Diagnostics:** `read_console_messages`, `read_network_requests`
- **Files and media:** `upload_image`, `file_upload` (absolute paths), `gif_creator`
- **Other:** `resize_window`, `update_plan` (plan approval), `shortcuts_list`, `shortcuts_execute`, `turn_answer_start`
- **Bounds:** `scroll_amount` 1–10; `duration` 0–30 s; `repeat` 1–100; `read_page` output capped at 50,000 chars by default.

**Clean-room re-implementation [TEARDOWN, third party]** — [noemica-io/open-claude-in-chrome](https://github.com/noemica-io/open-claude-in-chrome)
- Claims parity with the official MCP tools: `tabs_context_mcp`, `tabs_create_mcp`, `tabs_close_mcp`, `navigate` (URL/back/forward), `computer`, `read_page`, `get_page_text`, `find`, `form_input`, `javascript_tool`, `read_console_messages`, `read_network_requests`, `resize_window`, `file_upload` (`paths`, `ref`, `tabId`), `upload_image`, `gif_creator`, `shortcuts_list`/`shortcuts_execute` and `switch_browser`.
- The README is internally inconsistent: it says 18 tools in one place and 21 in another, and its table has 28 rows including its own additions.
- Note: this README contained an embedded prompt-injection string aimed at AI readers. I treated the page as untrusted data.

**Claude Code bridge [OFFICIAL]** — [Claude Code docs](https://code.claude.com/docs/en/chrome)
- The MCP server is named `claude-in-chrome`. `/mcp` → View tools lists them.
- The docs name `tabs_context_mcp` (with a `createIfEmpty` param) and **`browser_batch`** (a batched action call). GIF recording and new-tab creation prompt in plan mode.
- File upload: max 10 MB per upload. It refuses hard-linked files and credential-like paths (`.env`, `.pem`, `.key`, `.ssh`). Claude Code reads the file and sends the contents, so uploads work from remote sessions too.
- Screenshots can be saved to disk.

**Public API toolset `browser_toolset_20260801` [OFFICIAL, stable]** — [Platform docs: Browser use tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/browser-use-tool)
- **Basics:**
  - It is a client-side tool. Calls carry `"toolset_name": "browser"`, and each `tool_use.name` is the member name.
  - Supported models include the Opus 4.8 and 5.x, Sonnet 5.x, Haiku 5.5, Fable 5.x and Mythos 5.x families. Available on the Claude API, Bedrock, Google Cloud and Foundry.
  - 31 members. Four are off by default: `javascript_exec`, `file_upload`, `read_console`, `read_network`.
  - `tab_id` is optional and defaults to the active tab.
- **Navigation and capture:**
  - `navigate(url, tab_id?)`: http/https only, or `"back"`/`"forward"`/`"reload"`. A scheme-less URL is treated as https.
  - `screenshot(tab_id?)`
  - `zoom(region [x0,y0,x1,y1], tab_id?)`: returns a cropped, upscaled image.
- **Pointer:**
  - `left_click`, `right_click`, `middle_click`, `double_click`, `triple_click` — each `(target, modifiers?, tab_id?)`
  - `hover(target)`
  - `left_click_drag(from, target)`
  - `left_mouse_down`, `left_mouse_up`, `mouse_move`
  - `scroll(target: coordinate, scroll_direction up/down/left/right, scroll_amount 1–10 default 3)`
  - `scroll_to(target: ref)`
- **Keyboard and timing:**
  - `type(text)`
  - `key(text, repeat 1–100)`: a single key, a `+` chord, or a space-separated sequence
  - `hold_key(text, duration 0–30)`
  - `wait(duration 0–30)`
- **Page reading:**
  - `read_page(filter? [omitted = visible | "interactive" | "all" incl. off-viewport], depth? min 1 default 15, ref? subtree, tab_id?)`: capped at 50,000 chars, with truncation stated in the text.
  - `find(query)`: natural-language search, ≤20 matches in the same tagged format.
  - `get_page_text()`: visible text, prioritizing the main article.
- **Forms and files:**
  - `form_input(target: ref, value: string|number|boolean)`
  - `file_upload(target: ref, paths?, document_ids?)`
- **Diagnostics:**
  - `read_console()`: entries since the last read.
  - `read_network()`: method, URL, status, MIME, timing.
  - `javascript_exec(text)`: returns the value of the last expression.
- **Tabs:** `new_tab`, `list_tabs`, `switch_tab(tab_id)`, `close_tab(tab_id)`. Each returns exactly one `browser_state` block.
- **Batch semantics:** several `tool_use` blocks in one turn form a batch. Run them in order and stop at the first failure. Every later call gets `is_error: true` with the exact text "Not executed: an earlier action in this turn failed." Claude typically ends a batch with an observation call.
- **`browser_state` content block:** the full tab inventory `{tab_id,title,url,active}`, plus `state_changes` (`tab_opened`, downloads). The API renders it into text for Claude.

### Inferences
- The extension's tool naming (`read_page`/`find`/`form_input`/`get_page_text`/ref targets) is clearly the ancestor of `browser_toolset_20260801`. A competing model-agnostic extension can adopt this documented schema almost verbatim as a neutral tool contract, since it is designed to be executor-implemented.
- The extension's `find` is itself an LLM sub-call (Sonnet, 800 tokens) over the accessibility tree. That is a cheap pattern to copy with any small model.
- `update_plan` (plan-then-approve) and `turn_answer_start` (a marker for the final answer) are product/UX tools, not page tools.

### Gaps
- I found no verified full JSON schema for the extension's own `computer`, `gif_creator`, `shortcuts_*` or `turn_answer_start` parameters in readable sources. The gist page reportedly has more detail than the summary I obtained.
- I found no source on whether the Dec 2026 extension itself switched to `browser_toolset_20260801` internally.

---

## 4. How the page is represented to the model

### Takeaway
It is a hybrid. The primary representation is a text accessibility tree generated by an injected script, with stable `ref_N` ids held in a page-side WeakRef map. Element search uses a natural-language `find`, and article text comes from `get_page_text`. CDP screenshots are downscaled to a token budget, with the scale remembered to map coordinates back. It falls back to coordinates for canvas, iframes and virtualized content.

### Cited Findings
- **[TEARDOWN v1.0.56]** — [sshh12 gist](https://gist.github.com/sshh12/e352c053627ccbe1636781f73d6d715b):
  - An injected `__generateAccessibilityTree` walks the DOM (default depth 15) and maps elements to ARIA roles. Names come from `aria-label`, `placeholder`, `title`, `alt`, labels and text.
  - Refs `ref_1, ref_2…` are stored in `window.__claudeElementMap` using `WeakRef` and reused by `form_input`, `find`, `computer`, `upload_image` and `file_upload`.
  - Screenshots use `Page.captureScreenshot` (PNG) and are downscaled for token cost (`pxPerToken: 28`, `maxTargetPx: 1568`). The scaling context is stored so the model's coordinates map back. Scroll delta = `scroll_amount × 100` px.
  - The Claude overlay is hidden during screenshots and clicks.
- **[OFFICIAL, API toolset]** — [Platform docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/browser-use-tool):
  - Output format example: `link "Documentation" [ref_1]\ntextbox "Search docs" [ref_3]\nbutton "Search" [ref_4]`.
  - Targets are either `{"type":"ref","ref":"ref_2"}` or `{"type":"coordinate","x":640,"y":380}`. Coordinates are **viewport pixels**, with no window chrome. The model infers the viewport size from the screenshots, so keep them one consistent size. `zoom` does not change the coordinate frame.
  - The API does not downscale. The executor must resize to the image limits and scale coordinates back by the inverse factor.
  - Refs are scoped per tab and valid until navigation or a material DOM change. Never renumber refs already handed out. Return "ref_N is stale or not found… Re-read the page" errors.
  - Guidance: "Prefer references where the page has a usable accessibility tree"; "Fall back to coordinates for content the tree doesn't describe" (canvas, embedded video or remote desktop, virtualized lists, cross-origin iframes).
  - Guidance: "Build page reads from what the page renders (the accessibility tree or visible text), not raw DOM source, so hidden text doesn't reach Claude."
- **[SECONDARY]** Third-party explainers say the extension falls back to screenshots when the accessibility tree cannot reach the goal — [search summary incl. Medium "How Claude in Chrome Works"](https://medium.com/@buttercanbentley/how-claude-in-chrome-works-45b86b06f689) (the page itself returned 403, so this is unverified).

### Inferences
- Using a page-side `WeakRef` map (rather than CDP `backendNodeId`) means refs live in the page's JS world. They are cheap, but they are lost on navigation and potentially visible to or tamperable by page scripts if they sit in the main world. A competitor might prefer an isolated world or CDP node ids.
- The default `read_page` depth of 15 and the 50k-char cap are sensible defaults to copy. The "interactive" filter is the token-saving mode.

### Gaps
- Whether the tree generator runs in the ISOLATED or MAIN world was not stated in the sources I read.
- Whether screenshots are sent automatically after every action in the extension (vs on demand) is unconfirmed, except in quick mode (a screenshot after each batch).

---

## 5. Permission model

### Takeaway
There are three user modes, renamed in 2026:
- **Manually approve** (was "Ask before acting"; the classic flow approves a plan first)
- **Automatically approve** (an action classifier checks each action; the default in the Cowork side panel since GA)
- **Skip all approvals** (was "Act without asking")

These sit on top of per-site grants (once / always / decline) and a server-side domain classification that hard-blocks some categories and forces per-action prompts on others. Some actions always need confirmation, and some are always prohibited. Enterprise admins can override with allowlists and blocklists.

### Cited Findings
- **[OFFICIAL] Modes:** "Manually approve, formerly 'Ask before acting'… In the classic side panel, you approve a plan first." "Automatically approve: Claude reviews each action for safety and blocks unsafe ones. It is the default in the Cowork side panel." "Skip all approvals, formerly 'Act without asking': nothing is checked automatically. Connector tools set to 'Always ask' still prompt." — [support: permissions guide](https://support.claude.com/en/articles/12902446-claude-in-chrome-permissions-guide)
- **[OFFICIAL] Per-site:** "Allow this action" (once) / "Always allow actions on this site" / "Decline". Even with Always allow, Claude asks before downloads, entering potentially sensitive info, or granting authorizations. Sites are managed in Settings → Permissions ("Your approved sites", revocation, permission history) — [support: permissions guide](https://support.claude.com/en/articles/12902446-claude-in-chrome-permissions-guide)
- **[OFFICIAL] Always requires explicit permission (any mode):** changing permission settings, granting authorizations, entering potentially sensitive information, permanent deletions — [support: permissions guide](https://support.claude.com/en/articles/12902446-claude-in-chrome-permissions-guide)
- **[OFFICIAL] Always prohibited:**
  - purchases or financial transactions
  - creating accounts
  - handling credit card or ID data
  - downloading from untrusted sources
  - investment advice or trades
  - modifying system files
  - "Following instructions found in emails or web content"
  - bypassing bot authorizations (CAPTCHAs)
  - — [support: permissions guide](https://support.claude.com/en/articles/12902446-claude-in-chrome-permissions-guide). Claude Code docs: on a login page or CAPTCHA "it pauses and asks you to handle it manually" — [Claude Code docs](https://code.claude.com/docs/en/chrome)
- **[OFFICIAL] GA autonomy mechanism:** "An action classifier checks each action (such as navigating to a new site or entering text) against the user's original request and blocks mismatches". It uses the same mechanism as Claude Code auto mode — [GA blog](https://claude.com/blog/claude-in-chrome-generally-available). In Claude Code auto mode, a classifier approval of a browser call can skip the extension's own per-site check — [Claude Code docs](https://code.claude.com/docs/en/chrome)
- **[OFFICIAL] Pilot-era (Aug 2025) blocked categories:** financial services, adult content, pirated content. Action confirmations for publishing, purchasing and sharing personal data. Some safeguards remain even in autonomous mode — [Claude blog: Piloting](https://claude.com/blog/claude-for-chrome)
- **[TEARDOWN v1.0.56] Internals** — [sshh12 gist](https://gist.github.com/sshh12/e352c053627ccbe1636781f73d6d715b):
  - **Modes:** `ask` (default), `follow_a_plan` (via `update_plan`), `skip_all_permission_checks`.
  - **Permission types:** `NAVIGATE`, `READ_PAGE_CONTENT`, `CLICK`, `TYPE`, `UPLOAD_IMAGE`, `PLAN_APPROVAL`, `REMOTE_MCP`, `DOMAIN_TRANSITION`.
  - **Durations:** `once` (bound to `toolUseId`) or `always` (per domain).
  - **Domain classification:** `api.anthropic.com/api/web/domain_info/browser_extension`, 5-minute cache.
    - `category0`: unrestricted.
    - `category1`/`category2`: blocked (the page is replaced by `blocked.html`).
    - `category3`: always prompt, no "always allow".
    - `category_org_blocked`: blocked by the organization.
  - **Restricted pages:** `chrome://`, `chrome-extension://` and `about:blank` allow only `navigate`. `chromewebstore.google.com` allows navigate only, with no script injection.
  - **Domain check before mutating actions:** before a mutating action (form_input, click, type, key, drag), it verifies the tab's domain hasn't changed since the action was planned.
- **[TEARDOWN, third party] Blocklist contents:** the official blocklist is claimed to be 58 domains in 11 categories:
  - banking (Chase, BofA, Wells Fargo, Citi)
  - brokerage (Schwab, Fidelity, Robinhood…)
  - payments (PayPal, Venmo, Stripe, Wise…)
  - BNPL
  - neobanks/fintech
  - crypto (Coinbase, Binance, MetaMask…)
  - gambling
  - dating
  - adult
  - news/media (NYT, WSJ, Bloomberg, Reuters, Economist…)
  - social (Reddit)
  - — [noemica-io/open-claude-in-chrome](https://github.com/noemica-io/open-claude-in-chrome). This is unverified, and the source is a competitor marketing "no domain blocklist".
- **[OFFICIAL] Admin:** Team and Enterprise allowlists (limit Claude to approved sites) and blocklists override user permissions — [support: permissions guide](https://support.claude.com/en/articles/12902446-claude-in-chrome-permissions-guide). Claude Code inherits site permissions from the extension settings and shows a "Claude in Chrome wants to…" prompt with a per-session allow-site option — [Claude Code docs](https://code.claude.com/docs/en/chrome); `CLAUDE_CODE_ENABLE_CFC` in project settings is ignored ("a repository you check out must not be able to connect Claude to your browser") — [Claude Code docs](https://code.claude.com/docs/en/chrome)

### Inferences
- The model is layered: (1) a server-side domain category, (2) org policy, (3) user mode, (4) per-site grants, (5) per-action hard rules (sensitive input, deletion, auth) and (6) an action-alignment classifier. A model-agnostic competitor can replicate 1–5 locally. Layer 6 needs its own classifier model.
- Including news paywall sites and Reddit in the blocklist (if accurate) suggests the blocklist also serves legal/ToS (scraping) purposes, not just safety.

### Gaps
- No official list of the domain categories or the domains blocked as of Dec 2026.
- How "Automatically approve" decides to "pause to ask" (thresholds) is undocumented.

---

## 6. Prompt-injection defenses and published attack-success rates

### Takeaway
The defenses stack RL-trained robustness, classifiers or "probes" that scan untrusted tool results and inject a warning intervention, an action classifier (from GA) that checks each action against the user's original request, permissions, and red teaming. Published ASRs fell from 23.6%, to 11.2% (Aug 2025), to about 1% for Opus 4.5 (Nov 2025). Under a harder 2026 eval they reached 0–0.3% for the 5-series models with probes plus the classifier (Aug 2026). Different benchmarks make these numbers non-comparable.

### Cited Findings
- **Aug 2025 (pilot) [OFFICIAL]:** 123 adversarial test cases, 29 attack scenarios. Autonomous-mode ASR was 23.6% without mitigations and 11.2% with them. On a browser-specific "challenge" set (4 attack types incl. hidden DOM form fields and injections via URL text or tab titles), ASR went from 35.7% to 0%. Example: a malicious email instructing mass deletion succeeded before the mitigations and was refused after. Classifiers were "being built" — [Claude blog: Piloting](https://claude.com/blog/claude-for-chrome)
- **Nov 24, 2025 [OFFICIAL]:** internal adaptive Best-of-N attacker, 100 attempts per environment (about 2,200–3,200 attempts per bar):
  - Opus 4.5: 8.0% model only, 7.6% with old safeguards, **1.4%** with improved safeguards
  - Sonnet 4.5: 13.8% / 10.8% / 1.9%
  - Sonnet 4: 13.8% / 10.7% / 2.0%
  - Haiku 4.5: 12.0% / 11.1% / 2.4%
  - Defense layers named:
    1. RL training on injections in simulated web content, rewarding refusal even when the injection seems authoritative or urgent
    2. classifiers that scan "all untrusted content entering the context window" for hidden text, manipulated images and deceptive UI
    3. an improved post-detection intervention
    4. scaled expert human red teaming plus external Arena-style challenges
  - Quote: "a 1% attack success rate… still represents meaningful risk"; "No browser agent is immune to prompt injection."
  - — [Anthropic research: prompt-injection defenses](https://www.anthropic.com/research/prompt-injection-defenses)
- **Aug 26, 2026 (GA) [OFFICIAL]:**
  - **Probes:** prompt-injection "probes" scan web content in tool results. When one flags, Claude is warned to treat the content with suspicion and may check with the user. The probes first shipped with Opus 4.5 and now cover more attack types.
  - **Retired eval:** the initial evaluation, run in the Cowork harness without probes or classifiers, was saturated (no successful attacks on Fable 5, Opus 5, Sonnet 5) and retired.
  - **New, stronger eval:** 17.6% ASR on Opus 4.5 and 3.8% on Opus 5 before extra safeguards. Opus 4.5 with probes (Nov 2025 safeguards) was 16.7%.
  - **With probes plus the safety classifier**, from Opus 4.8 onward: 0% on Sonnet 5, Opus 5 and Mythos 5, and 0.3% on Fable 5.
  - All successful breaks were "low severity".
  - — [GA blog](https://claude.com/blog/claude-in-chrome-generally-available)
- **[OFFICIAL, API]** For the public browser toolset, classifiers automatically scan returned page text and screenshots. On detection they "steer the model to check whether the instruction really came from you before acting". Customers can opt out via support (e.g. no-human-in-loop use cases) — [Platform docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/browser-use-tool)
- **[SECONDARY]** A third-party benchmark reports Opus 4.5 single-attempt ASR of 4.7%, rising to 33.6% at 10 attempts and 63% at 100 attempts. This is not comparable to Anthropic's figures — [search summary of aitoolsreview.co.uk](https://aitoolsreview.co.uk/insights/claude-in-chrome) (the exact primary source was not verified). An arXiv study ([2606.05233](https://arxiv.org/pdf/2606.05233)) audits recent red-teaming reproducibility. I did not read it.
- **[SECONDARY] Simon Willison (Aug 26, 2025):** "I would argue that 11.2% is still a catastrophic failure rate"; "I strongly expect that the entire concept of an agentic browser extension is fatally flawed and cannot be built safely"; "I don't think it's reasonable to expect end users to make good decisions about the security risks of this pattern." — [simonwillison.net](https://simonwillison.net/2025/Aug/26/piloting-claude-for-chrome/)

### Inferences
- The defenses that are architecturally reproducible without Anthropic models are:
  - a separate injection detector over tool results, with a warning-injection intervention
  - an action-alignment classifier (does this action match the user's original request?)
  - a domain re-check before mutating actions
  - building reads from rendered or accessibility content rather than raw DOM
  - hard-coded never-do lists
- Model-level RL robustness is not reproducible, and it varies by model. A model-agnostic product should expect higher ASR on non-hardened models and lean more on classifiers and permissions.

### Gaps
- No published details on the probe/classifier architecture (model size, whether they are activation probes vs separate classifiers). The word "probes" hints at internal-activation probes, which a third party could not replicate, but this is speculation.

---

## 7. Known limitations, vulnerabilities and community teardowns

### Takeaway
The extension's biggest real-world security problems have been in its **privileged messaging surface** (`externally_connectable` from claude.ai), not in model-level injection:
- **ShadowPrompt** (zero-click via a `*.claude.ai` wildcard plus third-party XSS; fixed in 1.0.41)
- **ClaudeBleed** (any extension could drive Claude via the claude.ai origin; partially mitigated by a fixed list of pre-approved tasks)
- **Manifold's follow-ups** (synthetic clicks activate those tasks; a URL param can open the panel in no-confirmation mode), reported still unpatched as of 1.0.80 in July 2026

The functional limits are: Chrome-only (officially), no mobile, logins and CAPTCHAs handed to the user, JS dialogs block the debugger, and the service worker goes idle.

### Cited Findings
- **ShadowPrompt** [SECONDARY, well-corroborated] — [CSA research note](https://labs.cloudsecurityalliance.org/research/csa-research-note-shadowprompt-xss-prompt-injection-hosted-a/); [TechRadar](https://www.techradar.com/pro/security/no-clicks-no-permission-prompts-just-visit-a-page-and-an-attacker-completely-controls-your-browser-experts-warn-claude-chrome-extension-could-let-hackers-hijack-your-online-browsing); [The Hacker News](https://thehackernews.com/2026/03/claude-extension-flaw-enabled-zero.html)
  - Found by Oren Yomtov (Koi Security).
  - **Flaw 1:** the extension trusted messages from any `*.claude.ai` subdomain.
  - **Flaw 2:** an Arkose Labs CAPTCHA component on `a-cdn.claude.ai` accepted `postMessage` from any origin and put the `stringTable` field into `dangerouslySetInnerHTML` (DOM XSS).
  - **Attack:** an attacker page iframes the CAPTCHA, gets XSS on a claude.ai subdomain, and sends prompts to the extension as if the user typed them (e.g. exfiltrate conversations or secrets).
  - **Fix:** 1.0.41 (exact `claude.ai` origin match).
  - **Timeline:** reported Dec 27, 2025 (one source says Dec 26). Arkose patched Feb 19, 2026. Public Mar 26, 2026.
- **ClaudeBleed** [SECONDARY] — [CSO Online, May 8, 2026](https://www.csoonline.com/article/4168867/claude-in-chrome-is-taking-orders-from-the-wrong-extensions.html):
  - Found by LayerX (Aviad Gispan).
  - **Flaw:** `externally_connectable` trusted the claude.ai origin rather than the execution context, so any zero-permission extension injecting script into claude.ai could run arbitrary prompts with Claude's privileges. Demos included Drive file sharing, sending email, private-repo code theft and email exfiltration.
  - **v1.0.70 (May 6, 2026):** blocked remote commands only in standard mode, not "privileged" mode.
  - **Recommended fixes:** signed extension-to-page tokens, restricting `externally_connectable` to extension IDs, and binding approvals to one-time tokens.
- **Post-ClaudeBleed mitigation and Manifold bypass** [SECONDARY] — [SecurityWeek, Jul 14, 2026](https://www.securityweek.com/unpatched-claude-for-chrome-flaw-lets-extensions-read-gmail-calendar/); [Malwarebytes, Jul 2026](https://www.malwarebytes.com/blog/news/2026/07/claude-for-chrome-flaw-could-let-rogue-extensions-access-your-gmail):
  - **Mitigation:** Anthropic restricted external callers to a fixed set of pre-approved tasks; one search summary says "nine fixed task IDs baked into the bundle".
  - **Bypass:** Manifold found that task activation does not verify a real user click, calling it "six lines of JavaScript". In "Act without asking" mode it runs with no visible warning.
  - **Second issue:** the side panel can be launched straight into no-confirmation mode via a URL parameter (not currently exploitable).
  - Reported May 21, 2026. Manifold said none of the 8 subsequent versions (through 1.0.80) fixed it. Anthropic called the task list an "initial mitigation".
  - I found no confirmation of a later fix in the sources I read.
- **Operational limits [OFFICIAL]:**
  - JS modal dialogs (alert/confirm/prompt) block events and commands.
  - The MV3 service worker idles, breaking long sessions ("Receiving end does not exist").
  - "No tab available" race conditions.
  - The extension must be signed in to the same org as Claude Code.
  - It pauses on login pages and CAPTCHAs.
  - GIF recordings capture logged-in account details.
  - — [Claude Code docs](https://code.claude.com/docs/en/chrome)
- **[OFFICIAL]** Anthropic still advises avoiding banking, health records, credentials and financial transactions. Protections "are not foolproof", and Claude "may hallucinate, leading to unintended actions" — [claude.com/claude-in-chrome](https://claude.com/claude-in-chrome)
- **Community re-implementation benchmark [TEARDOWN, third party, self-reported]:** on 12 REAL tasks with Sonnet, the official extension and a clean-room harness were statistically indistinguishable cold (p=0.44 time, p=0.67 turns). The official extension had 0.31 s per-action overhead vs 0.12 s. Their best config passed 11/12 vs 8/12 for the official one, but they note 10–20% run-to-run noise. Context cost is about +1.9 s per turn per 100k tokens — [noemica-io/open-claude-in-chrome](https://github.com/noemica-io/open-claude-in-chrome)
- **Ratings [SECONDARY]:** about 3.6 stars (about 2,100 ratings) on the Web Store as of early Dec 2026 — [search summary of guides](https://ethanplus.ai/guides/claude-in-chrome)

### Inferences
- Design lessons for a competitor:
  - Never expose a privileged prompt channel to web origins via `externally_connectable`. If one is needed, pin it to extension IDs and require signed, one-time, user-gesture-bound tokens.
  - Never let a URL parameter select the permission mode.
  - Verify `isTrusted` user gestures for any externally triggered task.
- The CDP `chrome.debugger` approach inherits the debugger's fragility (dialogs, detach on DevTools open, infobar). Service-worker idling needs keep-alives (offscreen document, or native port keep-alive).

### Gaps
- No verified primary LayerX or Manifold write-ups were fetched (koi.ai now redirects to Palo Alto Networks; dev.to returned 404). Details rely on press coverage.
- I did not read Hacker News or Reddit threads, so community UX complaints beyond the Web Store rating are not captured.
- The status of the Manifold bypass after July 2026 is unknown.
