// What one attempt did, call by call:  node bench/real/trace.mjs <bench/results/real-*.json> <task> [repeat]
// (the committed trace keeps the first 600 characters of every reply; the full transcripts are in bench/real/runs/ on the machine that ran it)
import fs from 'node:fs';

const [file, task, repeat] = process.argv.slice(2);
if (!file || !task) { console.error('usage: node bench/real/trace.mjs <results.json> <task> [repeat]'); process.exit(2); }
const res = JSON.parse(fs.readFileSync(file, 'utf8'));
for (const r of res.rows.filter(r => r.task === task && (!repeat || r.repeat === Number(repeat)))) {
  console.log(`\n=== ${r.task} #${r.repeat}: ${r.pass ? 'PASS' : 'FAIL ' + (r.reason ?? r.stop)}  ${r.modelCalls} model calls, ${r.toolCalls} tool calls, ${r.wallS} s (model ${r.modelS}, tools ${r.toolS})`);
  for (const s of r.steps ?? []) {
    console.log(`${String(s.n).padStart(2)}. model ${s.modelMs} ms, ${s.inTok} in / ${s.outTok} out${s.said ? `  "${s.said.replace(/\s+/g, ' ')}"` : ''}`);
    for (const c of s.calls) console.log(`      ${c.name} ${c.args}  -> ${c.ms} ms, ${c.chars} ch${c.error ? ' ERROR' : ''}${c.images ? ' IMAGE' : ''}: ${c.head.slice(0, 220)}`);
  }
  console.log(`ANSWER: ${(r.answer ?? '').replace(/\s+/g, ' ').slice(0, 500)}`);
}
