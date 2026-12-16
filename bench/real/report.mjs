// Summary and markdown table of a bench/results/real-*.json:  node bench/real/report.mjs <results.json>
import fs from 'node:fs';

export const median = a => {
  const s = a.filter(v => v != null).sort((x, y) => x - y);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};
const sum = (rows, k) => rows.reduce((a, r) => a + (r[k] || 0), 0);
const r1 = v => (v == null ? '-' : Number.isInteger(v) ? String(v) : v.toFixed(1));
const k = n => (n >= 1000 ? `${(n / 1000).toFixed(n >= 100000 ? 0 : 1)}k` : String(n));

export function summarize(rows) {
  const scored = rows.filter(r => !r.skipped);
  const one = rs => ({
    attempts: rs.length, passed: rs.filter(r => r.pass).length,
    modelCalls: sum(rs, 'modelCalls'), toolCalls: sum(rs, 'toolCalls'), wallS: +sum(rs, 'wallS').toFixed(1),
    medianCalls: median(rs.map(r => r.modelCalls)), medianToolCalls: median(rs.map(r => r.toolCalls)),
    medianWallS: median(rs.map(r => r.wallS)), medianModelS: median(rs.map(r => r.modelS)), medianToolS: median(rs.map(r => r.toolS)),
    medianInputTokens: median(rs.map(r => r.inputTokens)), medianOutputTokens: median(rs.map(r => r.outputTokens)),
    inputTokens: sum(rs, 'inputTokens'), outputTokens: sum(rs, 'outputTokens'), listCostUsd: +sum(rs, 'listCostUsd').toFixed(4),
    screenshots: sum(rs, 'screenshots'), reads: sum(rs, 'reads'), repeatReads: sum(rs, 'repeatReads'), toolErrors: sum(rs, 'toolErrors'),
    medianCallsWhenPassed: median(rs.filter(r => r.pass).map(r => r.modelCalls)), medianWallSWhenPassed: median(rs.filter(r => r.pass).map(r => r.wallS)),
  });
  const tasks = [...new Set(scored.map(r => r.task))];
  const tools = {};
  for (const r of scored) for (const [n, c] of Object.entries(r.tools || {})) tools[n] = (tools[n] || 0) + c;
  return { overall: one(scored), perTask: Object.fromEntries(tasks.map(t => [t, one(scored.filter(r => r.task === t))])), toolCalls: tools };
}

export function markdown(res) {
  const s = res.summary ?? summarize(res.rows), o = s.overall;
  const out = [];
  out.push(`## ${res.label} on ${res.server ? res.server.label : res.snapshot.sha}, ${res.model}`, '');
  out.push(`${res.server ? `MCP server: ${res.server.label}` : `Snapshot ${res.snapshot.sha}`}, ${res.date.slice(0, 10)}, ${res.repeat} repeats per task, cap ${res.maxCalls} model calls, parallel ${res.parallel}. Headless Chromium, ${res.server ? 'the server as published' : 'the extension and MCP server of the snapshot'}, a plain tool loop (text only: screenshots come back as a refusal).`, '');
  out.push(`**${o.passed}/${o.attempts} attempts succeeded (${Math.round(100 * o.passed / o.attempts)}%), median ${r1(o.medianCalls)} model calls and ${r1(o.medianWallS)} s per attempt (model ${r1(o.medianModelS)} s, tools ${r1(o.medianToolS)} s), ${k(o.inputTokens)} input / ${k(o.outputTokens)} output tokens in all.**`, '');
  out.push(`Totals over all attempts: ${o.modelCalls} model calls, ${o.toolCalls} tool calls, ${Math.round(o.wallS)} s of attempt time, ${o.screenshots} screenshots, ${o.repeatReads} repeat reads, ${o.toolErrors} tool errors, list cost ${o.listCostUsd} USD.`, '');
  out.push('| task | shape | passed | calls | tool calls | wall s | model s | tool s | tokens in/out | shots | reads (repeat) | tool errors |', '|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const [t, v] of Object.entries(s.perTask)) {
    const rows = res.rows.filter(r => r.task === t);
    out.push(`| ${t} | ${res.tasks?.[t]?.shape ?? ''} | ${v.passed}/${v.attempts} (${rows.map(r => (r.pass ? 'P' : 'F')).join('')}) | ${r1(v.medianCalls)} | ${r1(v.medianToolCalls)} | ${r1(v.medianWallS)} | ${r1(v.medianModelS)} | ${r1(v.medianToolS)} | ${k(v.medianInputTokens)}/${k(v.medianOutputTokens)} | ${v.screenshots} | ${v.reads} (${v.repeatReads}) | ${v.toolErrors} |`);
  }
  out.push('', 'Per-task cells are medians over the repeats (P/F per repeat in brackets); shots, reads and tool errors are totals over the repeats.', '');
  out.push(`Tool calls by name, all attempts: ${Object.entries(s.toolCalls).sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n} ${c}`).join(', ')}.`, '');
  const fails = res.rows.filter(r => !r.pass && !r.skipped);
  if (fails.length) {
    out.push('Failed attempts:', '');
    for (const f of fails) out.push(`- ${f.task} #${f.repeat}: ${f.infra ? '(infrastructure) ' : ''}${f.reason ?? f.stop}; ${f.modelCalls} calls, ${f.wallS} s`);
    out.push('');
  }
  return out.join('\n');
}

if (import.meta.filename === process.argv[1]) {
  const f = process.argv[2];
  if (!f) { console.error('usage: node bench/real/report.mjs <bench/results/real-*.json>'); process.exit(2); }
  console.log(markdown(JSON.parse(fs.readFileSync(f, 'utf8'))));
}
