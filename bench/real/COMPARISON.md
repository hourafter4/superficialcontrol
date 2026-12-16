# Superficial Control against other browser MCP servers

Same model, same loop, same prompt, same ten real-site tasks (3 repeats each), same checkers. Only the MCP server changes. Run on 2026-12-16 with Superficial Control 0.3.1 (commit 04113e8). Model: DeepSeek V4.1 Flash through OpenCode Go, text only. Raw rows and per-call traces: `bench/results/real-cmp-*.json` (the solo Superficial run is `real-cmp-sc-04113e8.json`, the concurrent one `real-cmp-sc-concurrent-04113e8.json`).

## Result

All seven runs started in the same second and ran side by side (10 minutes in all, 3 attempts at a time in each), so every row saw the same API speed. Wall times compare with each other, not with BASELINE.md or with the solo run below.

| server | passed | median calls | total calls | input tokens | median wall s | tool errors |
|---|---|---|---|---|---|---|
| Superficial Control 0.3.1 | 30/30 | 6.5 | 233 | 2.40M | 25.4 | 0 |
| Playwright MCP 0.0.87 | 30/30 | 8.5 | 331 | 6.12M | 40.6 | 13 |
| Chrome DevTools MCP 1.16.0 | 29/30 | 7.5 | 333 | 10.09M | 32.2 | 19 |
| browser-use 1.0.12 (MCP server) | 30/30 | 9.5 | 336 | 1.86M | 45.3 | 13 |
| Browser MCP 2.5.0 | 29/30 | 8 | 345 | 3.85M | 33.3 | 29 |
| *extra:* DevTools MCP `--slim` (3 tools) | 30/30 | 9 | 319 | 2.25M | 37.9 | 16 |
| *extra:* browser-use with its server instructions in the prompt | 29/30 | 10 | 395 | 5.11M | 46.5 | 19 |

More columns for the same rows:

| server | output tokens | list cost USD | tools listed | definitions + prompt, tokens (1st call) | tool reply, median / mean chars | calls that run page JavaScript | model API 429s |
|---|---|---|---|---|---|---|---|
| Superficial Control 0.3.1 | 37.0k | 0.167 | 12 | 3.9k | 2.0k / 3.3k | 0% | 0 |
| Playwright MCP 0.0.87 | 49.2k | 0.314 | 25 | 5.2k | 641 / 5.2k | 35% | 0 |
| Chrome DevTools MCP 1.16.0 | 51.7k | 0.386 | 37 | 9.4k | 239 / 6.3k | 42% | 0 |
| browser-use 1.0.12 | 54.4k | 0.157 | 4 | 1.1k | 290 / 1.5k | 79% | 0 |
| Browser MCP 2.5.0 | 44.6k | 0.193 | 1 | 0.7k | 441 / 2.5k | 49% | 0 |
| DevTools MCP `--slim` | 43.9k | 0.160 | 3 | 0.6k | 103 / 3.5k | 78% | 0 |
| browser-use + instructions | 69.9k | 0.239 | 4 | 4.6k | 319 / 1.6k | 81% | 0 |

Superficial Control alone, earlier the same day (nothing else running): 30/30, median 6.5 calls, 218 calls, 2.08M input tokens, median 23.6 s, list cost 0.162 USD. The concurrent row above is +7% in calls, +15% in tokens and +8% in median time against it: that is the size of the noise.

What the numbers say:

- Nobody is stuck. Every server finishes 29 or 30 of 30. The three misses are one attempt each: DevTools MCP and browser-use+instructions hit the 40-call cap on `cvb-it` (the hardest task for everyone), and Browser MCP gave a shortened title on `algolia` (see its section). Capability on these ten tasks is not what separates the servers.
- Fewer calls and less time is where Superficial leads: 233 calls against 319 to 395 (+37% to +70% for the others), and a median attempt of 25.4 s against 32 to 47 s. Playwright MCP takes 1.6x and browser-use 1.8x the median time; summed over all 30 attempts, 1.55x and 1.5x. Model time per call is about the same for every row (3.6 to 4.1 s), so time follows the number of calls.
- Tokens are not a Superficial win. browser-use (1.86M) and DevTools `--slim` (2.25M) send as many or fewer input tokens than Superficial (2.40M): their prompt is 0.6k to 1.1k tokens and the model reads a page with a one-line script. Browser MCP sends 1.6x, Playwright MCP 2.5x, DevTools MCP 4.2x. Cost in dollars follows tokens: 0.157 / 0.160 / 0.167 USD for browser-use, `--slim` and Superficial, 0.19 Browser MCP, 0.31 Playwright MCP, 0.39 DevTools MCP.
- The 429 count is 0 for every server, no attempt had to be restarted, none was skipped. About 1.6 USD of list price for the seven rows.

Per task, passed of 3 and median model calls in brackets:

| task | Superficial | Playwright | DevTools | `--slim` | browser-use | bu + instr. | Browser MCP |
|---|---|---|---|---|---|---|---|
| cvb-it | 3/3 (17) | 3/3 (28) | 2/3 (19) | 3/3 (19) | 3/3 (18) | 2/3 (40) | 3/3 (33) |
| cvb-kw | 3/3 (8) | 3/3 (19) | 3/3 (23) | 3/3 (10) | 3/3 (18) | 3/3 (23) | 3/3 (26) |
| algolia | 3/3 (4) | 3/3 (11) | 3/3 (13) | 3/3 (8) | 3/3 (14) | 3/3 (16) | 2/3 (13) |
| loan | 3/3 (5) | 3/3 (7) | 3/3 (5) | 3/3 (8) | 3/3 (12) | 3/3 (12) | 3/3 (8) |
| pyrelease | 3/3 (10) | 3/3 (9) | 3/3 (8) | 3/3 (9) | 3/3 (9) | 3/3 (8) | 3/3 (7) |
| chouse | 3/3 (6) | 3/3 (8) | 3/3 (8) | 3/3 (7) | 3/3 (6) | 3/3 (7) | 3/3 (7) |
| holidays | 3/3 (4) | 3/3 (6) | 3/3 (5) | 3/3 (7) | 3/3 (8) | 3/3 (5) | 3/3 (5) |
| hnfront | 3/3 (3) | 3/3 (9) | 3/3 (8) | 3/3 (8) | 3/3 (7) | 3/3 (7) | 3/3 (9) |
| books | 3/3 (11) | 3/3 (8) | 3/3 (7) | 3/3 (6) | 3/3 (9) | 3/3 (7) | 3/3 (5) |
| apollo | 3/3 (5) | 3/3 (7) | 3/3 (6) | 3/3 (6) | 3/3 (6) | 3/3 (8) | 3/3 (6) |

Input tokens, all 3 attempts of a task (k = thousand):

| task | Superficial | Playwright | DevTools | `--slim` | browser-use | bu + instr. | Browser MCP |
|---|---|---|---|---|---|---|---|
| cvb-it | 895k | 2.08M | 3.43M | 886k | 612k | 2.36M | 1.90M |
| cvb-kw | 243k | 1.81M | 3.48M | 783k | 510k | 1.16M | 1.18M |
| algolia | 98k | 655k | 864k | 114k | 224k | 498k | 267k |
| loan | 86k | 247k | 234k | 102k | 120k | 242k | 87k |
| pyrelease | 295k | 350k | 626k | 119k | 85k | 211k | 155k |
| chouse | 97k | 206k | 278k | 51k | 55k | 131k | 82k |
| holidays | 57k | 121k | 234k | 65k | 61k | 113k | 29k |
| hnfront | 77k | 208k | 384k | 82k | 76k | 144k | 53k |
| books | 424k | 265k | 216k | 32k | 56k | 131k | 60k |
| apollo | 125k | 176k | 352k | 19k | 63k | 120k | 35k |

Superficial is worst on `books` (11 calls, 424k tokens; the others 5 to 9 calls). A product list is one `querySelectorAll` away for a server that can run page JavaScript (Browser MCP did it in 4 calls), while Superficial has no such tool: it reads each page as text, and the site's own cut-off titles make the model look some of them up again.

## Why the numbers look like this

The biggest difference is what a reply to `navigate` or `click` contains.

- **Superficial Control** returns the page with the action: title, URL and the page's links, buttons and fields with refs, then on later actions only what is new, changed or gone. The model usually has what it needs to take the next step. No call runs page JavaScript (there is no such tool), 0 tool errors in 204 calls, and `browser_batch` runs several actions in one call (26 calls carrying 55 actions). Weak spot: the `books` result above.
- **Playwright MCP** answers an action with the code it ran, the URL, the title and a link to a snapshot file (86 of 115 action replies; 13 more were errors). A model in this loop cannot open a file, so it calls `browser_snapshot` (34k characters on calculator.net) or `browser_find`, or writes JavaScript (35% of calls). Hence the 2.5x tokens: the median reply is 641 characters and the mean 5.2k. 13 errors, 6 of them 5-second click timeouts on cvbankas.lt, where the consent dialog "intercepts pointer events".
- **Chrome DevTools MCP** needs a `pageId` on every page call, so the first call is `list_pages` or `new_page`. Actions answer in one line ("Successfully clicked on the element"); `click` and `fill` can return a snapshot (`includeSnapshot: true`, used in 12 of 91 actions) and `take_snapshot` is the other way. Its 37 tools make a 9.4k-token prompt that goes out with every call, replies average 6.3k characters, and 42% of calls run `evaluate_script`: a call sends 30k tokens on average (Superficial 10k), 10.09M in all. 19 errors, 12 of them "the element did not become interactive", 11 of those on cvbankas.lt behind the consent dialog.
- **DevTools `--slim`** has `navigate`, `evaluate` and `screenshot`. The prompt is 0.6k tokens, so 319 calls cost only 2.25M. The model writes JavaScript for everything (78% of calls), and in half of the attempts it navigates to a URL it typed instead of the start page. 12 of 16 errors are "Illegal return statement" (a script that is not an expression).
- **browser-use** (`browser-use --cli-mcp`) has one real tool, `browser_exec`, which runs the Python the model writes against the browser (`new_tab`, `js`, `cdp`, `click_at_xy` ...) and returns what the code prints. Replies are small (median 290 characters) and the prompt is 1.1k tokens, hence the fewest input tokens. But 79% of calls are JavaScript inside Python strings, which fails on quoting and selectors (13 errors), and no reply shows the page unless the code prints it: 336 calls and the slowest median of the five main rows (45 s). Its server instructions (13.7k characters, the skill text) were tried as a separate row: more tokens (5.11M), more calls (395), no better.
- **Browser MCP** has one tool, `browser`, that takes command lines (`goto`, `click e12`, `fill`, `snapshot -i`, `eval`), several per call (113 of 316 calls). Replies are terse and the prompt is 0.7k tokens, but it has the most errors (29): 11 clicks refused because the target "is covered by" another element, mostly the consent dialog ("e41 is covered by `<div.fc-dialog-overlay>`"), 11 targets that matched nothing or too many ("Nothing matches", "article matched 30 elements"), and a few slips in command syntax (`snapshot -i | head -60`). Its snapshot is cut at about 10k characters ("cut at 9835 of 68397 characters") and on algolia it printed the result title as one `[0=T] [1=r] ...` node per character; the model put the title together and dropped "SQLite", which is the failed `algolia` attempt.

The same task through each server, `hnfront` (rank 37 of the Hacker News archive of 2015-01-01, which is on page 2 behind "More"), the attempt with the median number of calls; arguments shortened:

```
Superficial Control    3 calls, 22k tokens, 12.6 s
  navigate .../front?day=2015-01-01        9.0k chars: title, URL, the links and buttons with refs; "More" is ref_193
  computer left_click ref_193              "Clicked link "More". Page changed: ...&p=2" + the new page (9.2k chars)
  answer: #37 "Show HN: Guide to Elite College Admissions and SAT Prep", BlackJack

Playwright MCP         9 calls, 65k tokens, 47 s
  browser_navigate .../front?day=2015-01-01   299 chars: code, URL, title, link to a snapshot file
  browser_evaluate rows.slice(30,40) of tr.athing   []   (page 1 has 30 rows)
  browser_evaluate document.body.innerHTML.slice(0,3000), then rows[36] -> undefined, then look for "More"
  browser_navigate ...&p=2, browser_evaluate rows.map(...) -> item 37, browser_evaluate again to check
  answer

Chrome DevTools MCP    8 calls, 96k tokens, 29 s
  navigate_page {pageId:1, type:url, url}  182 chars: "Successfully navigated" + page list
  evaluate_script ranks (30 rows), evaluate_script count + links, evaluate_script "More" href
  navigate_page ...&p=2, evaluate_script rows, take_snapshot selector "body" (24k chars)
  answer

DevTools MCP --slim    8 calls, 28k tokens, 38 s
  navigate .../front?day=2015-01-01   63 chars: "Navigated to ..."
  evaluate x2 (the first returns first:[], the second all 30 rows), navigate ...&p=2, evaluate x3 (rows, row 37's subtext, its title)
  answer

browser-use            7 calls, 15k tokens, 42 s
  browser_exec new_tab(url); wait_for_load(); print(page_info())
  browser_exec js(...) x2  (row count 30, last links: "More" -> front?day=2015-01-01&p=2)
  browser_exec goto_url(...p=2); js(rows)   browser_exec js(row 37)   browser_screenshot (refused)
  answer

Browser MCP            9 calls, 12k tokens, 74 s
  browser goto .../front?day=2015-01-01  147 chars: "✓ goto ... Page: ... — title"
  browser eval "() => ...tr.athing..." x4 (rows 0-2, then slice(30,45) -> [] because page 1 has 30 rows, then the count, then the "More" link)
  browser goto ...&p=2, browser eval rows.slice(0,10), browser eval row 37 + subtext
  answer
```

The consent dialog on cvbankas.lt (`cvb-it`, `cvb-kw`) shows the same thing. Superficial's first `navigate` reply lists the "Sutinku" button with a ref, and the model dismisses it in the same batch as its next click (8 and 17 calls). With Playwright MCP, DevTools MCP and Browser MCP the first click fails with a message about an overlay or "did not become interactive" and the model has to work out that a consent dialog is in the way; browser-use and `--slim` go round it by setting field values with JavaScript. The two tasks cost the others a median of 10 to 40 calls each.

## Method

One harness for every server: `bench/real/run.mjs --server <name>` starts each attempt in its own process (`agent.mjs`), connects to the server over stdio, takes its `tools/list` as it is (name, description, input schema) and runs a plain OpenAI-style tool loop against DeepSeek V4.1 Flash (OpenCode Go, thinking on). The loop, the system prompt, the task prompts, the cap of 40 model calls and 420 s per attempt, the cut of a tool reply at 50k characters and the checkers are the same code for every server. An answer is compared by code with what the site itself says, read when the run starts and, for data that moves, again when the attempt ends (`tasks.mjs`). 10 tasks x 3 repeats per server, 3 attempts at a time inside a server.

- Prompt, one line for everybody: "You operate a web browser through the given tools to complete the user's task. When the task is complete, reply without a tool call, giving the answer the user asked for." No server instructions are passed, except in the one row that says so.
- Images: the model is text-only, so an image in any server's reply (a screenshot) becomes the same refusal text ("ERROR: Cannot read image (this model does not support image input). Inform the user.") and is counted. Text goes through unchanged; an embedded text resource is passed as its text. Screenshots refused: Superficial 3, Playwright MCP 5, DevTools MCP 6, browser-use 14, Browser MCP 6, `--slim` 0.
- Browser: Chrome for Testing 159.0.8154.6 (Playwright's Chromium, the build the Superficial runs use), headless, 1280x800, a throwaway profile per attempt, never a visible window and never the user's Chrome. Superficial: the extension loaded by the harness (`test/launch.js`). Playwright MCP: `--headless --isolated --executable-path <that Chromium> --viewport-size 1280x800`. DevTools MCP: `--headless --isolated --executablePath <that Chromium> --viewport 1280x800 --no-usage-statistics --no-performance-crux`. browser-use: attached over CDP (`BU_CDP_URL`) to a Chromium the harness starts, with its own empty HOME so it cannot find a person's Chrome. Browser MCP: the extension (2.2.3, from the Chrome Web Store) loaded into a throwaway Chromium; the harness does what a person does once, pressing Allow in the popup, through the extension's own message handler; the extension's analytics hosts and `browsermcp.io` (it opens a welcome page there) are blocked.
- Versions: Playwright MCP 0.0.87 (the newest; the 0.0.86 in `package.json` returns snapshots as file links the same way), `chrome-devtools-mcp` 1.16.0, `browser-use` 1.0.12, `@browsermcp/mcp` 2.5.0.
- Nothing is done per server beyond starting it: no consent-banner handling, no hints, no retries on a failed attempt. Harness rules that apply to all: an attempt that fails after a `net::ERR_*` page error runs once more; an attempt that fails before any model call is started again (up to twice; none needed); a 429 from the model API is waited out with back-off and counted (none happened).
- Seven runs at once: 21 headless browsers on one 12-core Mac, one API key. Each run starts its task list at a different task (`--rotate 0` to `6`) so that they did not open the same site at the same moment. Superficial finished first (6.7 min), the slowest row last (10 min), so the last minutes were shared by fewer runs, which favours the slower rows if anything.

## Caveats

- **Superficial Control is the home team.** Its tool replies were tuned against these ten tasks and this model (27/30 at the first baseline, 30/30 after fixing what these sites showed). The other servers got no such tuning, and the tasks and checkers were written by the Superficial authors. Read its numbers as what a tuned tool gets on sites it has seen, not as a forecast for sites it has not.
- **One model.** DeepSeek V4.1 Flash is cheap and cannot look at screenshots. A vision model or a frontier model may use these tools differently (screenshots, coordinates, longer plans) and change the order; the servers that lean on screenshots lose most here.
- **Defaults only.** No flags that change what a tool replies (`--snapshot-mode`, `--no-page-id-routing`, `--caps`), no skills or instruction files (Chrome DevTools "for agents" also ships skills; browser-use ships 13.7k characters of instructions, tried in the extra row), no prompt help. The two extra rows are labelled.
- **browser-use was run as an MCP server**, the way an agent client uses it, not as its own agent (the Python `Agent` loop with its own prompts and model calls), which is a different loop and was not run. Its model-visible tool is a Python REPL, so part of its cost is the model's Python and JavaScript, not the server.
- **30 attempts per row.** Identical runs differ by about 15% in totals and by 50% in one task's three attempts (BASELINE.md). A difference of 20 to 30% in a total is not a finding; the calls gap above (+37% to +70%) and the 2.5x and 4.2x in tokens are.
- **Real sites move and see seven runs at once.** A site could have rate-limited the burst; no failure here was one. Failures are listed with their reason.
- **Wall time is 85 to 90% model API latency**, and it is comparable only inside this concurrent set. Browser start-up is outside the timed loop for Superficial, browser-use and Browser MCP (the harness starts the browser) and inside the first tool call for Playwright MCP and DevTools MCP (median 1.6 and 1.9 s against 1.2 s for Superficial's first call, which includes a page load): well under 1 s of difference per attempt.
- **Headless, throwaway browsers.** All of these can also attach to a person's logged-in Chrome; this tests none of that, nor permissions, hand-over on a login, or safety.

## Reproduce

```
# once, outside the repo (SCC_TOOLS, default /tmp/scc-tools)
npm i --prefix /tmp/scc-tools/pw @playwright/mcp@0.0.87
npm i --prefix /tmp/scc-tools/dt chrome-devtools-mcp@1.16.0
npm i --prefix /tmp/scc-tools/bm @browsermcp/mcp@2.5.0
uv venv --python 3.12 /tmp/scc-tools/bu && uv pip install --python /tmp/scc-tools/bu/bin/python browser-use==1.0.12
# Browser MCP's extension 2.2.3 (Web Store id bjfgambnhccakkhmkepdoekmckoijdlc): download the CRX, cut its header, unzip to /tmp/scc-tools/bm-ext/unpacked
#   python3 -c "import struct,zipfile,io,sys; d=open('bm.crx','rb').read(); zipfile.ZipFile(io.BytesIO(d[12+struct.unpack('<I',d[8:12])[0]:])).extractall('/tmp/scc-tools/bm-ext/unpacked')"

# every row, from the repo root (PATH with the node that bridge/host.sh pins); run them at once, as here, or one after the other
E="--env-file <file with OPENCODE_API_KEY>"
node bench/real/run.mjs --ref 04113e8 --label cmp-sc-concurrent --out bench/results/real-cmp-sc-concurrent-04113e8.json $E
node bench/real/run.mjs --server playwright    --label cmp-playwright    --rotate 1 $E
node bench/real/run.mjs --server devtools      --label cmp-devtools      --rotate 2 $E
node bench/real/run.mjs --server devtools-slim --label cmp-devtools-slim --rotate 3 $E
node bench/real/run.mjs --server browser-use   --label cmp-browser-use   --rotate 4 $E
node bench/real/run.mjs --server browser-use --server-instructions --label cmp-browser-use-instr --rotate 5 $E
node bench/real/run.mjs --server browsermcp    --label cmp-browsermcp    --rotate 6 $E

# the tables above; --server also takes any command line, e.g. --server "npx -y some-mcp --headless"
node bench/real/cmp.mjs "Superficial Control=bench/results/real-cmp-sc-concurrent-04113e8.json" "Playwright MCP=bench/results/real-cmp-playwright.json" ...
node bench/real/trace.mjs bench/results/real-cmp-playwright.json hnfront 1      # one attempt, call by call
```

`bench/real/servers.mjs` holds how each server is started; `bench/real/cmp.mjs` prints the tables.
