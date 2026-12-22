// The head-to-head table of several runs (bench/real/COMPARISON.md):
//   node bench/real/cmp.mjs "Superficial Control=bench/results/real-cmp-sc-04113e8.json" "Playwright MCP=bench/results/real-cmp-playwright.json" ...
// One row per result file, in the order given. Totals and medians are over every attempt (10 tasks x 3 repeats); the per-task
// tables give the pass count and the median number of model calls. Judge calls and tokens first, wall time last (see BASELINE.md).
import fs from 'node:fs';
import { summarize, median } from './report.mjs';

const args = process.argv.slice(2);
if (!args.length) { console.error('usage: node bench/real/cmp.mjs "<name>=<results.json>" ...'); process.exit(2); }
const runs = args.map(a => {
  const i = a.indexOf('='), name = i < 0 ? a : a.slice(0, i), file = i < 0 ? a : a.slice(i + 1);
  const res = JSON.parse(fs.readFileSync(file, 'utf8'));
  return { name: i < 0 ? res.server?.label ?? res.label : name, res, s: summarize(res.rows) };
});
const k = n => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1000 ? `${(n / 1000).toFixed(n >= 1e5 ? 0 : 1)}k` : String(n));
const r1 = v => (v == null ? '-' : Number.isInteger(v) ? String(v) : v.toFixed(1));
const firstIn = res => median(res.rows.map(r => r.steps?.[0]?.inTok).filter(Boolean));   // system prompt + task + tool definitions: what one empty call costs

console.log('| server | passed | median calls | total calls | input tokens | output tokens | median wall s | tool errors | list cost USD |', '\n|---|---|---|---|---|---|---|---|---|');
for (const { name, res, s } of runs) {
  const o = s.overall, infra = res.rows.filter(r => r.infra).length;
  console.log(`| ${name} | ${o.passed}/${o.attempts}${infra ? ` (${infra} infra)` : ''} | ${r1(o.medianCalls)} | ${o.modelCalls} | ${k(o.inputTokens)} | ${k(o.outputTokens)} | ${r1(o.medianWallS)} | ${o.toolErrors} | ${o.listCostUsd} |`);
}

const tasks = Object.keys(runs[0].res.tasks);
const grid = (title, cell) => {
  console.log(`\n${title}\n\n| task | ${runs.map(r => r.name).join(' | ')} |\n|---|${runs.map(() => '---').join('|')}|`);
  for (const t of tasks) console.log(`| ${t} | ${runs.map(r => cell(r, t)).join(' | ')} |`);
};
grid('Passed (of 3), median model calls in brackets:', ({ s }, t) => (s.perTask[t] ? `${s.perTask[t].passed}/${s.perTask[t].attempts} (${r1(s.perTask[t].medianCalls)})` : '-'));
grid('Input tokens, all 3 attempts:', ({ s }, t) => (s.perTask[t] ? k(s.perTask[t].inputTokens) : '-'));

console.log('\n| server | tools listed | tool definitions + prompt, tokens (1st call) | server instructions, chars | median tool calls | tool reply, median / mean chars | median tool s | median model s | screenshots refused | first tool call, median s |\n|---|---|---|---|---|---|---|---|---|---|');
for (const { name, res, s } of runs) {
  const o = s.overall, any = res.rows.find(r => r.toolCount);
  const chars = res.rows.flatMap(r => (r.steps ?? []).flatMap(st => st.calls.map(c => c.chars)));
  console.log(`| ${name} | ${any?.toolCount ?? '-'} | ${k(firstIn(res) ?? 0)} | ${any?.instructionsChars ?? '-'} | ${r1(o.medianToolCalls)} | ${k(median(chars) ?? 0)} / ${k(Math.round(chars.reduce((a, b) => a + b, 0) / (chars.length || 1)))} | ${r1(o.medianToolS)} | ${r1(o.medianModelS)} | ${o.screenshots} | ${r1(median(res.rows.map(r => (r.firstToolMs ? r.firstToolMs / 1000 : null))))} |`);
}
console.log('\n| server | model API 429s (waited out) | other model retries | back-off waited, s (not in wall time) | attempts restarted before any model call | wall time, all attempts, s |\n|---|---|---|---|---|---|');
const tot = (res, f) => res.rows.reduce((a, r) => a + (f(r) || 0), 0);
for (const { name, res, s } of runs) console.log(`| ${name} | ${tot(res, r => r.rateLimits)} | ${tot(res, r => r.modelRetries) - tot(res, r => r.rateLimits)} | ${r1(tot(res, r => r.backoffS))} | ${tot(res, r => r.startupRetries)} | ${Math.round(s.overall.wallS)} |`);
console.log('\nTool calls by name:');
for (const { name, s } of runs) console.log(`- ${name}: ${Object.entries(s.toolCalls).sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n} ${c}`).join(', ')}`);
