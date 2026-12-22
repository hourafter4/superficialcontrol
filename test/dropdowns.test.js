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

// A dropdown is as strict as a <select>: the option that says what it was given, as it says it (case and accents aside), and no other. A part of an option is not the option
// ("Male" is a part of "Female", "No" of "Not applicable"), nor is a part of what the control shows ("Lithuania" of "Vilnius, Lithuania"), and one of two that say the same is not
// told from the other. The reply is then what the list offers, and nothing was clicked.
test('form_input takes the option that says what it was given, and no other: not a part of one, not one of two', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/choosing.html` }));
  const at = n => ref(nav, new RegExp(`combobox "${n}"`));
  assert.equal(text(await A.call('form_input', { ref: at('Location'), value: 'Lithuania' })), 'combobox "Location": picked "Lithuania"; it shows "Lithuania" now', 'not "already shows Vilnius, Lithuania"');
  assert.match(await pageText(), /loc => LT/);
  assert.equal(await fails(A.call('form_input', { ref: at('Gender'), value: 'Male' })), 'no option "Male" in combobox "Gender"; options: Female, Non-binary');
  assert.equal(await fails(A.call('form_input', { ref: at('Smoker'), value: 'No' })), 'no option "No" in combobox "Smoker"; options: Not applicable, Yes');
  assert.equal(await fails(A.call('form_input', { ref: at('Posted'), value: 'Past' })), 'no option "Past" in combobox "Posted"; options: Past Week, Past Month, Past Year, Any time', 'those that have the words come first');
  assert.equal(await fails(A.call('form_input', { ref: at('Posted'), value: 'year' })), 'no option "year" in combobox "Posted"; options: Past Year, Any time, Past Week, Past Month');
  assert.equal(await fails(A.call('form_input', { ref: at('Region'), value: 'Georgia' })), '"Georgia" is the text of 2 options of combobox "Region" (Europe, USA): form_input cannot tell them apart. Click the one you want');
  assert.equal(await fails(A.call('form_input', { ref: at('Posted'), value: ' ' })), 'combobox "Posted" is a dropdown: form_input needs the text of the option to choose, and the value is empty');
  const now = await pageText();
  assert.match(now, /loc => LT/);
  assert.doesNotMatch(now, /gen =>|smk =>|geo =>|pst =>/, 'nothing was clicked');
  assert.doesNotMatch(await tree(), /expanded=true/, 'and the lists the refusals opened are shut');
  assert.equal(text(await A.call('form_input', { ref: at('Posted'), value: 'past year' })), 'combobox "Posted": picked "Past Year"; it shows "Past Year" now', 'case does not matter');
});

test('what a dropdown says is given in part, and an option is called what the listing calls it', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/choosing.html` }));
  const at = n => ref(nav, new RegExp(`combobox "${n}"`));
  assert.equal(await fails(A.call('form_input', { ref: at('Notes'), value: 'Other' })), `no option "Other" in combobox "Notes"; options: ${'x'.repeat(79)}…, Short`);
  // block children are words apart in the listing ("Past Year 3"), and a name from the listing is what to give
  const open = text(await A.call('computer', { action: 'left_click', ref: at('Rated') }));
  assert.match(open, /^\+ option "Past Year 3" \[ref_\d+\]$/m);
  await A.call('computer', { action: 'left_click', ref: at('Rated') });
  assert.equal(text(await A.call('form_input', { ref: at('Rated'), value: 'Past Year 3' })), 'combobox "Rated": picked "Past Year 3"; it shows "Past Year 3" now');
});

test('a box to type in that offers a list is typed into, and the reply says that no option was chosen', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/choosing.html` }));
  assert.equal(text(await A.call('form_input', { ref: ref(nav, /combobox "City"/), value: 'Vil' })), 'combobox "City": value set (typed only: pick an option from the list)');
});

// downshift marks as selected the option the pointer is over: after a click that the page ignored, "selected" is where the pointer is, and says nothing of the choice.
test('an option that is marked because the pointer is over it is not taken for a choice that was made', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/hovering.html` }));
  assert.match(await fails(A.call('form_input', { ref: ref(nav, /combobox "Plan"/), value: 'Pro' })), /^clicked "Pro", but combobox "Plan" still shows "Free": the page did not take it/);
  assert.match(await tree(), /^combobox "Plan" \[ref_\d+\] value="Free" expanded=false$/m, 'and its list is shut');
});

// A page that draws the widget again for each value (a new element: the old ref is gone, the address is the same) was said to have "gone on to another page", picked or not.
test('a dropdown that the page draws again is found again, and what it shows is checked; one that is gone is said to be gone, not to be another page', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/remount.html` }));
  assert.equal(text(await A.call('form_input', { ref: ref(nav, /combobox "Plan"/), value: 'Pro' })), 'combobox "Plan": picked "Pro"; it shows "Pro" now');
  assert.match(await pageText(), /chose Pro/);
  const refused = text(await A.call('navigate', { url: `${base}/remount.html?reject` }));
  assert.match(await fails(A.call('form_input', { ref: ref(refused, /combobox "Plan"/), value: 'Pro' })), /^clicked "Pro", but combobox "Plan" still shows "Free": the page did not take it/, 'drawn again with the old value');
  const gone = text(await A.call('navigate', { url: `${base}/remount.html?gone` }));
  const reply = text(await A.call('form_input', { ref: ref(gone, /combobox "Plan"/), value: 'Pro' }));
  assert.equal(reply, 'combobox "Plan": picked "Pro", but combobox "Plan" is not on the page now, so it could not be checked (read_page shows what is there)');
  assert.match(await pageText(), /Plan: Pro/);
});

// A dropdown's list that no click closes: Escape would close the dialog it is in, and its form. The reply says that the list is still open, and the page is left alone.
test('a list that clicks do not close is left open and said to be, not closed with Escape', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/swapped.html?sticky` }));
  await A.call('computer', { action: 'left_click', ref: ref(nav, /button "Atsisakyti visų"/) });
  const now = (await tree()).match(/combobox "Darbo sritis" \[(ref_\d+)\] value="Pasirinkite" expanded=false/)[1];
  assert.equal(text(await A.call('form_input', { ref: now, value: 'Finansai' })), 'combobox "Darbo sritis": picked "Finansai"; it shows "Finansai" now (its list is still open: click it to close it)');
  assert.match(await pageText(), /escapes 0/, 'no key was pressed');
});

// What was listed together is not the same control: the old ref of a hidden Remove button does not become the next row's.
test('the old ref of a hidden control does not point at the control of another row that has the same name', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/dupnames.html` }));
  const all = re => nav.split('\n').filter(l => re.test(l)).map(l => l.match(/\[(ref_\d+)\]/)[1]);
  const [removeA, removeB] = all(/button "Remove"/), [deleteA, deleteB] = all(/button "Delete"/);
  await A.call('computer', { action: 'left_click', ref: ref(nav, /button "Collapse A"/) });
  const row = await fails(A.call('computer', { action: 'left_click', ref: removeA }));
  assert.equal(row, `${removeA} is hidden now (the page no longer shows it). Other controls with that name: ${removeB} (they may be in other rows). Re-read the page.`);
  const card = await fails(A.call('computer', { action: 'left_click', ref: deleteA }));
  assert.equal(card, `${deleteA} is hidden now (the page no longer shows it). Other controls with that name: ${deleteB} (they may be in other rows). Re-read the page.`);
});

// A sign-up form's Month (accounts.google.com once said that a pick had failed, with March chosen): where and when the page writes the choice is the page's own.
const pickMarch = async how => {
  await A.call('navigate', { url: `${base}/month.html?${how}` });
  return fails(A.call('form_input', { ref: ref(await tree(), new RegExp(`combobox "${how}"`)), value: 'March' }).then(r => { throw new Error(text(r).split('\n')[0]); }));
};
test('a choice that the page writes a while after its list has gone is waited for', async () => {
  assert.equal(await pickMarch('late'), 'combobox "late": picked "March"; it shows "Month March" now');
});
test('a choice written beside the element that has the role, or where assistive technology is not told of it, is seen', async () => {
  for (const how of ['beside', 'sheet', 'hushed']) assert.equal(await pickMarch(how), `combobox "${how}": picked "March"; it shows beside the control now`, how);
  assert.equal(await pickMarch('contents'), 'combobox "contents": picked "March"; it shows "Month March" now');
  assert.match(await tree(), /combobox "contents" \[ref_\d+\] value="Month March"/, 'and the listing says what a box without one of its own shows');
});
test('a list that closes and takes nothing is still a failure', async () => {
  for (const how of ['deaf', 'framed']) assert.match(await pickMarch(how), new RegExp(`^clicked "March", but combobox "${how}" still shows "Month": the page did not take it`), how);
});

