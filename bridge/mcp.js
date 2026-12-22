#!/usr/bin/env node
// stdio MCP server that any harness can spawn (Claude Code, Codex CLI, Gemini CLI, Cursor, OpenCode, ...).
// It forwards tool calls to the browser through the native host's unix socket.
// stdout is the MCP channel: never console.log here.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { BrowserClient } from './client.js';
import { mcpName, who } from './identity.js';
import { readChoice, log } from './paths.js';
import { ACTIONS, actionOf, refOf, tabOf, expectOf, fieldsOf, prepare } from './compat.js';

// Which browser, as far as it is known as this starts: SC_BROWSER, or the user's answer for every agent. With neither, the user decides for
// each session; and whatever it starts as, the user can move it (not one that SC_BROWSER keeps in a browser).
const chosen = process.env.SC_BROWSER || readChoice();
const server = new McpServer({ name: 'superficial-control', version: '0.1.0' },
  { instructions: `Use these tools for anything in the user's web browser: ${chosen === 'agent'
    ? 'your tabs open in the agent browser, a separate Chrome the user keeps for agents and signs in to for them (it starts on your first call), not in the user\'s own Chrome.'
    : chosen ? 'they drive the user\'s own Chrome, where the user is signed in.'
    : 'they drive real Chrome: the user\'s own, or a separate one if the user chose that for this session.'}${process.env.SC_BROWSER ? '' : ' The user can move you to the other browser at any time.'} On your first navigate or tabs_create call, also pass task and model, so the user can tell their agents apart. When your task is done, close the tabs you opened (tabs_close). It needs no tabId: it closes them all (not a tab the user is using) and says which.` });
let client;
const browser = () => client ??= new BrowserClient(process.env.SC_NAME || mcpName(server.server.getClientVersion()?.name || 'mcp'), undefined, who('mcp'));

// Said once, with the first reply that comes back: what a weak model gets wrong most (it reads the page again after every action, takes screenshots,
// guesses URL parameters). The tool descriptions say it too, but they are read once and forgotten; a reply is read.
const RULES = [
  'Rules for this browser (said once): trust the listing and use its refs.',
  'Clicks and typing return only what changed, so don\'t re-read the page after an action.',
  'No screenshots unless the question is visual.',
  'Batch steps you already know with browser_batch.',
  'Use the page\'s own forms and filters, not guessed URL parameters.',
  'Sign-ins and captchas: call request_user.',
].join('\n');
let rulesSaid = false;
function withRules(content) {
  rulesSaid = true;
  const i = content.findIndex(c => c.type === 'text');
  return i < 0 ? [...content, { type: 'text', text: RULES }] : content.map((c, j) => j === i ? { ...c, text: `${c.text}\n\n${RULES}` } : c);
}

const tab = z.preprocess(tabOf, z.number());          // "123" is taken for 123, like the ref below
const tabId = tab.optional().describe('Tab (from tabs_context); default: the current tab.');
const about = {
  task: z.string().optional().describe('First call: what you\'re doing in 2-4 words; names your tab group'),
  model: z.string().optional().describe('First call: your own model ID, only if you know it exactly; otherwise leave it out'),
};
const foreground = z.boolean().optional().describe('Show the new tab to the user instead of opening it in the background (default false). Only when the user should watch it.');
// Said one way, taken in the ways models write it: the schema fixes them before it checks (compat.js), and says only the one way.
const ref = z.preprocess(refOf, z.string());
const value = z.union([z.string(), z.boolean(), z.number()]);
// Checked after the action, in the same call (extension/tools.js: verify). A string is taken as text; a key this does not have is refused, not ignored.
const expect = z.preprocess(expectOf, z.strictObject({ text: z.string().optional(), gone: z.string().optional(), url: z.string().optional().describe('The address contains this, in its origin, path or hash (in the query string only if this has ? = or &)'), ref: ref.optional(), value: value.optional() }))
  .optional().describe('Check after the action, waiting up to 3 s; if it fails, the reply says what the page shows instead');

const TOOLS = {
  navigate: {
    description: 'Open a URL in the session tab (or "back"/"forward"; within the same page that lists only what changed, like a click). Returns title, final URL and a listing of elements near the viewport (same format as read_page), plus the page\'s text when it has few controls. Opens a tab in this session\'s tab group on first use (the first reply says its tabId; close it with tabs_close when your task is done). The first time this session uses a site, the browser may ask the user to allow it; the call waits for their answer.',
    inputSchema: { url: z.string(), tabId, foreground, ...about, expect },
  },
  read_page: {
    description: 'Read the page as an accessibility tree, one element per line: role "name" [ref_N] state. Use the ref_N handles with computer/form_input. Refs stay valid until the page navigates. filter "interactive" (default) lists controls and headings; "all" adds structure (lists, tables, landmarks). Alerts, status messages and field errors are listed too (alert "text"). A dropdown the page draws is a combobox with its value; once it is open its options are listed (option "text"). If nothing changed since your last read_page it says so instead of repeating the listing; pass full: true to list everything again. A long page is listed with the runs of rows that are alike folded after the third ("… 48 more rows like these"): find looks in them, and within: ref lists one part of the page (a list, a table, a form, a row; a heading, its section).',
    inputSchema: { filter: z.enum(['interactive', 'all']).optional(), full: z.boolean().optional().describe('List everything even if nothing changed since your last read_page'), within: ref.optional().describe('List only what is inside this element (a ref from a listing): a list, a table, a form, a row; a heading lists its section'), tabId },
  },
  get_page_text: {
    description: 'Visible text of the page (main/article if present). Use for reading content; use read_page to find things to click.',
    inputSchema: { tabId },
  },
  find: {
    description: 'Look for controls, headings or text on the page by their words, without reading all of it: query "add to cart" (a role word helps: "button next"). Up to 20 matches in read_page\'s format, with refs and the row or section each is in; says so when none match or several do.',
    inputSchema: { query: z.string(), tabId },
  },
  computer: {
    description: 'Mouse and keyboard with real (trusted) input. Target with ref (preferred, from read_page) or coordinate [x,y] in screenshot pixels (the reply names what it hit). Actions: left_click, double_click, triple_click, right_click, hover, left_click_drag (start_ref/start_coordinate to ref/coordinate), type (text; with ref it clicks first, clear:true replaces the value), key (text like "Enter", "ctrl+a", or a sequence "Down Down Return"), scroll (scroll_direction, scroll_amount in notches; or to_text: scroll until that text shows, at most 20 screens), wait (duration seconds), screenshot. Clicks, keys and scrolls return only what is new or changed since you last saw the page ("+" new, "~" changed, "-" gone; earlier refs stay valid), with alerts, status messages, field errors and, on small pages, new page text: you rarely need read_page or get_page_text after them.',
    inputSchema: {
      action: z.preprocess(actionOf, z.enum(ACTIONS)),
      ref: ref.optional(),
      coordinate: z.array(z.number()).length(2).optional(),
      start_ref: ref.optional(),
      start_coordinate: z.array(z.number()).length(2).optional(),
      text: z.string().optional(),
      value: z.string().optional(),
      key: z.string().optional(),
      clear: z.boolean().optional(),
      scroll_direction: z.enum(['up', 'down', 'left', 'right']).optional(),
      scroll_amount: z.number().optional(),
      to_text: z.string().optional(),
      duration: z.number().optional().describe('wait: seconds, at most 10 seconds in one call'),
      expect,
      tabId,
    },
  },
  file_upload: {
    description: 'Attach local files to a file input. ref can be the input ("Choose file" button), its label, a wrapper around it, or any button that opens a file picker (e.g. an "Upload" button whose input only exists after the click); the picker never shows, the files go straight in. paths are absolute paths on this machine.',
    inputSchema: { ref, paths: z.array(z.string()).min(1), tabId },
  },
  download: {
    description: 'Download a file with the user\'s browser (their sign-ins apply) and get its path on disk: url (a link\'s address), ref (click what starts the download), or id (wait for one a click started; replies say when a click starts one). Waits up to 50 s, then says to call again with id. filename (with url) names it inside the Downloads folder.',
    inputSchema: { url: z.string().optional(), ref: ref.optional(), id: z.number().optional(), filename: z.string().optional(), timeout_s: z.number().optional().describe('Wait at most this many seconds (1-50, default 50)'), tabId },
  },
  form_input: {
    description: 'Set a form control by ref: select option (value or visible text), checkbox/radio/switch (true/false) or text. Also a dropdown the page draws itself (listed as combobox, with its value): pass the visible text of the option, all of it as the listing says it (a part of it is refused, with the options); it opens the list, picks the option, checks that the page took it and says what the control shows now. A box you type in that offers a list takes the text only: pick an option by clicking it. Faster than typing for selects and checkboxes. Refuses read-only and disabled fields: use the page\'s own control (a date picker). Several fields in one call: fields [{ref, value}, ...]; each result is said, and it stops at the first that fails.',
    inputSchema: { ref: ref.optional(), value: value.optional(), fields: z.preprocess(fieldsOf, z.array(z.object({ ref, value }))).optional(), expect, tabId },
  },
  browser_batch: {
    description: 'Run several actions in order in ONE call. Use it whenever you already know the next steps (e.g. fill several fields then click submit), which saves a model round trip per action. Stops at the first failure and reports which actions ran. Each item: {tool: "computer", args: {action: "left_click", ref: "ref_3"}} (form_input, find and the other tools work too); args may be written inline, and a computer action may be the tool: {tool: "wait", duration: 1}. Add expect to an item to check its result in the same call: {text: "Thank you"} must be on the page (gone, url, or ref with value work too); if it does not hold, the batch stops there and says what the page shows. What is new or changed on the page is returned after the last action.',
    inputSchema: {
      actions: z.array(z.object({
        tool: z.string(),
        args: z.record(z.string(), z.any()).optional(),
        expect,
      }).passthrough()).min(1),
      expect,
    },
  },
  request_user: {
    description: 'Hand the tab to the user and wait: for signing in, 2FA, CAPTCHA, payment details, or a decision you should not make. The browser focuses the tab, notifies the user and shows a card with "Done" / "Decline". Returns when they answer (with the page they ended on); after timeout_s (max 50) with "still waiting": call it again while it says so (the user was notified and may take minutes). If nobody comes to the tab for the wait the user set (10 min unless changed), it says so, and you stop and ask the user in your reply. When the user tells you they are finished, call with user_done: true. Never type passwords the user did not give you.',
    inputSchema: { reason: z.string().optional().describe('What the user should do, e.g. "Sign in to GitHub"'), kind: z.enum(['login', 'captcha', 'confirm', 'other']).optional(), timeout_s: z.number().optional(), user_done: z.boolean().optional().describe('The user said they finished (e.g. in chat): close the request and continue'), tabId },
  },
  tabs_context: {
    description: 'List the tabs this session owns (* marks the current one). Pass tabId to the tools that take one to switch tabs. Links that open a new tab join this session automatically. Sessions cannot see or touch other sessions\' tabs or the user\'s other tabs.',
    inputSchema: {},
  },
  tabs_close: {
    description: 'Close tabs this session opened when your task is done: with no tabId, all of them (the reply says which); with tabId, only that one. A tab the user is using is kept for them, not closed.',
    inputSchema: { tabId: tab.optional().describe('Tab to close; leave it out to close all the tabs you opened') },
  },
  tabs_create: {
    description: 'Open a new tab in this session\'s tab group and make it current; the reply gives its tabId. It opens in the background unless foreground is true. Close it with tabs_close when your task is done.',
    inputSchema: { url: z.string().optional(), foreground, ...about },
  },
};

// A user handed a tab is told by a notification and may take minutes. Told "still waiting" every 50 s, a model tends to give up after a few calls and end its
// turn, and then nothing wakes it when the user presses Done. Where the harness lets one call run that long (Claude Code: no tool timeout), the wait stays in
// this call: its "still waiting" answers are taken here, with a progress note to the client between them, until the extension says something else (the user
// answered or declined, or the wait set in settings is over). Other harnesses time calls out at about 60 s (Codex), so they get each answer.
const LONG_CALLS = /^claude-code$/i;
async function call(name, args, extra) {
  let content = await browser().call(name, args);
  if (name !== 'request_user' || args.user_done || !LONG_CALLS.test(server.server.getClientVersion()?.name ?? '')) return content;
  const token = extra?._meta?.progressToken;
  for (let n = 1; /^Still waiting for the user/.test(content[0]?.text ?? '') && !extra?.signal?.aborted; n++) {
    if (token !== undefined) await extra.sendNotification({ method: 'notifications/progress', params: { progressToken: token, progress: n, message: 'Waiting for the user' } }).catch(() => {});
    content = await browser().call(name, args);
  }
  return content;
}

// A key a tool does not have is refused, not dropped: an `expect` that was never checked is worse than one that was refused.
for (const [name, def] of Object.entries(TOOLS)) {
  // (A key that the tool does not have is refused with the keys that it has: a model that sent `ref` to read_page was told only that "ref" is not one.)
  const takes = Object.keys(def.inputSchema).join(', ');
  const strict = z.strictObject(def.inputSchema, { error: iss => iss.code === 'unrecognized_keys' ? `Unrecognized key${iss.keys.length > 1 ? 's' : ''}: ${iss.keys.map(k => JSON.stringify(k)).join(', ')}. ${name} takes ${takes}` : undefined });
  server.registerTool(name, { ...def, inputSchema: strict }, async (args, extra) => {
    try {
      const content = await call(name, await prepare(browser(), name, args), extra);
      return { content: rulesSaid ? content : withRules(content) };
    } catch (e) {
      log(`mcp ${name} error`);                          // not the message: it can hold page text (a failed expect), which the log never keeps
      return { isError: true, content: [{ type: 'text', text: e.message }] };
    }
  });
}

await server.connect(new StdioServerTransport());
// Exit when the harness goes away; the SDK transport doesn't watch stdin EOF, so clients otherwise wait ~2 s and kill us.
process.stdin.on('end', () => process.exit(0));
process.stdin.on('close', () => process.exit(0));
