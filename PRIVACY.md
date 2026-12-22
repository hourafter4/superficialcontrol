# Privacy policy

**Superficial Control** (the Chrome extension and its local bridge) · by [LYSIU](https://lysiu.com)
Effective 22 December 2026.

## Short version

LYSIU runs no servers for Superficial Control and collects nothing. There is no analytics, no telemetry, no crash reporting and no account. What the extension reads from your pages goes only to the AI agent you chose to connect: a program on your own computer, or the model provider you configured yourself.

## What the extension handles

To do its job, the extension reads and acts on web pages in your browser when an agent asks it to:

- **Page content.** The text of the page, its links, buttons and form fields, and the values in those fields (including ones you or your browser filled in), in the tabs the agent works in. Password fields are masked: the extension tells the agent that one is filled, never its value. If you give an agent a credential to use, it types it for you, and the agent then knows it.
- **Tab details.** The address and title of those tabs.
- **Screenshots.** Taken only when an agent asks for one, of the tab it is working in. The on-screen overlay is removed from them.
- **Downloads.** When an agent asks to download a file, or one of its clicks starts a download, the extension saves it to your Downloads folder with Chrome and tells that agent the file's name, size, type and path. It sees the other downloads Chrome reports (Chrome's downloads permission) only to tell which one an agent started; it does not show your own downloads to agents or keep a list of them.
- **Your settings.** The model provider, address, model name and API key you enter in the side panel, the animation setting, how you want agents asked about sites and actions, and the sites you have allowed agents on (a list of host names).

## Where it goes

Page content, tab details and screenshots go to exactly one place: the agent that asked for them.

1. **An agent program on your computer** (for example Claude Code, Codex, OpenCode or Cursor). The extension talks to the Superficial Control bridge through Chrome's native messaging. The bridge runs on your computer and passes messages to your agent through a Unix socket in a folder only your user account can open (permissions 0700). No network port is opened. What your agent program then does with the data, including sending it to its own model provider, is governed by that program's and that provider's own terms and privacy policies.
2. **The model provider you set in the side panel.** When you run a task in the side panel, the page content and your task are sent straight from your browser to the address you entered (for example OpenAI, OpenRouter, Anthropic, Google, or a local server such as Ollama), using your own API key. That provider's privacy policy applies to what it receives. Nothing is sent until you press Connect, which asks the model one short test question ("Reply with OK") to check the key and the model, or run a task. If you use Sign in with OpenRouter, the extension also contacts openrouter.ai to sign you in: it sends OpenRouter a one-time code and a random verifier, and gets back an API key of your own.

The extension sends nothing to LYSIU or to anyone else.

## What is stored, and where

- **Side panel settings, including your API key**, are stored in `chrome.storage.local`, in this browser profile on this computer. They are not synced to your Google account. Removing the extension deletes them. A key made by Sign in with OpenRouter is stored the same way; it also appears under your OpenRouter account's keys, named "Superficial Control", where you can revoke it.
- **Which browser the bridge serves, and how to open the agent browser.** The extension remembers whether its bridge serves the agent browser or your everyday Chrome (`agent` or `main`), and the command that opens the agent browser (a path on your computer). Both are kept in `chrome.storage.local`, like the settings above, and are never sent anywhere.
- **The action log.** For each action an agent takes in your browser, the extension keeps one line, in `chrome.storage.local` in this browser profile on this computer (it is not synced to your Google account): the time, the agent's name, what it did (click, type, key press, navigate, read, upload, download and so on), the address of the page without its query string or fragment, the name of the control it acted on as the page calls it (for example `button "Place order"`; a password, card, PIN or one-time-code field is only called one), and how it went (done, allowed or not allowed by you, a site you did not allow, not made because something covered the control, or an error in one short line). It does not keep what was typed or set (only how many characters), the text of pages, screenshots or the contents of files; for an upload or a download it keeps the file's name. It holds the last 2000 actions and nothing older than 7 days. No agent can read it through any tool, and nothing sends it anywhere: it is shown only in the side panel's **Log** view, where **Clear log** deletes it. Removing the extension deletes it too.
- **Where your agents work.** Your answer for one agent is kept with its session, in the extension, until the browser closes. "Do this for every agent" (or the setting) keeps it as one word (`agent` or `main`) in `~/.superficialcontrol/browser` on your computer, with a copy in `chrome.storage.local`. None of it is sent anywhere.
- **The agent browser's profile**, `~/.superficialcontrol/agent-browser`, is a normal Chrome profile: Chrome keeps the cookies, logins and saved passwords of the agent browser in it, on your computer. Delete that folder to remove them.
- **The bridge** keeps a small log of its own start-up and errors in `~/.superficialcontrol/bridge.log` on your computer. It does not record page content. The quick setup (`npx superficial-control setup`) also keeps a copy of the bridge program in `~/.superficialcontrol/bridge`.
- Screenshots that an agent saves to a file (for example with `bridge/cli.js screenshot`) are saved where that agent puts them, on your computer.

## What the extension does not do

- It does not load or run code from the internet. All of its code ships in the extension package.
- It does not read your browsing history, cookies, saved passwords, the values of password fields, or bookmarks, and it does not watch tabs that no agent is working in.
- It does not sell data, share it with advertisers, or use it for anything other than letting the agent you chose operate your browser.

## Your control

- Agents act only in the tabs they open or are handed, and you see every action on screen.
- The first time an agent reads or acts on a site, the extension asks in its own window: "Always allow on this site", "Allow for this session" or "Don't allow". Nothing is read or sent from that site until you answer. In the side panel settings you can remove allowed sites, choose to be asked about every new site, only about sensitive ones (banks, payments, email, accounts, admin consoles, government, health), or never. The sensitive-site check compares the address of the page with lists that ship inside the extension, and reads the type and name of a form field; it runs in your browser and sends nothing out.
- Before an agent clicks, drags or presses Enter on something called "Place order", "Pay" or "Delete account" (and, if you choose, "Send" or "Post"), the extension asks in the same kind of window and does nothing until you answer. It reads the names of the control on the page for that, and sends nothing out. Agents open web pages and the blank page only, never `javascript:` or `file:` addresses.
- The side panel lists each agent that controls tabs, with its status, and lets you pause or resume it. Its **Log** view lists what each agent did, and you can clear it.
- You can stop the side panel agent at any time, remove your API key and model with Disconnect in its settings, and uninstall the extension to delete everything it stored.
- Run `npx superficial-control setup --remove` (or `npm run setup -- --remove` if you set up from a clone) to take the bridge out of your agent programs.

## Changes and contact

Changes to this policy are published in this file, and its history is public in the [GitHub repository](https://github.com/hourafter4/superficialcontrol/commits/main/PRIVACY.md). Questions: open an issue at [github.com/hourafter4/superficialcontrol/issues](https://github.com/hourafter4/superficialcontrol/issues).
