// A/B latency of the calls an agent makes, over the real path (client -> native host -> service worker -> tools), for two builds of the extension at once:
// two headless Chromiums (one per build) in this process, the two taken in turns round after round (ABBA...), so that a change in the machine's load hits both alike. What it
// answers is "does this change slow an ordinary action down?": the median overhead of B over A of each call, and how far the medians of the rounds are apart (the noise).
//   node bench/real/snapshot.mjs <sha> /tmp/scb-<sha>                                   a build to compare with: the extension folder of a frozen commit
//   node bench/ab-latency.js <extension dir A> <extension dir B> <label> [--n 12] [--rounds 6] [--ops 'click (ref),type'] [--perm act|sensitive]
// (An extension dir is a folder with manifest.json, or `tree` for this checkout's extension/.) Writes every sample to bench/results/ab-<label>.raw.json (git-ignored). Headless, throwaway profiles and a private bridge dir: it never touches your browser.
import os from 'node:os';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const [dirA, dirB, label, ...rest] = process.argv.slice(2);
if (!dirA || !dirB || !/^[\w.-]+$/.test(label ?? '')) { console.error('usage: node bench/ab-latency.js <extension dir A> <extension dir B> <label: letters, digits, _ . - only> [--n 12] [--rounds 6] [--ops "click (ref),type"] [--perm act|sensitive]'); process.exit(2); }
const opt = (k, d) => { const i = rest.indexOf(`--${k}`); return i >= 0 ? rest[i + 1] : d; };
const N = Number(opt('n', 12)), ROUNDS = Number(opt('rounds', 6)), ONLY = opt('ops', '').split(',').filter(Boolean);
const PERM = opt('perm', 'act'), CONFIRM = opt('confirm', 'off');
const { launch } = await import(`${root}/test/launch.js`);
const { serve } = await import(`${root}/test/server.js`);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const median = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const p90 = a => [...a].sort((x, y) => x - y)[Math.ceil(0.9 * a.length) - 1];
const refIn = (tree, re) => tree.split('\n').find(l => re.test(l))?.match(/\[(ref_\d+)\]/)?.[1];

// A BrowserClient that takes its socket folder as an argument (bridge/client.js reads it from the environment, once, for the whole process).
function client(scHome) {
  let sock, next = 0;
  const waiting = new Map();
  const open = () => new Promise((res, rej) => {
    const dir = `${scHome}/run`;
    const f = fs.readdirSync(dir).filter(x => x.endsWith('.sock')).map(x => `${dir}/${x}`).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
    const s = net.createConnection(f);
    s.once('error', rej);
    s.once('connect', () => {
      let buf = '';
      s.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); const w = waiting.get(m.id); if (w) { waiting.delete(m.id); m.error ? w.reject(new Error(m.error)) : w.resolve(m.content); } } });
      s.write(JSON.stringify({ hello: { name: 'perf', session: undefined, who: undefined } }) + '\n');
      res(s);
    });
  });
  return {
    async call(tool, args = {}) {
      sock ??= await open();
      const id = ++next;
      return new Promise((resolve, reject) => { waiting.set(id, { resolve, reject }); sock.write(JSON.stringify({ id, tool, args }) + '\n'); });
    },
    close() { sock?.end(); },
  };
}

let srv; const V = {};
try {
  let base;
  ({ srv, base } = await serve());
  for (const [k, dir] of [['A', dirA], ['B', dirB]]) {
    const scHome = `${os.tmpdir()}/sc-ab-${label}-${k}`;
    fs.rmSync(scHome, { recursive: true, force: true });
    process.env.SC_HOME = scHome;
    const { ctx, sw } = await launch({ scHome, profile: `.profiles/ab-${label}-${k}`, ext: dir === 'tree' ? undefined : dir, permMode: PERM, confirmActions: CONFIRM });
    for (let i = 0; i < 100 && !(fs.existsSync(`${scHome}/run`) && fs.readdirSync(`${scHome}/run`).length); i++) await sleep(100);
    V[k] = { ctx, sw, c: client(scHome), R: {}, kk: 0 };
    if (PERM !== 'act') await sw.evaluate(v => chrome.storage.local.set(v), { sites: { [new URL(base).host]: true } });
  }

  const load = async (v, page) => {
    await v.c.call('navigate', { url: `${base}/${page}` });
    await sleep(300);
    const tree = text(await v.c.call('read_page', { filter: 'viewport', full: true }));
    if (page === 'gate.html') Object.assign(v.R, { plain: refIn(tree, /button "Continue"/), search: refIn(tree, /textbox "Search"/), name: refIn(tree, /textbox "Name"/), email: refIn(tree, /textbox "Email"/) });
    else if (page === 'big.html') v.R.big = tree.match(/^button .*\[(ref_\d+)\]/m)[1];
  };
  const OPS = {
    'click (ref)': { page: 'gate.html', fn: v => v.c.call('computer', { action: 'left_click', ref: v.R.plain }) },
    'type': { page: 'gate.html', fn: v => v.c.call('computer', { action: 'type', ref: v.R.search, text: 'abc' }) },
    'type (21 chars)': { page: 'gate.html', fn: v => v.c.call('computer', { action: 'type', ref: v.R.search, text: 'Roguelike Deckbuilder', clear: true }) },
    'key Enter': { page: 'gate.html', fn: v => v.c.call('computer', { action: 'key', text: 'Enter' }), before: v => v.c.call('computer', { action: 'left_click', ref: v.R.search }).catch(() => {}) },
    'form_input': { page: 'gate.html', fn: v => v.c.call('form_input', { ref: v.R.name, value: `x${v.kk++}` }) },
    'batch of 5': { page: 'gate.html', fn: v => v.c.call('browser_batch', { actions: [
      { tool: 'computer', args: { action: 'left_click', ref: v.R.plain } }, { tool: 'form_input', args: { ref: v.R.name, value: `y${v.kk++}` } },
      { tool: 'computer', args: { action: 'left_click', ref: v.R.plain } }, { tool: 'form_input', args: { ref: v.R.email, value: `y${v.kk++}@x.org` } },
      { tool: 'computer', args: { action: 'left_click', ref: v.R.plain } }] }) },
    'click (big page)': { page: 'big.html', fn: v => v.c.call('computer', { action: 'left_click', ref: v.R.big }) },
    'read_page (big)': { page: 'big.html', fn: v => v.c.call('read_page', { filter: 'interactive', full: true }), settle: 1700 },
    'navigate': { page: null, fn: v => v.c.call('navigate', { url: `${base}/form.html` }) },
    'navigate (data page)': { page: null, fn: v => v.c.call('navigate', { url: `${base}/pending.html` }) },
    'navigate (frame page)': { page: null, fn: v => v.c.call('navigate', { url: `${base}/frame.html` }) },
    'find': { page: 'gate.html', fn: v => v.c.call('find', { query: 'Continue' }), settle: 1700 },
    'get_page_text': { page: 'gate.html', fn: v => v.c.call('get_page_text', {}), settle: 1700 },
  };
  const names = Object.keys(OPS).filter(o => !ONLY.length || ONLY.includes(o));
  const S = { A: Object.fromEntries(names.map(o => [o, []])), B: Object.fromEntries(names.map(o => [o, []])) };
  const per = Object.fromEntries(names.map(o => [o, { A: [], B: [] }]));     // per round medians
  const order = r => r % 2 ? ['B', 'A'] : ['A', 'B'];
  for (let round = 0; round < ROUNDS; round++) {
    for (const o of names) {
      const op = OPS[o];
      for (const k of order(round)) {
        const v = V[k];
        if (op.page) await load(v, op.page);
        else await v.c.call('navigate', { url: `${base}/gate.html` });
        await op.before?.(v);
        if (op.settle) await sleep(op.settle);
        await op.fn(v); await op.fn(v);                       // warm-up
        const mine = [];
        for (let i = 0; i < N; i++) {
          if (op.before && o === 'key Enter') await op.before(v);
          const t0 = performance.now();
          await op.fn(v);
          mine.push(performance.now() - t0);
        }
        S[k][o].push(...mine); per[o][k].push(median(mine));
      }
    }
  }
  const out = { label, dirA, dirB, N, ROUNDS, S, per };
  fs.writeFileSync(path.join(root, `bench/results/ab-${label}.raw.json`), JSON.stringify(out));
  const w = Math.max(...names.map(o => o.length));
  console.log(`${label}: A=${dirA}  B=${dirB}   n=${N} x ${ROUNDS} rounds = ${N * ROUNDS} samples per cell; median ms (p90); overhead of B over A; round-to-round spread of the medians`);
  console.log(`${'op'.padEnd(w)}  ${'A'.padStart(14)} ${'B'.padStart(14)}  ${'B vs A'.padStart(16)}   spread A / B`);
  for (const o of names) {
    const a = median(S.A[o]), b = median(S.B[o]), sp = k => { const m = per[o][k]; return (Math.max(...m) - Math.min(...m)); };
    console.log(`${o.padEnd(w)}  ${`${a.toFixed(1)} (${p90(S.A[o]).toFixed(0)})`.padStart(14)} ${`${b.toFixed(1)} (${p90(S.B[o]).toFixed(0)})`.padStart(14)}  ${`${b - a >= 0 ? '+' : ''}${(b - a).toFixed(1)} ms ${(100 * (b - a) / a).toFixed(1)}%`.padStart(16)}   ${sp('A').toFixed(1)} / ${sp('B').toFixed(1)}`);
  }
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  for (const v of Object.values(V)) { v.c.close(); await v.ctx?.close(); }
  srv?.close();
}
