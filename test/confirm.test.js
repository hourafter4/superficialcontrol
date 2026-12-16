// "Before an agent acts for you": the user is asked, in a window of the extension, before an agent clicks (or presses Enter or Space on) a control called "Place order", "Pay",
// "Delete account" and the like, and allows that one action or refuses it. The level is a setting: ask before it buys, pays or deletes ('money', the default), also before it sends,
// posts, publishes or changes settings ('all'), or don't ask ('off').
import os from 'node:os';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { skip, unskip } from './clock.js';

const SC_HOME = `${os.tmpdir()}/sc-confirm`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch, EXT_ID } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, sw, srv, base, A, page;
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ref = (tree, re) => {
  const line = tree.split('\n').find(l => re.test(l));
  assert.ok(line, `no line matching ${re} in:\n${tree}`);
  return line.match(/\[(ref_\d+)\]/)[1];
};
const setting = (level, mode = 'act') => sw.evaluate(v => chrome.storage.local.set(v), { confirmActions: level, permMode: mode }).then(() => sleep(100));
const prompts = () => ctx.pages().filter(p => p.url().includes('permission.html'));
const title = () => page.title();

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/confirm', confirmActions: 'money' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
  A = new BrowserClient('Codex');
  await A.call('navigate', { url: `${base}/risky.html` });
  page = ctx.pages().find(p => p.url().includes('risky.html'));
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

// The user answers the window with a real click, and says what it asked.
async function answer(button) {
  const win = await ctx.waitForEvent('page', { predicate: p => p.url().includes('permission.html'), timeout: 20000 });
  await win.waitForSelector('#what');
  const asked = await win.textContent('#title'), buttons = await win.locator('button:visible').allInnerTexts();
  await press(win, `#${button}`);
  return { asked, buttons };
}
// The window goes as the answer is heard: a click that closes it may be reported as one on a page that was closed.
const press = (win, sel) => win.click(sel).catch(e => { if (!/closed/i.test(e.message)) throw e; });
const click = (r, extra = {}) => A.call('computer', { action: 'left_click', ref: r, ...extra });
const refs = async () => text(await A.call('read_page', { full: true }));

test('a click on "Place order" asks first, and Allow lets that one action through', async () => {
  const r = ref(await refs(), /button "Place order"/);
  const [said, out] = await Promise.all([answer('allow'), click(r)]);
  assert.equal(said.asked, `Codex wants to click “Place order” on ${new URL(base).host}`);
  assert.deepEqual(said.buttons, ['Allow', "Don't allow"], 'there is no "always" for an action');
  assert.match(text(out), /Clicked button "Place order"/);
  assert.equal(await title(), 'ordered');
  assert.equal(prompts().length, 0, 'the window is gone');
});

test("Don't allow refuses the click, and says so to the agent", async () => {
  const before = await page.locator('#log li').count();
  const r = ref(await refs(), /button "Place order"/);
  const [, err] = await Promise.all([answer('deny'), click(r).then(() => null, e => e)]);
  assert.equal(err?.message, 'The user did not allow clicking “Place order”. Don\'t retry; tell the user what you couldn\'t do.');
  assert.equal(await page.locator('#log li').count(), before, 'nothing was clicked');
});

test('an allowed action is allowed once: the next click on it asks again', async () => {
  const r = ref(await refs(), /button "Place order"/);
  for (let i = 0; i < 2; i++) {
    const [said] = await Promise.all([answer('allow'), click(r)]);
    assert.match(said.asked, /wants to click “Place order”/);
  }
});

test('a harmless click does not ask', async () => {
  const tree = await refs();
  for (const name of ['Add to cart', 'Continue', 'Payment methods', 'Delete filter']) {
    const r = ref(tree, new RegExp(`(?:button|link) "${name}"`));
    await click(r);
    assert.equal(prompts().length, 0, name);
  }
  assert.equal(await title(), 'filter removed');
});

test('what a control is called is what it is: a click by coordinates on the text inside a button asks too', async () => {
  const at = await page.locator('#pay span').boundingBox();
  const [said] = await Promise.all([answer('deny'), A.call('computer', { action: 'left_click', coordinate: [Math.round(at.x + at.width / 2), Math.round(at.y + at.height / 2)] }).then(() => null, e => e)]);
  assert.match(said.asked, /wants to click “Pay \$5\.00”/);
  const [, out] = await Promise.all([answer('allow'), A.call('computer', { action: 'left_click', coordinate: [Math.round(at.x + at.width / 2), Math.round(at.y + at.height / 2)] })]);
  assert.match(text(out), /Clicked/);
  assert.equal(await title(), 'paid');
});

test('a control the page draws itself (a div with role button) is a button, clicked or pressed with a key', async () => {
  const r = ref(await refs(), /button "Buy now"/);
  const [said] = await Promise.all([answer('allow'), click(r)]);
  assert.match(said.asked, /wants to click “Buy now”/);
  assert.equal(await title(), 'bought');
  await page.focus('#buy');
  const [said2, out] = await Promise.all([answer('allow'), A.call('computer', { action: 'key', text: 'Enter' })]);
  assert.equal(said2.asked, `Codex wants to press Enter on “Buy now” on ${new URL(base).host}`);
  assert.match(text(out), /Pressed Enter/);
  assert.equal(await title(), 'bought by key');
});

test('Enter in a field presses the form\'s button: "Delete account" asks, a search form does not', async () => {
  const tree = await refs();
  await A.call('computer', { action: 'type', ref: ref(tree, /textbox "Search"/), text: 'shoes' });
  await A.call('computer', { action: 'key', text: 'Enter' });
  assert.equal(prompts().length, 0);
  assert.equal(await title(), 'searched');
  await A.call('computer', { action: 'type', ref: ref(tree, /textbox "Reason"/), text: 'no longer needed' });
  const [said, err] = await Promise.all([answer('deny'), A.call('computer', { action: 'key', text: 'Enter' }).then(() => null, e => e)]);
  assert.equal(said.asked, `Codex wants to press Enter to submit “Delete account” on ${new URL(base).host}`);
  assert.equal(err?.message, 'The user did not allow pressing Enter to submit “Delete account”. Don\'t retry; tell the user what you couldn\'t do.');
  assert.equal(await title(), 'searched', 'the form was not submitted');
  const [, out] = await Promise.all([answer('allow'), A.call('computer', { action: 'key', text: 'Enter' })]);
  assert.match(text(out), /Pressed Enter/);
  assert.equal(await title(), 'account deleted');
});

test('a key sequence is looked at key by key: an Enter after a Tab is on the control the Tab came to', async () => {
  const host = new URL(base).host, before = await page.locator('#log li').count();
  await page.focus('#reason');
  const [said, err] = await Promise.all([answer('deny'), A.call('computer', { action: 'key', text: 'Tab Enter' }).then(() => null, e => e)]);
  assert.equal(said.asked, `Codex wants to press Enter on “Delete account” on ${host}`);
  assert.equal(err?.message, 'The user did not allow pressing Enter on “Delete account”. Don\'t retry; tell the user what you couldn\'t do. (Already pressed: Tab. When you call again, send only the keys that are left: Enter.)');
  assert.equal(await page.locator('#log li').count(), before, 'the form was not submitted');
  await page.focus('#reason');
  const [, out] = await Promise.all([answer('allow'), A.call('computer', { action: 'key', text: 'Tab Enter' })]);
  assert.match(text(out), /Pressed Tab Enter/);
  assert.equal(await page.locator('#log li').count(), before + 1, 'the Allow let the one Enter through');
  assert.equal(await title(), 'account deleted');
  await page.focus('#reason');
  assert.equal(await A.call('computer', { action: 'key', text: 'Tab Tab' }).then(() => 'ok'), 'ok', 'a sequence of other keys asks nothing');
  assert.equal(prompts().length, 0);
});

test('in a batch, each item is asked about: a refusal stops the batch there', async () => {
  const tree = await refs();
  const before = await page.locator('#log li').count();
  const [said, out] = await Promise.all([answer('deny'), A.call('browser_batch', { actions: [
    { tool: 'computer', args: { action: 'left_click', ref: ref(tree, /button "Add to cart"/) } },
    { tool: 'computer', args: { action: 'left_click', ref: ref(tree, /button "Place order"/) } },
    { tool: 'computer', args: { action: 'left_click', ref: ref(tree, /button "Continue"/) } },
  ] })]);
  assert.match(said.asked, /wants to click “Place order”/);
  const lines = text(out);
  assert.match(lines, /1\. computer left_click: Clicked/);
  assert.match(lines, /2\. computer left_click: FAILED The user did not allow clicking “Place order”/);
  assert.match(lines, /Stopped; 1 later action\(s\) not run\./);
  assert.equal(await page.locator('#log li').count(), before + 1, 'only the harmless click ran');
});

test('"Send" is asked about at the stricter level and not at the first', async () => {
  const r = ref(await refs(), /button "Send"/);
  await click(r);
  assert.equal(prompts().length, 0, 'not at "money"');
  assert.equal(await title(), 'sent');
  await setting('all');
  const [said] = await Promise.all([answer('allow'), click(r)]);
  assert.match(said.asked, /wants to click “Send”/);
  await setting('money');
});

test("\"Don't ask\" never asks, and neither does a profile that was never set (it asks before it buys, pays or deletes)", async () => {
  const r = ref(await refs(), /button "Place order"/);
  await setting('off');
  await click(r);
  assert.equal(prompts().length, 0);
  await sw.evaluate(() => chrome.storage.local.remove('confirmActions'));
  await sleep(100);
  const [said] = await Promise.all([answer('deny'), click(r).then(() => null, e => e)]);
  assert.match(said.asked, /wants to click “Place order”/);
  await setting('money');
});

test('a call that waits 45 s without an answer says the prompt is open; the window stays and the next call finds it', async t => {
  t.after(() => unskip(sw));
  const r = ref(await refs(), /button "Place order"/);
  const first = click(r).then(() => null, e => e);
  const win = await ctx.waitForEvent('page', { predicate: p => p.url().includes('permission.html'), timeout: 20000 });
  await win.waitForSelector('#what');
  await skip(sw, 46000);
  const err = await first;
  await unskip(sw);
  assert.equal(err?.message, `Waiting for the user to allow clicking “Place order” on ${new URL(base).host}: a prompt is open in the browser. Tell the user, or call again to keep waiting.`);
  assert.equal(win.isClosed(), false, 'the window stays');
  assert.equal(prompts().length, 1);
  const second = click(r);                                         // the agent calls again: the same window, not another
  await sleep(500);
  assert.equal(prompts().length, 1);
  await press(win, '#allow');
  assert.match(text(await second), /Clicked/);
  assert.equal(prompts().length, 0);
});

test('an answer that came between two calls is kept for the one that comes again', async t => {
  t.after(() => unskip(sw));
  const r = ref(await refs(), /button "Place order"/);
  const first = click(r).then(() => null, e => e);
  const win = await ctx.waitForEvent('page', { predicate: p => p.url().includes('permission.html'), timeout: 20000 });
  await win.waitForSelector('#what');
  await skip(sw, 46000);
  assert.match((await first)?.message, /a prompt is open/);
  await unskip(sw);
  const before = await page.locator('#log li').count();
  await press(win, '#deny');                                         // the user answers while no call is waiting
  const err = await click(r).then(() => null, e => e);
  assert.match(err?.message || '', /^The user did not allow clicking “Place order”/, 'the refusal is told, and the user is not asked again');
  assert.equal(prompts().length, 0);
  assert.equal(await page.locator('#log li').count(), before);
});

test('the window cannot be answered by the page, by a script click, or by another page of the extension', async () => {
  const r = ref(await refs(), /button "Place order"/);
  const before = await page.locator('#log li').count();
  const pending = click(r).then(() => 'clicked', e => e);
  const win = await ctx.waitForEvent('page', { predicate: p => p.url().includes('permission.html'), timeout: 20000 });
  await win.waitForSelector('#what');
  const id = new URL(win.url()).searchParams.get('id');
  await win.evaluate(() => document.getElementById('allow').click());                     // a click that no user made
  const other = await ctx.newPage();                                                      // an extension page in a window of its own
  await other.goto(`chrome-extension://${EXT_ID}/welcome.html`);
  const heard = await other.evaluate(id => chrome.runtime.sendMessage({ sc: 'perm', id, choice: 'allow' }), id);
  await other.close();
  await page.evaluate(id => window.postMessage({ sc: 'perm', id, choice: 'allow' }, '*'), id);   // and the page itself
  await sleep(1200);
  assert.equal(heard, undefined, 'nobody answered the message');
  assert.equal(win.isClosed(), false, 'the question is still there');
  assert.equal(await page.locator('#log li').count(), before, 'nothing was clicked');
  await press(win, '#deny');                                                               // only the user, in that window
  assert.match((await pending).message, /did not allow clicking “Place order”/);
});

test('the Agents view says what an agent is waiting for', async () => {
  const r = ref(await refs(), /button "Place order"/);
  const pending = click(r).then(() => null, e => e);
  const win = await ctx.waitForEvent('page', { predicate: p => p.url().includes('permission.html'), timeout: 20000 });
  await win.waitForSelector('#what');
  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${EXT_ID}/welcome.html`);
  const status = await panel.evaluate(() => chrome.runtime.sendMessage({ sc: 'bridge' }));
  await panel.close();
  const mine = status.sessions.find(x => x.label === 'Codex');
  assert.equal(mine.state, 'waiting');
  assert.equal(mine.activity, `Waiting for you to allow click “Place order” on ${new URL(base).host}`);
  assert.equal(typeof mine.permWindow, 'number');
  await press(win, '#deny');
  await pending;
});

test('the agent in the side panel is asked about too, and the window says who asks', async () => {
  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${EXT_ID}/welcome.html`);
  const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, page.url());
  const tree = await panel.evaluate(tabId => new Promise(res => {
    const port = chrome.runtime.connect({ name: 'panel' });
    port.onMessage.addListener(m => res(m.result ?? m.error));
    port.postMessage({ id: 1, tool: 'read_page', args: { full: true }, tabId, label: 'Test model' });
  }), tabId);
  const r = ref(tree, /button "Place order"/);
  const run = panel.evaluate(([tabId, r]) => new Promise(res => {
    const port = chrome.runtime.connect({ name: 'panel' });
    port.onMessage.addListener(m => res(m.result ?? m.error));
    port.postMessage({ id: 2, tool: 'computer', args: { action: 'left_click', ref: r }, tabId, label: 'Test model' });
  }), [tabId, r]);
  const win = await ctx.waitForEvent('page', { predicate: p => p.url().includes('permission.html'), timeout: 20000 });
  await win.waitForSelector('#what');
  assert.equal(await win.textContent('#who'), 'Side panel agent');
  assert.match(await win.textContent('#title'), /^Test model wants to click “Place order”/);
  await press(win, '#deny');
  assert.match(await run, /The user did not allow clicking “Place order”/);
  await panel.close();
});

test('the name in the window is the page\'s, shown as text and cut short', async () => {
  await page.evaluate(() => {
    const b = document.createElement('button');
    b.id = 'long';
    b.textContent = `Delete <img src=x onerror=alert(1)> ${'everything '.repeat(20)}`;
    document.body.append(b);
  });
  const r = ref(await refs(), /button "Delete <img/);
  const [said] = await Promise.all([answer('deny'), click(r).then(() => null, e => e)]);
  assert.match(said.asked, /^Codex wants to click “Delete <img src=x onerror=alert\(1\)> everything/);
  assert.ok(said.asked.length < 160, said.asked);
  assert.match(said.asked, /…” on /);
});
