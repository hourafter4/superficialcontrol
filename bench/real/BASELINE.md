# Real-site baseline: DeepSeek V4.1 Flash driving Superficial Control

Measured on commit 96b6741 (frozen snapshot, not the working tree). Raw rows, per-call traces and answers: `bench/results/real-baseline-96b6741.json` (replicate run: `real-baseline2-96b6741.json`). Tasks, oracles and checks: `bench/real/tasks.mjs`.

```
node bench/real/run.mjs --ref <sha> --label <name>            # freezes <sha> into /tmp/scb-<sha7>, then 10 tasks x 3 repeats: 9-12 min, 0.15-0.25 USD list price
node bench/real/run.mjs --snapshot /tmp/scb-base --label <name>   # or an existing snapshot (node bench/real/snapshot.mjs <sha> <dir> makes one)
node bench/real/run.mjs --snapshot /tmp/scb-base --preflight      # oracles and self-test of the checks only, no model
node bench/real/report.mjs bench/results/real-<name>-<sha7>.json  # this table again
node bench/real/trace.mjs bench/results/real-<name>-<sha7>.json cvb-it 2   # one attempt, call by call
node bench/real/compare.mjs bench/results/real-baseline-96b6741.json bench/results/real-<name>-<sha7>.json   # before/after
node bench/real/run.mjs --server playwright --label cmp-playwright   # the same tasks and loop against another MCP server: see COMPARISON.md
```

Snapshot 96b6741, 2026-12-15, 3 repeats per task, cap 40 model calls, parallel 3. Headless Chromium, the extension and MCP server of the snapshot, a plain tool loop (text only: screenshots come back as a refusal).

**27/30 attempts succeeded (90%), median 7 model calls and 22.6 s per attempt (model 19.4 s, tools 4.8 s), 8326k input / 79.9k output tokens in all.**

Totals over all attempts: 368 model calls, 342 tool calls, 2113 s of attempt time, 10 screenshots, 13 repeat reads, 11 tool errors, list cost 0.2241 USD.

| task | shape | passed | calls | tool calls | wall s | model s | tool s | tokens in/out | shots | reads (repeat) | tool errors |
|---|---|---|---|---|---|---|---|---|---|---|---|
| cvb-it | filter form: custom multiselect + consent modal + Lithuanian UI | 0/3 (FFF) | 40 | 39 | 299.7 | 260 | 39.7 | 1784k/14.3k | 3 | 30 (5) | 3 |
| cvb-kw | filter form: keyword + unlabeled salary box + consent modal | 3/3 (PPP) | 23 | 22 | 123.3 | 108.3 | 14.8 | 393k/4.6k | 3 | 18 (5) | 3 |
| algolia | SPA search with custom dropdown filters | 3/3 (PPP) | 15 | 14 | 60.1 | 50.8 | 9.4 | 168k/2.1k | 3 | 10 (0) | 2 |
| loan | form with unlabeled inputs, computed result (formula check) | 3/3 (PPP) | 5 | 6 | 20.3 | 15.8 | 4.5 | 24.2k/876 | 1 | 4 (0) | 0 |
| pyrelease | multi-step navigation: release list by date -> release page table | 3/3 (PPP) | 8 | 7 | 26.8 | 20.1 | 5.4 | 72.3k/703 | 0 | 6 (0) | 1 |
| chouse | search -> results -> details page, cookie banner | 3/3 (PPP) | 6 | 5 | 16.4 | 12.4 | 4.5 | 22.6k/459 | 0 | 4 (0) | 0 |
| holidays | cookie banner + tabs + long tables | 3/3 (PPP) | 6 | 5 | 20.9 | 18.8 | 2.4 | 25.3k/820 | 0 | 3 (0) | 0 |
| hnfront | paginated list (second page behind "More") | 3/3 (PPP) | 3 | 2 | 11.9 | 9 | 2.9 | 18.4k/351 | 0 | 0 (0) | 0 |
| books | paginated category listing, aggregate over both pages | 3/3 (PPP) | 10 | 9 | 26 | 21.6 | 4.6 | 77.4k/1.0k | 0 | 14 (3) | 2 |
| apollo | long page (30k+ chars of text), infobox values | 3/3 (PPP) | 6 | 5 | 20.6 | 17 | 3.7 | 35.0k/367 | 0 | 4 (0) | 0 |

Per-task cells are medians over the repeats (P/F per repeat in brackets); shots, reads and tool errors are totals over the repeats.

Tool calls by name, all attempts: computer 90, navigate 79, get_page_text 50, read_page 43, browser_batch 41, form_input 16, tabs_close 12, tabs_context 9, tabs_create 1, Computer 1.

Failed attempts:

- cvb-it #1: no answer (call cap); 40 calls, 378.6 s
- cvb-it #2: no answer (call cap); 40 calls, 299.7 s
- cvb-it #3: no answer (call cap); 40 calls, 249.7 s

## Noise: the same snapshot run twice

| run | passed | model calls | tool calls | median calls | median wall s | total wall s | input tokens | output tokens |
|---|---|---|---|---|---|---|---|---|
| baseline (above) | 27/30 | 368 | 342 | 7 | 22.6 | 2113 | 8.33M | 79.9k |
| baseline2 | 28/30 | 360 | 335 | 7.5 | 23.6 | 1494 | 7.20M | 66.9k |

Without `cvb-it` (which always runs into the 40-call cap or comes close): 248 vs 243 model calls, 2.86M vs 3.04M input tokens, 1185 s vs 878 s of attempt time. Totals over the ten tasks agree to a few percent in calls and tokens, a single task does not: between these two runs one task's total moved from -35% to +44% in model calls and from -61% to +95% in input tokens (`books` 8/22/10 calls in one run, 11/8/7 in the other; `loan` 4/7/5 and 5/13/5). `compare.mjs` prints both. Attempt time is the noisiest number, because 86% of it is the model API's latency (about 5 s per call, 2-35 s spread): compare calls and tokens first, time second, and a task's pass rate only over many repeats (`cvb-it` was 0/3, then 1/3, the pass at 37 of 40 calls).
