// request_user: the agent hands the tab to the user and gets control back after the user answers.
import os from 'node:os';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-handoff`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, sw, srv, base, A;
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
before(async () => {
  ({ srv, base } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/handoff' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await new Promise(r => setTimeout(r, 100));
  A = new BrowserClient('agent');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

// The "user": a real (trusted) mouse click on the card's button, at the position the card reports.
async function userClicks(which) {
  const page = ctx.pages().find(p => p.url().includes('127.0.0.1'));
  const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u + '*' }))[0].id, page.url().split('?')[0]);
  const [{ result }] = await sw.evaluate(([id, w]) => chrome.scripting.executeScript({ target: { tabId: id }, func: x => window.__sc.overlay.askRect(x), args: [w] }), [tabId, which]);
  await page.mouse.click(result.x, result.y);
}

test('password pages tell the agent to hand over instead of guessing', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/login.html` }));
  assert.match(nav, /asks for a password[\s\S]*request_user/);
});

test('a filled password field is reported as filled, never with its value', async () => {
  await A.call('navigate', { url: `${base}/login.html` });
  const page = ctx.pages().find(p => p.url().includes('login.html'));
  await page.fill('input[name=p]', 'hunter2');
  const tree = text(await A.call('read_page', {}));
  assert.doesNotMatch(tree, /hunter2/);
  assert.match(tree, /\bfilled\b/);
});

test('request_user blocks the agent until the user signs in, then returns the new page', async () => {
  const pending = A.call('request_user', { reason: 'Sign in to the test site', kind: 'login', timeout_s: 20 });
  await new Promise(r => setTimeout(r, 800));
  await assert.rejects(A.call('computer', { action: 'left_click', coordinate: [10, 10] }), /user is handling this tab/);
  // The user signs in (navigates), the card comes back on the new page, then they press Done.
  const page = ctx.pages().find(p => p.url().includes('login.html'));
  await page.fill('input[name=e]', 'me@example.com');
  await page.fill('input[name=p]', 'hunter2');
  await page.click('button');
  await page.waitForURL(/item\.html/);
  await new Promise(r => setTimeout(r, 600));
  await userClicks('go');
  const out = text(await pending);
  assert.match(out, /The user is done \("Sign in to the test site"\)\. Page now: Account — .*item\.html/);
  await A.call('read_page', {});                                         // agent can act again
  assert.match(text(await A.call('computer', { action: 'scroll', scroll_direction: 'down' })), /Scrolled/);
});

test('still-waiting after timeout, then declined', async () => {
  await A.call('navigate', { url: `${base}/login.html` });
  assert.match(text(await A.call('request_user', { reason: 'Solve the CAPTCHA', timeout_s: 1 })), /Still waiting for the user/);
  const pending = A.call('request_user', { reason: 'Solve the CAPTCHA', timeout_s: 20 });
  await new Promise(r => setTimeout(r, 500));
  await userClicks('no');
  assert.match(text(await pending), /The user declined/);
});

test('Done pressed after the agent stopped waiting: the card says to tell the agent, and its next call gets the answer', async () => {
  await A.call('navigate', { url: `${base}/login.html?late` });
  assert.match(text(await A.call('request_user', { reason: 'Sign in late', timeout_s: 1 })), /Still waiting for the user/);   // nobody is waiting now
  await new Promise(r => setTimeout(r, 300));
  await userClicks('go');
  await new Promise(r => setTimeout(r, 300));
  const page = ctx.pages().find(p => p.url().includes('login.html?late'));
  const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, page.url());
  const [{ result: ok }] = await sw.evaluate(id => chrome.scripting.executeScript({ target: { tabId: id }, func: () => window.__sc.overlay.askRect('ok') }), tabId);
  assert.ok(ok.x > 0 && ok.y > 0, 'the card now shows its note and OK button');
  await assert.rejects(A.call('computer', { action: 'scroll', scroll_direction: 'down' }), /has answered your request_user in the browser/);
  assert.match(text(await A.call('request_user', {})), /The user is done \("Sign in late"\)\. Page now:/);
  const [{ result: gone }] = await sw.evaluate(id => chrome.scripting.executeScript({ target: { tabId: id }, func: () => window.__sc.overlay.askRect('ok') }), tabId);
  assert.deepEqual(gone, { x: 0, y: 0 }, 'the card is taken down once the agent has the answer');
});

test('the Pause button on the page pauses the agent, Resume lets it go on', async () => {
  await A.call('navigate', { url: `${base}/login.html?pause` });
  const page = ctx.pages().find(p => p.url().includes('login.html?pause'));
  const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, page.url());
  const pill = async () => (await sw.evaluate(id => chrome.scripting.executeScript({ target: { tabId: id }, func: () => window.__sc.overlay.pauseRect() }), tabId))[0].result;
  let b = await pill();
  assert.equal(b.label, 'Pause');
  await page.mouse.click(b.x, b.y);
  await new Promise(r => setTimeout(r, 300));
  await assert.rejects(A.call('computer', { action: 'scroll', scroll_direction: 'down' }), /paused you|paused agent|The user paused/);
  await new Promise(r => setTimeout(r, 4500));                          // past the 4 s after which an idle agent's pill goes: a paused one stays
  b = await pill();
  assert.equal(b.label, 'Resume');
  assert.ok(b.x > 0 && b.y > 0, 'the paused pill is still on screen');
  await page.mouse.click(b.x, b.y);
  await new Promise(r => setTimeout(r, 300));
  assert.match(text(await A.call('computer', { action: 'scroll', scroll_direction: 'down' })), /Scrolled/);
});

test('nobody at the tab: request_user returns after 15 s instead of waiting, user_done closes it', async () => {
  await A.call('navigate', { url: `${base}/login.html` });
  const t0 = Date.now();
  const out = text(await A.call('request_user', { reason: 'Sign in', kind: 'login', timeout_s: 50 }));
  const s = (Date.now() - t0) / 1000;
  assert.match(out, /Nobody has come to the tab[\s\S]*user_done: true/);
  assert.ok(s >= 14 && s < 20, `returned after ${s} s`);
  assert.match(text(await A.call('request_user', { user_done: true })), /The user is done \("Sign in"\)\. Page now:/);
  assert.match(text(await A.call('computer', { action: 'scroll', scroll_direction: 'down' })), /Scrolled/);
});

test('a user working in the tab keeps request_user waiting past 15 s', async () => {
  await A.call('navigate', { url: `${base}/login.html` });
  const page = ctx.pages().find(p => p.url().includes('login.html'));
  const t0 = Date.now();
  const pending = A.call('request_user', { reason: 'Sign in again', kind: 'login', timeout_s: 30 });
  for (let i = 0; i < 9; i++) {                                         // the user moves around for ~18 s
    await new Promise(r => setTimeout(r, 2000));
    await page.mouse.move(100 + i * 20, 200);
  }
  await userClicks('go');
  assert.match(text(await pending), /The user is done \("Sign in again"\)/);
  assert.ok(Date.now() - t0 > 17000);
});
