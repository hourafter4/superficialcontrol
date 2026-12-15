import os from 'node:os';
// Same harness, same model, same tasks: Superficial Control's MCP vs Playwright MCP.
// Needs the live test browser:  node scripts/browser.js   (serves fixtures on :8765)
//   node bench/harness-bench.js [runs=3] [model=haiku]
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUNS = Number(process.argv[2] || 3);
const MODEL = process.argv[3] || 'haiku';
const SC_HOME = process.env.SC_HOME || `${os.tmpdir()}/sc-live`;
const work = `${os.tmpdir()}/sc-bench`;
fs.mkdirSync(work, { recursive: true });

const SERVERS = {
  superficial: { command: process.execPath, args: [path.join(root, 'bridge/mcp.js')], env: { SC_HOME, SC_BROWSER: 'main', SC_NAME: 'bench' } },
  playwright: { command: process.execPath, args: [path.join(root, 'node_modules/@playwright/mcp/cli.js'), '--headless', '--isolated'] },
};

const TASKS = [
  { id: 'signup', check: /plan=team[\s\S]*news=yes|news=yes[\s\S]*plan=team/i,
    prompt: 'Open http://127.0.0.1:8765/form.html, sign up as Grace Hopper with email grace@navy.mil on the Team plan with news enabled, submit, and reply with the exact lines shown on the result page.' },
  { id: 'search', check: /\$28\.00/,
    prompt: "Open http://127.0.0.1:8765/list.html, search the catalogue for 'kiln' (type it in the search box and press Enter), open the Kiln item and reply with only its exact price." },
];

async function once(server, task) {
  const cfg = path.join(work, `${server}.json`);
  fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { b: SERVERS[server] } }));
  const t0 = Date.now();
  const { stdout } = await run('claude', ['-p', `Use only the b browser tools. ${task.prompt}`, '--mcp-config', cfg,
    '--strict-mcp-config', '--allowedTools', 'mcp__b__*', '--model', MODEL, '--output-format', 'json'],
  { cwd: work, timeout: 300000, maxBuffer: 1 << 24 });
  const d = JSON.parse(stdout);
  const u = d.usage || {};
  return {
    server, task: task.id, ok: task.check.test(d.result || ''), wallMs: Date.now() - t0,
    turns: d.num_turns, inputTokens: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0),
    outputTokens: u.output_tokens, cost: d.total_cost_usd,
  };
}

const rows = [];
for (let i = 0; i < RUNS; i++) {
  for (const task of TASKS) {
    for (const server of Object.keys(SERVERS)) {      // interleave so drift hits both equally
      try { rows.push(await once(server, task)); } catch (e) { rows.push({ server, task: task.id, ok: false, error: e.message.slice(0, 200) }); }
      const r = rows.at(-1);
      console.error(`${task.id.padEnd(7)} ${server.padEnd(12)} ${r.ok ? 'ok ' : 'BAD'} ${((r.wallMs || 0) / 1000).toFixed(1)}s turns=${r.turns} in=${r.inputTokens}`);
    }
  }
}

const med = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : NaN; };
const summary = [];
for (const task of TASKS) for (const server of Object.keys(SERVERS)) {
  const r = rows.filter(x => x.task === task.id && x.server === server && x.wallMs);
  summary.push({ task: task.id, server, success: `${r.filter(x => x.ok).length}/${RUNS}`,
    medianWallS: +(med(r.map(x => x.wallMs)) / 1000).toFixed(1), medianTurns: med(r.map(x => x.turns)),
    medianInputTokens: med(r.map(x => x.inputTokens)), medianCostUsd: +med(r.map(x => x.cost)).toFixed(4) });
}
console.table(summary);
fs.mkdirSync(path.join(root, 'bench/results'), { recursive: true });
const out = path.join(root, `bench/results/harness-${MODEL}-${new Date().toISOString().slice(0, 10)}.json`);
fs.writeFileSync(out, JSON.stringify({ model: MODEL, runs: RUNS, summary, rows }, null, 2));
console.log('wrote', path.relative(root, out));
