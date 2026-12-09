# Landscape: browser-agent products and OSS competitors to a "universal" Claude-for-Chrome-style extension

Research date: 2026-12-09. GitHub star counts were pulled with the GitHub API on 2026-12-09 (exact figures below). "Last push" is the repo's `pushed_at` value. Many 2026 secondary sources disagree on details, and these are flagged inline.

GitHub API snapshot (2026-12-09). Columns: repo | stars | licence | last push | self-description.
- browser-use/browser-use | 123,115 | MIT | 2026-12-09 | "Stealth browser infrastructure for AI agents. 90.5% through bot walls on Stealth Bench V2" (the project now positions itself as stealth infrastructure) — [GitHub](https://github.com/browser-use/browser-use)
- ChromeDevTools/chrome-devtools-mcp | 62,571 | Apache-2.0 | 2026-12-09 | "Chrome DevTools for coding agents" — [GitHub](https://github.com/ChromeDevTools/chrome-devtools-mcp)
- vercel-labs/agent-browser | 55,943 | Apache-2.0 | 2026-12-09 | "Browser automation CLI for AI agents" — [GitHub](https://github.com/vercel-labs/agent-browser)
- lightpanda-io/browser | 42,991 | AGPL-3.0 | 2026-12-09 | headless browser built for AI — [GitHub](https://github.com/lightpanda-io/browser)
- microsoft/playwright-mcp | 40,813 | Apache-2.0 | 2026-12-07 — [GitHub](https://github.com/microsoft/playwright-mcp)
- bytedance/UI-TARS-desktop | 39,612 | Apache-2.0 | 2026-10-09 — [GitHub](https://github.com/bytedance/UI-TARS-desktop)
- jackwener/OpenCLI | 32,987 | Apache-2.0 | 2026-12-09 | "Make Any Website your CLI & automate your logged-in Chrome for AI agents (Claude Code, Cursor, MCP). 170+ built-in site adapters" — [GitHub](https://github.com/jackwener/OpenCLI)
- alibaba/page-agent | 29,801 | MIT | 2026-12-09 — [GitHub](https://github.com/alibaba/page-agent)
- browserbase/stagehand | 26,298 | MIT | 2026-12-08 — [GitHub](https://github.com/browserbase/stagehand)
- Skyvern-AI/skyvern | 23,650 | AGPL-3.0 | 2026-12-09 — [GitHub](https://github.com/Skyvern-AI/skyvern)
- browser-use/web-ui | 16,688 | MIT | 2026-11-30 — [GitHub](https://github.com/browser-use/web-ui)
- browseros-ai/BrowserOS | 14,644 | AGPL-3.0 | 2026-12-08 | "The browser built for your agents!" — [GitHub](https://github.com/browseros-ai/BrowserOS)
- nanobrowser/nanobrowser | 14,519 | Apache-2.0 | 2026-12-04 — [GitHub](https://github.com/nanobrowser/nanobrowser)
- hangwin/mcp-chrome | 12,578 | MIT | 2026-01-06 (about 11 months without a push, so likely stale) | extension-based MCP server — [GitHub](https://github.com/hangwin/mcp-chrome)
- microsoft/magentic-ui | 10,138 | MIT | 2026-12-03 (now "MagenticLite") — [GitHub](https://github.com/microsoft/magentic-ui)
- steel-dev/steel-browser | 8,080 | Apache-2.0 | 2026-12-09 — [GitHub](https://github.com/steel-dev/steel-browser)
- BrowserMCP/mcp | 7,469 | Apache-2.0 | 2026-11-12 — [GitHub](https://github.com/BrowserMCP/mcp)
- AgentDeskAI/browser-tools-mcp | 7,349 | MIT | 2026-10-28 — [GitHub](https://github.com/AgentDeskAI/browser-tools-mcp)
- webmachinelearning/webmcp | 5,122 | (no SPDX licence) | 2026-12-08 — [GitHub](https://github.com/webmachinelearning/webmcp)
- browserbase/mcp-server-browserbase | 3,395 | Apache-2.0 | 2026-07-20 — [GitHub](https://github.com/browserbase/mcp-server-browserbase)
- ServiceNow/BrowserGym | 1,460 | 2026-11-18 — [GitHub](https://github.com/ServiceNow/BrowserGym)
- AIPexStudio/AIPex | 1,287 | MIT | 2026-08-26 | "Alternative to Manus Browser Operator, Claude Chrome and Agent Browser" — [GitHub](https://github.com/AIPexStudio/AIPex)
- TaxyAI/browser-extension | 1,277 | MIT | 2025-01-15 (dormant, about 2 years) | "Automate your browser with GPT-4" — [GitHub](https://github.com/TaxyAI/browser-extension)
- EmergenceAI/Agent-E | 1,259 | MIT | 2026-05-04 (slowing) — [GitHub](https://github.com/EmergenceAI/Agent-E)

---

## 1. Open-source, model-agnostic extensions, browsers and frameworks

### Takeaway
The open-source field has split into three groups:
- **Model-agnostic in-browser agents** with their own LLM loop and bring-your-own (BYO) keys: Nanobrowser, page-agent, AIPex, the BrowserOS built-in agent. Most do *not* expose MCP or an API for outside harnesses. page-agent has a beta MCP server, and BrowserOS does expose one.
- **Harness-facing bridges** that let an external agent drive your real, logged-in Chrome over MCP or a CLI, with no LLM inside: BrowserOS neo, chrome-use, OpenCLI, BrowserMCP, mcp-chrome, open-claude-in-chrome, Browser Use's Browser Harness, Opera Neon's MCP Connector, chrome-devtools-mcp, playwright-mcp.
- **Developer SDKs and cloud infrastructure**: browser-use, Stagehand, Skyvern, Steel, Browserbase.

Nobody clearly owns "one extension that is both a polished BYO-model side-panel agent *and* a first-class MCP/CLI endpoint any harness can attach to, with Claude-in-Chrome-grade safety". BrowserOS is closest, but it is a Chromium fork, not an extension. chrome-use is closest as an extension, but it is tiny (285 stars).

### Cited findings

**Nanobrowser** (Chrome/Edge extension, Apache-2.0, 14.5k stars)
- Side-panel chat. Each task runs in its own tab group, and several can run in parallel. The agent sits on a deterministic browser-control layer that "has no AI model in it" — [GitHub README](https://github.com/nanobrowser/nanobrowser)
- BYO models. Cloud: Anthropic, OpenAI, Gemini, AWS Bedrock, OpenRouter, xAI, DeepSeek, Mistral, any OpenAI-compatible endpoint. Local: Ollama, LM Studio, llama.cpp and vLLM through the OpenAI-compatible provider. Models must support tool calling — [GitHub README](https://github.com/nanobrowser/nanobrowser)
- Perception: each element gets a stable ID, and stale IDs fail rather than mis-click. Actions go through `chrome.debugger` as real input, after checks for visibility, stability, enabled state and overlap. Vision models can read screenshots — [GitHub README](https://github.com/nanobrowser/nanobrowser)
- Safety UX: "Ask" and "Auto" permission modes, plus per-site Allow/Ask/Block rules — [GitHub README](https://github.com/nanobrowser/nanobrowser)
- **No MCP server or public API for external harnesses** is mentioned. It is free, and users pay only their own provider costs — [GitHub README](https://github.com/nanobrowser/nanobrowser)
- Note: earlier versions described a Planner/Navigator multi-agent design. The current README no longer does (this is from my prior knowledge and was not re-verified).

**BrowserOS / "BrowserOS neo"** (Chromium fork, AGPL-3.0, 14.6k stars)
- A Chromium fork (credits Chromium and ungoogled-chromium). Chrome extensions work, and bookmarks and passwords import in one click. It runs a local server at 127.0.0.1, and each agent gets its own tab group — [README](https://raw.githubusercontent.com/browseros-ai/BrowserOS/main/README.md)
- Positioning: "any agent that speaks MCP can connect". One-click setup for Claude Code, Codex, Cursor, OpenCode, Antigravity, VS Code and Zed, and Claude Desktop through a one-file extension — [README](https://raw.githubusercontent.com/browseros-ai/BrowserOS/main/README.md); [docs: use with Claude Code](https://docs.browseros.com/features/use-with-claude-code)
- Its own agent can run on Ollama (`OLLAMA_ORIGINS="*" ollama serve`, example model gpt-oss:20b) and on LM Studio — [BrowserOS Ollama docs](https://docs.browseros.com/local-LLMs/ollama)
- Perception: reads pages "as short text rather than screenshots" to save tokens — [README](https://raw.githubusercontent.com/browseros-ai/BrowserOS/main/README.md)
- Self-reported: about 63% faster and 40% fewer tokens than the built-in browsers in Claude and ChatGPT, about 96% task completion. The README calls these approximate and says the write-up is unpublished. It also compares itself against chrome-devtools-mcp and playwright-mcp — [README](https://raw.githubusercontent.com/browseros-ai/BrowserOS/main/README.md)
- Its "why not" table frames competitors as: headless drivers (no logins), cloud browsers (blocked IPs, sign-in friction), AI browsers (tied to one AI) — [README](https://raw.githubusercontent.com/browseros-ai/BrowserOS/main/README.md)
- An older README variant described a Bun server exposing "53+ MCP tools", so product naming has shifted — [search summary of BrowserOS repos/docs](https://github.com/browseros-ai/browseros-server)
- Show HN thread: commenters praised that the MCP server "works out of box", and one used a local Ollama model — [HN](https://news.ycombinator.com/item?id=46721474)

**page-agent** (Alibaba, MIT, 29.8k stars)
- An in-page JavaScript GUI agent. It needs no extension, Python or headless browser. Perception is DOM-as-text ("No screenshots. No multi-modal LLMs"). Its DOM-processing code and prompts are adapted from browser-use — [GitHub](https://github.com/alibaba/page-agent)
- BYO OpenAI-compatible models, including local ones. The example uses Qwen through DashScope. An optional Chrome extension adds multi-tab and multi-page tasks, and a **beta MCP server** lets external agent clients control the browser — [GitHub](https://github.com/alibaba/page-agent)

**browser-use** (MIT, 123k stars; plus Cloud, web-ui at 16.7k, and Browser Harness)
- Python library: the agent owns the loop and drives Chrome over CDP. It also ships its own models (bu-1-0, bu-2-0). The library scored 63.3% on its vendor suite, BU Bench V1. The cloud scored 97% on Online-Mind2Web (vendor-run, vendor-judged) — [Digital Applied, 2026-08-04](https://www.digitalapplied.com/blog/open-source-browser-computer-use-agents-2026); [browser-use blog](https://browser-use.com/posts/online-mind2web-benchmark)
- **Browser Harness** (MIT) lets Claude Code drive your existing Chrome with **no extension**. The agent writes missing helper functions itself and saves learned "site skills" (180 sites listed). Controlled tabs get a 🐴 prefix. Driving your own Chrome is free, and cloud browsers cost $0.06 per browser-hour. It is pitched explicitly at users on an API key or another provider, which Claude in Chrome does not support — [browser-use.com/claude-in-chrome](https://browser-use.com/claude-in-chrome)
- Pricing has moved. March 2026: "Cloud is now free to start" — [changelog](https://browser-use.com/changelog/3-4-2026). A third-party capture (2026-11-06) lists pay-as-you-go at $0.02 per browser-hour — [usagepricing](https://www.usagepricing.com/blueprint/browser-use). These conflict with the $0.06 figure above, so verify on the [official pricing page](https://browser-use.com/pricing).
- The cloud MCP server exposes 6 tools (third-party) — [AgentsIndex](https://agentsindex.ai/browser-use.md)
- I found no first-party browser-use Chrome extension.

**Stagehand / Browserbase** (MIT, 26.3k stars)
- v3 (about 2025-10-29): a CDP-native rewrite with no Playwright dependency. It can drive any CDP endpoint or a local browser without Browserbase — [Browserbase blog](https://browserbase.com/blog/stagehand-v3)
- **v4 (2026-08-10): target management, state tracking and CDP dispatch moved into a browser *extension*** next to the page. The TypeScript, Python and Go SDKs are thin RPC clients exchanging JSON "in the same format MCP uses". Domain policy is enforced in the browser at the request level. Custom models implement `model.generate()`. `agent()` was removed in favour of a single `Locator`. The post mentions WebMCP support — [Stagehand v4 blog](https://browserbase.com/blog/stagehand-v4)
- Online-Mind2Web results depend heavily on the model pairing: 65% with Gemini 2.5 computer-use and 55% with Claude Sonnet 4.5 — [Digital Applied](https://www.digitalapplied.com/blog/open-source-browser-computer-use-agents-2026)
- The hosted Browserbase MCP server moved to managed infrastructure in March 2026 — [search summary / Browserbase changelog](https://www.browserbase.com/changelog/page/2)

**Skyvern** (AGPL-3.0, 23.7k stars)
- Vision-first ("reads the page the way a person does"), deployed as a Docker Compose stack. Supports BYO OpenAI, Anthropic, Gemini and Ollama. Skyvern 2.0 scored 64.4% on WebBench (5,750 tasks; Skyvern co-authored the benchmark) — [Digital Applied](https://www.digitalapplied.com/blog/open-source-browser-computer-use-agents-2026)
- Ships an MCP server so Claude or Cursor can run Skyvern tasks — [Skyvern blog, May 2026](https://skyvern.com/blog/skyvern-mcp-vs-stagehand-compared-ai-browser-automation/)

**chrome-use** (Apache-2.0, 285 stars) — the closest architectural analogue to the target product
- A fork of vercel-labs/agent-browser. It pairs a CLI with a Chrome extension (`chrome.debugger`), connected over **native messaging**: no network socket, token or remote server. It also runs as an MCP stdio server — [GitHub](https://github.com/leeguooooo/chrome-use)
- Works with any shell-capable agent (Claude Code, Cursor, Codex, scripts) and with MCP hosts (Claude Desktop, ChatGPT connectors, n8n, Dify). Its built-in side panel *runs Codex, Claude Code, OpenCode or Pi* as the brain — [GitHub](https://github.com/leeguooooo/chrome-use)
- Each session gets a coloured tab group, and agents can act only on tabs their session owns. Perception options: interactive snapshots with element refs, diff snapshots, semantic `find`, annotated screenshots, and post-action observation. Approval gates cover clipboard and sensitive actions. Secrets are excluded from recordings. Integrates with Bitwarden and 1Password — [GitHub](https://github.com/leeguooooo/chrome-use)

**open-claude-in-chrome** (MIT, 306 stars)
- A clean-room reimplementation of Claude in Chrome. It removes the official domain blocklist (the README says 58 domains in 11 categories) and works in any Chromium browser (Chrome, Edge, Brave, Arc, Opera, Vivaldi) — [GitHub](https://github.com/noemica-io/open-claude-in-chrome)
- Architecture: an MV3 extension doing CDP automation, a native-messaging host, and a Node MCP server that Claude Code spawns over stdio. It exposes about 18 to 28 tools (the README is inconsistent): `navigate`, `computer`, `read_page`, `get_page_text`, `find`, `form_input`, `javascript_tool`, `file_upload`, `read_console_messages`, `read_network_requests`, `tabs_*`, `gif_creator` and others. **Still Claude Code-only**, so it is not model-agnostic — [GitHub](https://github.com/noemica-io/open-claude-in-chrome)
- Inference: Claude in Chrome's tool schema is now effectively a de facto reference API that others clone.

**Other bridges and MCP servers** (none has an LLM inside; they rely on an external harness)
- **chrome-devtools-mcp** (Google, 62.6k stars). Google markets it as "Chrome DevTools for agents": console, network and accessibility tree, available for Antigravity and "20+ other coding agents" — [Chrome I/O 2026 blog](https://developer.chrome.com/blog/chrome-at-io26). It needs debug profiles, unlike BrowserOS according to BrowserOS's docs — [BrowserOS docs](https://docs.browseros.com/features/use-with-claude-code)
- **playwright-mcp** (Microsoft, 40.8k stars): "Tooling, not an agent; your existing agent supplies the loop" — [Digital Applied](https://www.digitalapplied.com/blog/open-source-browser-computer-use-agents-2026)
- **vercel-labs/agent-browser** (55.9k stars), a CLI for agents. **OpenCLI** (33k stars) offers 170+ site adapters on top of logged-in Chrome for Claude Code, Cursor and MCP — [GitHub API snapshot above]
- **BrowserMCP** (7.5k), **mcp-chrome** (12.6k, last push 2026-01), **browser-tools-mcp** (7.3k): extension-based MCP servers — [GitHub API snapshot above]
- **AIPex** (MIT, 1.3k): positions itself as an "alternative to Manus Browser Operator, Claude Chrome and Agent Browser", privacy first — [GitHub](https://github.com/AIPexStudio/AIPex)
- **Kilo Code** browser side panel: a vendor claim of 500+ models across 60+ providers with remote MCP tools (vendor source, unverified) — [Kilo](https://kilo.ai/articles/best-ai-browser-extensions)
- **Yurei**: a Show HN (~2026-09-07) pitched as "like Claude in Chrome but for any model and harness". It got 4 points and 0 comments. It decouples the "interface layer from the reasoning engine" and has a landing page at yurei-ai.com. No repo, licence or harness mechanism was found — [ClawdBytes](https://clawdbytes.com/article/2026-09-07-show-hn-yurei-like-claude-in-chrome-but-for-any-model-and-harness). **This is the exact pitch of the planned product, but it showed no traction.**

**Legacy or stale projects**
- **TaxyAI**: last push 2025-01, GPT-4-era, dormant — [GitHub API](https://github.com/TaxyAI/browser-extension)
- **Agent-E**: last push 2026-05. The company now pushes a hosted "web automation API" — [GitHub API](https://github.com/EmergenceAI/Agent-E)
- **LaVague**: 6.4k stars, no push since 2025-01-21, dormant — [Digital Applied](https://www.digitalapplied.com/blog/open-source-browser-computer-use-agents-2026)
- **Fellou**: closed-source agentic browser. Users can inspect and edit the planned workflow before it runs and intervene at any step. Uses logged-in sessions (Salesforce, LinkedIn, Reddit) and "agentic memory". No pricing or model details found — [NoHacks, updated 2026-11-29](https://nohacks.co/blog/agentic-browser-landscape-2026)

### Inferences
- **Perception approach.** The OSS mainstream has converged on DOM or accessibility-tree text plus indexed element refs, with screenshots as a fallback (Nanobrowser, page-agent, BrowserOS, chrome-use, Claude in Chrome's `read_page`/`find`). Vision-first is mostly Skyvern and computer-use-model products. "Text snapshot first, pixels on demand" is table stakes.
- **Transport patterns.** There are three, and each has a tradeoff:
  - (a) a CDP remote-debugging port: chrome-devtools-mcp, Browser Harness. It needs a debug profile and gives a weaker security story.
  - (b) extension plus native messaging plus a local MCP: Claude in Chrome, open-claude-in-chrome, chrome-use. Chrome shows the debugger infobar.
  - (c) a forked browser with a built-in MCP server: BrowserOS, Opera Neon.

  An extension using native messaging is the only option that works in the user's existing Chrome profile without a debug port or a browser switch.
- **The integration gap.** The "BYO-model side panel" projects (Nanobrowser) and the "harness bridge" projects (BrowserMCP, chrome-use, Browser Harness) are mostly separate products. A product doing both well, in a standard Chrome extension, is the open slot. chrome-use already sketches it (its side panel runs CLI agents), but it has negligible adoption.
- **Licences.** AGPL on BrowserOS and Skyvern deters embedding by commercial forks. An MIT or Apache extension is more embeddable.

### Gaps
- I found no reliable data on weekly active users or Chrome Web Store installs for Nanobrowser, BrowserMCP or AIPex.
- BrowserOS's current MCP tool count and transport in "neo" were not stated on the page fetched.
- Fellou's architecture, models and pricing could not be confirmed from a primary source.
- "OpenBrowser" was not specifically identified. Several projects use similar names, and none stood out.

---

## 2. Closed products: shared tool, permission and safety patterns

### Takeaway
All major vendors now ship an agent inside a browser surface tied to their own model and subscription:
- Anthropic: Claude in Chrome
- OpenAI: ChatGPT Chrome extension and desktop app, after Atlas was killed
- Google: Gemini auto browse
- Perplexity: Comet
- Microsoft: Edge, with Copilot Mode folded in
- Opera: Neon

The 2026 trend is from standalone AI browsers toward extensions and assistants inside Chrome (Atlas shut down after 292 days). It is also toward **opening the browser to external agents through MCP** (Opera Neon's MCP Connector, BrowserOS). Every closed product locks the brain to one vendor's models.

### Cited findings

**Claude in Chrome (Anthropic)**
- Timeline: preview for Max in August 2025; Pro, Team and Enterprise in December 2025; Quick Mode in March 2026; the side panel became a Cowork session on 2026-08-12; GA on 2026-08-26 — [NoHacks](https://nohacks.co/blog/agentic-browser-landscape-2026); [Anthropic GA blog](https://claude.com/blog/claude-in-chrome-generally-available)
- At GA it is on all paid plans, Chrome only (not other Chromium browsers, not mobile). Enterprise admins can restrict it to approved domains. Actions judged safe are **auto-approved using the same mechanism as Claude Code auto mode**, and users can switch back to per-action approval — [Anthropic GA blog](https://claude.com/blog/claude-in-chrome-generally-available)
- Safety stack:
  - A classifier compares each planned action (navigate, type) with the original request and blocks mismatches.
  - Probes scan tool results for prompt injection.
  - Attack success rate, measured before these safeguards: Opus 4.5 17.6%, Opus 5 3.8%. With them: 0% for Sonnet 5, Opus 5 and Mythos 5, and 0.3% for Fable 5 — [Anthropic GA blog](https://claude.com/blog/claude-in-chrome-generally-available)
  - Earlier reported figures: injection success cut from 23.6% to 11.2% — [NoHacks](https://nohacks.co/blog/agentic-browser-landscape-2026)
- Not covered by a BAA, and not recommended for pages with regulated data — [Claude Help Center](https://support.claude.com/en/articles/12902428-using-claude-in-chrome-safely)
- **It counts against the same plan limits as Claude and Claude Code and may use quota faster than chat** — [Claude troubleshooting (KO)](https://support.claude.com/ko/articles/12902405-chrome에서-claude-문제-해결)
- Harness lock-in: driving Claude in Chrome from Claude Code requires a Pro, Max, Team or Enterprise plan with `/login` (not an API key or cloud provider), and WSL is unsupported — [browser-use.com](https://browser-use.com/claude-in-chrome)
- Its Chrome Web Store rating was 2.8 during beta — [Gigazine 2026-08-27](https://gigazine.net/gsc_news/en/20260827-claude-chrome-available/). One security-rating site rates its debugger access "critical risk" — [chromeboard](https://chromeboard.com/extension/claude-fcoeoabgfenejglbffodgkkbkcdhcgfn)
- Incidents: a zero-click bug was reported via HackerOne in December 2025 and patched by February 2026. In August 2026 Zenity showed an injection escalating to account takeover, and Anthropic closed both reports as ineligible — [NoHacks](https://nohacks.co/blog/agentic-browser-landscape-2026) (secondary source)

**OpenAI: Atlas, then the ChatGPT Chrome extension**
- Atlas launched in October 2025. Its shutdown was announced 2026-07-09 and it began shutting down on Aug 9. The agent features moved to the redesigned ChatGPT desktop app (with ChatGPT Work and Codex) and to a new **ChatGPT Chrome extension** in Chrome's sidebar, which can do multi-step tasks across authenticated sites "when given permission" — [TechCrunch 2026-07-09](https://techcrunch.com/2026/07/09/openai-is-shutting-down-atlas-but-its-ai-browser-ambitions-are-still-growing/); [OpenAI Help](https://help.openai.com/articles/20001371); [Engadget](https://www.engadget.com/2212701/openai-browser-isnt-dead/)
- The ChatGPT extension had 2M users when Atlas was announced — [NoHacks](https://nohacks.co/blog/agentic-browser-landscape-2026)
- Incident: "Grand Theft Atlas" (Zenity Labs, August 2026), a zero-click hijack through a planted comment — [NoHacks](https://nohacks.co/blog/agentic-browser-landscape-2026) (secondary source)

**Google: Gemini in Chrome auto browse**
- Desktop launch 2026-01-28 on Gemini 3, for US AI Pro and Ultra subscribers, with a daily cap on agentic actions. It runs in a separate tab marked with a cursor and sparkle icon. Purchases and social posts pause for confirmation — [9to5Google](https://9to5google.com/2026/01/28/chrome-gemini-auto-browse/); [AI Wire Media](https://aiwiremedia.com/news/platforms-infrastructure/google-launches-auto-browse-gemini-powered-ai-agent-takes-control-of-chrome-workflows)
- Android announced 2026-05-12, with auto browse on Android from late June (4GB+ RAM, en-US). "Skills in Chrome" saves multi-step prompts as one-click tools. "Pointer-based prompting" was also announced — [Google blog](https://blog.google/products-and-platforms/products/chrome/bringing-chrome-ai-to-android/); [Chrome I/O 2026](https://developer.chrome.com/blog/chrome-at-io26)
- Pricing is about $20/month for AI Pro and about $100/month for Ultra (after the I/O price cut). US-only — [WTF Radar](https://wetheflywheel.com/en/radar/gemini-in-chrome-review/) (secondary source)
- Auto browse for Gemini Spark (2026-08-03) can use signed-in accounts and saved passwords — [David & Goliath](https://davidandgoliath.ai/daily-ai-briefing/gemini-spark-chrome-auto-browse-enterprise) (single secondary source)

**Perplexity Comet**
- Desktop July 2025, Android November 2025, iOS March 2026, Enterprise March 2026 (MDM silent deploy). Free — [NoHacks](https://nohacks.co/blog/agentic-browser-landscape-2026)
- Comet Plus is a $5 add-on. Pro is $20/month, and Max ($200/month) adds "Background Assistants" — [eesel](https://www.eesel.ai/blog/perplexity-comet-pricing). Sources conflict on whether Pro includes Plus, and on whether the free launch was 2025-10-02 or later.
- Incidents: "PleaseFix" (Zenity, March 2026) covered agent hijacking, local file access and credential theft, and a phishing attack completed in under 4 minutes. The Ninth Circuit vacated Amazon's injunction against Comet on 2026-08-04 — [NoHacks](https://nohacks.co/blog/agentic-browser-landscape-2026) (secondary source; not verified against primary sources)

**Microsoft Edge Copilot Mode**
- Launched July 2025. The brand was retired 2026-05-13 and its features folded into core Edge, still free. It has a privacy dashboard logging AI queries and a single toggle to disable all AI — [NoHacks](https://nohacks.co/blog/agentic-browser-landscape-2026)

**Opera Neon**
- Launched September 2025; public release December 2025 at $19.90/month; models Gemini 3 Pro and GPT-5.1. Agents: Neon Do, Make, ODRA (deep research) — [NoHacks](https://nohacks.co/blog/agentic-browser-landscape-2026)
- **MCP Connector (March/April 2026) lets external AI clients (Claude, ChatGPT, Lovable, n8n, OpenClaw) control the live Neon session.** Since August 2026 the **free** tier includes the MCP Connector and an "Opera Browser CLI" with token compression. The paid Standard plan is needed only for Neon's own AI. Access is authenticated with a secure MCP server URL — [Opera Neon news](https://operaneon.com/news/your-ai-agents-can-use-opera-neon-free-of-charge); [ghacks 2026-04-02](https://www.ghacks.net/2026/04/02/opera-neon-adds-mcp-connector-to-let-external-ai-tools-safely-control-live-browser-sessions/); [Neowin](https://www.neowin.net/news/opera-neon-now-lets-external-ai-agents-like-chatgpt-and-claude-control-your-browser/)
- The browser connector was extended to Opera One and Opera GX in April 2026 — [9to5Mac](https://9to5mac.com/2026/04/16/opera-extends-the-browser-connector-functionality-to-opera-one-and-opera-gx/)

**Dia (The Browser Company / Atlassian)**
- Beta June 2025. Atlassian's acquisition was announced 2025-09-04 (about $610M announced) and closed 2025-10-20. macOS on Apple Silicon only, with Windows promised for autumn 2026. Paid tier with a 14-day trial — [NoHacks](https://nohacks.co/blog/agentic-browser-landscape-2026)

**Others**
- Manus Browser Operator (Chrome/Edge extension, November 2025) — [NoHacks](https://nohacks.co/blog/agentic-browser-landscape-2026)
- Genspark: the source claims 169+ open-weight models run on-device and an MCP Store with 700+ integrations. Raised $160M at a $530M valuation — [NoHacks](https://nohacks.co/blog/agentic-browser-landscape-2026)
- Meta Muse has a Chrome extension that requests debugger access — [ShiftDelete](https://shiftdelete.net/en/meta-muse-chrome-extension)
- Firefox Smart Window entered beta 2026-08-18 — [NoHacks](https://nohacks.co/blog/agentic-browser-landscape-2026)
- Agentic traffic share: about 0.2% of web visits (Quantable, October–November 2026) — [NoHacks](https://nohacks.co/blog/agentic-browser-landscape-2026)

### Inferences (shared patterns)
- **Separate agent workspace.** Agents work in a dedicated tab or tab group with a visual marker: Gemini's sparkle cursor tab, tab groups in BrowserOS, Nanobrowser and chrome-use, Browser Harness's 🐴 prefix.
- **Tiered approval.** Approval has moved from per-action to classifier-gated auto-approval (Claude GA). Hard confirmation remains for purchases, posts, credentials and sends (Gemini). Per-site allow/ask/block lists exist in Nanobrowser, Claude and enterprise domain allowlists.
- **Vendor blocklists.** Blocklists for sensitive categories exist (Claude: 58 domains according to the open-claude-in-chrome README), and users route around them.
- **Prompt injection is the universal unsolved risk.** Every major product had a 2025–26 disclosure, mostly from Zenity. Defences include action/intent classifiers, content probes, and domain allowlists.
- **Monetisation is the vendor's own subscription with agent-action caps.** No closed product lets you bring your own model. Opera Neon is the partial exception, letting your outside agent bring its own model into its browser.

### Gaps
- There are no reliable user-count figures for Comet, Claude in Chrome, Gemini auto browse or Neon.
- I did not confirm what Edge's current agent actions are after the Copilot Mode brand retirement.
- Dia's agent and permission model is not documented in sources found.
- Several incident details (Zenity "PleaseFix", "Grand Theft Atlas") come from one secondary aggregator and should be verified against Zenity's posts.

---

## 3. Emerging standards and Chrome platform moves

### Takeaway
WebMCP is real but early. It is in a Chrome origin trial from Chrome 149 (announced at I/O on 2026-05-19), and **Chrome extensions can query and execute WebMCP tools through content scripts**. A universal extension could therefore be an early, model-agnostic WebMCP consumer, while today the only first-party consumer is (or soon will be) Gemini in Chrome. MCP Apps (MCP-UI merged with the OpenAI Apps SDK) is the official MCP UI extension. Chrome's Prompt API is stable, which allows an on-device fallback model. Policy and enterprise controls on `chrome.debugger` are tightening.

### Cited findings

**WebMCP**
- Described as "a proposed open web standard" exposing structured tools to browser agents. The origin trial starts in Chrome 149, and "Gemini in Chrome will soon support WebMCP APIs" — [Chrome I/O 2026 blog, 2026-05-19](https://developer.chrome.com/blog/chrome-at-io26)
- Official docs:
  - It has an Imperative API (tools defined in JS) and a Declarative API (annotated HTML forms).
  - **Chrome Extensions can query and execute WebMCP tools via content scripts.** Reference consumers are an "Example Agentic Chrome Extension" (local Node server with an AI SDK, or the client-side Prompt API) and a "Model Context Tool Inspector" extension using Gemini with a BYO key.
  - React, Angular and Vue have experimental support.
  - Security: tools run visibly, sensitive actions can trigger confirmation, and the `tools` Permissions Policy defaults to `self` — [Chrome docs: WebMCP](https://developer.chrome.com/docs/ai/webmcp)
- API naming: secondary sources say `navigator.modelContext` was deprecated in Chrome 150 in favour of `document.modelContext`, and was removed in Chrome 153 Dev. The trial end is reported as either Chrome 156 or 162 (early 2027), which conflict. Edge has had an origin trial since Edge 150 (July 2026). Safari has none. A local flag exists: `chrome://flags/#enable-webmcp-testing` — [richdevtools](https://richdevtools.com/articles/web/webmcp-origin-trial); [mcpplaygroundonline](https://mcpplaygroundonline.com/blog/what-is-webmcp). These are secondary and inconsistent; the official doc did not confirm the names.
- Spec repo: webmachinelearning/webmcp, 5,122 stars, active (last push 2026-12-08) — [GitHub](https://github.com/webmachinelearning/webmcp)
- Proposals in July 2026: `execute_tools` batching (several tool calls in one round trip) and worker-backed WebMCP tools that survive navigation and run without a visible tab — [Todd Schiller Extensibility Radar 2026-07-17](https://toddschiller.com/blog/extensibility-radar-2026-07-17.html)
- Stagehand v4 already cites WebMCP-driven pages — [Stagehand v4](https://browserbase.com/blog/stagehand-v4)

**Chrome built-in AI and agent tooling**
- The Prompt API became stable in Chrome 148, with multimodal input, structured output and JSON. Gemma 197M was announced for task-specific APIs. "Chrome DevTools for agents" (console, network and accessibility tree) was released for Antigravity and 20+ coding agents. "Modern Web Guidance" agent skills were announced — [Chrome I/O 2026](https://developer.chrome.com/blog/chrome-at-io26)

**Chrome policy changes affecting agent extensions**
- A Chrome Web Store policy update took effect 2026-08-01 with no grace period. It bans "extensions built to bypass the safety guardrails or usage limits of AI services" (and prediction-market betting extensions), and limits data collection to what is strictly necessary for the single purpose — [Extensibility Radar](https://toddschiller.com/blog/extensibility-radar-2026-07-17.html)
- In Chrome 155 (stable about 2026-10-06), on managed browsers, `chrome.debugger.attach()` can reject with "Host access is restricted by policy" or "Screenshot capture is restricted by policy" — [extensionlaunch.com](https://extensionlaunch.com/blog/chrome-155-extension-developers) (single secondary source)
- I found no Chrome Web Store rule specifically governing agent use of the `debugger` permission. Reviewers do flag broad permissions — [search summary](https://clicky-ai.com/blog/chrome-manifest-v3-ai-extensions-2026) (blog, unverified)

**Other cross-vendor proposals**
- Mozilla proposed a browser-mediated agent permission model (w3c/webextensions #1041, 2026-07-06). It covers requesting, granting, revoking and auditing agent access, including mid-action revocation. Chrome, Firefox and Safari had not triaged it — [Extensibility Radar](https://toddschiller.com/blog/extensibility-radar-2026-07-17.html)

**MCP Apps / MCP-UI**
- MCP Apps became the first official MCP extension on 2026-01-26 (`io.modelcontextprotocol/ui`), merging MCP-UI and the OpenAI Apps SDK — [MCP blog](https://blog.modelcontextprotocol.io/posts/2026-01-26-mcp-apps/)
- Adopted by Claude, ChatGPT, VS Code with Copilot, Goose, Postman and MCPJam — [Thoughtworks Radar](https://www.thoughtworks.com/en-de/radar/platforms/mcp-apps)
- MCP governance now sits under the Linux Foundation's Agentic AI Foundation (AAIF) — [InfoQ](https://infoq.com/news/2026/04/aaif-mcp-summit). Google's A2UI is a related declarative-UI effort — [Google Developers blog](https://developers.googleblog.com/en/a2ui-and-mcp-apps/)

### Inferences
- **WebMCP consumption is an open lane.** Today the reference consumers are demo extensions, and Gemini in Chrome is "soon". An extension that consumes WebMCP tools and re-exposes them as MCP tools to *any* harness (Claude Code, Codex, OpenCode, local agents) bridges the site-side standard to the agent-side standard. Google says WebMCP is separate from MCP; the bridge is the product.
- **Policy risk on wording.** The 2026-08-01 policy bans extensions that "bypass... usage limits of AI services". A product that lets Claude Code drive the browser without a Claude subscription is not a bypass, but marketing copy must avoid "unlock X without paying".
- **Enterprise risk on Chrome 155.** Admins can block `chrome.debugger`. A fallback path through content scripts, WebMCP or the accessibility tree would let the extension degrade gracefully.
- **Prompt API as a fallback brain.** The stable Prompt API (Chrome 148) means a zero-config on-device model can act as a safety classifier or a cheap planner without any API key.

### Gaps
- A2A's 2026 status relative to browser agents: no relevant source found.
- The exact WebMCP origin-trial end version (156 or 162) is unresolved.
- I could not confirm whether Gemini in Chrome actually consumes WebMCP tools as of December 2026.
- The official Chrome Web Store policy text was not retrieved; the wording comes via a secondary blog.

---

## 4. Benchmarks and reported scores

### Takeaway
The live-web benchmarks most used in marketing (WebVoyager, Online-Mind2Web) are saturated at 93 to 99%, mostly with self-reported or vendor-judged results. WebArena (about 74% top) and OSWorld-Verified (about 86 to 90% top) still separate systems.
- **Frontier closed models** (Claude 4.6/5.x family, GPT-5.4+, Gemini 3) and **large open-weight models** (Qwen3.8-Max, DeepSeek v3.2/V4, Kimi K3, MiMo) are competitive.
- **Small local models (7B–31B) remain weak** on web tasks unless fine-tuned. A "local model" mode is a privacy feature, not a parity feature.
- **Scores depend on the harness as much as the model** (Stagehand varied 55 to 65% by model).

### Cited findings

**Online-Mind2Web** (300 tasks, 136 live sites)
- Steel's index lists: Browser Use Cloud (bu-max) 97.0% (2026-03-25, self-reported and graded by its own agentic judge); GPT-5.4 Native Computer Use 93.0% (2026-03-05); "ABP + Claude Opus 4.6" 90.53% (2026-03-03); TinyFish 90.0% — [Steel leaderboard](https://leaderboard.steel.dev/results/); [browser-use post](https://browser-use.com/posts/online-mind2web-benchmark)
- Yutori's board (dated August 2026) lists Hark Handoff at 97.7% and Yutori Navigator n1.5 at 97.3% as the top human-evaluated entries — [Yutori](https://yutori.com/leaderboards/online-mind2web). The two boards' top entries conflict.
- Princeton HAL also hosts a board — [HAL](https://hal.cs.princeton.edu/online_mind2web)
- Stagehand: Gemini 2.5 computer-use 65%, Claude Sonnet 4.5 55% — [Digital Applied](https://www.digitalapplied.com/blog/open-source-browser-computer-use-agents-2026)

**WebVoyager**
- Om Labs "browser-control" on Claude Fable 5: 99.19% (June 2026). Alumnium 98.5%. H Company Surfer 2 97.1% (October 2025) — [Steel leaderboard](https://leaderboard.steel.dev/results/)

**WebArena** (self-hosted sites)
- WebTactix on **DeepSeek v3.2 (open weights)** 74.3% (February 2026). OpAgent 71.6%. ColorBrowserAgent 71.2% — [Steel leaderboard](https://leaderboard.steel.dev/results/)

**OSWorld-Verified**
- Qwen3.8-Max 86.1% (2026-08-03). Claude Mythos Preview 85.4%. Claude Mythos 5 85.0%. Open-weights Xiaomi MiMo-V2.6-Pro 82.0% — [Steel leaderboard](https://leaderboard.steel.dev/results/)
- One guide (2026-11-24) cites a top of 90.19% against a human baseline of 72.36% — [benchmarkingagents.com](https://benchmarkingagents.com/best-benchmarks-for-browser-agents/) (unverified)
- OSWorld 2.0: Claude Fable 5.1 77.9% (2026-09-01) — [Steel leaderboard](https://leaderboard.steel.dev/results/)
- An earlier open-weight reference: Qwen3 VL 235B 66.7% on OSWorld-Verified — [Digital Applied](https://www.digitalapplied.com/blog/open-source-browser-computer-use-agents-2026)

**BrowseComp** (agentic search)
- GPT-5.6 Sol Ultra 92.2%, GPT-6 Astra 91.5%, Kimi K3 91.2%. Open weights: DeepSeek-V4-Pro-Max 83.4%, Qwen3.5-397B-A17B 78.6%, Kimi K2.5 78.4% — [Steel leaderboard](https://leaderboard.steel.dev/results/)

**WebBench**
- Skyvern 2.0 64.4% (5,750 tasks; Skyvern co-authored the benchmark) — [Digital Applied](https://www.digitalapplied.com/blog/open-source-browser-computer-use-agents-2026)

**Small and local models**
- Untuned Qwen-2.5-7B-Instruct scored about 8% on WebArena, and a Go-Browse-trained 7B reached 21.7% — [arXiv 2506.03533](https://arxiv.org/pdf/2506.03533)
- A fine-tuned 9B reached 41.5 to 42.1% on WebArena — [arXiv 2604.07776](https://arxiv.org/html/2604.07776)
- On WebArena-Pro, Qwen 3.5 9B scored 3.8% at a 50-step budget — [arXiv 2611.17955](https://arxiv.org/pdf/2611.17955)
- Gemma-4-31B-it scored 25.0% on web tasks against 46.1% on terminal tasks. Qwen-3.6-27B trailed Gemini 3.1 Pro by about 34 points on web tasks — [arXiv 2604.00073](https://arxiv.org/pdf/2604.00073)
- Qwen3.5-397B-A17B scored 56.5% against 70.8% for a browser-tuned 27B — [arXiv 2608.17319](https://arxiv.org/pdf/2608.17319v1)
- Llama 3.3 70B scored 6.9% and Llama 3.1 405B 7.4% on TheAgentCompany — [arXiv 2412.14161](https://arxiv.org/pdf/2412.14161v2)

**Caveats noted by sources**
- "Scores on this page are not directly comparable across benchmarks" — [Steel](https://leaderboard.steel.dev/results/)
- Authentication (logins, 2FA, CAPTCHA) is the main production failure point, not reasoning. A 2025 COLM paper found frontier agents completed about 30% of live, uncurated tasks — [Digital Applied](https://www.digitalapplied.com/blog/open-source-browser-computer-use-agents-2026)

### Inferences
- **Lean on a self-run, honest comparison.** For positioning, a reproducible per-model scorecard is more credible than another saturated Online-Mind2Web claim: the same extension and harness, swapping Claude, GPT, Gemini, Qwen, DeepSeek and a local 8 to 30B model. No vendor publishes model-swap comparisons inside one harness, and a model-agnostic product is uniquely placed to do so.
- **Ship model-capability tiers.** These would be: local small model (summarise and extract only, or require confirmations), large open-weight model, frontier model. This avoids overpromising local autonomy.
- **Use authenticated real Chrome as an edge.** Working in the user's real, logged-in profile directly addresses the top production failure (auth), which cloud browsers struggle with.

### Gaps
- No independent third-party benchmark of Claude in Chrome, Comet, Gemini auto browse or Nanobrowser as products.
- The Online-Mind2Web #1 entry conflicts between Steel (bu-max 97.0%) and Yutori (Hark Handoff 97.7%). Several model names (Hark Handoff, Qwen3.8-Max) could not be independently verified.
- No Mind2Web 2 results were found on the index.

---

## 5. Market signals: pricing, complaints, unmet needs

### Takeaway
Pricing clusters around vendor subscriptions:
- $20/month (Gemini AI Pro, Perplexity Pro, Claude Pro)
- $100–200/month for heavy agent use (Gemini Ultra, Perplexity Max, Claude Max)
- $19.90/month for Opera Neon's own AI

Open-source extensions are free with BYO keys. The loudest pain points:
- usage-limit burn (browser actions eat subscription quota)
- vendor lock-in (Claude in Chrome needs a Claude subscription and Chrome only; Claude Code must use `/login`, not an API key)
- vendor blocklists
- security (prompt injection)

Demand for "attach my own CLI agent to my real browser" is evidenced by many small bridges, Opera Neon's free MCP Connector, BrowserOS's pivot, and a Show HN with the exact pitch. It is still fragmented, with no breakout extension.

### Cited findings
**Pricing**
- Claude in Chrome: no free tier; on paid plans; same limits as Claude and Claude Code; may use more quota than chat — [NoHacks](https://nohacks.co/blog/agentic-browser-landscape-2026); [Claude support](https://support.claude.com/ko/articles/12902405-chrome에서-claude-문제-해결)
- Gemini auto browse: AI Pro about $20/month, Ultra about $100/month, with a daily action cap, US-only — [WTF Radar](https://wetheflywheel.com/en/radar/gemini-in-chrome-review/); [9to5Google](https://9to5google.com/2026/01/28/chrome-gemini-auto-browse/)
- Perplexity: Comet free, Pro $20, Max $200 (Background Assistants), Enterprise from $40/seat. Plans changed several times in 2026, and users report unannounced limit tightening — [eesel](https://www.eesel.ai/blog/perplexity-comet-pricing); [usagepricing](https://www.usagepricing.com/blueprint/activity/perplexity-ai-2026-03-18-comet-free-plus-addon)
- Opera Neon: free tier includes the MCP Connector and Browser CLI for external agents; Standard plan for Neon's AI — [Opera Neon](https://operaneon.com/news/your-ai-agents-can-use-opera-neon-free-of-charge)
- Browser Use: free self-hosted harness; cloud browsers $0.02–0.06 per hour (sources conflict) — [browser-use.com](https://browser-use.com/claude-in-chrome); [usagepricing](https://www.usagepricing.com/blueprint/browser-use)

**Complaints**
- General Claude reviews on Trustpilot (April–May 2026, not Chrome-specific): limits hit after "5-6 prompts", "0% to 100% usage after two prompts", price complaints — [Trustpilot](https://uk.trustpilot.com/review/claude.ai?page=4) (anecdotal, self-selected)
- Claude in Chrome's Chrome Web Store rating was 2.8 in beta — [Gigazine](https://gigazine.net/gsc_news/en/20260827-claude-chrome-available/)
- open-claude-in-chrome exists explicitly to remove Claude in Chrome's 58-domain blocklist and its Chrome/Edge-only restriction — [GitHub](https://github.com/noemica-io/open-claude-in-chrome)
- Browser Use markets Browser Harness to people who "use an API key or another provider" or "don't want an extension" — [browser-use.com](https://browser-use.com/claude-in-chrome)

**Demand for harness-agnostic access**
- Opera added the MCP Connector so Claude, ChatGPT, n8n and OpenClaw can drive the live browser, then made it free in August 2026 — [Neowin](https://www.neowin.net/news/opera-neon-now-lets-external-ai-agents-like-chatgpt-and-claude-control-your-browser/); [PiunikaWeb 2026-08-16](https://piunikaweb.com/2026/08/16/opera-neon-lets-ai-agents-free/)
- BrowserOS repositioned as "the browser built for your agents" with one-click MCP setup for seven or more harnesses — [README](https://raw.githubusercontent.com/browseros-ai/BrowserOS/main/README.md)
- OpenCLI (33k stars) and agent-browser (56k) show strong pull for CLI-style browser control by coding agents — [GitHub API snapshot]
- Yurei's "Claude in Chrome for any model and harness" Show HN drew only 4 points (2026-09-07). The pitch alone did not get attention — [ClawdBytes](https://clawdbytes.com/article/2026-09-07-show-hn-yurei-like-claude-in-chrome-but-for-any-model-and-harness)

**Privacy and local operation**
- BrowserOS stresses that sessions, screenshots and history stay on disk, with opt-out telemetry. Nanobrowser runs locally with BYO keys. Sigma AI Browser runs locally by default — [BrowserOS README](https://raw.githubusercontent.com/browseros-ai/BrowserOS/main/README.md); [Nanobrowser](https://github.com/nanobrowser/nanobrowser); [NoHacks](https://nohacks.co/blog/agentic-browser-landscape-2026)

### Inferences (differentiation opportunities)
1. **A Chrome extension, not a fork.** BrowserOS and Opera Neon require switching browsers; Claude in Chrome locks the model; Nanobrowser lacks a harness API. Shipping in the user's existing Chrome profile (and other Chromium browsers) with *both* a BYO-model side panel *and* an MCP/CLI endpoint is the unclaimed combination.
2. **A harness adapter layer.** Ship one-command install for Claude Code, Codex, OpenCode, Cursor, Gemini CLI, Goose, Pi and Hermes-style agents over stdio MCP and a CLI, through native messaging with no open port (the chrome-use pattern). Optionally host a CLI agent *as* the side-panel brain (chrome-use already does this).
3. **Claude-in-Chrome-compatible tool schema.** Mirroring `read_page`, `find`, `computer`, `form_input`, `navigate` and `tabs_*` (as open-claude-in-chrome does) lets prompts and skills port across, while adding WebMCP tool passthrough as a differentiator.
4. **Bring the safety stack to any model.** Closed vendors gate safety on their own classifiers. A model-agnostic intent-versus-action classifier (possibly on-device via the Prompt API, or a cheap model), per-site Allow/Ask/Block, session-owned tab groups, a secret-redaction layer and an audit log would answer the "prompt injection plus other model" concern. Nobody in OSS markets a measured injection-resistance number.
5. **Per-model honesty.** Publish an in-harness, model-swap scorecard and capability tiers for local models, given the evidence that 7–31B models collapse on web tasks.
6. **Enterprise and policy resilience.** Design for Chrome 155's `chrome.debugger` restrictions with non-debugger fallbacks, and keep marketing clear of the 2026-08-01 "bypass AI usage limits" ban.
7. **Positioning risk.** The bridge layer is crowded and commoditising: Google ships chrome-devtools-mcp, Microsoft ships playwright-mcp, Opera's connector is free, and browser-use's harness is MIT. Differentiation must come from UX (side panel, handoff, replay), safety, and cross-harness polish, not raw MCP tool exposure.

### Gaps
- No Reddit or HN thread specifically quantifying Claude in Chrome complaints was retrieved. The Trustpilot material is general Claude feedback.
- No install or user numbers for Nanobrowser, BrowserMCP or chrome-use.
- No public pricing for Fellou or Dia's current tier.
- Whether the ChatGPT Chrome extension supports BYO model or external harnesses was not confirmed; presumably it does not.
