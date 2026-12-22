// A page moves while the user decides, or on its own: what the user allows is a site, and the tab may be on another by the time they answer (a redirect, a link). And what an agent is
// told of a page on a site the user has not allowed yet: the site, and no more.
// Three sites on one server: 127.0.0.1 (A), localhost (B) and c.localhost (C).
import os from 'node:os';
import http from 'node:http';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-site-change`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch } = await import('./launch.js');
const { BrowserClient } = await import('../bridge/client.js');

const BUTTON = 'style="position:absolute;top:0;left:0;width:300px;height:80px"';
const PAGES = {
  '/a': `<title>A</title><body style="margin:0"><button ${BUTTON}>Place order</button>`,
  '/pw': '<title>Sign in</title><form><input type=password aria-label=Password></form>',
  '/c': `<title>Inbox of ada@example.com</title><body style="margin:0"><button ${BUTTON} onclick="document.title='CLICKED'">Continue</button><h1>PRIVATE-C content</h1>`
    + '<input type=password autofocus><script>document.querySelector("input").focus()</script>',
  // A frame of another site (B) that is read for the page, and two links that open a tab: to a page whose answer is late, and to an address of A that sends on to C.
  '/framed': '<title>Framed</title><iframe title="Form" style="width:700px;height:420px"></iframe><script>document.querySelector("iframe").src = `http://localhost:${location.port}/a`</script>',
  '/pop': '<title>Links</title><a id=late target=_blank>slow</a> <a target=_blank href=/hop>hop</a><script>late.href = `http://c.localhost:${location.port}/slow`</script>',
};
const MOVED = 'The page changed while the user was deciding, so it was not done. Look at the page again, then try again.';

let ctx, sw, srv, port, A, B, C;
const clients = [];
const agent = name => { const c = new BrowserClient(name); clients.push(c); return c; };
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const set = o => sw.evaluate(o => chrome.storage.local.set(o), o).then(() => sleep(100));
const allowed = () => ({ [`127.0.0.1:${port}`]: true });                    // the user has allowed A, and no other
const prompts = () => ctx.pages().filter(p => p.url().includes('permission.html'));
const nextWindow = async () => {
  const win = await ctx.waitForEvent('page', { predicate: p => p.url().includes('permission.html'), timeout: 15000 });
  await win.waitForSelector('#host:not(:empty)');
  return win;
};
// The window goes as the answer is heard: a click that closes it may be reported as one on a page that was closed.
const press = (win, sel) => win.click(sel).catch(e => { if (!/closed/i.test(e.message)) throw e; });
const pageOf = url => ctx.pages().findLast(p => p.url() === url);
const ref = (tree, re) => tree.split('\n').find(l => re.test(l))?.match(/\[(ref_\w+)\]/)[1];
const until = async (fn, what) => { for (let i = 0; i < 200; i++) { if (await fn()) return; await sleep(50); } assert.fail(`${what}: not there`); };
// A second window, or the call's own end, whichever comes first: a call that goes on without asking has no window to wait for.
const windowOr = (win, call) => Promise.race([win, call.then(() => null)]);
const frameOn = (url, at) => pageOf(url).frames().find(f => f.url().startsWith(at));

before(async () => {
  srv = http.createServer((q, r) => {
    const path = new URL(q.url, 'http://x').pathname;
    const send = page => { r.writeHead(page ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }); r.end(page ?? ''); };
    if (path === '/slow') return setTimeout(send, 1500, PAGES['/c']);             // (C's page, late: a tab that is still loading)
    if (path === '/hop') return setTimeout(() => { r.writeHead(302, { location: `http://c.localhost:${port}/c` }); r.end(); }, 1500);       // (a late redirect from A to C)
    if (path === '/file') { r.writeHead(200, { 'content-disposition': 'attachment; filename="f.txt"' }); return r.end('x'); }
    send(PAGES[path]);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  port = srv.address().port;
  [A, B, C] = ['127.0.0.1', 'localhost', 'c.localhost'].map(h => `http://${h}:${port}`);
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/site-change', permMode: 'ask', downloads: `${SC_HOME}/downloads` }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
});
after(async () => { for (const c of clients) c.close(); await ctx?.close(); srv?.close(); });
// A test that failed halfway may leave its question open: closing the window refuses it, and the next test starts clean.
beforeEach(async () => { for (const p of prompts()) await p.close().catch(() => {}); await sleep(100); await set({ permMode: 'ask', confirmActions: 'off', sites: allowed() }); });

// ---------- the page moves while the user decides ----------

test('a page that goes to another site while the user is asked about it: their Allow does not cover the new one, which is asked about before it is read', async () => {
  for (const [name, choice] of [['Reader', 'deny'], ['Reader two', 'session']]) {
    const a = agent(name);
    await a.call('navigate', { url: `${A}/a` });
    const tab = pageOf(`${A}/a`);
    await tab.goto(`${B}/a`);                                // the page moves on to a site that is not allowed yet (a link, a redirect)
    let next = nextWindow();
    const reading = a.call('read_page', {}).then(text, e => e.message);
    const first = await next;
    assert.match(await first.textContent('#title'), /localhost/);
    await tab.goto(`${C}/c`);                                // ... and, while the user looks at the question, on to a third
    next = nextWindow();
    await press(first, '#session');
    const second = await windowOr(next, reading);
    assert.ok(second, `the third site is asked about; the call gave: ${second ? '' : await reading}`);
    assert.match(await second.textContent('#title'), /c\.localhost/);
    await press(second, `#${choice}`);
    const said = await reading;
    if (choice === 'deny') {
      assert.match(said, /did not allow Reader on c\.localhost/);
      assert.doesNotMatch(said, /PRIVATE-C|Inbox|ada@|Continue/);
    } else assert.match(said, /PRIVATE-C content/, 'allowed, the call goes on');
  }
});

test('a page that keeps moving while the user decides is given up on after three questions, not asked about for ever', async () => {
  const a = agent('Chased');
  await a.call('navigate', { url: `${A}/a` });
  const tab = pageOf(`${A}/a`);
  await tab.goto(`http://h1.localhost:${port}/a`);
  let next = nextWindow();
  const reading = a.call('read_page', {}).then(text, e => e.message);
  for (const n of [2, 3, 4]) {
    const win = await next;
    await tab.goto(`http://h${n}.localhost:${port}/a`);
    next = n < 4 ? nextWindow() : null;
    await press(win, '#session');
  }
  assert.equal(await reading, 'The page changed while the user was deciding, so it was not done. Look at the page again, then try again.');
});

test('what already holds, which an expect reads before the action, is not read from a site the page moved to while the user was asked', async t => {
  await sw.evaluate(() => {
    const run = globalThis.realExecute = chrome.scripting.executeScript;
    chrome.scripting.executeScript = function (o) { if (o?.args?.[0] === 'expects') globalThis.looks = (globalThis.looks ?? 0) + 1; return run.apply(this, arguments); };
  });
  t.after(() => sw.evaluate(() => { chrome.scripting.executeScript = globalThis.realExecute; }));
  const a = agent('Peeker');
  await a.call('navigate', { url: `${A}/a` });
  const tab = pageOf(`${A}/a`);
  await tab.goto(`${B}/a`);
  await sw.evaluate(() => { globalThis.looks = 0; });
  let next = nextWindow();
  const waiting = a.call('computer', { action: 'wait', duration: 0.1, expect: { text: 'PRIVATE-C' } }).then(text, e => e.message);
  const first = await next;
  await tab.goto(`${C}/c`);
  next = nextWindow();
  await press(first, '#session');
  const second = await windowOr(next, waiting);
  assert.ok(second, `the other site is asked about; the call gave: ${second ? '' : await waiting}`);
  assert.equal(await sw.evaluate(() => globalThis.looks), 0, 'nothing of it was read before the answer');
  await press(second, '#deny');
  assert.match(await waiting, /did not allow Peeker on c\.localhost/);
});

test('sensitive site access: a password is typed only into the site that the user allowed, not into one the page moved to while they were asked', async () => {
  await set({ permMode: 'sensitive', sites: {} });
  const a = agent('Typer');
  await a.call('navigate', { url: `${B}/pw` });
  const tab = pageOf(`${B}/pw`);
  const tree = text(await a.call('read_page', { full: true }));
  let next = nextWindow();
  const typing = a.call('computer', { action: 'type', ref: ref(tree, /textbox "Password"/), text: 'hunter2' }).then(text, e => e.message);
  const first = await next;
  assert.match(await first.textContent('#title'), /type into a password field on localhost/);
  await tab.goto(`${C}/c`);                                  // the new page's own password box has the focus
  await tab.waitForFunction(() => document.activeElement?.type === 'password');
  next = nextWindow();
  await press(first, '#session');
  const second = await windowOr(next, typing);
  assert.equal(await tab.inputValue('input'), '', 'nothing was typed into the other site');
  assert.ok(second, `the other site is asked about; the call gave: ${second ? '' : await typing}`);
  assert.match(await second.textContent('#title'), /type into a password field on c\.localhost/);
  await press(second, '#deny');
  assert.match(await typing, /did not allow Typer to type into a password field on c\.localhost/);
  assert.equal(await tab.inputValue('input'), '');
});

test('a click that was asked about does not land where the page has gone on to, on another site, before that site is allowed', async () => {
  await set({ confirmActions: 'money' });
  const a = agent('Buyer');
  await a.call('navigate', { url: `${A}/a` });
  const tab = pageOf(`${A}/a`);
  const tree = text(await a.call('read_page', { full: true }));
  let next = nextWindow();
  const clicking = a.call('computer', { action: 'left_click', ref: ref(tree, /button "Place order"/) }).then(text, e => e.message);
  const first = await next;
  assert.match(await first.textContent('#title'), /click “Place order” on 127\.0\.0\.1/);
  await tab.goto(`${C}/c`);                                  // (a harmless button where Place order was)
  next = nextWindow();
  await press(first, '#allow');
  const second = await windowOr(next, clicking);
  assert.equal(await tab.title(), 'Inbox of ada@example.com', 'nothing was clicked there');
  assert.ok(second, `the other site is asked about; the call gave: ${second ? '' : await clicking}`);
  assert.match(await second.textContent('#host'), /c\.localhost/);
  await press(second, '#deny');
  assert.match(await clicking, /did not allow Buyer on c\.localhost/);
  assert.equal(await tab.title(), 'Inbox of ada@example.com');
});

// ---------- the page moves between two inputs of one call ----------

test('ask before a new site: the keys of one call are not pressed on a site the first of them led to, before the user allows it', async t => {
  const a = agent('Keys');
  await a.call('navigate', { url: `${A}/a` });
  const tab = pageOf(`${A}/a`);
  // The first key leads to another site (a script that takes Tab for a click on a link): done here, and waited for, as that key goes up.
  await sw.evaluate(to => {
    const send = globalThis.realSend = chrome.debugger.sendCommand;
    chrome.debugger.sendCommand = async function (target, method, params) {
      const r = await send.apply(this, arguments);
      if (method === 'Input.dispatchKeyEvent' && params.type === 'keyUp') {
        chrome.debugger.sendCommand = send;                   // (once)
        await chrome.tabs.update(target.tabId, { url: to });
        for (let i = 0; i < 100; i++) { const x = await chrome.tabs.get(target.tabId); if (x.url === to && x.status === 'complete') break; await new Promise(res => setTimeout(res, 20)); }
      }
      return r;
    };
  }, `${C}/c`);
  t.after(() => sw.evaluate(() => { chrome.debugger.sendCommand = globalThis.realSend; }));
  const next = nextWindow();
  const keys = a.call('computer', { action: 'key', text: 'Tab x' }).then(text, e => e.message);
  const win = await windowOr(next, keys);
  assert.ok(win, 'the user is asked about the site the first key led to');
  assert.equal(await tab.inputValue('input'), '', 'nothing was typed there before the answer');
  await press(win, '#deny');
  assert.match(await keys, /did not allow Keys on c\.localhost.*Already pressed: Tab/);
  assert.equal(await tab.inputValue('input'), '');
});

// ---------- what an expect reads ----------

test('an expect does not read or quote a page that moved, while it was waited for, to a site that is not allowed', async t => {
  await sw.evaluate(() => {
    const run = globalThis.realExecute = chrome.scripting.executeScript;
    chrome.scripting.executeScript = function (o) { if (o?.args?.[0] === 'expects') globalThis.looks = (globalThis.looks ?? 0) + 1; return run.apply(this, arguments); };
  });
  t.after(() => sw.evaluate(() => { chrome.scripting.executeScript = globalThis.realExecute; }));
  const a = agent('Waiter');
  for (const want of ['PRIVATE-C', 'NOT THERE']) {           // one that holds there and one that does not (the reply says what the page shows instead)
    await a.call('navigate', { url: `${A}/a` });
    const tab = pageOf(`${A}/a`);
    await sw.evaluate(() => { globalThis.looks = 0; });
    const waiting = a.call('computer', { action: 'wait', duration: 0.1, expect: { text: want } }).then(text, e => e.message);
    await until(() => sw.evaluate(() => globalThis.looks >= 3), 'the expect to be looking');        // (the first is what held before the action)
    await tab.goto(`${C}/c`);
    const said = await waiting;
    assert.doesNotMatch(said, /PRIVATE-C content|Inbox|ada@|Expect ok|Expect failed/, want);
    assert.match(said, new RegExp(`Expect not checked: the page is on c\\.localhost:${port}, which the user has not allowed yet`), want);
  }
});

// ---------- what an agent is told of a tab ----------

test('a tab on a site the user has not allowed yet is said by its site, not by the title or the address of the page: in tabs_context and at the end of a hand-over', async () => {
  const a = agent('Lister');
  await a.call('navigate', { url: `${A}/a` });
  const tab = pageOf(`${A}/a`);
  await tab.goto(`${C}/c?token=SECRET`);
  const list = text(await a.call('tabs_context', {}));
  assert.doesNotMatch(list, /Inbox|ada@|SECRET|token/);
  assert.match(list, new RegExp(`^\\* tabId=\\d+ \\(.*not allowed.*\\) — c\\.localhost:${port}$`, 'm'));
  await tab.goto(`${A}/a`);
  assert.match(text(await a.call('tabs_context', {})), new RegExp(`^\\* tabId=\\d+ A — ${A}/a$`, 'm'), 'an allowed one is said as before');
  await a.call('request_user', { reason: 'Sign in', timeout_s: 1 });
  await tab.goto(`${C}/c?token=SECRET`);
  let next = nextWindow();
  const done = a.call('request_user', { user_done: true }).then(text, e => e.message);
  await press(await next, '#deny');                          // (the listing that comes with the reply asks about the page)
  const said = await done;
  assert.match(said, /^The user is done \("Sign in"\)\. Page now: \(.*not allowed.*\) — c\.localhost/);
  assert.doesNotMatch(said, /Inbox|ada@|SECRET|PRIVATE/);
  // Allowed at that question, the page is said as it is.
  await a.call('request_user', { reason: 'Again', timeout_s: 1 });
  next = nextWindow();
  const again = a.call('request_user', { user_done: true }).then(text, e => e.message);
  await press(await next, '#session');
  assert.match(await again, new RegExp(`^The user is done \\("Again"\\)\\. Page now: Inbox of ada@example\\.com — ${C}/c\\?token=SECRET\\n[\\s\\S]*PRIVATE-C content`));
});

// ---------- a tab that is not where it was looked at ----------

test('a tab that a click opened, still loading, is asked about before anything of it is given', async () => {
  const a = agent('Popper');
  await a.call('navigate', { url: `${A}/pop` });
  const tree = text(await a.call('read_page', { full: true }));
  const next = nextWindow().catch(() => null);
  const clicking = a.call('computer', { action: 'left_click', ref: ref(tree, /link "slow"/) }).then(text, e => e.message);
  const win = await windowOr(next, clicking);
  assert.ok(win, `the new tab's site is asked about; the call gave: ${win ? '' : await clicking}`);
  assert.match(await win.textContent('#title'), /c\.localhost/);
  await press(win, '#deny');
  assert.doesNotMatch(await clicking, /PRIVATE-C|Inbox|ada@/);
});

test('a tab whose first address sends on to a site that is not allowed: what was read there is not given', async () => {
  const a = agent('Hopper');
  await a.call('navigate', { url: `${A}/pop` });
  const tree = text(await a.call('read_page', { full: true }));
  const said = text(await a.call('computer', { action: 'left_click', ref: ref(tree, /link "hop"/) }));
  assert.doesNotMatch(said, /PRIVATE-C|Inbox|ada@/);
  assert.match(said, new RegExp(`on c\\.localhost:${port}, which the user has not allowed yet`));
});

test('a read during which the page goes to a site that is not allowed gives nothing of it, and the listing that was not given is not taken as told', async t => {
  await sw.evaluate(to => {
    const run = globalThis.realExecute = chrome.scripting.executeScript, send = globalThis.realSend = chrome.debugger.sendCommand;
    // The page moves as it is read (once, when `moving` is set): after its address was looked at, before what is there is taken.
    const move = async tabId => {
      globalThis.moving = false;
      await chrome.tabs.update(tabId, { url: to });
      for (let i = 0; i < 200; i++) { const x = await chrome.tabs.get(tabId); if (x.url === to && x.status === 'complete') break; await new Promise(res => setTimeout(res, 20)); }
    };
    chrome.scripting.executeScript = async function (o) { if (globalThis.moving && ['readPage', 'pageText', 'find'].includes(o?.args?.[0])) await move(o.target.tabId); return run.apply(this, arguments); };
    chrome.debugger.sendCommand = async function (target, method) { if (globalThis.moving && method === 'Page.captureScreenshot') await move(target.tabId); return send.apply(this, arguments); };
  }, `${C}/c`);
  t.after(() => sw.evaluate(() => { chrome.scripting.executeScript = globalThis.realExecute; chrome.debugger.sendCommand = globalThis.realSend; }));
  const a = agent('Racer');
  for (const [tool, args] of [['get_page_text', {}], ['find', { query: 'Continue' }], ['computer', { action: 'screenshot' }], ['read_page', {}]]) {
    await a.call('navigate', { url: `${A}/a` });
    await sw.evaluate(() => { globalThis.moving = true; });
    const out = await a.call(tool, args);
    assert.equal(out.length, 1, `${tool}: no picture`);
    assert.doesNotMatch(text(out), /PRIVATE-C|Inbox|ada@|button "Continue"/, tool);
    assert.match(text(out), new RegExp(`on c\\.localhost:${port}, which the user has not allowed yet`), tool);
  }
  // The listing was not given, so once the user allows the site the next read has it whole (not "unchanged since your last read_page").
  const next = nextWindow();
  const again = a.call('read_page', {}).then(text, e => e.message);
  await press(await next, '#session');
  assert.match(await again, /PRIVATE-C content/);
});

test('a navigate that is a download does not say the title or address of the page it stays on, when the user has not allowed that site', async () => {
  const a = agent('Fetcher');
  await a.call('navigate', { url: `${A}/a` });
  await pageOf(`${A}/a`).goto(`${C}/c?token=SECRET`);
  const next = nextWindow().catch(() => null);
  const getting = a.call('navigate', { url: `${A}/file` }).then(text, e => e.message);
  const win = await windowOr(next, getting);                  // (the listing that comes with the reply asks about the page it stayed on)
  if (win) await press(win, '#deny');
  const said = await getting;
  assert.match(said, /is a file, not a page: .* this tab stays on \(not allowed by the user yet\) — c\.localhost/);
  assert.doesNotMatch(said, /Inbox|ada@|SECRET/);
});

test('a ref of one tab used on another does not quote the title of a tab on a site the user has not allowed', async () => {
  const a = agent('Mixer');
  await a.call('navigate', { url: `${A}/a` });
  const tree = text(await a.call('read_page', { full: true }));
  const two = Number(/tabId=(\d+)/.exec(text(await a.call('tabs_create', {})))[1]);
  await a.call('navigate', { url: `${A}/a?two`, tabId: two });
  await pageOf(`${A}/a?two`).goto(`${C}/c`);
  const said = await a.call('computer', { action: 'left_click', ref: ref(tree, /button "Place order"/), tabId: two }).then(text, e => e.message);
  assert.match(said, new RegExp(`is from tab \\d+ \\("A"\\), not this call's tab ${two} \\(not allowed by the user yet — c\\.localhost:${port}\\)`));
  assert.doesNotMatch(said, /Inbox|ada@/);
});

// ---------- a frame of another site moves while the user is asked ----------

test('a frame of another site that goes on to a third while the user is asked about it is not read before the third is allowed', async () => {
  const a = agent('Framer');
  let next = nextWindow();
  const reading = a.call('navigate', { url: `${A}/framed` }).then(text, e => e.message);
  const first = await next;
  assert.match(await first.textContent('#title'), /localhost/);
  await frameOn(`${A}/framed`, B).goto(`${C}/c`);
  next = nextWindow().catch(() => null);
  await press(first, '#session');
  const second = await windowOr(next, reading);
  assert.ok(second, `the third site is asked about; the call gave: ${second ? '' : await reading}`);
  assert.match(await second.textContent('#title'), /c\.localhost/);
  await press(second, '#deny');
  const said = await reading;
  assert.match(said, /not readable: the user has not allowed that site/);
  assert.doesNotMatch(said, /PRIVATE-C|Continue/);
});

test('a ref of a frame of another site that has moved: the site it is on is asked about, and again when it moves during that question', async () => {
  await set({ sites: { ...allowed(), [`localhost:${port}`]: true } });
  const a = agent('Clicker');
  const tree = text(await a.call('navigate', { url: `${A}/framed` }));
  const button = ref(tree, /button "Place order"/);
  await frameOn(`${A}/framed`, B).goto(`${C}/c`);
  let next = nextWindow();
  const clicking = a.call('computer', { action: 'left_click', ref: button }).then(text, e => e.message);
  const first = await next;
  assert.match(await first.textContent('#title'), /c\.localhost/);
  await frameOn(`${A}/framed`, C).goto(`http://h1.localhost:${port}/c`);
  next = nextWindow().catch(() => null);
  await press(first, '#session');
  const second = await windowOr(next, clicking);
  assert.ok(second, `the fourth site is asked about; the call gave: ${second ? '' : await clicking}`);
  assert.match(await second.textContent('#title'), /h1\.localhost/);
  await press(second, '#deny');
  assert.match(await clicking, /did not allow Clicker on h1\.localhost/);
});

test('a click in a frame of another site that moves while the user is asked about the click is not made in what came instead', async () => {
  await set({ permMode: 'act', confirmActions: 'money' });
  const a = agent('Payer');
  const tree = text(await a.call('navigate', { url: `${A}/framed` }));
  const next = nextWindow();
  const clicking = a.call('computer', { action: 'left_click', ref: ref(tree, /button "Place order"/) }).then(text, e => e.message);
  const first = await next;
  assert.match(await first.textContent('#title'), /click “Place order”/);
  await frameOn(`${A}/framed`, B).goto(`${B}/c`);                       // (a harmless button where Place order was)
  await press(first, '#allow');
  assert.equal(await clicking, MOVED);
  assert.notEqual(await frameOn(`${A}/framed`, B).title(), 'CLICKED');
});
