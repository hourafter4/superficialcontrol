// Built-in agent: any LLM, plain text in and out, no tool-calling support required.
// The model writes a batch of one-line commands; each line runs as soon as it has streamed in,
// so the browser starts moving while the model is still writing. One model call per batch.
// Pure module (no chrome.* calls) so it runs under Node for tests.

export const SYSTEM_PROMPT = `You control a web browser tab for the user. You see the page as an accessibility tree:
one element per line, like: button "Search" [ref_4]   textbox "Email" [ref_7] value="x"   link "Docs" [ref_2]

Reply ONLY with commands, one per line, no prose, no markdown:
N <url>              open a URL (or N back)
C <ref>              click an element (or C <x> <y> for screenshot pixels)
T <ref> <text>       replace the text in a field with <text>
S <ref> <value>      choose a select option / set checkbox (true/false)
K <keys>             press keys, e.g. K Enter   K Tab   K ctrl+a
U | D                scroll up | down
G                    read the page's visible text (results, messages, prices) — the listing only shows controls
R                    stop here and read the page again
A <answer>           finished: final answer for the user (one line; use \\n for line breaks)

Rules:
- Be fast: every reply is a slow model call. Write every step you can already predict in ONE reply, several commands (e.g. fill all fields, then click submit); a reply with one command is a wasted call. After the last command the page is re-read automatically and shown to you.
- Don't use R or G to look again after an action: the page comes back to you anyway. Use G only for text the listing does not show (results, prices, messages).
- Only use refs from the latest page listing. After a click that loads a new page, end the batch; refs on the new page are new.
- If a command fails, the remaining commands of that batch are skipped and you get the error.
- If a result says a dialog is open, the page is waiting for you: answer it first, with K Enter (accept) or K Escape (cancel).
- Stop and answer as soon as the task is done, or the answer is already on the page you were shown: reply with A and the answer, with no extra checks. Never put A in the same reply as an action: you have not seen what it did. Never invent results: read them from the page.
End every reply with <<END>>`;

export const STOP = '<<END>>';

// The temperature and stop parameters of a request. providers.js sends a run's own in its check before a model is saved, so that the check does not pass where a run is refused.
// Anthropic's newer models refuse a temperature; OpenAI's refuse both.
export const tuning = cfg => cfg.provider === 'anthropic' ? { stop_sequences: [STOP] } : cfg.preset === 'openai' ? {} : { stop: [STOP], temperature: 0 };

// Turn one command line into a tool call for the executor. Returns null for blank/ignorable lines.
export function parseLine(raw) {
  const line = raw.trim().replace(/^[-*`]+\s*/, '').replace(/`+$/, '');
  if (!line || line === STOP || line.startsWith('<<')) return null;
  const sp = line.indexOf(' ');
  const op = (sp < 0 ? line : line.slice(0, sp)).toUpperCase();
  const rest = sp < 0 ? '' : line.slice(sp + 1).trim();
  const [first, ...more] = rest.split(/\s+/);
  const tail = rest.slice(first?.length ?? 0).trim();
  const target = a => /^ref_\d+$/.test(a[0]) ? { ref: a[0] } : (a.length >= 2 && a.every(n => !isNaN(n)))
    ? { coordinate: [Number(a[0]), Number(a[1])] } : { ref: a[0] };
  switch (op) {
    case 'N': return rest ? { line, tool: 'navigate', args: { url: rest } } : bad(line, 'N needs a URL');
    case 'C': return first ? { line, tool: 'computer', args: { action: 'left_click', ...target([first, ...more]) } } : bad(line, 'C needs a ref');
    case 'T': return first ? { line, tool: 'computer', args: { action: 'type', ref: first, text: unquote(tail), clear: true } } : bad(line, 'T needs a ref');
    case 'S': return first ? { line, tool: 'form_input', args: { ref: first, value: bool(unquote(tail)) } } : bad(line, 'S needs a ref');
    case 'K': return rest ? { line, tool: 'computer', args: { action: 'key', text: rest } } : bad(line, 'K needs keys');
    case 'U': case 'D': return { line, tool: 'computer', args: { action: 'scroll', scroll_direction: op === 'U' ? 'up' : 'down' } };
    case 'R': return { line, read: true };
    case 'G': return { line, tool: 'get_page_text', args: {} };
    case 'A': return { line, answer: rest.replace(/\\n/g, '\n') };
    default: return bad(line, `unknown command "${op}"`);
  }
}
const bad = (line, error) => ({ line, error });
const unquote = s => (/^".*"$/.test(s) || /^'.*'$/.test(s)) ? s.slice(1, -1) : s;
const bool = s => s === 'true' ? true : s === 'false' ? false : s;

// Feeds streamed text, emits complete lines.
export function lineSplitter(onLine) {
  let buf = '', ended = false;
  const line = text => {                     // the reply ends at <<END>>: a model that is sent no stop sequence may write on
    if (ended) return;
    const i = text.indexOf(STOP);
    ended = i >= 0;
    onLine(ended ? text.slice(0, i) : text);
  };
  return {
    push(chunk) {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { line(buf.slice(0, i)); buf = buf.slice(i + 1); }
    },
    end() { if (buf.trim()) line(buf); buf = ''; },
  };
}

// ---------- the log's wording ----------
// The page listing writes each control as `role "name" [ref_N]`. The log says what a command did in those words, so a
// user reads `Typed “Ada Lovelace” into Name` and not `T ref_2 Ada Lovelace`.
export function refNames(listing, into = new Map()) {
  for (const m of listing.matchAll(/^\s*([\w-]+)(?: ("(?:[^"\\]|\\.)*"))? \[(ref_\d+)\]/gm)) into.set(m[3], { role: m[1], name: JSON.parse(m[2] ?? '""') });
  return into;
}
const clip = (s, n) => s.length > n ? s.slice(0, n - 1) + '…' : s;
const quoted = s => `“${clip(s, 40)}”`;
const place = u => { try { const x = new URL(/^[a-z][a-z0-9+.-]*:/i.test(u) ? u : `https://${u}`); return clip(x.host + (x.pathname === '/' ? '' : x.pathname), 48); } catch { return clip(u, 48); } };

// One command line as a sentence. `names`: ref -> { role, name } from refNames().
export function describe(line, names = new Map()) {
  const cmd = parseLine(line);
  if (!cmd || cmd.error || cmd.answer != null) return line.trim();
  if (cmd.read) return 'Looked at the page again';
  const a = cmd.args, name = names.get(a.ref)?.name;
  if (cmd.tool === 'navigate') return a.url === 'back' ? 'Went back' : `Opened ${place(a.url)}`;
  if (cmd.tool === 'get_page_text') return 'Read the page text';
  if (cmd.tool === 'form_input') {
    if (typeof a.value === 'boolean') return `${a.value ? 'Checked' : 'Unchecked'} ${name ? quoted(name) : 'a box'}`;
    return `Chose ${quoted(String(a.value))}${name ? ` in ${name}` : ''}`;
  }
  switch (a.action) {
    case 'type': return a.text ? `Typed ${quoted(a.text)}${name ? ` into ${name}` : ''}` : `Cleared ${name || 'a field'}`;
    case 'left_click': return a.coordinate ? `Clicked at ${a.coordinate.join(', ')}` : `Clicked ${name ? quoted(name) : 'an element'}`;
    case 'key': return `Pressed ${a.text}`;
    case 'scroll': return `Scrolled ${a.scroll_direction}`;
  }
  return line.trim();
}

// ---------- providers: both stream plain text ----------
async function* sse(res) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (line.startsWith('data:')) {
        const d = line.slice(5).trim();
        if (d && d !== '[DONE]') yield JSON.parse(d);
      }
    }
  }
}

// OpenCode Go routes and caches by conversation and wants a stable id for each in x-opencode-session. The panel gives every
// chat its own (cfg.session); a caller without one gets an id that lasts as long as this page.
const pageSession = `ses_${crypto.randomUUID().replaceAll('-', '')}`;

// cfg: { provider: 'openai'|'anthropic', baseUrl, apiKey, model, preset?, session? }
export async function* streamText(cfg, system, messages, signal, usage = {}) {
  if (cfg.provider === 'anthropic') {
    const res = await fetch((cfg.baseUrl || 'https://api.anthropic.com') + '/v1/messages', {
      method: 'POST', signal,
      headers: {
        'content-type': 'application/json', 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: cfg.model, max_tokens: 8192, stream: true, ...tuning(cfg),       // newer models think first, and that counts towards max_tokens
        system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }], messages,
      }),
    });
    if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
    for await (const ev of sse(res)) {
      if (ev.type === 'error') throw new Error(ev.error?.message || JSON.stringify(ev));   // a stream that began with 200 can still fail
      if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') yield ev.delta.text;
      if (ev.type === 'message_start') usage.input = ev.message.usage?.input_tokens;
      if (ev.type === 'message_delta') usage.output = ev.usage?.output_tokens;
    }
    return;
  }
  // OpenAI-compatible: OpenAI, OpenRouter, Groq, DeepSeek, Gemini (/v1beta/openai), Ollama/LM Studio/vLLM (/v1)
  const res = await fetch(cfg.baseUrl.replace(/\/$/, '') + '/chat/completions', {
    method: 'POST', signal,
    headers: {
      'content-type': 'application/json', ...(cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {}),
      ...(cfg.preset === 'opencode-go' ? { 'x-opencode-session': cfg.session || pageSession } : {}),
    },
    body: JSON.stringify({
      model: cfg.model, stream: true, ...tuning(cfg),
      stream_options: { include_usage: true },
      messages: [{ role: 'system', content: system }, ...messages],
    }),
  });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  for await (const ev of sse(res)) {
    if (ev.error) throw new Error(ev.error.message || JSON.stringify(ev.error));
    const t = ev.choices?.[0]?.delta?.content;
    if (t) yield t;
    if (ev.usage) { usage.input = ev.usage.prompt_tokens; usage.output = ev.usage.completion_tokens; }
  }
}

// What the model sees after each batch: the control listing, plus the page's text when the page has few
// controls (a confirmation or result page), because answers usually live in text, not in controls.
export async function observePage(call) {
  let listing;
  try { listing = await call('read_page', { full: true }); } catch (e) { return `(could not read page: ${e.message})`; }
  if (/^dialog (confirm|prompt) /.test(listing)) return listing;       // the page waits on a dialog: that is what there is to say
  const controls = listing.split('\n').filter(l => /\[ref_\d+\]/.test(l)).length;
  if (controls >= 15) return listing;
  try {
    const text = (await call('get_page_text', {})).split('\n').slice(1).join('\n').trim();
    return `${listing}\n\nPage text:\n${text.slice(0, 3000)}`;
  } catch { return listing; }
}

// ---------- the loop ----------
// exec(tool, args) -> Promise<string>; observe() -> Promise<string> (page listing)
// emit(event) for the UI: {type:'step'|'line'|'result'|'answer'|'error'|'done', ...}
export async function runAgent({ task, cfg, exec, observe, emit = () => {}, signal, maxSteps = 25, stream = streamText }) {
  const messages = [{ role: 'user', content: `Task: ${task}\n\nCurrent page:\n${await observe()}` }];
  const t0 = Date.now();
  for (let step = 1; step <= maxSteps; step++) {
    if (signal?.aborted) throw new Error('stopped');
    emit({ type: 'step', step });
    const ctl = new AbortController();
    const onAbort = () => ctl.abort();
    signal?.addEventListener('abort', onAbort);
    const results = [];
    let failed = false, answer = null, text = '', queue = Promise.resolve(), firstActionAt = null, rows = 0;
    const usage = {};

    const handle = raw => {
      const cmd = parseLine(raw);
      if (!cmd) return;
      if (failed || answer != null) return;
      if (cmd.error) { failed = true; results.push(`${cmd.line} -> ERROR ${cmd.error}`); emit({ type: 'result', row: rows++, line: cmd.line, ok: false, text: cmd.error }); ctl.abort(); return; }
      if (cmd.answer != null) { answer = cmd.answer; return; }
      const row = rows++;                    // two commands of a reply can read the same: a result names its own by number
      emit({ type: 'line', row, line: cmd.line });
      if (cmd.read) return;
      queue = queue.then(async () => {
        if (failed || signal?.aborted) { results.push(`${cmd.line} -> skipped`); return; }   // after Stop only the call already in flight finishes
        firstActionAt ??= Date.now();
        try {
          const r = await exec(cmd.tool, cmd.args);
          results.push(`${cmd.line} -> ${r}`);
          emit({ type: 'result', row, line: cmd.line, ok: true, text: r });
        } catch (e) {
          failed = true;
          results.push(`${cmd.line} -> ERROR ${e.message}`);
          emit({ type: 'result', row, line: cmd.line, ok: false, text: e.message });
          ctl.abort();                       // stop the model writing commands we won't run
        }
      });
    };

    const split = lineSplitter(handle);
    const started = Date.now();
    try {
      for await (const chunk of stream(cfg, SYSTEM_PROMPT, messages, ctl.signal, usage)) { text += chunk; split.push(chunk); }
      split.end();
    } catch (e) {
      if (!ctl.signal.aborted) { failed = true; await queue; throw e; }      // the model's stream broke: what is still queued is not run, and the run is not over while a command is
      // (aborted because a command failed: expected)
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
    const streamedAt = Date.now();
    await queue;
    if (signal?.aborted) throw new Error('stopped');
    emit({ type: 'timing', step, llmMs: streamedAt - started, firstActionMs: firstActionAt ? firstActionAt - started : null, usage });

    messages.push({ role: 'assistant', content: text.split(STOP)[0].trim() || '(empty)' });
    if (answer != null && !failed) {
      emit({ type: 'answer', text: answer, steps: step, ms: Date.now() - t0 });
      return { answer, steps: step, ms: Date.now() - t0 };
    }
    const page = await observe();
    messages.push({ role: 'user', content: `${results.length ? results.join('\n') : '(no commands ran)'}\n\nCurrent page:\n${page}` });
  }
  throw new Error(`gave up after ${maxSteps} steps`);
}
