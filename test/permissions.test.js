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
