// Speed and reliability of a non-Claude model (default: DeepSeek V4.1 Flash through OpenCode Go) driving Superficial
// Control's MCP tools on real public websites. Each attempt runs in a fresh headless Chromium (never a visible window,
// never the user's browser) with the extension and MCP server of a FROZEN snapshot of the repo, so what is measured is that
// commit and not the working tree. The model gets the tools exactly as bridge/mcp.js lists them and a neutral system
// prompt; the answer is checked by code against an oracle (see tasks.mjs). Nothing is posted anywhere.
//
//   node bench/real/snapshot.mjs 96b6741 /tmp/scb-base                       once: freeze a commit
//   node bench/real/run.mjs --snapshot /tmp/scb-base --label baseline        all tasks x 3 repeats -> bench/results/real-baseline-<sha7>.json
//   node bench/real/run.mjs --ref <sha> --label after-x --tasks loan,books   (--ref makes the snapshot /tmp/scb-<sha7> itself)
//   node bench/real/run.mjs --snapshot /tmp/scb-base --preflight             oracles + self-test of every check, no model, no browser
//   node bench/real/run.mjs --server playwright --label cmp-playwright       the same tasks and loop against another MCP server (servers.mjs) instead of the extension
//   node bench/real/run.mjs --ref <sha> --user-settings --label default  the extension's default confirmation before risky actions stays on (its check costs what it costs a user); site access is still act
//   node bench/real/run.mjs --suite hard --ref <sha> --label hard-sc          the harder tier (tasks-hard.mjs, results in HARD.md) instead of the ten in tasks.mjs
//     (--ref, alias --ext-ref, freezes the whole tree at that commit: extension, bridge and launcher, so edits made in the checkout while a run goes on do not leak into it)
//     (head-to-head in COMPARISON.md; --rotate N starts the task list at the N-th task, to spread the load when several runs go at once)
// Run it with the node that bridge/host.sh pins (PATH=$HOME/.nvm/versions/node/v22.22.0/bin:$PATH), or install.js repins it.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { TASKS as REAL } from './tasks.mjs';
import { TASKS as HARD } from './tasks-hard.mjs';
import { makeSnapshot, readSnapshot } from './snapshot.mjs';
import { summarize, markdown } from './report.mjs';
import { serverLabel, sweep } from './servers.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const { values: opt } = parseArgs({ options: {
  snapshot: { type: 'string' }, ref: { type: 'string' }, tasks: { type: 'string', default: 'all' }, repeat: { type: 'string', default: '3' },
  label: { type: 'string', default: 'run' }, parallel: { type: 'string', default: '3' }, 'max-calls': { type: 'string', default: '40' },
  timeout: { type: 'string', default: '420' }, model: { type: 'string', default: 'deepseek-v4.1-flash' },
  base: { type: 'string', default: 'https://opencode.ai/inference/go/openai/v1' }, 'env-file': { type: 'string', default: path.resolve('.env') },
  'max-cost': { type: 'string', default: '3' }, 'server-instructions': { type: 'boolean' }, preflight: { type: 'boolean' }, keep: { type: 'boolean' },
  out: { type: 'string' }, 'runs-dir': { type: 'string' }, md: { type: 'string' }, server: { type: 'string' }, rotate: { type: 'string', default: '0' },
  suite: { type: 'string', default: 'real' }, 'ext-ref': { type: 'string' }, 'user-settings': { type: 'boolean' },
} });
if (!['real', 'hard'].includes(opt.suite)) { console.error('--suite: real or hard'); process.exit(2); }
const TASKS = opt.suite === 'hard' ? HARD : REAL;

const log = (...a) => console.error(...a);
const ids = opt.tasks === 'all' ? Object.keys(TASKS) : opt.tasks.split(',');
for (const t of ids) if (!TASKS[t]) { console.error(`unknown task ${t}; known: ${Object.keys(TASKS).join(', ')}`); process.exit(2); }
if (!/^[\w.-]+$/.test(opt.label)) { console.error('--label: letters, digits, _ . - only'); process.exit(2); }
if (!opt.snapshot && !opt.ref && !opt['ext-ref'] && !opt.server) { console.error('usage: node bench/real/run.mjs --snapshot <dir made by snapshot.mjs> | --ref <sha> | --server <preset or command line>  [--suite real|hard] [--label L] [--tasks a,b] [--repeat 3] [--preflight]'); process.exit(2); }

// ---- the oracles and the self-test of the checks ----
async function preflight() {
  const truth = {}, tasks = [];
  for (const id of ids) {
    const t = TASKS[id];
    try {
      const w = await t.oracle();
      if (w.unusable) { log(`${id.padEnd(10)} SKIP  oracle unusable: ${w.unusable}`); continue; }
      const good = t.verify(t.good(w), w), bad = t.verify(t.bad(w), w);
      const ok = good === null && bad !== null;
      log(`${id.padEnd(10)} ${ok ? 'ok   ' : 'BROKEN'} truth ${JSON.stringify(w).slice(0, 170)}${ok ? '' : ` | right answer -> ${good}; wrong answer -> ${bad}`}`);
      if (ok) { truth[id] = w; tasks.push(id); }
    } catch (e) { log(`${id.padEnd(10)} SKIP  oracle failed: ${e.message}`); }
  }
  return { truth, tasks };
}

// ---- one attempt: a child process in its own process group ----
const groups = new Set();
const killAll = () => { for (const pid of groups) try { process.kill(-pid, 'SIGKILL'); } catch {} };
process.on('SIGINT', () => { killAll(); process.exit(130); });
process.on('SIGTERM', () => { killAll(); process.exit(143); });

async function runChild(base, dir, transcript, snap) {
  fs.mkdirSync(dir, { recursive: true });
  const job = { ...base, dir, scHome: path.join(dir, 'h'), lockDir: path.join(path.dirname(dir), 'lock'), transcript, snapshot: snap?.dir, server: opt.server, userSettings: opt['user-settings'] };
  const c = spawn(process.execPath, [path.join(import.meta.dirname, 'agent.mjs')], { detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, TMPDIR: dir, REAL_JOB: JSON.stringify(job) } });
  groups.add(c.pid);
  let out = '', err = '';
  c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { err = (err + d).slice(-4000); });
  const backstop = setTimeout(() => { try { process.kill(-c.pid, 'SIGKILL'); } catch {} }, (base.timeoutS + 500) * 1000);    // the attempt's own deadline moves by its rate-limit waits (at most 300 s)
  await new Promise(r => c.on('close', r));
  clearTimeout(backstop);
  try { process.kill(-c.pid, 'SIGKILL'); } catch {}           // the browser and the MCP server live in the child's group
  if (opt.server) sweep(dir);                                  // except a daemon that left it (browser-use's)
  groups.delete(c.pid);
  const line = out.split('\n').reverse().find(l => l.startsWith('REAL_RESULT '));
  return line ? JSON.parse(line.slice(12)) : { error: `runner died without a result: ${err.replace(/\s+/g, ' ').slice(-300)}`, infraError: true, stop: 'crash', answer: '', steps: [] };
}

async function main() {
  const snap = opt.server ? null : opt.snapshot ? readSnapshot(opt.snapshot) : makeSnapshot(opt.ref ?? opt['ext-ref']);
  log(snap ? `snapshot ${snap.dir} (${snap.sha}); node ${process.version}` : `server ${serverLabel(opt.server)}; node ${process.version}`);
  const { truth: pre, tasks } = await preflight();
  if (opt.preflight) process.exit(tasks.length === ids.length ? 0 : 1);
  if (!tasks.length) throw new Error('no task has a usable oracle');

  const repeat = Number(opt.repeat), maxCost = Number(opt['max-cost']);
  const tmpRoot = fs.mkdtempSync(opt.server ? '/tmp/scc-r' : '/tmp/scb-r');
  const runsDir = opt['runs-dir'] ? path.resolve(opt['runs-dir']) : path.join(ROOT, 'bench/real/runs', snap ? `${opt.label}-${snap.sha}` : opt.label);
  fs.mkdirSync(runsDir, { recursive: true });
  const common = { model: opt.model, base: opt.base, envFile: opt['env-file'], maxCalls: Number(opt['max-calls']), timeoutS: Number(opt.timeout), serverInstructions: !!opt['server-instructions'] };

  const jobs = [];
  const rot = Number(opt.rotate) % tasks.length;             // start the list at another task: runs that go at the same time then do not hit the same site together
  const order = [...tasks.slice(rot), ...tasks.slice(0, rot)];
  for (let r = 1; r <= repeat; r++) for (const task of order) jobs.push({ task, repeat: r });
  const rows = [];
  let seq = 0, spent = 0, infraStreak = 0;

  const attempt = async job => {
    const t = TASKS[job.task];
    const go = async retry => {
      const k = ++seq, dir = path.join(tmpRoot, String(k));
      const res = await runChild({ ...common, task: job.task, repeat: job.repeat, prompt: t.prompt, url: t.url }, dir, path.join(runsDir, `${job.task}-${job.repeat}${retry ? '-retry' : ''}.json`), snap);
      fs.rmSync(path.join(dir, 'p'), { recursive: true, force: true });
      spent += res.listCostUsd || 0;
      return res;
    };
    let res = await go(false), reran, startupRetries = 0;
    // An attempt that never started (no model call: the browser or the server did not come up) costs nothing and says nothing about the server: start it again, up to twice.
    while (res.infraError && !res.modelCalls && startupRetries < 2) { startupRetries++; res = await go(true); }
    // Scored by the oracle as it was before the run and, for data that moves, as it is now.
    const score = async r => {
      if (r.infraError) return { pass: false, reason: r.error, infra: true };
      if (!r.toolCalls) return { pass: false, reason: 'answered without using the browser' };
      if (!r.answer) return { pass: false, reason: `no answer (${r.stop})` };
      const truths = [pre[job.task]];
      if (t.volatile) { try { const now = await t.oracle(); if (!now.unusable) truths.push(now); } catch {} }
      const reasons = truths.map(w => t.verify(r.answer, w));
      return reasons.includes(null) ? { pass: true } : { pass: false, reason: reasons[reasons.length - 1] };
    };
    let verdict = await score(res);
    // A tab that could not load because the network flapped is not the model's failure: one more try.
    if (!verdict.pass && res.netFlakes > 0) {
      reran = { reason: verdict.reason, modelCalls: res.modelCalls, netFlakes: res.netFlakes };
      res = await go(true); verdict = await score(res);
    }
    return { task: job.task, repeat: job.repeat, ...verdict, ...res, reran, startupRetries: startupRetries || undefined };
  };

  const worker = async () => {
    for (let job; (job = jobs.shift());) {
      if (spent > maxCost) { rows.push({ task: job.task, repeat: job.repeat, pass: false, skipped: true, reason: `skipped: list cost above ${maxCost} USD` }); continue; }
      if (infraStreak >= 4) { rows.push({ task: job.task, repeat: job.repeat, pass: false, skipped: true, reason: 'skipped: four infrastructure failures in a row' }); continue; }
      const row = await attempt(job);
      infraStreak = row.infra ? infraStreak + 1 : 0;
      rows.push(row);
      log(`${row.task.padEnd(10)} #${row.repeat} ${row.pass ? 'PASS' : row.infra ? 'INFRA' : 'FAIL'} ${String(row.wallS).padStart(5)}s calls=${row.modelCalls} tools=${row.toolCalls} in=${row.inputTokens} out=${row.outputTokens} shots=${row.screenshots} repeatReads=${row.repeatReads}${row.pass ? '' : ` | ${row.reason}`}`);
    }
  };
  const t0 = Date.now();
  await Promise.all(Array.from({ length: Number(opt.parallel) }, (_, i) => (async () => { await new Promise(r => setTimeout(r, i * 2500)); await worker(); })()));
  killAll();

  rows.sort((a, b) => tasks.indexOf(a.task) - tasks.indexOf(b.task) || a.repeat - b.repeat);
  const res = { label: opt.label, date: new Date().toISOString(), model: opt.model, base: opt.base, snapshot: snap ? { dir: snap.dir, sha: snap.sha } : { dir: null, sha: '-' }, node: process.version,
    repeat, parallel: Number(opt.parallel), maxCalls: common.maxCalls, timeoutS: common.timeoutS, serverInstructions: common.serverInstructions,
    ...(opt.server ? { server: { spec: opt.server, label: serverLabel(opt.server) } } : {}), ...(rot ? { rotate: rot } : {}),
    elapsedS: Math.round((Date.now() - t0) / 1000), listCostUsd: +spent.toFixed(4),
    tasks: Object.fromEntries(tasks.map(id => [id, { shape: TASKS[id].shape, url: TASKS[id].url, prompt: TASKS[id].prompt, truthBefore: pre[id] }])),
    summary: null, rows };
  res.summary = summarize(rows);
  const out = opt.out ? path.resolve(opt.out) : path.join(ROOT, snap ? `bench/results/real-${opt.label}-${snap.sha}.json` : `bench/results/real-${opt.label}.json`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(res, null, 1));
  const md = markdown(res);
  if (opt.md) fs.writeFileSync(path.resolve(opt.md), md + '\n');
  console.log('\n' + md);
  console.log(`wrote ${path.relative(ROOT, out)}; transcripts in ${path.relative(ROOT, runsDir)}; ${res.elapsedS} s, list cost ${res.listCostUsd} USD`);
  if (!opt.keep) fs.rmSync(tmpRoot, { recursive: true, force: true });
  process.exit(0);
}
main().catch(e => { killAll(); console.error(e.stack || e.message); process.exit(1); });
