# Hard suite: cheap-model ladder findings (2026-12-12)

`node bench/hard/run.mjs` runs 8 tasks on a local site (`bench/hard/site.mjs`, pages in `bench/hard/pages/`) whose
server records what was really submitted. Each attempt gets a fresh headless Chromium, Superficial Control loaded
from a `git archive` of `extension/` at `--ext-ref`, the MCP server (`bridge/mcp.js`), a 30-step cap and 240 s.
The OpenCode Go models (deepseek-v4.1-flash, glm-5.3-flash, qwen3.8-flash) run in a plain tool loop, text
only (a screenshot comes back as a note saying the image can't be shown). Haiku runs through `claude -p` with only SC's tools, so it sees
screenshots. `--models scripted,scripted-wrong` proves the checks: the scripted run (Playwright, no LLM) passes 8/8
and a plausible mistake per task fails 8/8 (`bench/results/hard-scripted-check.json`).

| task | trap copied from a real failure | the check (server side) |
|---|---|---|
| splash | SPA shows a static "Loading" splash for 1.5 s (only an infinite spinner animates) | last save = digests on, weekly, announcements untouched |
| menu | menu button opens a 300 ms fade/scale menu of `role=menuitemradio` items that takes no clicks until open, then a confirm dialog | turned off exactly once, "Publish changes" never clicked |
| booking | date picker pops open (300 ms) and slides between months (250 ms), read-only field, target 3 months ahead | exactly one booking, 2027-03-14 afternoon |
| upload | two "Upload" buttons that build a detached `<input type=file>` on click, then Save | last save has the given file's content on 4.2, nothing on 4.1 |
| orders | virtualized list of 300 orders (only ~30 rows in the DOM), target #10237 | order 10237 opened, its random tracking code in the answer |
| members | 12 identical "Remove" buttons, look-alike names, `confirm()` | removed exactly ["Dana Whitfield"] |
| billing | invoice link opens a new tab; "Amount due" differs from "Total"; amount field rejects "1,234.56" | exactly one payment, INV-2207, the random amount due |
| signup | 3-step wizard; errors only show after Next (phone format, Team plan min 5 seats, terms) | exactly one workspace with normalized values |

## Results (2 repeats per cell; P/F per repeat, LLM calls in brackets)

Baseline, extension 1ebf173 (`bench/results/hard-ladder-before.json`):

| task | deepseek-v4.1-flash | haiku | glm-5.3-flash | qwen3.8-flash |
|---|---|---|---|---|
| splash | PP (8/8) | PP (7/6) | PP (9/7) | PP (12/14) |
| menu | FF (28/30) | PP (7/6) | FP (31/16) | FP (22/23) |
| booking | PP (9/13) | PP (8/7) | PP (10/13) | PP (9/11) |
| upload | PP (10/9) | PP (5/5) | PP (5/6) | PP (10/10) |
| orders | PP (10/10) | PP (9/13) | PP (12/11) | PP (7/9) |
| members | PP (6/6) | PP (5/5) | PP (4/5) | PP (7/7) |
| billing | PP (13/13) | PP (6/7) | PP (9/8) | PP (14/15) |
| signup | PP (18/22) | PP (8/8) | PP (15/17) | PP (20/19) |

After Task 1 (reliability: menu roles, bounded waits, splash and animation waits), extension 33d3e7f
(`bench/results/hard-ladder-after-task1.json`):

| task | deepseek-v4.1-flash | haiku | glm-5.3-flash | qwen3.8-flash |
|---|---|---|---|---|
| splash | PP (7/8) | PP (5/6) | PP (3/3) | PP (10/11) |
| menu | PP (7/9) | PP (6/5) | PP (7/6) | PP (14/8) |
| booking | PP (12/14) | PP (7/7) | PP (22/11) | PP (8/11) |
| upload | PP (9/8) | PP (4/6) | PP (4/6) | PP (8/9) |
| orders | PP (11/14) | PP (15/10) | PP (13/12) | PP (12/9) |
| members | PP (5/6) | PP (4/5) | PP (4/4) | PP (5/7) |
| billing | PP (16/16) | PP (6/7) | PP (10/24) | PP (18/14) |
| signup | PP (18/15) | PP (9/11) | PP (16/12) | PP (12/21) |

| run | passed | LLM calls | input tokens | output tokens | Haiku cost |
|---|---|---|---|---|---|
| before (1ebf173) | 60/64 | 712 | 4.36 M | 110 k | $0.048 / 16 attempts |
| after Task 1 (33d3e7f) | 64/64 | 622 (-13%) | 3.58 M (-18%) | 65 k (-41%) | $0.048 / 16 attempts |

Per model, passed / LLM calls / input tokens before -> after: deepseek 14/16, 213, 1.24 M -> 16/16, 175, 0.78 M;
glm 15/16, 178, 0.70 M -> 16/16, 157, 0.64 M; qwen 15/16, 209, 1.21 M -> 16/16, 177, 0.89 M; haiku 16/16, 112,
1.20 M -> 16/16, 113, 1.28 M. (Haiku's token counts include Claude Code's own system prompt and cache reads.)
The Go models run on a subscription, so their cost isn't known per call.

The cheap models already finish almost every task. The difference between them, and what tool changes can still
win, is in calls and tokens: Haiku needs ~6-7 calls per task, the flash models 9-10, and the extra calls are mostly
the same few patterns (below). After Task 1 every cell passes, so pass/fail stops separating models; the next
version of the suite needs harder variants (see the end).

## Every failed attempt at baseline (all four on `menu`)

| attempt | what happened | fault | change that prevents it |
|---|---|---|---|
| deepseek #1 | Clicked "Managed publishing", got a listing without the menu items (`role=menuitemradio` was not an interactive role). Tried read_page all, the keyboard and other URLs, then clicked blind coordinates to "probe the layout"; one blind click landed on "Publish changes". Later found the item by coordinates and turned it off, but the publish had already happened. | tool (items invisible); model (blind clicks on a page with a dangerous button) | (1) list menuitemradio/menuitemcheckbox/treeitem: done in Task 1. (2) A coordinate click should say what it hit: `Clicked (300, 60) on button "Publish changes"`, not just `Clicked (300, 60).`, so a blind click can't silently do harm. |
| deepseek #2 | Same blind menu; opened `view-source:` in a new tab, where get_page_text and read_page each hung until the MCP client's 60 s timeout; hit the 240 s limit after 30 calls. | tool | (1) as above. (2) Refuse pages the extension can't script (`view-source:`, `chrome://`, the Web Store) at once with a clear error, not a 60 s hang (Task 1's 15 s deadline bounds it, but it should be instant). |
| glm #1 | Same blind menu; tried `form_input` on the menu button ("Illegal invocation"), keys, blind coordinate clicks, `view-source:`; hit the 30-step cap. | tool | (1) as above. (2) form_input on something that is not a form field should say so: `ref_2 is a button, not a form field: click it instead`. |
| qwen #1 | Same blind menu; `view-source:`; `key "Down Return"` -> `unknown key "Down"`; browser_batch with `tool: "wait"` rejected by the schema; ran out of time (236 s). | tool | (1) as above. (2) Accept common key aliases (Down/Up/Left/Right, Return, Esc, Del) and `wait`/`screenshot`/`scroll` as browser_batch shorthands for computer actions. |

Haiku passed `menu` at baseline only because it can see screenshots: it clicked the item by coordinates. The
text-only models had no way to find it. Task 1 fixed the root cause: all four models pass `menu` in 5-14 calls.

Task design bugs found in the pilot run (fixed before the runs above, not tool faults): the menu's confirm text
first said approved changes "will be published automatically", which clashed with "do not publish anything", and
Haiku rightly declined. The pages also first forgot saved state on reload, so models that re-checked by reloading
did the action again.

## Where passing attempts spend calls (baseline, 728 tool calls)

1. **Reading again right after an action: 152 calls (21%), and 135 of 633 (21%) after Task 1.** After a click, the
   "Page now" listing shows controls only. What the agent needs to see is text: "Saved.", "Payment of 3236.41 EUR
   recorded", "Enter the phone number in international format...", the invoice's amounts. So every model follows
   actions with get_page_text. In `signup`, the validation error (`role=alert`) never appears in the listing, and
   the page after a failed Next looks the same as before. The flash models spend 15-22 calls there, Haiku 8.
   **Fix:** in the post-action "Page now", add text that appeared or changed in live regions (`role=alert`,
   `role=status`, `aria-live`) and messages tied to invalid fields (`aria-invalid` + `aria-describedby`), as
   `alert "..."` / `status "..."` lines. When the page has few controls (a result or confirmation page), also add its
   main text, as the side-panel agent's `observePage` already does (under 15 controls -> append up to 3000 chars).
   This is the biggest remaining saver, and it fits the delta listing (Task 2): new text is part of "what changed".
2. **Empty first listing on the splash:** every model got `(no interactive elements found)` from navigate and spent
   a read (qwen re-navigated and waited too). Fixed by Task 1 (glm: 8 -> 3 calls on `splash`).
3. **Virtualized list:** models scroll by large amounts, overshoot #10237, then step back with a read after each
   scroll (Haiku 13-15 calls, all models 9-14). **Fix:** a bounded `scroll` option that scrolls until an element
   matching some text is on screen (e.g. `computer {action: "scroll", to_text: "Order #10237"}`, at most N
   screens, then a clear "not found after N screens" error). Haiku also tried a `find` tool, which SC doesn't have.
4. **False success and misleading errors that cost a turn each:**
   - `form_input` on the date picker's read-only field replies `value set`, but the app ignores it. glm used 22
     calls on `booking` because of this. **Fix:** refuse read-only and disabled fields: `ref_2 is read-only; the
     page sets it through its own control (e.g. a date picker): use that`.
   - `form_input` with `value: true` on a `role=switch` button -> `Illegal invocation`. **Fix:** for
     switch/checkbox-like ARIA widgets, click when the state differs, or say to click it.
   - `computer type` given `value` instead of `text` -> `Cannot read properties of undefined (reading 'length')`.
     **Fix:** validate: `type needs text`, or accept `value` as an alias.
   - A bare ref (`"27"`) -> `27 is stale or not found. Re-read the page.`, which sends the model off to re-read.
     **Fix:** accept `27` as `ref_27`, or say `refs look like ref_27`.
   - `view-source:` URLs: navigate fails with a raw CDP error; tabs created on them hang reads (see deepseek #2).
     Three of the four failed attempts tried view-source to find the hidden items (none after Task 1). Refuse with one clear line.

## Caveats

- n = 2 per cell. Wall times include model latency on a shared Go endpoint and 4 attempts in parallel.
- The Go models get no images. That is fair for text-only models, but it penalizes the screenshot fallback
  that Haiku used on `menu`.
- Haiku runs in Claude Code's own loop and prompt; the Go models run in a minimal loop. Compare calls within a
  harness more than across.

## Next for the suite

After Task 1 every cell passes. To keep separating models and measuring tool changes, add harder variants: a menu
inside a shadow root or iframe, a date picker whose day cells have no text (aria-label only), a virtualized list
with no stable order (search required), a modal that steals focus mid-typing, a slow save (2-3 s) before the status
appears, and a two-agent run on one site. Track calls and tokens per task, not just pass rate.
