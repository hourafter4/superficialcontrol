// A real agent harness (its own model, loop and prompts) driving Superficial Control over MCP.
//   EVAL_HARNESS = claude | codex | opencode | omp,   EVAL_HARNESS_MODEL = that harness's model name
// The harness uses its own provider, so fastbrowse's proxy sees no calls (LLM columns stay empty).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT, startBrowser, result } from './common.mjs';

const { EVAL_URL: url, EVAL_INSTRUCTION: instruction, EVAL_HARNESS: harness, EVAL_HARNESS_MODEL: model, TMPDIR: tmp } = process.env;
const { ctx } = await startBrowser();
const cwd = path.join(tmp, 'harness');
fs.mkdirSync(cwd, { recursive: true });
const node = process.execPath, mcpJs = path.join(ROOT, 'bridge/mcp.js'), SC_HOME = process.env.SC_HOME;
const prompt = `${instruction}\n\nUse only the sc browser tools. Start by navigating to ${url}. When done, reply with the answer the user asked for.`;

const run = (cmd, args) => new Promise(resolve => {
  const c = spawn(cmd, args, { cwd, env: { ...process.env, SC_HOME }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  c.stdout.on('data', d => { out += d; });
  c.stderr.on('data', d => { err += d; process.stderr.write(d); });
  c.on('close', code => resolve({ out, err, code }));
});

let answer = '', error;
try {
  if (harness === 'claude') {
    fs.writeFileSync(path.join(cwd, 'mcp.json'), JSON.stringify({ mcpServers: { sc: { command: node, args: [mcpJs], env: { SC_HOME, SC_BROWSER: 'main', SC_NAME: 'claude' } } } }));
    const r = await run('claude', ['-p', prompt, '--mcp-config', 'mcp.json', '--strict-mcp-config', '--allowedTools', 'mcp__sc__*', '--model', model, '--output-format', 'json']);
    const d = JSON.parse(r.out);
    answer = d.result ?? ''; if (d.is_error) error = String(d.result).slice(0, 300);
    console.error(`turns=${d.num_turns}`);
  } else if (harness === 'codex') {
    const last = path.join(cwd, 'last.txt');
    const r = await run('codex', ['exec', '--skip-git-repo-check', '-m', model, '-c', 'model_reasoning_effort=low',
      '-c', `mcp_servers.sc.command=${JSON.stringify(node)}`, '-c', `mcp_servers.sc.args=[${JSON.stringify(mcpJs)}]`,
      '-c', `mcp_servers.sc.env={SC_HOME=${JSON.stringify(SC_HOME)}, SC_BROWSER="main", SC_NAME="codex"}`, '-c', 'mcp_servers.sc.default_tools_approval_mode="approve"',
      '-o', last, prompt]);
    answer = fs.existsSync(last) ? fs.readFileSync(last, 'utf8') : '';
    if (!answer) error = `codex exited ${r.code}: ${r.err.slice(-300)}`;
  } else if (harness === 'opencode') {
    fs.writeFileSync(path.join(cwd, 'opencode.json'), JSON.stringify({ $schema: 'https://opencode.ai/config.json',
      mcp: { sc: { type: 'local', command: [node, mcpJs], environment: { SC_HOME, SC_BROWSER: 'main', SC_NAME: 'opencode' }, enabled: true } } }));
    const r = await run('opencode', ['run', '-m', model, prompt]);
    answer = r.out.trim();
    if (!answer) error = `opencode exited ${r.code}: ${r.err.slice(-300)}`;
  } else if (harness === 'omp') {
    fs.writeFileSync(path.join(cwd, '.mcp.json'), JSON.stringify({ mcpServers: { browser: { command: node, args: [mcpJs], env: { SC_HOME, SC_BROWSER: 'main', SC_NAME: 'omp' } } } }));
    const r = await run('omp', ['-p', '--no-tools', '--no-session', '--model', model, prompt.replace('sc browser tools', 'browser MCP tools')]);
    answer = r.out.replace(/^Working\.\.\.\s*/m, '').trim();
    if (r.code) error = `omp exited ${r.code}: ${(r.err || r.out).slice(-300)}`;
  } else throw new Error(`unknown harness ${harness}`);
} catch (e) { error = e.message; }
result(answer, error);
await ctx.close();
process.exit(0);
