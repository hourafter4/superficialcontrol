// Chrome can keep the extension from websites: "Site access" in chrome://extensions on "On click" (a new install may start like that) or on some sites only. A script put into such a page
// never settles, so a call there got no answer. Nothing is put into one now, and the user is asked before a call needs it, in one question for every agent that waits. Chrome's own dialog
// cannot be clicked headless: here access is given and taken as the user does it in chrome://extensions. And the welcome page says how to pin the icon, which no extension can do itself.
import os from 'node:os';
import fs from 'node:fs';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const SC_HOME = `${os.tmpdir()}/sc-access`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
process.env.SC_APPS_DIR = `${SC_HOME}/Applications`;       // a Google Chrome there: a separate browser can run, so an agent of no named browser is asked where to work
fs.mkdirSync(`${process.env.SC_APPS_DIR}/Google Chrome.app`, { recursive: true });
const { launch, EXT_ID } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(probe, what, ms = 5000) {
  const t0 = Date.now();
  for (let v; !(v = await probe());) {
    if (Date.now() - t0 > ms) assert.fail(`${what}: not there after ${ms} ms`);
    await sleep(20);
  }
}
// No call may hang: one that has not answered by then has.
const soon = (call, ms = 8000) => Promise.race([call, sleep(ms).then(() => { throw new Error(`no answer in ${ms} ms`); })]);
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const MISSING = /Chrome keeps Superficial from[\s\S]*chrome:\/\/extensions[\s\S]*Site access[\s\S]*On all sites/;

let ctx, sw, srv, base, other, extensions;       // other: the same server under another name, so another site; extensions: a chrome://extensions tab
const clients = [], pages = [];
const agent = (name = 'Codex') => { const c = new BrowserClient(name); clients.push(c); return c; };

// What the user does in chrome://extensions.
const configure = update => extensions.evaluate(([id, u]) => new Promise(r => chrome.developerPrivate.updateExtensionConfiguration({ extensionId: id, ...u }, () => r())), [EXT_ID, update]);
const site = (verb, pattern) => extensions.evaluate(([id, verb, pattern]) => new Promise(r => chrome.developerPrivate[`${verb}HostPermission`](id, pattern, () => { void chrome.runtime.lastError; r(); })), [EXT_ID, verb, pattern]);
const withhold = () => configure({ hostAccess: 'ON_CLICK' });
const grant = () => configure({ hostAccess: 'ON_ALL_SITES' });
const someSites = async (...hosts) => { await configure({ hostAccess: 'ON_SPECIFIC_SITES' }); for (const h of hosts) await site('add', `http://${h}/*`); };

const questions = () => ctx.pages().filter(p => p.url().includes('permission.html'));
const nextWindow = () => ctx.waitForEvent('page', { predicate: p => p.url().includes('permission.html'), timeout: 10000 });
// The question about Chrome's site access, once it has drawn what it asks and takes clicks.
const question = () => nextWindow().then(async p => { await p.locator('#grant:not([hidden]):not([disabled])').waitFor(); return p; });
const press = (p, id) => p.click(`#${id}`).catch(e => { if (!/closed/i.test(e.message)) throw e; });       // (the window goes as the answer is heard)
// What an extension page asks Chrome for when its button is clicked. Chrome's dialog does not come up headless: here it says no.
const watchRequest = page => page.evaluate(() => { globalThis.__asked = []; chrome.permissions.request = o => { globalThis.__asked.push({ ...o, inTheClick: navigator.userActivation.isActive }); return Promise.resolve(false); }; });
const REQUEST = [{ origins: ['<all_urls>'], inTheClick: true }];
// The worker's calls of one of Chrome's functions, noted from here on. `unspy` puts it back.
const spy = (ns, name) => sw.evaluate(([ns, name]) => {
  const f = chrome[ns][name], seen = (globalThis.__seen ??= {})[name] = [];
  chrome[ns][name] = function (...a) { seen.push(a[0]?.target?.tabId ?? null); return f.apply(this, a); };
  (globalThis.__undo ??= []).push(() => { chrome[ns][name] = f; });
}, [ns, name]);
const seen = name => sw.evaluate(name => globalThis.__seen[name], name);
const unspy = () => sw.evaluate(() => { for (const f of globalThis.__undo?.splice(0) ?? []) f(); });
const later = seconds => sw.evaluate(s => { globalThis.realNow ??= Date.now; Date.now = () => globalThis.realNow() + s * 1000; }, seconds);
const realClock = () => sw.evaluate(() => { if (globalThis.realNow) Date.now = globalThis.realNow; });
async function open(file) {
  const p = await ctx.newPage();
  pages.push(p);
  await p.goto(`chrome-extension://${EXT_ID}/${file}`);
  return p;
}
const status = page => page.evaluate(() => chrome.runtime.sendMessage({ sc: 'bridge' }));

before(async () => {
  ({ srv, base } = await serve());
  other = base.replace('127.0.0.1', 'localhost');
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/access' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
  extensions = await ctx.newPage();
  await extensions.goto('chrome://extensions');
});
after(async () => { for (const c of clients) c.close(); await ctx?.close(); srv?.close(); });
afterEach(async () => {
  await unspy();
  await realClock();
  for (const c of clients.splice(0)) c.close();
  for (const p of [...questions(), ...pages.splice(0)]) await p.close().catch(() => {});
  await grant();
  for (const h of ['127.0.0.1', 'localhost']) await site('remove', `http://${h}/*`);
  await sw.evaluate(() => chrome.storage.local.set({ permMode: 'act' }));
});

test('with every site granted nothing changes: no question, and no call asks Chrome about access', async () => {
  await spy('permissions', 'contains');
  const a = agent();
  assert.match(text(await a.call('navigate', { url: `${base}/form.html` })), /Sign up/);
  await a.call('read_page', {});
  await a.call('get_page_text', {});
  await a.call('computer', { action: 'screenshot' });
  assert.deepEqual(await seen('contains'), []);
  assert.equal(questions().length, 0);
});

test('without access the first call that needs a page asks, puts nothing into it, and goes on by itself once access is given', async () => {
  await withhold();
  await spy('scripting', 'executeScript');
  const a = agent(), opened = question();
  const call = a.call('navigate', { url: `${base}/form.html` });
  const q = await opened;
  assert.equal(await q.locator('#title').innerText(), 'Superficial needs access to websites');
  assert.equal(await q.title(), 'Superficial needs access to websites');
  assert.match(await q.locator('#note').innerText(), /^Chrome does not allow it here yet, so agents cannot see or use the page\.\s+Allowing it does not change what Superficial asks you: by default, agents ask before each new site\.$/);
  assert.deepEqual(await q.locator('button:visible').allInnerTexts(), ['Allow access', 'Not now']);
  assert.equal(await q.locator('#grant.primary').count(), 1);
  assert.deepEqual(await seen('executeScript'), []);
  assert.match(text(await soon(a.call('tabs_context', {}), 2000)), /tabId=/, 'what needs no page goes on');
  await grant();
  assert.match(text(await soon(call)), /Sign up/);
  await until(() => !questions().length, 'the question to go');
});

test('"Allow access" asks Chrome in the click itself; "Not now" declines, and every agent that waits is told what is missing and where to turn it on', async () => {
  await withhold();
  const opened = question();
  const a = assert.rejects(soon(agent('Claude Code').call('navigate', { url: `${base}/form.html` })), MISSING);
  const b = assert.rejects(soon(agent().call('navigate', { url: `${base}/list.html` })), MISSING);
  const q = await opened;
  await watchRequest(q);
  await press(q, 'grant');
  await until(async () => (await q.evaluate(() => globalThis.__asked.length)) === 1, 'the request');
  assert.deepEqual(await q.evaluate(() => globalThis.__asked), REQUEST);
  await sleep(200);
  assert.equal(questions().length, 1, 'no to Chrome\'s dialog leaves the question, for another try');
  await press(q, 'deny');
  await Promise.all([a, b]);
});

test('closing the question declines it too', async () => {
  await withhold();
  const opened = question();
  const call = assert.rejects(soon(agent().call('navigate', { url: `${base}/form.html` })), MISSING);
  await (await opened).close();
  await call;
});

test('unanswered, a call says to call again; the window stays, and the call that comes again goes on with it', async () => {
  await withhold();
  const a = agent(), opened = question();
  const first = assert.rejects(soon(a.call('navigate', { url: `${base}/form.html` })), /Waiting for the user to give Superficial access[\s\S]*call again/);
  await opened;
  await later(46);
  await first;
  await realClock();
  assert.equal(questions().length, 1);
  const again = a.call('navigate', { url: `${base}/form.html` });
  await sleep(300);
  assert.equal(questions().length, 1, 'the same window');
  await grant();
  assert.match(text(await soon(again)), /Sign up/);
});

test('two agents at once get one question, both cards say that they wait, and both go on', async () => {
  const one = agent('Claude Code'), two = agent();
  await one.call('navigate', { url: `${base}/form.html` });
  await two.call('navigate', { url: `${base}/list.html` });
  await withhold();
  const panel = await open('sidepanel.html');
  const opened = question();
  const a = one.call('read_page', {});
  await opened;
  await sleep(500);                                            // (the second one comes to a question that is open already)
  const b = two.call('read_page', {});
  await until(async () => await panel.locator('.sess.waiting').count() === 2, 'both cards to say that they wait');
  assert.equal(questions().length, 1);
  const { sessions } = await status(panel);
  assert.deepEqual(sessions.map(s => [s.label, s.state, s.activity]).sort(), [
    ['Claude Code', 'waiting', 'Waiting for you to allow Superficial access to websites'],
    ['Codex', 'waiting', 'Waiting for you to allow Superficial access to websites'],
  ]);
  assert.ok(sessions.every(s => s.permWindow != null), 'each card has the way to the question');
  await grant();
  assert.match(text(await soon(a)), /Sign up/);
  assert.match(text(await soon(b)), /list/i);
  assert.equal(questions().length, 0);
});

test('the question outlives the agent that asked it first, while another waits', async () => {
  await withhold();
  const first = agent('Claude Code'), opened = question();
  first.call('navigate', { url: `${base}/form.html` }).catch(() => {});       // (its connection goes below)
  await opened;
  const second = agent().call('navigate', { url: `${base}/list.html` });
  await sleep(300);
  first.close();
  await sleep(500);
  assert.equal(questions().length, 1);
  await grant();
  assert.match(text(await soon(second)), /list/i);
});

test('some sites granted: those are used without a question; another asks, and granting that one site is enough', async () => {
  await someSites('127.0.0.1');
  const a = agent();
  assert.match(text(await soon(a.call('navigate', { url: `${base}/form.html` }))), /Sign up/);
  assert.equal(questions().length, 0);
  const opened = question(), call = a.call('navigate', { url: `${other}/list.html` });
  await opened;
  await site('add', 'http://localhost/*');
  assert.match(text(await soon(call)), /list/i);
  await until(() => !questions().length, 'the question to go');
});

test('access taken away in the middle of a session: the next call asks, and nothing is put into the page meanwhile', async () => {
  const a = agent();
  await a.call('navigate', { url: `${base}/form.html` });
  await withhold();
  await spy('scripting', 'executeScript');
  const opened = question(), call = a.call('read_page', {});
  await opened;
  await sleep(300);
  assert.deepEqual(await seen('executeScript'), []);
  await grant();
  assert.match(text(await soon(call)), /Sign up/);
});

test('a click that leads where access is missing is done, and the listing after it asks: no call hangs', async () => {
  await someSites('127.0.0.1');
  const a = agent();
  await a.call('navigate', { url: `${base}/form.html?link` });
  const page = ctx.pages().find(p => p.url().includes('form.html?link'));
  await page.evaluate(href => { const link = document.createElement('a'); link.href = href; link.textContent = 'Elsewhere'; document.body.prepend(link); }, `${other}/list.html`);
  const ref = /link "Elsewhere" \[(ref_\d+)\]/.exec(text(await a.call('read_page', {})))[1];
  const opened = question(), click = soon(a.call('computer', { action: 'left_click', ref }));
  await press(await opened, 'deny');
  const said = text(await click);
  assert.match(said, /^Clicked link "Elsewhere"/);
  assert.match(said, MISSING);
});

test('a hand-over asks too: its card has to be in the page', async () => {
  const a = agent();
  await a.call('navigate', { url: `${base}/login.html` });
  await withhold();
  const opened = question(), call = a.call('request_user', { reason: 'Sign in', timeout_s: 1 });
  await opened;
  await grant();
  assert.match(text(await soon(call)), /Sign in/);
});

test('the question for the site comes after this one, as ever', async () => {
  await sw.evaluate(() => chrome.storage.local.set({ permMode: 'ask', sites: {} }));
  await withhold();
  const opened = question(), call = agent().call('navigate', { url: `${base}/form.html` });
  await opened;
  await sleep(300);
  assert.equal(questions().length, 1);
  const next = nextWindow();
  await grant();
  const s = await next;
  await s.locator('#host:not(:empty)').waitFor();
  assert.equal(await s.locator('#host').innerText(), new URL(base).host);
  await s.locator('#session:not([disabled])').waitFor();
  await press(s, 'session');
  assert.match(text(await soon(call)), /Sign up/);
});

test('an address that is not one is still the browser\'s to refuse', async () => {
  await withhold();
  await assert.rejects(soon(agent().call('navigate', { url: 'https://a%zz/' })), /Cannot navigate to invalid URL/);
  assert.equal(questions().length, 0);
});

test('the question where an agent works comes before this one', async () => {
  await withhold();
  delete process.env.SC_BROWSER;                              // (the tests' clients name their browser, and are not asked)
  try {
    const first = nextWindow(), call = agent('Claude Code').call('navigate', { url: `${base}/form.html` });
    const where = await first;
    await where.locator('#main:not([hidden]):not([disabled])').waitFor();
    await sleep(300);
    assert.equal(questions().length, 1);
    const next = question();
    await press(where, 'main');
    await next;
    await grant();
    assert.match(text(await soon(call)), /Sign up/);
  } finally { process.env.SC_BROWSER = 'main'; }
});

test('the side panel\'s own agent is asked too', async () => {
  const user = await ctx.newPage();
  pages.push(user);
  await user.goto(`${base}/form.html?panel`);
  const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, `${base}/form.html?panel`);
  const asker = await open('welcome.html');
  await withhold();
  const opened = question();
  const answer = asker.evaluate(tabId => new Promise(res => {
    const port = chrome.runtime.connect({ name: 'panel' });
    port.onMessage.addListener(m => res(m.result ?? m.error));
    port.postMessage({ id: 1, tool: 'get_page_text', args: {}, tabId, label: 'Test model' });
  }), tabId);
  const q = await opened;
  assert.equal(await q.locator('#who').innerText(), 'Side panel agent');
  await grant();
  assert.match(await soon(answer), /Sign up/);
});

test('the side panel and the welcome page say while access is missing, with a button that asks Chrome; gone once it is given', async () => {
  const panel = await open('sidepanel.html'), welcome = await open('welcome.html');
  for (const p of [panel, welcome]) assert.equal(await p.locator('#access').isVisible(), false);
  await withhold();
  for (const p of [panel, welcome]) {
    await p.locator('#access').waitFor({ state: 'visible' });
    assert.match(await p.locator('#access').innerText(), /^Superficial needs access to websites\n+Chrome does not allow it on every site, so agents cannot use pages there\. Allowing it does not change what Superficial asks you: by default, agents ask before each new site\.\n+Allow access$/);
    await watchRequest(p);
    await p.click('#allowAccess');
    assert.deepEqual(await p.evaluate(() => globalThis.__asked), REQUEST);
    assert.equal(await p.locator('#access').isVisible(), true);
  }
  assert.equal(await welcome.evaluate(() => !document.getElementById('access').closest('#mainIntro, #agentIntro')), true, 'on the welcome page of either browser');
  await grant();
  for (const p of [panel, welcome]) await p.locator('#access').waitFor({ state: 'hidden' });
});

test('the welcome page says how to pin the icon while it is not on the toolbar', async () => {
  const welcome = await open('welcome.html'), line = welcome.locator('#pin');
  await line.waitFor({ state: 'visible' });
  assert.equal(await line.innerText(), 'Keep Superficial in view: click the puzzle icon in the toolbar, then the pin beside Superficial.');
  assert.equal(await welcome.evaluate(() => !document.getElementById('pin').closest('#mainIntro, #agentIntro')), true, 'in either browser');
  await configure({ pinnedToToolbar: true });
  await line.waitFor({ state: 'hidden' });
  await configure({ pinnedToToolbar: false });
  await line.waitFor({ state: 'visible' });
});
