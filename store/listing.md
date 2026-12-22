# Chrome Web Store listing

Paste these into the item's **Store listing** tab. Plain text only: the store does not render Markdown.

## Name

Superficial Control

(From `extension/manifest.json`. The store takes the name from the manifest.)

## Short description

From the manifest's `description` field, at most 132 characters (this is 96):

> Let AI agents and models drive your real Chrome, with every click and keystroke shown on screen.

## Detailed description

No lists of brand names (providers, models, agent apps): the store rejected 0.3.1 on 2026-12-16 for "excessive keywords" (Yellow Argon). Say "most major AI providers" and "coding agents that support MCP" instead.

```
Superficial lets AI agents work in real Chrome, and shows you every action as it happens.

Coding agents that support MCP, and plain scripts, can drive it through a free local bridge. The built-in side panel does the same with a model you bring.

WHAT'S NEW IN 0.4.1
• A browser of their own for your agents, if you want one (macOS, with Google Chrome): when a coding agent first needs the browser, you are asked where it should work. Keep it in the Chrome you are using, with your sign-ins, or give it a separate browser: a second Chrome window that keeps its own sign-ins, starts by itself in the background and is set up in two clicks. One tick makes your answer the one for every agent, and a button on an agent's card in the side panel moves it to the other browser at any time.
• Safer permissions: when you allow a site, that answer counts for that site only, even if the page moves to another one while you decide. Buttons such as "Delete API key" now ask first, and taking a site off your list applies to every agent at once.
• Passwords stay hidden from agents also after a page's own "show password" button is pressed.
• The card that asks for your help works on top of sign-in pop-ups, and a page cannot hide it or press it for you.
• Clicks inside embedded frames, drags and file uploads land where they should, or the agent is told why not.
• The side panel works again with the newest models of the major providers, and shows the provider's own message when something fails.
• When a permission question comes while you are in another app, it waits in the background with a notification, and does not take your keyboard.

IN 0.3.4
• Easier setup: one command to paste into Terminal, and nothing to install first. If your Mac has no Node.js, setup brings its own copy from nodejs.org, checked against its published checksums. No browser restart needed.
• The welcome page walks you through it step by step: how to open Terminal, how to restart each agent, and how to stop the per-site questions.
• Setup tells your agents to use these tools for browser tasks, and finds them even when they are installed somewhere unusual.
• A Log in the side panel lists what each agent did, newest first. It keeps what was clicked and where, never what was typed.

IN 0.3.3
• Asks before the agent buys, pays or deletes something: a window shows what it is about to press, and nothing happens until you allow it. You can widen this to sending, posting and changing settings, or turn it off.
• A new site setting, "Ask only for sensitive sites": everyday reading needs no question, while banking, payment, health and account pages, and any password or card field, still ask you first.
• Agents can download files: from a link or from the button that starts the download, with your sign-ins, and they get the saved file to work with. This needs Chrome's "Manage your downloads" permission; an agent only sees the files it downloaded itself.
• At a sign-in the agent now waits for you, up to 10 minutes (you can change this in settings), and carries on by itself when you press Done.
• Works on more of the web: controls inside embedded frames from other sites, sliders, date pickers, pages that are still loading data, and clicks on something covered by a pop-up are reported instead of lost.
• Long pages are read in shorter, folded replies, so agents use fewer tokens and finish faster.
• A clearer outline around the tab the agent is using.

IN 0.3.1
• Connect a model in a couple of taps: pick your provider, follow its short steps, and the connection is checked before it is saved.
• One-command setup for coding agents (see below).
• The cursor and status stay on screen while the agent thinks, so you can always see who is in control.
• Pause any agent from a button on the page.
• The hand-over card tells you if the agent stopped waiting, so you know to tell it to go on.
• More reliable with smaller, cheaper models: dropdowns that sites draw themselves can be read and set, unlabeled fields get names, a click that submits waits for the next page, and a new search tool finds things on the page without reading it again.
• Shorter name in the toolbar: Superficial.

WATCH IT WORK
• An outline around the tab in that agent's own colour
• A cursor with the agent's name that glides to each target
• The target highlighted, with a ripple on each click
• A status line saying what it's doing, with a Pause button
Each agent gets its own coloured tab group and can only touch the tabs it opened.
The side panel is an Agents dashboard: which agent controls which tabs, its live status, and a Pause and Resume button for each one.

SIGN-INS STAY WITH YOU
When the agent reaches a login, two-factor check, CAPTCHA or a decision it shouldn't make, it hands you the tab and waits. You finish, press "Done", and it carries on. Password fields are masked: the agent is told a field is filled, never what is in it.

YOU DECIDE WHICH SITES
The first time an agent reads or acts on a site, a window asks: "Always allow on this site", "Allow for this session" or "Don't allow". In the side panel settings you can instead have it ask only for sensitive sites (banking, payments, health, accounts), and choose whether it asks before the agent buys, pays or deletes something. Change your mind any time.

FAST AND COMPACT
• The model reads a page as one line per element with a stable reference, several times smaller than a raw page dump
• Clicks and typing arrive as real mouse and keyboard events
• Each action answers with only what changed, so the model rarely needs to read the page again
• Several actions per model call
• Handles dialogs, pop-up tabs, frames, custom dropdowns, file uploads, downloads and drag and drop

BRING YOUR OWN MODEL TO THE SIDE PANEL
The Ask view is a built-in chat agent. Click the toolbar icon, open the settings and press your provider. Most major AI providers are supported, as well as a model running on your own computer and any compatible address. Each one shows the few steps it needs: paste a key, or sign in. Your key stays in this browser profile and is sent only to the provider you chose; Disconnect removes it.

CONNECT A CODING AGENT
Coding agents that support MCP reach the extension through a free local bridge. On install, a welcome page opens with the setup command and turns green when it works. One command to paste into Terminal (macOS), with nothing to install first:
  curl -fsSL https://raw.githubusercontent.com/hourafter4/superficialcontrol/main/install.sh | sh
Or, with Node.js 22 or later: npx -y superficial-control setup. Or set it up from the source code on GitHub (link below). Setup registers the bridge with Chrome and adds the browser tools to the agents it finds on your computer. The bridge talks to the extension over Chrome native messaging and a private local socket. It opens no network port.

PRIVACY
LYSIU runs no servers and collects nothing: no analytics, no telemetry, no account. Page content goes only to the agent you connected or the model provider you configured, and only on sites you allowed. No code is loaded from the internet.

GOOD TO KNOW
• Chrome shows a "started debugging this browser" bar while an agent acts. That is how real input works and it cannot be hidden.
• This is an early release. Only point agents at sites and tasks you would trust them with.

Open source under Apache-2.0: https://github.com/hourafter4/superficialcontrol
Superficial is a LYSIU project: https://lysiu.com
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
