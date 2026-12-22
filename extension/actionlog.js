// The action log: one line for each call an agent makes, kept on this computer for the user to read in the side panel (sw.js keeps it, sidepanel.js shows it). Pure (no chrome.* calls), so that it
// runs under Node for tests, as risky.js does. What is written down is who did what, on which page and to which element, and how it went. What is typed or set is never written down: a field
// is named by its role and name, a field that holds a secret is only said to be one, and text is counted, not kept. No page text, no screenshots.

export const LOG_MAX = 2000;          // entries kept: the newest
export const LOG_DAYS = 7;            // and none older than this

// One line of a page's or an agent's words: no control characters, cut short.
const one = (v, n) => { const t = [...String(v ?? '').replace(/[\s\p{C}]+/gu, ' ').trim()]; return t.length > n ? `${t.slice(0, n - 1).join('')}…` : t.join(''); };
const noRefs = s => String(s).replace(/\s*\[ref_\w+\]/g, '');
// A plain element is named by its tag and by what it says (hit() in content.js): the tag is kept, its words are the page's.
const noWords = s => s.replace(/^(<[^<>]*>) .*$/s, '$1');

// The page an action was made on: its address without the query string and the fragment (origin and path). An address that carries its content (data:, javascript:) is only said to be one.
const BROWSER_PAGES = /^(chrome|chrome-untrusted|chrome-extension|edge|brave|devtools):$/;
export function placeOf(url) {
  let u;
  try { u = new URL(String(url)); } catch { return ''; }
  if (/^https?:$/.test(u.protocol)) return one(u.origin + u.pathname, 300);
  if (u.protocol === 'about:') return `about:${u.pathname}`;
  if (u.protocol === 'file:') return one(`file://${u.pathname}`, 300);
  return BROWSER_PAGES.test(u.protocol) ? one(`${u.protocol}//${u.host}${u.pathname}`, 300) : u.protocol;
}

// What an action was about, in the words the page listing uses: its role and name. A field that holds a secret (a password, a card, a one-time code) is not named: it is only said to be one.
const SECRET = new Map([['password', 'a password field'], ['card', 'a card field'], ['otp', 'a one-time-code field'], ['pin', 'a PIN field']]);
// loc: where tools.js located a control (its desc is `role "name"`, or `(x, y) on role "name" [ref_N]` for a point), with what the page said it is (loc.seen).
export const subject = loc => SECRET.get(loc?.seen?.field) ?? one(noWords(noRefs(loc?.desc ?? '').replace(/^\(\d+, \d+\) on /, '').replace(/ ""$/, '')), 100);
// seen: what the page said has the focus (aim in content.js): where a key goes, or text typed without a ref.
export const seenSubject = seen => !seen || seen.error ? '' : SECRET.get(seen.field) ?? one(seen.role ? `${seen.role}${seen.name ? ` ${JSON.stringify(seen.name)}` : ''}` : '', 100);
export const coveredBy = loc => one(`covered by ${noWords(noRefs(loc.covered))}`, 120);
// A value that was typed or set: how long it was, never what it was.
export const valueSays = v => typeof v === 'string' ? `${[...v].length} character${[...v].length === 1 ? '' : 's'}` : '';

// How it went: done; allowed (the user was asked about this action and said Allow); refused (the user did not allow the site, or the field: sw.js says so on the error); denied (the user did not
// allow this action); covered (something was on top of the control, so no click was made); error. e: what the call threw, or null.
export const outcomeOf = (e, allowed) => !e ? (allowed ? 'allowed' : 'done') : e.refusal === 'site' ? 'refused' : e.refusal === 'act' ? 'denied' : e.covered ? 'covered' : 'error';
// An error as one short line, without anything quoted in it: a page's words, and what was typed, are quoted in the messages (a field that did not keep its value says what it shows now).
// A key that is no key is quoted as it was sent, so its own quotes and backslashes would get past that: all of it goes.
export const errorSays = e => one(String(e?.message ?? e ?? '').split('\n')[0].replace(/^unknown key ".*/, 'unknown key …').replace(/"(?:[^"\\]|\\.)*"|“[^”]*”/g, '…').replace(/; options:.*$/, ''), 120);

// The entry for a finished call: { t, a, c, act, url, el, note, out, err }. rec: what the call filled in as it went ({ act, url, el, note, allowed }).
export function entryOf(rec, agent, color, e, now) {
  const out = outcomeOf(e, rec.allowed), el = one(rec.el, 100), note = one(rec.note, 120);
  return { t: now, a: one(agent, 60), c: color, act: one(rec.act, 40), url: placeOf(rec.url), ...(el && { el }), ...(note && { note }), out, ...(out === 'error' && { err: errorSays(e) }) };
}

// What is kept: not older than LOG_DAYS, and not more than max.
export const pruned = (entries, now, max = LOG_MAX) => {
  const kept = entries.filter(e => now - e.t < LOG_DAYS * 86400000);
  return kept.length > max ? kept.slice(-max) : kept;
};
