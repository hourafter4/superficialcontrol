// Site access "Ask only for sensitive sites": nothing is asked for an ordinary page; the user is asked for a sensitive address (sensitive.js), and before an agent types a password,
// a card number or a one-time code, or presses the submit of a form that has one, on a site that is not allowed yet. The answers are the ones of "Ask before an agent uses a new
// site": allow for this session (this agent), always (every agent, kept), or don't allow.
import os from 'node:os';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-sensitive`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch, EXT_ID } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, sw, srv, base;
const clients = [];
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ref = (tree, re) => {
  const line = tree.split('\n').find(l => re.test(l));
  assert.ok(line, `no line matching ${re} in:\n${tree}`);
  return line.match(/\[(ref_\d+)\]/)[1];
};
const prompts = () => ctx.pages().filter(p => p.url().includes('permission.html'));
const agent = name => { const c = new BrowserClient(name); clients.push(c); return c; };
const host = () => new URL(base).host;

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/sensitive', permMode: 'sensitive' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
});
after(async () => { for (const c of clients) c.close(); await ctx?.close(); srv?.close(); });
const forget = () => sw.evaluate(() => chrome.storage.local.set({ sites: {} })).then(() => sleep(100));

// The window goes as the answer is heard: a click that closes it may be reported as one on a page that was closed.
const press = (win, sel) => win.click(sel).catch(e => { if (!/closed/i.test(e.message)) throw e; });
// The user answers the window with a real click, and says what it asked.
async function answer(button) {
  const win = await ctx.waitForEvent('page', { predicate: p => p.url().includes('permission.html'), timeout: 20000 });
  await win.waitForSelector('#title');
  await sleep(100);                                                  // (the window fills in what it asks a moment after it opens)
  const asked = await win.textContent('#title'), note = await win.textContent('#note');
  await press(win, `#${button}`);
  return { asked, note };
}
// An agent that has opened the fields page and listed it.
async function onFields(name) {
  const a = agent(name);
  await a.call('navigate', { url: `${base}/secrets.html` });
  return { a, tree: text(await a.call('read_page', { full: true })) };
}
const type = (a, r, t) => a.call('computer', { action: 'type', ref: r, text: t });
// The page of the agent that opened the last one (each test starts agents of its own, and their tabs stay).
const fields = () => ctx.pages().filter(p => p.url().includes('secrets.html')).at(-1);
const value = sel => fields().inputValue(sel);

test('an ordinary page is read without a question', async () => {
  const a = agent('Codex');
  const out = text(await a.call('navigate', { url: `${base}/form.html` }));
  assert.match(out, /Signup form/);
  assert.match(text(await a.call('read_page', {})), /Create account/);
  assert.equal(prompts().length, 0);
});

test('a sensitive address asks first, and says why', async () => {
  const a = agent('Codex');
  const [said, out] = await Promise.all([answer('session'), a.call('navigate', { url: `${base}/checkout/pay.html` })]);
  assert.equal(said.asked, `Let Codex read and act on ${host()}?`);
  assert.match(said.note, /^Asked because this looks like a checkout page\./);
  assert.match(text(out), /Checkout/);
  assert.match(text(await a.call('read_page', {})), /Continue/, 'no second question for this agent');
  const b = agent('Cursor');
  const [, err] = await Promise.all([answer('deny'), b.call('navigate', { url: `${base}/checkout/pay.html` }).then(() => null, e => e)]);
  assert.equal(err?.message, `The user did not allow Cursor on ${host()}. Don't retry; tell the user what you couldn't do.`, 'a session allowance is the agent\'s own');
});

test('typing a password on an ordinary site asks, and allowing is for the site: the next field there is not asked about', async () => {
  const { a, tree } = await onFields('Codex');
  assert.equal(prompts().length, 0, 'reading the page asked nothing');
  const [said, out] = await Promise.all([answer('session'), type(a, ref(tree, /textbox "Password"/), 'hunter2')]);
  assert.equal(said.asked, `Codex wants to type into a password field on ${host()}`);
  assert.match(said.note, /read and act on this site/);
  assert.match(text(out), /Typed 7 chars/);
  assert.equal(await value('input[name=pass]'), 'hunter2');
  await type(a, ref(tree, /textbox "Number"/), '4242 4242 4242 4242');             // a card field of the same site: allowed with it
  assert.equal(prompts().length, 0);
  assert.equal(await value('input[name=n]'), '4242 4242 4242 4242');
  const { sites } = await sw.evaluate(() => chrome.storage.local.get('sites'));
  assert.equal(sites?.[host()], undefined, 'for this session only');
});

test('...for this agent only: another agent that types there is asked', async () => {
  const { a, tree } = await onFields('Windsurf');
  const [said] = await Promise.all([answer('deny'), type(a, ref(tree, /textbox "Password"/), 'x').then(() => null, e => e)]);
  assert.match(said.asked, /^Windsurf wants to type into a password field/);
  assert.equal(await value('input[name=pass]'), '', 'the field was not touched');
});

test('"Always" is kept, and every agent is let type there after', async () => {
  await forget();
  const { a, tree } = await onFields('Codex');
  await Promise.all([answer('always'), type(a, ref(tree, /textbox "Password"/), 'one')]);
  const { sites } = await sw.evaluate(() => chrome.storage.local.get('sites'));
  assert.equal(sites[host()], true);
  const { a: b, tree: t2 } = await onFields('Cursor');
  await type(b, ref(t2, /textbox "Password"/), 'two');
  assert.equal(prompts().length, 0);
  await forget();
});

test("a refusal is told to the agent, with what it was going to do", async () => {
  const { a, tree } = await onFields('Gemini CLI');
  const [, err] = await Promise.all([answer('deny'), type(a, ref(tree, /textbox "Password"/), 'x').then(() => null, e => e)]);
  assert.equal(err?.message, `The user did not allow Gemini CLI to type into a password field on ${host()}. Don't retry; tell the user what you couldn't do.`);
});

test('a card number, a security code and a one-time code ask too; an email, a search box and a note do not', async () => {
  const kinds = [[/textbox "Number"/, 'a card'], [/textbox "Card number"/, 'a card'], [/textbox "CVC"/, 'a card'], [/textbox "Code"/, 'a one-time code'], [/textbox "Password"/, 'a password']];
  for (const [re, kind] of kinds) {
    await forget();
    const { a, tree } = await onFields('Codex');
    const [said] = await Promise.all([answer('session'), type(a, ref(tree, re), '1234')]);
    assert.equal(said.asked, `Codex wants to type into ${kind} field on ${host()}`, String(re));
  }
  await forget();
  const { a, tree } = await onFields('Codex');
  for (const re of [/textbox "Email"/, /textbox "Query"/, /textbox "Note"/]) {
    await type(a, ref(tree, re), 'hello');
    assert.equal(prompts().length, 0, String(re));
  }
});

test('a password the page shows (a text box with autocomplete current-password) is still a password', async () => {
  await forget();
  const { a, tree } = await onFields('Codex');
  const [said] = await Promise.all([answer('deny'), a.call('form_input', { ref: ref(tree.split('\n').slice(tree.split('\n').findIndex(l => /heading "Shown"/.test(l))).join('\n'), /textbox "Password"/), value: 'abc' }).then(() => null, e => e)]);
  assert.match(said.asked, /type into a password field/);
});

test('form_input asks like typing does, for each of its fields', async () => {
  await forget();
  const { a, tree } = await onFields('Codex');
  const [said, err] = await Promise.all([answer('deny'), a.call('form_input', { fields: [{ ref: ref(tree, /textbox "Email"/), value: 'me@example.com' }, { ref: ref(tree, /textbox "Password"/), value: 'pw' }] }).then(() => null, e => e)]);
  assert.match(said.asked, /type into a password field/);
  assert.match(err?.message, /did not allow Codex to type into a password field/);
  assert.equal(await value('input[name=email]'), '', 'nothing was set: the fields are looked at before the first is');
  assert.equal(await value('input[name=pass]'), '');
});

test('key presses that type into a secret field ask too', async () => {
  await forget();
  const { a, tree } = await onFields('Codex');
  const page = fields();
  await page.focus('input[name=pass]');
  const [said] = await Promise.all([answer('deny'), a.call('computer', { action: 'key', text: 'a' }).then(() => null, e => e)]);
  assert.match(said.asked, /type into a password field/);
  await page.focus('input[name=email]');
  await a.call('computer', { action: 'key', text: 'a' });
  assert.equal(prompts().length, 0);
});

test('pressing the submit of a form that has a password asks; so does Enter in it; a form without one does not', async () => {
  await forget();
  let { a, tree } = await onFields('Codex');
  const page = fields();
  await page.fill('input[name=pass]', 'typed by the user');                  // (the user filled it: a password manager, or the user itself)
  const [said] = await Promise.all([answer('deny'), a.call('computer', { action: 'left_click', ref: ref(tree, /button "Sign in"/) }).then(() => null, e => e)]);
  assert.equal(said.asked, `Codex wants to submit a form that has a password field on ${host()}`);
  assert.notEqual(await page.title(), 'login sent');
  await page.focus('input[name=email]');
  const [said2] = await Promise.all([answer('deny'), a.call('computer', { action: 'key', text: 'Enter' }).then(() => null, e => e)]);
  assert.match(said2.asked, /submit a form that has a password field/);
  await a.call('computer', { action: 'left_click', ref: ref(tree, /button "Go"/) });
  assert.equal(prompts().length, 0);
  assert.equal(await page.title(), 'search sent');
  const [said3, out] = await Promise.all([answer('session'), a.call('computer', { action: 'left_click', ref: ref(tree, /button "Sign in"/) })]);
  assert.match(said3.asked, /submit a form/);
  assert.match(text(out), /Clicked/);
  assert.equal(await page.title(), 'login sent');
});

test('a page that has no form round its fields is looked at the same way', async () => {
  await forget();
  const { a, tree } = await onFields('Codex');
  const page = fields();
  await page.fill('#spapass', 'secret');
  const [said] = await Promise.all([answer('deny'), a.call('computer', { action: 'left_click', ref: ref(tree, /button "Log in"/) }).then(() => null, e => e)]);
  assert.match(said.asked, /submit a form that has a password field/);
});

test('a card field in an iframe of another site is told by its frame', async () => {
  await forget();
  const a = agent('Codex');
  await a.call('navigate', { url: `${base}/secrets.html` });
  const page = fields();
  await page.evaluate(port => {
    const f = document.createElement('iframe');
    f.title = 'Secure card payment input frame';
    f.style.cssText = 'position:fixed;top:300px;left:300px;width:300px;height:60px';
    f.src = `http://localhost:${port}/form.html`;
    document.body.append(f);
  }, new URL(base).port);
  await page.waitForSelector('iframe');
  await sleep(500);
  const [said] = await Promise.all([answer('deny'), a.call('computer', { action: 'type', coordinate: [350, 330], text: '4242' }).then(() => null, e => e)]);
  assert.match(said.asked, /type into a card field/);
});

test('with the site allowed (always), nothing is asked: not for a sensitive address, not for a password', async () => {
  await sw.evaluate(h => chrome.storage.local.set({ sites: { [h]: true } }), host());
  await sleep(100);
  const a = agent('Codex');
  await a.call('navigate', { url: `${base}/checkout/pay.html` });
  const { a: b, tree } = await onFields('Cursor');
  await type(b, ref(tree, /textbox "Password"/), 'x');
  assert.equal(prompts().length, 0);
  await forget();
});

test('"Ask before an agent uses a new site" still asks for an ordinary page, and "Let agents use any site" asks for nothing', async () => {
  const set = mode => sw.evaluate(m => chrome.storage.local.set({ permMode: m }), mode).then(() => sleep(100));
  try {
    await set('ask');
    const a = agent('Codex');
    const [said] = await Promise.all([answer('deny'), a.call('navigate', { url: `${base}/form.html` }).then(() => null, e => e)]);
    assert.equal(said.asked, `Let Codex read and act on ${host()}?`);
    assert.doesNotMatch(said.note, /Asked because/);
    await set('act');
    const b = agent('Cursor');
    await b.call('navigate', { url: `${base}/checkout/pay.html` });
    const { a: c, tree } = await onFields('Windsurf');
    await type(c, ref(tree, /textbox "Password"/), 'x');
    assert.equal(prompts().length, 0);
  } finally { await set('sensitive'); }
});

test('what is asked is the page\'s fields and addresses, never their values', async () => {
  await forget();
  const { a, tree } = await onFields('Codex');
  const page = fields();
  await page.fill('input[name=pass]', 'hunter2');
  const [said] = await Promise.all([answer('session'), type(a, ref(tree, /textbox "Number"/), '4242 4242 4242 4242')]);
  assert.doesNotMatch(JSON.stringify(said), /hunter2|4242/);
  assert.doesNotMatch(text(await a.call('read_page', { full: true })), /hunter2/, 'a password is said to be filled, as before');
});
