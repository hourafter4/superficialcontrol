import os from 'node:os';
// Controls that share a role and name (twelve "Remove" buttons) carry the text of their row, so that which one is whose is not left to
// counting rows in a text the listing cannot be matched against.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-rows`;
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
  ({ ctx } = await launch({ scHome: SC_HOME, profile: '.profiles/rows' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await new Promise(r => setTimeout(r, 100));
  A = new BrowserClient('rows');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

test('controls that share a role and name carry what their row says first; a control of its own does not', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/members.html` }));
  assert.match(nav, /^button "Remove" \[ref_\d+\] \(row "Dana Whitfield"\)$/m);
  assert.match(nav, /^button "Remove" \[ref_\d+\] \(row "Dana Whitman"\)$/m);
  assert.match(nav, /^button "Add member" \[ref_\d+\]$/m);
});

test('the rest of a row stays in the page text; a row the label says all of is not told twice', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/members.html` }));
  const said = nav.split('\nPage text:\n')[1];
  assert.match(said, /^Dana Whitfield dana@acme\.test Admin Remove$/m, 'the label is the first cell, not the row');
  const list = text(await A.call('navigate', { url: `${base}/repeat.html` }));
  assert.match(list, /\(row "Lathe 249\.00 EUR"\)/);
  assert.doesNotMatch(list.split('\nPage text:\n')[1] || '', /Lathe/, 'the label says the whole row');
});

test('a label is 40 characters at most; first cells that do not tell the rows apart give way to what the whole row says, in 60', async () => {
  const names = text(await A.call('navigate', { url: `${base}/names.html` }));
  const remove = [...names.matchAll(/button "Remove" \[ref_\d+\] \(row "([^"]*)"\)/g)].map(m => m[1]);
  assert.deepEqual(remove, ['Ms Alexandra Montgomery-Wellington-Smyt…', 'Mr Barnaby Featherstonehaugh-Cholmondel…']);
  const archive = [...names.matchAll(/button "Archive" \[ref_\d+\] \(row "([^"]*)"\)/g)].map(m => m[1]);
  assert.equal(archive.length, 2);
  assert.ok(archive.every(l => l.length === 60 && l.endsWith('…')), archive.join(' | '));
  assert.notEqual(archive[0], archive[1], 'the rows can be told apart');
  const inv = text(await A.call('navigate', { url: `${base}/invoices.html` }));
  assert.match(inv, /^button "Pay" \[ref_\d+\] \(row "Invoice Northwind Ltd 1,200\.00 EUR"\)$/m);
  assert.match(inv, /^button "Pay" \[ref_\d+\] \(row "Invoice Initech 89\.00 EUR"\)$/m);
});

// A live cell in each row (a "last seen", a counter) must not make every line change, or each delta is the whole listing.
test('forty rows cost a short label each, and a cell that ticks in every row does not turn a delta into the whole listing', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/pager.html` }));
  assert.equal(nav.match(/button "Remove" \[ref_\d+\] \(row "User \d+"\)/g)?.length, 40, nav.slice(0, 400));
  assert.ok(nav.length < 2200, `the first reply is ${nav.length} characters`);
  await A.call('computer', { action: 'left_click', ref: ref(nav, /button "Start ticker"/) });
  await new Promise(r => setTimeout(r, 1500));
  const out = text(await A.call('computer', { action: 'scroll', scroll_direction: 'down', scroll_amount: 1 }));
  assert.ok(out.length < 600, `a scroll while the cells tick is ${out.length} characters:\n${out.slice(0, 300)}`);
  assert.doesNotMatch(out, /^~ button "Remove"/m);
});

test('a list item or an ARIA row is a row; where there is none, or the names differ, nothing is added', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/repeat.html` }));
  assert.match(nav, /^button "Buy" \[ref_\d+\] \(row "Lathe 249\.00 EUR"\)$/m);
  assert.match(nav, /^button "Buy" \[ref_\d+\] \(row "Drill 89\.00 EUR"\)$/m);
  assert.match(nav, /^button "Details" \[ref_\d+\] \(row "Anvil 120\.00 EUR"\)$/m);
  assert.equal(nav.match(/^button "Help" \[ref_\d+\]$/gm)?.length, 2, 'no row, no fallback');
  assert.equal(nav.match(/^textbox "First" \[ref_\d+\]$/gm)?.length, 2);
});

test('the row is part of the line: a removed row is "-", the other buttons stay as they were, and the last of its name loses its row', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/members.html` }));
  const lines = nav.split('\n').filter(l => /button "Remove"/.test(l));
  assert.equal(lines.length, 7);
  const dana = lines.find(l => /Dana Whitfield/.test(l)).match(/\[(ref_\d+)\]/)[1];
  const out = text(await A.call('computer', { action: 'left_click', ref: dana }));
  assert.match(out, /^- button "Remove" \[ref_\d+\] \(row "Dana Whitfield"\)$/m);
  assert.match(out, /^\+ status "Dana Whitfield was removed\."$/m);
  assert.doesNotMatch(out, /^~ /m, 'the others are not changed');
  let left = lines.filter(l => !/Dana Whitfield/.test(l)).map(l => l.match(/\[(ref_\d+)\]/)[1]);
  let last = '';
  while (left.length > 1) last = text(await A.call('computer', { action: 'left_click', ref: left.shift() }));
  assert.match(last, /^(~ )?button "Remove" \[ref_\d+\]$/m, 'the one that is left is not one of several any more');
  assert.doesNotMatch(last, /^[+~] button "Remove" \[ref_\d+\] \(row /m);
});

// What a row says that its label does not show is told as page text: a claim that nothing changed holds for all of it.
test('a row longer than its label keeps its tail in the page text, and a change in the tail is told', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/users.html` }));
  assert.match(nav, /\nPage text:\n[^]*Viewer/, 'the roles are on screen, so they are in the page text');
  const out = text(await A.call('computer', { action: 'left_click', ref: ref(nav, /button "Promote everyone to Admin"/) }));
  assert.doesNotMatch(out, /no new or changed/, out);
  assert.match(out, /New page text:\n[^]*Admin/, out);
});

// A label is what the agent sees in the row: a cell the page does not show (an id column, a tooltip) is not what the row says first.
test('a cell or a text that the page does not show is not what a row says first', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/hiddenfirst.html` }));
  const labels = name => [...nav.matchAll(new RegExp(`button "${name}" \\[ref_\\d+\\] \\(row "([^"]*)"\\)`, 'g'))].map(m => m[1]);
  assert.deepEqual(labels('Remove'), ['Dana Whitfield', 'Greg Olsen'], 'display:none');
  assert.deepEqual(labels('Archive'), ['Iris Park', 'Hal Jones'], 'the hidden attribute');
  assert.deepEqual(labels('Message'), ['Mia', 'Ned'], 'a hidden text before the first one that is shown');
  assert.doesNotMatch(nav, /ID-9000|row-7|tooltip-/);
});

// Whether a row needs more than its first cell is decided for the row: the rows that repeat a first cell say more, and every other row keeps
// the short label it had, so that one repeat neither turns every label into a long one nor changes every line of the next delta.
test('only the rows whose first cell another row repeats carry the whole row; a row that appears later changes those two lines only', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/dups.html` }));
  const labels = [...nav.matchAll(/button "Remove" \[ref_\d+\] \(row "([^"]*)"\)/g)].map(m => m[1]);
  assert.equal(labels.length, 40);
  assert.deepEqual(labels.slice(0, 5), ['User 1 user1@example.test Member', 'User 1 user2@example.test Member', 'User 3', 'User 4', 'User 5']);
  assert.ok(nav.length < 2400, `the first reply is ${nav.length} characters`);
  const out = text(await A.call('computer', { action: 'left_click', ref: ref(nav, /button "Invite another User 5"/) }));
  assert.deepEqual(out.split('\n').filter(l => /^[+~-] /.test(l)).map(l => l.replace(/\[ref_\d+\]/, '[ref]')), [
    '~ button "Remove" [ref] (row "User 5 user5@example.test Member")',
    '+ button "Remove" [ref] (row "User 5 user41@example.test Member")',
  ], out.slice(0, 600));
  assert.ok(out.length < 700, `the delta is ${out.length} characters`);
});

// An element with display:contents has no box of its own, but its text is on the screen, where its parent puts it: it is as shown as the
// nearest element that has a box.
test('text in a display:contents wrapper, or a cell that is one, is what a row says first', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/contents.html` }));
  const labels = name => [...nav.matchAll(new RegExp(`button "${name}" \\[ref_\\d+\\] \\(row "([^"]*)"\\)`, 'g'))].map(m => m[1]);
  assert.deepEqual(labels('Message'), ['Mia', 'Ned'], 'list items');
  assert.deepEqual(labels('Archive'), ['Iris Park', 'Hal Jones'], 'ARIA cells');
});
