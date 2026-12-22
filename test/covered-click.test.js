import os from 'node:os';
// A click on a control that something else is on top of does not say "Clicked": it is not made, and the reply says what covers it. (theguardian.com for a visitor from the EU: a consent
// wall in a frame of another site over the whole window; the reply was `Clicked link "Business".` fifteen times, and the address never changed. en.wikipedia.org's history: the calendar
// of a date box over "Show revisions": the click went to a day of it, and the date changed.) What the page means as the control, a styled box beside a native checkbox, is still clicked.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-cover`;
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
const sleep = ms => new Promise(r => setTimeout(r, ms));

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx } = await launch({ scHome: SC_HOME, profile: '.profiles/cover' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
  A = new BrowserClient('cover');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

test('a link under a consent wall in a frame of another site is not clicked, and the reply says what covers it', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/covered-wall.html` }));
  await sleep(500);                                                       // (the frame has loaded)
  const biz = ref(nav, /^link "Business"/);
  const said = await fails(A.call('computer', { action: 'left_click', ref: biz }));
  assert.equal(said, 'Not clicked: link "Business" is covered by iframe "SP Consent Message" (sp_message_iframe_1533641). Answer or close that first.');
  assert.match(await pageText(), /Covered by a wall — /, 'the click did not reach the page: its title says nothing was clicked');
  assert.doesNotMatch(await pageText(), /Business clicked/);
  // every click of the family, and type with a ref, are told the same
  for (const action of ['double_click', 'right_click']) assert.match(await fails(A.call('computer', { action, ref: biz })), /^Not clicked: link "Business" is covered by iframe/);
  assert.match(await fails(A.call('computer', { action: 'type', ref: biz, text: 'x' })), /^Not typed: link "Business" is covered by iframe/);
});

test('in a batch it is a failure: the actions after it are not run', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/covered-wall.html` }));
  await sleep(500);
  const said = text(await A.call('browser_batch', { actions: [
    { tool: 'computer', args: { action: 'left_click', ref: ref(nav, /^link "Business"/) } },
    { tool: 'computer', args: { action: 'left_click', ref: ref(nav, /^button "Plain button"/) } }] }));
  assert.match(said, /^1\. computer left_click: FAILED Not clicked: link "Business" is covered by iframe "SP Consent Message"/);
  assert.match(said, /Stopped; 1 later action\(s\) not run\./);
  assert.doesNotMatch(await pageText(), /plain clicked/);
});

test('a calendar over a button: the button is not clicked, the date is not changed; once the calendar is shut it is clicked', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/covered-popup.html` }));
  const [box, show] = [/^textbox "To date"/, /^button "Show revisions"/].map(re => ref(nav, re));
  await A.call('computer', { action: 'left_click', ref: box });          // (its focus opens the calendar)
  const said = await fails(A.call('computer', { action: 'left_click', ref: show }));
  assert.match(said, /^Not clicked: button "Show revisions" is covered by <div> "\d+"\. Answer or close that first\.$/);
  assert.match(await pageText(), /Covered by a popup — /, 'no day was chosen, the button was not pressed');
  await A.call('computer', { action: 'key', text: 'Escape' });          // (shuts it)
  assert.equal(text(await A.call('computer', { action: 'left_click', ref: show })).split('\n')[0], 'Clicked button "Show revisions".');
  assert.match(await pageText(), /submitted 2020-06-30 — /, 'it is the date that was there');
});

test('what the page means as the control is clicked: the styled box over a native checkbox, and the reply says where the click went', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/covered-popup.html` }));
  const said = text(await A.call('computer', { action: 'left_click', ref: ref(nav, /^checkbox "Remember me"/) }));
  assert.match(said.split('\n')[0], /^Clicked checkbox "Remember me" \(the click went to <span\.box>, which is on top of it\)\.$/);
  assert.match(await pageText(), /remember true — /);
});
