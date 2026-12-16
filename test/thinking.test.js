import os from 'node:os';
// A slow model thinks for 10-30 s between two calls. The pill, outline and cursor used to go 4 s after each action, so the user saw control lost
// in the middle of a task. Now they stay up between calls, in a calm state (the dot a ring, the outline and cursor softer, the label saying that the pill waits
// for the agent), and go only when no call of the session comes for a minute (shortened here: the worker takes `overlayIdle`, in ms, from storage), when the
// agent lets go of the tab, or when the user pauses (the pause is what the pill says then). A call on any tab starts that minute again in all of the session's tabs that
// show its overlay, but the pill and the cursor are in one of them only, the tab its latest call acted on: the others it used keep the outline.
import { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parts, suffix } from './part.js';

const test = parts(2);                                                  // (a minute of waiting: under `npm test` thinking.2.test.js runs every other test of this file, in a browser of its own)
const SC_HOME = `${os.tmpdir()}/sc-thinking${suffix}`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch, EXT_ID } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, sw, srv, base, A, ext;
const clients = [];
const agent = name => { const c = new BrowserClient(name); clients.push(c); return c; };
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(probe, what, ms = 6000) {
  const t0 = Date.now();
  for (;;) {
    const v = await probe();
    if (v) return v;
    if (Date.now() - t0 > ms) assert.fail(`${what}: not there after ${ms} ms`);
    await sleep(50);
  }
}

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: `.profiles/thinking${suffix}` }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
  A = agent('thinker');
  ext = await ctx.newPage();
  await ext.goto(`chrome-extension://${EXT_ID}/welcome.html`);          // any extension page can speak for the side panel
});
after(async () => { for (const c of clients) c.close(); await ctx?.close(); srv?.close(); });

// The idle time the worker gives the page; no argument: the default (a minute).
const idle = async ms => { await sw.evaluate(ms => ms ? chrome.storage.local.set({ overlayIdle: ms }) : chrome.storage.local.remove('overlayIdle'), ms); await sleep(150); };
const pageOf = part => ctx.pages().find(p => p.url().includes(part));
const tabOf = page => sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, page.url());
// The overlay is in a closed shadow root, which the extension's own script world can see into: what it shows in the tab of `page`.
async function look(page) {
  const id = await tabOf(page);
  const [{ result }] = await sw.evaluate(id => chrome.scripting.executeScript({ target: { tabId: id }, func: () => {
    for (const host of document.documentElement.children) {
      const sh = chrome.dom.openOrClosedShadowRoot(host), root = sh?.querySelector('.root');
      if (!root) continue;
      const css = (sel, prop) => getComputedStyle(sh.querySelector(sel))[prop];
      const pz = sh.querySelector('.pz').getBoundingClientRect();
      return { classes: [...root.classList], pill: sh.querySelector('.txt').textContent, pillShown: +css('.pill', 'opacity'), cursor: +css('.cur', 'opacity'), ring: +css('.ring', 'opacity'),
        outline: { width: css('.ring', 'borderTopWidth'), style: css('.ring', 'borderTopStyle'), color: css('.ring', 'borderTopColor') },
        dot: css('.pill .dot', 'backgroundColor'), dotRing: { width: css('.pill .dot', 'borderTopWidth'), style: css('.pill .dot', 'borderTopStyle'), color: css('.pill .dot', 'borderTopColor') }, dotShadow: css('.pill .dot', 'boxShadow'), dotBox: [sh.querySelector('.pill .dot').offsetWidth, sh.querySelector('.pill .dot').offsetHeight], pause: { label: sh.querySelector('.pz').textContent, pointer: css('.pz', 'pointerEvents'), visibility: css('.pz', 'visibility'), x: pz.left + pz.width / 2, y: pz.top + pz.height / 2 } };
    }
  } }), id);
  return result;
}
const up = async page => (await look(page))?.classes.includes('on');
const inOverlay = async (page, fn, ...args) => {
  const id = await tabOf(page);
  const [{ result }] = await sw.evaluate(`chrome.scripting.executeScript({ target: { tabId: ${id} }, args: ${JSON.stringify(args)}, func: async (...a) => {
    for (const host of document.documentElement.children) { const sh = chrome.dom.openOrClosedShadowRoot(host); if (sh?.querySelector('.root')) return (${fn.toString()})(sh, ...a); }
  } })`);
  return result;
};
// Every text the pill shows from now on, in order (an observer in the page's extension world, so that nothing that is on it for a moment is missed).
const watchPill = page => inOverlay(page, sh => {
  const txt = sh.querySelector('.txt');
  window.__pills = [txt.textContent];
  new MutationObserver(() => window.__pills.push(txt.textContent)).observe(txt, { childList: true, characterData: true, subtree: true });
});
const pills = page => inOverlay(page, () => window.__pills);
const WAITS = 'Waiting for the agent';
// The page answers the lookup of the element of a call (a click, form_input) late: the call is in flight, and has put nothing up, for `ms`.
const holdLookups = ms => sw.evaluate(ms => {
  globalThis.realRun = chrome.scripting.executeScript.bind(chrome.scripting);
  chrome.scripting.executeScript = async opts => { if (opts.args?.[0] === 'locate') await new Promise(r => setTimeout(r, ms)); return globalThis.realRun(opts); };
}, ms);
const releaseLookups = () => sw.evaluate(() => { chrome.scripting.executeScript = globalThis.realRun; });
// The extension asks of the worker what the side panel's buttons do: the Close tabs button of the card of the agent named `label`.
const closeTabs = label => ext.evaluate(async label => {
  const status = await chrome.runtime.sendMessage({ sc: 'bridge' });
  return chrome.runtime.sendMessage({ sc: 'session-close', id: status.sessions.find(s => s.label === label)?.id });
}, label);
// The Pause button of the card of the agent named `label` in the side panel.
const pauseOf = (label, pause) => ext.evaluate(async ({ label, pause }) => {
  const status = await chrome.runtime.sendMessage({ sc: 'bridge' });
  return chrome.runtime.sendMessage({ sc: 'session-pause', id: status.sessions.find(s => s.label === label)?.id, pause });
}, { label, pause });
// An agent with two tabs of its own (the second is not acted on yet), and the pages of them.
async function twoTabs(name, first = 'form.html', second = 'list.html') {
  const c = agent(name);
  await c.call('navigate', { url: `${base}/${first}?${name}one` });
  await c.call('tabs_create', { url: `${base}/${second}?${name}two` });
  await until(() => pageOf(`${second}?${name}two`), 'the second tab to load');
  const [one, two] = [`${first}?${name}one`, `${second}?${name}two`].map(pageOf);
  return { c, one, two, ids: { one: await tabOf(one), two: await tabOf(two) } };
}
// What a tab of the agent shows once its calm state has settled (the outline and the cursor wait a second, then fade): the pill and the cursor, or the outline only.
const calmAs = (page, front) => until(async () => {
  const l = await look(page);
  const ok = l && l.classes.includes('on') && l.classes.includes('think') && l.classes.includes('aside') === !front && l.ring > 0.3 && l.ring < 0.9
    && (front ? l.pillShown === 1 && l.cursor > 0.3 && l.pill === WAITS : l.pillShown === 0 && l.cursor === 0);
  return ok && l;
}, `${page.url()} to show ${front ? 'the pill and the cursor' : 'only the outline'}`);

test('the pill, outline and cursor stay up past the 4 s they used to go after, calm, the pill saying that it waits for the agent, and the Pause button can be pressed', async () => {
  await idle();
  await A.call('navigate', { url: `${base}/form.html?stay` });
  const page = pageOf('form.html?stay');
  const first = await until(async () => { const l = await look(page); return l?.classes.includes('think') && l; }, 'the overlay to settle into the calm state');
  assert.ok(first.classes.includes('on'));
  await sleep(4600);
  const later = await look(page);
  assert.deepEqual([later.classes.includes('on'), later.classes.includes('think')], [true, true], later.classes.join(' '));
  assert.equal(later.pill, WAITS, 'a second after it, the pill does not go on saying what it did: it waits for the agent');
  assert.ok(later.cursor > 0.3 && later.cursor < 0.9, `the cursor is softer, not gone: ${later.cursor}`);
  assert.ok(later.ring > 0.3 && later.ring < 0.9, `so is the outline: ${later.ring}`);
  assert.equal(later.dot, 'rgba(0, 0, 0, 0)', 'the dot is a ring: not filled');
  assert.deepEqual([later.dotRing.width, later.dotRing.style, later.dotShadow], ['2px', 'solid', 'none'], 'its ring is a border (the style has no coloured or glowing shadow)');
  assert.notEqual(later.dotRing.color, 'rgba(0, 0, 0, 0)', 'in the agent colour');
  assert.deepEqual(later.dotBox, [8, 8], 'and the dot is the size it was');
  assert.deepEqual([later.pause.label, later.pause.pointer], ['Pause', 'auto'], 'the user can pause the agent while it thinks');
});

test('it goes when no call has come for the idle time, and the next call brings it back', async () => {
  await idle(1500);
  await A.call('navigate', { url: `${base}/form.html?idle` });
  const page = pageOf('form.html?idle');
  const last = Date.now();
  assert.equal(await up(page), true);
  await until(async () => !(await up(page)), 'the overlay to go', 6000);
  const s = Date.now() - last;
  assert.ok(s >= 1200 && s < 3000, `it went ${s} ms after the last call, for an idle time of 1500`);
  await A.call('computer', { action: 'scroll', scroll_direction: 'down' });
  assert.equal(await up(page), true, 'the next call brings it back');
});

test('every call starts the idle time again, a screenshot too (it shows no action, but it is a call)', async () => {
  await idle(2000);
  await A.call('navigate', { url: `${base}/form.html?restart` });
  const page = pageOf('form.html?restart');
  await sleep(1300);
  await A.call('computer', { action: 'screenshot' });
  await sleep(1000);                                                    // 2.3 s and more after the navigation, whose time was up at 2: the screenshot's is not
  assert.equal(await up(page), true, 'the screenshot started the time again');
  await until(async () => !(await up(page)), 'the overlay to go', 6000);
});

test('a call on any tab of the session starts the idle time again in every tab that shows its overlay, whether the call worked or not; a tab that shows none is left alone', async () => {
  await idle(2500);
  const B = agent('twotabs');
  await B.call('navigate', { url: `${base}/form.html?one` });
  await B.call('tabs_create', { url: `${base}/list.html?two` });
  await B.call('tabs_create', { url: `${base}/list.html?three` });
  await until(() => pageOf('list.html?two') && pageOf('list.html?three'), 'the new tabs to load');
  const [one, two, three] = ['form.html?one', 'list.html?two', 'list.html?three'].map(pageOf);
  const ids = { two: await tabOf(two), three: await tabOf(three) };
  await B.call('get_page_text', { tabId: ids.two });                    // an action in the second tab: its overlay is up too (the third has had none)
  await sleep(1500);
  await B.call('tabs_context', {});                                     // a call that is on no tab at all
  await sleep(1500);                                                    // 3 s after the first tab's last action of its own, whose time was up at 2.5
  assert.deepEqual([await up(one), await up(two)], [true, true], 'a call that is on no tab keeps the overlay in both');
  await assert.rejects(B.call('computer', { action: 'left_click', ref: 'ref_9999', tabId: ids.two }), /stale or not found/);
  const last = Date.now(), gone = {};
  await sleep(1800);                                                    // 3.3 s after the call before it, whose time was up at 2.5
  assert.deepEqual([await up(one), await up(two)], [true, true], 'so does a call that failed');
  await until(async () => {
    for (const [k, page] of Object.entries({ one, two })) if (!gone[k] && !(await up(page))) gone[k] = Date.now();
    return gone.one && gone.two;
  }, 'both overlays to go', 8000);
  assert.ok(gone.one - last >= 2000 && gone.two - last >= 2000 && gone.one - last < 4500, `they went ${gone.one - last} and ${gone.two - last} ms after the last call`);
  assert.ok(Math.abs(gone.one - gone.two) < 800, 'together');
  const injected = await sw.evaluate(id => chrome.scripting.executeScript({ target: { tabId: id }, func: () => !!window.__sc }).then(r => r[0].result), ids.three);
  assert.equal(injected, false, 'the tab that never showed an overlay was not given a script to keep one up');
});

// The pill says where the agent is: the user looks for it to see which tab it works in. A session that used two tabs has it in one, the tab its latest call acted on (with
// the cursor), and the tab it used before keeps the outline in the agent's colour, until the idle time (or the end of the session) takes that down too.
test('of the tabs of a session the pill and the cursor are in the one its latest call acted on, the other it used keeps only the outline, and they move with the agent to the next tab', async () => {
  await idle();                                                         // a minute: nothing here may go meanwhile
  const { c, one, two, ids } = await twoTabs('mover');
  await c.call('get_page_text', { tabId: ids.two });                    // its latest call acted on the second tab
  const [here, aside] = [await calmAs(two, true), await calmAs(one, false)];
  assert.deepEqual([here.pause.label, here.pause.pointer, here.pause.visibility], ['Pause', 'auto', 'visible'], 'the user pauses the agent from the pill where it works');
  assert.deepEqual([aside.pause.pointer, aside.pause.visibility], ['none', 'hidden'], 'the tab with only the outline has no Pause button to press');
  assert.deepEqual([aside.outline.width, aside.outline.style], ['4px', 'solid'], 'the same solid line');
  assert.notEqual(aside.outline.color, 'rgba(0, 0, 0, 0)');
  assert.equal(aside.outline.color, here.outline.color, 'in the colour of the agent');
  // The pill goes to the first tab when the agent does, as its call begins there, not when it ends.
  let over = false;
  const working = c.call('computer', { action: 'wait', duration: 2, tabId: ids.one }).finally(() => { over = true; });
  await until(async () => (await look(two))?.classes.includes('aside'), 'the second tab to lose its pill as the call on the first begins', 1500);
  assert.equal(over, false, 'while the call is running');
  const acting = await look(one);
  assert.deepEqual([acting.classes.includes('think'), acting.classes.includes('aside'), acting.pill], [false, false, 'Waiting'], 'the first tab shows the agent at work');
  await working;
  await calmAs(one, true);
  await calmAs(two, false);
  await c.call('get_page_text', { tabId: ids.two });                    // and back
  await calmAs(two, true);
  await calmAs(one, false);
});

test('a paused session has its paused pill in the tab where the agent works, and in no other; the Resume leaves the outline of the other tab to the idle time', async () => {
  await idle();
  const { c, one, two, ids } = await twoTabs('pauser');
  await c.call('get_page_text', { tabId: ids.two });
  const calm = await calmAs(two, true);
  await calmAs(one, false);
  await two.mouse.click(calm.pause.x, calm.pause.y);                    // the user presses Pause on the pill
  const paused = await until(async () => { const l = await look(two); return l.pause.label === 'Resume' && l; }, 'the pill to say Resume');
  assert.deepEqual([paused.classes.includes('on'), paused.classes.includes('think'), paused.pillShown], [true, false, 1]);
  assert.match(paused.pill, /is paused$/);
  const other = await look(one);
  assert.deepEqual([other.pause.label, other.classes.includes('aside'), other.pillShown, other.pause.pointer], ['Pause', true, 0, 'none'], 'the other tab is not told: it shows the outline only');
  await assert.rejects(c.call('get_page_text', { tabId: ids.one }), /paused/);
  await pauseOf('pauser', false);                                       // Resume, from the side panel this time
  await until(async () => (await look(two)).pause.label === 'Pause', 'the pill to say Pause again');
  await until(async () => !(await up(two)), 'the paused pill to go by itself 3 s after the Resume', 5000);
  assert.deepEqual([await up(one), (await look(one)).classes.includes('aside')], [true, true], 'the Resume has nothing to say to the other tab: its outline stays');
  assert.match(text(await c.call('get_page_text', { tabId: ids.one })), /./, 'the agent can go on');
  await calmAs(one, true);
  assert.equal(await up(two), false, 'the tab it left has nothing of the overlay now: the pause had taken the pill down');
});

test('a card for the user stays in the tab it asks about, with the pill, while the other tab keeps only the outline; once answered, that tab is where the agent works', async () => {
  await idle();
  const { c, one, two, ids } = await twoTabs('asker', 'login.html');
  await c.call('get_page_text', { tabId: ids.two });                    // the agent works in the second tab, then asks about the first
  await calmAs(two, true);
  assert.match(text(await c.call('request_user', { reason: 'Sign in', tabId: ids.one, timeout_s: 1 })), /Still waiting for the user/);
  const card = await until(async () => { const l = await look(one); return l?.classes.includes('waiting') && l; }, 'the card to be up');
  assert.deepEqual([card.pill, card.pillShown, card.classes.includes('aside')], ['Waiting for you: Sign in', 1, false]);
  await calmAs(two, false);                                             // the pill is where the card is
  const no = await inOverlay(one, () => window.__sc.overlay.askRect('no'));
  await one.mouse.click(no.x, no.y);                                    // the user declines
  assert.match(text(await c.call('request_user', { tabId: ids.one, timeout_s: 1 })), /The user declined/);
  await calmAs(one, true);
  await calmAs(two, false);
});

test('a late answer to an earlier keep-up does not make the session forget a tab that a later call has shown the overlay in', async () => {
  await idle(1500);
  const C = agent('latecomer');
  await C.call('navigate', { url: `${base}/form.html?late` });
  const page = pageOf('form.html?late');
  // The page answers the next keep-up late, and says that no overlay is up (as a page does that is just changing): by the time it comes, it is about the page as it was.
  await sw.evaluate(() => {
    globalThis.realRun = chrome.scripting.executeScript.bind(chrome.scripting);
    let held = 1;
    chrome.scripting.executeScript = async opts => {
      if (opts.args?.[0] === 'overlay.rest' && held-- > 0) { await new Promise(r => setTimeout(r, 600)); return [{ result: { ok: true, value: false } }]; }
      return globalThis.realRun(opts);
    };
  });
  try {
    await C.call('get_page_text', {});                                  // its keep-up is the one that is held ...
    await C.call('computer', { action: 'wait', duration: 1.2 });        // ... while the next call has put the overlay up, and is still working when the answer comes
  } finally {
    await sw.evaluate(() => { chrome.scripting.executeScript = globalThis.realRun; });
  }
  await until(async () => !(await up(page)), 'the overlay to go after the idle time, as one that was kept up does', 5000);
});

test('a call ends the calm state at once; a card that waits for the user and a pause are not taken down by the idle time', async () => {
  await idle();
  await A.call('navigate', { url: `${base}/form.html?states` });
  const page = pageOf('form.html?states');
  const classes = () => inOverlay(page, sh => [...sh.querySelector('.root').classList]);
  await inOverlay(page, () => window.__sc.overlay.rest(400));
  assert.ok((await classes()).includes('think'));
  await inOverlay(page, () => window.__sc.overlay.show('Agent'));
  await sleep(700);
  let c = await classes();
  assert.deepEqual([c.includes('on'), c.includes('think')], [true, false], 'show() took the calm state and its timer off');
  assert.deepEqual(await look(page).then(l => [l.dot !== 'rgba(0, 0, 0, 0)', l.dotRing.color, l.dotBox]), [true, 'rgba(0, 0, 0, 0)', [8, 8]], 'and the dot is solid again, the same size');
  await inOverlay(page, () => { window.__sc.overlay.ask('Agent', 'Sign in', '#8958FE'); window.__sc.overlay.rest(300); });
  await sleep(600);
  c = await classes();
  assert.deepEqual([c.includes('on'), c.includes('waiting'), c.includes('think')], [true, true, false], 'a card that waits for the user stays as it is');
  await inOverlay(page, () => { window.__sc.overlay.clearAsk(); window.__sc.overlay.paused(true, 'Agent'); window.__sc.overlay.rest(300); });
  await sleep(600);
  c = await classes();
  assert.deepEqual([c.includes('on'), c.includes('think')], [true, false], 'a paused agent\'s pill stays, with its Resume button');
  await inOverlay(page, () => window.__sc.overlay.hide(true));
});

test('the user pauses while the agent thinks: the pill says so and stays; Resume lets it go', async () => {
  await idle(1500);
  await A.call('navigate', { url: `${base}/login.html?pausing` });
  const page = pageOf('login.html?pausing');
  const calm = await until(async () => { const l = await look(page); return l?.classes.includes('think') && l; }, 'the calm state');
  await page.mouse.click(calm.pause.x, calm.pause.y);
  const paused = await until(async () => { const l = await look(page); return l.pause.label === 'Resume' && l; }, 'the pill to say Resume');
  assert.deepEqual([paused.classes.includes('on'), paused.classes.includes('think')], [true, false]);
  assert.match(paused.pill, /is paused$/);
  await sleep(2500);                                                    // past the idle time
  assert.equal(await up(page), true, 'a paused agent\'s pill is still on screen');
  await page.mouse.click(paused.pause.x, paused.pause.y);
  await until(async () => !(await up(page)), 'the pill to go after the Resume');
  assert.match(text(await A.call('computer', { action: 'scroll', scroll_direction: 'down' })), /Scrolled/, 'the agent was told it can go on');
});

test('when the agent lets go of a tab the overlay goes at once, not after the idle time: Close tabs, tabs_close of a tab the user is on, the end of the session', async () => {
  await idle();                                                         // a minute: nothing here may wait for it
  const calmIn = async url => {
    const page = pageOf(url);
    await until(async () => (await look(page))?.classes.includes('think'), `the calm state in ${url}`);
    return page;
  };
  // Close tabs (the button of the agent's card in the side panel): a tab the agent opened in front is the user's now, and stays
  const B = agent('closer');
  await B.call('navigate', { url: `${base}/form.html?closing`, foreground: true });
  const closing = await calmIn('form.html?closing');
  assert.equal(await closeTabs('closer'), true);
  await until(async () => !(await up(closing)), 'the overlay to go with Close tabs', 3000);
  assert.ok(pageOf('form.html?closing'), 'the tab itself stays');
  // tabs_close of a tab the user is using is a handover: "Kept tab"
  const C = agent('keeper');
  await C.call('navigate', { url: `${base}/form.html?keeping`, foreground: true });
  const keeping = await calmIn('form.html?keeping');
  const id = Number(text(await C.call('tabs_context', {})).match(/tabId=(\d+)/)[1]);
  assert.match(text(await C.call('tabs_close', { tabId: id })), /^Kept tab/);
  await until(async () => !(await up(keeping)), 'the overlay to go with tabs_close', 3000);
  // the end of the session
  const D = agent('leaver');
  await D.call('navigate', { url: `${base}/form.html?leaving`, foreground: true });
  const leaving = await calmIn('form.html?leaving');
  D.close();
  await until(async () => !(await up(leaving)), 'the overlay to go when the session ends', 3000);
  assert.ok(pageOf('form.html?leaving'), 'the tab itself stays');
});

// The pill is on the page for anyone who looks at the screen or records it. It says what the agent is doing, so what it types is on it while it is typed, but never into
// a password field (it says how much instead), and once the agent has gone quiet it says nothing of what it did last (a minute is long for that).
test('the pill does not say what is typed into a password field, and a calm pill says that it waits for the agent, not what it did last', async () => {
  await idle();
  await A.call('navigate', { url: `${base}/login.html?typing` });
  const page = pageOf('login.html?typing');
  const tree = text(await A.call('read_page', {}));
  const field = re => tree.match(re)[1];
  await until(async () => (await look(page))?.classes.includes('think'), 'the calm state');
  await watchPill(page);
  await A.call('computer', { action: 'type', ref: field(/textbox "Email" \[(ref_\d+)\]/), text: 'ada@example.com' });
  await A.call('computer', { action: 'type', ref: field(/textbox "Password" \[(ref_\d+)\]/), text: 'hunter2-my-secret' });
  const said = await pills(page);
  assert.ok(said.includes('Typing “ada@example.com”'), `what goes into an ordinary field is on the pill while it is typed: ${JSON.stringify(said)}`);
  assert.ok(!said.some(t => t.includes('hunter2')), `what goes into a password field never is: ${JSON.stringify(said)}`);
  assert.ok(said.includes('Typing 17 characters'), `it says how much instead: ${JSON.stringify(said)}`);
  await until(async () => (await look(page)).pill === WAITS, 'the calm pill to say that it waits', 4000);
  assert.ok(!(await pills(page)).slice(-1)[0].includes('hunter2'), 'and a calm pill has no word of what was typed');
});

test('the calm pill changes its label a second after the last call, not at once: calls that follow each other do not make it flash', async () => {
  await idle();
  await A.call('navigate', { url: `${base}/form.html?grace` });
  const page = pageOf('form.html?grace');
  await until(async () => (await look(page))?.classes.includes('think'), 'the calm state');
  await inOverlay(page, () => window.__sc.overlay.begin('Agent', '#8958FE', null, 'Clicking button "Go"'));
  await watchPill(page);                                                // (its first entry is that label)
  await inOverlay(page, () => { const o = window.__sc.overlay; o.rest(60000); setTimeout(() => o.begin('Agent', '#8958FE', null, 'Clicking button "Next"'), 400); });
  await sleep(1700);                                                    // the second call came 0.4 s after the first ended: 1.3 s ago, and the first's second is long past
  assert.deepEqual(await pills(page), ['Clicking button "Go"', 'Clicking button "Next"'], 'a call that follows within the second cancels the change');
  const t0 = Date.now();
  await inOverlay(page, () => window.__sc.overlay.rest(60000));
  await until(async () => (await look(page)).pill === WAITS, 'the label to change', 3000);
  assert.ok(Date.now() - t0 >= 900, `it changed ${Date.now() - t0} ms after the last call`);
});

// A call that is still running when its session ends (or when Close tabs is pressed) goes on for a while after it: it waits for the page, then lists it. What it starts
// after the end must not put the agent's overlay back on a tab that is the user's now (it would stay for the idle time, a minute), and a batch must not go on.
test('a call still running when its session ends, or when Close tabs is pressed, does not put the overlay back on a tab that is the user\'s now', async () => {
  await idle();
  for (const [label, end] of [['ending', F => F.close()], ['closing', () => closeTabs('closing')]]) {
    const F = agent(label);
    await F.call('navigate', { url: `${base}/form.html?${label}`, foreground: true });
    const page = pageOf(`form.html?${label}`);
    const name = text(await F.call('read_page', {})).match(/textbox "Name" \[(ref_\d+)\]/)[1];
    await until(async () => (await look(page))?.classes.includes('think'), `the calm state (${label})`);
    await holdLookups(1500);
    try {
      const running = F.call('form_input', { ref: name, value: 'late' }).catch(() => {});
      await sleep(400);                                                 // in flight: its element is being looked up, and nothing has been put up for it yet
      await end(F);
      await until(async () => !(await up(page)), `the overlay to go when the agent lets go of the tab (${label})`, 3000);
      await sleep(2200);                                                // the lookup answers, and the call goes on
      assert.equal(await up(page), false, `${label}: the overlay is not back`);
      await running;
    } finally { await releaseLookups(); }
  }
});

test('a batch does not go on after its session has ended', async () => {
  await idle();
  const G = agent('batcher');
  await G.call('navigate', { url: `${base}/form.html?batch`, foreground: true });
  const page = pageOf('form.html?batch');
  const batch = G.call('browser_batch', { actions: [{ tool: 'wait', duration: 1.5 }, { tool: 'scroll', scroll_direction: 'down' }, { tool: 'scroll', scroll_direction: 'down' }] }).catch(() => {});
  await sleep(500);
  G.close();
  await sleep(3000);                                                    // the wait is over at 1.5 s: the scrolls would have been made by now
  assert.equal(await page.evaluate(() => scrollY), 0, 'the scrolls after the end of the session were not made');
  await batch;
});

// The worker asks each page whether its overlay is up, and waits 0.7 s for the answer. A page that is busy answers late (or not at all): that says nothing about its
// overlay, so the tab is kept; only a page that says it has none is forgotten.
test('a page that answers a keep-up late is not forgotten: the next call of the session still keeps its overlay up', async () => {
  await idle(3000);
  const H = agent('slowanswer');
  await H.call('navigate', { url: `${base}/form.html?slowone` });
  await H.call('tabs_create', { url: `${base}/list.html?slowtwo` });
  await until(() => pageOf('list.html?slowtwo'), 'the second tab to load');
  const [one, two] = ['form.html?slowone', 'list.html?slowtwo'].map(pageOf);
  const ids = { one: await tabOf(one), two: await tabOf(two) };
  await sw.evaluate(() => {                                             // the page takes the next keep-up, and answers 1.2 s later: after the 0.7 s the worker waits
    globalThis.realRun = chrome.scripting.executeScript.bind(chrome.scripting);
    let held = 1;
    chrome.scripting.executeScript = async opts => {
      const r = await globalThis.realRun(opts);
      if (opts.args?.[0] === 'overlay.rest' && held-- > 0) await new Promise(res => setTimeout(res, 1200));
      return r;
    };
  });
  try {
    await H.call('get_page_text', { tabId: ids.one });                  // the keep-up of this call is the one that is answered late; the first tab's 3 s run from it
    await sleep(2000);
    await H.call('get_page_text', { tabId: ids.two });                  // a call on the other tab, 2 s on: it keeps the overlay up in this one too, if the session still has it
    await sleep(2300);                                                  // 2.4 s after it; the first tab's own time was up 0.8 s ago
    assert.equal(await up(one), true, 'the first tab\'s overlay was kept up by the call on the second');
    await until(async () => !(await up(one)), 'it to go in the end', 4000);
  } finally { await sw.evaluate(() => { chrome.scripting.executeScript = globalThis.realRun; }); }
});

// overlayIdle is read from storage for the tests; a value that would take the overlay down before the call that follows could keep it is not taken.
test('an idle time of less than a second is not taken: the minute stands', async () => {
  await idle(200);
  await A.call('navigate', { url: `${base}/form.html?clamp` });
  const page = pageOf('form.html?clamp');
  await sleep(1500);
  assert.equal(await up(page), true, 'the overlay is up 1.5 s after the call');
});
