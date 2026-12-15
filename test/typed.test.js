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

test('text that went nowhere is said so, and the call fails: a box nothing can reach, and one that puts its own value back', async () => {
  const at = await load();
  const blocked = at(/^textbox "Blocked"/), rejects = at(/^textbox "Rejects"/);
  assert.equal(await fails(A.call('computer', { action: 'type', ref: blocked, text: 'y', clear: true })),
    'Typed 1 chars, but textbox "Blocked" still shows "x": the text did not go in. Something may be on top of it, or the page refuses it; form_input sets it directly.');
  assert.equal(await fails(A.call('computer', { action: 'type', ref: rejects, text: 'new' })),
    'Typed 3 chars, but textbox "Rejects" still shows "old": the text did not go in. Something may be on top of it, or the page refuses it; form_input sets it directly.');
  assert.equal(text(await A.call('form_input', { ref: blocked, value: 'y' })), 'textbox "Blocked": value set', 'what the message says to do works');
});

test('a password is never said, only that it did not change', async () => {
  const at = await load();
  const said = await fails(A.call('computer', { action: 'type', ref: at(/^textbox "Secret"/), text: 'x' }));
  assert.equal(said, 'Typed 1 chars, but the value of textbox "Secret" did not change: the text did not go in. Something may be on top of it, or the page refuses it; form_input sets it directly.');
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
    { tool: 'computer', args: { action: 'type', ref: at(/^textbox "Rejects"/), text: 'b' } },
    { tool: 'computer', args: { action: 'type', ref: at(/^textbox "Plain"/), text: 'c', clear: true } },
  ] }));
  assert.match(out, /^1\. computer type: Typed 1 chars\.\n2\. computer type: FAILED Typed 1 chars, but textbox "Rejects" still shows "old": the text did not go in\./);
  assert.match(out, /\nStopped; 1 later action\(s\) not run\./);
  assert.match(await tree(), /^textbox "Plain" \[ref_\d+\] value="a"/m, 'the third was not typed');
});
