// Cheap-model ladder on the hard suite: tasks x models x repeats, each attempt in a fresh headless Chromium with
// Superficial Control loaded from a snapshot of extension/ (git archive of --ext-ref, default HEAD) and driven
// through bridge/mcp.js. The site records what was really submitted; that is what passes or fails an attempt.
//   node bench/hard/run.mjs --models deepseek-v4.1-flash,haiku --tasks all --repeat 1 --label ladder-before
// Models: haiku/sonnet/claude-* run through `claude -p` (its own loop); scripted / scripted-wrong are Playwright
// runs proving the checks (no LLM); anything else is an OpenCode Go model in a plain tool loop. The Go key is read
// at runtime from OPENCODE_API_KEY in the env file named by EVAL_ENV_FILE (default .env in the repo root, which git ignores).
// Writes bench/results/hard-<label>.json and prints a markdown table. Transcripts stay in the run's temp dir.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { parseArgs, parseEnv } from 'node:util';
import { TASKS, startSite } from './site.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const { values: opt } = parseArgs({ options: {
  models: { type: 'string', default: 'scripted' }, tasks: { type: 'string', default: 'all' }, repeat: { type: 'string', default: '1' },
  label: { type: 'string', default: 'run' }, parallel: { type: 'string', default: '3' }, 'ext-ref': { type: 'string', default: 'HEAD' },
  'max-steps': { type: 'string', default: '30' }, timeout: { type: 'string', default: '240' }, child: { type: 'boolean' },
} });
const isClaude = m => /^(haiku|sonnet|opus|claude-)/.test(m);

async function main() {
  if (!/^[\w.-]+$/.test(opt.label)) throw new Error('--label: letters, digits, _ . - only');
  const models = opt.models.split(','), tasks = opt.tasks === 'all' ? Object.keys(TASKS) : opt.tasks.split(',');
  for (const t of tasks) if (!TASKS[t]) throw new Error(`unknown task ${t}`);
  const runDir = path.join(process.env.TMPDIR || os.tmpdir(), `hard-${opt.label}-${Date.now()}`);
  fs.mkdirSync(runDir, { recursive: true });
  // Snapshot the extension as committed, so edits in progress in the checkout don't leak into the run.
  const sha = execSync(`git -C ${ROOT} rev-parse --short ${opt['ext-ref']}`).toString().trim();
  execSync(`git -C ${ROOT} archive ${sha} extension | tar -x -C ${runDir}`);
  const ext = path.join(runDir, 'extension');
  console.error(`run dir ${runDir}, extension at ${sha}`);

  const jobs = [];
  for (let r = 1; r <= Number(opt.repeat); r++) for (const task of tasks) for (const model of models) jobs.push({ model, task, repeat: r });
  const rows = [], errors = {};
  const worker = async () => {
    for (let job; (job = jobs.shift());) {
      if (errors[job.model] >= 3) { rows.push({ ...job, pass: false, skipped: true, reason: 'skipped: model kept erroring' }); continue; }
      const row = await attempt(job, runDir, ext);
      errors[job.model] = row.infraError ? (errors[job.model] || 0) + 1 : 0;
      rows.push(row);
      console.error(`${job.task.padEnd(8)} ${job.model.padEnd(20)} #${job.repeat} ${row.pass ? 'PASS' : 'FAIL'} ${row.wallS}s calls=${row.calls} in=${row.inputTokens} out=${row.outputTokens}${row.pass ? '' : ` | ${row.reason}`}`);
    }
  };
  await Promise.all(Array.from({ length: Number(opt.parallel) }, worker));

  const order = (a, b) => tasks.indexOf(a.task) - tasks.indexOf(b.task) || models.indexOf(a.model) - models.indexOf(b.model) || a.repeat - b.repeat;
  rows.sort(order);
  const summary = models.map(m => {
    const r = rows.filter(x => x.model === m && !x.skipped);
    const med = k => { const s = r.map(x => x[k]).filter(v => v != null).sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
    const sum = k => r.reduce((a, x) => a + (x[k] || 0), 0);
    return { model: m, passed: r.filter(x => x.pass).length, attempts: r.length, medianCalls: med('calls'), medianWallS: med('wallS'),
      inputTokens: sum('inputTokens'), outputTokens: sum('outputTokens'), costUsd: r.some(x => x.cost != null) ? +sum('cost').toFixed(4) : null };
  });
  const out = path.join(ROOT, `bench/results/hard-${opt.label}.json`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ label: opt.label, extension: sha, date: new Date().toISOString(), maxSteps: Number(opt['max-steps']),
    timeoutS: Number(opt.timeout), summary, rows }, null, 1));

  const cell = (t, m) => { const r = rows.filter(x => x.task === t && x.model === m); return r.length ? r.map(x => x.skipped ? '-' : x.pass ? 'P' : 'F').join('') + ` (${r.map(x => x.calls ?? '-').join('/')})` : ''; };
  console.log(`\nHard suite, extension ${sha}, label ${opt.label}: P/F per repeat (LLM calls)\n`);
  console.log(`| task | ${models.join(' | ')} |\n|---|${models.map(() => '---').join('|')}|`);
  for (const t of tasks) console.log(`| ${t} | ${models.map(m => cell(t, m)).join(' | ')} |`);
  console.log(`\n| model | passed | median calls | median wall s | tokens in/out | cost USD |\n|---|---|---|---|---|---|`);
  for (const s of summary) console.log(`| ${s.model} | ${s.passed}/${s.attempts} | ${s.medianCalls ?? '-'} | ${s.medianWallS ?? '-'} | ${s.inputTokens}/${s.outputTokens} | ${s.costUsd ?? '-'} |`);
  console.log(`\nwrote ${path.relative(ROOT, out)}; transcripts in ${runDir}`);
}

async function attempt(job, runDir, ext) {
  const dir = path.join(runDir, `${job.model}-${job.task}-${job.repeat}`);
  fs.mkdirSync(dir, { recursive: true });
  const site = await startSite();
  const file = path.join(dir, 'release-notes-4.2.txt');
  fs.writeFileSync(file, site.state.secrets.notes);
  const task = TASKS[job.task], ctx = { base: site.base, file };
  // SC_HOME holds the bridge's unix socket, whose path must stay under 104 bytes on macOS: keep it short, outside dir.
  const scHome = path.join(process.env.TMPDIR || os.tmpdir(), `sc-${randomUUID().slice(0, 8)}`);
  const childJob = { ...job, url: site.base + task.path, prompt: task.prompt(ctx), file, dir, ext, scHome,
    maxSteps: Number(opt['max-steps']), timeoutS: Number(opt.timeout) };
  const t0 = Date.now();
  const c = spawn(process.execPath, [import.meta.filename, '--child'], { detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, TMPDIR: dir, HARD_JOB: JSON.stringify(childJob) } });
  let out = '';
  const log = fs.createWriteStream(path.join(dir, 'log.txt'));
  c.stdout.on('data', d => { out += d; }); c.stderr.pipe(log);
  const killAll = () => { try { process.kill(-c.pid, 'SIGKILL'); } catch {} };
  const backstop = setTimeout(killAll, (childJob.timeoutS + 30) * 1000);
  await new Promise(r => c.on('close', r));
  clearTimeout(backstop); killAll();   // the browser and MCP server live in the child's process group
  try { fs.renameSync(path.join(scHome, 'bridge.log'), path.join(dir, 'bridge.log')); } catch {}
  fs.rmSync(scHome, { recursive: true, force: true });
  fs.rmSync(path.join(dir, 'profile'), { recursive: true, force: true });   // ~10 MB each; the transcript and logs stay
  const line = out.split('\n').reverse().find(l => l.startsWith('HARD_RESULT '));
  const res = line ? JSON.parse(line.slice(12)) : { error: 'runner died without a result', infraError: true };
  const answer = res.answer || '';
  const failed = task.check(site.state, answer, ctx);
  site.close();
  return { model: job.model, task: job.task, repeat: job.repeat, pass: !failed, reason: failed || undefined,
    calls: res.calls ?? null, inputTokens: res.inputTokens ?? null, outputTokens: res.outputTokens ?? null, cost: res.cost ?? null,
    wallS: +((Date.now() - t0) / 1000).toFixed(1), error: res.error, infraError: res.infraError, formatErrors: res.formatErrors,
    answer: answer.slice(0, 300), steps: res.steps };
}

// ---- one attempt, in its own process (so a hung browser or harness is killed whole) ----
async function child(job) {
  const T0 = Date.now(), deadline = T0 + (job.timeoutS - 5) * 1000;
  const result = r => { console.log('HARD_RESULT ' + JSON.stringify(r)); process.exit(0); };
  process.env.SC_HOME = job.scHome;
  const { launch } = await import(path.join(ROOT, 'test/launch.js'));
  const { ctx } = await launch({ profile: path.join(job.dir, 'profile'), scHome: process.env.SC_HOME, ext: job.ext });
  // Playwright dismisses a dialog that nobody listens for, which the extension would not know: a page's confirm() is the agent's to answer.
  ctx.on('page', p => p.on('dialog', () => {}));
  for (const p of ctx.pages()) p.on('dialog', () => {});
  const run = path.join(process.env.SC_HOME, 'run');
  for (let i = 0; i < 50 && !(fs.existsSync(run) && fs.readdirSync(run).length); i++) await new Promise(r => setTimeout(r, 100));

  if (job.model.startsWith('scripted')) {
    const page = await ctx.newPage();
    await page.goto(job.url);
    try { result({ answer: String(await TASKS[job.task][job.model === 'scripted' ? 'solve' : 'wrong'](page, job) ?? 'done'), calls: 0 }); }
    catch (e) { result({ error: e.message.split('\n')[0] }); }
  }
  const r = isClaude(job.model) ? await claudeAgent(job, deadline) : await loopAgent(job, deadline);
  fs.writeFileSync(path.join(job.dir, 'transcript.json'), JSON.stringify(r.transcript, null, 1));
  delete r.transcript;
  result(r);
}

const short = (s, n) => (s.length > n ? s.slice(0, n) + '…' : s);
const SYSTEM = 'You operate a web browser through the given tools to complete the user\'s task. When the task is complete, reply without a tool call, giving the answer the user asked for.';
const userPrompt = job => `${job.prompt}\n\nStart by navigating to ${job.url}. When done, reply with what you did or the answer asked for.`;

// A plain OpenAI-style tool loop over SC's MCP server, calling OpenCode Go directly.
async function loopAgent(job, deadline) {
  // Only the key is read (not loaded into process.env), so it never reaches the MCP server or the browser.
  const envFile = process.env.EVAL_ENV_FILE || path.resolve('.env');
  const key = fs.existsSync(envFile) && parseEnv(fs.readFileSync(envFile, 'utf8')).OPENCODE_API_KEY;
  if (!key) return { error: `OPENCODE_API_KEY not found in ${envFile}`, infraError: true, transcript: [] };
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const mcp = new Client({ name: 'hard-bench', version: '0.1.0' });
  await mcp.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'bridge/mcp.js')], env: { ...process.env, SC_BROWSER: 'main', SC_NAME: job.model } }));
  const tools = (await mcp.listTools()).tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } }));
  const session = randomUUID();
  const messages = [{ role: 'system', content: SYSTEM }, { role: 'user', content: userPrompt(job) }];
  const r = { calls: 0, inputTokens: 0, outputTokens: 0, formatErrors: 0, steps: [], answer: '' };
  try {
    for (let step = 0; ; step++) {
      if (Date.now() > deadline) { r.error = 'timeout'; break; }
      let res, data;
      for (let tries = 0; ; tries++) {
        // The full message is sent back as received: DeepSeek's thinking mode refuses turns that lack their reasoning_content.
        res = await fetch('https://opencode.ai/zen/go/v1/chat/completions', {
          method: 'POST', signal: AbortSignal.timeout(Math.max(5000, Math.min(120000, deadline - Date.now()))),
          headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, 'x-opencode-session': session },
          body: JSON.stringify({ model: job.model, messages, ...(step < job.maxSteps ? { tools } : {}) }),
        });
        data = await res.json().catch(() => ({}));
        if (res.ok && data.choices?.[0]) break;
        if (tries >= 2 || res.status < 429) { r.error = `model: ${res.status} ${JSON.stringify(data).slice(0, 200)}`; r.infraError = true; throw new Error(r.error); }
        await new Promise(w => setTimeout(w, 3000 * (tries + 1)));
      }
      r.calls++;
      r.inputTokens += data.usage?.prompt_tokens ?? 0; r.outputTokens += data.usage?.completion_tokens ?? 0;
      const msg = data.choices[0].message;
      if (/DSML/.test(msg.content ?? '')) r.formatErrors++;
      messages.push({ role: 'assistant', content: msg.content ?? '', ...(msg.reasoning_content != null ? { reasoning_content: msg.reasoning_content } : {}), ...(msg.tool_calls?.length ? { tool_calls: msg.tool_calls } : {}) });
      if (!msg.tool_calls?.length) { r.answer = msg.content ?? ''; break; }
      if (step >= job.maxSteps) { r.error = `over ${job.maxSteps} steps`; r.answer = msg.content ?? ''; break; }   // tools withdrawn, still calling
      for (const c of msg.tool_calls) {
        let out;
        try {
          const t = await mcp.callTool({ name: c.function.name, arguments: JSON.parse(c.function.arguments || '{}') });
          out = (t.content ?? []).filter(x => x.type === 'text').map(x => x.text).join('\n').slice(0, 20000);
          if (t.content?.some(x => x.type === 'image')) out += '\n[A screenshot was returned, but this agent reads text only: use read_page or get_page_text.]';
          if (t.isError) out = `error: ${out}`;
        } catch (e) { out = `error: ${e.message}`; }
        r.steps.push(`${c.function.name} ${short(c.function.arguments || '', 140)} -> ${short(out.replace(/\s+/g, ' '), 160)}`);
        messages.push({ role: 'tool', tool_call_id: c.id, content: out });
      }
    }
  } catch (e) { r.error ??= e.message; }
  r.transcript = messages;
  return r;
}

// Claude Code in print mode with only SC's tools; stream-json gives the tool trace and usage as it goes.
async function claudeAgent(job, deadline) {
  const cfg = path.join(job.dir, 'mcp.json');
  fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { b: { command: process.execPath, args: [path.join(ROOT, 'bridge/mcp.js')], env: { SC_HOME: process.env.SC_HOME, SC_BROWSER: 'main', SC_NAME: job.model } } } }));
  const args = ['-p', `Use only the b browser tools. ${userPrompt(job)}`, '--model', job.model, '--mcp-config', cfg, '--strict-mcp-config',
    '--allowedTools', 'mcp__b__*', '--tools', '', '--setting-sources', '', '--no-session-persistence', '--output-format', 'stream-json', '--verbose'];
  const c = spawn('claude', args, { cwd: job.dir, stdio: ['ignore', 'pipe', 'pipe'] });
  const r = { calls: 0, inputTokens: 0, outputTokens: 0, steps: [], answer: '' }, ids = new Set(), events = [], pending = {};
  let buf = '', final;
  const stop = why => { r.error ??= why; c.kill('SIGKILL'); };
  const timer = setTimeout(() => stop('timeout'), Math.max(0, deadline - Date.now()));
  c.stderr.on('data', d => process.stderr.write(d));
  c.stdout.on('data', d => {
    buf += d;
    for (let i; (i = buf.indexOf('\n')) >= 0;) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      let e; try { e = JSON.parse(line); } catch { continue; }
      events.push(e);
      if (e.type === 'assistant') {
        const m = e.message;
        if (!ids.has(m.id)) {
          ids.add(m.id); r.calls = ids.size;
          const u = m.usage || {};
          r.inputTokens += (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
          r.outputTokens += u.output_tokens || 0;
          if (ids.size > job.maxSteps + 1) stop(`over ${job.maxSteps} steps`);
        }
        for (const b of m.content || []) if (b.type === 'tool_use') pending[b.id] = `${b.name.replace('mcp__b__', '')} ${short(JSON.stringify(b.input), 140)}`;
      }
      if (e.type === 'user') for (const b of e.message?.content || []) if (b.type === 'tool_result') {
        const t = Array.isArray(b.content) ? b.content.filter(x => x.type === 'text').map(x => x.text).join('\n') : String(b.content ?? '');
        r.steps.push(`${pending[b.tool_use_id] ?? '?'} -> ${short(t.replace(/\s+/g, ' '), 160)}`);
      }
      if (e.type === 'result') final = e;
    }
  });
  await new Promise(res => c.on('close', res));
  clearTimeout(timer);
  if (final) {
    r.answer = final.result ?? ''; r.cost = final.total_cost_usd; r.turns = final.num_turns;
    const u = final.usage || {};   // the final tally replaces the per-message sum when it is there
    if (u.output_tokens != null) { r.inputTokens = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0); r.outputTokens = u.output_tokens; }
    if (final.is_error) { r.error = short(String(final.result ?? final.subtype), 300); r.infraError = !r.calls; }
  } else r.error ??= 'claude exited without a result';
  r.transcript = events;
  return r;
}

if (opt.child) await child(JSON.parse(process.env.HARD_JOB));
else await main();
