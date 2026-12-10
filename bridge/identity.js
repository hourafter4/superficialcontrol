// Who is driving: the harness's name, and a session ID for one-shot CLI calls that stays the same for one
// agent and differs between agents. Only environment variables and the process tree are read, never a
// harness's config, transcripts or keys.
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// mcp: its MCP clientInfo name. bin / pkg / app: how its process looks. id: the variable that holds its session
// ID in the shell commands it runs; flag: a variable it only sets to "1" there.
const HARNESSES = [
  { name: 'Claude Code', mcp: /^claude-code\b/, bin: 'claude', pkg: '@anthropic-ai/claude-code', id: 'CLAUDE_CODE_SESSION_ID' },
  { name: 'Codex', mcp: /^codex\b/, bin: 'codex', pkg: '@openai/codex', id: 'CODEX_THREAD_ID' },
  { name: 'OpenCode', mcp: /^opencode\b/, bin: 'opencode', pkg: 'opencode-ai', id: 'OPENCODE_SESSION_ID' },
  { name: 'omp', mcp: /^omp\b/, bin: 'omp', id: 'PI_SESSION_ID' },
  { name: 'Gemini CLI', mcp: /^gemini-cli\b/, bin: 'gemini', pkg: '@google/gemini-cli', flag: 'GEMINI_CLI' },
  { name: 'Cursor', mcp: /^cursor\b/i, bin: 'cursor-agent', app: 'Cursor', flag: 'CURSOR_AGENT' },
  { name: 'Claude Desktop', mcp: /^claude-ai\b/, app: 'Claude' },
  { name: 'Windsurf', mcp: /^windsurf\b/i, app: 'Windsurf' },
];

export const mcpName = client => HARNESSES.find(h => h.mcp.test(client))?.name || client;

// Exact names only: a folder or argument that merely contains "claude" or "codex" must not match.
function runs(h, p) {
  if (h.app && p.comm.includes(`/${h.app}.app/Contents/`)) return true;
  const exe = path.basename(p.comm);
  if (exe !== 'node' && exe !== 'bun') return exe === h.bin;
  const script = /(?:^|\/)(?:node|bun)(?:\s+-\S+)*\s+(\S+)/.exec(p.args)?.[1] || '';
  return script.endsWith(`/bin/${h.bin}`) || script.includes(`/node_modules/${h.pkg}/`);
}

// env + the calling process's ancestors (nearest first) -> { name, session }. `ancestors` is a function
// because it costs a `ps`, which a single session ID in the environment makes unnecessary. Two harnesses'
// variables mean one was started from the other's shell; only the process tree says which is nearest.
export function identify(env, ancestors) {
  const marked = HARNESSES.filter(h => env[h.id || h.flag]);
  const as = (h, id) => ({ name: h.name, session: `${h.name}:${env[h.id] || id}` });
  if (marked.length === 1 && marked[0].id) return as(marked[0]);
  const chain = ancestors();
  for (const p of chain) {
    const h = HARNESSES.find(h => runs(h, p));
    if (h) return as(h, p.pid);
  }
  const tty = chain.find(p => /\d/.test(p.tty))?.tty || 'cli';
  return marked.length ? as(marked.at(-1), tty) : { name: 'Terminal', session: tty };
}

export function ancestors() {
  // One process per call: ps takes 4 ms for a single pid, but 70+ ms for a list.
  const ps = (cols, pid) => execFileSync('/bin/ps', ['-o', cols, '-p', pid], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n')[0];
  try {
    const chain = [];
    for (let next = String(process.ppid); Number(next) > 1;) {
      const [, pid, ppid, tty, comm] = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(ps('pid=,ppid=,tty=,comm=', next));
      chain.push({ pid, tty, comm, args: /(^|\/)(node|bun)$/.test(comm) ? ps('args=', pid) : '' });
      next = ppid;
    }
    return chain;
  } catch { return []; }                               // a harness's sandbox may forbid ps (macOS seatbelt does)
}

const TEMP = ['/tmp', '/private/tmp', '/private/var/folders', os.tmpdir()];
export function projectOf(cwd, home = os.homedir()) {
  if (cwd === home || cwd === '/' || TEMP.some(t => `${cwd}/`.startsWith(`${t}/`))) return undefined;
  return path.basename(cwd);
}

// Unset fields are undefined, so JSON leaves them out.
export const who = via => ({ via, project: projectOf(process.cwd()), model: process.env.SC_MODEL || undefined, task: process.env.SC_TASK || undefined });
