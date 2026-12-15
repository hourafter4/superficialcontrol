# Chrome Web Store listing

Paste these into the item's **Store listing** tab. Plain text only: the store does not render Markdown.

## Name

Superficial Control

(From `extension/manifest.json`. The store takes the name from the manifest.)

## Short description

From the manifest's `description` field, at most 132 characters (this is 96):

> Let AI agents and models drive your real Chrome, with every click and keystroke shown on screen.

## Detailed description

```
Superficial Control lets AI agents work in the Chrome you already use, and shows you every action as it happens.

Coding agents that support MCP, and plain scripts, can drive it through a free local bridge. The built-in side panel does the same with a model you bring.

WATCH IT WORK
• An outline around the tab in that agent's own colour
• A cursor with the agent's name that glides to each target
• The target highlighted, with a ripple on each click
• A status line saying what it's doing
Each agent gets its own coloured tab group and can only touch the tabs it opened.
The side panel is an Agents dashboard: which agent controls which tab group and tabs, its live status, and a Pause and Resume button for each one.

SIGN-INS STAY WITH YOU
When the agent reaches a login, 2FA, a CAPTCHA or a decision it shouldn't make, it hands you the tab and waits. You finish, press "Done, continue", and it carries on. Password fields are masked: the agent is told a field is filled, never what is in it.

YOU DECIDE WHICH SITES
The first time an agent reads or acts on a site, a window asks: "Always allow on this site", "Allow for this session" or "Don't allow". Change your mind any time in the side panel settings.

FAST AND COMPACT
• The model reads a page as one line per element with a stable reference, several times smaller than a raw page dump
• Clicks and typing arrive as real mouse and keyboard events
• Several actions per model call
• Handles dialogs, pop-up tabs, iframes, shadow DOM, file uploads and drag and drop

BRING ANY MODEL TO THE SIDE PANEL
The Ask view is a built-in chat agent. Click the toolbar icon, open the settings and press your provider: OpenRouter, OpenCode, Claude, ChatGPT models, DeepSeek, Gemini, Groq, Mistral, xAI, a model on your own computer through Ollama, or any other OpenAI-compatible or Anthropic address. Each one shows the few steps it needs: paste a key, or sign in with OpenRouter. Connect checks the model before it saves it. Your key stays in this browser profile and is sent only to the provider you chose; Disconnect removes it.

CONNECT AN AGENT HARNESS
Agent harnesses reach the extension through a free local bridge. On install, a welcome page opens with the setup command and shows "bridge connected" when it works. One command, with Node.js 22 or later:
  npx -y superficial-control setup
Or, to set up from the source code on GitHub:
  git clone https://github.com/hourafter4/superficialcontrol && cd superficialcontrol && npm install --omit=dev && npm run setup
Setup registers the bridge with Chrome and adds the "sc" MCP server to every agent it finds. Restart the browser once. The bridge talks to the extension over Chrome native messaging and a private Unix socket. It opens no network port.

PRIVACY
LYSIU runs no servers and collects nothing: no analytics, no telemetry, no account. Page content goes only to the agent you connected or the model provider you configured, and only on sites you allowed. No code is loaded from the internet.

GOOD TO KNOW
• Chrome shows a "started debugging this browser" bar while an agent acts. That is how real input works and it cannot be hidden.
• This is an early release. Only point agents at sites and tasks you would trust them with.

Open source under Apache-2.0: https://github.com/hourafter4/superficialcontrol
Superficial Control is a LYSIU project: https://lysiu.com
```

## Category

Productivity › Developer Tools

## Language

English

## Links

- Homepage: https://github.com/hourafter4/superficialcontrol
- Support: https://github.com/hourafter4/superficialcontrol/issues
- Privacy policy: https://github.com/hourafter4/superficialcontrol/blob/main/PRIVACY.md

## Images

All in `store/images/`, made by `node store/images/render.mjs`:

| File | Store slot |
|---|---|
| `screenshot-1-any-agent.png` | Screenshot 1 (1280×800) |
| `screenshot-2-every-agent-its-colour.png` | Screenshot 2 |
| `screenshot-3-sign-in-stays-with-you.png` | Screenshot 3 |
| `screenshot-4-any-model-side-panel.png` | Screenshot 4 |
| `screenshot-5-compact-page-reads.png` | Screenshot 5 |
| `promo-small-440x280.png` | Small promo tile |
| `marquee-1400x560.png` | Marquee promo tile |

The store icon (128×128) comes from the package: `extension/icon128.png`.
