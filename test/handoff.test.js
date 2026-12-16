// request_user: the agent hands the tab to the user and gets control back after the user answers.
import os from 'node:os';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { skip, unskip } from './clock.js';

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

test('the Pause button on the page pauses the agent, Resume lets it go on', async t => {
  await sw.evaluate(() => chrome.storage.local.set({ overlayIdle: 1200 }));       // an idle agent's pill goes after a minute: here, 1.2 s
  t.after(() => sw.evaluate(() => chrome.storage.local.remove('overlayIdle')));
  await new Promise(r => setTimeout(r, 150));
  await A.call('navigate', { url: `${base}/login.html?pause` });
  const page = ctx.pages().find(p => p.url().includes('login.html?pause'));
  const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, page.url());
  const pill = async () => (await sw.evaluate(id => chrome.scripting.executeScript({ target: { tabId: id }, func: () => window.__sc.overlay.pauseRect() }), tabId))[0].result;
  let b = await pill();
  assert.equal(b.label, 'Pause');
  assert.deepEqual([b.on, b.visibility, b.pointerEvents], [true, 'visible', 'auto'], 'the pill is up, and its button can be clicked, when the user clicks it');
  await page.mouse.click(b.x, b.y);
  await new Promise(r => setTimeout(r, 300));
  await assert.rejects(A.call('computer', { action: 'scroll', scroll_direction: 'down' }), /paused you|paused agent|The user paused/);
  await new Promise(r => setTimeout(r, 2500));                          // past the idle time after which an idle agent's pill goes: a paused one stays
  b = await pill();
  assert.equal(b.label, 'Resume');
  assert.deepEqual([b.on, b.visibility], [true, 'visible'], 'the paused pill is still on screen');
  await page.mouse.click(b.x, b.y);
  await new Promise(r => setTimeout(r, 300));
  assert.match(text(await A.call('computer', { action: 'scroll', scroll_direction: 'down' })), /Scrolled/);
});

// Settings, "When an agent needs you": minutes the agent keeps waiting for a user who has not come to the tab (10 unless changed; 0 is "Don't wait", 15 s).
const askWaitOf = async (t, min) => {
  await sw.evaluate(min => chrome.storage.local.set({ askWait: min }), min);
  t.after(() => sw.evaluate(() => chrome.storage.local.remove('askWait')));
  await new Promise(r => setTimeout(r, 150));
};

test('the agent keeps waiting for a user who was notified and has not come yet, and is told to stop after the 10 minutes set by default', async t => {
  t.after(() => unskip(sw));
  await A.call('navigate', { url: `${base}/login.html?later` });
  const asking = A.call('request_user', { reason: 'Sign in later', kind: 'login', timeout_s: 50 });
  let ended = false;
  asking.then(() => { ended = true; }, () => { ended = true; });
  await new Promise(r => setTimeout(r, 600));
  await skip(sw, 16000);                                                // nobody has come for 15 s: that used to be the end
  await new Promise(r => setTimeout(r, 2500));
  assert.equal(ended, false, 'still waiting, 15 s on');
  await skip(sw, 9 * 60000);                                            // 9 minutes on, past this call's 50 s: it says to call again
  assert.match(text(await asking), /Still waiting for the user \("Sign in later"; asked 9 min ago, they were notified and have not come to the tab yet\)\. Call request_user again/);
  await skip(sw, 10 * 60000 + 1000);                                    // past the 10 minutes
  assert.match(text(await A.call('request_user', { reason: 'Sign in later', timeout_s: 50 })), /Nobody has come to the tab \(asked 10 min ago\)[\s\S]*user_done: true/);
  await unskip(sw);
  assert.match(text(await A.call('request_user', { user_done: true })), /The user is done \("Sign in later"\)\. Page now:/);
});

test('with "Do not wait" set, nobody at the tab: request_user returns after 15 s instead of waiting, user_done closes it', async t => {
  await askWaitOf(t, 0);
  await A.call('navigate', { url: `${base}/login.html` });
  const t0 = Date.now();
  const out = text(await A.call('request_user', { reason: 'Sign in', kind: 'login', timeout_s: 50 }));
  const s = (Date.now() - t0) / 1000;
  assert.match(out, /Nobody has come to the tab[\s\S]*user_done: true/);
  assert.ok(s >= 14 && s < 20, `returned after ${s} s`);
  assert.match(text(await A.call('request_user', { user_done: true })), /The user is done \("Sign in"\)\. Page now:/);
  assert.match(text(await A.call('computer', { action: 'scroll', scroll_direction: 'down' })), /Scrolled/);
});

test('a user working in the tab keeps request_user waiting past 15 s', async t => {
  t.after(() => unskip(sw));
  await A.call('navigate', { url: `${base}/login.html` });
  const page = ctx.pages().find(p => p.url().includes('login.html'));
  const id = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, page.url());
  const pending = A.call('request_user', { reason: 'Sign in again', kind: 'login', timeout_s: 30 });
  let ended = false;
  pending.then(() => { ended = true; }, () => { ended = true; });
  await until(async () => (await button(id, 'go')).x > 0, 'the card', 5000);        // (the page tells the worker of the user's input once the card is up)
  await new Promise(r => setTimeout(r, 300));
  await page.mouse.move(100, 200);                                      // the user is in the tab ...
  await new Promise(r => setTimeout(r, 300));
  await skip(sw, 16000);                                                // ... and 16 s go by (in the worker's clock: the wait is not made)
  await new Promise(r => setTimeout(r, 2500));                          // it looks again whether anyone is there, once a second
  assert.equal(ended, false, 'still waiting, 15 s on');
  await unskip(sw);
  await userClicks('go');
  assert.match(text(await pending), /The user is done \("Sign in again"\)/);
});

// The card for the user is exempt from the idle time (it stays as long as it waits), but what is left of the overlay when it goes away (the agent's outline, cursor and
// pill) is not: nothing took it down, because only a call of the agent starts the time, and the agent had made none in that tab.
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(probe, what, ms) {
  for (const t0 = Date.now(); !(await probe());) { if (Date.now() - t0 > ms) assert.fail(`${what}: not there after ${ms} ms`); await sleep(50); }
}
const tab = async part => {
  await until(() => ctx.pages().find(p => p.url().includes(part)), `the tab ${part}`, 5000);
  const page = ctx.pages().find(p => p.url().includes(part));
  return { page, id: await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, page.url()) };
};
const inTab = async (id, fn, ...args) => (await sw.evaluate(`chrome.scripting.executeScript({ target: { tabId: ${id} }, args: ${JSON.stringify(args)}, func: ${fn.toString()} })`))[0].result;
const overlayOn = id => inTab(id, () => window.__sc?.overlay.pauseRect().on);
const button = (id, which) => inTab(id, w => window.__sc?.overlay.askRect(w) ?? { x: 0 }, which);       // (x is 0 while the card is not shown)
const press = async ({ page, id }, which) => {
  await until(async () => (await button(id, which)).x > 0, `the ${which} button`, 5000);
  const b = await button(id, which);
  await page.mouse.click(b.x, b.y);
};
const idleOf = async (t, ms) => {                                       // a minute, shortened
  await sw.evaluate(ms => chrome.storage.local.set({ overlayIdle: ms }), ms);
  t.after(() => sw.evaluate(() => chrome.storage.local.remove('overlayIdle')));
  await sleep(150);
};

test('when the user declines the card the rest of the overlay goes after the idle time, not never', async t => {
  await idleOf(t, 1500);
  await A.call('tabs_create', { url: `${base}/login.html?declined` });
  const declined = await tab('login.html?declined');
  const asking = A.call('request_user', { reason: 'Sign in', timeout_s: 20 });
  await press(declined, 'no');
  assert.match(text(await asking), /The user declined/);
  const t0 = Date.now();
  await until(async () => !(await overlayOn(declined.id)), 'the overlay to go after the idle time', 6000);
  assert.ok(Date.now() - t0 < 4500, `it went ${Date.now() - t0} ms after the card did`);
});

test('when the agent had stopped waiting, and the user is told so on the card and closes that, the rest of the overlay goes after the idle time, not never', async t => {
  await idleOf(t, 1500);
  await askWaitOf(t, 0);
  t.after(() => unskip(sw));
  await A.call('tabs_create', { url: `${base}/login.html?stopped` });
  const stopped = await tab('login.html?stopped');
  const asking = A.call('request_user', { reason: 'Sign in', timeout_s: 50 });
  await sleep(600);
  await skip(sw, 16000);                                                // nobody has come for 15 s
  assert.match(text(await asking), /Nobody has come to the tab/);
  await unskip(sw);
  await sleep(2200);                                                    // past the idle time, whose keep-up the card was given when the call ended: it does not take the card down
  assert.deepEqual([await overlayOn(stopped.id), (await button(stopped.id, 'go')).x > 0], [true, true], 'the card is still up');
  await press(stopped, 'go');
  await press(stopped, 'ok');
  await until(async () => !(await overlayOn(stopped.id)), 'the overlay to go after the idle time, once the note was closed', 6000);
  assert.match(text(await A.call('request_user', { user_done: true })), /The user is done/);       // (the agent takes the answer it was not there for)
});
