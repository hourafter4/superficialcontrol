// The check before an input goes in (gate in sw.js, aim in content.js): what an independent review of "Before an agent acts for you" and of "Ask only for sensitive sites" found that got
// by, each as a test. An input is looked at where it is made, at what it reaches, whatever tool it came through: a type with a ref that clicks first, a drag that is a click, an upload
// that clicks, a key that goes to what has the focus and not to the ref the call names, a dropdown picked by clicks, every key of a sequence. A page that cannot say what an input
// reaches is not acted on. A control is called by all it says (aria-label, text, the alt of its image). What the user allows is the control they were shown. And an agent opens web
// pages and the blank page only.
// The browser starts with "Before an agent acts for you" never touched, as it is for a user who has not opened settings (it asks before it buys, pays or deletes): the ordinary flows
// come first, so that a check that gets in the way of them is found.
import os from 'node:os';
import { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parts, suffix } from './part.js';

const test = parts(2);                                                  // (it takes over a minute: under `npm test` gate.2.test.js runs every other test of this file, in a browser of its own)
const SC_HOME = `${os.tmpdir()}/sc-gate${suffix}`;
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
const host = () => new URL(base).host;
const prompts = () => ctx.pages().filter(p => p.url().includes('permission.html'));
const logged = () => page.locator('#log li').count();
const title = () => page.title();
// The level of "Before an agent acts for you" (null: never set) and the site access mode.
const setting = async (level, mode = 'act') => {
  await sw.evaluate(([l, m]) => l == null ? chrome.storage.local.remove('confirmActions').then(() => chrome.storage.local.set({ permMode: m })) : chrome.storage.local.set({ confirmActions: l, permMode: m }), [level, mode]);
  await sleep(100);
};

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: `.profiles/gate${suffix}`, confirmActions: null }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
  A = new BrowserClient('Codex');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });
// A test that failed halfway may leave its question open: closing the window refuses it, and the next test starts clean.
beforeEach(async () => { for (const p of prompts()) await p.close().catch(() => {}); await sleep(100); });

// The page, as new, in the agent's tab, with its frames loaded.
async function fresh() {
  await A.call('navigate', { url: `${base}/gate.html` });
  page = ctx.pages().find(p => p.url().includes('gate.html'));
  for (let i = 0; i < 50 && !(page.frames().some(f => f.url().includes('gate-pay.html')) && page.frames().some(f => f.url().includes('password/frame.html'))); i++) await sleep(100);
  return text(await A.call('read_page', { full: true }));
}
// The window that asks: the user reads it and answers with a real click.
async function window() {
  const win = await ctx.waitForEvent('page', { predicate: p => p.url().includes('permission.html'), timeout: 20000 });
  await win.waitForSelector('#title');
  return win;
}
async function answer(button) {
  const win = await window();
  const asked = await win.textContent('#title');
  await press(win, `#${button}`);
  return asked;
}
const asks = (words, button = 'deny') => Promise.all([answer(button), words.then(() => null, e => e)]);
const middle = async sel => { const b = await page.locator(sel).boundingBox(); return [Math.round(b.x + b.width / 2), Math.round(b.y + b.height / 2)]; };
const inside = async (sel, dx, dy) => { const b = await page.locator(sel).boundingBox(); return [Math.round(b.x + dx), Math.round(b.y + dy)]; };
const act = (a, extra = {}) => A.call('computer', { ...a, ...extra });
// The window goes as the answer is heard: a click that closes it may be reported as one on a page that was closed.
const press = (win, sel) => win.click(sel).catch(e => { if (!/closed/i.test(e.message)) throw e; });
const NO = what => `The user did not allow ${what}. Don't retry; tell the user what you couldn't do.`;

// ---------- the setting never touched ----------

test('ordinary pages and flows are not asked about at the setting nobody has touched: clicks, typing, fields, key sequences, a batch', async () => {
  await setting(null);
  const tree = await fresh();
  await act({ action: 'left_click', ref: ref(tree, /button "Continue"/) });
  assert.equal(await title(), 'plain');
  await A.call('form_input', { fields: [{ ref: ref(tree, /textbox "Name"/), value: 'Ann' }, { ref: ref(tree, /textbox "Email"/), value: 'ann@example.com' },
    { ref: ref(tree, /combobox "Plan"/), value: 'Pro' }, { ref: ref(tree, /checkbox "Send me news"/), value: true }] });
  assert.equal(await page.inputValue('#name'), 'Ann');
  assert.equal(await page.inputValue('#plan'), 'Pro');
  assert.equal(await page.isChecked('#news'), true);
  await act({ action: 'type', ref: ref(tree, /textbox "Search"/), text: 'shoes' });
  await act({ action: 'key', text: 'Enter' });
  assert.equal(await title(), 'searched');
  await page.focus('#sel');
  assert.match(text(await act({ action: 'key', text: 'Down Down Enter' })), /^Pressed Down Down Enter\./, 'a select is walked down with keys and chosen with Enter');
  await act({ action: 'key', text: 'Tab Tab' });
  await act({ action: 'left_click', ref: ref(tree, /button "Create account"/) });
  assert.equal(await title(), 'signed up');
  const out = await A.call('browser_batch', { actions: [
    { tool: 'computer', args: { action: 'type', ref: ref(tree, /textbox "Name"/), text: 'Bo' } },
    { tool: 'computer', args: { action: 'key', text: 'Tab Tab Tab' } },
    { tool: 'computer', args: { action: 'left_click', ref: ref(tree, /button "Continue"/) } },
  ] });
  assert.doesNotMatch(text(out), /FAILED/);
  assert.equal(prompts().length, 0);
});

// ---------- only web pages are opened ----------

test('an agent opens web pages and the blank page: javascript:, file:, data: and blob: are refused by navigate and tabs_create, and the page is as it was', async () => {
  await setting('money');
  await fresh();
  const tabs = ctx.pages().length;
  for (const url of ['javascript:document.title="js ran"', 'JaVaScRiPt:document.title="js ran"', 'file:///etc/hosts', 'data:text/html,<title>data ran</title>', 'blob:http://example.com/1']) {
    const err = await A.call('navigate', { url }).then(() => null, e => e);
    assert.match(err?.message || '', /addresses are not opened: an agent opens web pages \(http: or https:\) and about:blank/, url);
    const refused = await A.call('tabs_create', { url }).then(() => null, e => e);
    assert.match(refused?.message || '', /addresses are not opened/, url);
  }
  assert.equal(await title(), 'Gate', 'no script ran in the page');
  assert.equal(ctx.pages().length, tabs, 'no tab was made');
  assert.match(text(await A.call('get_page_text', {})), /Gate/, 'and what is read is still the page');
  assert.match((await A.call('navigate', { url: 'chrome://settings' }).then(() => null, e => e))?.message || '', /off limits/, 'the browser\'s own pages are told as before');
  assert.match(text(await A.call('navigate', { url: 'about:blank' })), /^Navigated\./, 'the blank page is allowed');
  await fresh();
  const made = text(await A.call('tabs_create', { url: `${base}/form.html` }));
  assert.match(made, /^Created tabId=\d+/);
  await A.call('tabs_close', { tabId: Number(/tabId=(\d+)/.exec(made)[1]) });
});

test('a host and a port is an address, not a scheme: localhost, a name with a dot and a number are opened, this computer\'s and numbers without https; javascript: and the like are refused as before', async () => {
  await setting('money');
  await fresh();
  const port = new URL(base).port;
  for (const [asked, opened] of [[`localhost:${port}/form.html`, `http://localhost:${port}/form.html`], [`127.0.0.1:${port}/form.html`, `http://127.0.0.1:${port}/form.html`]]) {
    assert.match(text(await A.call('navigate', { url: asked })), /^Navigated\. .*— http:/, asked);
    assert.ok(ctx.pages().some(p => p.url() === opened), opened);
  }
  for (const url of ['javascript:1', 'javascript:1/alert(1)', 'data:1', 'file:1', 'view-source:1', 'about:1']) {
    assert.match((await A.call('navigate', { url }).then(() => null, e => e))?.message || '', /addresses are not opened|off limits/, url);
    assert.match((await A.call('tabs_create', { url }).then(() => null, e => e))?.message || '', /addresses are not opened|off limits/, url);
  }
  // A name with a port is a host, served with https: what is asked of the user is about that host, and nothing is loaded.
  await setting('money', 'ask');
  try {
    const [win, err] = await Promise.all([window().then(async w => { const t = await w.textContent('#title'); await press(w, '#deny'); return t; }),
      A.call('tabs_create', { url: 'example.com:8080' }).then(() => null, e => e)]);
    assert.equal(win, 'Let Codex read and act on example.com:8080?');
    assert.equal(err?.message, 'The user did not allow Codex on example.com:8080. Don\'t retry; tell the user what you couldn\'t do.');
  } finally { await setting('money'); }
});

// ---------- every way to a click is asked about, at the click ----------

test('type with a ref or a point clicks first, and that click is asked about', async () => {
  await setting('money');
  const tree = await fresh();
  const before = await logged();
  const [said, err] = await asks(act({ action: 'type', ref: ref(tree, /button "Place order"/), text: 'x' }));
  assert.equal(said, `Codex wants to click “Place order” on ${host()}`);
  assert.equal(err?.message, NO('clicking “Place order”'));
  const [said2, err2] = await asks(act({ action: 'type', coordinate: await middle('#order'), text: 'x' }));
  assert.match(said2, /wants to click “Place order”/);
  assert.match(err2?.message, /did not allow clicking “Place order”/);
  const [said3] = await asks(A.call('browser_batch', { actions: [{ tool: 'computer', args: { action: 'type', ref: ref(tree, /button "Place order"/), text: 'x' } }] }));
  assert.match(said3, /wants to click “Place order”/);
  assert.equal(await logged(), before, 'nothing was clicked');
});

test('a drag that starts and ends on a button is a click on it, and a drop onto one is asked about too', async () => {
  await setting('money');
  const tree = await fresh();
  const order = ref(tree, /button "Place order"/), before = await logged();
  const [said, err] = await asks(act({ action: 'left_click_drag', start_ref: order, ref: order }));
  assert.equal(said, `Codex wants to drag from “Place order” on ${host()}`);
  assert.equal(err?.message, NO('dragging from “Place order”'));
  const at = await middle('#order');
  const [said2] = await asks(act({ action: 'left_click_drag', start_coordinate: at, coordinate: at }));
  assert.match(said2, /wants to drag from “Place order”/);
  const [said3] = await asks(act({ action: 'left_click_drag', start_ref: ref(tree, /link "Harmless link"/), ref: order }));
  assert.match(said3, /wants to drag onto “Place order”/);
  assert.equal(await logged(), before, 'nothing was clicked');
  const [, out] = await Promise.all([answer('allow'), act({ action: 'left_click_drag', start_ref: order, ref: order })]);
  assert.match(text(out), /Dragged/);
  assert.equal(await title(), 'ordered', 'allowed, it is the click it was');
});

test('an upload by the ref of a button has no file input to reach, so it clicks the ref: asked about', async () => {
  await setting('money');
  const tree = await fresh();
  const before = await logged();
  const [said, err] = await asks(A.call('file_upload', { ref: ref(tree, /button "Place order"/), paths: ['/tmp/nothing.txt'] }));
  assert.match(said, /wants to click “Place order”/);
  assert.match(err?.message, /did not allow clicking “Place order”/);
  assert.equal(await logged(), before);
});

test('Enter and Space go to what has the focus, not to the ref or the point the call names', async () => {
  await setting('money');
  const tree = await fresh();
  const before = await logged();
  await page.focus('#order');
  const [said, err] = await asks(act({ action: 'key', text: 'Enter' }, { ref: ref(tree, /link "Harmless link"/) }));
  assert.equal(said, `Codex wants to press Enter on “Place order” on ${host()}`);
  assert.match(err?.message, /did not allow pressing Enter on “Place order”/);
  const [said2] = await asks(act({ action: 'key', text: 'Enter' }, { coordinate: [900, 700] }));
  assert.match(said2, /wants to press Enter on “Place order”/);
  const [said3] = await asks(act({ action: 'key', text: 'Space' }, { ref: ref(tree, /button "Continue"/) }));
  assert.match(said3, /wants to press Space on “Place order”/);
  assert.equal(await logged(), before);
  await page.focus('#plain');
  await act({ action: 'key', text: 'Enter' }, { ref: ref(tree, /button "Place order"/) });
  assert.equal(await title(), 'plain', 'and a ref to a button that is asked about does not ask about an Enter that goes to another');
  assert.equal(prompts().length, 0);
});

test('a dropdown that form_input picks with clicks: an option that deletes is asked about', async () => {
  await setting('money');
  const tree = await fresh();
  const before = await logged();
  const [said, err] = await asks(A.call('form_input', { ref: ref(tree, /combobox \[ref_\d+\] value="Action"/), value: 'Delete everything' }));
  assert.equal(said, `Codex wants to click “Delete everything” on ${host()}`);
  assert.match(err?.message, /did not allow clicking “Delete everything”/);
  assert.equal(await logged(), before, 'the option was not picked');
  const tree2 = text(await A.call('read_page', { full: true }));
  await A.call('form_input', { ref: ref(tree2, /combobox \[ref_\d+\] value="Action"/), value: 'Keep' });
  assert.equal(await title(), 'menu: Keep', 'an option that does not delete is picked without a question');
});

test('a double-click and a triple-click are said as what they are', async () => {
  await setting('money');
  const tree = await fresh();
  const order = ref(tree, /button "Place order"/);
  const [a, errA] = await asks(act({ action: 'double_click', ref: order }));
  assert.equal(a, `Codex wants to double-click “Place order” on ${host()}`);
  assert.equal(errA?.message, NO('double-clicking “Place order”'));
  const [b] = await asks(act({ action: 'triple_click', ref: order }));
  assert.match(b, /wants to triple-click “Place order”/);
  const [c] = await asks(act({ action: 'right_click', ref: order }));
  assert.match(c, /wants to right-click “Place order”/);
});

// ---------- a page that cannot be looked at ----------

test('a form with a field called "elements" does not hide its button', async () => {
  await setting('money');
  const tree = await fresh();
  const before = await logged();
  const [said, err] = await asks(act({ action: 'left_click', ref: ref(tree, /button "Delete account"/) }));
  assert.equal(said, `Codex wants to click “Delete account” on ${host()}`);
  assert.match(err?.message, /did not allow clicking “Delete account”/);
  assert.equal(await logged(), before);
});

test('a page that does not say what a click reaches in time is not clicked', async () => {
  await setting('money');
  await fresh();
  const before = await logged(), at = await middle('#order');
  await page.evaluate(() => setTimeout(() => { for (const end = Date.now() + 9000; Date.now() < end;); }, 50));       // the page is busy for 9 s
  await sleep(200);
  const err = await act({ action: 'left_click', coordinate: at }).then(() => null, e => e);
  assert.match(err?.message || '', /^The extension could not look at what this would reach \(the page did not answer in time\), so it was not done\./);
  await sleep(9000);
  assert.equal(await logged(), before, 'and it was not clicked later, when the page woke');
  assert.equal(prompts().length, 0);
});

// ---------- names the check could not see ----------

test('a button that is called one thing by its aria-label and another by its text is asked about by either', async () => {
  await setting('money');
  const tree = await fresh();
  const before = await logged();
  const [said, err] = await asks(act({ action: 'left_click', ref: ref(tree, /button "Go on"/) }));
  assert.equal(said, `Codex wants to click “Pay $50.00” on ${host()}`);
  assert.match(err?.message, /did not allow clicking “Pay \$50\.00”/);
  assert.equal(await logged(), before);
});

test('a div with an icon and no role is called by the words beside the icon, and a link that is an image by its alt', async () => {
  await setting('money');
  const tree = await fresh();
  const before = await logged();
  const [a] = await asks(act({ action: 'left_click', coordinate: await middle('#ic') }));
  assert.match(a, /wants to click “Place order”/);
  const [b] = await asks(act({ action: 'left_click', ref: ref(tree, /link "Buy now"|link \[ref/) }));
  assert.match(b, /wants to click “Buy now”/);
  const [c] = await asks(act({ action: 'left_click', coordinate: await middle('#imgbuy img') }));
  assert.match(c, /wants to click “Buy now”/);
  assert.equal(await logged(), before);
});

test('a "Pay now" in a frame of another site that is called a payment is asked about: its buttons cannot be read', async () => {
  await setting('money');
  await fresh();
  const before = await logged();
  const [said, err] = await asks(act({ action: 'left_click', coordinate: await inside('#payframe', 40, 25) }));
  assert.equal(said, `Codex wants to click in the payment form “Secure frame” of another site on ${host()}`);
  assert.match(err?.message, /did not allow clicking in the payment form “Secure frame” of another site/);
  assert.equal(await logged(), before, 'nothing in the frame was pressed');
  const [, out] = await Promise.all([answer('allow'), act({ action: 'left_click', coordinate: await inside('#payframe', 40, 25) })]);
  assert.match(text(out), /Clicked/);
  await sleep(300);
  assert.equal(await title(), 'frame says paid', 'allowed, the click reached it');
});

// ---------- what a reply says ----------

test('a click that leads to a page the user has not allowed does not tell what is on it, or its title; an expect does not read it', async () => {
  await setting('off', 'sensitive');
  try {
    const tree = await fresh();
    // An agent of a harness: the listing that follows an action is read, and asks. Refused, the reply has what it can say, and not what the expect found.
    const [said, out] = await Promise.all([window().then(async win => { const t = await win.textContent('#title'); await press(win, '#deny'); return t; }),
      act({ action: 'left_click', ref: ref(tree, /link "Go to the next page"/), expect: { text: 'Balance' } })]);
    assert.equal(said, `Let Codex read and act on ${host()}?`);
    const reply = text(out);
    assert.doesNotMatch(reply, /Balance|12,345|Checkout/);
    assert.doesNotMatch(reply, /Pay —/, 'not even its title');
    assert.match(reply, /Done\. The page it ended on is on .*, which the user has not allowed yet/);
    assert.match(reply, /Expect not checked: the page is on .*, which the user has not allowed yet/);
    assert.match(reply, /The page could not be listed after that: The user did not allow Codex/);
    // The agent of the side panel: nothing is read after the action. The click asks nothing, and tells nothing; the next read asks.
    const tree2 = await fresh();
    const panel = await ctx.newPage();
    await panel.goto(`chrome-extension://${EXT_ID}/welcome.html`);
    const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, page.url());
    const call = (id, tool, args) => panel.evaluate(([id, tool, args, tabId]) => new Promise(res => {
      const port = chrome.runtime.connect({ name: 'panel' });
      port.onMessage.addListener(m => res(m.result ?? m.error));
      port.postMessage({ id, tool, args, tabId, label: 'Test model' });
    }), [id, tool, args, tabId]);
    const said2 = await call(1, 'computer', { action: 'left_click', ref: ref(tree2, /link "Go to the next page"/), expect: { text: 'Balance' } });
    assert.doesNotMatch(said2, /Balance|12,345|Checkout|Pay —/);
    assert.match(said2, /Done\. The page it ended on is on .*, which the user has not allowed yet/);
    assert.equal(prompts().length, 0, 'the click asked nothing');
    const [, read] = await Promise.all([window().then(win => press(win, '#session')), call(2, 'read_page', {})]);
    assert.match(read, /Checkout/, 'the read asks, and gives what is there once it is allowed');
    await panel.close();
  } finally { await setting('money'); }
});

test('navigate to a page that sends on to one the user has not allowed does not tell its title or address either', async () => {
  await setting('off', 'sensitive');
  try {
    await fresh();
    const [said, out] = await Promise.all([window().then(async win => { const t = await win.textContent('#title'); await press(win, '#deny'); return t; }),
      A.call('navigate', { url: `${base}/redirect?to=/checkout/pay.html` })]);
    assert.equal(said, `Let Codex read and act on ${host()}?`);
    assert.doesNotMatch(text(out), /Pay —|Checkout|checkout\/pay/, 'not where it ended, nor its title');
    assert.match(text(out), /^Done\. The page it ended on is on .*, which the user has not allowed yet/);
  } finally { await setting('money'); }
});

// ---------- typing into secrets (sensitive site access) ----------

test('a key that types with shift or alt, or pastes, into a password field is typing; select all and copy are not', async () => {
  await setting('off', 'sensitive');
  try {
    await fresh();
    await page.focus('#pw');
    for (const key of ['x', 'shift+x', 'alt+x', 'ctrl+v', 'cmd+v']) {
      const [said, err] = await asks(act({ action: 'key', text: key }));
      assert.equal(said, `Codex wants to type into a password field on ${host()}`, key);
      assert.match(err?.message, /did not allow Codex to type into a password field/, key);
    }
    assert.equal(await page.inputValue('#pw'), '', 'nothing reached the field');
    await act({ action: 'key', text: 'ctrl+a' });
    await act({ action: 'key', text: 'ctrl+c' });
    await act({ action: 'key', text: 'Tab' });
    assert.equal(prompts().length, 0);
  } finally { await setting('money'); }
});

test('the other names of the modifiers: command, controlormeta, super and win make a shortcut as ctrl does (a paste is still typing), and option+Enter is a new line as alt+Enter is', async () => {
  // A call that is not to be asked about: it goes through, or a window opens (which is refused, so that the call ends).
  const quiet = words => Promise.race([words.then(() => 'not asked'), window().then(async win => { const t = await win.textContent('#title'); await press(win, '#deny'); return t; })]);
  await setting('off', 'sensitive');
  try {
    await fresh();
    await page.focus('#pw');
    for (const key of ['Command+a', 'controlormeta+c', 'super+a', 'win+c']) assert.equal(await quiet(act({ action: 'key', text: key })), 'not asked', key);
    assert.equal(await page.inputValue('#pw'), '', 'nothing reached the field');
    const [said] = await asks(act({ action: 'key', text: 'Command+v' }));
    assert.equal(said, `Codex wants to type into a password field on ${host()}`);
    await setting('all');
    await fresh();
    await page.focus('#msg');
    assert.equal(await quiet(act({ action: 'key', text: 'option+Enter' })), 'not asked');
  } finally { await setting('money'); }
});

test('typing at the label of a password field is typing into it; so are a PIN and a card number in another language', async () => {
  await setting('off', 'sensitive');
  try {
    const tree = await fresh();
    const [said, err] = await asks(act({ action: 'type', coordinate: await middle('#pwl'), text: 'secret' }));
    assert.equal(said, `Codex wants to type into a password field on ${host()}`);
    assert.match(err?.message, /did not allow Codex to type into a password field/);
    assert.equal(await page.inputValue('#pw'), '', 'the label passed the focus to the field, and the typing was not let in');
    for (const [re, kind] of [[/textbox "PIN"/, 'a PIN'], [/textbox "Kortelės numeris"/, 'a card'], [/textbox "Code"/, 'a one-time code']]) {
      await sw.evaluate(() => chrome.storage.local.set({ sites: {} }));
      const [s] = await asks(act({ action: 'type', ref: ref(tree, re), text: '1234' }));
      assert.equal(s, `Codex wants to type into ${kind} field on ${host()}`, String(re));
    }
    await act({ action: 'type', ref: ref(tree, /textbox "Zip code"/), text: '12345' });                       // a short numeric box is a code only if it is not called a zip, a coupon...
    assert.equal(prompts().length, 0);
  } finally { await setting('money'); }
});

test('a sign-in frame of another site is told by its address: typing in it asks', async () => {
  await setting('off', 'sensitive');
  try {
    await fresh();
    const [said, err] = await asks(act({ action: 'type', coordinate: await middle('#loginframe'), text: 'secret' }));
    assert.equal(said, `Codex wants to type into a sign-in form from another site on ${host()}`);
    assert.match(err?.message, /did not allow Codex to type into a sign-in form from another site/);
    assert.equal(await page.frames().find(f => f.url().includes('password/frame.html')).inputValue('#fp'), '');
  } finally { await setting('money'); }
});

// ---------- what the user allowed ----------

test('what the user allowed is the control they were shown: a page that swaps the button while they decide is asked about again', async () => {
  await setting('money');
  const tree = await fresh();
  const before = await logged();
  const click = act({ action: 'left_click', ref: ref(tree, /button "Place order"/) }).then(() => null, e => e);
  const first = await window();
  await page.evaluate(() => {                                              // another button of the same name, in the same place
    const old = document.getElementById('order'), now = old.cloneNode(true);
    now.removeAttribute('id');
    now.setAttribute('onclick', "did('another Place order')");
    old.replaceWith(now);
  });
  await press(first, '#allow');
  const second = await window();                                           // the answer was for the button that was there: the user is asked about this one
  assert.match(await second.textContent('#title'), /wants to click “Place order”/);
  assert.notEqual(second, first);
  await press(second, '#deny');
  assert.match((await click)?.message, /did not allow clicking “Place order”/);
  assert.equal(await logged(), before, 'neither button was clicked');
});

test('while a question about a tab is open the tab holds still: another action there waits for the answer, and no second window opens', async () => {
  await setting('money');
  const tree = await fresh();
  const before = await logged();
  const first = act({ action: 'left_click', ref: ref(tree, /button "Place order"/) }).then(() => null, e => e);
  const win = await window();
  const second = act({ action: 'left_click', ref: ref(tree, /button "Continue"/) });                       // harmless, but it waits
  const third = act({ action: 'left_click', ref: ref(tree, /button "Delete account"/) }).then(() => null, e => e);       // would ask, and waits behind the first
  await sleep(1500);
  assert.equal(prompts().length, 1, 'one window for one tab');
  assert.equal(await logged(), before, 'nothing else was done meanwhile');
  const next = window();                                                                                   // (the window of the third opens as soon as the first is answered)
  await press(win, '#deny');
  assert.match((await first)?.message, /did not allow clicking “Place order”/);
  assert.match(text(await second), /Clicked/);
  const again = await next;
  assert.match(await again.textContent('#title'), /wants to click “Delete account”/);
  await press(again, '#deny');
  assert.match((await third)?.message, /did not allow clicking “Delete account”/);
  assert.equal(await logged(), before + 1, 'only the harmless click was done');
});

test('the window takes no answer in its first half second', async () => {
  await setting('money');
  const tree = await fresh();
  const click = act({ action: 'left_click', ref: ref(tree, /button "Place order"/) }).then(() => null, e => e);
  const win = await window();
  assert.equal(await win.locator('#deny').isDisabled(), true, 'the buttons are off as it opens');
  await sleep(800);
  assert.equal(await win.locator('#deny').isDisabled(), false);
  await press(win, '#deny');
  await click;
});

// ---------- what the check costs ----------

test('the check has no round trip of its own: what a click, a key, typing or a field reaches comes with the call that finds it, and the page is asked a second time only after an answer', async () => {
  // The calls to the page (executeScript) that ask what an input reaches ("aim") are counted in the worker.
  const count = () => sw.evaluate(() => globalThis.aims);
  await sw.evaluate(() => {
    globalThis.aims = 0;
    globalThis.realExecute ??= chrome.scripting.executeScript;
    chrome.scripting.executeScript = function (o) { if (o?.args?.[0] === 'aim') globalThis.aims++; return globalThis.realExecute.apply(this, arguments); };
  });
  try {
    for (const [level, mode, allowed] of [['money', 'act', false], ['all', 'ask', true], ['money', 'sensitive', true], ['money', 'sensitive', false], ['off', 'sensitive', false]]) {
      await sw.evaluate(([h, on]) => chrome.storage.local.set({ sites: on ? { [h]: true } : {} }), [host(), allowed]);
      await setting(level, mode);
      const tree = await fresh();
      const was = await count();
      await act({ action: 'left_click', ref: ref(tree, /button "Continue"/) });
      await act({ action: 'left_click', coordinate: await middle('#plain') });
      await act({ action: 'type', ref: ref(tree, /textbox "Search"/), text: 'abc' });
      await act({ action: 'key', text: 'Enter' });
      await A.call('form_input', { ref: ref(tree, /textbox "Name"/), value: 'Ann' });
      assert.equal(await count() - was, 0, `${level} / ${mode}${allowed ? ' (allowed)' : ''}: the page was asked what an input reaches`);
      assert.equal(prompts().length, 0);
    }
  } finally {
    await sw.evaluate(() => { chrome.scripting.executeScript = globalThis.realExecute; });
    await sw.evaluate(() => chrome.storage.local.set({ sites: {} }));
    await setting('money');
  }
});

// ---------- the stricter level ----------

test('at the stricter level Enter in a message box is asked about by the buttons round it; shift+Enter is a new line; at the first level it is not asked', async () => {
  const tree = await fresh();
  void tree;
  await setting('money');
  await page.focus('#msg');
  await act({ action: 'key', text: 'Enter' });
  assert.equal(await title(), 'sent by Enter', 'at the first level it is sent');
  await setting('all');
  try {
    const before = await logged();
    await page.focus('#msg');
    const [said, err] = await asks(act({ action: 'key', text: 'Enter' }));
    assert.equal(said, `Codex wants to press Enter (it may press “Send”) on ${host()}`);
    assert.match(err?.message, /did not allow pressing Enter \(it may press “Send”\)/);
    assert.equal(await logged(), before, 'not sent');
    await act({ action: 'key', text: 'shift+Enter' });
    assert.equal(prompts().length, 0, 'a new line is not a send');
    assert.equal(await logged(), before);
  } finally { await setting('money'); }
});
