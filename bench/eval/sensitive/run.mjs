// How well extension/sensitive.js tells the addresses that need the user's question from the ones that do not, on the labelled addresses in urls.tsv.
//   node bench/eval/sensitive/run.mjs              the lines used for tuning (three quarters): missed sensitive addresses (target 0) and false prompts, with the lists
//   node bench/eval/sensitive/run.mjs --holdout    the quarter that is not looked at while the rules are tuned (chosen by a hash of the address, not by hand)
//   node bench/eval/sensitive/run.mjs --all        both, as numbers only
// A miss is a sensitive address that the check lets by (an agent would read it without asking). A false prompt is an ordinary address that it asks about.
import fs from 'node:fs';
import { sensitiveUrl } from '../../../extension/sensitive.js';

const file = new URL('./urls.tsv', import.meta.url);
const rows = fs.readFileSync(file, 'utf8').split('\n').filter(l => l && !l.startsWith('#')).map(l => {
  const [label, category, url] = l.split('\t');
  return { label, category, url };
});
for (const r of rows) if (!['S', 'O'].includes(r.label) || !r.category || !/^https?:\/\//.test(r.url ?? '')) throw new Error(`bad line: ${JSON.stringify(r)}`);
if (new Set(rows.map(r => r.url)).size !== rows.length) throw new Error('an address is labelled twice');

const fnv = s => { let h = 0x811c9dc5; for (const b of Buffer.from(s)) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; } return h; };
const isHoldout = r => fnv(r.url) % 4 === 0;

const args = new Set(process.argv.slice(2));
const part = args.has('--all') ? 'all' : args.has('--holdout') ? 'holdout' : 'tuning';
const used = rows.filter(r => part === 'all' || isHoldout(r) === (part === 'holdout'));
const lists = part !== 'all';

const pct = (n, d) => d ? `${(100 * n / d).toFixed(1)}%` : 'n/a';
const sens = used.filter(r => r.label === 'S'), ord = used.filter(r => r.label === 'O');
const misses = sens.filter(r => !sensitiveUrl(r.url).sensitive);
const falses = ord.map(r => ({ ...r, got: sensitiveUrl(r.url) })).filter(r => r.got.sensitive);

console.log(`${rows.length} addresses (${rows.filter(r => r.label === 'S').length} sensitive, ${rows.filter(r => r.label === 'O').length} ordinary; ${rows.filter(isHoldout).length} in the holdout); showing: ${part} (${used.length})`);
console.log(`\nsensitive: ${sens.length}   missed: ${misses.length} (${pct(misses.length, sens.length)})`);
console.log(`ordinary:  ${ord.length}   false prompts: ${falses.length} (${pct(falses.length, ord.length)})`);

const by = (list, key) => { const m = {}; for (const r of list) m[key(r)] = (m[key(r)] ?? 0) + 1; return m; };
const kinds = by(sens, r => r.category.split('/')[0]), kindMiss = by(misses, r => r.category.split('/')[0]);
console.log('\nsensitive by kind (missed):  ' + Object.keys(kinds).map(k => `${k} ${kinds[k]} (${kindMiss[k] ?? 0})`).join(', '));
const lands = by(sens, r => r.category.split('/')[1] ?? '-');
console.log('sensitive by country: ' + Object.entries(lands).map(([k, n]) => `${k} ${n}`).join(', '));
const tags = by(ord, r => r.category), tagFalse = by(falses, r => r.category);
console.log('ordinary by kind (false prompts):  ' + Object.keys(tags).map(k => `${k} ${tags[k]} (${tagFalse[k] ?? 0})`).join(', '));

if (lists) {
  for (const r of misses) console.log(`MISS   ${r.category.padEnd(18)} ${r.url}`);
  for (const r of falses) console.log(`FALSE  ${r.category.padEnd(18)} ${r.url}   <- ${r.got.why}`);
}
process.exitCode = misses.length ? 1 : 0;
