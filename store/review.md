# Chrome Web Store review answers

Paste these into the item's **Privacy practices** tab (and **Test instructions**). They match `extension/manifest.json` as of version 0.1.0. If a permission is added or removed, update this file before submitting.

## Single purpose

```
Superficial Control lets AI agents that the user chooses operate the user's own browser tabs, and shows every action on screen while they do. The agent is either an agent program on the same computer (Claude Code, Codex, Cursor and others, connected through a local native-messaging bridge) or a model the user configures in the side panel with their own API key. Everything the extension does serves that one purpose: reading the page for the agent, performing its clicks and keystrokes, showing them in an overlay, and handing the tab back to the user for sign-ins and decisions.
```

## Permission justifications

### debugger

```
Agents need to click, type, press keys, scroll and drag the way a person does. chrome.debugger is used, only on tabs an agent is working in, to send trusted mouse and keyboard input (Input.dispatchMouseEvent, Input.dispatchKeyEvent, Input.insertText, drag events), to take a screenshot of the tab when the agent asks for one (Page.captureScreenshot), to answer JavaScript alert/confirm dialogs that would otherwise block the agent (Page.javascriptDialogOpening / handleJavaScriptDialog), to attach files the agent was asked to upload (DOM.setFileInputFiles), and to navigate and go back or forward. Many sites ignore synthetic events dispatched from page scripts, so trusted input is the core of the product. Chrome shows its "started debugging this browser" bar while attached, so the user always knows.
```

### nativeMessaging

```
Agent programs on the user's computer (Claude Code, Codex, OpenCode, Cursor and others) connect to the extension through a local bridge that the user installs from the open-source repository. The extension reaches that bridge with chrome.runtime.connectNative("com.superficialcontrol.bridge"). The bridge only relays messages between the extension and agents on the same machine over a private Unix socket; it opens no network port and contacts no server.
```

### scripting

```
The extension injects its own packaged content script (content.js) into the tab an agent is working in, with chrome.scripting.executeScript, only when the agent acts there. That script reads the page into a compact list of controls and text for the agent, sets form values, and draws the on-screen overlay (the glow around the tab, the named cursor, highlights, the status line and the handoff card). No remote code is injected.
```

### tabs

```
Each agent works in its own tabs. The extension creates tabs for agents (chrome.tabs.create), brings a tab to the front when the agent hands it to the user (chrome.tabs.update), reads the URL and title of the agent's tabs to report where it is (chrome.tabs.get / query), follows links that open a new tab so they stay in the agent's session (tabs.onCreated with openerTabId), and closes the agent's tabs on request (chrome.tabs.remove).
```

### tabGroups

```
Every agent gets its own coloured tab group, titled with the agent's name (chrome.tabGroups.update), so the user can see at a glance which tabs which agent is using. The group colour matches the glow and cursor drawn on the page.
```

### sidePanel

```
The side panel is the built-in agent: the user types a task, picks a model in its settings, and watches each step. chrome.sidePanel.setPanelBehavior opens it from the toolbar icon.
```

### storage

```
chrome.storage.local keeps the user's side panel settings (model provider, endpoint address, API key, model name), the overlay animation setting, and the list of sites the user has allowed agents on. It stays in this browser profile; nothing is synced or sent to the developer.
```

### alarms

```
Chrome suspends idle extension service workers, which drops the native-messaging connection to the local bridge. A 30-second alarm (chrome.alarms) reconnects it, so agents on the user's computer can reach the browser without the user reloading the extension.
```

### notifications

```
When an agent reaches a sign-in, 2FA, a CAPTCHA or a decision it should not make, it hands the tab to the user and waits. A system notification ("<agent> needs you") tells the user, who may be in another window, and is cleared when they answer.
```

### Host permission: <all_urls>

```
The user decides which sites an agent works on, at run time, by giving it a task ("find X on site Y", "fill in this form"). The extension cannot know those sites in advance, so it needs access to all sites to read the page for the agent, inject its overlay, and send input there. It only touches tabs an agent opened or the user handed to it, and it does nothing on a page until an agent acts.
```

### windows (no permission needed)

`chrome.windows` needs no manifest permission. The extension uses it to focus the window when an agent hands a tab to the user, and the site-permission prompt opens in its own small window. Nothing to declare.

## Remote code

**No, I am not using remote code.**

```
All JavaScript ships in the package. The side panel sends the page listing to the model provider the user configured and receives plain text back; that text is parsed as a fixed set of one-line commands (open URL, click ref, type, select, press keys, scroll, read, answer) and is never evaluated as code. There is no eval, no new Function, and no remotely hosted script.
```

## Data usage

The dashboard asks which kinds of user data the item collects. LYSIU itself receives nothing, but page data leaves the browser when it is sent to the agent or model provider the user chose, so declare these:

| Category | Tick | Why |
|---|---|---|
| Website content | **Yes** | Page text, controls and field values, and screenshots on request, are sent to the user's agent or model provider. |
| Web history | **Yes** | The URL and title of the tabs the agent works in are reported to the agent. |
| Authentication information | **Yes, until field masking lands** | The page reader reports the values of filled form fields, and today that includes password fields. Untick once `content.js` stops reporting `input[type=password]` values. The side panel API key is sent only to the provider that issued it. |
| Personally identifiable information | Owner's call; **Yes** is the safe answer | Pages an agent reads can show names, emails and addresses, which go to the user's agent as website content. |
| Personal communications | Owner's call; **Yes** is the safe answer | Same reason, if the user points an agent at email or chat. |
| User activity | No | The extension does not record the user's clicks, keystrokes or scrolling. It only notes whether someone is active in a handed-over tab, and only tells the agent "nobody has come to the tab". |
| Health information | No | Not collected (only incidentally, as website content). |
| Financial and payment information | No | Not collected (only incidentally, as website content). |
| Location | No | Not used. |

Certify all three statements; each is true:

- [x] I do not sell or transfer user data to third parties, outside of the approved use cases.
- [x] I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- [x] I do not use or transfer user data to determine creditworthiness or for lending purposes.

Sending page content to the model provider the user configured is user-initiated and is the single purpose itself, which is an approved use case.

Privacy policy URL: `https://github.com/hourafter4/superficialcontrol/blob/main/PRIVACY.md`

## Test instructions (for the reviewer)

Put this in the **Test instructions** tab. Replace `<TEST KEY>` and `<MODEL ID>` with a low-limit key you can revoke after review (an OpenRouter key with a small credit cap works) and a fast model it can use. Without a key the reviewer can't run the side panel.

```
No account is needed. Agent programs (Claude Code, Codex…) need a separate local bridge from the GitHub repository, but the extension can be tested on its own through the side panel:

1. Click the Superficial Control toolbar icon. The side panel opens.
2. Click the gear. Choose a provider and enter a key:
   - OpenAI-compatible: Base URL https://openrouter.ai/api/v1 , API key <TEST KEY>, Model <MODEL ID>
   - or Anthropic: choose "Anthropic", enter an Anthropic key and a model ID
   Press Save.
3. Open any page in the current tab, for example https://en.wikipedia.org/wiki/Web_browser .
4. In the side panel type: "Search Wikipedia for Ada Lovelace and tell me the year she was born." and press Run.
5. Watch the tab: a purple glow around it, a cursor labelled with the model name moving to each target, the target highlighted, and a status line at the bottom. The side panel lists each step and ends with the answer.
6. If a window asks whether to allow the agent on the site, choose "Allow for this session".

Expected: Chrome shows "Superficial Control started debugging this browser" while the agent acts; this is how trusted input works.
The service worker log may show "bridge disconnected: Specified native messaging host not found". That is expected without the optional local bridge and does not affect the side panel.
```
