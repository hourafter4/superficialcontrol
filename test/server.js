// Tiny static server for fixture pages, plus a stand-in model provider under /llm/ for the side panel's connection check, and files to download under /files/.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

// POST /llm/v1/chat/completions (OpenAI style, Authorization: Bearer good-key) and POST /llm/v1/messages (Anthropic style,
// x-api-key: good-key) answer 200; any other key is 401; the model "missing-model" is 404; "wants-completion-tokens" is 400 until the call
// says max_completion_tokens instead of max_tokens, as OpenAI's newer models do. Every request is kept in `calls`.
async function llm(req, res, calls) {
  let body = '';
  for await (const c of req) body += c;
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  const pathname = new URL(req.url, 'http://x').pathname, json = body ? JSON.parse(body) : {};
  calls.push({ method: req.method, path: pathname, headers: req.headers, body: json });
  const send = (status, out) => { res.writeHead(status, { ...cors, 'content-type': 'application/json' }); res.end(JSON.stringify(out)); };
  const key = req.headers['x-api-key'] || (req.headers.authorization || '').replace(/^Bearer /, '');
  if (key !== 'good-key') return send(401, { error: { message: 'Incorrect API key provided' } });
  if (json.model === 'missing-model') return send(404, { error: { message: 'The model `missing-model` does not exist' } });
  if (json.model === 'wants-completion-tokens' && 'max_tokens' in json) return send(400, { error: { message: "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead." } });
  send(200, pathname.endsWith('/messages') ? { content: [{ type: 'text', text: 'OK' }] } : { choices: [{ message: { content: 'OK' } }] });
}

// GET /files/<name>: report.csv is a small CSV; invoice says its own name (invoice-007.pdf) in Content-Disposition; slow.bin is 1000 bytes that take about 2.5 s to arrive;
// private.zip is refused (403) and anything else is not there (404).
function files(req, res) {
  const name = decodeURIComponent(new URL(req.url, 'http://x').pathname.slice('/files/'.length));
  if (name === 'report.csv') { res.writeHead(200, { 'content-type': 'text/csv' }); return res.end('name,qty\nwidget,3\n'); }
  if (name === 'invoice') { res.writeHead(200, { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="invoice-007.pdf"' }); return res.end('%PDF-1.4 invoice 007'); }
  if (name === 'slow.bin') {
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': 1000 });
    let n = 0;
    const t = setInterval(() => { res.write(Buffer.alloc(100, 65)); if (++n === 10) { clearInterval(t); res.end(); } }, 250);
    return void res.on('close', () => clearInterval(t));
  }
  res.writeHead(name === 'private.zip' ? 403 : 404, { 'content-type': 'text/plain' });
  res.end('no');
}

export function serve(port = 0) {
  const calls = [];
  const srv = http.createServer((req, res) => {
    if (req.url.startsWith('/llm/')) return llm(req, res, calls);
    if (req.url.startsWith('/files/')) return files(req, res);
    // GET /delay/<ms>[?n=<count>]: a JSON list of <count> items (3 unless said), after <ms> (a page that draws itself from data it asks for)
    if (req.url.startsWith('/delay/')) {
      const u = new URL(req.url, 'http://x'), ms = Number(u.pathname.slice('/delay/'.length)) || 0, n = Number(u.searchParams.get('n') ?? 3);
      const t = setTimeout(() => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(Array.from({ length: n }, (_, i) => `Item ${i + 1}`))); }, ms);
      return void res.on('close', () => clearTimeout(t));
    }
    if (req.url.startsWith('/redirect?to=')) { res.writeHead(302, { location: decodeURIComponent(req.url.slice('/redirect?to='.length)) }); return res.end(); }       // (a page that sends on to another)
    const f = path.join(dir, path.normalize(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'form.html');
    if (!f.startsWith(dir) || !fs.existsSync(f)) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': f.endsWith('.png') ? 'image/png' : 'text/html; charset=utf-8' });
    fs.createReadStream(f).pipe(res);
  });
  return new Promise(r => srv.listen(port, '127.0.0.1', () => r({ srv, base: `http://127.0.0.1:${srv.address().port}`, calls })));
}
