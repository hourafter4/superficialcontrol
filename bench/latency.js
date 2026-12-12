// End-to-end latency of the calls an agent makes, on the real path:
// BrowserClient -> native host -> service worker -> tools (CDP + content.js).
// Launches its own headless Chromium (throwaway profile, private bridge dir), so it never touches your browser.
//   node bench/latency.js [--n 20] [--label run]
// Each call gets one untimed warm-up, then --n timed runs. Prints median and p90 in ms and writes every sample to
// bench/results/latency-<label>.raw.json (git-ignored): run it before and after a change under different labels.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

const { values: { n, label } } = parseArgs({ options: { n: { type: 'string', default: '20' }, label: { type: 'string', default: 'run' } } });
const N = Number(n);
if (!Number.isInteger(N) || N < 1 || !/^[\w.-]+$/.test(label)) {
  console.error('usage: node bench/latency.js [--n <iterations, default 20>] [--label <letters, digits, _ . - only>]');
  process.exit(2);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SC_HOME = `${os.tmpdir()}/sc-latency`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;          // before bridge/client.js is imported: otherwise it would drive the user's live bridge
const { launch } = await import('../test/launch.js');
const { serve } = await import('../test/server.js');
const { BrowserClient } = await import('../bridge/client.js');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const median = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const p90 = a => [...a].sort((x, y) => x - y)[Math.ceil(0.9 * a.length) - 1];      // nearest rank

let srv, ctx, client;
try {
  let base, sw;
  ({ srv, base } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/latency' }));
  const userAgent = await sw.evaluate(() => navigator.userAgent);
  for (let i = 0; i < 100 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
  client = new BrowserClient('latency-bench');
  const call = (tool, args) => client.call(tool, args);

  let page;
  const open = async p => { await call('navigate', { url: `${base}/${p}` }); page = p; };
  const results = [];
  const measure = async (name, tool, args = {}) => {
    await call(tool, args);                                  // warm-up
    const samples = [];
    let reply;
    for (let i = 0; i < N; i++) {
      const t0 = performance.now();
      reply = await call(tool, args);
      samples.push(+(performance.now() - t0).toFixed(2));
    }
    const r = { name, page, tool, args, median: median(samples), p90: p90(samples), chars: text(reply).length, samples };
    results.push(r);
    const what = `${name} (${page})`;
    console.error(`${what.padEnd(46)} median ${r.median.toFixed(1).padStart(7)} ms   p90 ${r.p90.toFixed(1).padStart(7)} ms`);
  };

  await open('form.html');                                   // the first call opens this session's tab
  await measure('tabs_context', 'tabs_context');
  // full: a repeated read of an unchanged page answers "unchanged", and it is the whole read that is timed here.
  await measure('read_page interactive', 'read_page', { filter: 'interactive', full: true });
  await open('big.html');
  await measure('read_page interactive', 'read_page', { filter: 'interactive', full: true });
  await measure('read_page viewport', 'read_page', { filter: 'viewport', full: true });
  await measure('get_page_text', 'get_page_text');
  // The click needs a button that does not navigate. form.html's only button submits the form, so it goes to a row button of big.html.
  const ref = text(await call('read_page', { filter: 'viewport', full: true })).match(/^button .*\[(ref_\d+)\]/m)?.[1];
  if (!ref) throw new Error('no button in the viewport listing of big.html');
  await measure('computer left_click (button)', 'computer', { action: 'left_click', ref });
  await open('form.html');
  await measure('computer key Tab', 'computer', { action: 'key', text: 'Tab' });
  await measure('navigate', 'navigate', { url: `${base}/form.html` });

  const rows = results.map(r => [r.name, r.page, r.median.toFixed(1), r.p90.toFixed(1)]);
  const head = ['call', 'page', 'median ms', 'p90 ms'];
  const w = head.map((h, i) => Math.max(h.length, ...rows.map(r => r[i].length)));
  const line = r => `| ${r.map((c, i) => i < 2 ? c.padEnd(w[i]) : c.padStart(w[i])).join(' | ')} |`;
  console.log(`n=${N} after one warm-up each, label=${label}\n`);
  console.log([line(head), `| ${w.map((x, i) => i < 2 ? '-'.repeat(x) : `${'-'.repeat(x - 1)}:`).join(' | ')} |`, ...rows.map(line)].join('\n'));

  const out = path.join(root, `bench/results/latency-${label}.raw.json`);
  fs.writeFileSync(out, JSON.stringify({ label, n: N, at: new Date().toISOString(), node: process.version, userAgent, results }, null, 2));
  console.log('\nwrote', path.relative(root, out));
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  client?.close();
  await ctx?.close();
  srv?.close();
}
