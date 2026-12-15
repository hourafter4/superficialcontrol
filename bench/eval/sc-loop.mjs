// The same plain tool loop as fastbrowse's runners/playwright-mcp.ts (same prompt, same truncation),
// over Superficial Control's MCP server instead of @playwright/mcp.
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ROOT, startBrowser, result } from './common.mjs';

const { EVAL_URL: url, EVAL_INSTRUCTION: instruction, EVAL_BASE_URL: base, EVAL_MODEL: model, EVAL_MAX_STEPS } = process.env;
const maxSteps = Number(EVAL_MAX_STEPS);
const T0 = Date.now();
const { ctx } = await startBrowser();
const mcp = new Client({ name: 'fastbrowse-eval', version: '0.1.0' });
await mcp.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'bridge/mcp.js')], env: { ...process.env, SC_BROWSER: 'main' } }));
const tools = (await mcp.listTools()).tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } }));
const text = r => (r.content ?? []).filter(c => c.type === 'text').map(c => c.text).join('\n');
const call = async (name, args) => text(await mcp.callTool({ name, arguments: args })).slice(0, 20000);

const messages = [
  { role: 'system', content: "You operate a web browser through the given tools to complete the user's task. Use the page snapshot to find elements. When the task is complete, reply without a tool call, giving the answer the user asked for." },
  { role: 'user', content: `${instruction}\n\nThe browser is already open at ${url}.` },
];
messages.push({ role: 'user', content: `Current page:\n${await call('navigate', { url })}` });
console.error(`  startup ${Date.now() - T0}ms`);

let answer = '', error;
try {
  for (let step = 0; ; step++) {
    const offer = step < maxSteps;
    const m0 = Date.now();
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer proxy' },
      body: JSON.stringify({ model, messages, ...(offer ? { tools } : {}) }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(`model: ${res.status} ${JSON.stringify(data).slice(0, 200)}`);
    const msg = data.choices[0].message;
    console.error(`  model ${Date.now() - m0}ms out=${data.usage?.completion_tokens} reason=${(msg.reasoning_content||'').length}`);
    messages.push({ role: 'assistant', content: msg.content ?? '', ...(msg.reasoning_content != null ? { reasoning_content: msg.reasoning_content } : {}), ...(msg.tool_calls ? { tool_calls: msg.tool_calls } : {}) });
    if (!msg.tool_calls?.length) { answer = msg.content ?? ''; break; }
    for (const c of msg.tool_calls) {
      console.error(`step ${step}: ${c.function.name} ${c.function.arguments.slice(0, 120)}`);
      let out;
      const t0 = Date.now();
      try { out = await call(c.function.name, JSON.parse(c.function.arguments || '{}')); } catch (e) { out = `error: ${e.message}`; }
      console.error(`  tool ${c.function.name} ${Date.now() - t0}ms ${out.length}ch`);
      messages.push({ role: 'tool', tool_call_id: c.id, content: out });
    }
  }
} catch (e) { error = e.message; }
result(answer, error);
await mcp.close(); await ctx.close();
process.exit(0);
