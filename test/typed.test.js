import os from 'node:os';
// A click goes where the element takes it, and typed text that went nowhere is not "Typed 1 chars." (calculator.net draws "years" over the middle of its Loan Term box:
// the click landed on the word, the field never had the focus, the reply said it had typed, and a model needed up to 8 more calls to find out why the loan was for 10 years).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-typed`;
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
const tree = async () => text(await A.call('read_page', { full: true }));
const pageText = async () => text(await A.call('get_page_text', {}));
const load = async () => { const nav = text(await A.call('navigate', { url: `${base}/covered.html` })); return re => ref(nav, re); };

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx } = await launch({ scHome: SC_HOME, profile: '.profiles/typed' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await new Promise(r => setTimeout(r, 100));
  A = new BrowserClient('typed');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

test('a box with a word drawn over its middle takes the click and the typing: the click goes to the part of it that is the box', async () => {
  const at = await load();
  const [years, months] = [/^textbox .*value="10"/, /^textbox .*value="0"/].map(at);
  assert.equal(text(await A.call('computer', { action: 'type', ref: years, text: '4', clear: true })), 'Typed 1 chars.');
  assert.equal(text(await A.call('computer', { action: 'type', ref: months, text: '6', clear: true })), 'Typed 1 chars.');
  const now = await tree();
  assert.match(now, /^textbox .*\[ref_\d+\] value="4"/m);
  assert.match(now, /^textbox .*\[ref_\d+\] value="6"/m);
  assert.match(await pageText(), /years focused\nmonths focused/);
});

test('a click on it, and a triple click that selects what it has before text is typed with no ref, reach the box too', async () => {
  const at = await load();
  const [years, months] = [/^textbox .*value="10"/, /^textbox .*value="0"/].map(at);
  await A.call('computer', { action: 'left_click', ref: years });
  assert.match(await pageText(), /years focused/);
  await A.call('computer', { action: 'triple_click', ref: months });
  assert.equal(text(await A.call('computer', { action: 'type', text: '7' })), 'Typed 1 chars.');
  assert.match(await tree(), /^textbox .*\[ref_\d+\] value="7"/m);
});

test('text that went nowhere is said so, and the call fails: a box nothing can reach, and a read-only one', async () => {
  const at = await load();
  const blocked = at(/^textbox "Blocked"/);
  assert.equal(await fails(A.call('computer', { action: 'type', ref: blocked, text: 'y', clear: true })),
    'Typed 1 chars, but textbox "Blocked" still shows "x": the text did not go in. Something may be on top of it, or the page refuses it; form_input sets it directly.');
  assert.equal(text(await A.call('form_input', { ref: blocked, value: 'y' })), 'textbox "Blocked": value set', 'what the message says to do works');
  const nav = text(await A.call('navigate', { url: `${base}/consume.html` }));
  assert.equal(await fails(A.call('computer', { action: 'type', ref: ref(nav, /^textbox "Read only"/), text: 'y' })),
    'Typed 1 chars, but textbox "Read only" still shows "fixed": the text did not go in. It is read-only: use the page\'s own control.');
});

test('text that went in and is not what the box shows is said, with what the box shows, and is not a failure: a page that puts its own value back, a password', async () => {
  const at = await load();
  assert.equal(text(await A.call('computer', { action: 'type', ref: at(/^textbox "Rejects"/), text: 'new' })), 'Typed 3 chars; textbox "Rejects" shows "old" now.');
  const said = text(await A.call('computer', { action: 'type', ref: at(/^textbox "Secret"/), text: 'x' }));
  assert.equal(said, 'Typed 1 chars; the value of textbox "Secret" is not what was typed (it is not said).');
  assert.doesNotMatch(said, /s3cret/);
});

test('a password is never said, only that it did not change', async () => {
  const at = await load();
  const said = await fails(A.call('computer', { action: 'type', ref: at(/^textbox "Blocked secret"/), text: 'x' }));
  assert.equal(said, 'Typed 1 chars, but the value of textbox "Blocked secret" did not change: the text did not go in. Something may be on top of it, or the page refuses it; form_input sets it directly.');
  assert.doesNotMatch(said, /s3cret/);
});

test('typing with no ref when no field has the focus says that the text went nowhere; with a field focused it does not', async () => {
  const at = await load();
  assert.equal(await fails(A.call('computer', { action: 'type', text: 'abc' })), 'Typed 3 chars, but no field has the focus: the text went nowhere. Click a field first, or give type its ref.');
  await A.call('computer', { action: 'left_click', ref: at(/^textbox "Plain"/) });
  assert.equal(text(await A.call('computer', { action: 'type', text: 'abc' })), 'Typed 3 chars.');
  assert.match(await tree(), /^textbox "Plain" \[ref_\d+\] value="abc"/m);
});

test('a plain field is as it was: typed, the reply is the same; and in a batch the failed type stops it, so that the click after it is not made on a wrong value', async () => {
  const at = await load();
  assert.equal(text(await A.call('computer', { action: 'type', ref: at(/^textbox "Plain"/), text: 'hello', clear: true })), 'Typed 5 chars.');
  const out = text(await A.call('browser_batch', { actions: [
    { tool: 'computer', args: { action: 'type', ref: at(/^textbox "Plain"/), text: 'a', clear: true } },
    { tool: 'computer', args: { action: 'type', ref: at(/^textbox "Blocked"/), text: 'b' } },
    { tool: 'computer', args: { action: 'type', ref: at(/^textbox "Plain"/), text: 'c', clear: true } },
  ] }));
  assert.match(out, /^1\. computer type: Typed 1 chars\.\n2\. computer type: FAILED Typed 1 chars, but textbox "Blocked" still shows "x": the text did not go in\./);
  assert.match(out, /\nStopped; 1 later action\(s\) not run\./);
  assert.match(await tree(), /^textbox "Plain" \[ref_\d+\] value="a"/m, 'the third was not typed');
});

// What a user would say of these: the tag went in. The box shows nothing because the widget took the text, and typing it again (or form_input) puts it there twice.
test('a widget that takes the text and empties its box: the reply says the box is empty and what appeared on the page, and does not fail', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/consume.html` }));
  const tags = await A.call('computer', { action: 'type', ref: ref(nav, /^textbox "Tags"/), text: 'foo,' });
  assert.equal(text(tags).split('\n')[0], 'Typed 4 chars; textbox "Tags" shows "" now; new on the page: "foo".');
  assert.match(text(tags), /\nPage now: [^]*\nfoo$/, 'the page drew a chip while the text was typed: the reply lists what is new, as a click does');
  const editor = text(await A.call('computer', { action: 'type', ref: ref(nav, /^textbox "Editor input"/), text: 'hello there' }));
  assert.equal(editor.split('\n')[0], 'Typed 11 chars; textbox "Editor input" shows "" now; new on the page: "hello there".');
  assert.match(await pageText(), /\nfoo\n.*\nhello there\n/);
});

test('a box that keeps only part of what was typed says what it shows', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/consume.html` }));
  assert.equal(text(await A.call('computer', { action: 'type', ref: ref(nav, /^textbox "Digits"/), text: 'abc123' })), 'Typed 6 chars; textbox "Digits" shows "123" now.');
  assert.equal(text(await A.call('computer', { action: 'type', ref: ref(nav, /^textbox "Digits"/), text: '45', clear: true })), 'Typed 2 chars.', 'what it keeps whole: nothing to add');
});

test('typing into a box in a closed shadow root, with no ref, goes in and does not claim that no field has the focus', async () => {
  await A.call('navigate', { url: `${base}/consume.html` });
  const page = ctx.pages().find(p => p.url().includes('consume.html'));
  const at = await page.evaluate(() => { const b = document.getElementById('xc').getBoundingClientRect(); return [Math.round(b.x + b.width / 2), Math.round(b.y + b.height / 2)]; });
  await A.call('computer', { action: 'left_click', coordinate: at });
  assert.equal(text(await A.call('computer', { action: 'type', text: 'hi there' })), 'Typed 8 chars.');
  assert.equal(await page.evaluate(() => window.__peek()), 'hi there');
});

test('a link that wraps is clicked on the part of it that is the link, whatever the width of its paragraph; an ancestor on top of the middle of its box is not the link', async () => {
  await A.call('navigate', { url: `${base}/wrapped.html` });
  const links = (await tree()).split('\n').filter(l => /^link "how prices changed/.test(l)).map(l => l.match(/\[(ref_\d+)\]/)[1]);
  assert.equal(links.length, 23);
  for (const l of links) assert.match(text(await A.call('computer', { action: 'left_click', ref: l })), /^Clicked link "how prices changed/);
  const clicked = (await pageText()).match(/a\d+/g) || [];
  assert.deepEqual(clicked, Array.from({ length: 23 }, (_, i) => `a${200 + i * 10}`), 'each click reached its link');
});

test('a box in a frame of the same site, with a word drawn over its middle, takes the click and the typing as it does in the page', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/covered-in-frame.html` }));
  assert.equal(text(await A.call('computer', { action: 'type', ref: ref(nav, /^textbox .*value="10"/), text: '4', clear: true })), 'Typed 1 chars.');
  assert.match(await tree(), /^textbox .*\[ref_\d+\] value="4"/m);
});
