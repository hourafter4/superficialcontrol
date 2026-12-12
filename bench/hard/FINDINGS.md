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

After Task 6B (what the page said in the reply to an action, honest errors, scroll to text), extension 6ab5b25
(`bench/results/hard-after-task6b.json`, run on top of Task 2's deltas and Task 6A's fixes, so the comparison with
after Task 1 includes them):

| task | deepseek-v4.1-flash | haiku | glm-5.3-flash | qwen3.8-flash |
|---|---|---|---|---|
| splash | PP (6/6) | PP (5/5) | PP (5/5) | PP (19/8) |
| menu | PP (6/7) | PF (6/6) | PP (5/5) | PP (10/12) |
| booking | PP (10/9) | PP (8/6) | PP (7/5) | PP (9/10) |
| upload | PP (8/7) | PP (6/6) | PP (7/4) | PP (7/10) |
| orders | PP (7/4) | PP (5/5) | PP (4/4) | PP (6/7) |
| members | PP (5/5) | PP (4/4) | PF (4/9) | PP (5/7) |
| billing | PP (12/10) | PP (7/8) | PP (16/10) | PP (12/12) |
| signup | PP (8/8) | PP (8/7) | PP (9/13) | PP (9/17) |

| run | passed | LLM calls | input tokens | output tokens | Haiku cost |
|---|---|---|---|---|---|
| after Task 1 (33d3e7f) | 64/64 | 622 | 3.58 M | 65 k | $0.0475 / 16 attempts |
| after Task 6B (6ab5b25) | 62/64 | 486 (-22%) | 2.43 M (-32%) | 56 k (-13%) | $0.0411 / 16 attempts |

Per model, calls / input tokens after Task 1 -> after Task 6B: deepseek 175 / 0.78 M -> 118 / 0.44 M (-33% / -43%);
haiku 113 / 1.28 M -> 96 / 0.93 M (-15% / -27%); glm 157 / 0.64 M -> 112 / 0.36 M (-29% / -44%); qwen 177 / 0.89 M
-> 160 / 0.69 M (-10% / -22%). Per task, calls over all four models: orders 96 -> 42, booking 92 -> 64, signup
114 -> 79, billing 111 -> 87, menu 62 -> 57, members 40 -> 43, upload 54 -> 55, splash 53 -> 59.

Where the calls went (tool calls 633 -> 478; `get_page_text` 118 -> 32; calls that directly follow a click, key,
form_input or batch and are a `get_page_text`, `read_page` or screenshot: 132 -> 73):
- `orders`: `scroll` with `to_text` ("Order #10237") finds the row in one call, and the click on it returns the order's
  page text with the tracking code (no `get_page_text`). Haiku 15/10 -> 5/5 calls, glm 13/12 -> 4/4, deepseek 11/14 -> 7/4.
- `booking`: `form_input` on the read-only date field is refused with "use the page's own control" instead of "value
  set". glm 22/11 -> 7/5.
- `signup`: the validation error is in the reply to Next (`alert "Enter the phone number in ..."`). deepseek 18/15 ->
  8/8, qwen 12/21 -> 9/17, glm 16/12 -> 9/13.
- `billing`: the invoice's page text (with "Amount due") comes with the click that opens it. deepseek 16/16 -> 12/10.
- `form_input` on a switch works (glm, `splash`: `switch "Email digests": checked=true`; it was `Illegal invocation`). Nobody sent a
  bare ref, `view-source:` or `Down` this time (each is accepted or refused in one line now).

The two failures, and the cells that got worse, read from their transcripts:
- **haiku `menu` #2 (fail).** It opened the menu, chose "off", read the dialog text, which the reply to that click now
  carries ("changes you send for review are published automatically once they are approved"), and pressed Cancel:
  "Do not publish anything" and "published automatically" sounded like a conflict. Haiku passed `menu` #1 (6 calls) and
  every earlier run; before, no model saw the paragraph unless it asked for the text. A task-wording ambiguity that
  better visibility exposed (the same one the pilot run found), not a tool fault; left as is so runs stay comparable.
- **glm `members` #2 (fail).** The page text (12 table rows) came with the listing of twelve `button "Remove"`; glm
  counted two rows too far ("Dana Whitfield is ref_10") and the page's `confirm()` was accepted at once: Greg Olsen was
  removed, then Dana. #1 passed in 4 calls, as did both runs after Task 1. The tool gives text lines and identical buttons
  and leaves the mapping to the model. Fix to try: when several listed controls share a name, add their row's text
  (`button "Remove" [ref_8] in "Dana Whitfield dana.whitfield@acme.test Editor"`).
- glm `splash` 3/3 -> 5/5 calls: it used `form_input` on the switch (now works) and single calls instead of one
  `browser_batch`; no tool fault. qwen `splash` #1 (19 calls): it saved correctly (`status "Saved."` came back), then
  re-navigated and saved twice more to be sure; qwen needed 10-11 calls here before too.
- Haiku takes more screenshots (4 -> 14 in the run) when it wants to confirm a state; they are among the reads that remain.

New slips in this run, each one call: `computer {action: "key", value: "Escape"}` and `{action: "key", key: "ctrl+shift+r"}`
(`Cannot read properties of undefined (reading 'trim')`: `key` has the `type` bug, it needs `text`), `computer
{action: "click"}` (schema error: the action is `left_click`), a ref used in the tab that was current before a link
opened a new one ("ref_28 is stale or not found", glm `billing` twice, 2-3 calls each: say that the current tab changed).

The cheap models already finish almost every task. The difference between them, and what tool changes can still
win, is in calls and tokens: Haiku needs ~6-7 calls per task, the flash models 9-10, and the extra calls are mostly
the same few patterns (below). After Task 1 every cell passes, so pass/fail stops separating models; the next
version of the suite needs harder variants (see the end).

After Task 6C (rows on same-named controls, `confirm()` held for the agent, refs unique per session, slips taken in the
bridge, version skew), extension 2e3974f (`bench/results/hard-after-task6c.json`; the same ladder, on top of Task 6B and
the fixes to its review). `hard-after-task6c-focus.json` is `members`, `menu` and `billing` at 5 repeats, and
`hard-base6b-members.json` is `members` at 5 repeats with the Task 6B extension (6ab5b25) and the same bridge, as the
"before" for the wrong-row failures:

| task | deepseek-v4.1-flash | haiku | glm-5.3-flash | qwen3.8-flash |
|---|---|---|---|---|
| splash | PP (8/7) | PP (5/4) | PP (5/5) | PP (8/7) |
| menu | PP (6/9) | PP (5/5) | PP (5/5) | PP (9/9) |
| booking | PP (9/9) | PP (6/7) | PP (9/5) | PP (8/7) |
| upload | PP (7/7) | PP (4/4) | PP (5/5) | PP (7/7) |
| orders | PP (4/4) | PP (4/4) | PP (6/5) | PP (6/8) |
| members | PP (5/5) | PP (4/4) | PP (4/4) | PP (7/7) |
| billing | PP (12/12) | PP (7/9) | PP (10/10) | PP (14/11) |
| signup | PP (11/9) | PP (7/7) | PP (13/11) | PP (7/10) |

| run | passed | LLM calls | input tokens | output tokens | Haiku cost |
|---|---|---|---|---|---|
| after Task 1 (33d3e7f) | 64/64 | 622 | 3.58 M | 65 k | $0.0475 / 16 attempts |
| after Task 6B (6ab5b25) | 62/64 | 486 | 2.43 M | 56 k | $0.0411 / 16 attempts |
| after Task 6C (2e3974f) | 64/64 | 449 (-8% vs 6B, -28% vs Task 1) | 2.18 M (-10%, -39%) | 51 k (-9%) | $0.0356 / 16 attempts (-13%) |
| 6C one commit earlier (83fc912, `hard-after-task6c-note.json`) | 64/64 | 445 | 2.17 M | 52 k | $0.0376 / 16 attempts |

The second 6C row is a replicate: the extension then still told every short page's navigate reply "(every visible
control is listed above)" (item g, below). Two runs of the same ladder, 4 calls and 0.5% of the tokens apart: the totals
are stable, the cells (n=2) are not. A 1-2 call difference in a cell is noise.

Per model, passed / calls / input tokens, 6B -> 6C: deepseek 16/16, 118 / 441 k -> 16/16, 124 / 459 k (+5% / +4%: the one
model that did not improve; within the noise of n=2: its `menu` #2 took 9 calls, 7 in 6B); haiku 15/16, 96 / 934 k -> 16/16,
86 / 817 k (-10% / -12%); glm 15/16, 112 / 364 k -> 16/16, 107 / 343 k (-4% / -6%); qwen 16/16, 160 / 688 k -> 16/16,
132 / 561 k (-18% / -18%). Per task, calls over all four models: splash 59 -> 49, menu 57 -> 53, booking 64 -> 60,
upload 55 -> 46, orders 42 -> 41, members 43 -> 40, billing 87 -> 85, signup 79 -> 75.

Tool calls 478 -> 421; `get_page_text` 32 -> 17 (118 in the Task 1 run); `read_page` 66 -> 54; reads that directly follow a
click, key, form_input or batch (`get_page_text`, `read_page` or a screenshot; counted by one rule over all three runs)
114 -> 55 -> 41; `read_page` straight after a navigate 16 -> 13.

**The wrong-row removal (item d + e), `members`, 5 repeats, same bridge and prompts, only the extension differs:**

| extension | passed | wrong member removed first | calls per attempt (deepseek / haiku / glm / qwen) |
|---|---|---|---|
| 6B (6ab5b25) | 17/20 | 3, all glm: Greg Olsen, Farah Nasser, Eli Brooks (then Dana Whitfield) | 5.0 / 4.0 / 7.6 / 5.2 |
| 6C (2e3974f) | 28/28 (20 here + the 8 of the ladder) | 0 | 5.4 / 4.0 / 4.0 / 6.6 |
| 6C after the last fix (7b60671, `hard-after-task6c-members.json`) | 20/20 | 0 | 5.2 / 4.2 / 4.2 / 6.6 |

What the model saw then (the first build; the label is shorter since the review, see "After the review of Task 6C" below):
the navigate reply had `button "Remove" [ref_8] (row "Dana Whitfield dana.whitfield@acme.test Editor")` for each of the
twelve, so it clicked the button of the row it meant; the click returns `dialog confirm "Remove
Dana Whitfield from the team? They lose access immediately." is open: computer {action:"key", text:"Enter"} accepts,
"Escape" cancels`; and the page's question is read before it is answered. In all 28 attempts of the first two rows the answer was Enter (or
Return); none declined. Three attempts made one call in between (`read_page` twice, a screenshot once: each came back
with the same dialog line at once). The confirm costs one call (Enter), and members still went from 5.4 calls per
attempt (6B ladder, n=8) to 5.0 (focus, n=20): glm, the model that miscounted, 6.5 -> 4.0; qwen 6.0 -> 6.6 (it read
the page right after navigating in 4 of its 7 attempts). That build added about 12 characters to the whole members navigate reply (1099 ->
1111), because what a row said was no longer said again as page text. One flaw showed in the focus run: in the 3 attempts
that made a call between the click and Enter (over 3 s), the reply to Enter said "The page has not taken the input
after 3 s: it is busy": the click's input timer was still running. Fixed in 7b60671; the last row has none of it.

`menu` and `billing` (the other slip-prone tasks), 5 repeats on 6C against the 2 of 6B, calls per attempt: menu 7.1 -> 6.4,
billing 10.9 -> 9.9, all 40 attempts passed. The two 6B failures do not recur: Haiku `menu` (5/5 here) and glm `members`.

What changed in the tools (Task 6C), each from something the 6B ladder or its review showed:
- **Same-named controls carry their row** (first build: nearest tr, [role=row] or li, minus the control's own name, 60
  characters, so a changed row was `~`; after the review: what the row says first, 40 characters, below).
- **`confirm()` and `prompt()` are held**, not accepted for the agent. The action that raised one ends at once, every call
  on the tab says the same until Enter or Escape answers, `type` sets a prompt's text, a batch stops at the step that
  raised it, a dialog opened late (a timer, a fetch) by a page that is still being listed ends that listing too (it
  used to cost the 15 s limit), and a dialog left open when the session ends is dismissed. Alerts are still accepted
  at once. Checked first in raw Chromium (no Playwright, `headless=new`, a background target, `visibilityState: hidden`):
  the dialog event arrives 19-90 ms after the call in a hidden tab as in a visible one and the page stays blocked
  until `Page.handleJavaScriptDialog`; with the real extension in such a tab the click returns in 0.2 s, a read while
  the dialog is open in 2 ms, Enter in 0.8 s, and the late confirm in 1.0 s (Enter 2.0 s, whole listing).
- **Refs name one element in one tab.** One counter per session (after the review each read takes a range of numbers of
  its own: two tabs read in the same turn were given the same numbers); a ref from another tab of the session is refused with
  `ref_17 is from tab 1729797321 ("Billing - Acme Console"), not this call's tab 1729797322 ("INV-2207 - Acme Console", a link
  opened it). Pass tabId: 1729797321 to use it there, or read_page to list this tab's refs.` In the ladder 6 attempts
  (glm 4, deepseek, qwen) used a ref of the invoice list in the invoice's tab, as in 6B (where it was "stale or not
  found", 2-3 calls each): in 4 of the 6 the next call passed `tabId` and went on; in the other two (a ref that was stale
  because that tab had navigated, a batch that mixed navigate with refs) the model re-read the page. Hybrids work: the previous service worker with the
  new content.js and the new one with the previous content.js both pass e2e, deltas, reading, background tabs and handoff.
- **A missing or misnamed argument is one line, never a TypeError** (`key needs text, e.g. {action: "key", text:
  "Escape"}`), and `click`, `Double-click`, `27`/`[ref_27]` and `value`/`key` for text are taken in the bridge as well as
  the extension. 6B had 2 `key` TypeErrors and 2 schema errors for `click`; the two ladders and the focus run of 6C have none
  (188 attempts). The tool list the model reads each turn grew by 24 characters (7954 -> 7978).
- **Version skew.** The extension states what it can do (`tabs_context` with `caps: true` answers `sc-caps
  {"caps":["to_text"]}`); the bridge refuses `scroll {to_text}` (also inside a batch) against an extension that does not state
  it: "this browser's Superficial Control is older than this tool: reload the extension to use to_text". Run against a real
  older extension (4a89de1) through the MCP shim: `click` with a numeric ref, `key` for `text` and `value` for `text` are
  sent in the form it knows and work; `to_text` is refused. A 6B-era extension has `to_text` but does not state caps, so it
  is refused too until it is reloaded.
- **The 6B review's findings** (text claims only when all the text was compared, a message that fires again is told again,
  scroll to text finds text split over nodes, in shadow roots and frames and in one huge element, a click by coordinates no
  longer waits for a frozen page): see the ledger. The scripted flows of `bench/tokens.js` went 14,239 -> 14,175 characters
  (27 calls both).

**Read right after navigate (item g), from the 6B transcripts:** 16 of the 66 `read_page` calls came straight after a
navigate (14 with `filter: "all"`, 2 with `interactive`). What the read added over the navigate reply:

| read | cases | added | next call |
|---|---|---|---|
| `all` on booking, upload, splash, signup | 9 | one `main "..."` landmark line, the lines indented | the same refs |
| `interactive` on orders | 2 | nothing: the same 19 lines (a virtualized list has no more in the page than it shows) | `scroll to_text` |
| `all` on orders | 1 | 19 `row` lines (customer, status, total) | `get_page_text` |
| `all` on members | 4 | `table`/`row`/`cell` lines: which `Remove` is in which row | clicked Dana Whitfield's: used |

So 12 of 16 added nothing a model used, and the 4 that did were the members page, which item d now answers on the
button itself (6C: 4 of 28 members attempts read the page after navigating, all qwen). What the models lacked was an answer to "is that
all there is?". The first 6C build said so on every navigate reply that listed everything: `(every visible control is listed
above)`. It changed nothing: 15 of 64 attempts read the page straight after navigating on the pages that had the
note, 13 of 64 without it (deepseek and qwen, by habit and with `filter: "all"`: 14 of 15), so the note is gone from
short pages (it was 40 characters on each). What stays: on a tall page whose listing holds every control the page has
(an article, a virtualized list), the reply no longer promises "read_page lists everything" (it would list the same):
it says `(every visible control is listed above; 6% of the page scrolled)`, and later `(6% of the page scrolled)`.
The orders page had 3 of 8 reads after navigate in 6B and 0 of 8 in both 6C runs (the only tall page of the suite; small
numbers). Not done: making `read_page` answer "unchanged since the navigate reply": it saves no call, only about 450
characters of input per read.

New slips in these runs, each one call: `browser_batch` items without `tool` (deepseek `booking` once, `signup` once:
`{"action":"left_click","ref":"ref_56"}` or `tool` written beside `actions`; the schema error "expected string, received
undefined at actions[0].tool" says where but not what to do); `tabId: 1` (glm, invented, "tab 1 is not in this session; call
tabs_context"); a stale ref after a click that navigated (haiku, glm and qwen on `billing`: 5 of 124 attempts).

After the review of Task 6C (fix round 1), extension bceeb68. A review of the 6C work found two Critical and five Important
faults; each was reproduced, fixed with a test that failed first, and committed on its own (322ee99..bceeb68).
`bench/results/hard-after-6c-fix1.json` is `members`, `menu` and `billing` at 3 repeats on the four models: the tasks the
fixes touch (the other five have no same-named controls, no dialog and one tab):

| task | deepseek-v4.1-flash | haiku | glm-5.3-flash | qwen3.8-flash |
|---|---|---|---|---|
| members | PPP (5/5/5) | PPP (4/4/4) | PPP (4/4/4) | PPP (6/9/5) |
| menu | PPP (6/7/6) | PPP (6/5/5) | PPP (5/5/6) | PPP (8/10/6) |
| billing | PPP (11/12/13) | PPP (6/6/7) | PPP (7/11/16) | PPP (13/12/12) |

36/36 passed, 260 LLM calls, 1.24 M input tokens. Per attempt on these three tasks: 7.2 calls and 34.6 k input tokens
(the 6C run at 5 repeats: 7.1 and 34.3 k; the 6B run, 2 repeats: 7.8 and 38.6 k), so the fixes cost nothing that shows.
The wrong-row removal does not come back: 0 of 12 members attempts (glm 4.0 calls per attempt, as before), with the label
cut to the row's first cell. `read_page` straight after a navigate: 5 of 36 attempts.

| finding | what it did | what changed |
|---|---|---|
| Critical: two tabs read in one turn (the calls run in parallel) were given the same ref numbers | 3 of 3 `read_page` pairs and 5 of 6 `navigate` pairs; a ref used without `tabId` then named an element in each tab and the click went to the current tab's (it pressed "Delete account") | each read takes a range of numbers from the session's counter before it asks the page (3000; 1 for a lookup by coordinates, a full range since fix round 2) and gives back what it did not use unless another range was taken meanwhile; a ref that two tabs were given (a page from before this numbers per tab) is refused without `tabId`, naming both |
| Critical: a row longer than its label was marked said | "no new or changed ... text" after every Role cell of a table changed | the row is said only when the label shows all of it |
| Important: the label cost and its stability | 40 rows of the same button: 1,275 -> 3,356 characters in the first reply, and a "last seen" cell that ticks turned every delta into the whole listing (3,223 characters against 200) | the label is what the row says first (its first cell with text, 40 characters); the whole row where the first cells do not tell the twins apart (for each row since fix round 2) |
| Important: a read that overlapped a confirm raised by a timer | 15 s, then "behind a dialog", though the extension knew | every call to the page races the dialog; the call ends with the question |
| Important: the text of a script ("Row 300" in a JSON blob) | `scroll to_text` said "in the page but not shown" and did not scroll | the walker skips script, style, noscript, template, head, svg |
| Important: text in shadow roots and same-origin frames | "no new or changed ... text" while it changed | counted as page text; no text claim next to a frame of another origin |
| Important: a key answered a question the agent had not been shown | the user answered question 1, the page asked question 2, the agent's Enter accepted it | a dialog records that its question was put in a reply; an unseen one is shown first |

The label, measured (characters of the reply; 6B had no labels, 6C is the first build, "now" the label of the review):

| | first reply, 40 rows | after Next page | scroll while the cells tick | `members` page of the suite |
|---|---|---|---|---|
| 6B (no labels) | 1,275 | 1,256 | 200 | 1,108 |
| 6C, whole row, 60 characters | 3,356 | 3,316 | 3,223 | 1,120 |
| now, first cell, 40 characters | 1,885 | 1,836 | 140 | 1,353 |

On the members page the rows are in the page text again, as in 6B, and each button has `(row "Dana Whitfield")`: 233
characters more than the first build (the 8 pages of the suite, navigate replies: 4,772 -> 4,763 -> 4,996). `bench/tokens.js` is
unchanged, 14,175 characters (its flows have no same-named controls). Hybrids: the previous service worker with this content
script passes e2e, deltas, reading, background tabs, handoff, rows and text (95/95); this service worker with the previous
content script passes 105 of 106 (the one failure expects the new label); with the content script from before 6C it passes 61
of 63 (a ref number reused after a navigation, and the text claim: both are the page script's).

Not done, in the ledger: a dialog that was open before the debugger attached cannot be seen or answered; a live region
rewritten with the same text every 500 ms is told in every reply; a table that rewrites its rows in place can have another
person in the row by the time the model clicks (the label is read at read time); a `display:none` copy of the text still
stops `to_text` when the real match is a virtualized row that is not drawn yet.

After the second review of Task 6C (fix round 2), extension 8c743c8. A scoped review of fix round 1 found its seven fixes
holding, and in the lines it changed one Important and six Minor faults, plus two in code it did not touch, one of them a security
hole. Each was reproduced, fixed with a test that failed first, and committed on its own (e42d1c1..8c743c8):

| finding | what it did | what changed |
|---|---|---|
| O1 (older code, Important): a page could set the session's ref counter | a page that printed `[ref_99999999999999999999]` in its text, a name or a field's value moved the counter to 1e20: every element of every later listing, in every tab of the session, was given the one number `ref_100000000000000000000`, and a click on any of them went to the last; with 22 digits no ref could be used at all until the session ended | a ref is read only where the extension writes one in a listing line (after the quoted name, so a name that says `[ref_9]` is skipped), only up to the page's own text, and a number of a billion or more never counts; the two attribute values a listing printed as the page wrote them (`aria-expanded`, `aria-level`) are cut to one short line, since a newline in one could write a listing line of its own |
| N3: a good ref refused because another tab's page quotes it | a page with `button "Save" [ref_2]` in its text (these docs, an issue, a log) made `ref_2` of the tab you are on fail with "was given in tabs A and B": a lost turn | the same change |
| N1 (Important): a row label could be text the page does not show | a hidden id column or a tooltip became `(row "ID-90001")`, a name the agent sees nowhere, in the one place that exists to tell identical buttons apart | the first cell and the first text must be visible |
| N5: one repeated first cell sent every label to the whole row | 40 rows with two "User 1": 2,890 characters against 1,804; with a second "User 5" appearing later every line changed, so the reply to the click was the whole listing (2,953 characters) instead of two lines | decided per row: only a row whose first cell another twin has says the whole row (60 characters); the others keep their first cell |
| N2: a lookup by coordinates reserved one number | the page numbers things the listing does not show (a status message), so the number it gave out could lie in the range a read of another tab took meanwhile: 11 of 12 rounds shared a number (the second layer refused the click) | a lookup takes a full range, as a read does, and gives back what it did not use |
| N7: a page script from before the ranges numbered every new page from 1 | with the script on disk older than the service worker, a ref of the page left clicked "Delete account" where "Archive invoice" was meant | content.js says `floors`; `call()` seeds a script that does not, once, after injecting it (as 2813e1b did for every script) |
| N4: "No dialog is showing" left the tab held | every later call returned the question, and Enter and Escape "could not answer", until the tab was closed | that message ends the hold: "The confirm was already closed: the page is not waiting on it any more" |
| O2: a confirm that opens during a screenshot | the screenshot waited the 15 s limit and failed with "behind a dialog" | the screenshot races the dialog like every page script; the question is the reply |

Not fixed, in the ledger: two answers in one turn (a `read_page` and an `Escape` sent together can answer a question whose line was built
while the key was on its way; N6/M11), index and badge first cells giving weak labels (`(row "7")`: the ruling's trade), the injection
and `file_upload`'s DOM calls not raced against a dialog, and a read that fails keeping its range of 3,000 numbers (refs jump, never repeat).

Measured. Full suite 275 of 275 (266 before the round, 9 new tests), `bench/tokens.js` 27 calls and 14,175 characters (unchanged),
the time of a navigate with its listing 376 ms median before and after (24 loads each; the extra call of N7 is not visible). Hybrids (the
working tree's tests, 148 of them, against a mixed extension): the previous service worker with this content script fails only the 6 tests
of what the service worker now does (O1, N3, N2, N4, O2); this service worker with the previous content script fails 5 (the two label
tests and the page-writes-a-line test need the new content script; two more are the seed acting on a script that takes numbers but has
no marker, which only commits between 322ee99 and 99585f6 have); with the content script from before 6C it fails 39, all of them tests of
what that script lacks (row labels, the text claims, the ranges). The reviewer's repro for N7 (that old script, a ref of the page the tab
has left): "Clicked button "Delete account"" with the previous service worker, "ref_2 is stale or not found" with this one (the new page is
numbered 4, 5, 6).

The focus ladder (`bench/results/hard-after-6c-fix2.json`: members, menu, billing, 2 repeats, four models): 23 of 24 passed, 174 LLM
calls, 847 k input tokens; per attempt 7.25 calls and 35.3 k (fix 1: 7.22 and 34.6 k; the 6C run 7.4 and 36.7 k; 6B 7.8 and 38.6 k).
The wrong-row removal stays at 0 (members 8 of 8, Dana Whitfield asked first in all). The one failure is Haiku `menu` #2, which
cancelled the dialog after reading its paragraph ("changes ... are published automatically") against the task's "do not publish
anything": the 6B failure of the same cell, a task wording that a model can read both ways (Haiku has passed `menu` in 15 of its 16
attempts since 6B).

The full ladder, end of the task (`bench/results/hard-after-6c-final.json`, 4 models x 8 tasks x 2, extension 8c743c8, the last commit that
touches `extension/`):

| | passed | LLM calls | input tokens | output tokens | Haiku, 16 attempts |
|---|---|---|---|---|---|
| 6B (6ab5b25) | 62/64 | 486 | 2.43 M | 56.1 k | $0.0411 |
| 6C first build (2e3974f) | 64/64 | 449 | 2.18 M | 51.0 k | $0.0356 |
| now (8c743c8) | 64/64 | 462 | 2.25 M | 51.9 k | $0.0373 |

Per model, calls / input tokens, 6B -> 6C -> now: deepseek 118 / 441 k -> 124 / 459 k -> 121 / 446 k; haiku 96 / 934 k -> 86 / 817 k -> 87 /
830 k; glm 112 / 364 k -> 107 / 343 k -> 114 / 375 k; qwen 160 / 688 k -> 132 / 561 k -> 140 / 599 k. Per task, calls over the four models,
6B -> 6C -> now: splash 59 -> 49 -> 48, menu 57 -> 53 -> 50, booking 64 -> 60 -> 63, upload 55 -> 46 -> 50, orders 42 -> 41 -> 47,
members 43 -> 40 -> 39, billing 87 -> 85 -> 85, signup 79 -> 75 -> 80. The 13 calls (+3%) over the first 6C build are the spread of
eight cells of two attempts (the largest: glm `orders` #1 tried a URL it guessed, 9 calls against 5-6; each cell moves by 1-4 either way,
and the tasks that moved are ones the fixes do not touch: no same-named controls, no dialog, one tab); an attempt has 1.6 calls of spread within its
cell (pooled over the three full ladders, 96 degrees of freedom), which makes 13 calls the spread of a total of 64 attempts and 18 that of
the difference between two totals. Against 6B it is still 5% fewer calls and 7% fewer input tokens, with
the wrong-row removal gone. Tool calls 421 -> 459 (`get_page_text` 17 -> 22, `read_page` 54 -> 47; `read_page` right after a navigate
13 -> 12). No attempt met a new message of this round ("already closed" and "could not answer" appear in none of the 64); two glm
`billing` attempts used a ref of the invoice list in the invoice's tab, as in the runs before ("ref_27 is from tab ...").

A third, short round (20a3655, 031ba53, 93453a2) closed the last three Minors of the re-review, none of which changes what a model sees on the
suite (`bench/tokens.js` 27 calls, 14,175 characters, as before; no ladder was run): the kind printed in front of a message (`alert`, `status`)
is kept only when it is letters, else `live`, since a line break or a tab in a live region's `role` wrote a listing line of the page's own; an
old page script is seeded from a range of its own, not the session's next number, because two tabs injected in one turn were numbered alike and a
stale ref of the one that had navigated clicked in the other ("Delete account" for "Archive invoice", with the content scripts of 4a89de1, 2813e1b
and 99585f6; now "stale or not found"); and text in a `display:contents` wrapper counts as shown when a row is labelled. Full suite 278 of 278.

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
