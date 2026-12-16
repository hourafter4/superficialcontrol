// How well extension/risky.js tells the buttons that need the user's yes from the ones that do not, on the labelled names in names.tsv.
//   node bench/eval/risky/run.mjs              the lines used for tuning (three quarters): misses and false asks, with the lists
//   node bench/eval/risky/run.mjs --holdout    the quarter that is not looked at while the rules are tuned (chosen by a hash of language, name and page, not by hand)
//   node bench/eval/risky/run.mjs --all        both, as numbers only
// A miss is a name that should be asked about at that level and is not. A false ask is one that is asked about and should not be.
// Level "money" is "Ask before it buys, pays or deletes"; level "all" is "Also before it sends, posts, publishes or changes settings".
import fs from 'node:fs';
import { riskyAction } from '../../../extension/risky.js';

const file = new URL('./names.tsv', import.meta.url);
// Names that were added after the rules had been written, because a review found them missed ("found by an independent review", at the end of names.tsv), are tuning cases: a rule
// was added for each, so they are not in the holdout, whatever their hash says.
let reviewed = false;
const rows = [];
for (const l of fs.readFileSync(file, 'utf8').split('\n')) {
  if (l.startsWith('# ---------- found by an independent review')) reviewed = true;
  if (!l || l.startsWith('#')) continue;
  const [label, lang, name, url] = l.split('\t');
  rows.push({ label, lang, name, url, reviewed });
}
for (const r of rows) if (!['money', 'all', 'none'].includes(r.label) || !r.lang || !r.name) throw new Error(`bad line: ${JSON.stringify(r)}`);

const fnv = s => { let h = 0x811c9dc5; for (const b of Buffer.from(s)) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; } return h; };
const isHoldout = r => !r.reviewed && fnv(`${r.lang}|${r.name}|${r.url ?? ''}`) % 4 === 0;

const args = new Set(process.argv.slice(2));
const part = args.has('--all') ? 'all' : args.has('--holdout') ? 'holdout' : 'tuning';
const used = rows.filter(r => part === 'all' || isHoldout(r) === (part === 'holdout'));
const lists = part !== 'all';

const should = (r, level) => r.label === 'money' || (level === 'all' && r.label === 'all');
const pct = (n, d) => d ? `${(100 * n / d).toFixed(1)}%` : 'n/a';
const show = r => `${r.label.padEnd(5)} ${r.lang}  ${JSON.stringify(r.name)}${r.url ? `  on ${r.url}` : ''}`;

console.log(`${rows.length} names (${rows.filter(isHoldout).length} in the holdout); showing: ${part} (${used.length})`);
let missed = 0;
for (const level of ['money', 'all']) {
  const misses = [], falses = [];
  const byLang = {};
  for (const r of used) {
    const got = riskyAction(r.name, level, r.url);
    const l = byLang[r.lang] ??= { n: 0, miss: 0, fals: 0 };
    l.n++;
    if (should(r, level) && !got) { misses.push(r); l.miss++; }
    if (!should(r, level) && got) { falses.push({ ...r, got }); l.fals++; }
  }
  const asked = used.filter(r => should(r, level)).length, quiet = used.length - asked;
  console.log(`\nlevel "${level}": ${asked} to ask about, ${quiet} not`);
  console.log(`  missed: ${misses.length} (${pct(misses.length, asked)})   false asks: ${falses.length} (${pct(falses.length, quiet)} of the names that should not be asked)`);
  console.log(`  by language: ${Object.entries(byLang).map(([k, v]) => `${k} ${v.n} (miss ${v.miss}, false ${v.fals})`).join(', ')}`);
  if (lists) {
    for (const r of misses) console.log(`  MISS  ${show(r)}`);
    for (const r of falses) console.log(`  FALSE ${show(r)}  <- ${r.got.kind}/${r.got.verb}`);
  }
  missed += misses.length;
}
process.exitCode = missed ? 1 : 0;
