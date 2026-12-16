import os from 'node:os';
// `type` sends the key events of each character, as a person's typing does, and says what the page drew meanwhile. (store.steampowered.com's tag box shows its suggestions on keyup:
// `type "Roguelike Deckbuilder"` fired one input event and nothing else, the suggestion stayed hidden, and three attempts spent 4, 15 and a lost run on finding that a key press made it show.)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-typing`;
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
const sleep = ms => new Promise(r => setTimeout(r, ms));
const events = async () => (await ctx.pages().find(p => p.url().includes('suggest.html')).evaluate(() => window.events));
const clear = () => ctx.pages().find(p => p.url().includes('suggest.html')).evaluate(() => { window.events.length = 0; });
const open = async () => text(await A.call('navigate', { url: `${base}/suggest.html` }));

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx } = await launch({ scHome: SC_HOME, profile: '.profiles/typing' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
  A = new BrowserClient('typing');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

test('each character is a trusted keydown, keypress, beforeinput, input and keyup, in that order', async () => {
  const nav = await open();
  await A.call('computer', { action: 'type', ref: ref(nav, /^textbox "Search for tags"/), text: 'aB' });
  assert.deepEqual(await events(), [
    'keydown:a', 'keypress:a', 'beforeinput:a', 'input:a', 'keyup:a',
    'keydown:B', 'keypress:B', 'beforeinput:B', 'input:B', 'keyup:B']);
});

test('a tag box that shows its suggestions on keyup shows them, and the reply lists them', async () => {
  const nav = await open();
  assert.doesNotMatch(nav, /Roguelike Deckbuilder/, 'hidden at first');
  const said = text(await A.call('computer', { action: 'type', ref: ref(nav, /^textbox "Search for tags"/), text: 'Roguelike Deckbuilder' }));
  assert.match(said, /^Typed 21 chars\./);
  assert.match(said, /^(\+ )?button "Roguelike Deckbuilder" \[ref_\d+\]$/m, said);       // (a page as small as this one is listed whole: a delta would not be shorter)
  assert.doesNotMatch(said, /Rugby/, 'what does not have the words stays hidden');
});

test('typing in a plain field is one line: no listing, and no wait for the page to settle', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/form.html` }));
  const said = text(await A.call('computer', { action: 'type', ref: ref(nav, /^textbox "Name"/), text: 'Ada Lovelace' }));
  assert.equal(said, 'Typed 12 chars.');
});

test('every printable ASCII character gets to the field as it is typed: capitals, digits, symbols and spaces', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/form.html` }));
  const all = ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~';
  assert.equal(all.length, 95);
  const value = () => ctx.pages().find(p => p.url().includes('form.html')).evaluate(() => document.getElementById('name').value);
  await A.call('computer', { action: 'type', ref: ref(nav, /^textbox "Name"/), text: all.slice(0, 80) });
  assert.equal(await value(), all.slice(0, 80), 'in order, with none lost: the 160 events went out together');
  await A.call('computer', { action: 'type', ref: ref(nav, /^textbox "Name"/), text: all.slice(80), clear: true });
  assert.equal(await value(), all.slice(80));
});

test('long text, a newline and a character that is not on a US keyboard go in as one insertion, with no key events', async () => {
  const nav = await open();
  await A.call('computer', { action: 'type', ref: ref(nav, /^textbox "Search for tags"/), text: 'x' });       // (it has the focus now)
  for (const t of ['x'.repeat(81), 'Žemaitija', 'one\ntwo']) {
    await clear();
    await A.call('computer', { action: 'type', text: t });
    const seen = await events();
    assert.deepEqual(seen.filter(e => /^key/.test(e)), [], `no key event for ${JSON.stringify(t.slice(0, 12))}`);
    assert.ok(seen.some(e => e.startsWith('input:')), 'it reached the field');
  }
});

test('text typed where no field has the focus is not sent as keys (a key there is a page\'s shortcut): it goes nowhere, and says so', async () => {
  await open();
  await A.call('computer', { action: 'left_click', coordinate: [900, 500] });       // (the page, not a field)
  await clear();
  const said = await A.call('computer', { action: 'type', text: 'gi' }).then(() => 'did not fail', e => e.message);
  assert.match(said, /^Typed 2 chars, but no field has the focus/);
  assert.deepEqual(await events(), [], 'not a key of it reached the page');
});
