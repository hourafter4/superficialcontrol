// Where agents work: the question at a session's first call, the tick that makes its answer every agent's, "Move to ..." on an agent's card, "Where agents work" in the side panel's settings, and
// what becomes of an agent's tabs in the separate browser. The bridge here is a stand-in native host (below), registered as launch.js registers the real one: this file says what a host of the
// protocol says and takes down what the extension answers, and the choice file is a variable of it. SC_HOME and the profile are throwaways: no agent browser is ever started, and nothing of the
// user's is touched.
import os from 'node:os';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { chromium } from 'playwright';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const SC_HOME = `${os.tmpdir()}/sc-choice`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
fs.mkdirSync(SC_HOME, { recursive: true });
process.env.SC_HOME = SC_HOME;
const { profileDir, registerHost, EXT_ID } = await import('./launch.js');
const { serve } = await import('./server.js');

const PROFILE = '.profiles/browser-choice';
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(probe, what, ms = 6000) {
  const t0 = Date.now();
  for (;;) {
    const v = await probe();
    if (v) return v;
    if (Date.now() - t0 > ms) assert.fail(`${what}: not there after ${ms} ms`);
    await sleep(20);
  }
}

// ---- the stand-in host: Chrome's end is stdin and stdout (4-byte little-endian length + JSON), this file's end a unix socket (one JSON a line). It ends when either does.
const STANDIN = `import net from 'node:net';
const link = net.createConnection(process.argv[2]);
let frames = Buffer.alloc(0), lines = '';
process.stdin.on('data', d => {
  frames = Buffer.concat([frames, d]);
  while (frames.length >= 4 && frames.length >= 4 + frames.readUInt32LE(0)) {
    const end = 4 + frames.readUInt32LE(0);
    link.write(frames.subarray(4, end).toString() + '\\n');
    frames = frames.subarray(end);
  }
});
link.setEncoding('utf8');
link.on('data', d => {
  lines += d;
  for (let i; (i = lines.indexOf('\\n')) >= 0; lines = lines.slice(i + 1)) {
    const body = Buffer.from(lines.slice(0, i)), head = Buffer.alloc(4);
    head.writeUInt32LE(body.length);
    process.stdout.write(Buffer.concat([head, body]));
  }
});
process.stdin.on('end', () => process.exit(0));
link.on('close', () => process.exit(0));
link.on('error', () => process.exit(0));
`;
const SOCK = `${SC_HOME}/h.sock`;
let link, about = { role: 'main', canChoose: true }, file = null, silent = false, mute = false, lastId = 0;
const chosen = [], waiting = new Map(), used = new Set();
const say = m => link.write(`${JSON.stringify(m)}\n`);
const hello = () => say({ type: 'hello', cmd: 'node /x/bridge/cli.js browser', choice: file, ...about });
// What a stand-in passes on from its extension: a JSON a line.
function messages(c, on) {
  let buf = '';
  c.setEncoding('utf8');
  c.on('error', () => {});
  c.on('data', d => {
    buf += d;
    for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) on(JSON.parse(buf.slice(0, i)));
  });
}
function onHost(c) {
  link = c;
  messages(c, m => {
    if (m.type === 'choose') {                          // the host writes the file (null: removes it) and says so
      chosen.push(m.choice);
      file = m.choice;
      if (!mute) say({ type: 'choice', choice: file });
    } else if (waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
  });
  if (!silent) hello();
}
// A call of a harness as the host passes it on; resolves with what the extension answers. moved: on a connection that the client opened because it was sent here.
function call(session, { name = 'Codex', tool = 'navigate', args = { url: `${base}/form.html` }, pinned, moved, choice = file } = {}) {
  const id = ++lastId;
  used.add(session);
  const got = new Promise(res => waiting.set(id, res));
  say({ id, session, name, who: { via: 'mcp' }, tool, args, ...(pinned && { pinned }), ...(moved && { moved }), choice });
  return got;
}
const textOf = r => r.content?.map(c => c.text || '').join('\n') ?? `error: ${r.error}`;
const read = (session, o) => call(session, { tool: 'read_page', args: {}, ...o });

let ctx, sw, srv, base, server, page;
const status = () => page.evaluate(() => chrome.runtime.sendMessage({ sc: 'bridge' }));
// The host says what it is and what its file holds now; the worker has taken it in when the status says the same.
async function reset({ role = 'main', canChoose = true, choice = null } = {}) {
  about = { role, canChoose };
  file = choice;
  chosen.length = 0;
  hello();
  await until(async () => { const s = await status(); return s.connected && s.role === role && s.canChoose === canChoose && s.choice === choice; }, `the worker to take in role ${role}, canChoose ${canChoose}, choice ${choice}`);
}
const move = id => page.evaluate(id => chrome.runtime.sendMessage({ sc: 'session-move', id }), id);
const pause = (id, on) => page.evaluate(([id, on]) => chrome.runtime.sendMessage({ sc: 'session-pause', id, pause: on }), [id, on]);
const closeButton = id => page.evaluate(id => chrome.runtime.sendMessage({ sc: 'session-close', id }), id);

const questions = () => ctx.pages().filter(p => p.url().includes('permission.html'));
const nextWindow = () => ctx.waitForEvent('page', { predicate: p => p.url().includes('permission.html'), timeout: 10000 });
// The question window, once it has drawn what it asks.
const question = () => nextWindow().then(async p => { await p.locator('#main:not([hidden])').waitFor(); return p; });
const press = (p, id) => p.click(`#${id}`).catch(e => { if (!/closed/i.test(e.message)) throw e; });       // (the window goes as the answer is heard)
const titleOf = q => q.locator('#title').innerText();
const webTabs = () => sw.evaluate(async () => (await chrome.tabs.query({})).filter(t => !(t.url || t.pendingUrl || '').startsWith('chrome-extension:')).length);
const realClock = () => sw.evaluate(() => { if (globalThis.realNow) Date.now = globalThis.realNow; });
const later = seconds => sw.evaluate(s => { globalThis.realNow ??= Date.now; Date.now = () => globalThis.realNow() + s * 1000; }, seconds);
// The worker stops, as Chrome stops one now and then, and the next one comes up, with a host of its own. (Playwright's handle of the worker speaks to the new one.)
async function restartWorker() {
  const gone = link, cdp = await ctx.newCDPSession(page);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await until(() => link !== gone, 'the next host', 10000);
}
async function openPanel(t) {
  const panel = await ctx.newPage();
  t.after(() => panel.close());
  await panel.goto(`chrome-extension://${EXT_ID}/sidepanel.html`);
  await panel.waitForFunction(() => document.getElementById('modelTag').textContent !== '');
  return panel;
}
const cardOf = (panel, name) => panel.locator('.sess', { hasText: name });

// A browser is started here and not by launch(), so that a stand-in is its host from the first moment: the real bridge is not used at all.
async function startBrowser(dir, sock) {
  const ext = path.join(import.meta.dirname, '../extension');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  registerHost(dir);                                                 // ... its manifest, and the wrapper is then the stand-in's
  fs.writeFileSync(path.join(dir, 'host.sh'), `#!/bin/sh\nexec "${process.execPath}" "${SC_HOME}/standin.mjs" "${sock}"\n`);
  const ctx = await chromium.launchPersistentContext(dir, { channel: 'chromium', headless: true, viewport: { width: 1280, height: 800 },
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`], env: { ...process.env, SC_HOME } });
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker');
  await sw.evaluate(() => chrome.storage.local.set({ permMode: 'act', confirmActions: 'off' }));
  return { ctx, sw };
}

before(async () => {
  ({ srv, base } = await serve());
  fs.writeFileSync(`${SC_HOME}/standin.mjs`, STANDIN);
  server = net.createServer(onHost);
  await new Promise(r => server.listen(SOCK, r));
  ({ ctx, sw } = await startBrowser(profileDir(PROFILE), SOCK));
  await until(() => link, 'the stand-in host', 10000);
  page = await ctx.newPage();                                       // an extension page to ask the worker for its status from
  await page.goto(`chrome-extension://${EXT_ID}/welcome.html`);
});
after(async () => { await ctx?.close(); srv?.close(); server?.close(); link?.destroy(); fs.rmSync(SC_HOME, { recursive: true, force: true }); });

// Whatever a test leaves: the agents' sessions end (and their tabs close), and no question stays up.
afterEach(async () => {
  await realClock().catch(() => {});
  for (const session of used) say({ type: 'session_end', session });
  used.clear();
  mute = false;
  for (const p of questions()) await p.close().catch(() => {});
  await page.evaluate(() => chrome.storage.local.set({ permMode: 'act' }).then(() => chrome.storage.local.remove('doneTabs')));
});

// ---------- the question ----------
test('a session\'s first call asks where it should work, naming the agent; two agents get two questions, one window at a time', async () => {
  await reset();
  const before = await webTabs(), first = question();
  const a = call('c1', { name: 'Claude Code' }), b = call('c2', { name: 'Codex' });
  const q = await first;
  await sleep(500);
  assert.equal(questions().length, 1, 'one window at a time');
  assert.equal(await webTabs(), before, 'nothing runs before the answer');
  assert.equal(await q.locator('#who').innerText(), 'Claude Code');
  assert.equal(await titleOf(q), 'Where should Claude Code work?');
  assert.equal(await q.title(), 'Where should Claude Code work?');
  assert.deepEqual(await q.locator('button:visible').allInnerTexts(), [
    'In this Chrome\nWith your sign-ins, in its own tab group.',
    'In a separate browser\nA Chrome window of its own. You sign in there to what it needs.',
  ]);
  assert.equal(await q.locator('#main.primary').count(), 1, 'In this Chrome is the primary one');
  assert.equal(await q.locator('#everyRow').innerText(), 'Do this for every agent, and don\'t ask again');
  assert.equal(await q.locator('#every').isChecked(), false);
  assert.equal(await q.locator('#note').isVisible(), false);
  const second = question();
  await press(q, 'main');
  assert.match(textOf(await a), /Signup form/);
  const r = await second;
  assert.equal(await titleOf(r), 'Where should Codex work?');
  await press(r, 'main');
  assert.match(textOf(await b), /Signup form/);
  assert.deepEqual(chosen, [], 'without the tick nothing is every agent\'s');
  assert.match(textOf(await read('c1')), /Signup form/, 'the same session is not asked again');
  assert.equal(questions().length, 0);
  const third = question(), c = call('c3');
  await press(await third, 'main');                                   // a new one is
  assert.match(textOf(await c), /Signup form/);
});

test('the question takes only a trusted click, and only after half a second (the tick too); its window is tall enough for it with no scrolling', async () => {
  await reset();
  await sw.evaluate(() => {
    const create = chrome.windows.create;
    globalThis.__made = [];
    chrome.windows.create = function (o) { globalThis.__made.push(o); return create.call(this, o); };
    globalThis.__unspy = () => { chrome.windows.create = create; };
  });
  try {
    const opened = question(), a = call('c4', { name: 'An agent with a name of forty letters xx' });
    const q = await opened;
    for (const id of ['main', 'agent', 'every']) assert.equal(await q.locator(`#${id}`).isDisabled(), true, `${id} is off at first`);
    await sleep(700);
    for (const id of ['main', 'agent', 'every']) assert.equal(await q.locator(`#${id}`).isDisabled(), false, `${id} is on after`);
    await q.evaluate(() => document.getElementById('agent').click());       // a click the page made itself
    await sleep(300);
    assert.equal(questions().length, 1);
    assert.deepEqual(chosen, []);
    const [{ width, height }] = await sw.evaluate(() => globalThis.__made);
    // A window of Chrome on a Mac keeps at most some 80 px for its title and address bars.
    await q.setViewportSize({ width, height: height - 80 });
    for (const scheme of ['light', 'dark']) {
      await q.emulateMedia({ colorScheme: scheme });
      assert.deepEqual(await q.evaluate(() => {
        const seen = [...document.body.children].filter(e => e.getClientRects().length);
        return [seen[0].getBoundingClientRect().top >= 0, seen.at(-1).getBoundingClientRect().bottom <= innerHeight, document.body.scrollHeight <= document.body.clientHeight];
      }), [true, true, true], `it fits a window of ${width} x ${height}`);
    }
    await press(q, 'main');
    assert.match(textOf(await a), /Signup form/);
  } finally { await sw.evaluate(() => globalThis.__unspy()); }
});

test('"In a separate browser": the call is answered `moved` and not run (no tab, no site question); that agent goes there from then on, and a new one is asked', async () => {
  await reset();
  await sw.evaluate(() => chrome.storage.local.set({ permMode: 'ask', sites: {} }));        // a call that ran would ask for the site
  const before = await webTabs(), opened = question();
  const a = call('c5');
  await press(await opened, 'agent');
  const got = await a;
  assert.equal(got.moved, 'agent');
  assert.equal(got.told, undefined, 'it is sent again there, with no error for the agent');
  assert.match(got.error, /separate browser/, 'for a client that does not know `moved`');
  assert.equal(got.content, undefined);
  assert.deepEqual(chosen, []);
  assert.equal((await call('c5')).moved, 'agent', 'and its next call goes there too');
  await sleep(500);
  assert.equal(questions().length, 0, 'no second question, and no site question');
  assert.equal(await webTabs(), before, 'and no tab');
  await sw.evaluate(() => chrome.storage.local.set({ permMode: 'act' }));
  const next = question(), b = call('c6');
  await press(await next, 'main');
  assert.match(textOf(await b), /Signup form/);
});

test('the tick makes the answer every agent\'s: the host is told, and neither the ones that wait nor new ones are asked', async () => {
  await reset();
  let opened = question();
  const a = call('c7', { name: 'Claude Code' }), b = call('c8', { name: 'Codex' });
  let q = await opened;
  await q.locator('#every').check();
  await press(q, 'agent');
  assert.equal((await a).moved, 'agent');
  assert.equal((await b).moved, 'agent', 'the one that waited for its window takes it too');
  assert.deepEqual(chosen, ['agent']);
  assert.equal((await status()).choice, 'agent');
  assert.equal((await call('c9')).moved, 'agent');
  assert.equal(questions().length, 0);

  await reset();
  opened = question();
  const c = call('c10');
  q = await opened;
  await q.locator('#every').check();
  await press(q, 'main');
  assert.match(textOf(await c), /Signup form/);
  assert.deepEqual(chosen, ['main']);
  assert.match(textOf(await call('c11')), /Signup form/);
  assert.equal(questions().length, 0);
});

test('the question for the site comes after this one, never with it', async () => {
  await reset();
  await sw.evaluate(() => chrome.storage.local.set({ permMode: 'ask', sites: {} }));
  const opened = question();
  const a = call('c12');
  const q = await opened;
  await sleep(300);
  assert.equal(questions().length, 1);
  const site = nextWindow();
  await press(q, 'main');
  const s = await site;
  await s.locator('#host:not(:empty)').waitFor();
  assert.equal(questions().length, 1);
  await press(s, 'session');
  assert.match(textOf(await a), /Signup form/);
});

test('a choice that is set places a new session without asking, and it stays there when the choice changes', async () => {
  await reset({ choice: 'main' });
  assert.match(textOf(await call('c13')), /Signup form/);
  file = 'agent';                                                            // chosen in the other browser, or in settings: each call says so
  assert.match(textOf(await read('c13')), /Signup form/, 'placed: it stays');
  assert.equal((await call('c14')).moved, 'agent');
  assert.equal((await status()).choice, 'agent', 'the status follows the calls');
  assert.equal(questions().length, 0);

  await reset({ role: 'agent', choice: 'main' });
  assert.equal((await call('c15')).moved, 'main');
  await reset({ role: 'agent' });
  assert.match(textOf(await call('c16')), /Signup form/, 'nothing chosen: the agent browser takes an agent as here');
  file = 'main';
  assert.match(textOf(await read('c16')), /Signup form/, 'and keeps it');
  assert.equal(questions().length, 0);
});

test('closing the window means this Chrome for that session; a new one is asked', async () => {
  await reset();
  let opened = question();
  const a = call('c17');
  let q = await opened;
  await q.close();
  assert.match(textOf(await a), /Signup form/);
  assert.deepEqual(chosen, []);
  assert.match(textOf(await read('c17')), /Signup form/);
  assert.equal(questions().length, 0, 'not asked again');
  opened = question();
  const b = call('c18');
  q = await opened;
  await q.close();
  assert.match(textOf(await b), /Signup form/);
});

test('after 45 s a call says to call again, also one waiting behind it; the question stays, and a later answer places its own session', async () => {
  await reset();
  const opened = question();
  const a = call('c19', { name: 'Claude Code' });
  const q = await opened;
  const b = call('c20');
  await sleep(200);
  await later(46);
  assert.match((await a).error, /Waiting for the user to choose where agents work.*call again/);
  assert.match((await b).error, /call again/);
  await realClock();
  assert.equal(questions().length, 1, 'the question stays up');
  await press(q, 'agent');
  await until(() => !questions().length, 'the window to go');
  assert.equal((await call('c19')).moved, 'agent', 'the answer is kept for the call that comes again');
  const next = question(), c = call('c20');
  await press(await next, 'main');                                             // without the tick it was not the other session's answer
  assert.match(textOf(await c), /Signup form/);
});

test('a call that comes again while its question is open finds the same window', async () => {
  await reset();
  const opened = question();
  const a = call('c21');
  const q = await opened;
  await later(46);
  await a;
  await realClock();
  const b = call('c21');
  await sleep(300);
  assert.equal(questions().length, 1);
  await press(q, 'main');
  assert.match(textOf(await b), /Signup form/);
});

test('until the host has written the choice, a call that still says the old one is not taken at its word', async () => {
  await reset();
  mute = true;                                                        // the host does not say that it has written it, yet
  const opened = question();
  const a = call('c22');
  const q = await opened;
  await q.locator('#every').check();
  await press(q, 'agent');
  assert.equal((await a).moved, 'agent');
  assert.equal((await call('c23', { choice: null })).moved, 'agent', 'its file was read before the write');
  assert.equal(questions().length, 0);
  say({ type: 'choice', choice: 'agent' });
  await sleep(100);
  assert.equal((await status()).choice, 'agent');
  // ... and the same when settings set it back to asking.
  await page.evaluate(() => chrome.runtime.sendMessage({ sc: 'choose', choice: null }));
  const asked = question(), b = call('c24', { choice: 'agent' });
  await press(await asked, 'main');
  assert.match(textOf(await b), /Signup form/);
  assert.deepEqual(chosen, ['agent', null]);
});

test('a choice made elsewhere while a question is open answers it', async () => {
  await reset();
  const opened = question();
  const a = call('c25');
  await opened;
  file = 'agent';                                                     // chosen in the other browser: the next call says so
  assert.equal((await call('c26')).moved, 'agent');
  assert.equal((await a).moved, 'agent');
  await until(() => !questions().length, 'the question to go');
  assert.deepEqual(chosen, [], 'it was not this browser that chose');
});

test('the side panel shows the agent waiting, with a way to the question and no "Move to" yet; with no Chrome window in front a notification says so', async t => {
  await reset();
  await sw.evaluate(() => {
    const w = chrome.windows, n = chrome.notifications, was = { last: w.getLastFocused, note: n.create };
    globalThis.__seen = { notes: [] };
    w.getLastFocused = async () => ({ focused: false });
    n.create = function (id, o, ...rest) { globalThis.__seen.notes.push({ id, title: o.title, message: o.message }); return was.note.call(this, id, o, ...rest); };
    globalThis.__unspy = () => { w.getLastFocused = was.last; n.create = was.note; };
  });
  const panel = await openPanel(t);
  try {
    const opened = question(), a = call('c27', { args: { url: `${base}/form.html`, task: 'Compare lathe prices', model: 'claude-test-1' } });
    const q = await opened;
    const notes = await sw.evaluate(() => globalThis.__seen.notes);
    assert.deepEqual(notes.map(n => [n.title, n.message]), [['Codex wants to use the browser', 'Click to choose where it works.']]);
    const card = cardOf(panel, 'Codex');
    await card.locator('.badge', { hasText: 'Waiting for you' }).waitFor({ timeout: 3000 });
    assert.equal(await card.locator('.activity').innerText(), 'Choose where this agent works');
    assert.match(await card.innerText(), /Compare lathe prices/);
    assert.match(await card.innerText(), /claude-test-1/);
    await card.locator('button', { hasText: 'Answer the prompt' }).waitFor();
    assert.equal(await card.locator('button.move').count(), 0, 'the question is the way to decide');
    await press(q, 'main');
    await a;
  } finally { await sw.evaluate(() => globalThis.__unspy()); }
});

// ---------- moving an agent ----------
test('"Move to separate browser" on its card sends an agent there with its next call, which is told it was moved and where it was; a click again takes it back', async t => {
  await reset({ choice: 'main' });
  await call('c28', { name: 'Mover', args: { url: `${base}/form.html?moving` } });
  const panel = await openPanel(t);
  const card = cardOf(panel, 'Mover'), button = card.locator('button.move');
  assert.equal(await button.innerText(), 'Move to separate browser');
  assert.deepEqual(await card.locator('.btns button').allInnerTexts(), ['Pause', 'Move to separate browser', 'Close tabs'], 'beside Pause');
  await button.click();
  await card.locator('.moving').waitFor();
  assert.equal(await card.locator('.moving').innerText(), 'Goes to a separate browser with its next call.');
  assert.equal(await button.innerText(), 'Stay here');
  await button.click();
  await card.locator('.moving').waitFor({ state: 'detached' });
  assert.match(textOf(await read('c28')), /Signup form/, 'taken back');
  await button.click();
  await card.locator('.moving').waitFor();
  const got = await read('c28');
  assert.equal(got.moved, 'agent');
  assert.equal(got.content, undefined);
  assert.match(got.told, /^The user moved you to a separate browser, which has its own sign-ins\./);
  assert.ok(got.told.includes(`You were on: Signup form — ${base}/form.html?moving.`), got.told);
  assert.match(got.told, /navigate/);
  // A call that stands on its own simply goes on there; a step back in the history does not.
  for (const [tool, args] of [['navigate', { url: `${base}/list.html` }], ['tabs_create', {}], ['tabs_context', {}]]) {
    const on = await call('c28', { tool, args });
    assert.deepEqual([on.moved, on.told], ['agent', undefined], tool);
  }
  await move('c28');
  await move('c28');                                                  // "Stay here", then "Move to ..." once more: a click of its own
  assert.ok((await call('c28', { tool: 'navigate', args: { url: 'back' } })).told);
});

test('the page it was on is told only where its site is allowed', async () => {
  await reset({ choice: 'main' });
  await call('c29', { args: { url: `${base}/form.html` } });
  await sw.evaluate(() => chrome.storage.local.set({ permMode: 'ask', sites: {} }));       // the site is not one the user allowed
  await move('c29');
  const got = await read('c29');
  assert.ok(got.told.includes(`You were on: (not allowed by the user yet) — ${new URL(base).host}.`), got.told);
  assert.doesNotMatch(got.told, /Signup/);
});

test('a session without tabs is sent on with nothing to tell it, and can be moved back before it goes', async () => {
  await reset({ choice: 'main' });
  await call('c30');
  await call('c30', { tool: 'tabs_close', args: {} });
  await move('c30');
  const got = await read('c30');
  assert.deepEqual([got.moved, got.told], ['agent', undefined]);
  await move('c30');
  assert.equal((await read('c30')).moved, undefined);
});

test('in the separate browser the button says "Move to everyday Chrome", and moving back works the same way', async t => {
  await reset({ role: 'agent' });
  assert.match(textOf(await call('c31', { name: 'Returner', args: { url: `${base}/form.html?back` }, moved: true })), /Signup form/);   // (its first call)
  const panel = await openPanel(t);
  const card = cardOf(panel, 'Returner');
  await card.locator('button.move', { hasText: 'Move to everyday Chrome' }).click();
  await card.locator('.moving').waitFor();
  assert.equal(await card.locator('.moving').innerText(), 'Goes to your everyday Chrome with its next call.');
  const got = await read('c31');
  assert.equal(got.moved, 'main');
  assert.match(got.told, /^The user moved you to their everyday Chrome/);
});

test('a call that came from the other browser (moved: true) is taken as the user\'s decision: never asked about, never sent back', async () => {
  await reset();
  assert.match(textOf(await call('c32', { moved: true })), /Signup form/);
  file = 'agent';
  assert.match(textOf(await call('c33', { moved: true })), /Signup form/);
  assert.match(textOf(await read('c33')), /Signup form/, 'and it stays');
  await reset({ role: 'agent', choice: 'main' });
  assert.match(textOf(await call('c34', { moved: true })), /Signup form/);
  assert.equal(questions().length, 0);
});

test('a named session (the CLI\'s) is sent on by the browser that knows it, also after that worker has started over; a move closes its tabs by the rules of a session\'s end', async () => {
  await reset({ choice: 'main' });
  await call('n:cli', { name: 'Terminal', args: { url: `${base}/form.html?cli` } });
  const before = await webTabs();
  await move('n:cli');
  const got = await read('n:cli');
  assert.equal(got.moved, 'agent');
  assert.ok(got.told);
  await until(async () => await webTabs() === before - 1, 'its tab to close');
  const again = await read('n:cli');                                  // the next process of the CLI starts at the default browser
  assert.deepEqual([again.moved, again.told], ['agent', undefined]);
  await restartWorker();
  await reset({ choice: 'main' });
  assert.equal((await read('n:cli')).moved, 'agent', 'a new worker knows it from storage');
  assert.match(textOf(await call('n:cli', { moved: true })), /Signup form|No tabs|about:blank/, 'and one sent back here stays');
  assert.equal((await read('n:cli')).moved, undefined);
});

test('told is said once for a click, also while the session is busy and its tabs stay a while', async () => {
  await reset({ choice: 'main' });
  await call('n:busy', { args: { url: `${base}/form.html?s=n:busy` } });
  const running = call('n:busy', { tool: 'computer', args: { action: 'wait', duration: 2 } });
  await sleep(300);
  await move('n:busy');
  const one = await read('n:busy'), two = await read('n:busy'), three = await read('n:busy');
  assert.ok(one.told);
  assert.deepEqual([two.moved, two.told, three.moved, three.told], ['agent', undefined, 'agent', undefined]);
  assert.match(textOf(await running), /Waited/);
});

// ---------- the round trip of a CLI: two browsers, each with its own stand-in ----------
// The other end of it: the separate browser.
async function separateBrowser(t) {
  const sock = `${SC_HOME}/h2.sock`, replies = new Map();
  let link, n = 0;
  const say = m => link.write(`${JSON.stringify(m)}\n`);
  const server = net.createServer(c => {
    link = c;
    messages(c, m => { replies.get(m.id)?.(m); replies.delete(m.id); });
    say({ type: 'hello', role: 'agent', canChoose: true, choice: null });
  });
  await new Promise(r => server.listen(sock, r));
  const { ctx } = await startBrowser(profileDir(`${PROFILE}-separate`), sock);
  t.after(async () => { await ctx.close(); server.close(); });
  await until(() => link, 'the second stand-in', 10000);
  const page = await ctx.newPage();
  await page.goto(`chrome-extension://${EXT_ID}/welcome.html`);
  return {
    name: 'agent',
    call: (session, tool, args, moved) => {
      const id = ++n, got = new Promise(res => replies.set(id, res));
      say({ id, session, name: 'Terminal', who: { via: 'cli' }, tool, args, ...(moved && { moved }), choice: null });
      return got;
    },
    move: session => page.evaluate(id => chrome.runtime.sendMessage({ sc: 'session-move', id }), session),
    restart: async () => {
      const gone = link, cdp = await ctx.newCDPSession(page);
      await cdp.send('ServiceWorker.enable');
      await cdp.send('ServiceWorker.stopAllWorkers');
      await until(() => link !== gone, 'the next host', 10000);
    },
  };
}
// The CLI as the bridge's client makes its calls: a process of its own for each, which starts at the everyday Chrome (its default), follows `moved` twice at most, and does not send
// again a call that it is told about. The first call of each connection it opens for a `moved` says moved.
function cliBetween(everyday, separate) {
  return async (session, tool = 'read_page', args = {}) => {
    let at = everyday, got = await everyday.call(session, tool, args);
    const hops = [];
    for (let i = 0; i < 2 && got.moved && !got.told; i++) {
      at = got.moved === 'agent' ? separate : everyday;
      hops.push(got.moved);
      got = await at.call(session, tool, args, true);
    }
    return { ...got, at: at.name, hops };
  };
}
const everydayEnd = () => ({ name: 'main', call: (session, tool, args, moved) => call(session, { name: 'Terminal', tool, args, moved }), move });

test('a CLI session moved back on the separate browser\'s card goes back, although the everyday Chrome still sends it there: told once, there and back twice', async t => {
  await reset();
  const separate = await separateBrowser(t), everyday = everydayEnd(), cli = cliBetween(everyday, separate);
  const at = name => `${base}/${name}.html?s=n:round`;
  const opened = question(), first = cli('n:round', 'navigate', { url: at('form') });
  await press(await opened, 'agent');                                             // put into the separate browser, at the question
  let got = await first;
  assert.deepEqual([got.at, got.hops], ['agent', ['agent']]);
  assert.match(textOf(got), /Signup form/);
  await separate.move('n:round');                                                 // "Move to everyday Chrome" on its card there
  got = await cli('n:round');
  assert.match(got.told, /^The user moved you to their everyday Chrome/);
  assert.ok(got.told.includes(at('form')), got.told);
  got = await cli('n:round');
  assert.deepEqual([got.at, got.hops, got.told], ['main', ['agent', 'main'], undefined], 'there, sent back without a word, and run here');
  got = await cli('n:round', 'navigate', { url: at('list') });
  assert.deepEqual([got.at, got.hops], ['main', []]);
  await everyday.move('n:round');                                                 // and to the separate browser again, on the card here
  got = await cli('n:round');
  assert.match(got.told, /^The user moved you to a separate browser/);
  got = await cli('n:round');
  assert.deepEqual([got.at, got.hops, got.told], ['agent', ['agent'], undefined]);
  await separate.move('n:round');                                                 // and back once more, with a call that stands on its own
  got = await cli('n:round', 'navigate', { url: at('item') });
  assert.deepEqual([got.at, got.hops, got.told], ['main', ['agent', 'main'], undefined]);
  got = await cli('n:round');
  assert.deepEqual([got.at, got.hops], ['main', []]);
  assert.equal(questions().length, 0);
});

test('the same with no tabs left: one call goes there and back with nothing to tell, and a click survives a worker that starts over', async t => {
  await reset();
  const separate = await separateBrowser(t), everyday = everydayEnd(), cli = cliBetween(everyday, separate);
  const opened = question(), first = cli('n:bare', 'navigate', { url: `${base}/form.html?s=n:bare` });
  await press(await opened, 'agent');
  await first;
  // Each of these leaves no tab behind, and the read_page after it would be told of one.
  const bare = () => cli('n:bare', 'tabs_close');
  await bare();
  await separate.move('n:bare');
  let got = await cli('n:bare');
  assert.deepEqual([got.at, got.hops, got.told], ['main', ['agent', 'main'], undefined]);
  await bare();
  await everyday.move('n:bare');
  got = await cli('n:bare');
  assert.deepEqual([got.at, got.hops, got.told], ['agent', ['agent'], undefined]);
  await bare();
  await separate.move('n:bare');
  await separate.restart();                                                       // the click is kept in storage
  got = await cli('n:bare');
  assert.deepEqual([got.at, got.hops, got.told], ['main', ['agent', 'main'], undefined]);
});

test('a paused agent is told to stop where it is, not sent on to carry on there', async () => {
  await reset({ choice: 'main' });
  await call('c35');
  await move('c35');
  await pause('c35', true);
  const got = await read('c35');
  assert.equal(got.moved, undefined);
  assert.match(got.error, /paused/);
  await pause('c35', false);
  assert.equal((await read('c35')).moved, 'agent');
});

// ---------- where it does not apply ----------
test('a client pinned by SC_BROWSER is never asked or moved, and its card has no "Move to"', async t => {
  await reset();
  assert.match(textOf(await call('c36', { pinned: true })), /Signup form/);
  file = 'agent';
  assert.match(textOf(await call('c37', { pinned: true })), /Signup form/);
  assert.equal(questions().length, 0);
  assert.deepEqual((await status()).sessions.map(s => [s.moveTo, s.going]), [[null, false], [null, false]]);
  await move('c36');
  assert.match(textOf(await read('c36', { pinned: true })), /Signup form/);
  const panel = await openPanel(t);
  await panel.locator('.sess').first().waitFor();
  assert.equal(await panel.locator('.sess button.move').count(), 0);
});

test('where no separate browser can run, or from a host that says nothing of it, all is as before', async () => {
  await reset({ canChoose: false });
  assert.match(textOf(await call('c38')), /Signup form/);
  file = 'agent';
  assert.match(textOf(await call('c39')), /Signup form/);
  assert.equal(questions().length, 0);
  assert.equal((await status()).sessions[0].moveTo, null);
  // An old host: no canChoose, no choice with the hello or the calls.
  about = { role: 'main' };
  say({ type: 'hello', role: 'main' });
  await until(async () => (await status()).canChoose === false, 'the old hello');
  const id = ++lastId, got = new Promise(res => waiting.set(id, res));
  used.add('c40');
  say({ id, session: 'c40', name: 'Codex', who: { via: 'mcp' }, tool: 'navigate', args: { url: `${base}/form.html` } });
  assert.match(textOf(await got), /Signup form/);
  assert.equal(questions().length, 0);
});

test('tabs_context for what the extension can do (caps) is neither asked about nor moved, and places nothing', async () => {
  await reset();
  assert.match(textOf(await call('c41', { tool: 'tabs_context', args: { caps: true } })), /^sc-caps /);
  assert.equal(questions().length, 0);
  const opened = question(), a = call('c41');
  await press(await opened, 'main');                                  // the first call that does something asks
  await a;
  file = 'agent';
  assert.match(textOf(await call('c42', { tool: 'tabs_context', args: { caps: true } })), /^sc-caps /);
  assert.equal((await call('c43', { tool: 'tabs_context', args: {} })).moved, 'agent');
});

test('the side panel\'s own agent is not asked or moved, and its card has no "Move to"', async t => {
  await reset();
  const user = await ctx.newPage();
  await user.goto(`${base}/form.html?panel`);
  const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, `${base}/form.html?panel`);
  const agent = await ctx.newPage();
  await agent.goto(`chrome-extension://${EXT_ID}/welcome.html`);
  const ask = () => agent.evaluate(tabId => new Promise(res => {
    const port = chrome.runtime.connect({ name: 'panel' });
    port.onMessage.addListener(m => res(m.result ?? m.error));
    port.postMessage({ id: 1, tool: 'get_page_text', args: {}, tabId, label: 'Test model' });
  }), tabId);
  try {
    assert.match(await ask(), /Sign/);
    await reset({ choice: 'agent' });
    assert.match(await ask(), /Sign/);
    assert.equal(questions().length, 0);
    const panel = await openPanel(t);
    await panel.locator('.sess', { hasText: 'Built-in agent' }).waitFor();
    assert.equal(await panel.locator('.sess button.move').count(), 0);
  } finally { await agent.close(); await user.close(); }
});

test('once a session is placed, a call of its reads and writes nothing for it and tells the host nothing', async () => {
  await reset({ choice: 'main' });
  await call('c44');
  await sw.evaluate(() => {
    const stores = [chrome.storage.local, chrome.storage.session], keys = globalThis.__keys = [];
    const was = stores.map(s => ({ s, get: s.get, set: s.set }));
    for (const { s, get, set } of was) {
      s.get = function (k) { keys.push(k); return get.call(this, k); };
      s.set = function (v) { keys.push(Object.keys(v)); return set.call(this, v); };
    }
    globalThis.__unspy = () => { for (const { s, get, set } of was) { s.get = get; s.set = set; } };
  });
  try {
    assert.match(textOf(await read('c44')), /Signup form/);
    assert.deepEqual(await sw.evaluate(() => JSON.stringify(globalThis.__keys).match(/(bridge|place|clicked)\w*/gi) ?? []), []);
    assert.deepEqual(chosen, []);
  } finally { await sw.evaluate(() => globalThis.__unspy()); }
});

// ---------- the tabs when an agent is done ----------
const urls = () => sw.evaluate(async () => (await chrome.tabs.query({})).map(t => t.url || t.pendingUrl || '').filter(u => u.startsWith('http')));
// The pages of a session's tabs that are still open, by name.
const left = async session => (await urls()).filter(u => u.endsWith(`s=${session}`)).map(u => /\/(\w+)\.html/.exec(u)[1]).sort();
const idOf = part => until(() => sw.evaluate(async part => (await chrome.tabs.query({})).find(t => (t.url || t.pendingUrl || '').includes(part))?.id, part), `a tab at ${part}`);     // (one still loading has only the address it goes to)
const tab = (session, name) => idOf(`${name}.html?s=${session}`);
const change = async (session, name, props) => sw.evaluate(([id, props]) => chrome.tabs.update(id, props), [await tab(session, name), props]);
const closeTabs = (session, tabId) => call(session, { tool: 'tabs_close', args: tabId ? { tabId } : {} });
// An agent at work in three tabs, in a browser of the role given: "form", which the user went to and is on, "list", which nobody touched, and "item", which it opened in front.
async function worked(session, role = 'agent') {
  await reset({ role, choice: role });
  const at = name => `${base}/${name}.html?s=${session}`;
  await call(session, { args: { url: at('form') } });
  await call(session, { tool: 'tabs_create', args: { url: at('list') } });
  await call(session, { tool: 'tabs_create', args: { url: at('item'), foreground: true } });
  await change(session, 'form', { active: true });
}
const end = async (session, staying) => {
  say({ type: 'session_end', session });
  await until(async () => (await left(session)).length === staying, `${session}: ${staying} tabs to be left`);
  await sleep(300);
};

test('in the separate browser an agent\'s tabs are closed when it is done, also the one the user looked at and the one opened in front; in the everyday Chrome they stay', async () => {
  await worked('c50');
  await end('c50', 0);
  await worked('c51', 'main');
  await end('c51', 2);
  assert.deepEqual(await left('c51'), ['form', 'item']);
});

test('"Leave tabs you looked at" keeps them in the separate browser too, out of the agent\'s group, and it holds at once', async () => {
  await page.evaluate(() => chrome.storage.local.set({ doneTabs: 'leave' }));
  await worked('c52');
  await end('c52', 2);
  assert.deepEqual(await left('c52'), ['form', 'item']);
  assert.deepEqual(await sw.evaluate(async ids => (await Promise.all(ids.map(id => chrome.tabs.get(id)))).map(t => t.groupId), [await tab('c52', 'form'), await tab('c52', 'item')]), [-1, -1]);
  await page.evaluate(() => chrome.storage.local.set({ doneTabs: 'close' }));
  await worked('c53');
  await end('c53', 0);
});

test('tabs_close, with a tabId and without one, and "Close tabs" close them too, and say so', async () => {
  await worked('c54');
  assert.match(textOf(await closeTabs('c54', await tab('c54', 'form'))), /^Closed tabId=\d+/);
  const all = textOf(await closeTabs('c54'));
  assert.match(all, /^Closed tabId=\d+, tabId=\d+\./);
  assert.doesNotMatch(all, /Kept/);
  assert.deepEqual(await left('c54'), []);
  await worked('c55');
  await closeButton('c55');
  await until(async () => !(await left('c55')).length, 'the tabs to close');
});

test('what the user did on purpose keeps a tab in the separate browser too: pinned, taken out of the group, or in a group they renamed', async () => {
  await worked('c56');
  await change('c56', 'list', { pinned: true });
  await sw.evaluate(id => chrome.tabs.ungroup(id), await tab('c56', 'item'));
  assert.match(textOf(await closeTabs('c56', await tab('c56', 'list'))), /^Kept tab \d+: the user is using it\./);
  await end('c56', 2);
  assert.deepEqual(await left('c56'), ['item', 'list']);
  await worked('c57');
  await sw.evaluate(async id => chrome.tabGroups.update((await chrome.tabs.get(id)).groupId, { title: 'Mine' }), await tab('c57', 'form'));
  await end('c57', 3);
});

test('a tab where the user is answering a hand-over is not closed under them, by tabs_close, "Close tabs" or the end of the session', async () => {
  await worked('c58');
  await call('c58', { tool: 'request_user', args: { tabId: await tab('c58', 'list'), reason: 'Sign in', timeout_s: 1 } });
  assert.match(textOf(await closeTabs('c58')), /waiting for the user \(request_user\)/);
  assert.deepEqual(await left('c58'), ['list']);
  await closeButton('c58');
  await sleep(300);
  assert.deepEqual(await left('c58'), ['list']);
  await end('c58', 1);
  await worked('c59');
  const asked = await tab('c59', 'list');
  await call('c59', { tool: 'request_user', args: { tabId: asked, reason: 'Sign in', timeout_s: 1 } });
  assert.match(textOf(await closeTabs('c59', asked)), /^Kept tab \d+/);
  assert.deepEqual(await left('c59'), ['form', 'item', 'list']);
  await end('c59', 1);
});

test('the sweep after a worker starts over closes what the user only looked at, and keeps the tab of a hand-over', async () => {
  await worked('c60');
  await call('c60', { tool: 'request_user', args: { tabId: await tab('c60', 'list'), reason: 'Sign in', timeout_s: 1 } });
  await sleep(300);                                                   // what a session owns is written a moment later
  await restartWorker();
  await until(async () => (await left('c60')).length === 1, 'the sweep', 10000);
  await sleep(300);
  assert.deepEqual(await left('c60'), ['list']);
});

test('a move closes a named session\'s tabs but not the one where the user is answering a hand-over', async () => {
  await worked('n:handing');
  await call('n:handing', { tool: 'request_user', args: { tabId: await tab('n:handing', 'list'), reason: 'Sign in', timeout_s: 1 } });
  await move('n:handing');
  assert.equal((await read('n:handing')).moved, 'main');
  await until(async () => (await left('n:handing')).length === 1, 'the other tabs to close');
  await sleep(300);
  assert.deepEqual(await left('n:handing'), ['list']);
  // The CLI's next calls start here again: they are sent on, and not told once more for the tab that is still here.
  for (const on of [await read('n:handing'), await read('n:handing')]) assert.deepEqual([on.moved, on.told], ['main', undefined]);
});

test('a move to the other browser closes them by the same rule', async () => {
  await worked('n:mover');
  await move('n:mover');
  assert.equal((await read('n:mover')).moved, 'main');
  await until(async () => !(await left('n:mover')).length, 'the tabs to close');
});

// ---------- settings ----------
const where = panel => panel.evaluate(() => {
  const select = document.getElementById('where'), why = document.getElementById('whereWhy');
  return { shown: !document.getElementById('whereRow').hidden, value: select.value, disabled: select.disabled, options: [...select.options].map(o => o.text), why: why.hidden ? '' : why.textContent };
});
const OPTIONS = ['Ask for each agent', 'Everyday Chrome', 'Separate browser'];
const settles = (panel, value) => panel.waitForFunction(v => document.getElementById('where').value === v, value, { timeout: 3000 });
const save = async panel => {
  await panel.click('#save');
  await panel.waitForFunction(() => document.getElementById('save').textContent === 'Saved');
  await panel.locator('#settings').waitFor({ state: 'hidden' });
};

test('settings: "Where agents work" has the same three choices in both browsers, "Ask for each agent" unless chosen, and only where a separate browser can run', async t => {
  await reset();
  const panel = await openPanel(t);
  await panel.click('#gear');
  await until(async () => (await where(panel)).shown, 'the choice to show');
  assert.deepEqual(await where(panel), { shown: true, value: '', disabled: false, options: OPTIONS, why: '' });
  assert.equal(await panel.locator('label:has(#where)').innerText().then(s => s.split('\n')[0]), 'Where agents work');
  await reset({ role: 'agent', choice: 'agent' });
  await settles(panel, 'agent');
  assert.deepEqual((await where(panel)).options, OPTIONS);
  await reset({ canChoose: false });
  await until(async () => !(await where(panel)).shown, 'the choice to hide');
});

test('Save sends the choice to the host only when it was changed; "Ask for each agent" sends null', async t => {
  await reset();
  const panel = await openPanel(t);
  await panel.click('#gear');
  await save(panel);
  assert.deepEqual(chosen, [], 'nothing changed, nothing told');
  await panel.click('#gear');
  await panel.selectOption('#where', 'agent');
  await save(panel);
  assert.deepEqual(chosen, ['agent']);
  assert.equal((await status()).choice, 'agent');
  await panel.click('#gear');
  assert.equal((await where(panel)).value, 'agent');
  await panel.selectOption('#where', '');
  await save(panel);
  assert.deepEqual(chosen, ['agent', null]);
  assert.equal((await status()).choice, null);
  await panel.click('#gear');
  await panel.selectOption('#where', 'main');
  await save(panel);
  assert.deepEqual(chosen, ['agent', null, 'main']);
});

test('settings follow a choice made elsewhere, but not over an edit; closing without Save puts the choice back', async t => {
  await reset();
  const panel = await openPanel(t);
  await panel.click('#gear');
  file = 'agent'; say({ type: 'choice', choice: 'agent' });
  await settles(panel, 'agent');
  file = null; say({ type: 'choice', choice: null });
  await settles(panel, '');
  await panel.selectOption('#where', 'main');                               // edited here, not saved
  file = 'agent'; say({ type: 'choice', choice: 'agent' });
  await sleep(300);
  assert.equal((await where(panel)).value, 'main', 'the edit stays');
  await panel.keyboard.press('Escape');
  await panel.click('#gear');
  assert.equal((await where(panel)).value, 'agent', 'closing puts the choice back');
  assert.deepEqual(chosen, []);
});

test('"When an agent is done" is a setting of the separate browser alone, "Close its tabs" unless changed, and the "Close tabs" button says what it keeps', async t => {
  const stored = () => page.evaluate(() => chrome.storage.local.get('doneTabs'));
  await reset({ role: 'agent', choice: 'agent' });
  await call('c61', { args: { url: `${base}/form.html` } });
  const panel = await openPanel(t), close = cardOf(panel, 'Codex').locator('button.close');
  await close.waitFor();
  assert.equal(await close.getAttribute('title'), 'Close the tabs this agent opened. Any you pinned or took out of its group stay.');
  await panel.click('#gear');
  await panel.locator('#doneTabsRow').waitFor({ state: 'visible' });
  assert.equal(await panel.locator('#doneTabs').inputValue(), 'close');
  assert.deepEqual(await panel.evaluate(() => [...document.getElementById('doneTabs').options].map(o => o.text)), ['Close its tabs', 'Leave tabs you looked at']);
  assert.equal(await panel.locator('label:has(#doneTabs)').innerText().then(s => s.split('\n')[0]), 'When an agent is done');
  await save(panel);
  assert.deepEqual(await stored(), {}, 'nothing changed, nothing written');
  await panel.click('#gear');
  await panel.selectOption('#doneTabs', 'leave');
  await save(panel);
  assert.deepEqual(await stored(), { doneTabs: 'leave' });
  await until(async () => await close.getAttribute('title') === 'Close the tabs this agent opened. Any you have been to stay, out of its group.', 'the button to say it');
  await panel.click('#gear');
  assert.equal(await panel.locator('#doneTabs').inputValue(), 'leave');
  await reset({ role: 'main', choice: 'main' });
  await until(async () => await panel.locator('#doneTabsRow').isHidden(), 'the setting to hide');
});

// Last: it takes the host away.
test('with no host connected the choice cannot be changed, and the line under it says why', async t => {
  await reset({ choice: 'agent' });
  const panel = await openPanel(t);
  await panel.click('#gear');
  await settles(panel, 'agent');
  const gone = link, off = { shown: true, value: 'agent', disabled: true, options: OPTIONS, why: 'Not connected to your coding agents, so this cannot be changed now.' };
  silent = true;                                                     // the worker's next host says no hello
  gone.destroy();
  await until(async () => (await where(panel)).disabled, 'the choice to be off');
  assert.deepEqual(await where(panel), off);
  await restartWorker();                                             // a worker that starts with no host to say anything knows what the one before it was told
  const s = await until(async () => { const v = await status().catch(() => null); return v && !v.connected && v.canChoose !== undefined && v; }, 'a new worker with no host');
  assert.deepEqual([s.canChoose, s.choice], [true, 'agent']);
  assert.deepEqual(await where(panel), off);
  silent = false;
  hello();
  await until(async () => !(await where(panel)).disabled, 'the choice to be on again');
  assert.equal((await where(panel)).why, '');
});
