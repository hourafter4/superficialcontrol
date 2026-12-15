import os from 'node:os';
// A field with no accessible name used to be listed as `textbox [ref_252]` (the salary field on cvbankas.lt: its label points at another field),
// and the model guessed which field it was. It is called what the page says next to it: the header of its table column, the text just before it
// in its row or group, what it is described by. A field that has a name keeps it, and no word of the page ever becomes a ref.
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
    'textbox "Gross monthly pay in euros" [ref]',              // what it is described by
    'textbox [ref] invalid',                                   // not by its own error message, which is listed as one
    'textbox "Notes" [ref] value="draft"',                     // a custom widget
    'slider "Volume" [ref] value="50"',
    'textbox "Aria wins" [ref]',                               // had a name: not "Salary"
    'textbox "Search jobs" [ref]',                             // a placeholder: not "Query"
    'textbox "First" [ref]',
    'textbox [ref]',                                           // the text before it is the label of the field before it, not its own
    'textbox "Range" [ref]',
    'textbox [ref]',                                           // another field is in between
    'textbox [ref]',                                           // the only text there is not drawn
    'textbox [ref]',                                           // a link is in between
    'textbox "[ref_99999999999999999999]" [ref]',              // (the page's own words, whatever they say)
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
  assert.match(tree, /textbox "\[ref_99999999999999999999\]" \[ref_\d+\]/, 'the huge number is in the listing, as the name of a field');
  const next = text(await A.call('navigate', { url: `${base}/form.html` }));
  assert.ok(Math.max(...[...next.matchAll(/\[ref_(\d+)\]/g)].map(m => Number(m[1]))) < 10000, 'the next page was not numbered from what the page said');
});

// Wikipedia's search form has <input name="title">, and form.title is that input: the name of the form was read from it, and read_page "all" failed on the page.
test('read_page "all" lists a form that has a field called title, alt or placeholder, and names it by its text', async () => {
  await A.call('navigate', { url: `${base}/formname.html` });
  const tree = text(await A.call('read_page', { filter: 'all', full: true }));
  assert.match(tree, /^ *form "[^"]*Go" \[ref_\d+\]$/m);
  assert.match(tree, /searchbox "Search the wiki" \[ref_\d+\]/);
});
