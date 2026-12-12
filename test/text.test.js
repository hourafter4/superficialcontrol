import os from 'node:os';
// Text after an action: what a page says without a control (alerts, status messages, a field's error) and, on a page with
// few controls, the text itself. Both take part in the delta: only what is new or changed is sent.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-text`;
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
const click = async r => text(await A.call('computer', { action: 'left_click', ref: r }));
const scroll = async notches => text(await A.call('computer', { action: 'scroll', scroll_direction: 'down', scroll_amount: notches }));

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx } = await launch({ scHome: SC_HOME, profile: '.profiles/text' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await new Promise(r => setTimeout(r, 100));
  A = new BrowserClient('text');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

// ---------- messages: live regions and the errors of fields ----------

test('a status message that appears after a click is in the reply to the click', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/said.html` }));
  const out = await click(ref(nav, /button "Save"/));
  assert.match(out, /^\+ status "Saved\."$/m);
  assert.doesNotMatch(out, /New page text/, 'the same words are not sent again as page text');
});

test('an alert that changes is listed as changed, one that is cleared is not mentioned, and it is told again if it returns', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/said.html` }));
  const first = await click(ref(nav, /button "Fail"/));
  assert.match(first, /^\+ alert "Enter the phone number in international format\."$/m);
  const second = await click(ref(nav, /button "Fail differently"/));
  assert.match(second, /^~ alert "The Team plan needs at least 5 seats\."$/m);
  const cleared = await click(ref(nav, /button "Clear"/));
  assert.doesNotMatch(cleared, /alert|^- /m);
  assert.match(cleared, /Page now: no new or changed/);
  const again = await click(ref(nav, /button "Fail"/));
  assert.match(again, /^\+ alert "Enter the phone number in international format\."$/m);
});

test('a message is kept short', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/said.html` }));
  const line = (await click(ref(nav, /button "Long"/))).split('\n').find(l => l.startsWith('+ alert'));
  assert.ok(line.length < 230, `${line.length} chars: ${line}`);
  assert.match(line, /…"$/);
});

test('a field marked invalid is flagged, and the text its description points to is listed with its ref', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/said.html` }));
  const email = ref(nav, /textbox "Email"/);
  const out = await click(ref(nav, /button "Check email"/));
  assert.match(out, new RegExp(`~ textbox "Email" \\[${email}\\] invalid\\n\\+ error "Enter a valid email address\\." \\(${email}\\)`));
});

test('the browser\'s own message is listed for a field a failed submit has put in error', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/said.html` }));
  const name = ref(nav, /textbox "Name"/);
  const out = await click(ref(nav, /button "Send"/));
  assert.match(out, new RegExp(`^~ textbox "Name" \\[${name}\\] invalid$`, 'm'));
  assert.match(out, new RegExp(`^\\+ error "Please fill out this field\\." \\(${name}\\)$`, 'm'));
});

test('a message that a field points to and a live region both show is listed once', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/said.html` }));
  const out = await click(ref(nav, /button "Check phone"/));
  assert.equal(out.match(/Phone is required\./g)?.length, 1, out);
});

test('text a live region holds beside its controls is listed without them', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/said.html` }));
  assert.match(nav, /^status "Draft saved"$/m);
  assert.match(nav, /^button "Undo" \[ref_\d+\]$/m);
});

test('an output element counts as a live region', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/said.html` }));
  assert.match(nav, /^status "0"$/m);
  assert.match(await click(ref(nav, /button "Add"/)), /^~ status "1"$/m);
});

test('read_page lists the messages that are up, like any other part of the page', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/said.html` }));
  await click(ref(nav, /button "Fail"/));
  assert.match(text(await A.call('read_page', {})), /^alert "Enter the phone number in international format\."$/m);
});

// ---------- text of a page with few controls ----------

test('a page with few controls is followed by its text, without what its controls already say', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/small.html` }));
  assert.match(nav, /\nPage text:\nYour order ships on Friday\. Questions\? Call us\.\nTotal: 36\.00 EUR$/);
});

test('after an action only the text that is new or changed is sent', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/small.html` }));
  const out = await click(ref(nav, /button "Add tip"/));
  assert.match(out, /Page now: only what is new[^\n]*\nNew page text:\nTotal: 39\.00 EUR\nThanks for the tip\.$/);
  assert.doesNotMatch(out, /ships on Friday/);
  assert.match(await click(ref(nav, /button "Add tip"/)), /Page now: no new or changed elements, messages or text\.$/);
});

test('a dialog that opens outside the main part of the page brings its own text, and not the header again', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/dialog.html` }));
  assert.match(nav, /\nPage text:\nBrand Console\nRemoving the project cannot be undone by anyone, including support\.$/);
  assert.doesNotMatch(nav.split('Page text:')[1], /Starter|Team/, 'the options of a select are its own');
  const out = await click(ref(nav, /button "Remove project"/));
  assert.match(out, /\+ button "Remove it" \[ref_\d+\]\nNew page text:\nRemove this project for good\? Its files are deleted at once\.$/);
});

test('a page of plain text is followed by its text', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/result.html?name=Ada&email=ada@example.com` }));
  assert.match(nav, /heading "Account created" \[ref_\d+\] level=1\nPage text:\nname=Ada\nemail=ada@example\.com$/);
});

test('a page with many controls is not followed by its text, and says it does not compare it', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/many.html` }));
  assert.doesNotMatch(nav, /Page text/);
  const out = await click(ref(nav, /button "Decide"/));
  assert.match(out, /Page now: no new or changed elements or messages \(other text is not compared: use get_page_text\)\.$/);
});

test('read_page does not carry the page text: get_page_text is for that', async () => {
  await A.call('navigate', { url: `${base}/small.html` });
  assert.doesNotMatch(text(await A.call('read_page', {})), /Page text|Questions/);
});

// A claim that text was compared holds only for text that was: all of it fits a reply, and everything that was sent is marked as shown.

test('a long article is not followed by its text, and no reply says that its text was compared', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/article.html` }));
  assert.doesNotMatch(nav, /Page text/);
  for (let i = 0; i < 3; i++) {
    const out = await scroll(10);
    assert.doesNotMatch(out, /page text|messages or text\./i, out);
  }
});

test('a page of many links and a long text does not carry text on the screen where few links are in view', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/mixed.html` }));
  assert.doesNotMatch(nav, /Page text/);
  for (let i = 0; i < 4; i++) {
    const out = await scroll(15);
    assert.ok(out.length < 700, `${out.length} chars:\n${out}`);
    assert.doesNotMatch(out, /Page text|Legal paragraph|messages or text\./, out);
  }
});

test('a click on a page whose text is longer than a reply can carry does not say its text was compared', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/bigtext.html` }));
  assert.doesNotMatch(nav, /Page text/);
  const out = await click(ref(nav, /button "Go"/));
  assert.doesNotMatch(out, /messages or text\./, out);
});

test('the options of a big select are not text, however many there are, and a result below it is still told', async () => {
  let nav = text(await A.call('navigate', { url: `${base}/select.html?n=250` }));
  assert.match(await click(ref(nav, /button "Go"/)), /^New page text:\nPicked Country 1$/m);
  nav = text(await A.call('navigate', { url: `${base}/select.html?n=8000` }));
  const out = await click(ref(nav, /button "Go"/));
  assert.doesNotMatch(out, /messages or text\./, out);          // the options alone fill more than a reply can carry
});

// ---------- a message that comes again ----------

test('a message that fires again is told again, even if it cleared itself in between and nobody read the page', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/toast.html` }));
  const save = ref(nav, /button "Save"/);
  assert.match(await click(save), /^(\+ )?status "Saved\."$/m);
  await new Promise(r => setTimeout(r, 900));                     // the page clears it by itself
  const again = await click(save);
  assert.match(again, /^([+~] )?status "Saved\."$/m);
  assert.doesNotMatch(again, /no new or changed/);
});

test('a message that is still up and did not fire again is not told again', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/said.html` }));
  assert.match(await click(ref(nav, /button "Save"/)), /^\+ status "Saved\."$/m);
  const out = await click(ref(nav, /button "Add"/));
  assert.match(out, /^~ status "1"$/m);
  assert.doesNotMatch(out, /Saved/);
});

// ---------- what a listing covers ----------

test('a long page whose controls are all near the screen says so and does not promise that read_page lists more; one with more below does', async () => {
  const article = text(await A.call('navigate', { url: `${base}/article.html` }));
  assert.match(article, /^\(every visible control is listed above; \d+% of the page scrolled\)$/m);
  assert.doesNotMatch(article, /read_page lists everything/, 'it would list the same');
  const out = await scroll(3);
  assert.match(out, /^\(\d+% of the page scrolled\)$/m, 'what changed is not every control');
  assert.doesNotMatch(out, /every visible control|read_page lists everything/);
  const long = text(await A.call('navigate', { url: `${base}/form.html` }));
  assert.match(long, /showing elements near the viewport, \d+% of page scrolled; read_page lists everything/);
  assert.doesNotMatch(long, /every visible control/);
});

test('a short page is not told anything about what its listing covers', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/small.html` }));
  assert.doesNotMatch(nav, /every visible control|% of the page scrolled|read_page lists everything/);
});

// ---------- text innerText does not give ----------

test('text in an open shadow root and in a same-origin frame is page text too: a change in it is told, not "no new text"', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/shadowtext.html` }));
  assert.match(nav, /\nPage text:\n[^]*Shadow status: pending/, nav);
  assert.match(nav, /\nPage text:\n[^]*Frame status: pending/, nav);
  const out = await click(ref(nav, /button "Ship it"/));
  assert.doesNotMatch(out, /no new or changed/, out);
  assert.match(out, /^(New p|P)age text:\n[^]*Shadow status: SHIPPED/m, out);       // (the whole listing is shorter than its delta here)
  assert.match(out, /^(New p|P)age text:\n[^]*Frame status: SHIPPED/m, out);
});

test('a frame from another origin has text that is not read, so no reply says that no text changed', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/frame.html` }));
  assert.match(nav, /^iframe \(cross-origin, not readable/m);
  const out = await scroll(1);
  assert.match(out, /no new or changed elements or messages \(other text is not compared: use get_page_text\)/, out);
  assert.doesNotMatch(out, /no new or changed elements, messages or text/);
});

// The role of a message is printed in front of it, and a page can write anything in the attribute: only a plain word is kept, or a line break or a
// tab in it writes a line of the listing's own shape.
test('a message whose role is not a plain word is a "live" line, not a line the page wrote', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/liverole.html` }));
  assert.doesNotMatch(nav, /\t/, 'no tab: the page wrote none of the listing');
  assert.match(nav, /^live "Live with a hostile role"$/m);
  assert.match(nav, /^alert "A plain role is printed"$/m);
  assert.match(nav, /^live "A role that tries the boundary line"$/m);
  assert.match(nav, /^status "An output with a bad role"$/m);
  assert.equal(nav.split('\n').filter(l => /^button/.test(l)).length, 1, 'one button line, the real one');
});
