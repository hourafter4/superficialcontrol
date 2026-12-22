// Two runs side by side:  node bench/real/compare.mjs bench/results/real-baseline-96b6741.json bench/results/real-<after>-<sha7>.json
// Judge by the totals first (model calls, input tokens); a single task's cell of 3 repeats moves by +-50% on identical code
// (see the noise section of BASELINE.md), and attempt time follows the model API's latency as much as the tools.
import fs from 'node:fs';
import { summarize } from './report.mjs';

const [a, b] = process.argv.slice(2).map(f => (f ? JSON.parse(fs.readFileSync(f, 'utf8')) : null));
if (!a || !b) { console.error('usage: node bench/real/compare.mjs <before.json> <after.json>'); process.exit(2); }
const sa = summarize(a.rows), sb = summarize(b.rows);
const pct = (x, y) => (x ? `${y >= x ? '+' : ''}${Math.round(100 * (y - x) / x)}%` : '-');
const cell = (x, y, f = v => v) => `${f(x)} -> ${f(y)} (${pct(x, y)})`;
const k = n => `${(n / 1000).toFixed(0)}k`;
console.log(`before: ${a.label} on ${a.server?.label ?? a.snapshot.sha}; after: ${b.label} on ${b.server?.label ?? b.snapshot.sha}\n`);
console.log('| task | passed | model calls (total) | input tokens (total) | median wall s |\n|---|---|---|---|---|');
for (const t of Object.keys(sa.perTask)) {
  const x = sa.perTask[t], y = sb.perTask[t];
  if (!y) { console.log(`| ${t} | only in before | | | |`); continue; }
  console.log(`| ${t} | ${x.passed}/${x.attempts} -> ${y.passed}/${y.attempts} | ${cell(x.modelCalls, y.modelCalls)} | ${cell(x.inputTokens, y.inputTokens, k)} | ${cell(x.medianWallS, y.medianWallS, v => v.toFixed(1))} |`);
}
const x = sa.overall, y = sb.overall;
console.log(`| **all** | ${x.passed}/${x.attempts} -> ${y.passed}/${y.attempts} | ${cell(x.modelCalls, y.modelCalls)} | ${cell(x.inputTokens, y.inputTokens, k)} | ${cell(x.medianWallS, y.medianWallS, v => v.toFixed(1))} |`);
console.log(`\ntool calls ${cell(x.toolCalls, y.toolCalls)}, screenshots ${x.screenshots} -> ${y.screenshots}, repeat reads ${x.repeatReads} -> ${y.repeatReads}, tool errors ${x.toolErrors} -> ${y.toolErrors}, median calls ${x.medianCalls} -> ${y.medianCalls}`);
