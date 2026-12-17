import os from 'node:os';
// A long listing folds its runs of rows that are alike after the third, and says how many are left and how to see them (find, or read_page within); an explicit read is cut at 20000
// characters and what follows an action at 12000; read_page within lists a part of the page. (The history of a wiki page, 50 revisions of eight links, was 48k characters with
// filter interactive and 62k with all; one attempt used 1.03M input tokens in 20 calls. python.org's Downloads page was 49k.)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-folding`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, srv, base, A;
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const ref = (tree, re) => {
  const line = tree.split('\n').find(l => re.test(l));
  assert.ok(line, `no line matching ${re} in:\n${tree.slice(0, 3000)}`);
  return line.match(/\[(ref_\d+)\]/)[1];
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const page = () => ctx.pages().find(p => p.url().includes('history.html'));
const open = (query = '') => A.call('navigate', { url: `${base}/history.html${query}` }).then(text);
const read = (args = {}) => A.call('read_page', args).then(text);

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx } = await launch({ scHome: SC_HOME, profile: '.profiles/folding' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
  A = new BrowserClient('folding');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

test('read_page is cut at 20000 characters by folding the rows that are alike: the first three rows, and a line that says how many are left and how to see them; find looks in what was folded', async () => {
  await open();
  const all = text(await A.call('read_page', { full: true }));
  assert.ok(all.length < 20000 && all.length > 3000, `${all.length} characters`);
  assert.match(all, /^link "Revision 1: cur \(edit by Editor 1 of the page\)" \[ref_\d+\]$/m, 'the first row is there');
  assert.match(all, /^link "Revision 3: thank \(edit by Editor 3 of the page\)" \[ref_\d+\]$/m, 'so is the third, all of it');
  assert.doesNotMatch(all, /Revision 4: cur/, 'the fourth is not');
  assert.match(all, /^… 57 more rows like these \(8 lines each: link\): find looks in them$/m, 'a box of 456 lines is not offered to read whole: that is what was cut');
  assert.equal((all.match(/^link "File \d+ /gm) || []).length, 90, 'a run that was not needed to get under the cap is whole');
  const found = text(await A.call('find', { query: 'Revision 45 user' }));
  assert.match(found, /^1 match for "Revision 45 user":\nlink "Revision 45: user \(edit by Editor 3 of the page\)" \[ref_\d+\]/, found);
  await A.call('computer', { action: 'left_click', ref: ref(found, /^link "Revision 45: user/) });
  assert.equal(await page().evaluate(() => location.hash), '#r45-3', 'a folded row is clicked by the ref find gave');
});

test('what follows an action is cut at 12000 characters the same way', async () => {
  const nav = await open('?dense=1&rows=45');
  assert.ok(nav.length < 12000, `the reply to a navigation is ${nav.length} characters`);
  assert.match(nav, /^link "Revision 3: thank \(edit by Editor 3 of the page\)" \[ref_\d+\]$/m);
  assert.doesNotMatch(nav, /Revision 4: cur/);
  assert.match(nav, /^… 42 more rows like these \(8 lines each: link\): find looks in them$/m);
  const out = text(await A.call('computer', { action: 'left_click', ref: ref(nav, /^button "Rename revisions"/) }));
  assert.ok(out.length < 4500, `${out.length} characters:\n${out.slice(0, 1500)}`);
  assert.equal((out.match(/^~ link "Revision \d+: [a-z]+ \(edited by/gm) || []).length, 24, 'every line changed, and the three rows that are listed say so');
  assert.doesNotMatch(out, /Revision 4: /);
});

test('a page that fits is listed whole', async () => {
  await open('?rows=10');
  const small = text(await A.call('read_page', { full: true }));
  assert.doesNotMatch(small, /more rows like these/);
  assert.equal((small.match(/^link "Revision \d+: /gm) || []).length, 80);
});

test('a box of at most 300 lines that was folded can be read whole: the line gives its ref, and read_page within lists what is in it', async () => {
  await open('?rows=70&links=4');
  const all = text(await A.call('read_page', { full: true }));
  assert.ok(all.length < 20000, `${all.length} characters`);
  const marker = all.split('\n').find(l => /^… 67 more rows like these/.test(l));
  assert.match(marker, /^… 67 more rows like these \(4 lines each: link\): find looks in them, or read_page with within: "ref_\d+" lists them$/, all.slice(0, 2500));
  const box = marker.match(/within: "(ref_\d+)"/)[1];
  const whole = text(await A.call('read_page', { within: box }));
  assert.equal((whole.match(/^link "Revision \d+: /gm) || []).length, 280, 'all of the rows of the box');
  assert.match(whole, /^link "Revision 70: user /m);
  assert.doesNotMatch(whole, /Files|File 1 /, 'and nothing outside it');
  assert.match(whole, /^History — /, 'with the page line first');
});

test('rows that are not all alike are folded as well: a history in which a revision has a link more than the next', async () => {
  await open('?irregular=1');
  const all = text(await A.call('read_page', { full: true }));
  assert.ok(all.length < 20000 && all.length > 2500, `${all.length} characters`);
  assert.match(all, /^link "Revision 3: rollback /m, 'the third row has its extra link');
  assert.doesNotMatch(all, /Revision 4: cur/);
  assert.match(all, /^… 57 more rows like these \(about 8 lines each: link\): find looks in them$/m, all.slice(0, 3500));
  assert.match(text(await A.call('find', { query: 'Revision 59: user' })), /^1 match for "Revision 59: user":/);
});

test('the box that is offered to read has at most 300 controls, whatever the number of lines that were folded', async () => {
  await open('?rows=76&links=4');
  const all = text(await A.call('read_page', { full: true }));
  assert.match(all, /^… 73 more rows like these \(4 lines each: link\): find looks in them$/m, 'folded: 292 lines, in a box of 304 controls: not offered');
  await open('?rows=75&links=4');
  assert.match(text(await A.call('read_page', { full: true })), /^… 72 more rows like these \(4 lines each: link\): find looks in them, or read_page with within: "ref_\d+" lists them$/m, 'a box of 300 is');
});

test('a part read with within is cut at 30000 characters, and says what it is a part of', async () => {
  await open('?rows=120');
  const nav = text(await A.call('read_page', { full: true }));
  const part = text(await A.call('read_page', { within: ref(nav, /^heading "Revisions"/) }));
  assert.ok(part.length > 28000 && part.length < 31000, `${part.length} characters`);
  assert.match(part, /\n\(\+\d+ more lines: find searches the whole page, and read_page with within lists a smaller part of this one\)(\n… truncated at 40000 chars[^\n]*)?$/, 'and, when the page was not read to the end either, that');
});

test('read_page within a heading lists its section; within a control, that control; within a ref that is gone, it says so', async () => {
  await open();
  const nav = text(await A.call('read_page', { full: true }));
  const files = text(await A.call('read_page', { within: ref(nav, /^heading "Files"/) }));
  assert.equal((files.match(/^link "File \d+ /gm) || []).length, 90);
  assert.match(files, /^button "Load older revisions" \[ref_\d+\]$/m, 'the box it is in goes on up to the next heading');
  assert.doesNotMatch(files, /Revision \d+:/);
  const one = text(await A.call('read_page', { within: ref(nav, /^button "Show revisions"/) }));
  assert.equal(one.split('\n').filter(l => /\[ref_\d+\]/.test(l)).length, 1);
  assert.match(one, /^button "Show revisions" \[ref_\d+\]$/m);
  await open('?rows=40');
  const shorter = text(await A.call('read_page', { full: true }));
  const revisions = text(await A.call('read_page', { within: ref(shorter, /^heading "Revisions"/) }));
  assert.equal((revisions.match(/^link "Revision \d+: /gm) || []).length, 320, 'all of the section, as far as the page goes: it is not folded');
  assert.doesNotMatch(revisions, /File \d/);
  await assert.rejects(A.call('read_page', { within: 'ref_99999' }), /ref_99999 is stale or not found/);
  await assert.rejects(A.call('read_page', { within: '  ' }), /read_page within is a ref/);
});

test('within does not count as the listing the agent was given: the next read_page lists the page', async () => {
  await open();
  const nav = text(await A.call('read_page', { full: true }));
  await A.call('read_page', { within: ref(nav, /^heading "Files"/) });
  const next = text(await A.call('read_page', {}));
  assert.doesNotMatch(next, /^Unchanged since your last read_page/, 'a part of the page was read last, not the page');
  assert.match(next, /^heading "Revision history"/m);
});
