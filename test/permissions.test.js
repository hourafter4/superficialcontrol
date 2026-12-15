// Site permissions: an agent's first use of a site waits for the user to allow it in a prompt window.
import os from 'node:os';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-perms`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch, EXT_ID } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, sw, srv, base, A;
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
before(async () => {
  ({ srv, base } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/perms', permMode: 'ask' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await new Promise(r => setTimeout(r, 100));
  A = new BrowserClient('Codex');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

// The user answers the prompt window with a real click.
async function answer(button) {
  const prompt = await ctx.waitForEvent('page', { predicate: p => p.url().includes('permission.html'), timeout: 10000 });
  await prompt.waitForSelector('#host:not(:empty)');
  const host = await prompt.textContent('#host');
  await prompt.click(`#${button}`);
  return host;
}

test('first use of a site waits for the prompt; "always" is remembered', async () => {
  const [host, out] = await Promise.all([answer('always'), A.call('navigate', { url: `${base}/form.html` })]);
  assert.equal(host, new URL(base).host);
  assert.match(text(out), /Sign up/);
  const { sites } = await sw.evaluate(() => chrome.storage.local.get('sites'));
  assert.equal(sites[host], true);
  // No prompt again, even for a new agent.
  const B = new BrowserClient('Cursor');
  assert.match(text(await B.call('navigate', { url: `${base}/list.html` })), /list/i);
  B.close();
});

test('"don\'t allow" refuses the action and tells the agent', async () => {
  const other = base.replace('127.0.0.1', 'localhost');                // a different site
  const [, err] = await Promise.all([answer('deny'), A.call('navigate', { url: `${other}/form.html` }).then(() => null, e => e)]);
  assert.match(err?.message || '', /did not allow Codex on localhost/);
});

test('"allow for this session" covers this agent only', async () => {
  const other = base.replace('127.0.0.1', 'localhost');
  const [, out] = await Promise.all([answer('session'), A.call('navigate', { url: `${other}/form.html` })]);
  assert.match(text(out), /Sign up/);
  assert.match(text(await A.call('read_page', {})), /Sign up/);           // no second prompt
  const { sites } = await sw.evaluate(() => chrome.storage.local.get('sites'));
  assert.equal(sites[new URL(other).host], undefined);
});

test('agents cannot open the prompt page or browser pages themselves', async () => {
  await assert.rejects(A.call('navigate', { url: `chrome-extension://${EXT_ID}/permission.html?id=x` }), /off limits/);
  await assert.rejects(A.call('tabs_create', { url: 'chrome://extensions' }), /off limits/);
});

// The service worker keeps the mode and the always-allowed sites in memory; the settings panel only writes storage.
test('switching the mode or removing an allowed site applies to the next call', async () => {
  const other = base.replace('127.0.0.1', 'localhost'), host = new URL(other).host;
  const set = o => sw.evaluate(o => chrome.storage.local.set(o), o);
  const C = new BrowserClient('Windsurf');                // nothing is allowed for this agent yet
  try {
    await set({ permMode: 'act' });
    assert.match(text(await C.call('navigate', { url: `${other}/form.html` })), /Sign up/);       // no prompt in "act"
    await set({ permMode: 'ask' });
    const [, asked] = await Promise.all([answer('deny'), C.call('read_page', {}).then(() => null, e => e)]);
    assert.match(asked?.message || '', /did not allow Windsurf on localhost/);                   // and asks again in "ask"
    await set({ sites: { [host]: true } });                                                      // "always", as the panel saves it
    assert.match(text(await C.call('read_page', {})), /Sign up/);
    await set({ sites: {} });                                                                    // and removed again
    const [, removed] = await Promise.all([answer('deny'), C.call('read_page', {}).then(() => null, e => e)]);
    assert.match(removed?.message || '', /did not allow Windsurf on localhost/);
  } finally { C.close(); }
});

// The prompt takes the focus only from a user who is in the browser. With no Chrome window in front they are probably in the terminal the agent runs
// in, and what they type there must not land in the prompt: it opens behind, a notification says it is waiting, and a click on that brings it up.
// This browser has a focused window, so the worker is told whether one is; the window and notification calls are written down on the way through.
for (const focused of [true, false]) {
  test(focused ? 'with a Chrome window in front the prompt opens in front, and posts no notification'
    : 'with no Chrome window in front the prompt opens behind, a notification says so, and a click on it brings the prompt up', async () => {
    const other = base.replace('127.0.0.1', 'localhost'), host = new URL(other).host, name = focused ? 'Yan' : 'Zed';
    await sw.evaluate(o => chrome.storage.local.set(o), { permMode: 'ask', sites: {} });
    await sw.evaluate(focused => {
      const w = chrome.windows, n = chrome.notifications, was = { last: w.getLastFocused, create: w.create, update: w.update, note: n.create, clear: n.clear };
      const seen = globalThis.__seen = { windows: [], updates: [], notes: [], cleared: [] };
      w.getLastFocused = async () => ({ focused });
      w.create = function (o) { seen.windows.push(o); return was.create.call(this, o); };
      w.update = function (id, o) { seen.updates.push([id, o]); return was.update.call(this, id, o); };
      n.create = function (id, o, ...rest) { seen.notes.push({ id, title: o.title }); return was.note.call(this, id, o, ...rest); };
      n.clear = function (id, ...rest) { seen.cleared.push(id); return was.clear.call(this, id, ...rest); };
      globalThis.__unspy = () => { w.getLastFocused = was.last; w.create = was.create; w.update = was.update; n.create = was.note; n.clear = was.clear; };
    }, focused);
    const D = new BrowserClient(name);
    const seen = () => sw.evaluate(() => __seen);
    try {
      const done = D.call('navigate', { url: `${other}/form.html` }).then(() => null, e => e);
      const prompt = await ctx.waitForEvent('page', { predicate: p => p.url().includes('permission.html'), timeout: 10000 });
      await prompt.waitForSelector('#host:not(:empty)');
      let s = await seen();
      assert.deepEqual(s.windows.map(w => [w.type, w.focused]), [['popup', focused]]);
      if (focused) assert.deepEqual(s.notes, []);
      else {
        assert.equal(s.notes.length, 1);
        assert.match(s.notes[0].id, /^perm-/);
        assert.equal(s.notes[0].title, `${name} wants to use ${host}`);
        // A click on any other notification is not the prompt's to answer; one on this brings the prompt's window up.
        await sw.evaluate(() => chrome.notifications.onClicked.dispatch('ask-1'));
        s = await seen();
        assert.deepEqual([s.updates, s.cleared], [[], []]);
        await sw.evaluate(id => chrome.notifications.onClicked.dispatch(id), s.notes[0].id);
        const windowId = await sw.evaluate(async id => (await chrome.tabs.query({ url: `chrome-extension://${id}/permission.html*` }))[0].windowId, EXT_ID);
        assert.deepEqual((await seen()).updates, [[windowId, { focused: true }]]);
        await sw.evaluate(() => { __seen.cleared = []; });
      }
      await prompt.click('#deny');
      assert.match((await done)?.message || '', new RegExp(`did not allow ${name} on localhost`));
      s = await seen();
      if (!focused) assert.deepEqual(s.cleared, [s.notes[0].id], 'the notification goes when the prompt is answered');
    } finally {
      D.close();
      await sw.evaluate(() => __unspy());
    }
  });
}
