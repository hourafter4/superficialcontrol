import os from 'node:os';
// Dropdowns the page draws itself (hn.algolia.com: downshift; cvbankas.lt: a div that replaces the <select>): the listing shows them with their value and, once
// open, their options, and form_input picks an option by its text with real clicks, checks that the page took it, and leaves the list as it found it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-dropdowns`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, srv, base, A;
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const ref = (tree, re) => {
  const line = tree.split('\n').find(l => re.test(l));
  assert.ok(line, `no line matching ${re} in:\n${tree}`);
  return line.match(/\[(ref_\d+)\]/)[1];
};
const fails = p => p.then(() => 'did not fail', e => e.message);
const pageText = async () => text(await A.call('get_page_text', {}));
const tree = async () => text(await A.call('read_page', { full: true }));

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx } = await launch({ scHome: SC_HOME, profile: '.profiles/dropdowns' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await new Promise(r => setTimeout(r, 100));
  A = new BrowserClient('dropdowns');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

test('a combobox that holds its list shows its options once it is open, the chosen one marked; a button that opens a list is a combobox with a value', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/dropdowns.html` }));
  assert.match(nav, /^combobox "All time" \[ref_\d+\] expanded=false$/m);
  assert.match(nav, /^combobox "Sort by" \[ref_\d+\] value="Newest" expanded=false$/m);
  assert.match(nav, /^button "Contents" \[ref_\d+\]$/m, 'a focusable box followed by a menu of links is not a dropdown');
  const open = text(await A.call('computer', { action: 'left_click', ref: ref(nav, /combobox "All time"/) }));
  assert.match(open, /^~ combobox "All time" \[ref_\d+\] expanded=true$/m);
  assert.match(open, /^\+ option "All time" \[ref_\d+\] selected$/m);
  for (const t of ['Last 24h', 'Past Week', 'Past Month', 'Past Year']) assert.match(open, new RegExp(`^\\+ option "${t}" \\[ref_\\d+\\]$`, 'm'), t);
  const year = ref(open, /option "Past Year"/);
  await A.call('computer', { action: 'left_click', ref: year });                      // the option is a ref like any other
  assert.match(await pageText(), /when Past Year/);
  assert.match(await tree(), /^combobox "Past Year" \[ref_\d+\] expanded=false$/m);
});

// A box is a dropdown on evidence (a role, aria-haspopup, aria-expanded, or a popup of options after it), not because a list follows it: what it holds is listed, and its text
// is not given away as the name of something else.
test('a focusable section with controls in it, a code block and a header over a list that is page content are not dropdowns', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/dropdowns.html` }));
  assert.match(nav, /^button "Inside button" \[ref_\d+\]$/m, 'the controls inside a focusable section are listed');
  assert.match(nav, /^link "Inside link" \[ref_\d+\]$/m);
  assert.match(nav, /^button "npm install foo" \[ref_\d+\]$/m, 'a code block is not a combobox');
  assert.match(nav, /^button "Requirements" \[ref_\d+\]$/m, 'nor a header over a visible list, and the list before it does not name it');
  assert.doesNotMatch(nav, /combobox "(Install it|First note|Requirements)|value="(npm install|Inside|Requirements)/);
  assert.match(nav, /^Page text:\n[\s\S]*Install it:/m, 'what is said above a code block is still page text');
});

test('form_input picks an option of a combobox by its text, and says what it shows now', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/dropdowns.html` }));
  assert.equal(text(await A.call('form_input', { ref: ref(nav, /combobox "All time"/), value: 'Past Year' })), 'combobox "All time": picked "Past Year"; it shows "Past Year" now');
  assert.match(await pageText(), /when Past Year/);
  assert.match(await tree(), /^combobox "Past Year" \[ref_\d+\] expanded=false$/m, 'the list is shut');
});

test('a list the page makes at the end of the body is found through the button that points to it; case and accents do not matter, and a value it already shows is left alone', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/dropdowns.html` }));
  const sort = ref(nav, /combobox "Sort by"/);
  assert.equal(text(await A.call('form_input', { ref: sort, value: 'oldest' })), 'combobox "Sort by": picked "Oldest"; it shows "Oldest" now');
  assert.match(await pageText(), /sort Oldest/);
  assert.equal(text(await A.call('form_input', { ref: sort, value: 'Oldest' })), 'combobox "Sort by": already shows "Oldest"');
  assert.match(await fails(A.call('form_input', { ref: sort, value: 'Cheapest' })), /^no option "Cheapest" in combobox "Sort by"; options: Newest, Oldest, Most popular$/);
  assert.match(await tree(), /^combobox "Sort by" \[ref_\d+\] value="Oldest" expanded=false$/m, 'the list the refusal opened is shut again');
});

test('form_input does not say it set a dropdown whose page ignored the click, and leaves its list shut', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/dropdowns.html?stuck` }));
  assert.match(await fails(A.call('form_input', { ref: ref(nav, /combobox "All time"/), value: 'Past Year' })),
    /^clicked "Past Year", but combobox "All time" still shows "All time": the page did not take it/);
  assert.match(await tree(), /^combobox "All time" \[ref_\d+\] expanded=false$/m);
});

test('a <select> that the page swaps for a widget of its own: the widget is listed under the old name, the old ref says what stands in for it, and form_input picks by text', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/swapped.html` }));
  const old = ref(nav, /combobox "Darbo sritis"/);
  assert.match(nav, /^combobox "Darbo sritis" \[ref_\d+\] value="Pasirinkite"$/m, 'a native select first');
  const swap = text(await A.call('computer', { action: 'left_click', ref: ref(nav, /button "Atsisakyti visų"/) }));
  assert.match(swap, new RegExp(`^- combobox "Darbo sritis" \\[${old}\\] value="Pasirinkite"$`, 'm'));
  const now = swap.match(/^\+ combobox "Darbo sritis" \[(ref_\d+)\] value="Pasirinkite" expanded=false$/m)?.[1];
  assert.ok(now, `the widget is listed with the select's name:\n${swap}`);
  assert.equal(await fails(A.call('form_input', { ref: old, value: 'Finansai' })),
    `${old} is hidden now (the page no longer shows it). Now listed with that name: combobox "Darbo sritis" [${now}] value="Pasirinkite" expanded=false. Re-read the page.`);

  assert.equal(text(await A.call('form_input', { ref: now, value: 'Informacinės technologijos' })), 'combobox "Darbo sritis": picked "Informacinės technologijos"; it shows "Informacinės technologijos" now');
  assert.match(await pageText(), /chosen 76/);
  assert.match(await tree(), /^combobox "Darbo sritis" \[ref_\d+\] value="Informacinės technologijos" expanded=false$/m, 'a list of checkboxes stays open after a tick: it was shut again');
  assert.equal(text(await A.call('form_input', { ref: now, value: 'Informacinės technologijos' })), 'combobox "Darbo sritis": already shows "Informacinės technologijos"');
  assert.match(await pageText(), /chosen 76$/m, 'set, not toggled');

  assert.match(text(await A.call('form_input', { ref: now, value: 'finansai' })), /picked "Finansai"; it shows "Informacinės technologijos, Finansai" now$/);
  assert.match(await pageText(), /chosen 76,390/);
  assert.equal(await fails(A.call('form_input', { ref: now, value: 'Medicina' })),
    'no option "Medicina" in combobox "Darbo sritis"; options: Administravimas, Informacinės technologijos, Finansai, Apsauga');
  assert.match(await tree(), /^combobox "Darbo sritis" \[ref_\d+\] value="Informacinės technologijos, Finansai" expanded=false$/m);
});
