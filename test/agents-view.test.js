// The side panel's Agents view: cards and tab rows are patched in place (focus, favicons and clicks survive an
// update), Pause/Resume says what it is doing, long tab lists collapse, and a waiting agent shows on the Agents tab.
import os from 'node:os';
import http from 'node:http';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-agents-view`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch, EXT_ID } = await import('./launch.js');
const { BrowserClient } = await import('../bridge/client.js');

// Pages whose title and favicon (a data: URL, so tab rows get real <img> icons) come from the query string.
const COLORS = ['#E11D48', '#0E9AC8', '#16A34A', '#F25C2A', '#8958FE', '#CA8A04', '#0D9488', '#DB2777'];
const icon = c => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="4" fill="${c}"/></svg>`)}`;
const colorOf = src => /fill="(#[0-9A-Fa-f]{6})"/.exec(decodeURIComponent(src ?? ''))?.[1];

let ctx, srv, base, panel;
const page = (n, color = 4) => `${base}/?n=${encodeURIComponent(n)}&c=${encodeURIComponent(COLORS[color % COLORS.length])}`;
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const tabIds = t => t.split('\n').map(l => Number(/tabId=(\d+)/.exec(l)?.[1]));
const card = label => panel.locator('.sess', { hasText: label });
const titles = c => c.locator('.tab .title').allInnerTexts();
const actions = async c => Number(/(\d+) actions?/.exec(await c.locator('.meta').innerText())?.[1]);
async function until(fn, what, ms = 8000) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`);
    await new Promise(r => setTimeout(r, 50));
  }
}
// A cheap agent call that changes the status (one more action), then wait until the card shows it.
async function bump(client, c) {
  const n = await actions(c);
  await client.call('tabs_context');
  await until(async () => (await actions(c)) > n, 'the card to show the new action');
}

before(async () => {
  srv = http.createServer((req, res) => {
    const q = new URL(req.url, 'http://x').searchParams;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><title>${q.get('n')}</title><link rel="icon" href="${icon(q.get('c') || COLORS[4])}"><p>${q.get('n')}</p>`);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
  ({ ctx } = await launch({ scHome: SC_HOME, profile: '.profiles/agents-view' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await new Promise(r => setTimeout(r, 100));
  panel = await ctx.newPage();                 // opened before any session, so no agent adopts it
  panel.setDefaultTimeout(8000);
  // Test knob: make the service worker answer a pause request late (delay, ms) or never (drop), so the in-between state can be seen.
  await panel.addInitScript(() => {
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = (...a) => {
      const k = a[0]?.sc === 'session-pause' && window.__pause;
      if (k?.drop) return Promise.resolve(true);
      if (k?.delay) return new Promise(r => setTimeout(r, k.delay)).then(() => send(...a));
      return send(...a);
    };
  });
  await panel.setViewportSize({ width: 360, height: 720 });
  await panel.goto(`chrome-extension://${EXT_ID}/sidepanel.html`);
});
after(async () => { await ctx?.close(); srv?.close(); });

test('an update patches the card and its rows in place: same nodes, only changed values written, favicons not reloaded', async () => {
  const S = new BrowserClient('Patcher');
  try {
    await S.call('navigate', { url: page('One', 0), task: 'patching' });
    await S.call('tabs_create', { url: page('Two', 1) });
    await S.call('tabs_create', { url: page('Three', 2) });
    const c = card('Patcher');
    await until(async () => (await c.locator('.tab img.ico').count()) === 3 && !(await c.locator('.spin').count()), 'three favicons');

    // Keep the live nodes and record every write under #sessions.
    await panel.evaluate(() => {
      const root = document.getElementById('sessions');
      const c = [...root.querySelectorAll('.sess')].find(x => x.textContent.includes('Patcher'));
      const k = window.__kept = { card: c, tabs: c.querySelector('.tabs'), rows: [...c.querySelectorAll('.tab')], imgs: [...c.querySelectorAll('img.ico')], pause: c.querySelector('.pause') };
      const elOf = n => n.nodeType === 1 ? n : n.parentElement;
      window.__muts = [];
      new MutationObserver(ms => {
        for (const m of ms) {
          const e = elOf(m.target);
          window.__muts.push({
            type: m.type, attr: m.attributeName, imgIndex: k.imgs.indexOf(m.target),
            where: `${m.target.nodeType === 3 ? '#text in ' : ''}${e.tagName.toLowerCase()}.${e.className}`,
            inMeta: !!e.closest('.meta'), inTabs: !!e.closest('.tabs'), inBadge: !!e.closest('.badge'),
            cardClass: m.target === k.card && m.attributeName === 'class',
            structural: m.type === 'childList' && m.target.nodeType === 1 && m.target.matches('#sessions, article, .head, .row, ul, li, .tab'),
          });
        }
      }).observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
    });
    const snapshot = () => panel.evaluate(async () => {
      await new Promise(r => setTimeout(r, 50));       // observer callbacks run as microtasks
      const k = window.__kept;
      const mine = [...document.querySelectorAll('.sess')].find(x => x.textContent.includes('Patcher'));
      return {
        same: {
          card: mine === k.card, tabs: mine.querySelector('.tabs') === k.tabs, pause: mine.querySelector('.pause') === k.pause,
          rows: k.rows.map((r, i) => r === mine.querySelectorAll('.tab')[i]), imgs: k.imgs.map((r, i) => r === mine.querySelectorAll('img.ico')[i]),
        },
        muts: window.__muts,
      };
    });

    // 1. The agent does something harmless: only the action count (and the age) change, so only they may be written.
    await bump(S, c);
    let { same, muts } = await snapshot();
    assert.deepEqual(same, { card: true, tabs: true, pause: true, rows: [true, true, true], imgs: [true, true, true] });
    assert.ok(muts.length > 0, 'the new count was written');
    assert.deepEqual(muts.filter(m => m.inTabs || m.structural || m.attr === 'src'), [], 'tab rows, favicons and the card structure are left alone');
    assert.deepEqual(muts.filter(m => !m.inMeta && !m.inBadge && !m.cardClass), [], 'nothing but the count, the age and (if it flipped) the state is written');

    // 2. One tab navigates: only its row changes, the other favicons are never touched.
    await panel.evaluate(() => { window.__muts.length = 0; });
    const ids = tabIds(text(await S.call('tabs_context')));
    await S.call('navigate', { tabId: ids[1], url: page('Two again', 5) });
    await until(async () => (await titles(c)).join('|') === 'One|Two again|Three', 'the navigated tab to show its new title');
    await until(async () => colorOf(await c.locator('.tab img.ico').nth(1).getAttribute('src')) === COLORS[5], 'the new favicon');
    ({ same, muts } = await snapshot());
    assert.deepEqual(same.rows, [true, true, true], 'rows are kept, not rebuilt');
    assert.deepEqual([same.imgs[0], same.imgs[2]], [true, true], 'the other favicons are the same <img> elements');
    assert.deepEqual(muts.filter(m => m.imgIndex === 0 || m.imgIndex === 2), [], 'and were not written to');
  } finally { S.close(); }
});

test('keyboard focus survives updates on Pause, Go to tab and tab-row buttons', async () => {
  const S = new BrowserClient('Focuser');
  try {
    await S.call('navigate', { url: page('Focus one', 0) });
    await S.call('tabs_create', { url: page('Focus two', 1) });
    const c = card('Focuser');
    await c.locator('.tab').nth(1).waitFor();
    const keepsFocus = async button => { await button.focus(); await bump(S, c); return button.evaluate(el => el === document.activeElement); };
    assert.ok(await keepsFocus(c.locator('button.pause')), 'Pause keeps focus');
    assert.ok(await keepsFocus(c.locator('.tab').nth(1)), 'a tab row keeps focus');

    const pending = S.call('request_user', { reason: 'Sign in to the test site', timeout_s: 30 });
    const go = c.locator('button', { hasText: 'Go to tab' });
    await go.waitFor();
    assert.ok(await keepsFocus(go), 'Go to tab keeps focus');
    assert.ok(await keepsFocus(c.locator('button.pause')), 'Pause keeps focus while the agent waits too');

    // Things next to the focused button come and go without moving it: Go to tab leaves the row, another tab's row is removed.
    await c.locator('button.pause').focus();
    await S.call('request_user', { user_done: true });
    await pending;
    await until(async () => !(await go.count()), 'Go to tab to leave the card');
    assert.ok(await c.locator('button.pause').evaluate(el => el === document.activeElement), 'Pause keeps focus when Go to tab goes away');
    await c.locator('.tab').nth(1).focus();
    await S.call('tabs_close', { tabId: tabIds(text(await S.call('tabs_context')))[0] });
    await until(async () => (await titles(c)).join() === 'Focus two', 'the first row to go');
    assert.ok(await c.locator('.tab').evaluate(el => el === document.activeElement), 'a row keeps focus when another row is removed');
  } finally { S.close(); }
});

test('Pause and Resume read Pausing… / Resuming… and stay disabled until the new state shows, or 2 s pass', async () => {
  const S = new BrowserClient('Pauser');
  const knob = v => panel.evaluate(v => { window.__pause = v; }, v);
  try {
    await S.call('navigate', { url: page('Pause me', 3) });
    const c = card('Pauser'), pause = c.locator('button.pause');
    await pause.waitFor();

    // The service worker answers late, so the state in between can be looked at.
    await knob({ delay: 900 });
    await pause.focus();
    await panel.keyboard.press('Enter');
    assert.equal(await pause.innerText(), 'Pausing…');
    assert.ok(await pause.isDisabled(), 'disabled while pausing');
    await until(async () => (await pause.innerText()) === 'Resume' && !(await pause.isDisabled()), 'Resume to be enabled');
    assert.equal(await c.locator('.badge').innerText(), 'Paused');
    assert.ok(await pause.evaluate(el => el === document.activeElement), 'keyboard focus is back on the button');
    assert.ok(await pause.evaluate(el => el.matches(':focus-visible')), 'and so is its focus ring, for a keyboard user');

    await panel.keyboard.press('Enter');
    assert.equal(await pause.innerText(), 'Resuming…');
    assert.ok(await pause.isDisabled(), 'disabled while resuming');
    await until(async () => (await pause.innerText()) === 'Pause' && !(await pause.isDisabled()), 'Pause to be enabled');
    assert.equal(await c.locator('.badge').innerText(), 'Idle');
    await S.call('read_page', {});                                   // the agent can work again

    // The pause request is lost: after 2 s the button is back, showing the state that is real.
    await knob({ drop: true });
    const t0 = Date.now();
    await pause.evaluate(el => el.blur());                           // now a mouse user
    await pause.click();
    assert.equal(await pause.innerText(), 'Pausing…');
    assert.ok(await pause.isDisabled());
    await until(async () => !(await pause.isDisabled()), 'the button to come back', 5000);
    const ms = Date.now() - t0;
    assert.ok(ms >= 1800 && ms < 4000, `re-enabled after ${ms} ms`);
    assert.ok(await pause.evaluate(el => !el.matches(':focus-visible')), 'a mouse user is not handed a focus ring');
    assert.equal(await pause.innerText(), 'Pause');
    assert.equal(await c.locator('.badge').innerText(), 'Idle');
  } finally { await knob(null); S.close(); }
});

test('more than five tabs: the current tab and the four most recent others, Show N more / Show fewer, remembered per session', async () => {
  const S = new BrowserClient('Collapser'), T = new BrowserClient('Tidy');
  try {
    await S.call('navigate', { url: page('T1', 0) });
    for (let i = 2; i <= 8; i++) await S.call('tabs_create', { url: page(`T${i}`, i - 1) });
    const c = card('Collapser'), more = c.locator('button.more');
    await until(async () => (await titles(c)).join() === 'T4,T5,T6,T7,T8', 'five rows: the newest tab (current) and the four before it');
    assert.equal(await more.innerText(), 'Show 3 more');
    assert.equal(await c.locator('.tab.current .title').innerText(), 'T8');

    await more.click();
    assert.deepEqual(await titles(c), ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8']);
    assert.equal(await more.innerText(), 'Show fewer');
    assert.ok(await more.evaluate(el => el === document.activeElement), 'the toggle keeps focus');

    // The choice is kept while the status keeps changing, and is per session: another card starts collapsed.
    await bump(S, c);
    assert.equal((await titles(c)).length, 8);
    await T.call('navigate', { url: page('U1', 0) });
    for (let i = 2; i <= 6; i++) await T.call('tabs_create', { url: page(`U${i}`, i) });
    const tidy = card('Tidy');
    await until(async () => (await titles(tidy)).join() === 'U2,U3,U4,U5,U6', 'the second session to start collapsed');
    assert.equal(await tidy.locator('button.more').innerText(), 'Show 1 more');
    assert.equal((await titles(c)).length, 8, 'expanding is per session');
    await tidy.locator('button.more').click();
    assert.equal((await titles(tidy)).length, 6);

    // An older tab is current: it stays in the short list, with the four most recent others.
    const ids = tabIds(text(await S.call('tabs_context')));
    await S.call('read_page', { tabId: ids[1] });
    await until(async () => (await c.locator('.tab.current .title').innerText()) === 'T2', 'T2 to be current');
    await more.click();
    await until(async () => (await titles(c)).length === 5, 'the list to collapse');
    assert.deepEqual(await titles(c), ['T2', 'T5', 'T6', 'T7', 'T8']);
    assert.equal(await more.innerText(), 'Show 3 more');

    // Five tabs or fewer: no toggle, every row.
    for (const id of [ids[0], ids[2], ids[3]]) await S.call('tabs_close', { tabId: id });
    await until(async () => (await titles(c)).join() === 'T2,T5,T6,T7,T8' && !(await more.count()), 'five tabs, no toggle');
    await S.call('tabs_close', { tabId: ids[4] });
    await until(async () => (await titles(c)).length === 4, 'four tabs');
    assert.equal(await more.count(), 0);
  } finally { S.close(); T.close(); }
});

test('rows and cards that disappear are removed', async () => {
  const S = new BrowserClient('Leaver');
  try {
    await S.call('navigate', { url: page('Stay', 0) });
    await S.call('tabs_create', { url: page('Go', 1) });
    const c = card('Leaver');
    await until(async () => (await titles(c)).join() === 'Stay,Go', 'both rows');
    await S.call('tabs_close', { tabId: tabIds(text(await S.call('tabs_context')))[1] });
    await until(async () => (await titles(c)).join() === 'Stay', 'the closed tab to leave the card');
  } finally { S.close(); }
  await until(async () => !(await card('Leaver').count()), 'the finished session to leave the list');
});

test('Close tabs closes what the agent opened and the user has not been to, leaves the rest ungrouped, and the agent goes on', async () => {
  const S = new BrowserClient('Closer');
  try {
    await S.call('navigate', { url: page('One', 0), task: 'closing' });
    await S.call('tabs_create', { url: page('Two', 1) });
    await S.call('tabs_create', { url: page('Three', 2) });
    const [one, two, three] = tabIds(text(await S.call('tabs_context')));
    const c = card('Closer');
    await until(async () => (await titles(c)).length === 3, 'three rows');
    await panel.evaluate(id => chrome.tabs.update(id, { active: true }), three);       // the user goes to the third tab, and back
    await panel.bringToFront();
    const groupOf = id => panel.evaluate(i => chrome.tabs.get(i).then(t => t.groupId, () => null), id);       // null once the tab is gone
    const button = c.getByRole('button', { name: 'Close tabs' });
    assert.deepEqual(await button.evaluate(b => [getComputedStyle(b).borderRadius, b.classList.contains('primary')]), ['8px', false], 'a secondary button, radius 8, like Pause');
    await button.click();
    await until(async () => (await groupOf(one)) === null && (await groupOf(two)) === null, 'the two tabs the user has not been to to close');
    await until(async () => (await groupOf(three)) === -1, 'the tab the user went to to be ungrouped, and still open');
    await until(async () => !(await card('Closer').count()), 'the card to go: the agent has no tabs now');
    await S.call('navigate', { url: page('Again', 3) });                              // the session was not ended: its next call opens a tab and a group again
    await card('Closer').waitFor();
    assert.deepEqual(await titles(card('Closer')), ['Again']);
    await panel.evaluate(id => chrome.tabs.remove(id), three);
  } finally { S.close(); }
});

test('a waiting agent puts a pulsing dot on the Agents tab while the Ask view is showing', async () => {
  const S = new BrowserClient('Needy');
  const dot = panel.locator('#viewAgents .need');
  try {
    await S.call('navigate', { url: page('Needs you', 2) });
    assert.equal(await dot.isVisible(), false, 'nothing is waiting yet');
    const pending = S.call('request_user', { reason: 'Sign in to the test site', timeout_s: 30 });
    await panel.locator('.sess.waiting', { hasText: 'Needy' }).waitFor();
    assert.equal(await dot.isVisible(), false, 'the Agents view is showing: its card already says so');

    await panel.click('#viewAsk');
    await dot.waitFor({ state: 'visible' });
    assert.match(await dot.getAttribute('aria-label'), /agent needs you/i);
    assert.match(await dot.getAttribute('title'), /agent needs you/i);
    assert.match(await panel.locator('#viewAgents').ariaSnapshot(), /needs you/i, 'it is part of the tab\'s accessible name');
    assert.notEqual(await dot.evaluate(e => getComputedStyle(e).animationName), 'none', 'pulsing');

    await panel.click('#viewAgents');
    await dot.waitFor({ state: 'hidden' });
    await panel.click('#viewAsk');
    await dot.waitFor({ state: 'visible' });

    // Switching with the arrow keys (the tabs are a roving-tabindex tablist) moves the dot the same way.
    await panel.focus('#viewAsk');
    await panel.keyboard.press('ArrowLeft');
    assert.equal(await panel.getAttribute('#viewAgents', 'aria-selected'), 'true');
    await dot.waitFor({ state: 'hidden' });
    await panel.keyboard.press('ArrowRight');
    assert.equal(await panel.getAttribute('#viewAsk', 'aria-selected'), 'true');
    await dot.waitFor({ state: 'visible' });

    await S.call('request_user', { user_done: true });
    await pending;
    await dot.waitFor({ state: 'hidden' });                      // nobody is waiting any more
  } finally { await panel.click('#viewAgents'); S.close(); }
});

// A status can carry a tab without a URL; its row must not print "undefined". The status the panel receives is canned here:
// the panel takes it from a port named "status", so that port is replaced by one that delivers it.
test('a current tab without a URL has the tooltip "Current tab: ", not "Current tab: undefined"', async () => {
  const status = {
    connected: true, agents: ['Claude Code'],
    sessions: [{
      id: 's1', label: 'Claude Code', title: 'Claude Code', color: '#8958FE', state: 'idle', actions: 1, via: 'mcp',
      tabs: [{ id: 1, windowId: 1, title: 'Blank', current: true }, { id: 2, windowId: 1, title: 'Another', current: false }],
    }],
  };
  const p = await ctx.newPage();
  try {
    await p.addInitScript(canned => {
      const connect = chrome.runtime.connect.bind(chrome.runtime);
      chrome.runtime.connect = (...a) => a[0]?.name !== 'status' ? connect(...a) : {
        onMessage: { addListener: f => setTimeout(() => f(canned)) }, onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {},
      };
    }, status);
    await p.goto(`chrome-extension://${EXT_ID}/sidepanel.html`);
    await p.locator('.sess .tab').first().waitFor({ timeout: 8000 });
    assert.equal(await p.locator('.sess .tab.current').getAttribute('title'), 'Current tab: ');
    assert.equal(await p.locator('.sess .tab:not(.current)').getAttribute('title'), '');
  } finally { await p.close(); }
});
