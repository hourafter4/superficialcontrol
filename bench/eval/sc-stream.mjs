// The side-panel design: one-line commands, executed while the reply streams, one model call per batch.
// Note: the eval proxy buffers each reply, so here the gain from executing mid-stream is NOT measured;
// only the batching (fewer model calls) is.
import path from 'node:path';
import { ROOT, startBrowser, result } from './common.mjs';

const { EVAL_URL: url, EVAL_INSTRUCTION: instruction, EVAL_BASE_URL: base, EVAL_MODEL: model } = process.env;
const { ctx } = await startBrowser();
process.env.SC_BROWSER ||= 'main';
const { BrowserClient } = await import(path.join(ROOT, 'bridge/client.js'));
const { runAgent, observePage } = await import(path.join(ROOT, 'extension/agent.js'));
const b = new BrowserClient('eval-stream', 'eval');
const txt = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
let answer = '', error;
try {
  await b.call('navigate', { url });
  const r = await runAgent({
    task: instruction, maxSteps: 30,
    cfg: { provider: 'openai', baseUrl: base, apiKey: 'proxy', model },
    exec: async (tool, args) => txt(await b.call(tool, args)).split('\n\nPage now:')[0],
    observe: () => observePage(async (tool, args) => txt(await b.call(tool, args))),
    emit: e => { if (e.type === 'line') console.error('cmd', e.line); },
  });
  answer = r.answer;
} catch (e) { error = e.message; }
result(answer, error);
b.close(); await ctx.close();
process.exit(0);
