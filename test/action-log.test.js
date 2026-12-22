import os from 'node:os';
// The action log: every call an agent makes is one entry (when, which agent, what it did, on which page, to which element, how it went), kept on this computer and shown in the side panel's
// Log view. What was typed or set is never written, and no tool reads the log. Real Chromium + extension + native host, against the fixture pages.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, unskip } from './clock.js';

const SC_HOME = `${os.tmpdir()}/sc-actionlog`;
const FILES = `${os.tmpdir()}/sc-actionlog-files`;
const UPLOADS = `${os.tmpdir()}/sc-actionlog-up`;
for (const d of [SC_HOME, FILES, UPLOADS]) fs.rmSync(d, { recursive: true, force: true });
fs.mkdirSync(UPLOADS, { recursive: true });
process.env.SC_HOME = SC_HOME;
const { launch, EXT_ID } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
const { LOG_MAX, LOG_DAYS, placeOf, subject, seenSubject, valueSays, coveredBy, outcomeOf, errorSays, entryOf, pruned } = await import('../extension/actionlog.js');

let ctx, sw, srv, base, host, reader;
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ref = (tree, re) => {
  const line = tree.split('\n').find(l => re.test(l));
  assert.ok(line, `no line matching ${re} in:\n${tree}`);
  return line.match(/\[(ref_\d+)\]/)[1];
};
const until = async (fn, what, ms = 10000) => {
  for (const end = Date.now() + ms; ;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
};
const fails = p => p.then(() => 'did not fail', e => e);
const setting = v => sw.evaluate(v => chrome.storage.local.set(v), v).then(() => sleep(100));

// The log as the side panel gets it: over the port of its own, from a page of the extension.
const logNow = () => reader.evaluate(() => new Promise((res, rej) => {
  const port = chrome.runtime.connect({ name: 'actionlog' });
  port.onMessage.addListener(m => { if (m.all) { port.disconnect(); res(m.all); } });
  setTimeout(() => rej(new Error('the log did not come')), 5000);
}));
const entriesOf = async agent => (await logNow()).filter(e => e.a === agent);
// What chrome.storage.local holds of it: written a moment after the entries are made.
const stored = () => sw.evaluate(() => chrome.storage.local.get('actionLog').then(v => v.actionLog ?? null));
const shape = e => [e.act, e.el ?? '', e.note ?? '', e.out];

before(async () => {
  ({ srv, base } = await serve());
  host = new URL(base).host;
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/actionlog', downloads: FILES }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
  reader = await ctx.newPage();
  await reader.goto(`chrome-extension://${EXT_ID}/welcome.html`);
});
after(async () => { await ctx?.close(); srv?.close(); });

// ---------- the words ----------
test('an address is kept as its origin and path; one that carries its content only says what kind it is', () => {
  assert.equal(placeOf('https://shop.example/checkout/step-2?token=abc&x=1#pay'), 'https://shop.example/checkout/step-2');
  assert.equal(placeOf('http://127.0.0.1:8080/a b?q=1'), 'http://127.0.0.1:8080/a%20b');
  assert.equal(placeOf('https://user:secret@host.example/p'), 'https://host.example/p');
  assert.equal(placeOf('about:blank'), 'about:blank');
  assert.equal(placeOf('chrome://settings/passwords?x=1'), 'chrome://settings/passwords');
  assert.equal(placeOf('file:///Users/me/.ssh/id_rsa'), 'file:///Users/me/.ssh/id_rsa');
  assert.equal(placeOf('data:text/html,<p>secret</p>'), 'data:');
  assert.equal(placeOf('javascript:alert(document.cookie)'), 'javascript:');
  assert.equal(placeOf('not an address'), '');
});

test('an element is said in the words of the listing; a field that holds a secret is only said to be one', () => {
  assert.equal(subject({ desc: 'button "Place order"' }), 'button "Place order"');
  assert.equal(subject({ desc: '(412, 300) on button "Search" [ref_4]' }), 'button "Search"');
  assert.equal(subject({ desc: '(412, 300)' }), '(412, 300)');
  assert.equal(subject({ desc: 'textbox ""' }), 'textbox');
  assert.equal(subject({ desc: 'textbox "Password"', seen: { field: 'password' } }), 'a password field');
  assert.equal(subject({ desc: 'textbox "Card number"', seen: { field: 'card' } }), 'a card field');
  assert.equal(subject({ desc: 'textbox "Code"', seen: { field: 'otp' } }), 'a one-time-code field');
  assert.equal(subject({ desc: 'textbox "Email"', seen: { field: '' } }), 'textbox "Email"');
  assert.equal(seenSubject({ role: 'textbox', name: 'Email', field: '' }), 'textbox "Email"');
  assert.equal(seenSubject({ role: 'textbox', name: 'Password', field: 'password' }), 'a password field');
  assert.equal(seenSubject({ role: '', name: '' }), '');
  assert.equal(seenSubject({ error: 'the page is busy' }), '');
  assert.equal(valueSays('hunter2'), '7 characters');
  assert.equal(valueSays('x'), '1 character');
  assert.equal(valueSays(true), '', 'a value that is not text is not counted');
});

test('how it went: done, allowed, refused (a site), denied (an action), covered, error; an error is one short line without anything quoted', () => {
  assert.equal(outcomeOf(null, false), 'done');
  assert.equal(outcomeOf(null, true), 'allowed');
  assert.equal(outcomeOf(Object.assign(new Error('x'), { refusal: 'site' }), false), 'refused');
  assert.equal(outcomeOf(Object.assign(new Error('x'), { refusal: 'act' }), true), 'denied');
  assert.equal(outcomeOf(Object.assign(new Error('x'), { covered: true }), false), 'covered');
  assert.equal(outcomeOf(new Error('x'), false), 'error');
  assert.equal(errorSays(new Error('Typed 14 chars, but textbox "Email" still shows "hunter2": the text did not go in.\nsecond line')), 'Typed 14 chars, but textbox … still shows …: the text did not go in.');
  assert.equal(errorSays(new Error('no option "Gold"; options: Free, Pro, Team')), 'no option …');
  // A key is quoted as it was sent: its own quotes and backslashes must not let it through.
  for (const key of ['hunter2\\', 'pa"ss', 'a"b"c', 'x\\"y']) assert.equal(errorSays(new Error(`unknown key "${key}"`)), 'unknown key …', key);
  // A click on plain text is named by its tag, not by what it says, and so is what covers a control.
  assert.equal(subject({ desc: '(10, 20) on <p> "My diagnosis is private"' }), '<p>');
  assert.equal(subject({ desc: '(10, 20) on <div>' }), '<div>');
  assert.equal(coveredBy({ covered: '<div> "We value your privacy"' }), 'covered by <div>');
  assert.equal(coveredBy({ covered: '<div.fc-dialog-overlay>' }), 'covered by <div.fc-dialog-overlay>');
  assert.equal(errorSays(new Error(`The user did not allow “Pay”. ${'x'.repeat(200)}`)).length, 120);
  const e = entryOf({ act: 'click', url: 'https://a.example/p?q=1', el: 'button "Pay"', note: '', allowed: false }, 'Claude Code', '#8958FE', new Error('boom'), 5);
  assert.deepEqual(e, { t: 5, a: 'Claude Code', c: '#8958FE', act: 'click', url: 'https://a.example/p', el: 'button "Pay"', out: 'error', err: 'boom' });
});

test(`what is kept: the newest ${LOG_MAX}, and none older than ${LOG_DAYS} days`, () => {
  const now = 100 * 86400000, day = 86400000;
  const old = { t: now - LOG_DAYS * day - 1, a: 'old' }, edge = { t: now - LOG_DAYS * day + 1, a: 'edge' }, fresh = { t: now, a: 'fresh' };
  assert.deepEqual(pruned([old, edge, fresh], now), [edge, fresh], 'a week and a moment ago goes');
  const many = Array.from({ length: LOG_MAX + 25 }, (_, i) => ({ t: now, a: `#${i}` }));
  const kept = pruned(many, now);
  assert.equal(kept.length, LOG_MAX);
  assert.equal(kept[0].a, '#25', 'the oldest go');
  assert.equal(kept.at(-1).a, `#${LOG_MAX + 24}`);
  assert.deepEqual(pruned(many, now, 3).map(e => e.a), [`#${LOG_MAX + 22}`, `#${LOG_MAX + 23}`, `#${LOG_MAX + 24}`]);
});

// ---------- what a call makes ----------
test('each call is an entry: the agent, what it did, the page without its query string, the element, and how it went', async () => {
  const A = new BrowserClient('Logger');
  try {
    const nav = text(await A.call('navigate', { url: `${base}/form.html?token=s3cret#frag` }));
    const name = ref(nav, /textbox "Name"/);
    await A.call('computer', { action: 'left_click', ref: name });
    await A.call('computer', { action: 'type', ref: name, text: 'Ada Lovelace-9183' });
    await A.call('computer', { action: 'key', text: 'Tab' });
    await A.call('form_input', { ref: ref(nav, /combobox "Plan"/), value: 'Pro' });
    await A.call('computer', { action: 'scroll', scroll_direction: 'down' });
    const made = /tabId=(\d+)/.exec(text(await A.call('tabs_create', { url: `${base}/list.html?q=zzz` })))[1];
    await A.call('tabs_close', { tabId: Number(made) });
    const log = await entriesOf('Logger');
    assert.deepEqual(log.map(shape), [
      ['navigate', '', '', 'done'],
      ['click', 'textbox "Name"', '', 'done'],
      ['type', 'textbox "Name"', '17 characters', 'done'],
      ['key', 'textbox "Name"', 'Tab', 'done'],
      ['form_input', 'combobox "Plan"', '3 characters', 'done'],
      ['scroll', '', 'down', 'done'],
      ['tabs_create', '', '', 'done'],
      ['tabs_close', '', '', 'done'],
    ], 'no entry for the listing that comes with an action, none for the batch itself');
    assert.deepEqual(log.map(e => e.url), [
      `${base}/form.html`, `${base}/form.html`, `${base}/form.html`, `${base}/form.html`, `${base}/form.html`, `${base}/form.html`, `${base}/list.html`, `${base}/list.html`],
    'the address has no query string and no fragment');
    assert.ok(log.every(e => /^#[0-9a-f]{6}$/i.test(e.c) && Math.abs(Date.now() - e.t) < 120000), 'each has the colour of its agent and the time it was made');
    assert.ok(log.every((e, i) => i === 0 || e.t >= log[i - 1].t), 'in the order they were made');
  } finally { A.close(); }
});

test('a hand-over to the user is an entry, with the reason the agent gave: one, however long the agent waits', async () => {
  const A = new BrowserClient('Needs you');
  try {
    await A.call('navigate', { url: `${base}/login.html?next=/account` });
    await A.call('request_user', { reason: 'Sign in to the test shop', timeout_s: 1 });
    await A.call('request_user', { reason: 'Sign in to the test shop', timeout_s: 1 });          // (it calls again: the user has not come)
    await A.call('request_user', { user_done: true });
    const log = await entriesOf('Needs you');
    assert.deepEqual(log.slice(1).map(shape), [['request_user', '', 'Sign in to the test shop', 'done'], ['request_user', '', 'the user said they are done', 'done']]);
    assert.equal(log[1].url, `${base}/login.html`);
  } finally { A.close(); }
});

test('what was typed or set is never written: the element, and how long it was; not a password, a card or a code, not even by name', async () => {
  const A = new BrowserClient('Secretive');
  const secrets = ['hunter2-pass-9921', '4242-4242-4242-4242', '135790', 'ada@lovelace-secret.example', 'zz-set-value-554', 'qwerty-typed-by-key'];
  try {
    const nav = text(await A.call('navigate', { url: `${base}/secrets.html?pw=hunter2-in-the-query` }));
    const pass = ref(nav, /textbox "Password"/);
    await A.call('computer', { action: 'type', ref: pass, text: secrets[0] });
    await A.call('computer', { action: 'left_click', ref: pass });
    await A.call('computer', { action: 'type', text: secrets[0] });                       // into what has the focus
    await A.call('computer', { action: 'type', ref: ref(nav, /textbox "Number"/), text: secrets[1] });
    await A.call('computer', { action: 'type', ref: ref(nav, /textbox "Code"/), text: secrets[2] });
    await A.call('computer', { action: 'type', ref: ref(nav, /textbox "Email"/), text: secrets[3] });
    const query = ref(nav, /textbox "Query"/);
    await A.call('form_input', { ref: query, value: secrets[4] });
    await A.call('form_input', { fields: [{ ref: ref(nav, /textbox "Note"/), value: secrets[4] }, { ref: query, value: secrets[4] }] });
    await A.call('computer', { action: 'left_click', ref: query });
    await A.call('computer', { action: 'key', text: 'q w e r Tab' });                      // keys one by one can be a password
    await A.call('computer', { action: 'key', text: 'ctrl+a' });
    await A.call('computer', { action: 'key', text: secrets[5] }).catch(() => {});        // text where a key is meant: it is no key
    const log = await entriesOf('Secretive');
    assert.deepEqual(log.map(shape).slice(1), [
      ['type', 'a password field', '17 characters', 'done'],
      ['click', 'a password field', '', 'done'],
      ['type', 'a password field', '17 characters', 'done'],
      ['type', 'a card field', '19 characters', 'done'],
      ['type', 'a one-time-code field', '6 characters', 'done'],
      ['type', 'textbox "Email"', `${secrets[3].length} characters`, 'done'],
      ['form_input', 'textbox "Query"', '16 characters', 'done'],
      ['form_input', 'textbox "Note", textbox "Query"', '2 fields', 'done'],
      ['click', 'textbox "Query"', '', 'done'],
      ['key', 'textbox "Query"', 'Tab + 4 characters', 'done'],
      ['key', 'textbox "Note"', 'ctrl+a', 'done'],                                           // (the Tab moved the focus on)
      ['key', 'textbox "Note"', `${secrets[5].length} characters`, 'error'],
    ]);
    assert.equal(log.at(-1).err, 'unknown key …', 'a message of the page or the agent is not kept');
    // What is in the log, as the panel gets it, and what is stored: none of it.
    const live = JSON.stringify(await logNow());
    const raw = JSON.stringify(await until(async () => { const s = await stored(); return s?.some(e => e.a === 'Secretive' && e.note === `${secrets[5].length} characters`) && s; }, 'the log to be written'));
    for (const secret of [...secrets, 'hunter2-in-the-query', 'qwer']) {
      assert.ok(!live.includes(secret), `${secret} is not in the log it sends`);
      assert.ok(!raw.includes(secret), `${secret} is not in what is stored`);
    }
  } finally { A.close(); }
});

test('each action of a batch is an entry of its own, with its element', async () => {
  const A = new BrowserClient('Batcher');
  try {
    const nav = text(await A.call('navigate', { url: `${base}/form.html` }));
    const out = text(await A.call('browser_batch', { actions: [
      { tool: 'computer', args: { action: 'type', ref: ref(nav, /textbox "Name"/), text: 'Ada' } },
      { tool: 'form_input', args: { ref: ref(nav, /combobox "Plan"/), value: 'Team' } },
      { tool: 'computer', args: { action: 'left_click', ref: ref(nav, /button "Create account"/) } },
    ] }));
    assert.match(out, /3\. computer left_click: Clicked/);
    const log = await entriesOf('Batcher');
    assert.deepEqual(log.map(shape), [
      ['navigate', '', '', 'done'],
      ['type', 'textbox "Name"', '3 characters', 'done'],
      ['form_input', 'combobox "Plan"', '4 characters', 'done'],
      ['click', 'button "Create account"', '', 'done'],
    ]);
    assert.equal(log[3].url, `${base}/form.html`, 'the address is the page the click was made on');
  } finally { A.close(); }
});

test('a read is an entry too, a lighter one: which page was read, never what it said', async () => {
  const A = new BrowserClient('Reader');
  try {
    await A.call('navigate', { url: `${base}/form.html` });
    await A.call('read_page', { full: true });
    await A.call('get_page_text', {});
    await A.call('find', { query: 'Create account' });
    await A.call('computer', { action: 'screenshot' });
    await A.call('tabs_context', {});
    const log = await entriesOf('Reader');
    assert.deepEqual(log.map(shape), [
      ['navigate', '', '', 'done'], ['read_page', '', '', 'done'], ['get_page_text', '', '', 'done'], ['find', '', '', 'done'], ['screenshot', '', '', 'done'],
    ], 'the list of tabs is not a read of a page');
    assert.ok(log.every(e => e.url === `${base}/form.html`));
    const raw = JSON.stringify(log);
    for (const said of ['Sign up', 'Create account', 'Browse the catalogue']) assert.ok(!raw.includes(said), `${said}, which the page says, is not in the log`);
  } finally { A.close(); }
});

test('a call that fails is an entry with one short line of what went wrong, without what the page or the agent quoted in it', async () => {
  const A = new BrowserClient('Failing');
  try {
    const nav = text(await A.call('navigate', { url: `${base}/consume.html` }));
    assert.match((await fails(A.call('computer', { action: 'left_click', ref: 'ref_99999' }))).message, /stale or not found/);
    const err = await fails(A.call('computer', { action: 'type', ref: ref(nav, /textbox "Read only"/), text: 'y' }));
    assert.match(err.message, /still shows "fixed"/, 'the agent is told what the box shows');
    const log = await entriesOf('Failing');
    assert.deepEqual(log.map(shape), [
      ['navigate', '', '', 'done'],
      ['click', '', '', 'error'],
      ['type', 'textbox "Read only"', '1 character', 'error'],
    ]);
    assert.match(log[1].err, /^ref_99999 is stale or not found/);
    assert.match(log[2].err, /^Typed 1 chars, but textbox … still shows …: the text did not go in\./);
    assert.doesNotMatch(log[2].err, /fixed|Read only/, 'what the box shows is not kept');
    assert.ok(log[2].err.length <= 120);
  } finally { A.close(); }
});

test('a click that was not made because something covers the control is an entry of its own kind, with what covers it', async () => {
  const A = new BrowserClient('Covered');
  try {
    const nav = text(await A.call('navigate', { url: `${base}/covered-wall.html` }));
    await sleep(500);                                                                       // (the frame has loaded)
    await fails(A.call('computer', { action: 'left_click', ref: ref(nav, /^link "Business"/) }));
    const log = await entriesOf('Covered');
    assert.deepEqual(log.map(shape).slice(1), [['click', 'link "Business"', 'covered by iframe "SP Consent Message" (sp_message_iframe_1533641)', 'covered']]);
    assert.equal(log[1].err, undefined);
  } finally { A.close(); }
});

test("a click on plain text, and a control that plain text covers, are named by their tags: the page's words are not kept", async () => {
  const A = new BrowserClient('Blind');
  try {
    await A.call('navigate', { url: `${base}/form.html?words` });
    const page = ctx.pages().find(p => p.url().includes('form.html?words'));
    await page.evaluate(() => { const p = document.createElement('p'); p.textContent = 'My diagnosis is private'; document.body.prepend(p); });
    const box = await page.locator('p:has-text("diagnosis")').boundingBox();
    await A.call('computer', { action: 'left_click', coordinate: [Math.round(box.x + 20), Math.round(box.y + box.height / 2)] });
    const tree = text(await A.call('read_page', { full: true }));
    await page.evaluate(() => { const d = document.createElement('div'); d.textContent = 'We value your privacy'; d.style.cssText = 'position:fixed;inset:0;background:#fff;z-index:9'; document.body.append(d); });
    await fails(A.call('computer', { action: 'left_click', ref: ref(tree, /button "Create account"/) }));
    const log = await entriesOf('Blind');
    assert.deepEqual(log.filter(e => e.act === 'click').map(shape), [['click', '<p>', '', 'done'], ['click', 'button "Create account"', 'covered by <div>', 'covered']]);
    assert.doesNotMatch(JSON.stringify(log), /diagnosis|privacy/);
  } finally { A.close(); }
});

// An agent may close a tab whose address is not there yet: the log says where it was going.
test('a tab closed before its page has come is logged with the address it was going to', async () => {
  const A = new BrowserClient('Quick closer');
  try {
    const made = /tabId=(\d+)/.exec(text(await A.call('tabs_create', { url: `${base}/delay/3000` })))[1];
    await A.call('tabs_close', { tabId: Number(made) });
    assert.deepEqual((await entriesOf('Quick closer')).map(e => [e.act, e.url]), [['tabs_create', `${base}/delay/3000`], ['tabs_close', `${base}/delay/3000`]]);
  } finally { A.close(); }
});

// ---------- what the user decided ----------
// The user answers a window of the extension with a real click (a window that takes no answer for its first half second: the click waits for its button).
async function answer(button) {
  const win = await ctx.waitForEvent('page', { predicate: p => p.url().includes('permission.html'), timeout: 20000 });
  await win.locator(`#${button}`).click({ timeout: 20000 }).catch(e => { if (!/closed/i.test(e.message)) throw e; });
}

test('a site the user did not allow is a refused entry, with the address that was asked for; one they allowed is an ordinary entry', async () => {
  await setting({ permMode: 'ask' });
  const A = new BrowserClient('Asker');
  try {
    const other = base.replace('127.0.0.1', 'localhost');
    const [, err] = await Promise.all([answer('deny'), A.call('navigate', { url: `${other}/form.html?x=1` }).then(() => null, e => e)]);
    assert.match(err?.message || '', /did not allow Asker on localhost/);
    const [, ok] = await Promise.all([answer('session'), A.call('navigate', { url: `${other}/list.html` })]);
    assert.match(text(ok), /Catalogue/);
    const log = await entriesOf('Asker');
    assert.deepEqual(log.map(e => [e.act, e.url, e.out]), [['navigate', `${other}/form.html`, 'refused'], ['navigate', `${other}/list.html`, 'done']]);
  } finally { A.close(); await setting({ permMode: 'act' }); }
});

test('a password the user did not let the agent type is a refused entry, and the field is only called a password field', async () => {
  await setting({ permMode: 'sensitive' });
  const A = new BrowserClient('Sensitive');
  try {
    const nav = text(await A.call('navigate', { url: `${base}/secrets.html?sensitive` }));          // (an ordinary page: no question)
    const [, err] = await Promise.all([answer('deny'), A.call('computer', { action: 'type', ref: ref(nav, /textbox "Password"/), text: 'hunter2-denied' }).then(() => null, e => e)]);
    assert.match(err?.message || '', /did not allow Sensitive to type into a password field/);
    assert.deepEqual((await entriesOf('Sensitive')).map(shape), [['navigate', '', '', 'done'], ['type', 'a password field', '14 characters', 'refused']]);
    assert.ok(!JSON.stringify(await logNow()).includes('hunter2-denied'));
  } finally { A.close(); await setting({ permMode: 'act' }); }
});

test('a page that a click led to and the user did not allow is an entry too: the listing that comes with the click is what asks', async () => {
  await setting({ permMode: 'ask' });
  const A = new BrowserClient('Led away');
  try {
    const other = base.replace('127.0.0.1', 'localhost');
    await Promise.all([answer('session'), A.call('navigate', { url: `${base}/form.html?led` })]);
    await ctx.pages().find(p => p.url().includes('form.html?led')).evaluate(href => { const a = document.createElement('a'); a.href = href; a.textContent = 'Elsewhere'; document.body.prepend(a); }, `${other}/list.html`);
    const tree = text(await A.call('read_page', { full: true }));
    const [, out] = await Promise.all([answer('deny'), A.call('computer', { action: 'left_click', ref: ref(tree, /link "Elsewhere"/) })]);
    assert.match(text(out), /which the user has not allowed yet/);
    assert.match(text(out), /The user did not allow Led away on localhost/);
    assert.deepEqual((await entriesOf('Led away')).map(e => [e.act, e.out, e.url]), [
      ['navigate', 'done', `${base}/form.html`],
      ['read_page', 'done', `${base}/form.html`],
      ['click', 'done', `${base}/form.html`],
      ['read_page', 'refused', `${other}/list.html`],
    ], 'the listing of a page that is allowed is not an entry; one that is refused is');
  } finally { A.close(); await setting({ permMode: 'act' }); }
});

test('an action the user was asked about: allowed, or not allowed, in the confirm window; the others are not marked', async () => {
  await setting({ confirmActions: 'money' });
  const A = new BrowserClient('Buyer');
  try {
    const nav = text(await A.call('navigate', { url: `${base}/risky.html` }));
    const order = ref(nav, /button "Place order"/), page = ctx.pages().find(p => p.url().includes('risky.html'));
    await A.call('computer', { action: 'left_click', ref: ref(nav, /button "Add to cart"/) });
    const [, said] = await Promise.all([answer('allow'), A.call('computer', { action: 'left_click', ref: order })]);
    assert.match(text(said), /Clicked button "Place order"/);
    const [, err] = await Promise.all([answer('deny'), A.call('computer', { action: 'left_click', ref: order }).then(() => null, e => e)]);
    assert.match(err?.message || '', /did not allow clicking “Place order”/);
    await page.focus('#reason');
    const [, seq] = await Promise.all([answer('deny'), A.call('computer', { action: 'key', text: 'Tab Enter' }).then(() => null, e => e)]);
    assert.match(seq?.message || '', /did not allow pressing Enter on “Delete account”.*Already pressed: Tab/, 'a refusal after the first key of a sequence');
    const log = await entriesOf('Buyer');
    assert.deepEqual(log.map(shape), [
      ['navigate', '', '', 'done'],
      ['click', 'button "Add to cart"', '', 'done'],
      ['click', 'button "Place order"', '', 'allowed'],
      ['click', 'button "Place order"', '', 'denied'],
      ['key', 'textbox "Reason"', 'Tab Enter', 'denied'],                                    // (where the focus was when the call began)
    ]);
  } finally { A.close(); await setting({ confirmActions: 'off' }); }
});

test('a batch says it for each action: one allowed, the next not allowed', async () => {
  await setting({ confirmActions: 'money' });
  const A = new BrowserClient('Batch buyer');
  try {
    const nav = text(await A.call('navigate', { url: `${base}/risky.html` }));
    const click = name => ({ tool: 'computer', args: { action: 'left_click', ref: ref(nav, new RegExp(`button "${name}`)) } });
    const [, out] = await Promise.all([answer('allow').then(() => answer('deny')), A.call('browser_batch', { actions: [click('Add to cart'), click('Pay'), click('Place order'), click('Continue')] })]);
    assert.match(text(out), /3\. computer left_click: FAILED The user did not allow clicking “Place order”/);
    assert.deepEqual((await entriesOf('Batch buyer')).slice(1).map(shape), [
      ['click', 'button "Add to cart"', '', 'done'], ['click', 'button "Pay $5.00"', '', 'allowed'], ['click', 'button "Place order"', '', 'denied'],
    ], 'the batch stopped at the refusal');
  } finally { A.close(); await setting({ confirmActions: 'off' }); }
});

// ---------- files ----------
test('a download is an entry with the name of the file, an upload with the names of the files: never what is in them', async () => {
  const A = new BrowserClient('Filer');
  try {
    const got = text(await A.call('download', { url: `${base}/files/report.csv` }));
    assert.match(got, /^Downloaded report\.csv/);
    const nav = text(await A.call('navigate', { url: `${base}/download.html` }));
    assert.match(text(await A.call('download', { ref: ref(nav, /link "Download the report"/) })), /^Downloaded report/);
    fs.writeFileSync(path.join(UPLOADS, 'passport-scan.txt'), 'TOPSECRET-FILE-CONTENT');
    const up = text(await A.call('navigate', { url: `${base}/upload.html` }));
    await A.call('file_upload', { ref: ref(up, /button "Upload asset"/), paths: [path.join(UPLOADS, 'passport-scan.txt')] });
    const log = await entriesOf('Filer');
    assert.deepEqual(log.map(e => [e.act, e.el ?? '', e.out, e.url]), [
      ['download', '', 'done', `${base}/files/report.csv`],
      ['navigate', '', 'done', `${base}/download.html`],
      ['download', 'link "Download the report"', 'done', `${base}/download.html`],
      ['navigate', '', 'done', `${base}/upload.html`],
      ['file_upload', 'button "Upload asset"', 'done', `${base}/upload.html`],
    ]);
    assert.deepEqual([log[0].note, log[4].note], ['report.csv', 'passport-scan.txt']);
    assert.match(log[2].note, /^report( \(\d+\))?\.csv$/, 'Chrome never writes over a file: it numbers it');
    const raw = JSON.stringify(log);
    for (const content of ['widget,3', 'TOPSECRET-FILE-CONTENT', FILES, UPLOADS]) assert.ok(!raw.includes(content), `${content} is not in the log`);
  } finally { A.close(); }
});

// ---------- the side panel's own agent ----------
test('the agent in the side panel is logged too, as the built-in agent with its model', async () => {
  const target = await ctx.newPage();
  try {
    await target.goto(`${base}/form.html?panelagent`);
    const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, `${base}/form.html?panelagent`);
    const ask = (tool, args) => reader.evaluate(([tool, args, tabId]) => new Promise(res => {
      const port = chrome.runtime.connect({ name: 'panel' });
      port.onMessage.addListener(m => { res(m.result ?? m.error); port.disconnect(); });
      port.postMessage({ id: 1, tool, args, tabId, label: 'Test model' });
    }), [tool, args, tabId]);
    assert.match(await ask('read_page', { full: true }), /Create account/);
    await ask('computer', { action: 'scroll', scroll_direction: 'down' });
    const log = await entriesOf('Built-in agent · Test model');
    assert.deepEqual(log.map(shape), [['read_page', '', '', 'done'], ['scroll', '', 'down', 'done']]);
    assert.equal(log[0].url, `${base}/form.html`);
  } finally { await target.close(); }
});

// ---------- the side panel's Log view ----------
test('the Log view lists the entries newest first, with the agent, the element and the page, and updates as agents work', async () => {
  const A = new BrowserClient('Watched');
  const panel = await ctx.newPage();
  try {
    await panel.goto(`chrome-extension://${EXT_ID}/sidepanel.html`);
    await panel.click('#viewLog');
    assert.equal(await panel.getAttribute('#viewLog', 'aria-selected'), 'true');
    assert.equal(await panel.isVisible('#actionLog'), true);
    const rows = panel.locator('#logRows li.ev');
    await rows.first().waitFor({ timeout: 5000 });
    const before = await rows.count();
    const nav = text(await A.call('navigate', { url: `${base}/risky.html?a=1` }));
    await panel.locator('#logRows li.ev .who', { hasText: 'Watched' }).first().waitFor({ timeout: 5000 });
    await A.call('computer', { action: 'left_click', ref: ref(nav, /button "Add to cart"/) });
    await until(async () => await rows.count() === before + 2, 'two new rows');
    const first = rows.first();
    assert.equal(await first.locator('.did').innerText(), 'click');
    assert.equal(await first.locator('.el').innerText(), 'button "Add to cart"');
    assert.equal(await first.locator('.who').innerText(), 'Watched');
    assert.equal(await first.locator('.where').innerText(), `${base}/risky.html`);
    assert.match(await first.locator('.when').innerText(), /\d\d:\d\d:\d\d/);
    assert.match(await first.getAttribute('style'), /--c: #[0-9a-f]{6}/i, 'the colour of its agent');
    assert.match(await first.getAttribute('title'), new RegExp(`click · button "Add to cart"\\n${base.replace(/\./g, '\\.')}/risky\\.html$`), 'the whole address is on hover');
    assert.equal(await first.locator('.tag').count(), 0, 'an ordinary entry has no mark');
    assert.equal(await panel.locator('#logRows li.ev:has(.who:text("Watched"))').nth(1).locator('.did').innerText(), 'navigate', 'newest first');
    // Wider than the panel is: nothing scrolls sideways.
    await panel.setViewportSize({ width: 320, height: 720 });
    assert.equal(await panel.evaluate(() => Math.max(...[document.documentElement, document.getElementById('actionLog')].map(e => e.scrollWidth - e.clientWidth))), 0);
  } finally { A.close(); await panel.close(); }
});

test('the Log view marks what the user refused or allowed and what failed, filters by agent, and shows reads when asked', async () => {
  await setting({ confirmActions: 'money' });
  const A = new BrowserClient('Marked'), B = new BrowserClient('Other');
  const panel = await ctx.newPage();
  try {
    const nav = text(await A.call('navigate', { url: `${base}/risky.html?marked` }));
    await B.call('navigate', { url: `${base}/form.html?other` });
    await A.call('read_page', { full: true });
    await Promise.all([answer('deny'), A.call('computer', { action: 'left_click', ref: ref(nav, /button "Place order"/) }).catch(() => {})]);
    await Promise.all([answer('allow'), A.call('computer', { action: 'left_click', ref: ref(nav, /button "Place order"/) })]);
    await fails(A.call('computer', { action: 'left_click', ref: 'ref_99999' }));
    await panel.goto(`chrome-extension://${EXT_ID}/sidepanel.html`);
    await panel.click('#viewLog');
    const row = (agent, act, tag) => panel.locator(`#logRows li.ev:has(.who:text-is("${agent}")):has(.did:text-is("${act}"))${tag ? `:has(.tag:text-is("${tag}"))` : ''}`);
    await row('Marked', 'click', 'Not allowed by you').waitFor({ timeout: 5000 });
    assert.equal(await row('Marked', 'click', 'Allowed by you').count(), 1);
    assert.match(await row('Marked', 'click', 'Not allowed by you').locator('.tag').getAttribute('title'), /Don't allow/);
    assert.equal(await row('Marked', 'click', 'Error').count(), 1);
    assert.match(await row('Marked', 'click', 'Error').locator('.err').innerText(), /stale or not found/);
    // Reads are hidden until asked for, unless the user refused one; the choice is remembered.
    assert.equal(await row('Marked', 'read page').count(), 0);
    assert.equal(await row('Led away', 'read page', 'Site not allowed').count(), 1, 'a refused read is not a plain one');
    assert.match(await panel.innerText('#logReadsText'), /^Show reads \(\d+\)$/);
    await panel.check('#logReads');
    assert.equal(await row('Marked', 'read page').count(), 1);
    assert.ok(await row('Marked', 'read page').evaluate(e => +getComputedStyle(e).opacity < 1), 'a lighter line');
    await panel.reload();
    assert.equal(await panel.isChecked('#logReads'), true, 'remembered');
    await panel.click('#viewLog');
    await panel.uncheck('#logReads');
    // Filter by agent.
    const agents = await panel.locator('#logAgent option').allInnerTexts();
    assert.ok(agents[0] === 'All agents' && agents.includes('Marked') && agents.includes('Other'), agents.join(', '));
    await panel.selectOption('#logAgent', 'Other');
    assert.equal(await panel.locator('#logRows li.ev .who:not(:text-is("Other"))').count(), 0);
    assert.ok(await panel.locator('#logRows li.ev').count() >= 1);
    await panel.selectOption('#logAgent', '');
    assert.ok(await panel.locator('#logRows li.ev .who:text-is("Marked")').count() >= 4);
  } finally { A.close(); B.close(); await panel.close(); await setting({ confirmActions: 'off' }); }
});

test('what a page or an agent says is shown as text, and a long name is cut short', async () => {
  const A = new BrowserClient('Hostile');
  const panel = await ctx.newPage();
  try {
    await A.call('navigate', { url: `${base}/risky.html?hostile` });
    const page = ctx.pages().find(p => p.url().includes('hostile'));
    await page.evaluate(() => {
      const b = document.createElement('button');
      b.textContent = `Delete <img src=x onerror="document.title='pwned'"> ${'everything '.repeat(30)}`;
      document.body.append(b);
    });
    const tree = text(await A.call('read_page', { full: true }));
    await A.call('computer', { action: 'left_click', ref: ref(tree, /button "Delete <img/) });
    await panel.goto(`chrome-extension://${EXT_ID}/sidepanel.html`);
    await panel.click('#viewLog');
    const row = panel.locator('#logRows li.ev:has(.who:text-is("Hostile"))').first();
    await row.waitFor({ timeout: 5000 });
    assert.match(await row.locator('.el').innerText(), /^button "Delete <img src=x onerror=/);
    assert.equal(await row.locator('img').count(), 0, 'no element was made of it');
    assert.ok((await row.locator('.el').innerText()).length <= 110, 'cut short');
    assert.equal(await page.title(), 'Shop', 'nothing ran');
  } finally { A.close(); await panel.close(); }
});

// ---------- nothing reads it but the panel ----------
test('no tool gives the log to an agent, and a page cannot subscribe to it', async () => {
  const mcp = new Client({ name: 'log-test', version: '0' });
  await mcp.connect(new StdioClientTransport({ command: process.execPath, args: ['bridge/mcp.js'], env: { ...process.env, SC_HOME } }));
  try {
    const { tools } = await mcp.listTools();
    assert.deepEqual(tools.map(t => t.name).sort(),
      ['browser_batch', 'computer', 'download', 'file_upload', 'find', 'form_input', 'get_page_text', 'navigate', 'read_page', 'request_user', 'tabs_close', 'tabs_context', 'tabs_create']);
    for (const t of tools) assert.doesNotMatch(`${t.name} ${t.description}`, /action[ _-]?log|audit trail|history of (its|the) actions/i, t.name);
  } finally { await mcp.close(); }
  const A = new BrowserClient('Snoop');
  try {
    for (const name of ['action_log', 'actionlog', 'get_log', 'log', 'history']) assert.equal((await fails(A.call(name, {}))).message, `unknown tool "${name}"`);
    await A.call('navigate', { url: `${base}/form.html?snoop` });
    const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, `${base}/form.html?snoop`);
    const [{ result }] = await sw.evaluate(id => chrome.scripting.executeScript({
      target: { tabId: id },
      func: () => new Promise(done => {
        let got = 0;
        const port = chrome.runtime.connect({ name: 'actionlog' });
        port.onMessage.addListener(() => got++);
        port.onDisconnect.addListener(() => done({ closed: true, got }));
        setTimeout(() => done({ closed: false, got }), 1500);
      }),
    }), tabId);
    assert.deepEqual(result, { closed: true, got: 0 }, 'the port from a content script is closed and gets nothing');
  } finally { A.close(); }
});

// ---------- how much is kept, and where ----------
// Chrome stops a service worker now and then: what the next one knows of the log is what was written.
async function restartWorker() {
  await sw.evaluate(() => { globalThis.generation = 'the first worker'; });
  const page = await ctx.newPage(), cdp = await ctx.newCDPSession(page);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await page.close();
  await sleep(500);
  const wake = await ctx.newPage();                       // an event the worker listens for starts it again
  await wake.close();
  sw = await until(async () => { for (const w of ctx.serviceWorkers()) if (await w.evaluate(() => globalThis.generation === undefined).catch(() => false)) return w; }, 'a new worker', 15000);
}

test('the log is written to storage a moment after, and a worker that starts over finds it; the oldest go at the cap and at a week', async () => {
  const day = 86400000, now = Date.now();
  const seed = (n, t, label) => Array.from({ length: n }, (_, i) => ({ t: t + i, a: label, c: '#8958FE', act: 'click', url: `${base}/form.html`, el: `button "Seed ${i}"`, out: 'done' }));
  await until(async () => (await stored())?.some(e => e.a === 'Secretive'), 'the entries so far to be written');
  await sleep(2500);                                                                        // (nothing is waiting to be written over what is put there now)
  await sw.evaluate(log => chrome.storage.local.set({ actionLog: log }), [...seed(10, now - (LOG_DAYS + 1) * day, 'A week old'), ...seed(LOG_MAX - 5, now - day, 'Seed')]);
  const panel = await ctx.newPage();                                                          // (open while the worker stops: it connects again, and is given the log the next worker has)
  await panel.goto(`chrome-extension://${EXT_ID}/sidepanel.html`);
  await panel.click('#viewLog');
  await restartWorker();
  const A = new BrowserClient('After the restart');
  try {
    await panel.locator('#logRows li.ev .who', { hasText: 'Seed' }).first().waitFor({ timeout: 15000 });
    assert.equal(await panel.locator('#logAgent option', { hasText: 'A week old' }).count(), 0);
    assert.equal((await logNow()).some(e => e.a === 'A week old'), false, 'what is older than a week is gone when it is read');
    assert.equal((await logNow()).filter(e => e.a === 'Seed').length, LOG_MAX - 5);
    await A.call('navigate', { url: `${base}/form.html?restart` });
    for (let i = 0; i < 9; i++) await A.call('get_page_text', {});
    const raw = await until(async () => { const s = await stored(); return s?.filter(e => e.a === 'After the restart').length === 10 && s; }, 'the ten calls to be written');       // (the week-old entries that went are a write of their own, which can come between the calls)
    assert.equal(raw.length, LOG_MAX, 'at its cap');
    assert.equal(raw.filter(e => e.a === 'After the restart').length, 10);
    assert.equal(raw[0].el, 'button "Seed 5"', 'the five oldest were the ones that went');
    assert.deepEqual((await logNow()).map(e => e.el).slice(0, 2), ['button "Seed 5"', 'button "Seed 6"']);
    assert.equal((await logNow()).length, LOG_MAX);
  } finally { A.close(); await panel.close(); }
});

test('nothing older than a week stays: the next write drops it', async t => {
  t.after(() => unskip(sw));
  const A = new BrowserClient('Eight days on');
  try {
    await A.call('navigate', { url: `${base}/form.html?week` });
    await until(async () => (await stored())?.some(e => e.a === 'Eight days on'), 'the entry to be written');
    await skip(sw, (LOG_DAYS + 1) * 86400000);
    await A.call('read_page', {});
    const raw = await until(async () => { const s = await stored(); return s?.some(e => e.act === 'read_page' && e.a === 'Eight days on') && s; }, 'the entry to be written');
    assert.deepEqual(raw.map(e => [e.a, e.act]), [['Eight days on', 'read_page']], 'the day-old entries are a week old now');
    await unskip(sw);
  } finally { A.close(); }
});

test('nothing older than a week is kept or shown, also when no call comes to write it: the heartbeat drops it, and so does opening the Log, and a worker that starts', async t => {
  t.after(() => unskip(sw));
  const gone = async (agent, what) => until(async () => !(await stored())?.some(e => e.a === agent), what, 8000);
  const written = agent => until(async () => (await stored())?.some(e => e.a === agent), 'the entry to be written');
  const call = async name => { const A = new BrowserClient(name); try { await A.call('navigate', { url: `${base}/form.html?old` }); } finally { A.close(); } await written(name); };
  await call('Heartbeat');
  await skip(sw, (LOG_DAYS + 1) * 86400000);
  await sw.evaluate(() => chrome.alarms.create('bridge-heartbeat', { when: globalThis.realNow() + 100, periodInMinutes: 0.5 }));
  await gone('Heartbeat', 'the heartbeat to drop it from storage');
  await unskip(sw);
  await call('Opened');
  await skip(sw, (LOG_DAYS + 1) * 86400000);
  assert.equal((await logNow()).some(e => e.a === 'Opened'), false, 'not sent to the panel');
  await gone('Opened', 'opening the Log to drop it from storage');
  await unskip(sw);
  await sleep(2500);                                        // (nothing is waiting to be written over what is put there now)
  await sw.evaluate(t => chrome.storage.local.set({ actionLog: [{ t, a: 'Before the restart', c: '#8958FE', act: 'click', url: '', out: 'done' }] }), Date.now() - (LOG_DAYS + 1) * 86400000);
  await restartWorker();
  await gone('Before the restart', 'a worker that starts to drop it from storage');
});

test('Clear log asks once more, then empties the log in the panel, in memory and in storage', async () => {
  const A = new BrowserClient('Cleared');
  const panel = await ctx.newPage();
  try {
    await A.call('navigate', { url: `${base}/form.html?clear` });
    await panel.goto(`chrome-extension://${EXT_ID}/sidepanel.html`);
    await panel.click('#viewLog');
    await panel.locator('#logRows li.ev .who', { hasText: 'Cleared' }).first().waitFor({ timeout: 5000 });
    await until(async () => (await stored())?.some(e => e.a === 'Cleared'), 'the entry to be written');
    await panel.click('#logClear');
    assert.equal(await panel.isVisible('#logSure'), true, 'asks once more');
    await panel.click('#logNo');
    assert.equal(await panel.isVisible('#logSure'), false);
    assert.ok((await panel.locator('#logRows li.ev').count()) > 0, 'Keep keeps it');
    await panel.click('#logClear');
    await panel.click('#logYes');
    await until(async () => (await panel.locator('#logRows li.ev').count()) === 0, 'the panel to be empty');
    assert.equal(await panel.isVisible('#logEmpty'), true);
    assert.deepEqual(await logNow(), []);
    await until(async () => (await stored()) === null, 'storage to be empty');
    await A.call('read_page', {});                                                          // and it goes on from there
    assert.deepEqual((await logNow()).map(e => [e.a, e.act]), [['Cleared', 'read_page']]);
    await sleep(300);
    assert.equal(await panel.locator('#logRows li.ev').count(), 0, 'a read is not shown until asked for');
    await panel.check('#logReads');
    assert.equal(await panel.locator('#logRows li.ev').count(), 1);
    await panel.uncheck('#logReads');
  } finally { A.close(); await panel.close(); }
});
