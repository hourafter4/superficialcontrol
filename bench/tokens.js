// What an agent pays per task: scripted flows over the local fixtures, one tool call per agent step, on the real path
// (BrowserClient -> native host -> service worker -> tools). Counts calls and the characters of text the agent gets
// back (images counted apart). Each flow runs in its own session, like a separate agent task.
// Launches its own headless Chromium (throwaway profile, private bridge dir), so it never touches your browser.
//   node bench/tokens.js [--label run]
// Writes bench/results/tokens-<label>.json (small, committed): run it before and after a change under different labels.
// The fixtures are static and the server port always has 5 digits, so the counts are the same on every run.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

const { values: { label } } = parseArgs({ options: { label: { type: 'string', default: 'run' } } });
if (!/^[\w.-]+$/.test(label)) {
  console.error('usage: node bench/tokens.js [--label <letters, digits, _ . - only>]');
  process.exit(2);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SC_HOME = `${os.tmpdir()}/sc-tokens`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;          // before bridge/client.js is imported: otherwise it would drive the user's live bridge
const { launch } = await import('../test/launch.js');
const { serve } = await import('../test/server.js');
const { BrowserClient } = await import('../bridge/client.js');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const ref = (s, re) => {
  const line = s.split('\n').find(l => re.test(l));
  const r = line?.match(/\[(ref_\d+)\]/)?.[1];
  if (!r) throw new Error(`no element matching ${re} in:\n${s}`);
  return r;
};

// Each flow is what an agent would do step by step, picking refs from what it was last shown.
const FLOWS = {
  'form fill': async (call, base) => {
    await call('navigate', { url: `${base}/form.html` });
    const tree = await call('read_page', {});
    await call('computer', { action: 'type', ref: ref(tree, /textbox "Name"/), text: 'Ada Lovelace' });
    await call('computer', { action: 'type', ref: ref(tree, /textbox "Email"/), text: 'ada@example.com' });
    await call('form_input', { ref: ref(tree, /combobox "Plan"/), value: 'Team' });
    await call('computer', { action: 'left_click', ref: ref(tree, /checkbox "Send me news"/) });
    await call('computer', { action: 'left_click', ref: ref(tree, /button "Create account"/) });
  },
  'long list': async (call, base) => {
    await call('navigate', { url: `${base}/big.html` });
    await call('computer', { action: 'scroll', scroll_direction: 'down', scroll_amount: 10 });
    const seen = await call('computer', { action: 'scroll', scroll_direction: 'down', scroll_amount: 10 });
    await call('computer', { action: 'left_click', ref: ref(seen, /link "Item \d+"/) });
    await call('navigate', { url: 'back' });
  },
  'catalogue search': async (call, base) => {
    const nav = await call('navigate', { url: `${base}/list.html` });
    const more = await call('computer', { action: 'left_click', ref: ref(nav, /button "Load more"/) });
    await call('computer', { action: 'type', ref: ref(more, /searchbox "Search products"/), text: 'la' });
    const hits = await call('computer', { action: 'key', text: 'Enter' });
    await call('computer', { action: 'left_click', ref: ref(hits, /link "Lathe"/) });
    await call('get_page_text', {});
    await call('navigate', { url: 'back' });
  },
  'widgets': async (call, base) => {
    await call('navigate', { url: `${base}/widgets.html` });
    const tree = await call('read_page', {});
    await call('computer', { action: 'left_click', ref: ref(tree, /checkbox "buy milk"/) });
    await call('computer', { action: 'left_click', ref: ref(tree, /checkbox "write tests"/) });
    await call('computer', { action: 'type', ref: ref(tree, /textbox "Inner name"/), text: 'Ada' });
    await call('computer', { action: 'left_click', ref: ref(tree, /button "Send"/) });
    await call('get_page_text', {});
    await call('computer', { action: 'screenshot' });
  },
};

let srv, ctx;
try {
  let base, sw;
  ({ srv, base } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/tokens' }));
  const userAgent = await sw.evaluate(() => navigator.userAgent);
  for (let i = 0; i < 100 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);

  const flows = [];
  for (const [name, run] of Object.entries(FLOWS)) {
    const client = new BrowserClient(`tokens-bench ${name}`);
    const steps = [];
    const call = async (tool, args) => {
      const c = await client.call(tool, args);
      const t = text(c);
      steps.push({ tool, action: args.action, chars: t.length, images: c.filter(x => x.type === 'image').length });
      return t;
    };
    try { await run(call, base); } finally { client.close(); }
    const sum = k => steps.reduce((n, s) => n + s[k], 0);
    flows.push({ name, calls: steps.length, chars: sum('chars'), images: sum('images'), steps });
    console.error(`${name.padEnd(18)} ${steps.map(s => s.chars).join(' + ')}`);
  }
  const total = { calls: 0, chars: 0, images: 0 };
  for (const f of flows) for (const k in total) total[k] += f[k];

  const rows = [...flows, { name: 'total', ...total }].map(f => [f.name, String(f.calls), String(f.chars), String(f.images)]);
  const head = ['flow', 'calls', 'chars', 'images'];
  const w = head.map((h, i) => Math.max(h.length, ...rows.map(r => r[i].length)));
  const line = r => `| ${r.map((c, i) => i ? c.padStart(w[i]) : c.padEnd(w[i])).join(' | ')} |`;
  console.log(`label=${label}\n`);
  console.log([line(head), `| ${w.map((x, i) => i ? `${'-'.repeat(x - 1)}:` : '-'.repeat(x)).join(' | ')} |`, ...rows.map(line)].join('\n'));

  const out = path.join(root, `bench/results/tokens-${label}.json`);
  fs.writeFileSync(out, JSON.stringify({ label, at: new Date().toISOString(), node: process.version, userAgent, total, flows }, null, 2) + '\n');
  console.log('\nwrote', path.relative(root, out));
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await ctx?.close();
  srv?.close();
}
