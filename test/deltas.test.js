import os from 'node:os';
// Deltas: after an action the agent is shown what is new or changed since it last saw the page, not the page again.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-deltas`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, sw, srv, base, A;
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const ref = (tree, re) => {
  const line = tree.split('\n').find(l => re.test(l));
  assert.ok(line, `no line matching ${re} in:\n${tree}`);
  return line.match(/\[(ref_\d+)\]/)[1];
};
const click = async r => text(await A.call('computer', { action: 'left_click', ref: r }));
const tabOf = url => sw.evaluate(async u => (await chrome.tabs.query({ url: u + '*' }))[0].id, url);

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/deltas' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await new Promise(r => setTimeout(r, 100));
  A = new BrowserClient('deltas');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

test('clicking a checkbox shows its line and nothing else', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/delta.html` }));
  const out = await click(ref(nav, /checkbox "Subscribe"/));
  assert.match(out, /^Clicked checkbox "Subscribe"\.\n\nPage now: only what's new or changed since you last saw this page \(earlier refs still valid\):\n~ checkbox "Subscribe" \[ref_\d+\] checked$/);
});

test('opening a disclosure lists the lines that appeared, closing it the ones that went', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/delta.html` }));
  const more = ref(nav, /button "Show more"/);
  const open = await click(more);
  assert.match(open, /Page now: only what's new or changed/);
  assert.match(open, /^~ button "Show more" \[ref_\d+\] expanded=true$/m);
  assert.match(open, /^\+ link "Extra A" \[ref_\d+\]$/m);
  assert.match(open, /^\+ link "Extra B" \[ref_\d+\]$/m);
  assert.doesNotMatch(open, /Link 1|Subscribe|Preferences/, 'what the agent already has is not listed again');
  const shut = await click(more);                                  // a ref from the first listing still works
  assert.match(shut, /^~ button "Show more" \[ref_\d+\] expanded=false$/m);
  assert.match(shut, /^- link "Extra A" \[ref_\d+\]$/m);
  assert.match(shut, /^- link "Extra B" \[ref_\d+\]$/m);
});

test('a menu that closes is listed as gone', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/delta.html` }));
  const opened = await click(ref(nav, /button "Menu"/));
  assert.match(opened, /^\+ menuitem "Rename" \[ref_\d+\]$/m);
  const done = await click(ref(opened, /menuitem "Rename"/));
  assert.match(done, /^~ button "Menu" \[ref_\d+\] expanded=false$/m);
  assert.match(done, /^- menuitem "Rename" \[ref_\d+\]$/m);
  assert.match(done, /^- menuitem "Delete" \[ref_\d+\]$/m);
});

test('navigate always lists the whole viewport, even for a page the agent has just seen', async () => {
  await A.call('navigate', { url: `${base}/delta.html` });
  const again = text(await A.call('navigate', { url: `${base}/delta.html#again` }));       // same document: nothing is new
  assert.match(again, /Page now:\nPreferences — .*delta\.html#again\n[\s\S]*link "Link 8"/);
  assert.doesNotMatch(again, /only what's new/);
});

test('scrolling lists only the rows that came into range; scrolling back lists nothing', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/big.html` }));
  const down = text(await A.call('computer', { action: 'scroll', scroll_direction: 'down', scroll_amount: 10 }));
  assert.match(down, /Page now: only what's new or changed/);
  const rows = s => [...s.matchAll(/link "Item (\d+)"/g)].map(m => Number(m[1]));
  assert.ok(rows(down).length > 5, `no new rows in:\n${down}`);
  assert.ok(Math.min(...rows(down)) > Math.max(...rows(nav)), 'rows the agent was already shown are listed again');
  assert.match(down, /showing elements near the viewport/, 'the scroll note stays');
  assert.doesNotMatch(down, /^- /m, 'rows that only scrolled out of range are still there');
  const up = text(await A.call('computer', { action: 'scroll', scroll_direction: 'up', scroll_amount: 10 }));
  assert.match(up, /Page now: no new or changed elements\./);
  assert.doesNotMatch(up, /link "Item/);
});

test('having read the page with its structure, the next delta is still just the change', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/delta.html` }));
  await A.call('read_page', { filter: 'all' });                    // indents lines by depth; the listing after an action does not
  const out = await click(ref(nav, /checkbox "Subscribe"/));
  assert.match(out, /Page now: only what's new or changed[^\n]*\n~ checkbox "Subscribe" \[ref_\d+\] checked$/);
});

test('read_page says when nothing changed since its last call; full: true lists it all again', async () => {
  await A.call('navigate', { url: `${base}/delta.html` });
  const first = text(await A.call('read_page', {}));
  assert.match(first, /link "Link 8"/);
  const again = text(await A.call('read_page', {}));
  assert.match(again, /Unchanged since your last read_page \(13 elements; refs still valid\)\. Pass full: true to list everything again\./);
  assert.doesNotMatch(again, /link "Link 8"/);
  assert.match(text(await A.call('read_page', { full: true })), /link "Link 8"/);
  await click(ref(first, /checkbox "Subscribe"/));
  assert.match(text(await A.call('read_page', {})), /checkbox "Subscribe" \[ref_\d+\] checked[\s\S]*link "Link 8"/);
});

test('a page that redraws its list gets the whole listing, not a diff longer than the page', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/delta.html` }));
  const out = await click(ref(nav, /button "Redraw links"/));
  assert.match(out, /Page now:\nPreferences — .*delta\.html\n[\s\S]*link "Link 1" \[ref_\d+\]/);
  assert.doesNotMatch(out, /only what's new|^- /m);
});

test('the listing after a batch is a delta too', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/delta.html` }));
  const out = text(await A.call('browser_batch', { actions: [{ tool: 'computer', args: { action: 'left_click', ref: ref(nav, /checkbox "Subscribe"/) } }] }));
  assert.match(out, /^1\. computer left_click: Clicked checkbox "Subscribe"\.\n\nPage now: only what's new or changed[^\n]*\n~ checkbox "Subscribe" \[ref_\d+\] checked$/);
});

test('after a handoff the agent is given the whole page, even if it is unchanged', async () => {
  await A.call('navigate', { url: `${base}/login.html` });
  await A.call('read_page', {});
  assert.match(text(await A.call('request_user', { reason: 'Sign in', timeout_s: 1 })), /Still waiting/);
  const out = text(await A.call('request_user', { user_done: true }));
  assert.match(out, /Page now: Sign in — .*login\.html\n[\s\S]*button "Sign in"/);
  assert.doesNotMatch(out, /Unchanged/);
});

// The service worker and the content script are updated apart: an extension reload swaps the worker, but pages already
// open keep the old content script, and a worker that has not restarted keeps calling a new one.
test('a service worker that passes no mode, as an older one does, gets the whole listing every time', async () => {
  await A.call('navigate', { url: `${base}/delta.html` });
  const r = await sw.evaluate(async tabId => {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, func: async () => {
      const first = await window.__sc.readPage('viewport', 40000, 1e9), second = await window.__sc.readPage('viewport', 40000, 1e9);
      return { first, second };
    } });
    return result;
  }, await tabOf(`${base}/delta.html`));
  assert.equal(typeof r.first, 'string');
  assert.match(r.first, /link "Link 8"/);
  assert.equal(r.second, r.first);
});

test('a content script that ignores the mode, as an older one does, is read as a whole listing', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/delta.html` }));
  await sw.evaluate(tabId => chrome.scripting.executeScript({ target: { tabId }, func: () => {
    const real = window.__sc.readPage;
    window.__sc.readPage = (filter, max, since) => real(filter, max, since);
  } }), await tabOf(`${base}/delta.html`));
  const out = await click(ref(nav, /checkbox "Subscribe"/));
  assert.match(out, /Page now:\nPreferences — .*delta\.html\n[\s\S]*checkbox "Subscribe" \[ref_\d+\] checked[\s\S]*link "Link 8"/);
  assert.doesNotMatch(out, /only what's new/);
  assert.match(text(await A.call('read_page', {})), /link "Link 8"/);
});
