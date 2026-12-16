// The user's own buttons on the page: Pause and Resume on the status pill, Done and Decline on the hand-over card.
// When they are there to be pressed, who can press them, and what the agent is told when they are.
import os from 'node:os';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { skip, unskip } from './clock.js';

const SC_HOME = `${os.tmpdir()}/sc-page-controls`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch, EXT_ID } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, sw, srv, base, A;
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const sleep = ms => new Promise(r => setTimeout(r, ms));
before(async () => {
  ({ srv, base } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/page-controls' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
  A = new BrowserClient('agent');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

// Where the card's button is (the card reports it), and the "user": a real (trusted) mouse click there.
const agentPage = () => ctx.pages().find(p => p.url().includes('127.0.0.1'));
async function askAt(which) {
  const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u + '*' }))[0].id, agentPage().url().split('?')[0]);
  const [{ result }] = await sw.evaluate(([id, w]) => chrome.scripting.executeScript({ target: { tabId: id }, func: x => window.__sc.overlay.askRect(x), args: [w] }), [tabId, which]);
  return result;
}
async function userClicks(which) {
  const { x, y } = await askAt(which);
  await agentPage().mouse.click(x, y);
}
// The Pause button of a page's status pill: where the user would click, and whether it is there to be clicked.
async function pillOf(page) {
  const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, page.url());
  return (await sw.evaluate(id => chrome.scripting.executeScript({ target: { tabId: id }, func: () => window.__sc.overlay.pauseRect() }), tabId))[0].result;
}

// An answer given when the agent is not waiting on request_user cannot reach it: the card says to tell the agent in its chat, and its next call has the answer.
test('Done pressed after the agent was told to stop (nobody came): the card says to tell the agent, and its next call gets the answer', async t => {
  t.after(() => unskip(sw));
  await sw.evaluate(() => chrome.storage.local.set({ askWait: 0 }));            // "Don't wait": told to stop after 15 s
  t.after(() => sw.evaluate(() => chrome.storage.local.remove('askWait')));
  await sleep(150);
  await A.call('navigate', { url: `${base}/login.html?late` });
  assert.match(text(await A.call('request_user', { reason: 'Sign in late', timeout_s: 1 })), /Still waiting for the user/);
  const asking = A.call('request_user', { reason: 'Sign in late', timeout_s: 50 });
  await sleep(600);
  await skip(sw, 16000);                                                // 15 s on
  assert.match(text(await asking), /Nobody has come to the tab/);       // told to stop, and nobody is waiting now (not even for the call it was told to make)
  await unskip(sw);
  await sleep(300);
  await userClicks('go');
  await sleep(300);
  assert.ok((await askAt('ok')).x > 0, 'the card now shows its note and OK button');
  await assert.rejects(A.call('computer', { action: 'scroll', scroll_direction: 'down' }), /has answered your request_user in the browser/);
  assert.match(text(await A.call('request_user', {})), /The user is done \("Sign in late"\)\. Page now:/);
  assert.deepEqual(await askAt('ok'), { x: 0, y: 0 }, 'the card is taken down once the agent has the answer');
});

// ... but an agent that was told to call again is about to: for the 30 s it is given, its answer is heard.
test('Done pressed just after "still waiting", while the agent is about to call again, counts as heard: the card closes and its next call gets the answer', async () => {
  await A.call('navigate', { url: `${base}/login.html?gap` });
  assert.match(text(await A.call('request_user', { reason: 'Sign in in the gap', timeout_s: 1 })), /Still waiting for the user/);
  await userClicks('go');
  await sleep(300);
  assert.deepEqual(await askAt('ok'), { x: 0, y: 0 }, 'the card is gone: not turned into the note that says to tell the agent');
  assert.match(text(await A.call('request_user', {})), /The user is done \("Sign in in the gap"\)\. Page now:/);
});

test('after a Resume the pill goes by itself 3 s later: nothing else takes it down', async () => {
  await A.call('navigate', { url: `${base}/login.html?resume` });
  const page = ctx.pages().find(p => p.url().includes('login.html?resume'));
  let b = await pillOf(page);
  await page.mouse.click(b.x, b.y);                                     // Pause
  await sleep(300);
  b = await pillOf(page);
  assert.equal(b.label, 'Resume');
  await page.mouse.click(b.x, b.y);
  const t0 = Date.now();
  while ((b = await pillOf(page)).on && Date.now() - t0 < 6000) await sleep(200);
  const s = (Date.now() - t0) / 1000;
  assert.ok(s >= 2.5 && s < 5, `the pill went ${s} s after the Resume`);
  assert.deepEqual([b.label, b.on, b.visibility, b.pointerEvents], ['Pause', false, 'hidden', 'none']);
  assert.match(text(await A.call('computer', { action: 'scroll', scroll_direction: 'down' })), /Scrolled/);
});

test('an action right after a Resume keeps the pill: the 3 s timer of the Resume is cancelled by it', async () => {
  await A.call('navigate', { url: `${base}/login.html?resume2` });
  const page = ctx.pages().find(p => p.url().includes('login.html?resume2'));
  let b = await pillOf(page);
  await page.mouse.click(b.x, b.y);                                     // Pause
  await sleep(300);
  b = await pillOf(page);
  await page.mouse.click(b.x, b.y);                                     // Resume
  await sleep(300);
  assert.match(text(await A.call('computer', { action: 'scroll', scroll_direction: 'down' })), /Scrolled/);
  await sleep(3000);                                                    // 3.3 s after the Resume, whose own 3 s timer would have taken the pill down
  b = await pillOf(page);
  assert.deepEqual([b.on, b.visibility], [true, 'visible']);
});

// The pill is in the page's own DOM: what it leaves there when nothing is happening is what the page and its user have to live with.
test('once the pill has gone its Pause button is gone too: a click at its spot reaches the page and does not pause the agent', async t => {
  await sw.evaluate(() => chrome.storage.local.set({ overlayIdle: 1500 }));       // the pill goes when the agent has made no call for a minute: here, 1.5 s
  t.after(() => sw.evaluate(() => chrome.storage.local.remove('overlayIdle')));
  await sleep(150);
  await A.call('navigate', { url: `${base}/login.html?hidden` });
  const page = ctx.pages().find(p => p.url().includes('login.html?hidden'));
  await page.evaluate(() => {                                           // something of the page's own under the spot
    const d = document.createElement('div');
    d.style.cssText = 'position:fixed;inset:0';
    d.addEventListener('click', () => { window.hits = (window.hits || 0) + 1; });
    document.body.append(d);
  });
  let b = await pillOf(page);
  for (let i = 0; i < 40 && b.on; i++) { await sleep(250); b = await pillOf(page); }      // the pill goes 1.5 s after the agent's last call
  assert.deepEqual([b.on, b.visibility, b.pointerEvents], [false, 'hidden', 'none']);
  await page.mouse.click(b.x, b.y);
  await sleep(300);
  assert.equal(await page.evaluate(() => window.hits), 1, 'the click landed on the page');
  assert.match(text(await A.call('computer', { action: 'scroll', scroll_direction: 'down' })), /Scrolled/);      // the agent was not paused by it
});

// The overlay is in the page's own DOM too, so a page can restyle it. With the button made big, or moved half off the screen, with the mouse over it, the user's
// click on the page would be a click on it.
test('a page that restyles the overlay with !important CSS cannot turn the user\'s click into Pause or Done', async () => {
  await A.call('navigate', { url: `${base}/login.html?scaled` });
  const page = ctx.pages().find(p => p.url().includes('login.html?scaled'));
  const restyle = decl => page.evaluate(decl => {
    document.getElementById('hostile')?.remove();
    if (!decl) return;
    const st = document.createElement('style');
    st.id = 'hostile';
    st.textContent = `html > div[style*="2147483647"]{${Object.entries(decl).map(([k, v]) => `${k}:${v}!important`).join(';')}}`;
    document.head.append(st);
  }, decl);
  // Each leaves the button where it was or under the mouse, and wrong in one way only: too wide, too tall (both still on the screen), or partly off it.
  const attacks = {
    'too wide': b => [{ transform: 'scale(8,1)', 'transform-origin': `${b.x}px ${b.y}px` }, b.x, b.y],
    'too tall': b => [{ transform: 'scale(1,8)', 'transform-origin': `${b.x}px ${b.y + b.h / 2}px` }, b.x, b.y],      // about its bottom edge, so that it grows upwards
    'half off the screen': b => [{ transform: `translateX(${1270 - b.x}px)` }, 1270, b.y],
  };
  for (const [what, attack] of Object.entries(attacks)) {
    const b = await pillOf(page);                                       // up for a minute after each of the agent's calls
    assert.ok(b.w <= 200 && b.h <= 60, 'the button as made is of a size that counts');
    const [decl, x, y] = attack(b);
    await restyle(decl);
    await page.mouse.click(x, y);
    await sleep(300);
    await restyle();
    const said = await A.call('computer', { action: 'scroll', scroll_direction: 'down' }).then(text, e => e.message);
    assert.match(said, /Scrolled/, `Pause was pressed (${what}): ${said}`);
  }

  const pending = A.call('request_user', { reason: 'Hostile page', timeout_s: 20 });
  await sleep(800);
  const d = await askAt('go');
  await restyle({ transform: 'scale(8)', 'transform-origin': `${d.x}px ${d.y}px` });
  await page.mouse.click(d.x, d.y);
  assert.equal(await Promise.race([pending.then(() => 'answered'), sleep(1000).then(() => 'waiting')]), 'waiting', 'Done was pressed');
  await restyle();
  await userClicks('go');                                               // the real button, at its own size, still works
  assert.match(text(await pending), /The user is done \("Hostile page"\)/);
});

test('the Pause button on the page works for the built-in agent too, and so does Resume after the side panel paused it', async () => {
  const ext = await ctx.newPage();
  await ext.goto(`chrome-extension://${EXT_ID}/welcome.html`);          // any extension page can speak for the side panel
  const asPanel = (tool, args) => ext.evaluate(m => new Promise(res => {
    const port = chrome.runtime.connect({ name: 'panel' });
    port.onMessage.addListener(r => { res(r); port.disconnect(); });
    port.postMessage({ id: 1, label: 'Built-in agent', ...m });
  }), { tool, args });
  const scroll = () => asPanel('computer', { action: 'scroll', scroll_direction: 'down' });
  assert.equal((await asPanel('navigate', { url: `${base}/login.html?panel` })).error, undefined);
  const page = ctx.pages().find(p => p.url().includes('login.html?panel'));
  let b = await pillOf(page);
  assert.equal(b.label, 'Pause');
  await page.mouse.click(b.x, b.y);
  await sleep(300);
  assert.match((await scroll()).error, /paused/, 'paused from the page');
  b = await pillOf(page);
  assert.equal(b.label, 'Resume');
  await page.mouse.click(b.x, b.y);
  await sleep(300);
  assert.match((await scroll()).result, /Scrolled/, 'resumed from the page');
  await ext.evaluate(() => chrome.runtime.sendMessage({ sc: 'session-pause', id: 'panel', pause: true }));      // the side panel's own Pause
  await sleep(300);
  assert.match((await scroll()).error, /paused/);
  b = await pillOf(page);
  assert.equal(b.label, 'Resume');
  await page.mouse.click(b.x, b.y);                                     // its pill's Resume is not dead
  await sleep(300);
  assert.match((await scroll()).result, /Scrolled/);
  await page.close();
  await ext.close();
});
