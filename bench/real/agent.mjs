// One attempt, in its own process (so a hung browser or model call is killed whole). Started by run.mjs, never by hand.
// A headless Chromium with the extension of the snapshot, the snapshot's MCP server (bridge/mcp.js) and a plain
// OpenAI-style tool loop, the way a harness such as OpenCode drives a model: the model is handed the MCP tools exactly as
// the server lists them (name, description, input schema), their replies go back as plain text, and a short neutral
// system prompt says nothing about this extension. A text-only model gets the harness's usual refusal where an image
// would be. The key is read here, from a file, and is never printed, logged or put into any child's environment.
import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const job = JSON.parse(process.env.REAL_JOB);
for (const k of Object.keys(process.env)) if (/KEY|TOKEN|SECRET|PASSWORD|AUTH/i.test(k)) delete process.env[k];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clip = (s, n) => (s.length > n ? s.slice(0, n) + '…' : s);
const T0 = Date.now(), deadline = T0 + job.timeoutS * 1000;

const SYSTEM = 'You operate a web browser through the given tools to complete the user\'s task. When the task is complete, reply without a tool call, giving the answer the user asked for.';
const NO_IMAGE = 'ERROR: Cannot read image (this model does not support image input). Inform the user.';
const MAX_REPLY = 50000;                                   // what a harness keeps of one tool reply
const READS = new Set(['read_page', 'get_page_text']);
const NET = /net::ERR_(NETWORK_CHANGED|INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|CONNECTION_(RESET|CLOSED|TIMED_OUT)|TIMED_OUT|ADDRESS_UNREACHABLE|NETWORK_IO_SUSPENDED)/;

const m = {
  modelCalls: 0, toolCalls: 0, tools: {}, computerActions: {}, batchedActions: 0, screenshots: 0, reads: 0, repeatReads: 0,
  urlJumps: 0, toolErrors: 0, badArgs: 0, formatErrors: 0, netFlakes: 0, modelRetries: 0,
  inputTokens: 0, outputTokens: 0, cachedTokens: 0, reasoningTokens: 0, listCostUsd: 0, modelMs: 0, toolMs: 0,
};
const steps = [], messages = [];
let answer = '', stop = 'answer', error, infraError = false, startupMs = 0, loopStart = 0;

const finish = async () => {
  const wallMs = loopStart ? Date.now() - loopStart : 0;
  try {
    fs.mkdirSync(path.dirname(job.transcript), { recursive: true });
    fs.writeFileSync(job.transcript, JSON.stringify({ task: job.task, repeat: job.repeat, prompt: job.prompt, stop, error, answer, steps, messages }, null, 1));
  } catch {}
  const out = { ...m, listCostUsd: +m.listCostUsd.toFixed(6), answer, stop, error, infraError, startupS: +(startupMs / 1000).toFixed(1),
    wallS: +(wallMs / 1000).toFixed(1), modelS: +(m.modelMs / 1000).toFixed(1), toolS: +(m.toolMs / 1000).toFixed(1), steps: steps.map(compact) };
  delete out.modelMs; delete out.toolMs;
  console.log('REAL_RESULT ' + JSON.stringify(out));
  process.exit(0);
};
// The committed trace: enough to see what the model asked, what it was told, and where the time went.
const compact = s => ({ n: s.n, modelMs: s.modelMs, inTok: s.inTok, outTok: s.outTok, said: s.said, calls: s.calls.map(c => ({ name: c.name, args: c.args, ms: c.ms, chars: c.chars, images: c.images || undefined, error: c.error || undefined, head: c.head })) });

async function withLock(dir, fn) {                          // launches take turns: they rewrite the snapshot's bridge/host.sh
  for (;;) {
    try { fs.mkdirSync(dir); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try { if (Date.now() - fs.statSync(dir).mtimeMs > 40000) fs.rmdirSync(dir); } catch {}
      await sleep(80 + Math.random() * 120);
    }
  }
  try { return await fn(); } finally { try { fs.rmdirSync(dir); } catch {} }
}

try {
  const envFile = process.env.EVAL_ENV_FILE || job.envFile;
  const key = fs.existsSync(envFile) && parseEnv(fs.readFileSync(envFile, 'utf8')).OPENCODE_API_KEY;
  if (!key) { error = `OPENCODE_API_KEY not found in ${envFile}`; infraError = true; await finish(); }

  process.env.SC_HOME = job.scHome;
  const { launch } = await import(path.join(job.snapshot, 'test/launch.js'));
  const { ctx } = await withLock(job.lockDir, async () => {
    const r = await launch({ profile: path.join(job.dir, 'p'), scHome: job.scHome, ext: path.join(job.snapshot, 'extension') });
    const run = path.join(job.scHome, 'run');
    for (let i = 0; i < 100 && !(fs.existsSync(run) && fs.readdirSync(run).length); i++) await sleep(100);
    return r;
  });
  // Playwright dismisses a dialog nobody listens for; the extension holds page dialogs for the agent, so listen and do nothing.
  ctx.on('page', p => p.on('dialog', () => {}));
  for (const p of ctx.pages()) p.on('dialog', () => {});

  const mcp = new Client({ name: 'sc-real-bench', version: '0.1.0' });
  await mcp.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(job.snapshot, 'bridge/mcp.js')], env: { ...process.env, SC_NAME: 'real-bench' } }));
  const listed = (await mcp.listTools()).tools;
  const tools = listed.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } }));
  const instructions = job.serverInstructions ? mcp.getInstructions() : undefined;
  startupMs = Date.now() - T0;

  const session = randomUUID();
  messages.push({ role: 'system', content: instructions ? `${SYSTEM}\n\n${instructions}` : SYSTEM }, { role: 'user', content: job.prompt });
  loopStart = Date.now();

  let pendingRead = false;                                  // a read with no action since: reading the same page again
  for (let n = 1; ; n++) {
    if (Date.now() > deadline) { stop = 'timeout'; break; }
    // ---- the model ----
    let data, ms, lastErr;
    for (let tries = 0; tries < 4 && !data; tries++) {
      const t0 = Date.now();
      try {
        const res = await fetch(`${job.base}/chat/completions`, {
          method: 'POST', signal: AbortSignal.timeout(Math.max(10000, Math.min(150000, deadline - Date.now()))),
          headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, 'x-opencode-session': session },
          body: JSON.stringify({ model: job.model, messages, tools }),
        });
        const body = await res.json().catch(() => ({}));
        if (res.ok && body.choices?.[0]) { data = body; ms = Date.now() - t0; break; }
        lastErr = `model: ${res.status} ${JSON.stringify(body).slice(0, 200)}`;
        if (res.status < 429 && res.status !== 408) break;
      } catch (e) { lastErr = `model: ${e.message}`; }
      m.modelRetries++;
      await sleep(3000 * (tries + 1));
    }
    if (!data) { error = lastErr; infraError = true; stop = 'model error'; break; }
    m.modelCalls++; m.modelMs += ms;
    const u = data.usage ?? {};
    m.inputTokens += u.prompt_tokens ?? 0; m.outputTokens += u.completion_tokens ?? 0;
    m.cachedTokens += u.prompt_tokens_details?.cached_tokens ?? 0; m.reasoningTokens += u.completion_tokens_details?.reasoning_tokens ?? 0;
    m.listCostUsd += u.opencode?.list_cost ?? 0;
    const msg = data.choices[0].message;
    // Sent back as received: DeepSeek's thinking mode refuses a turn that lacks its reasoning_content.
    messages.push({ role: 'assistant', content: msg.content ?? '', ...(msg.reasoning_content != null ? { reasoning_content: msg.reasoning_content } : {}), ...(msg.tool_calls?.length ? { tool_calls: msg.tool_calls } : {}) });
    const step = { n, modelMs: ms, inTok: u.prompt_tokens ?? 0, outTok: u.completion_tokens ?? 0, said: clip(msg.content ?? '', 240), calls: [] };
    steps.push(step);
    if (/DSML/.test(msg.content ?? '')) m.formatErrors++;
    if (!msg.tool_calls?.length) { answer = msg.content ?? ''; stop = 'answer'; break; }
    if (n >= job.maxCalls) { stop = 'call cap'; break; }

    // ---- the tools, one after the other, in the order given ----
    for (const c of msg.tool_calls) {
      const name = c.function.name, rec = { name, args: '', ms: 0, chars: 0, images: 0, error: false, head: '' };
      step.calls.push(rec);
      let args, text = '';
      try { args = JSON.parse(c.function.arguments || '{}'); rec.args = clip(JSON.stringify(args), 400); }
      catch (e) { m.badArgs++; rec.args = clip(c.function.arguments || '', 400); rec.error = true; text = `Invalid JSON in tool arguments: ${e.message}`; }
      m.toolCalls++; m.tools[name] = (m.tools[name] || 0) + 1;
      const action = name === 'computer' ? String(args?.action ?? '').toLowerCase().replace(/[\s-]+/g, '_') : '';
      if (name === 'computer') m.computerActions[action || '?'] = (m.computerActions[action || '?'] || 0) + 1;
      if (name === 'navigate' && typeof args?.url === 'string' && !['back', 'forward'].includes(args.url) && args.url.replace(/\/$/, '') !== job.url.replace(/\/$/, '')) m.urlJumps++;   // typed a URL instead of following the site
      if (name === 'browser_batch') m.batchedActions += Array.isArray(args?.actions) ? args.actions.length : 0;
      if (READS.has(name)) { m.reads++; if (pendingRead) m.repeatReads++; pendingRead = true; }
      else if (!(name === 'tabs_context' || action === 'screenshot')) pendingRead = false;
      if (!rec.error) {
        const t0 = Date.now();
        try {
          const r = await mcp.callTool({ name, arguments: args }, undefined, { timeout: 90000 });
          for (const part of r.content ?? []) {
            if (part.type === 'text') text += (text ? '\n' : '') + part.text;
            else if (part.type === 'image') { m.screenshots++; rec.images++; text += (text ? '\n' : '') + NO_IMAGE; }
          }
          if (r.isError) rec.error = true;
        } catch (e) { text = `Error: ${e.message}`; rec.error = true; }
        rec.ms = Date.now() - t0; m.toolMs += rec.ms;
      }
      if (rec.error) m.toolErrors++;
      if (NET.test(text)) m.netFlakes++;
      rec.chars = text.length;
      if (text.length > MAX_REPLY) text = text.slice(0, MAX_REPLY) + `\n[reply cut by the harness at ${MAX_REPLY} characters]`;
      rec.head = clip(text.replace(/\s+/g, ' '), 600);
      messages.push({ role: 'tool', tool_call_id: c.id, content: text });
    }
  }
} catch (e) { error ??= e.message; infraError = true; stop = 'crash'; }
await finish();
