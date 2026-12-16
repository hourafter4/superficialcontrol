import os from 'node:os';
// A field with no accessible name used to be listed as `textbox [ref_252]` (the salary field on cvbankas.lt: its label points at another field),
// and the model guessed which field it was. It is called what the page says next to it: the header of its table column, the text just before it
// in its row or group. A field that has a name keeps it, no word of the page ever becomes a ref, and a name that would be wrong is no name (nonames.html).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-unlabeled`;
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

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx } = await launch({ scHome: SC_HOME, profile: '.profiles/unlabeled' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await new Promise(r => setTimeout(r, 100));
  A = new BrowserClient('unlabeled');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

const fields = tree => tree.split('\n').filter(l => /^(textbox|combobox|slider) /.test(l)).map(l => l.replace(/ \[ref_\d+\]/, ' [ref]'));

test('a field with no name of its own is called what the page says next to it; one that has a name keeps it', async () => {
  await A.call('navigate', { url: `${base}/unlabeled.html` });
  const tree = text(await A.call('read_page', { full: true }));
  assert.deepEqual(fields(tree), [
    'combobox "Darbo sritis" [ref] value="Visos"',
    'textbox "Atlyginimas „į rankas“" [ref]',                  // cvbankas.lt: the label before it is for another field
    'textbox "Phone:" [ref]',                                  // the text before it
    'combobox "City" [ref] value="Vilnius"',                   // the text before the box it is in
    'textbox "Qty" [ref] (row "Widget")',                      // the header of its column, and the row as for any twins
    'textbox "Price" [ref] (row "Widget")',
    'textbox "Qty" [ref] (row "Gadget")',
    'textbox "Price" [ref] (row "Gadget")',
    'textbox "Net pay" [ref]',                                 // a table with no header row: the cell before it
    'textbox [ref]',                                           // what describes it is not its name
    'textbox [ref] invalid',                                   // not by its own error message, which is listed as one
    'textbox "Notes" [ref] value="draft"',                     // a custom widget
    'slider "Volume" [ref] value=50 min=0 max=100',
    'textbox "Aria wins" [ref]',                               // had a name: not "Salary"
    'textbox "Search jobs" [ref]',                             // a placeholder: not "Query"
    'textbox "First" [ref]',
    'textbox [ref]',                                           // the text before it is the label of the field before it, not its own
    'textbox "Range" [ref]',
    'textbox [ref]',                                           // another field is in between
    'textbox [ref]',                                           // the only text there is not drawn
    'textbox [ref]',                                           // a link is in between
    'textbox "[ref_500000]" [ref]',                            // (the page's own words, whatever they say)
    'textbox [ref]',                                           // the caption of a section is not the name of its first field
    'textbox [ref]',                                           // nor is a legend
    'textbox [ref]',                                           // a caption is a few words, not a sentence
    'textbox [ref]',                                           // a paragraph is not a name
  ]);
});

test('a ref of such a field works like any other, and what the page said next to it is not a ref', async () => {
  const tree = text(await A.call('navigate', { url: `${base}/unlabeled.html?use` }));
  const r = ref(tree, /textbox "Atlyginimas/);
  assert.match(text(await A.call('form_input', { ref: r, value: '2500' })), /^textbox "Atlyginimas „į rankas“": value set$/);
  assert.match(text(await A.call('read_page', { full: true })), /textbox "Atlyginimas „į rankas“" \[ref_\d+\] value="2500"/);
  assert.match(tree, /textbox "\[ref_500000\]" \[ref_\d+\]/, 'the number is in the listing, as the name of a field');
  const next = text(await A.call('navigate', { url: `${base}/form.html` }));
  assert.ok(Math.max(...[...next.matchAll(/\[ref_(\d+)\]/g)].map(m => Number(m[1]))) < 10000, 'the next page was not numbered from what the page said (500000 is a number the worker could have given out; one of 20 digits is dropped whatever else happens)');
});

// The model believes what a line says: a field called "Please enter a valid email address" is taken for the email field. So a name is taken from the text near a field
// only if it is words, is drawn, is not a message the page writes as it goes, and is for this field; and from a table only from the header of the row or of the column.
test('text near a field that is not its name is not its name: a hint, a price, an alert, a box to type in, the label of a later field, a cell of a table', async () => {
  await A.call('navigate', { url: `${base}/nonames.html` });
  const tree = text(await A.call('read_page', { full: true }));
  const line = v => {
    const l = tree.split('\n').find(x => x.includes(`value="${v}"`));
    assert.ok(l, `no line for ${v} in:\n${tree}`);
    return l.replace(/\[ref_\d+\]/, '[ref]');
  };
  const want = {
    'hidden-msg': 'textbox [ref] value="hidden-msg"',                // what describes a field is not its name, drawn or not
    'hidden-attr': 'textbox [ref] value="hidden-attr"',
    'hint': 'textbox [ref] value="hint"',
    '7001': 'spinbutton [ref] value="7001"',                         // a price is not words
    'alert-before': 'textbox [ref] value="alert-before"',
    'alert-after': 'textbox [ref] value="alert-after"',              // the alert is about the field before it
    'after-status': 'textbox [ref] value="after-status"',            // a count the page keeps up to date
    'after-edit': 'textbox [ref] value="after-edit"',                // the text of a box to type in is its value
    'in-between': 'textbox [ref] value="in-between"',                // the label is for the field after it
    'labelled': 'textbox "Email" [ref] value="labelled"',
    'cell-1': 'textbox [ref] value="cell-1" (row "Item 1")',          // the cell before it is a price: the row says which it is, as for any twins
    'cell-2': 'textbox [ref] value="cell-2" (row "Item 2")',
    'plain-col': 'textbox "Count" [ref] value="plain-col"',           // a table with a header row, no cell spanning: its column
    'span-row': 'textbox [ref] value="span-row" (row "Coupon code")', // its row has a cell that spans two columns: which column it is is not known
    'span-head-1': 'textbox [ref] value="span-head-1"',              // so does the header
    'span-head-2': 'textbox [ref] value="span-head-2"',
    'span-head-3': 'textbox [ref] value="span-head-3"',
    'rowspan-1': 'textbox [ref] value="rowspan-1" (row "Nut")',      // a cell above spans down into the row
    'rowspan-2': 'textbox [ref] value="rowspan-2" (row "2")',
    'row-header': 'textbox "Net pay" [ref] value="row-header"',      // the header of its row names it
    'aria-header': 'textbox "Gadget" [ref] value="aria-header"',
    'aria-cell': 'textbox [ref] value="aria-cell" (row "\u20ac5")',
    'years-box': 'textbox "Loan term" [ref] value="years-box"',       // the text before the first of two fields names it
    'months-box': 'textbox [ref] value="months-box"',                // "years" is the unit of the box before it
    'unit-1': 'textbox [ref] value="unit-1"',
    'unit-2': 'textbox [ref] value="unit-2"',                        // so is "per day", in an element of its own
  };
  assert.deepEqual(Object.fromEntries(Object.keys(want).map(v => [v, line(v)])), want);
});

// Wikipedia's search form has <input name="title">, and form.title is that input: the name of the form was read from it, and read_page "all" failed on the page.
test('read_page "all" lists a form that has a field called title, alt or placeholder, and names it by its text', async () => {
  await A.call('navigate', { url: `${base}/formname.html` });
  const tree = text(await A.call('read_page', { filter: 'all', full: true }));
  assert.match(tree, /^ *form "[^"]*Go" \[ref_\d+\]$/m);
  assert.match(tree, /searchbox "Search the wiki" \[ref_\d+\]/);
});
