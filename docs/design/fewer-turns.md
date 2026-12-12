# Fewer turns: what an agent pays for, and what we cut

An agent driving a browser pays for model turns and for the tokens it reads in each one. The DOM read itself is
cheap. Every reply that makes the model ask again ("what happened?", "where is it?", "why did that fail?") costs
a turn and a fresh read of the conversation. So the work below aims at one thing: each tool reply should answer the
next question before the model asks it.

## How it is measured

- **bench/tokens.js**: four scripted flows (form fill, long list, catalogue search, widgets) on local fixtures. It
  counts characters returned to the model. It is deterministic, so it catches size regressions. It cannot show
  turns saved, because a script makes the same calls whatever the replies say.
- **bench/hard**: eight tasks built from failures seen on real sites: a splash screen, a radio menu, a read-only date
  field, a file upload, a virtualized order list, a members table with identical "Remove" buttons, a billing page
  where the amount has to be read before it is typed, and a sign-up form with validation. Each task has a
  server-side check of the outcome. A scripted solver passes all eight and a scripted wrong solver fails all eight.
  The ladder runs cheap models on them: Haiku 5.5, DeepSeek v4.1 Flash, GLM 5.3 Flash and Qwen 3.8 Flash, two
  attempts each, in a fresh headless Chromium with the extension loaded.

## Results so far

| | Passed (of 64) | LLM calls | Input tokens | Scripted-flow chars |
|---|---|---|---|---|
| Before | 60 | 712 | 4.36M | 24,064 |
| Reliability fixes | 64 | 622 | 3.58M | 24,064 |
| Deltas, background tabs | (not laddered) | | | 13,957 |
| Page said, honest errors, scroll to text | 62 | 486 | 2.43M | 14,239 |
| Rows on identical controls, held confirm, refs per session, version skew | 64 | 449 | 2.18M | 14,175 |
| The same, after two reviews of it (ref numbers a page cannot touch, row labels per row) | 64 | 462 | 2.25M | 14,175 |

The two failures in the Task 6B row: Haiku declined a confirmation whose text clashed with the task's "do not
publish anything", once it could see that text in the click reply. GLM removed the wrong member, two rows off, on a
page with twelve identical "Remove" buttons, and the page's `confirm()` was accepted automatically. The last row
targets the second failure. On that task, five attempts per model, the Task 6B extension made GLM remove the wrong member
first in 3 of 5 attempts (17 of 20 passed overall); with the row on each button and the confirmation left for the
agent to answer, 0 of 48 attempts did (all passed). Two runs of the full ladder on the last row differ by 4 calls and
0.5% of the input tokens, so the totals can be compared; single cells (two attempts) cannot.

A review of that work found two Critical faults and five Important ones: two tabs read in the same turn were given the same
ref numbers, so a ref used without a tab id clicked in the wrong tab; a table row longer than its label dropped out of the
page text, and the reply then claimed that no text had changed; a label of the whole row cost 52 characters a line and
changed whenever a cell in the row did; and gaps in the held dialogs, in text claims and in scroll-to-text. They are fixed, each
with a test that failed first. The tasks they touch (members, menu, billing), re-run at three repeats, passed 36 of 36 at 7.2
calls an attempt (7.1 before the fixes), and no attempt removed the wrong member.

A second review, of those fixes, found them holding and added one Important and six Minor faults in the lines they changed, and a
hole in older code: a page that printed `[ref_99999999999999999999]` set the counter of the session to that number, after which every
ref of every tab was the same one. Refs are now read only from the lines of the listing the extension wrote, never from a page's own
words. Those are fixed too, each with a test that failed first. The whole ladder after both rounds: 64 of 64 passed, 462 LLM calls
(449 after the first build, 486 before it), 2.25M input tokens; the 13 calls between the last two are the spread of cells of two attempts,
in tasks the fixes do not touch.

A Haiku attempt costs about a quarter of a cent: 16 attempts went from $0.0475 to $0.0373 ($0.0356 after the first build).

### Background tabs (Chromium with the tab really hidden, not Playwright's emulated focus)

| Action | Before | After |
|---|---|---|
| Click | 5.1 s | 2.0 s |
| Scroll | 6.2 s, and nothing scrolled | 1.0 s |
| Type | 3.1 s | 0.11 s |
| form_input | 3.1 s | 0.06 s |

A hidden tab acknowledges a mouse move only after about 5 s and never takes a wheel event, so clicks no longer wait
for the move and scrolls are done by script (with the scroll event sent by hand, since virtualized lists draw on it).

## What shipped

1. **Reliability.** These were seen on a real console:
   - menuitemradio, menuitemcheckbox and treeitem are listed, with their checked state.
   - Every page call has a 15 s deadline and says so when it expires. Input waits at most 3 s and says why.
   - A first read on an empty page waits up to 3 s for controls to appear.
   - Reads wait for finite animations to end.
2. **Deltas.**
   - After an action the reply lists only what is new ("+"), changed ("~") or gone ("-") since the agent last saw
     the page. Refs it was shown earlier stay valid.
   - A repeated read_page says "unchanged" instead of repeating the listing.
   - A reorder, a navigation or a restore from the back/forward cache gives a full listing again.
   - A read that timed out does not count as seen.
3. **What the page said.**
   - Alerts, status messages, `<output>` and field errors are diff lines in the action's reply.
   - On a page with fewer than 15 controls, the reply also carries the page's text, only the lines not sent before.
4. **Honest errors and forgiving inputs.**
   - form_input refuses read-only fields and points to the page's own control.
   - A click on a coordinate names what it hit.
   - Common slips are accepted: bare refs, `value` for `text`, key names like Return and Esc, shorthand batch items.
   - Pages an extension cannot read are refused at once.
5. **Scroll to text.** `scroll` takes `to_text` and scrolls for at most 20 screens, including inside a scroll box and
   in hidden tabs. On the virtualized-list task this took calls from 96 to 42, over the four models. It finds text split
   over nodes, in shadow roots, frames and one huge element, and says when the text is there but hidden.
6. **Right element, right tab, right question.**
   - Controls that share a role and name carry what their row says first: `button "Remove" [ref_8] (row "Dana Whitfield")`
     (its first cell that the page shows, 40 characters; the whole row, 60, for a row whose first cell another row repeats).
     The rest of the row stays in the page text, and a cell that ticks elsewhere in the row does not change the line.
   - `confirm()` and `prompt()` are held for the agent: the action that raised one ends at once with the question and
     the key that answers it, in a hidden tab too. Alerts are still accepted at once.
   - A ref is issued once per session and belongs to one tab; one from another tab says which. Each read, and each lookup
     by coordinates, takes its numbers from a range of its own, so two tabs read in the same turn cannot be given the same
     ones. The numbers are read back only from the lines of the listing the extension wrote (not from names, values or page
     text, which a page can fill with `[ref_N]`), and a page script that does not take the range is seeded once, from a range of its own.
   - The bridge takes the slips models make (`click`, numeric refs, `value` or `key` for text) so they work with an older
     extension; an argument only a newer extension understands is refused with "reload the extension" instead of being
     ignored.
   - The reply to a navigate no longer promises that `read_page` lists more when it would list the same.

## Next

- **Slips that still cost a call.** A `browser_batch` item without `tool` is a schema error that does not say what to
  write (2 of 128 ladder attempts); a ref used in the tab it was not listed in costs one or two calls (6 of 124). Reading the
  page straight after navigating is a habit of deepseek and qwen (14 of 15 reads): a note saying the listing was complete
  did not change it.
- **Site notes.** A short note per site, written by an agent that learned something ("the date field is set
  through the calendar, not typed"). It is shown once per session to the next agent on that host and marked as
  not instructions. It comes after the slips above: it pays off on the second visit, and the slips cost every visit.
- **Persisted layouts.** Fingerprint a page's structure and keep the listing, so a later session reads only the diff
  against what is remembered, not the page from scratch.
- **Recipes.** Record the steps of a successful session and replay them inside the extension, checking each step
  against the page. The model is asked only where the page differs from the recipe.
- **Open question:** when a session has two or more tabs, should every call have to name its tab?
