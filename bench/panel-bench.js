// Design vs model: the SAME model drives the SAME browser and tasks two ways.
//   stream  - the side-panel agent: one-line commands, executed while streaming, one call per batch
//   tools   - classic tool calling: one action per model call, page listing returned after each action
// Both use this repo's browser tools, so only the agent design differs.
//
// Needs the live test browser (node scripts/browser.js) and an OpenAI-compatible endpoint:
//   SC_LLM_BASE=https://openrouter.ai/api/v1 SC_LLM_KEY=sk-... SC_LLM_MODEL=google/gemini-3.6-flash \
//   node bench/panel-bench.js [runs=3]
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.SC_HOME ||= `${os.tmpdir()}/sc-live`;
process.env.SC_BROWSER ||= 'main';      // the live test browser, not the agent browser
const { BrowserClient } = await import('../bridge/client.js');
const { runAgent } = await import('../extension/agent.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUNS = Number(process.argv[2] || 3);
const cfg = { provider: 'openai', baseUrl: process.env.SC_LLM_BASE, apiKey: process.env.SC_LLM_KEY, model: process.env.SC_LLM_MODEL };
if (!cfg.baseUrl || !cfg.model) { console.error('set SC_LLM_BASE, SC_LLM_MODEL (and SC_LLM_KEY)'); process.exit(2); }

const TASKS = [
  { id: 'signup', start: 'http://127.0.0.1:8765/form.html', check: (ans, url) => /plan=team/.test(url) && /news=yes/.test(url) && /Grace/.test(url),
    prompt: 'Sign up as Grace Hopper with email grace@navy.mil on the Team plan with news enabled, submit, and say what the result page shows.' },
  { id: 'search', start: 'http://127.0.0.1:8765/list.html', check: ans => /\$28\.00/.test(ans),
    prompt: "Search the catalogue for 'kiln' (type it in the search box and press Enter), open the Kiln item and answer with its exact price." },
];

const txt = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');

// ---------- design A: streamed command batches ----------
async function streamDesign(b, task) {
  let calls = 0, inTok = 0;
  const r = await runAgent({
    task: task.prompt, cfg, maxSteps: 15,
    exec: async (tool, args) => txt(await b.call(tool, args)).split('\n\nPage now:')[0],
    observe: async () => txt(await b.call('read_page', { full: true })),
    emit: e => { if (e.type === 'timing') { calls++; inTok += e.usage?.input || 0; } },
  });
  return { answer: r.answer, calls, inTok };
}

// ---------- design B: classic tool calling, one action per turn ----------
const TOOLS = [
  { name: 'click', description: 'Click an element by ref', parameters: { type: 'object', properties: { ref: { type: 'string' } }, required: ['ref'] } },
  { name: 'type', description: 'Replace the text in a field', parameters: { type: 'object', properties: { ref: { type: 'string' }, text: { type: 'string' } }, required: ['ref', 'text'] } },
  { name: 'select', description: 'Choose a select option or set a checkbox (true/false)', parameters: { type: 'object', properties: { ref: { type: 'string' }, value: { type: 'string' } }, required: ['ref', 'value'] } },
  { name: 'press_key', description: 'Press a key such as Enter', parameters: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] } },
  { name: 'finish', description: 'Task done: give the final answer', parameters: { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'] } },
].map(f => ({ type: 'function', function: f }));

async function toolsDesign(b, task) {
  const messages = [
    { role: 'system', content: 'You control a browser tab. The page is shown as an accessibility tree with [ref_N] handles. Use exactly one tool per turn. Call finish with the answer when done; read results from the page, never invent them.' },
    { role: 'user', content: `Task: ${task.prompt}\n\nCurrent page:\n${txt(await b.call('read_page', { full: true }))}` },
  ];
  let calls = 0, inTok = 0;
  for (let step = 0; step < 15; step++) {
    const res = await fetch(cfg.baseUrl.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {}) },
      body: JSON.stringify({ model: cfg.model, messages, tools: TOOLS, tool_choice: 'required', parallel_tool_calls: false, temperature: 0 }),
    });
    if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
    const d = await res.json();
    calls++; inTok += d.usage?.prompt_tokens || 0;
    const msg = d.choices[0].message;
    messages.push(msg);
    const call = msg.tool_calls?.[0];
    if (!call) { messages.push({ role: 'user', content: 'Use a tool.' }); continue; }
    const a = JSON.parse(call.function.arguments || '{}');
    if (call.function.name === 'finish') return { answer: a.answer, calls, inTok };
    let out;
    try {
      const map = {
        click: ['computer', { action: 'left_click', ref: a.ref }],
        type: ['computer', { action: 'type', ref: a.ref, text: a.text, clear: true }],
        select: ['form_input', { ref: a.ref, value: a.value === 'true' ? true : a.value === 'false' ? false : a.value }],
        press_key: ['computer', { action: 'key', text: a.key }],
      }[call.function.name];
      const r = txt(await b.call(...map)).split('\n\nPage now:')[0];
      out = `${r}\n\nCurrent page:\n${txt(await b.call('read_page', { full: true }))}`;
    } catch (e) { out = `ERROR ${e.message}`; }
    messages.push({ role: 'tool', tool_call_id: call.id, content: out });
  }
  throw new Error('gave up');
}

const rows = [];
for (let i = 0; i < RUNS; i++) for (const task of TASKS) for (const [design, fn] of [['stream', streamDesign], ['tools', toolsDesign]]) {
  const b = new BrowserClient(`bench-${design}`, `bench-${design}`);
  await b.call('navigate', { url: task.start });
  const t0 = Date.now();
  let row;
  try {
    const r = await fn(b, task);
    const url = txt(await b.call('tabs_context', {}));
    row = { design, task: task.id, ok: task.check(r.answer || '', url), ms: Date.now() - t0, calls: r.calls, inTok: r.inTok };
  } catch (e) { row = { design, task: task.id, ok: false, ms: Date.now() - t0, error: e.message.slice(0, 200) }; }
  b.close();
  rows.push(row);
  console.error(`${task.id.padEnd(7)} ${design.padEnd(7)} ${row.ok ? 'ok ' : 'BAD'} ${(row.ms / 1000).toFixed(1)}s calls=${row.calls} in=${row.inTok}${row.error ? ' ' + row.error : ''}`);
}

const med = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor((s.length - 1) / 2)]; };
const summary = [];
for (const task of TASKS) for (const design of ['stream', 'tools']) {
  const r = rows.filter(x => x.task === task.id && x.design === design);
  summary.push({ task: task.id, design, success: `${r.filter(x => x.ok).length}/${RUNS}`,
    medianS: +(med(r.map(x => x.ms)) / 1000).toFixed(1), medianCalls: med(r.map(x => x.calls ?? NaN)), medianInputTok: med(r.map(x => x.inTok ?? NaN)) });
}
console.table(summary);
const safe = cfg.model.replace(/[^a-z0-9.-]+/gi, '_');
const out = path.join(root, `bench/results/panel-${safe}-${new Date().toISOString().slice(0, 10)}.json`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ model: cfg.model, runs: RUNS, summary, rows }, null, 2));
console.log('wrote', path.relative(root, out));
