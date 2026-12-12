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

test('controls that share a role and name carry the text of their row, minus their own name; a control of its own does not', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/members.html` }));
  assert.match(nav, /^button "Remove" \[ref_\d+\] \(row "Dana Whitfield dana@acme\.test Admin"\)$/m);
  assert.match(nav, /^button "Remove" \[ref_\d+\] \(row "Dana Whitman dana\.whitman@acme\.test Editor"\)$/m);
  assert.match(nav, /^button "Add member" \[ref_\d+\]$/m);
});

test('a row told with its button, all of it, is not told again as page text; one the label cuts off is', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/members.html` }));
  assert.match(nav, /\(row "Dana Whitfield dana@acme\.test Admin"\)/);
  const [, said] = nav.split('\nPage text:\n');
  assert.equal(said, 'Name Email Role\nWendell Ashworth-Featherstonehaugh wendell.ashworth-featherstonehaugh@acme-international.example.test Billing contact Remove', nav);
});

test('a row is told in 60 characters at most', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/members.html` }));
  const row = nav.match(/button "Remove" \[ref_\d+\] \(row "(Wendell[^"]*)"\)/)?.[1];
  assert.ok(row, nav);
  assert.ok(row.length <= 60 && row.endsWith('…'), `${row.length} chars: ${row}`);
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
  assert.match(out, /^- button "Remove" \[ref_\d+\] \(row "Dana Whitfield dana@acme\.test Admin"\)$/m);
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
