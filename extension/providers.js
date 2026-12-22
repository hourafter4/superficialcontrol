// Model providers for the side panel's picker, the connection check that runs before a model is saved, and the PKCE
// pieces of "Sign in with OpenRouter". Pure module (no chrome.* calls, no DOM) so it runs under Node for tests.
import { tuning } from './agent.js';

// kind: 'key' (paste a key), 'oauth' (sign in, or paste a key), 'local' (a model on this computer), 'custom' (any address).
// provider: the wire format agent.js speaks to it. keyUrl: where the user makes a key. models: suggestions, the first is the default.
export const PROVIDERS = [
  { id: 'openrouter', name: 'OpenRouter', hint: 'Sign in, many models', kind: 'oauth', provider: 'openai', baseUrl: 'https://openrouter.ai/api/v1', keyUrl: 'https://openrouter.ai/keys', keyHelp: '', models: ['deepseek/deepseek-v4.1-flash-1214', '~anthropic/claude-sonnet-latest', '~deepseek/deepseek-pro-latest'] },
  { id: 'opencode-go', name: 'OpenCode Go', hint: 'Your OpenCode subscription', kind: 'key', provider: 'openai', baseUrl: 'https://opencode.ai/inference/go/openai/v1', keyUrl: 'https://opencode.ai/console', keyHelp: 'Account › Personal API keys › Add API key. Pick the workspace with your Go subscription. For DeepSeek models, allow Global under Settings › Privacy › Regions.', models: ['deepseek-v4.1-flash', 'deepseek-v4-pro', 'glm-5.3', 'kimi-k3.1-pro'] },
  { id: 'opencode-zen', name: 'OpenCode Zen', hint: 'OpenCode credits', kind: 'key', provider: 'openai', baseUrl: 'https://opencode.ai/inference/openai/v1', keyUrl: 'https://opencode.ai/console', keyHelp: 'Account › Personal API keys › Add API key. Pick the workspace with your credits.', models: ['deepseek-v4.1-flash', 'claude-sonnet-5-5', 'gpt-6.2-sol'] },
  { id: 'claude', name: 'Claude', hint: 'Anthropic', kind: 'key', provider: 'anthropic', baseUrl: 'https://api.anthropic.com', keyUrl: 'https://platform.claude.com/keys/api-keys', keyHelp: '', models: ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5'] },
  { id: 'openai', name: 'ChatGPT models', hint: 'OpenAI', kind: 'key', provider: 'openai', baseUrl: 'https://api.openai.com/v1', keyUrl: 'https://platform.openai.com/api-keys', keyHelp: '', models: ['gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-6-luna'] },
  { id: 'deepseek', name: 'DeepSeek', hint: 'Direct from DeepSeek', kind: 'key', provider: 'openai', baseUrl: 'https://api.deepseek.com', keyUrl: 'https://platform.deepseek.com/api_keys', keyHelp: '', models: ['deepseek-flash', 'deepseek-v4-pro'] },
  { id: 'gemini', name: 'Gemini', hint: 'Google', kind: 'key', provider: 'openai', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', keyUrl: 'https://aistudio.google.com/apikey', keyHelp: '', models: ['gemini-4-hydrogen', 'gemini-4-neon', 'gemini-4-carbon'] },
  { id: 'groq', name: 'Groq', hint: 'Fast open models', kind: 'key', provider: 'openai', baseUrl: 'https://api.groq.com/openai/v1', keyUrl: 'https://console.groq.com/keys', keyHelp: '', models: ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile'] },
  { id: 'mistral', name: 'Mistral', hint: 'Mistral AI', kind: 'key', provider: 'openai', baseUrl: 'https://api.mistral.ai/v1', keyUrl: 'https://console.mistral.ai/api-keys', keyHelp: '', models: ['mistral-large-latest', 'mistral-small-latest'] },
  { id: 'xai', name: 'xAI', hint: 'Grok', kind: 'key', provider: 'openai', baseUrl: 'https://api.x.ai/v1', keyUrl: 'https://console.x.ai/team/default/api-keys', keyHelp: '', models: ['grok-4.7', 'grok-4.6'] },
  { id: 'ollama', name: 'On this Mac', hint: 'Ollama', kind: 'local', provider: 'openai', baseUrl: 'http://localhost:11434/v1', keyUrl: '', keyHelp: '', models: ['gpt-oss:20b', 'qwen3.8', 'qwen4'] },
  { id: 'other', name: 'Other', hint: 'Any OpenAI-compatible or Anthropic URL', kind: 'custom', provider: 'openai', baseUrl: '', keyUrl: '', keyHelp: '', models: [] },
];

// ---------- which provider a saved model belongs to ----------
const sameAddress = (a, b) => a.replace(/\/+$/, '').toLowerCase() === b.replace(/\/+$/, '').toLowerCase();
// By address alone: the provider whose address (and wire format) a config uses, else 'other'. Anthropic with no address is the default one.
export function byAddress(c) {
  const base = c.baseUrl || (c.provider === 'anthropic' ? 'https://api.anthropic.com' : '');
  return PROVIDERS.find(p => p.baseUrl && p.provider === c.provider && sameAddress(p.baseUrl, base))?.id || 'other';
}
// The provider a saved model came from: the preset it was saved with, else (a model saved before the picker has none) its address.
export const presetOf = c => PROVIDERS.some(p => p.id === c.preset) ? c.preset : byAddress(c);

const hex = bytes => [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
// OpenCode Go asks for a stable id per conversation in x-opencode-session (the panel makes one per chat).
export const newSession = () => `ses_${hex(crypto.getRandomValues(new Uint8Array(12)))}`;

const clip = (s, n) => s.length > n ? s.slice(0, n - 1) + '…' : s;

// A call that gives up after `ms`, even for a fetch that ignores its signal: every wait goes through within().
function patient(ms) {
  const ctl = new AbortController();
  let timer;
  const late = new Promise((_, no) => {
    timer = setTimeout(() => {
      const slow = Object.assign(new Error('It took too long to answer.'), { slow: true });
      no(slow);                                          // first: a fetch that honours the signal rejects with its own AbortError, and must not win the race
      ctl.abort(slow);
    }, ms);
  });
  return { signal: ctl.signal, within: p => Promise.race([p, late]), done: () => clearTimeout(timer) };
}

// What a server said about a failure, on one line: the message of a JSON error body (OpenAI, Anthropic, Gemini's list, xAI's
// plain string) or the plain text; nothing for an HTML error page.
function said(text) {
  let msg = text;
  try {
    const body = JSON.parse(text), first = Array.isArray(body) ? body[0] : body, err = first?.error ?? first;
    msg = typeof err === 'string' ? err : err?.message ?? first?.message ?? '';
    if (typeof msg !== 'string') msg = '';
  } catch { /* not JSON: the text is the message */ }
  return /^\s*</.test(msg) ? '' : clip(msg.replace(/\s+/g, ' ').trim(), 120);
}
// Providers do not agree on the status for a wrong key or an unknown model (Gemini, xAI and OpenRouter answer 400), so for a 400
// the words decide. A rejected parameter ("max_tokens is not supported with this model") is neither.
const keyWords = t => /api[ _-]?key|authenticat|unauthori[sz]ed|credential/i.test(t);
const modelWords = t => /\bmodel\b/i.test(t) && /not (a )?(valid|found|exist|available)|invalid|unknown|does not exist|unavailable|(isn't|is not|not) (included|supported)/i.test(t) && !/\bparameter\b/i.test(t);

// One small call to the model, to find out before saving whether the key, the model and the address work.
// cfg: { provider, baseUrl, apiKey, model, preset, session? }. Resolves to { ok: true } or { ok: false, reason, message }:
// reason is 'key' (refused), 'model' (not there), 'error' (it answered, with some other error) or 'network' (no answer, in time or
// at all; `timeout: true` when it was the time); message is what the server itself said, trimmed to 120 characters.
export async function checkConnection(cfg, { fetch = globalThis.fetch, timeoutMs = 15000 } = {}) {
  const messages = [{ role: 'user', content: 'Reply with OK' }];
  const req = cfg.provider === 'anthropic'
    ? {                                                  // the address and headers agent.js uses
      url: `${cfg.baseUrl || 'https://api.anthropic.com'}/v1/messages`,
      headers: { 'content-type': 'application/json', 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
      body: { model: cfg.model, max_tokens: 5, messages, ...tuning(cfg) },
    }
    : {
      url: `${cfg.baseUrl.replace(/\/$/, '')}/chat/completions`,
      headers: {
        'content-type': 'application/json', ...(cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {}),
        ...(cfg.preset === 'opencode-go' ? { 'x-opencode-session': cfg.session || newSession() } : {}),
      },
      // OpenAI's newer models refuse max_tokens and want max_completion_tokens; every other address is asked the usual way first.
      body: { model: cfg.model, messages, [cfg.preset === 'openai' ? 'max_completion_tokens' : 'max_tokens']: 5, stream: false, ...tuning(cfg) },
    };
  const wait = patient(timeoutMs);
  const post = body => wait.within(fetch(req.url, { method: 'POST', headers: req.headers, body: JSON.stringify(body), signal: wait.signal }));
  try {
    let res = await post(req.body), text = '';
    if (!res.ok) {
      text = await wait.within(res.text());
      if (res.status === 400 && 'max_tokens' in req.body && cfg.provider !== 'anthropic' && /max_completion_tokens/.test(text)) {   // an address that wants the newer name: one more try
        const { max_tokens: cap, ...rest } = req.body;
        res = await post({ ...rest, max_completion_tokens: cap });
        text = res.ok ? '' : await wait.within(res.text());
      }
    }
    if (res.ok) { res.body?.cancel().catch(() => {}); return { ok: true }; }   // the answer itself does not matter
    const message = said(text), refusal = res.status === 400 || res.status === 422;
    if (res.status === 401 || res.status === 403 || (refusal && keyWords(text))) return { ok: false, reason: 'key', message };
    if (res.status === 404 || (refusal && modelWords(text))) return { ok: false, reason: 'model', message };
    return { ok: false, reason: 'error', message };
  } catch (e) {
    return { ok: false, reason: 'network', message: clip(String(e?.message || e), 120), ...(e?.slow ? { timeout: true } : {}) };
  } finally { wait.done(); }
}

// ---------- Sign in with OpenRouter (OAuth PKCE: no client id, no secret) ----------
const b64url = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
export const pkceVerifier = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
export const pkceChallenge = async verifier => b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));

// Where to send the user. With a callback address OpenRouter redirects there with ?code=; without one it shows the code on the
// page for the user to paste (its documented way for apps that cannot receive a redirect).
export function openRouterAuthUrl(challenge, callbackUrl) {
  const query = [...(callbackUrl ? [['callback_url', callbackUrl]] : []), ['code_challenge', challenge], ['code_challenge_method', 'S256'], ['key_label', 'Superficial Control']];
  return `https://openrouter.ai/auth?${query.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;
}

// The code OpenRouter gave, for the user's own API key. A refusal throws an Error with .status and what OpenRouter said;
// no answer in time or at all throws an Error without one.
export async function exchangeCode(code, verifier, { fetch = globalThis.fetch, timeoutMs = 15000 } = {}) {
  const wait = patient(timeoutMs);
  try {
    const res = await wait.within(fetch('https://openrouter.ai/api/v1/auth/keys', {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: wait.signal,
      body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' }),
    }));
    const text = await wait.within(res.text());
    if (!res.ok) throw Object.assign(new Error(said(text) || `OpenRouter answered ${res.status}.`), { status: res.status });
    const { key } = JSON.parse(text);
    if (!key) throw new Error('OpenRouter sent no key.');
    return key;
  } finally { wait.done(); }
}
