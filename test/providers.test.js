// The side panel's provider picker: what each provider needs, the check that runs before a model is saved, Sign in with
// OpenRouter, and the picker itself (a grid of providers, one card of steps for the one you choose, a row for what is connected).
// Nothing here may reach a real provider: the pure parts get a stub fetch, and the panel runs with every address off this
// machine refused and recorded; where a provider's own address matters the test answers it.
import os from 'node:os';
import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { PROVIDERS, byAddress, checkConnection, exchangeCode, openRouterAuthUrl, pkceChallenge, pkceVerifier, presetOf } from '../extension/providers.js';
import { streamText } from '../extension/agent.js';

const SC_HOME = `${os.tmpdir()}/sc-providers`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch, EXT_ID } = await import('./launch.js');
const { serve } = await import('./server.js');

// id, name, kind, wire format, address, where the user makes a key, suggested models: the research's values, in grid order.
const TABLE = [
  ['openrouter', 'OpenRouter', 'oauth', 'openai', 'https://openrouter.ai/api/v1', 'https://openrouter.ai/keys', ['deepseek/deepseek-v4.1-flash-1214', '~anthropic/claude-sonnet-latest', '~deepseek/deepseek-pro-latest']],
  ['opencode-go', 'OpenCode Go', 'key', 'openai', 'https://opencode.ai/inference/go/openai/v1', 'https://opencode.ai/console', ['deepseek-v4.1-flash', 'deepseek-v4-pro', 'glm-5.3', 'kimi-k3.1-pro']],
  ['opencode-zen', 'OpenCode Zen', 'key', 'openai', 'https://opencode.ai/inference/openai/v1', 'https://opencode.ai/console', ['deepseek-v4.1-flash', 'claude-sonnet-5-5', 'gpt-6.2-sol']],
  ['claude', 'Claude', 'key', 'anthropic', 'https://api.anthropic.com', 'https://platform.claude.com/keys/api-keys', ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5']],
  ['openai', 'ChatGPT models', 'key', 'openai', 'https://api.openai.com/v1', 'https://platform.openai.com/api-keys', ['gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-6-luna']],
  ['deepseek', 'DeepSeek', 'key', 'openai', 'https://api.deepseek.com', 'https://platform.deepseek.com/api_keys', ['deepseek-flash', 'deepseek-v4-pro']],
  ['gemini', 'Gemini', 'key', 'openai', 'https://generativelanguage.googleapis.com/v1beta/openai', 'https://aistudio.google.com/apikey', ['gemini-4-hydrogen', 'gemini-4-neon', 'gemini-4-carbon']],
  ['groq', 'Groq', 'key', 'openai', 'https://api.groq.com/openai/v1', 'https://console.groq.com/keys', ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile']],
  ['mistral', 'Mistral', 'key', 'openai', 'https://api.mistral.ai/v1', 'https://console.mistral.ai/api-keys', ['mistral-large-latest', 'mistral-small-latest']],
  ['xai', 'xAI', 'key', 'openai', 'https://api.x.ai/v1', 'https://console.x.ai/team/default/api-keys', ['grok-4.7', 'grok-4.6']],
  ['ollama', 'On this Mac', 'local', 'openai', 'http://localhost:11434/v1', '', ['gpt-oss:20b', 'qwen3.8', 'qwen4']],
  ['other', 'Other', 'custom', 'openai', '', '', []],
];
// The hints the brief gives; DeepSeek, Groq and Mistral were left to us.
const HINTS = ['Sign in, many models', 'Your OpenCode subscription', 'OpenCode credits', 'Anthropic', 'OpenAI', null, 'Google', null, null, 'Grok', 'Ollama', 'Any OpenAI-compatible or Anthropic URL'];

// ---------- the data and the checks (no browser) ----------
test('the provider table: twelve providers in the order of the grid, with the values from the research', () => {
  assert.deepEqual(PROVIDERS.map(p => [p.id, p.name, p.kind, p.provider, p.baseUrl, p.keyUrl, p.models]), TABLE);
  assert.ok(PROVIDERS.every(p => typeof p.hint === 'string' && p.hint && typeof p.keyHelp === 'string'), 'every provider has a hint, and keyHelp is a string');
  HINTS.forEach((h, i) => { if (h) assert.equal(PROVIDERS[i].hint, h); });
  const go = PROVIDERS.find(p => p.id === 'opencode-go'), zen = PROVIDERS.find(p => p.id === 'opencode-zen');
  assert.equal(go.keyHelp, 'Account › Personal API keys › Add API key. Pick the workspace with your Go subscription. For DeepSeek models, allow Global under Settings › Privacy › Regions.');
  assert.match(zen.keyHelp, /Personal API keys/);
  assert.doesNotMatch(zen.keyHelp, /Global/, 'the Global setting is a Go restriction');
});

test('which provider a saved model belongs to: the preset it was saved with, else the address it uses', () => {
  const go = 'https://opencode.ai/inference/go/openai/v1';
  assert.equal(presetOf({ preset: 'opencode-zen', provider: 'openai', baseUrl: go }), 'opencode-zen', 'what was chosen is not second-guessed');
  for (const baseUrl of [go, `${go}/`, 'HTTPS://OpenCode.ai/inference/go/openai/v1']) assert.equal(presetOf({ provider: 'openai', baseUrl }), 'opencode-go', baseUrl);
  assert.equal(presetOf({ preset: 'not-a-provider', provider: 'openai', baseUrl: go }), 'opencode-go', 'a preset nobody knows counts for nothing');
  assert.equal(presetOf({ provider: 'openai', baseUrl: 'https://openrouter.ai/api/v1' }), 'openrouter');
  assert.equal(presetOf({ provider: 'anthropic', baseUrl: '' }), 'claude', 'Anthropic with no address is the default address');
  assert.equal(presetOf({ provider: 'openai', baseUrl: 'http://localhost:11434/v1' }), 'ollama', 'what the old settings told people to type');
  assert.equal(presetOf({ provider: 'openai', baseUrl: 'http://127.0.0.1:9/v1' }), 'other');
  assert.equal(presetOf({ provider: 'openai', baseUrl: '' }), 'other');
  assert.equal(presetOf({ provider: 'anthropic', baseUrl: 'https://api.openai.com/v1' }), 'other', 'the wire format has to agree with the address');
  assert.equal(byAddress({ preset: 'other', provider: 'openai', baseUrl: go }), 'opencode-go', 'by address alone: the Go address typed under Other');
  assert.equal(byAddress({ preset: 'opencode-zen', provider: 'openai', baseUrl: 'http://127.0.0.1:9/v1' }), 'other');
});

test('pkceChallenge is the RFC 7636 example, and a verifier is 32 random bytes in base64url', async () => {
  // RFC 7636 appendix B gives the 32 octets, the verifier they make, and its challenge.
  const octets = [116, 24, 223, 180, 151, 153, 224, 37, 79, 250, 96, 125, 216, 173, 187, 186, 22, 212, 37, 77, 105, 214, 191, 240, 91, 88, 5, 88, 83, 132, 141, 121];
  const verifier = Buffer.from(octets).toString('base64url');
  assert.equal(verifier, 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk');
  assert.equal(await pkceChallenge(verifier), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  const v = pkceVerifier();
  assert.match(v, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(v, pkceVerifier());
});

test('OpenRouter sign-in addresses: with a callback, and the documented headless one without', () => {
  assert.equal(openRouterAuthUrl('CHAL', 'https://abc.chromiumapp.org/openrouter'),
    'https://openrouter.ai/auth?callback_url=https%3A%2F%2Fabc.chromiumapp.org%2Fopenrouter&code_challenge=CHAL&code_challenge_method=S256&key_label=Superficial%20Control');
  assert.equal(openRouterAuthUrl('CHAL'), 'https://openrouter.ai/auth?code_challenge=CHAL&code_challenge_method=S256&key_label=Superficial%20Control');
});

// A stub fetch that records what it was asked and answers with `reply`.
function stubFetch(reply) {
  const calls = [];
  const fetch = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return typeof reply === 'function' ? reply(url, init) : reply; };
  return { fetch, calls };
}
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const CHAT = { provider: 'openai', baseUrl: 'https://api.example.test/v1', apiKey: 'sk-test', model: 'm-1', preset: 'other' };

test('exchangeCode posts the code and the verifier, and returns the key', async () => {
  const { fetch, calls } = stubFetch(json(200, { key: 'sk-or-v1-abc', user_id: 'u1' }));
  assert.equal(await exchangeCode('code-123', 'verifier-xyz', { fetch }), 'sk-or-v1-abc');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://openrouter.ai/api/v1/auth/keys');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers['content-type'], 'application/json');
  assert.deepEqual(calls[0].body, { code: 'code-123', code_verifier: 'verifier-xyz', code_challenge_method: 'S256' });
});

test('exchangeCode refused: the error carries the status and what OpenRouter said', async () => {
  const { fetch } = stubFetch(json(403, { error: { message: 'Invalid code or code_verifier' } }));
  await assert.rejects(exchangeCode('c', 'v', { fetch }), e => e.status === 403 && /Invalid code or code_verifier/.test(e.message));
  await assert.rejects(exchangeCode('c', 'v', { fetch: async () => { throw new TypeError('Failed to fetch'); } }), e => e.status === undefined && /Failed to fetch/.test(e.message));
});

test('exchangeCode gives up after the timeout too, and says so in plain words', async () => {
  await assert.rejects(exchangeCode('c', 'v', { fetch: () => new Promise(() => {}), timeoutMs: 40 }), e => e.status === undefined && /too long/.test(e.message));
});

test('checkConnection, OpenAI-compatible: one small chat call, then ok', async () => {
  const { fetch, calls } = stubFetch(() => json(200, { choices: [{ message: { content: 'OK' } }] }));
  assert.deepEqual(await checkConnection({ ...CHAT, baseUrl: 'https://api.example.test/v1/' }, { fetch }), { ok: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.example.test/v1/chat/completions', 'the trailing slash is not doubled');
  assert.equal(calls[0].init.method, 'POST');
  assert.deepEqual(calls[0].init.headers, { 'content-type': 'application/json', authorization: 'Bearer sk-test' });
  assert.deepEqual(calls[0].body, { model: 'm-1', messages: [{ role: 'user', content: 'Reply with OK' }], max_tokens: 5, stream: false, stop: ['<<END>>'], temperature: 0 });
  assert.ok(calls[0].init.signal instanceof AbortSignal, 'the call can be cut off');

  await checkConnection({ ...CHAT, apiKey: '' }, { fetch });
  assert.equal('authorization' in calls[1].init.headers, false, 'no key, no Authorization header (a model on this computer)');
});

test('checkConnection sorts an answer: key, model, or an error of some other kind; only no answer at all is "network"', async () => {
  const check = async (reply, cfg = CHAT) => checkConnection(cfg, { fetch: stubFetch(reply).fetch });
  for (const status of [401, 403]) assert.deepEqual(await check(json(status, { error: { message: 'Incorrect API key provided' } })), { ok: false, reason: 'key', message: 'Incorrect API key provided' });
  assert.deepEqual(await check(json(404, { error: { message: 'The model `x` does not exist' } })), { ok: false, reason: 'model', message: 'The model `x` does not exist' });
  assert.equal((await check(json(400, { error: { message: 'foo/bar is not a valid model ID', code: 400 } }))).reason, 'model', 'OpenRouter answers 400 for an unknown model');
  assert.equal((await check(json(400, { error: { message: 'Model Not Exist' } }))).reason, 'model', 'so does DeepSeek');
  assert.equal((await check(json(400, { error: { message: "Model nope isn't included in OpenCode Go. See the models it includes at https://opencode.ai/console/go." } }))).reason, 'model', 'OpenCode Go answers 400 for a model outside the plan');
  assert.equal((await check(json(400, { error: { message: "Unsupported parameter: 'max_tokens' is not supported with this model." } }))).reason, 'error', 'a rejected parameter is not a missing model, and not a missing connection either');
  assert.equal((await check(json(404, { type: 'error', error: { type: 'not_found_error', message: 'model: claude-x' } }), { ...CHAT, provider: 'anthropic' })).reason, 'model');
  for (const status of [402, 429, 500, 502]) assert.equal((await check(json(status, { error: { message: 'busy' } }))).reason, 'error', `${status} is an answer, so it is never "could not reach"`);
  const gemini = await check(json(400, [{ error: { code: 400, message: 'API key not valid. Please pass a valid API key.' } }]));
  assert.deepEqual(gemini, { ok: false, reason: 'key', message: 'API key not valid. Please pass a valid API key.' }, "Gemini refuses a key with a 400, in a list");
  assert.deepEqual(await check(json(400, { code: 'Client specified an invalid argument', error: 'Incorrect API key provided: xai-***.' })),
    { ok: false, reason: 'key', message: 'Incorrect API key provided: xai-***.' }, 'xAI too, with the message as a string');
  assert.deepEqual(await check(new Response('Bad gateway', { status: 502 })), { ok: false, reason: 'error', message: 'Bad gateway' });
  assert.deepEqual(await check(new Response('<html><body>502</body></html>', { status: 502 })), { ok: false, reason: 'error', message: '' }, 'an error page is not a message');
  assert.deepEqual(await checkConnection(CHAT, { fetch: async () => { throw new TypeError('Failed to fetch'); } }), { ok: false, reason: 'network', message: 'Failed to fetch' });
});

const NEWER = "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.";
test('checkConnection: the ChatGPT models ask for max_completion_tokens at once, and any address that asks for it gets one more try', async () => {
  const ASK = [{ role: 'user', content: 'Reply with OK' }];
  const a = stubFetch(() => json(200, { choices: [{ message: { content: 'OK' } }] }));
  assert.deepEqual(await checkConnection({ ...CHAT, baseUrl: 'https://api.openai.com/v1', preset: 'openai' }, { fetch: a.fetch }), { ok: true });
  assert.equal(a.calls.length, 1);
  assert.deepEqual(a.calls[0].body, { model: 'm-1', messages: ASK, max_completion_tokens: 5, stream: false }, 'newer models refuse max_tokens');

  const b = stubFetch((url, init) => 'max_tokens' in JSON.parse(init.body) ? json(400, { error: { message: NEWER } }) : json(200, {}));
  assert.deepEqual(await checkConnection(CHAT, { fetch: b.fetch }), { ok: true }, 'refused for max_tokens, then asked the other way');
  assert.deepEqual(b.calls.map(c => Object.keys(c.body).filter(k => /tokens/.test(k))), [['max_tokens'], ['max_completion_tokens']]);
  assert.equal(b.calls[1].body.max_completion_tokens, 5);

  const c = stubFetch(() => json(400, { error: { message: 'Bad request' } }));
  assert.equal((await checkConnection(CHAT, { fetch: c.fetch })).reason, 'error');
  assert.equal(c.calls.length, 1, 'a refusal that does not name it is not retried');
  const d = stubFetch(() => json(400, { error: { message: NEWER } }));
  const r = await checkConnection(CHAT, { fetch: d.fetch });
  assert.equal(d.calls.length, 2, 'one more try, not a loop');
  assert.equal(r.reason, 'error');
  assert.equal(r.message, NEWER.length > 120 ? `${NEWER.slice(0, 119)}…` : NEWER);
});

test("checkConnection trims the server's message to 120 characters", async () => {
  const r = await checkConnection(CHAT, { fetch: stubFetch(json(401, { error: { message: `Incorrect API key provided: ${'x'.repeat(300)}` } })).fetch });
  assert.equal(r.message.length, 120);
  assert.ok(r.message.startsWith('Incorrect API key provided: xxx') && r.message.endsWith('…'));
});

test('checkConnection gives up after the timeout, even for a fetch that ignores its signal', async () => {
  const t0 = Date.now();
  const r = await checkConnection(CHAT, { fetch: () => new Promise(() => {}), timeoutMs: 40 });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'network');
  assert.equal(r.timeout, true, 'so the panel can tell a slow model from an absent one');
  assert.match(r.message, /too long/);
  assert.ok(Date.now() - t0 < 1000);
});

test('a timeout reads as a timeout also when the fetch honours its signal and rejects with an AbortError of its own', async () => {
  const honest = (url, { signal }) => new Promise((_, no) => signal.addEventListener('abort', () => no(new DOMException('This operation was aborted', 'AbortError'))));
  const r = await checkConnection(CHAT, { fetch: honest, timeoutMs: 40 });
  assert.deepEqual(r, { ok: false, reason: 'network', message: 'It took too long to answer.', timeout: true });
  await assert.rejects(exchangeCode('c', 'v', { fetch: honest, timeoutMs: 40 }), e => e.status === undefined && /too long/.test(e.message));
});

test('checkConnection, Anthropic: the native path and the headers the agent sends', async () => {
  const { fetch, calls } = stubFetch(() => json(200, { content: [{ type: 'text', text: 'OK' }] }));
  const cfg = { provider: 'anthropic', baseUrl: '', apiKey: 'sk-ant-test', model: 'claude-sonnet-5-5', preset: 'claude' };
  assert.deepEqual(await checkConnection(cfg, { fetch }), { ok: true });
  assert.equal(calls[0].url, 'https://api.anthropic.com/v1/messages');
  assert.deepEqual(calls[0].init.headers, {
    'content-type': 'application/json', 'x-api-key': 'sk-ant-test', 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true',
  });
  assert.deepEqual(calls[0].body, { model: 'claude-sonnet-5-5', max_tokens: 5, messages: [{ role: 'user', content: 'Reply with OK' }], stop_sequences: ['<<END>>'] });
  await checkConnection({ ...cfg, baseUrl: 'http://127.0.0.1:1234' }, { fetch });
  assert.equal(calls[1].url, 'http://127.0.0.1:1234/v1/messages');
});

test('checkConnection adds x-opencode-session for OpenCode Go only', async () => {
  const { fetch, calls } = stubFetch(() => json(200, {}));
  const go = { ...CHAT, baseUrl: 'https://opencode.ai/inference/go/openai/v1', preset: 'opencode-go' };
  await checkConnection(go, { fetch });
  assert.match(calls[0].init.headers['x-opencode-session'], /^ses_[0-9a-f]+$/);
  await checkConnection({ ...go, session: 'ses_chat1' }, { fetch });
  assert.equal(calls[1].init.headers['x-opencode-session'], 'ses_chat1');
  await checkConnection({ ...go, preset: 'opencode-zen' }, { fetch });
  assert.equal('x-opencode-session' in calls[2].init.headers, false);
});

// ---------- the agent's headers (a real local server records what arrives) ----------
async function capture() {
  const seen = [];
  const srv = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => { seen.push(req.headers); res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end('data: {"choices":[{"delta":{"content":"A ok"}}]}\n\ndata: [DONE]\n\n'); });
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return { seen, srv, base: `http://127.0.0.1:${srv.address().port}` };
}
const drain = async gen => { for await (const _ of gen) { /* the text itself does not matter here */ } };

test('agent.js sends x-opencode-session for OpenCode Go: the chat\'s id when it has one, one steady id otherwise, nothing for other presets', async t => {
  const cap = await capture();
  t.after(() => cap.srv.close());
  const run = cfg => drain(streamText({ provider: 'openai', baseUrl: cap.base, apiKey: 'k', model: 'm', ...cfg }, 'sys', [{ role: 'user', content: 'hi' }], undefined, {}));
  await run({ preset: 'opencode-go', session: 'ses_chat1' });
  await run({ preset: 'opencode-go', session: 'ses_chat1' });
  await run({ preset: 'opencode-go', session: 'ses_chat2' });
  assert.deepEqual(cap.seen.map(h => h['x-opencode-session']), ['ses_chat1', 'ses_chat1', 'ses_chat2']);
  cap.seen.length = 0;
  await run({ preset: 'opencode-go' });
  await run({ preset: 'opencode-go' });
  assert.match(cap.seen[0]['x-opencode-session'], /^ses_[0-9a-f]+$/);
  assert.equal(cap.seen[0]['x-opencode-session'], cap.seen[1]['x-opencode-session'], 'without a chat id the id is still stable');
  cap.seen.length = 0;
  for (const preset of [undefined, 'opencode-zen', 'openrouter', 'other']) await run({ preset, session: 'ses_chat1' });
  assert.ok(cap.seen.every(h => !('x-opencode-session' in h)), 'only OpenCode Go asks for it');
});

test('the check sends the same Anthropic headers the agent does', async t => {
  const cap = await capture();
  t.after(() => cap.srv.close());
  const cfg = { provider: 'anthropic', baseUrl: cap.base, apiKey: 'sk-ant-test', model: 'claude-sonnet-5-5', preset: 'claude' };
  await drain(streamText(cfg, 'sys', [{ role: 'user', content: 'hi' }], undefined, {}));
  assert.deepEqual(await checkConnection(cfg), { ok: true });
  const pick = h => ({ type: h['content-type'], key: h['x-api-key'], version: h['anthropic-version'], browser: h['anthropic-dangerous-direct-browser-access'] });
  assert.deepEqual(pick(cap.seen[1]), pick(cap.seen[0]));
  assert.equal(pick(cap.seen[1]).key, 'sk-ant-test');
});

test('the check sends the temperature and stop parameters that a run sends, so it does not pass where a run is refused', async t => {
  let sent;
  t.mock.method(globalThis, 'fetch', async (url, init) => { sent = JSON.parse(init.body); return new Response('data: [DONE]\n\n', { status: 200 }); });
  const pick = body => Object.fromEntries(Object.entries(body).filter(([k]) => ['temperature', 'stop', 'stop_sequences'].includes(k)));
  for (const cfg of [{ ...CHAT, provider: 'anthropic', preset: 'claude' }, { ...CHAT, preset: 'openai' }, CHAT]) {
    await drain(streamText(cfg, 'sys', [{ role: 'user', content: 'hi' }], undefined, {}));
    const run = pick(sent);
    await checkConnection(cfg);
    assert.deepEqual(pick(sent), run, `${cfg.provider}, ${cfg.preset}`);
  }
});

// ---------- the picker, in the side panel ----------
let ctx, sw, srv, base, stub;
const outside = [];                                          // every address off this machine the panel tried, none of them answered
before(async () => {
  ({ srv, base, calls: stub } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/providers' }));
  await ctx.route(u => !/^(chrome-extension:|http:\/\/(127\.0\.0\.1|localhost)[:/])/.test(u.href), route => { outside.push(route.request().url()); route.abort('blockedbyclient'); });
});
after(async () => { await ctx?.close(); srv?.close(); });

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
const GO = { provider: 'openai', baseUrl: 'https://opencode.ai/inference/go/openai/v1', apiKey: 'oc_sk_saved', model: 'deepseek-v4.1-flash', preset: 'opencode-go' };
const GO_CHAT = 'https://opencode.ai/inference/go/openai/v1/chat/completions';
const OTHER = { provider: 'openai', baseUrl: 'http://127.0.0.1:9/v1', apiKey: 'sk-saved', model: 'saved-model' };   // saved before the picker: no preset
const KEYS = ['provider', 'baseUrl', 'apiKey', 'model', 'preset'];

// A fresh panel at 360x720 on the Agents view, with exactly `seed` saved (and agents allowed to act: some tests run one).
async function openPanel(t, seed = {}, query = '') {
  await sw.evaluate(s => chrome.storage.local.clear().then(() => chrome.storage.local.set(s)), { permMode: 'act', ...seed });
  const page = await ctx.newPage();
  t.after(() => page.close());
  await page.setViewportSize({ width: 360, height: 720 });
  await page.addInitScript(() => { try { localStorage.removeItem('view'); } catch { /* none */ } });
  await page.goto(`chrome-extension://${EXT_ID}/sidepanel.html${query}`);
  await page.waitForFunction(() => document.getElementById('modelTag').textContent !== '');
  return page;
}
// Answer a provider's address for the length of one test.
async function answer(t, url, handler) { await ctx.route(url, handler); t.after(() => ctx.unroute(url, handler)); }
const reply = (status, body, calls) => route => {
  const r = route.request();
  if (r.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
  calls?.push({ url: r.url(), headers: r.headers(), body: r.postData() ? JSON.parse(r.postData()) : null });
  route.fulfill({ status, contentType: 'application/json', headers: CORS, body: JSON.stringify(body) });
};
const OK = { choices: [{ message: { content: 'OK' } }] };
const saved = () => sw.evaluate(keys => chrome.storage.local.get(keys), KEYS);
const stubTabs = page => page.evaluate(() => { window.__opened = []; chrome.tabs.create = async o => { window.__opened.push(o); return {}; }; });
const opened = page => page.evaluate(() => window.__opened);
const focused = page => page.evaluate(() => document.activeElement.id);
const pick = (page, id) => page.click(`#picks [data-provider=${id}]`);
const stepTitles = page => page.locator('#steps > li:visible .stitle').allInnerTexts();
const msg = page => page.innerText('#connectMsg');
const numbered = page => page.evaluate(() => getComputedStyle(document.querySelector('#steps > li:not([hidden])'), '::before').display !== 'none');
// How tall each visible control is, keyed by its selector and position.
const heights = (page, sels) => page.evaluate(list => Object.fromEntries(list.flatMap(s => [...document.querySelectorAll(s)].filter(e => e.offsetParent).map((e, i) => [`${s}#${i}`, e.getBoundingClientRect().height]))), sels);

test('nothing connected: a grid of twelve providers, two to a row, each at least 44 px tall, name and one short hint', async t => {
  const page = await openPanel(t);
  await page.click('#gear');
  assert.equal(await page.locator('#picks').isVisible(), true);
  assert.equal(await page.locator('#card').isVisible(), false);
  assert.equal(await page.locator('#current').isVisible(), false);
  assert.equal(await page.innerText('#modelLabel'), 'Model');
  assert.deepEqual(await page.locator('#picks .pick .name').allInnerTexts(), TABLE.map(r => r[1]));
  const hints = await page.locator('#picks .pick .about').allInnerTexts();
  HINTS.forEach((h, i) => { if (h) assert.equal(hints[i], h); });
  assert.ok(hints.every(h => h && h.length <= 40), `one short hint each: ${hints}`);
  assert.deepEqual(await page.locator('#picks .pick').evaluateAll(els => els.map(e => e.dataset.provider)), TABLE.map(r => r[0]));
  const boxes = await page.locator('#picks .pick').evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x), h: r.height }; }));
  assert.equal(new Set(boxes.map(b => b.x)).size, 2, 'two columns');
  assert.ok(boxes.every(b => b.h >= 44), `every button is at least 44 px tall: ${boxes.map(b => b.h)}`);
  assert.equal(await page.evaluate(() => document.getElementById('settings').scrollWidth <= document.getElementById('settings').clientWidth), true, 'nothing scrolls sideways');
});

test('Add a model key opens the settings on the grid with the first provider ready for the keyboard', async t => {
  const page = await openPanel(t);
  await page.click('#viewAsk');
  await page.click('#addModel');
  assert.equal(await page.locator('#picks').isVisible(), true);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.provider), 'openrouter');
});

test('OpenCode Go: its card has the three steps of a key, the console link, the help, and DeepSeek V4.1 Flash ready', async t => {
  const page = await openPanel(t);
  await stubTabs(page);
  await page.click('#gear');
  await pick(page, 'opencode-go');
  assert.equal(await page.locator('#picks').isVisible(), false, 'the card replaces the grid');
  assert.equal(await page.locator('#card').isVisible(), true);
  assert.equal(await page.innerText('#back'), 'Providers');
  assert.equal(await page.innerText('#cardName'), 'OpenCode Go');
  assert.equal(await focused(page), 'apiKey', 'the key field is ready for the paste');
  assert.deepEqual(await stepTitles(page), ['Create a key', 'Paste the key', 'Pick a model']);
  assert.equal(await numbered(page), true, 'the steps carry numbers');

  const help = await page.innerText('#keyHelp');
  assert.match(help, /Account › Personal API keys › Add API key\. Pick the workspace with your Go subscription\./);
  assert.match(help, /For DeepSeek models, allow Global under Settings › Privacy › Regions\./);
  await page.getByRole('button', { name: 'Open OpenCode Go keys page' }).click();
  assert.deepEqual(await opened(page), [{ url: 'https://opencode.ai/console' }], 'a new tab on the console, not a navigation of the panel');

  assert.equal(await page.getAttribute('#apiKey', 'type'), 'password');
  assert.equal(await page.locator('#reveal').isVisible(), true);
  assert.equal(await page.inputValue('#modelPick'), 'deepseek-v4.1-flash', 'the first suggestion is preselected');
  assert.deepEqual(await page.locator('#modelPick option').evaluateAll(os => os.map(o => [o.value, o.textContent])),
    [['deepseek-v4.1-flash', 'deepseek-v4.1-flash'], ['deepseek-v4-pro', 'deepseek-v4-pro'], ['glm-5.3', 'glm-5.3'], ['kimi-k3.1-pro', 'kimi-k3.1-pro'], ['', 'Other…']]);
  assert.equal(await page.locator('#model').isVisible(), false);
  assert.equal(await page.locator('#provider').isVisible(), false, 'no address to fill in');

  await page.selectOption('#modelPick', { label: 'Other…' });         // a model that is not suggested is typed
  assert.equal(await page.locator('#model').isVisible(), true);
  assert.equal(await focused(page), 'model');
  await page.fill('#model', 'minimax-m3');
  await page.selectOption('#modelPick', 'glm-5.3');
  assert.equal(await page.locator('#model').isVisible(), false);
  assert.equal(await page.inputValue('#model'), 'glm-5.3', 'the model field always holds the model that will be saved');

  assert.equal(await page.innerText('#connectModel'), 'Connect');
  assert.equal(await page.locator('#viaKey').isVisible(), false, 'only OpenRouter can sign in');
  assert.equal(await page.locator('#saveAnyway').isVisible(), false, 'nothing has failed yet');
  assert.deepEqual(outside, [], 'nothing left this machine');
});

test('back goes to the grid with that provider focused; closing the settings starts over from the grid', async t => {
  const page = await openPanel(t);
  await page.click('#gear');
  await pick(page, 'claude');
  await page.click('#back');
  assert.equal(await page.locator('#picks').isVisible(), true);
  assert.equal(await page.locator('#card').isVisible(), false);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.provider), 'claude');
  await pick(page, 'groq');
  await page.fill('#apiKey', 'typed-and-not-connected');
  await page.keyboard.press('Escape');
  await page.click('#gear');
  assert.equal(await page.locator('#picks').isVisible(), true, 'the card did not outlive the settings');
  await pick(page, 'groq');
  assert.equal(await page.inputValue('#apiKey'), '', 'and what was typed in it is gone');
});

test('Other shows the raw fields, filled from what is saved, and no steps of a key', async t => {
  const page = await openPanel(t, { provider: 'anthropic', baseUrl: 'https://typed.example', apiKey: 'sk-saved', model: 'saved-model', preset: 'other' });
  await page.click('#gear');
  await page.click('#change');
  await pick(page, 'other');
  assert.equal(await page.innerText('#cardName'), 'Other');
  for (const [label, id] of [['Provider', 'provider'], ['Base URL', 'baseUrl'], ['API key', 'apiKey'], ['Model', 'model']]) {
    assert.equal(await page.getByLabel(label, { exact: true }).getAttribute('id'), id, `${label} is a labelled field`);
    assert.equal(await page.locator(`#${id}`).isVisible(), true);
  }
  assert.deepEqual(await page.evaluate(() => ['provider', 'baseUrl', 'apiKey', 'model'].map(id => document.getElementById(id).value)), ['anthropic', 'https://typed.example', 'sk-saved', 'saved-model']);
  assert.equal(await page.getAttribute('#apiKey', 'type'), 'password');
  assert.equal(await page.locator('#keyPage').isVisible(), false);
  assert.equal(await page.locator('#modelPick').isVisible(), false);
  assert.equal(await page.getAttribute('#baseUrl', 'placeholder'), 'https://api.anthropic.com');
  await page.selectOption('#provider', 'openai');
  assert.equal(await page.getAttribute('#baseUrl', 'placeholder'), 'https://openrouter.ai/api/v1', 'the hint follows the provider, as it always did');
  assert.equal(await numbered(page), false, 'plain fields carry no numbers');
});

test('Connect checks first, then saves the model and shows "<Name> over <model>" with a Change button', async t => {
  const page = await openPanel(t);
  await page.click('#gear');
  await pick(page, 'other');
  stub.length = 0;
  await page.fill('#baseUrl', `${base}/llm/v1`);
  await page.fill('#apiKey', 'good-key');
  await page.fill('#model', 'stub-model');
  await page.click('#connectModel');
  await page.locator('#current').waitFor();
  assert.equal(stub.length, 1, 'one check call');
  assert.equal(stub[0].path, '/llm/v1/chat/completions');
  assert.equal(stub[0].headers.authorization, 'Bearer good-key');
  assert.deepEqual(stub[0].body, { model: 'stub-model', messages: [{ role: 'user', content: 'Reply with OK' }], max_tokens: 5, stream: false, stop: ['<<END>>'], temperature: 0 });
  assert.deepEqual(await saved(), { provider: 'openai', baseUrl: `${base}/llm/v1`, apiKey: 'good-key', model: 'stub-model', preset: 'other' });
  assert.equal(await page.innerText('#currentText'), 'Other\nstub-model');
  assert.equal(await page.locator('#card').isVisible(), false, 'the section collapsed to the row');
  assert.equal(await page.locator('#picks').isVisible(), false);
  assert.equal(await page.innerText('#change'), 'Change');
  assert.equal(await focused(page), 'change', 'focus did not fall off the button that went away');
  assert.equal(await page.textContent('#modelTag'), 'stub-model', 'the Ask view uses it at once');
  assert.equal(await page.locator('#modelHint').isVisible(), false);

  await page.click('#change');                               // Change: the grid again, the connected provider ready
  assert.equal(await page.locator('#picks').isVisible(), true);
  assert.equal(await page.locator('#current').isVisible(), false);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.provider), 'other');
  await page.keyboard.press('Escape');                       // closing without choosing leaves what is connected
  await page.click('#gear');
  assert.equal(await page.innerText('#currentText'), 'Other\nstub-model');
  assert.deepEqual(await saved(), { provider: 'openai', baseUrl: `${base}/llm/v1`, apiKey: 'good-key', model: 'stub-model', preset: 'other' });
});

test('a refused key says so, keeps what was saved, offers Save anyway, and editing takes the message away', async t => {
  const page = await openPanel(t, OTHER);
  await page.click('#gear');
  assert.equal(await page.innerText('#currentText'), 'Other\nsaved-model');
  await page.click('#change');
  await pick(page, 'other');
  assert.equal(await page.inputValue('#apiKey'), 'sk-saved', 'coming back to the connected provider starts from what is saved');
  await page.fill('#baseUrl', `${base}/llm/v1`);
  await page.fill('#apiKey', 'bad-key');
  await page.fill('#model', 'stub-model');
  await page.click('#connectModel');
  await page.locator('#connectMsg').waitFor();
  assert.equal(await msg(page), 'The key was refused. Check it and try again. Incorrect API key provided');
  assert.equal(await focused(page), 'connectModel', 'the focus came back to the button that was pressed; it did not fall to the page');
  assert.deepEqual(await saved(), { ...OTHER }, 'the config that was saved is still the one in storage');
  assert.equal(await page.locator('#card').isVisible(), true, 'the card stays for another try');
  assert.equal(await page.innerText('#connectModel'), 'Connect');
  assert.equal(await page.locator('#connectModel').isEnabled(), true);
  assert.equal(await page.locator('#saveAnyway').isVisible(), true);
  assert.ok((await page.locator('#saveAnyway').boundingBox()).height >= 44);

  await page.fill('#apiKey', 'bad-key-2');
  assert.equal(await page.locator('#connectMsg').isVisible(), false, 'a stale message goes when the card is edited');
  assert.equal(await page.locator('#saveAnyway').isVisible(), false);
  await page.click('#connectModel');
  await page.locator('#saveAnyway').waitFor();
  await page.click('#saveAnyway');                           // the user knows better: no check
  await page.locator('#current').waitFor();
  assert.deepEqual(await saved(), { provider: 'openai', baseUrl: `${base}/llm/v1`, apiKey: 'bad-key-2', model: 'stub-model', preset: 'other' });
  assert.equal(await page.innerText('#currentText'), 'Other\nstub-model');
});

test('an unknown model, and no connection, each say so in a plain line with the provider\'s name', async t => {
  const page = await openPanel(t, OTHER);
  const calls = [];
  await answer(t, GO_CHAT, reply(404, { error: { message: 'Model not found' } }, calls));
  await page.click('#gear');
  await page.click('#change');
  await pick(page, 'opencode-go');
  await page.fill('#apiKey', 'oc_sk_test');
  await page.click('#connectModel');
  await page.locator('#connectMsg').waitFor();
  assert.equal(await msg(page), "That model isn't available on OpenCode Go. Pick another. Model not found");
  assert.equal(await focused(page), 'connectModel');
  assert.deepEqual(await saved(), { ...OTHER });

  await answer(t, GO_CHAT, route => route.abort('connectionrefused'));          // the same address, now unreachable: the later route wins
  await page.keyboard.press('Enter');                                           // from the keyboard: Connect had the focus again, so Enter presses it
  await page.waitForFunction(() => /Couldn't reach/.test(document.getElementById('connectMsg').textContent));
  assert.equal(await msg(page), "Couldn't reach OpenCode Go. Failed to fetch");
  assert.equal(await focused(page), 'connectModel', 'and after that failure too');
  assert.deepEqual(await saved(), { ...OTHER });
  assert.equal(calls.length, 1);
});

test('OpenCode Go: Connect sends the key and a session id, saves the preset, and Enter in the key field is Connect', async t => {
  const calls = [];
  await answer(t, GO_CHAT, reply(200, OK, calls));
  const page = await openPanel(t);
  await page.click('#gear');
  await pick(page, 'opencode-go');
  await page.fill('#apiKey', 'oc_sk_test');
  await page.keyboard.press('Enter');
  await page.locator('#current').waitFor();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers.authorization, 'Bearer oc_sk_test');
  assert.match(calls[0].headers['x-opencode-session'], /^ses_[0-9a-f]+$/);
  assert.equal(calls[0].body.model, 'deepseek-v4.1-flash');
  assert.deepEqual(await saved(), { ...GO, apiKey: 'oc_sk_test' });
  assert.equal(await page.innerText('#currentText'), 'OpenCode Go\ndeepseek-v4.1-flash');
});

test('Connect with a step missing says which, under the button, and checks nothing', async t => {
  const page = await openPanel(t);
  await page.click('#gear');
  await pick(page, 'opencode-go');
  stub.length = 0;
  await page.click('#connectModel');
  assert.equal(await msg(page), 'Paste the key first.');
  assert.equal(await focused(page), 'apiKey');
  await page.fill('#apiKey', 'oc_sk_test');
  await page.selectOption('#modelPick', { label: 'Other…' });
  await page.click('#connectModel');
  assert.equal(await msg(page), 'Add a model first.');
  assert.equal(await focused(page), 'model');
  assert.equal(await page.locator('#saveAnyway').isVisible(), false, 'nothing failed: it was not tried');
  await page.click('#back');
  await pick(page, 'other');
  await page.fill('#baseUrl', 'localhost:11434/v1');          // the same check as ever for an address
  await page.fill('#model', 'm');
  await page.click('#connectModel');
  assert.equal(await page.locator('#baseErr').isVisible(), true);
  assert.equal(await page.innerText('#baseErr'), 'Base URL must start with http:// or https://');
  assert.equal(await page.getAttribute('#baseUrl', 'aria-invalid'), 'true');
  assert.equal(await focused(page), 'baseUrl');
  assert.deepEqual(await saved(), {});
  assert.deepEqual(outside, [], 'nothing left this machine');
});

test('a model saved before the picker shows under the name of its provider', async t => {
  let page = await openPanel(t, { provider: 'openai', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'sk-or-v1-x', model: 'google/gemini-3.6-flash' });
  await page.click('#gear');
  assert.equal(await page.innerText('#currentText'), 'OpenRouter\ngoogle/gemini-3.6-flash');
  page = await openPanel(t, { provider: 'anthropic', baseUrl: '', apiKey: 'sk-ant-x', model: 'claude-sonnet-5-5' });
  await page.click('#gear');
  assert.equal(await page.innerText('#currentText'), 'Claude\nclaude-sonnet-5-5');
  page = await openPanel(t, OTHER);
  await page.click('#gear');
  assert.equal(await page.innerText('#currentText'), 'Other\nsaved-model');
});

test('Change to the connected provider starts from its key and model; the model that is not suggested is shown as typed', async t => {
  const page = await openPanel(t, { ...GO, model: 'minimax-m3' });
  await page.click('#gear');
  await page.click('#change');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.provider), 'opencode-go');
  await pick(page, 'opencode-go');
  assert.equal(await page.inputValue('#apiKey'), 'oc_sk_saved');
  assert.equal(await page.inputValue('#modelPick'), '', 'Other…');
  assert.equal(await page.inputValue('#model'), 'minimax-m3');
  assert.equal(await page.locator('#model').isVisible(), true);
  await page.click('#back');
  await pick(page, 'claude');
  assert.equal(await page.inputValue('#apiKey'), '', 'another provider does not get that key');
  assert.equal(await page.inputValue('#modelPick'), 'claude-sonnet-5-5');
});

test('On this Mac: the command to start Ollama with a Copy button, no key, a model to pick', async t => {
  const calls = [];
  await answer(t, 'http://localhost:11434/v1/chat/completions', reply(200, OK, calls));
  const page = await openPanel(t);
  await page.click('#gear');
  await pick(page, 'ollama');
  assert.deepEqual(await stepTitles(page), ['Start Ollama so the browser can reach it', 'Pick a model']);
  assert.equal(await page.innerText('#ollamaCmd'), 'OLLAMA_ORIGINS=chrome-extension://* ollama serve');
  assert.equal(await page.locator('#apiKey').isVisible(), false);
  assert.equal(await page.locator('#keyPage').isVisible(), false);
  assert.deepEqual(await page.locator('#modelPick option').evaluateAll(os => os.map(o => o.value)), ['gpt-oss:20b', 'qwen3.8', 'qwen4', '']);
  await page.evaluate(() => { window.copied = []; navigator.clipboard.writeText = async text => { window.copied.push(text); }; });
  await page.click('#ollamaCopy');
  assert.deepEqual(await page.evaluate(() => window.copied), ['OLLAMA_ORIGINS=chrome-extension://* ollama serve']);
  await page.locator('#ollamaCopy', { hasText: 'Copied' }).waitFor();
  await page.click('#connectModel');
  await page.locator('#current').waitFor();
  assert.equal('authorization' in calls[0].headers, false, 'no key to send');
  assert.deepEqual(await saved(), { provider: 'openai', baseUrl: 'http://localhost:11434/v1', apiKey: '', model: 'gpt-oss:20b', preset: 'ollama' });
  assert.equal(await page.innerText('#currentText'), 'On this Mac\ngpt-oss:20b');
});

test('Claude is checked on the native path with the key in x-api-key', async t => {
  const calls = [];
  await answer(t, 'https://api.anthropic.com/v1/messages', reply(200, { content: [{ type: 'text', text: 'OK' }] }, calls));
  const page = await openPanel(t);
  await page.click('#gear');
  await pick(page, 'claude');
  await page.fill('#apiKey', 'sk-ant-test');
  await page.click('#connectModel');
  await page.locator('#current').waitFor();
  assert.equal(calls[0].headers['x-api-key'], 'sk-ant-test');
  assert.equal(calls[0].headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.deepEqual(calls[0].body, { model: 'claude-sonnet-5-5', max_tokens: 5, messages: [{ role: 'user', content: 'Reply with OK' }], stop_sequences: ['<<END>>'] });
  assert.deepEqual(await saved(), { provider: 'anthropic', baseUrl: 'https://api.anthropic.com', apiKey: 'sk-ant-test', model: 'claude-sonnet-5-5', preset: 'claude' });
});

test('Other with Anthropic and no address is checked at api.anthropic.com, saved with the address left empty, and counted as Claude', async t => {
  const calls = [];
  await answer(t, 'https://api.anthropic.com/v1/messages', reply(200, { content: [{ type: 'text', text: 'OK' }] }, calls));
  const page = await openPanel(t);
  await page.click('#gear');
  await pick(page, 'other');
  await page.selectOption('#provider', 'anthropic');
  await page.fill('#apiKey', 'sk-ant-x');
  await page.fill('#model', 'claude-x');
  await page.click('#connectModel');
  await page.locator('#current').waitFor();
  assert.equal(calls.length, 1);
  assert.deepEqual(await saved(), { provider: 'anthropic', baseUrl: '', apiKey: 'sk-ant-x', model: 'claude-x', preset: 'claude' });
  assert.equal(await page.innerText('#currentText'), 'Claude\nclaude-x');
});

// ---------- Sign in with OpenRouter ----------
const OR_KEYS = 'https://openrouter.ai/api/v1/auth/keys', OR_CHAT = 'https://openrouter.ai/api/v1/chat/completions';
// What chrome.identity.launchWebAuthFlow does in these tests: record the call, then give the code back (or throw, as when
// OpenRouter does not take the callback address or the window is closed).
const stubSignIn = (page, how) => page.evaluate(how => {
  window.__auth = [];
  chrome.identity.launchWebAuthFlow = async o => {
    window.__auth.push(o);
    if (how === 'throw') throw new Error('The user did not approve access.');
    if (how === 'nocode') return new URL(new URL(o.url).searchParams.get('callback_url')).href;
    const back = new URL(new URL(o.url).searchParams.get('callback_url'));
    back.searchParams.set('code', 'code-from-openrouter');
    return back.href;
  };
}, how);
const sha256 = v => crypto.createHash('sha256').update(v).digest('base64url');

test('OpenRouter: one button signs in, the key comes back, then a model and Connect', async t => {
  const exchanged = [], checked = [];
  await answer(t, OR_KEYS, reply(200, { key: 'sk-or-v1-signedin', user_id: 'u1' }, exchanged));
  await answer(t, OR_CHAT, reply(200, OK, checked));
  const page = await openPanel(t);
  await page.click('#gear');
  await pick(page, 'openrouter');
  assert.equal(await page.innerText('#cardName'), 'OpenRouter');
  assert.equal(await page.locator('#signin').isVisible(), true);
  assert.equal(await page.innerText('#signin'), 'Sign in with OpenRouter');
  assert.equal(await page.evaluate(() => document.getElementById('signin').classList.contains('primary')), true, 'the one primary button');
  assert.equal(await page.innerText('#viaKey'), 'or paste a key');
  assert.equal(await page.locator('#connectModel').isVisible(), false, 'nothing to connect before there is a key');
  assert.equal(await page.locator('#stepModel').isVisible(), false);
  assert.equal(await focused(page), 'signin');

  await stubSignIn(page, 'ok');
  await page.click('#signin');
  await page.locator('#signedIn').waitFor();
  assert.equal(await page.innerText('#signedIn'), 'Signed in to OpenRouter');
  const [flow] = await page.evaluate(() => window.__auth);
  assert.equal(flow.interactive, true);
  const url = new URL(flow.url);
  assert.equal(url.origin + url.pathname, 'https://openrouter.ai/auth');
  assert.equal(url.searchParams.get('callback_url'), `https://${EXT_ID}.chromiumapp.org/openrouter`);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('key_label'), 'Superficial Control');
  assert.deepEqual(exchanged.map(x => x.body), [{ code: 'code-from-openrouter', code_verifier: exchanged[0].body.code_verifier, code_challenge_method: 'S256' }]);
  assert.equal(sha256(exchanged[0].body.code_verifier), url.searchParams.get('code_challenge'), 'the challenge sent is the hash of the verifier kept');
  assert.equal(await page.locator('#signin').isVisible(), false);
  assert.equal(await page.locator('#viaKey').isVisible(), false);
  assert.deepEqual(await stepTitles(page), ['Pick a model']);
  assert.equal(await page.inputValue('#modelPick'), 'deepseek/deepseek-v4.1-flash-1214');
  assert.equal(await page.locator('#apiKey').isVisible(), false, 'the key stays out of sight');
  assert.equal(await focused(page), 'modelPick');

  await page.click('#connectModel');
  await page.locator('#current').waitFor();
  assert.equal(checked[0].headers.authorization, 'Bearer sk-or-v1-signedin');
  assert.deepEqual(await saved(), { provider: 'openai', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'sk-or-v1-signedin', model: 'deepseek/deepseek-v4.1-flash-1214', preset: 'openrouter' });
  assert.equal(await page.innerText('#currentText'), 'OpenRouter\ndeepseek/deepseek-v4.1-flash-1214');
  assert.deepEqual(outside, []);
});

test('OpenRouter: when the sign-in window cannot finish, the documented paste-the-code way opens in a tab', async t => {
  const exchanged = [], checked = [];
  await answer(t, OR_KEYS, reply(200, { key: 'sk-or-v1-fromcode' }, exchanged));
  await answer(t, OR_CHAT, reply(200, OK, checked));
  for (const how of ['throw', 'nocode']) {
    exchanged.length = 0; checked.length = 0;
    const page = await openPanel(t);
    await stubTabs(page);
    await stubSignIn(page, how);
    await page.click('#gear');
    await pick(page, 'openrouter');
    await page.click('#signin');
    await page.locator('#stepCode').waitFor();
    const [flow] = await page.evaluate(() => window.__auth);
    const challenge = new URL(flow.url).searchParams.get('code_challenge');
    assert.deepEqual(await opened(page), [{ url: openRouterAuthUrl(challenge) }], `${how}: a tab on the page that shows the code, with no callback`);
    assert.equal(await page.locator('#signin').isVisible(), false);
    assert.deepEqual(await stepTitles(page), ['Paste the code OpenRouter shows', 'Pick a model']);
    assert.equal(await focused(page), 'code');

    await page.click('#connectModel');                              // an empty field says so
    assert.equal(await msg(page), 'Paste the code first.');
    assert.equal(exchanged.length, 0);
    await page.fill('#code', 'pasted-code');
    await page.click('#connectModel');
    await page.locator('#current').waitFor();
    assert.equal(exchanged.length, 1, 'one exchange');
    assert.equal(exchanged[0].body.code, 'pasted-code');
    assert.equal(sha256(exchanged[0].body.code_verifier), challenge, 'the verifier is the one the tab was opened with');
    assert.equal(checked[0].headers.authorization, 'Bearer sk-or-v1-fromcode');
    assert.deepEqual(await saved(), { provider: 'openai', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'sk-or-v1-fromcode', model: 'deepseek/deepseek-v4.1-flash-1214', preset: 'openrouter' });
  }
});

test('OpenRouter: a code it refuses, and no way to reach it, each say so', async t => {
  const page = await openPanel(t);
  await stubSignIn(page, 'ok');
  await page.click('#gear');
  await pick(page, 'openrouter');
  await answer(t, OR_KEYS, reply(403, { error: { message: 'Invalid code or code_verifier' } }));
  await page.click('#signin');
  await page.locator('#connectMsg').waitFor();
  assert.equal(await msg(page), "OpenRouter didn't accept the code. Sign in again. Invalid code or code_verifier");
  assert.equal(await page.locator('#signin').isEnabled(), true);
  assert.equal(await page.innerText('#signin'), 'Sign in with OpenRouter');
  assert.equal(await page.locator('#signedIn').isVisible(), false);

  await answer(t, OR_KEYS, route => route.abort('connectionrefused'));
  await page.click('#signin');
  await page.waitForFunction(() => /Couldn't reach/.test(document.getElementById('connectMsg').textContent));
  assert.equal(await msg(page), "Couldn't reach OpenRouter. Failed to fetch");
});

test('OpenRouter: "or paste a key" shows the steps of a key, and "or sign in with OpenRouter" goes back', async t => {
  const page = await openPanel(t);
  await stubTabs(page);
  await page.click('#gear');
  await pick(page, 'openrouter');
  await page.click('#viaKey');
  assert.deepEqual(await stepTitles(page), ['Create a key', 'Paste the key', 'Pick a model']);
  assert.equal(await page.locator('#signin').isVisible(), false);
  assert.equal(await page.innerText('#viaKey'), 'or sign in with OpenRouter');
  assert.equal(await focused(page), 'apiKey');
  await page.getByRole('button', { name: 'Open OpenRouter keys page' }).click();
  assert.deepEqual(await opened(page), [{ url: 'https://openrouter.ai/keys' }]);
  assert.equal(await page.locator('#keyHelp').isVisible(), false, 'no help line where there is none');
  await page.click('#viaKey');
  assert.equal(await page.locator('#signin').isVisible(), true);
  assert.equal(await page.locator('#connectModel').isVisible(), false);
  assert.equal(await page.innerText('#viaKey'), 'or paste a key');
});

test('OpenRouter: Sign in stays pressed until the key is in, so a second press cannot start a second sign-in', async t => {
  await answer(t, OR_KEYS, route => setTimeout(() => route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify({ key: 'sk-or-v1-slow' }) }), 900));
  const page = await openPanel(t);
  await stubSignIn(page, 'ok');
  await page.click('#gear');
  await pick(page, 'openrouter');
  await page.click('#signin');
  await page.waitForTimeout(350);                             // the window is done, the exchange is not
  assert.equal(await page.locator('#signin').isDisabled(), true);
  assert.equal(await page.innerText('#signin'), 'Signing in…');
  await page.locator('#signedIn').waitFor();
  assert.equal((await page.evaluate(() => window.__auth)).length, 1, 'one window, one key');
});

test('Change to OpenRouter with a key already saved starts in the key steps, with the sign-in one link away', async t => {
  const page = await openPanel(t, { provider: 'openai', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'sk-or-v1-saved', model: '~anthropic/claude-sonnet-latest', preset: 'openrouter' });
  await page.click('#gear');
  assert.equal(await page.innerText('#currentText'), 'OpenRouter\n~anthropic/claude-sonnet-latest');
  await page.click('#change');
  await pick(page, 'openrouter');
  assert.deepEqual(await stepTitles(page), ['Create a key', 'Paste the key', 'Pick a model']);
  assert.equal(await page.inputValue('#apiKey'), 'sk-or-v1-saved', 'no second key is made on the user\'s account just to change the model');
  assert.equal(await page.inputValue('#modelPick'), '~anthropic/claude-sonnet-latest');
  assert.equal(await page.innerText('#viaKey'), 'or sign in with OpenRouter');
});

// ---------- a check that fails: what the user is told, and where the focus is ----------
const stored = keys => sw.evaluate(k => chrome.storage.local.get(k), keys);
const inView = (page, sel) => page.evaluate(s => {          // inside the visible part of the settings sheet?
  const r = document.querySelector(s).getBoundingClientRect(), p = document.getElementById('settings').getBoundingClientRect();
  return r.top >= p.top - 0.5 && r.bottom <= p.bottom + 0.5;
}, sel);
const OLLAMA_CHAT = 'http://localhost:11434/v1/chat/completions';

test('ChatGPT models: the check asks the way newer models want it, so a good key is not turned away', async t => {
  const calls = [];
  await answer(t, 'https://api.openai.com/v1/chat/completions', route => {
    const body = JSON.parse(route.request().postData());
    calls.push(body);
    const refuse = 'max_tokens' in body;                      // what OpenAI's newer models do
    route.fulfill({ status: refuse ? 400 : 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(refuse ? { error: { message: NEWER } } : OK) });
  });
  const page = await openPanel(t);
  await page.click('#gear');
  await pick(page, 'openai');
  await page.fill('#apiKey', 'sk-test');
  await page.click('#connectModel');
  await page.locator('#current').waitFor();
  assert.equal(calls.length, 1, 'asked once, the right way');
  assert.equal(calls[0].max_completion_tokens, 5);
  assert.equal('max_tokens' in calls[0], false);
  assert.deepEqual(await saved(), { provider: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-test', model: 'gpt-6.2-sol', preset: 'openai' });
});

test('an address that wants max_completion_tokens is asked a second time with it, and connects', async t => {
  const page = await openPanel(t);
  await page.click('#gear');
  await pick(page, 'other');
  stub.length = 0;
  await page.fill('#baseUrl', `${base}/llm/v1`);
  await page.fill('#apiKey', 'good-key');
  await page.fill('#model', 'wants-completion-tokens');
  await page.click('#connectModel');
  await page.locator('#current').waitFor();
  assert.deepEqual(stub.map(c => ['max_tokens' in c.body, 'max_completion_tokens' in c.body]), [[true, false], [false, true]]);
  assert.equal((await saved()).model, 'wants-completion-tokens');
});

test('an answer that is an error says who answered, and is never worded as not reaching them', async t => {
  const page = await openPanel(t);
  await page.click('#gear');
  await pick(page, 'opencode-go');
  await page.fill('#apiKey', 'oc_sk_test');
  for (const [status, text] of [[429, 'Rate limit exceeded'], [402, 'This request requires more credits'], [503, 'Overloaded']]) {
    await answer(t, GO_CHAT, reply(status, { error: { message: text } }));
    await page.click('#connectModel');
    await page.waitForFunction(() => /answered/.test(document.getElementById('connectMsg').textContent));
    assert.equal(await msg(page), `OpenCode Go answered with an error. ${text}`, `${status}`);
  }
  assert.deepEqual(await saved(), {});
});

test('a card with no key to refuse never says the key was refused', async t => {
  const page = await openPanel(t);
  await page.click('#gear');
  await pick(page, 'other');
  await page.fill('#baseUrl', `${base}/llm/v1`);
  await page.fill('#model', 'stub-model');                    // and no key
  await page.click('#connectModel');
  await page.locator('#connectMsg').waitFor();
  assert.equal(await msg(page), 'That address wants a key. Paste one and try again. Incorrect API key provided');
});

test('On this Mac: a refusal says how to let the browser in, and the other failures say what Ollama needs', async t => {
  const page = await openPanel(t);
  await page.click('#gear');
  await pick(page, 'ollama');
  assert.match(await page.innerText('#stepLocal'), /If the Ollama app is open, quit it first\./);
  const tries = [
    [reply(403, { error: 'forbidden' }), 'Ollama refused the browser. Quit the Ollama app, then start it with the command above. forbidden'],
    [reply(404, { error: { message: "model 'gpt-oss:20b' not found" } }), "Ollama doesn't have that model. Run ollama pull gpt-oss:20b, or pick another. model 'gpt-oss:20b' not found"],
    [route => route.abort('connectionrefused'), "Couldn't reach Ollama. Is it running? Failed to fetch"],
    [reply(500, { error: { message: 'out of memory' } }), 'Ollama answered with an error. out of memory'],
  ];
  for (const [handler, line] of tries) {
    await answer(t, OLLAMA_CHAT, handler);
    await page.click('#connectModel');
    await page.waitForFunction(l => document.getElementById('connectMsg').textContent === l, line);
    assert.doesNotMatch(await msg(page), /key was refused|On this Mac/);
    assert.equal(await focused(page), 'connectModel');
  }
  assert.deepEqual(await saved(), {});

  // A big model is still loading and nothing comes back for 15 s: the clock is moved, not waited for.
  await page.clock.install();
  await answer(t, OLLAMA_CHAT, () => {});                     // never answered
  await page.click('#connectModel');
  await page.waitForFunction(() => document.getElementById('connectModel').textContent === 'Connecting…');
  await page.clock.fastForward(16000);
  for (let i = 0; i < 50 && !/still loading/.test(await page.textContent('#connectMsg')); i++) await new Promise(r => setTimeout(r, 100));   // polled from here: the page's timers are the ones being moved
  assert.equal(await msg(page), 'Ollama is still loading the model. Wait a moment and press Connect again. It took too long to answer.');
  assert.equal(await focused(page), 'connectModel');
});

// ---------- Save, Disconnect, and answers that come too late ----------
test('Save with a card filled in connects it first: one press, nothing dropped, Saved once it is', async t => {
  const calls = [];
  await answer(t, GO_CHAT, reply(200, OK, calls));
  const page = await openPanel(t);
  await page.click('#gear');
  await pick(page, 'opencode-go');
  await page.fill('#apiKey', 'oc_sk_test');
  await page.selectOption('#animate', 'off');
  await page.click('#save');                                  // not Connect
  await page.locator('#current').waitFor();
  await page.waitForFunction(() => document.getElementById('save').textContent === 'Saved');
  assert.equal(calls.length, 1, 'the card was checked like any other');
  assert.deepEqual(await saved(), { ...GO, apiKey: 'oc_sk_test' });
  assert.equal((await stored('animate')).animate, false, 'and the rest of settings went with it');
  await page.locator('#settings').waitFor({ state: 'hidden', timeout: 4000 });
});

test('Save with a card that does not connect says why, where it can be seen, and neither says Saved nor closes', async t => {
  await answer(t, GO_CHAT, reply(401, { error: { message: 'Invalid API key' } }));
  const page = await openPanel(t);
  await page.click('#gear');
  await pick(page, 'opencode-go');
  await page.fill('#apiKey', 'oc_sk_wrong');
  await page.selectOption('#animate', 'off');
  await page.click('#save');
  await page.locator('#connectMsg').waitFor();
  assert.equal(await msg(page), 'The key was refused. Check it and try again. Invalid API key');
  assert.equal(await page.innerText('#save'), 'Save', 'not Saved: the model is not');
  assert.equal(await focused(page), 'connectModel', 'the way to go on has the focus');
  assert.equal(await inView(page, '#connectMsg'), true, 'and the message is on screen');
  await page.waitForTimeout(1300);
  assert.equal(await page.locator('#settings').isVisible(), true, 'settings did not close on a card that is not done');
  assert.deepEqual(await saved(), {});
  assert.equal((await stored('animate')).animate, false, 'what has nothing to do with the card is saved');
});

test('Save with a card that was only opened closes as before; with a half-filled one it says what is missing', async t => {
  const calls = [];
  await answer(t, GO_CHAT, reply(200, OK, calls));
  let page = await openPanel(t);
  await page.click('#gear');
  await pick(page, 'opencode-go');
  await page.click('#save');                                  // nothing was typed: there is nothing to connect
  await page.waitForFunction(() => document.getElementById('save').textContent === 'Saved');
  await page.locator('#settings').waitFor({ state: 'hidden', timeout: 4000 });
  assert.equal(calls.length, 0);
  assert.deepEqual(await saved(), {});

  page = await openPanel(t);
  await page.click('#gear');
  await pick(page, 'opencode-go');
  await page.fill('#apiKey', 'x');
  await page.fill('#apiKey', '');                             // typed, then taken back
  await page.click('#save');
  await page.locator('#connectMsg').waitFor();                // Save stores the other settings first; the line comes when that is done
  assert.equal(await msg(page), 'Paste the key first.');
  assert.equal(await focused(page), 'apiKey');
  assert.equal(await page.innerText('#save'), 'Save');
  assert.equal(calls.length, 0);
});

test('Disconnect removes the key and the model, brings the grid back, and leaves the rest of settings alone', async t => {
  const page = await openPanel(t, { ...GO, animate: 'smooth' });
  await page.click('#gear');
  assert.equal(await page.locator('#disconnect').isVisible(), true);
  assert.ok((await page.locator('#disconnect').boundingBox()).height >= 44);
  await page.click('#change');
  assert.equal(await page.locator('#disconnect').isVisible(), false, 'only beside the row that says what is connected');
  await page.keyboard.press('Escape');
  await page.click('#gear');
  await page.click('#disconnect');
  await page.locator('#picks').waitFor();                     // the click returns before storage has removed the key; the grid is what says it is done
  assert.equal(await page.locator('#current').isVisible(), false);
  assert.equal(await page.locator('#disconnect').isVisible(), false);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.provider), 'openrouter', 'the focus went to the grid');
  assert.deepEqual(await saved(), {}, 'provider, address, key, model and preset are gone from storage');
  assert.equal((await stored('animate')).animate, 'smooth');
  assert.equal((await stored('permMode')).permMode, 'act');
  assert.equal(await page.textContent('#modelTag'), 'No model set');
  await pick(page, 'opencode-go');
  assert.equal(await page.inputValue('#apiKey'), '', 'the key is not left in the page either');
  await page.keyboard.press('Escape');
  await page.click('#viewAsk');
  await page.fill('#task', 'anything');
  await page.click('#go');
  await page.locator('#modelHint').waitFor();                 // Run is asking for a model again
});

test('an answer that comes after the card was left, or the settings closed, saves nothing', async t => {
  let release;
  const gate = new Promise(r => { release = r; });
  const calls = [];
  await answer(t, GO_CHAT, async route => { calls.push(1); await gate; route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(OK) }); });
  const page = await openPanel(t);
  await page.click('#gear');
  for (const leave of [() => page.click('#back'), () => page.keyboard.press('Escape')]) {
    await pick(page, 'opencode-go');
    await page.fill('#apiKey', 'oc_sk_test');
    await page.click('#connectModel');
    await page.waitForFunction(() => document.getElementById('connectModel').textContent === 'Connecting…');
    await leave();
    if (await page.locator('#settings').isHidden()) await page.click('#gear');
  }
  release();
  await page.waitForTimeout(500);
  assert.equal(calls.length, 2, 'both checks went out');
  assert.deepEqual(await saved(), {}, 'and neither answer saved anything');
  assert.equal(await page.locator('#picks').isVisible(), true);
  assert.equal(await page.locator('#current').isVisible(), false);
});

// ---------- a model saved without a preset ----------
test('a model saved without a preset, or with the Go address under Other, gets the preset of its address: a run then sends the session id', async t => {
  const seen = [];
  await answer(t, GO_CHAT, route => {
    seen.push(route.request().headers());
    route.fulfill({ status: 200, contentType: 'text/event-stream', headers: CORS, body: 'data: {"choices":[{"delta":{"content":"A done"}}]}\n\ndata: [DONE]\n\n' });
  });
  const target = await ctx.newPage();
  t.after(() => target.close());
  await target.goto(`${base}/form.html`);
  const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, `${base}/form.html`);
  const { preset: _, ...legacy } = GO;
  for (const [what, seed] of [['saved before the picker', legacy], ['saved under Other', { ...legacy, preset: 'other' }]]) {
    seen.length = 0;
    const page = await openPanel(t, seed, `?tab=${tabId}`);
    assert.equal((await saved()).preset, 'opencode-go', `${what}: the preset was written back before the panel showed anything`);
    await page.click('#viewAsk');
    await page.fill('#task', 'hello');
    await page.click('#go');
    await page.locator('.answer').waitFor({ timeout: 20000 });
    assert.equal(seen.length, 1);
    assert.match(seen[0]['x-opencode-session'], /^ses_[0-9a-f]+$/, `${what}: the run sent the id`);
  }
});

test('the preset migration: a known address gets its provider, an unknown one and a chosen provider are left alone', async t => {
  for (const [seed, want] of [
    [{ provider: 'openai', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k', model: 'm' }, 'openrouter'],
    [{ provider: 'anthropic', baseUrl: '', apiKey: 'k', model: 'm' }, 'claude'],
    [{ provider: 'openai', baseUrl: 'http://localhost:11434/v1', apiKey: '', model: 'm' }, 'ollama'],
    [{ provider: 'openai', baseUrl: 'http://127.0.0.1:9/v1', apiKey: 'k', model: 'm' }, undefined],
    [{ provider: 'openai', baseUrl: 'http://127.0.0.1:9/v1', apiKey: 'k', model: 'm', preset: 'other' }, 'other'],
    [{ ...GO, preset: 'opencode-zen' }, 'opencode-zen'],
    [{ provider: 'openai', baseUrl: GO.baseUrl, apiKey: 'k', model: '' }, undefined],       // nothing connected: nothing to migrate
  ]) {
    await openPanel(t, seed);
    assert.equal((await saved()).preset, want, JSON.stringify(seed));
  }
});

test('Connect on the Other card with the address of a known provider saves that provider, and the check carries its header', async t => {
  const calls = [];
  await answer(t, GO_CHAT, reply(200, OK, calls));
  const page = await openPanel(t);
  await page.click('#gear');
  await pick(page, 'other');
  await page.fill('#baseUrl', GO.baseUrl);
  await page.fill('#apiKey', 'oc_sk_test');
  await page.fill('#model', 'deepseek-v4.1-flash');
  await page.click('#connectModel');
  await page.locator('#current').waitFor();
  assert.match(calls[0].headers['x-opencode-session'], /^ses_[0-9a-f]+$/);
  assert.deepEqual(await saved(), { ...GO, apiKey: 'oc_sk_test' });
  assert.equal(await page.innerText('#currentText'), 'OpenCode Go\ndeepseek-v4.1-flash');
});

test('names for assistive technology: the back button says where it goes, the card is a named group, sign-in is announced', async t => {
  const page = await openPanel(t);
  await page.click('#gear');
  await pick(page, 'opencode-go');
  assert.equal(await page.getAttribute('#back', 'aria-label'), 'Back to providers');
  assert.equal(await page.getByRole('group', { name: 'OpenCode Go' }).count(), 1);
  assert.equal(await page.getByRole('group', { name: 'Providers' }).count(), 0, 'the grid is not showing, so there is one group of that name less');
  assert.equal(await page.getAttribute('#signedIn', 'role'), 'status');
});

// ---------- one id per chat for OpenCode Go ----------
test('a run in the panel sends one x-opencode-session per chat, and New chat starts another', async t => {
  const calls = [];
  await answer(t, GO_CHAT, route => {
    calls.push(route.request().headers());
    route.fulfill({ status: 200, contentType: 'text/event-stream', headers: CORS, body: 'data: {"choices":[{"delta":{"content":"A done"}}]}\n\ndata: [DONE]\n\n' });
  });
  const target = await ctx.newPage();
  t.after(() => target.close());
  await target.goto(`${base}/form.html`);
  const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, `${base}/form.html`);
  const page = await openPanel(t, GO, `?tab=${tabId}`);
  await page.click('#viewAsk');
  const run = async task => {
    const n = await page.locator('.answer').count();
    await page.fill('#task', task);
    await page.click('#go');
    await page.locator('.answer').nth(n).waitFor({ timeout: 20000 });
  };
  await run('one');
  await run('two');
  await page.click('#newChat');
  await run('three');
  const ids = calls.map(h => h['x-opencode-session']);
  assert.equal(ids.length, 3);
  assert.ok(ids.every(id => /^ses_[0-9a-f]+$/.test(id)), ids.join());
  assert.equal(ids[0], ids[1], 'two runs in one chat share the id');
  assert.notEqual(ids[2], ids[0], 'a new chat has its own');
  assert.equal(calls[0].authorization, 'Bearer oc_sk_saved');
});

// ---------- how it looks to use ----------
test('every state fits 360 px, and the new controls are at least 44 px tall', async t => {
  const page = await openPanel(t);
  await stubSignIn(page, 'ok');
  const CONTROLS = ['#picks .pick', '#back', '#change', '#connectModel', '#signin', '#keyPage', '#viaKey', '#ollamaCopy', '#modelPick', '#apiKey', '#reveal', '#model', '#code', '#provider', '#baseUrl'];
  const check = async what => {
    const h = await heights(page, CONTROLS);
    const small = Object.entries(h).filter(([, v]) => v < 43.5);
    assert.deepEqual(small, [], `${what}: controls under 44 px`);
    assert.equal(await page.evaluate(() => { const s = document.getElementById('settings'); return s.scrollWidth <= s.clientWidth; }), true, `${what}: nothing scrolls sideways`);
  };
  await page.click('#gear');
  await check('grid');
  for (const id of ['opencode-go', 'claude', 'ollama', 'other', 'openrouter']) {
    await pick(page, id);
    await check(`the ${id} card`);
    if (id === 'openrouter') { await page.click('#viaKey'); await check('OpenRouter, paste a key'); }
    await page.click('#back');
  }
  await answer(t, OR_KEYS, reply(200, { key: 'k' }));
  await pick(page, 'openrouter');
  await page.click('#signin');
  await page.locator('#signedIn').waitFor();
  await check('OpenRouter, signed in');
  // The connected row, with a model id longer than the row: it wraps rather than hides, Change stays in reach, nothing scrolls sideways.
  const connected = await openPanel(t, { ...GO, model: 'deepseek/deepseek-v4.1-flash-1214-with-a-suffix-that-just-keeps-going-and-going' });
  await connected.click('#gear');
  const h = await heights(connected, ['#change', '#current']);
  assert.ok(h['#change#0'] >= 44 && h['#current#0'] >= 44, JSON.stringify(h));
  const fit = await connected.evaluate(() => {
    const s = document.getElementById('settings'), c = document.getElementById('change').getBoundingClientRect(), t = document.getElementById('currentText'), m = document.getElementById('currentModel');
    return { sideways: s.scrollWidth > s.clientWidth, changeRight: c.right, panel: s.clientWidth, modelInside: m.getBoundingClientRect().right <= t.getBoundingClientRect().right + 0.5, text: t.textContent };
  });
  assert.equal(fit.sideways, false, 'the connected row does not widen the settings');
  assert.ok(fit.changeRight <= fit.panel, `Change is inside the panel (right edge ${fit.changeRight} of ${fit.panel})`);
  assert.equal(fit.modelInside, true, 'the long id wraps inside its own space');
  assert.match(fit.text, /deepseek-v4\.1-flash-1214-with-a-suffix-that-just-keeps-going-and-going$/, 'and all of it is there');
});

test('what is pressed gives scale .97 on the panel\'s easing, and does not move under reduced motion', async t => {
  const page = await openPanel(t, GO);                        // a panel follows what is saved, so both are on the connected provider: one of them is asked for the grid
  const connected = await openPanel(t, GO);
  await page.click('#gear');
  await page.click('#change');
  await connected.click('#gear');
  const pressed = async (p, sel) => {                         // hold the button down, read how it looks, let go away from it so nothing is clicked
    await p.hover(sel);
    await p.mouse.down();
    await p.waitForTimeout(260);
    const look = await p.evaluate(s => { const cs = getComputedStyle(document.querySelector(s)); return { transform: cs.transform, ease: cs.transitionTimingFunction, property: cs.transitionProperty }; }, sel);
    await p.mouse.move(2, 2);
    await p.mouse.up();
    return look;
  };
  const SCALE = 'matrix(0.97, 0, 0, 0.97, 0, 0)';
  const tile = await pressed(page, '#picks .pick');
  assert.equal(tile.transform, SCALE);
  assert.match(tile.property, /transform/);
  assert.match(tile.ease, /cubic-bezier\(0\.23, 1, 0\.32, 1\)/, "the panel's own easing");
  assert.equal((await pressed(connected, '#change')).transform, SCALE, '#change');
  await pick(page, 'opencode-go');
  const CARD = ['#back', '#keyPage', '#reveal', '#connectModel'];
  for (const sel of CARD) assert.equal((await pressed(page, sel)).transform, SCALE, sel);
  await page.click('#back');
  await pick(page, 'ollama');
  assert.equal((await pressed(page, '#ollamaCopy')).transform, SCALE, '#ollamaCopy');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await connected.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal((await pressed(page, '#ollamaCopy')).transform, 'none', '#ollamaCopy under reduced motion');
  assert.equal((await pressed(connected, '#change')).transform, 'none', '#change under reduced motion');
  await page.click('#back');
  await pick(page, 'opencode-go');
  for (const sel of CARD) assert.equal((await pressed(page, sel)).transform, 'none', `${sel} under reduced motion`);
  await page.click('#back');
  assert.equal((await pressed(page, '#picks .pick')).transform, 'none');
});

test('nothing in this file reached a real address', () => {
  assert.deepEqual(outside, []);
});
