// Minimal OpenAI-compatible streaming endpoint that "plays" a scripted agent, reading refs from the page listing
// it is sent, so the whole panel pipeline can be tested without an API key.
import http from 'node:http';

const refOf = (page, re) => page.split('\n').find(l => re.test(l))?.match(/\[(ref_\d+)\]/)?.[1];

function reply(messages) {
  const last = messages.at(-1).content;
  if (/Account created/.test(last)) return 'A Signed up as Ada\n<<END>>';
  if (/Signup form/.test(last)) {
    return [
      `T ${refOf(last, /textbox "Name"/)} Ada Lovelace`,
      `T ${refOf(last, /textbox "Email"/)} ada@example.com`,
      `S ${refOf(last, /combobox "Plan"/)} Team`,
      `S ${refOf(last, /checkbox/)} true`,
      `C ${refOf(last, /button "Create account"/)}`,
      '<<END>>',
    ].join('\n');
  }
  return 'A unexpected page\n<<END>>';
}

// script(messages) -> the reply text; the default is reply() above, which plays the signup form.
export function mockLLM({ msPerChunk = 25, chunk = 4, script = reply } = {}) {
  const calls = [];
  const srv = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const { messages, stop } = JSON.parse(body);
    calls.push({ at: Date.now(), messages });
    let text = script(messages);
    const cut = stop?.length ? text.indexOf(stop[0]) : -1;
    if (cut >= 0) text = text.slice(0, cut);                // honour the stop sequence like a real API
    res.writeHead(200, { 'content-type': 'text/event-stream', 'access-control-allow-origin': '*' });
    for (let i = 0; i < text.length; i += chunk) {
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text.slice(i, i + chunk) } }] })}\n\n`);
      await new Promise(r => setTimeout(r, msPerChunk));
    }
    res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 20 } })}\n\n`);
    res.end('data: [DONE]\n\n');
  });
  return new Promise(r => srv.listen(0, '127.0.0.1', () => r({ srv, calls, base: `http://127.0.0.1:${srv.address().port}/v1` })));
}
