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
  assert.match(out, /^Clicked checkbox "Subscribe"\.\n\nPage now: only what is new \(\+\), changed \(~\) or gone \(-\) since you last saw this page \(earlier refs still valid\):\n~ checkbox "Subscribe" \[ref_\d+\] checked$/);
});

test('opening a disclosure lists the lines that appeared, closing it the ones that went', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/delta.html` }));
  const more = ref(nav, /button "Show more"/);
  const open = await click(more);
  assert.match(open, /Page now: only what is new/);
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
  assert.doesNotMatch(again, /only what is new/);
});

test('going back or forward within the same document lists only what changed, like any action', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/spa.html` }));
  const open = await click(ref(nav, /button "Open details"/));        // pushes a history entry and shows the details
  assert.match(open, /^\+ link "Detail 1" \[ref_\d+\]$/m);
  const back = text(await A.call('navigate', { url: 'back' }));       // the page closes them again, without loading anything
  assert.match(back, /^Navigated\. Router — .*spa\.html\n\nPage now: only what is new[^\n]*\n- link "Detail 1" \[ref_\d+\]\n- link "Detail 2" \[ref_\d+\]$/);
  const forward = text(await A.call('navigate', { url: 'forward' }));
  assert.match(forward, /Page now: only what is new[^\n]*\n\+ link "Detail 1" \[ref_\d+\]\n\+ link "Detail 2" \[ref_\d+\]$/);
  assert.doesNotMatch(forward, /Link 6/, 'what the agent already has is not listed again');
});

test('going back to a page that did not change says so', async () => {
  await A.call('navigate', { url: `${base}/delta.html` });
  await A.call('navigate', { url: `${base}/delta.html#two` });      // same document: a new history entry
  const back = text(await A.call('navigate', { url: 'back' }));
  assert.match(back, /^Navigated\. Preferences — .*delta\.html\n\nPage now: no new or changed elements, messages or text\.$/);
});

test('going back to another document lists the whole page again', async () => {
  await A.call('navigate', { url: `${base}/form.html` });
  await A.call('navigate', { url: `${base}/delta.html` });
  const back = text(await A.call('navigate', { url: 'back' }));
  assert.match(back, /Page now:\nSignup form — .*form\.html\n[\s\S]*button "Create account"/);
  assert.doesNotMatch(back, /only what is new/);
});

test('a list that is sorted is listed whole, in its new order: moved nodes change no line, the order is the change', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/sort.html` }));
  const out = await click(ref(nav, /button "Reverse order"/));
  assert.doesNotMatch(out, /only what is new|no new or changed/);
  assert.match(out, /Page now:\nSort — .*sort\.html\n[\s\S]*link "Edger"[\s\S]*link "Drill"[\s\S]*link "Clamp"[\s\S]*link "Bolt"[\s\S]*link "Anvil"/);
});

test('a page restored from the back/forward cache is listed whole: the agent has been elsewhere since', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/delta.html` }));
  // What the browser sends a page it takes out of that cache. (Playwright's browser keeps the cache off, so send it by hand.)
  await sw.evaluate(async id => chrome.scripting.executeScript({ target: { tabId: id }, func: () => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })) }),
    await tabOf(`${base}/delta.html`));
  const out = await click(ref(nav, /checkbox "Subscribe"/));
  assert.match(out, /Page now:\nPreferences — .*delta\.html\n[\s\S]*checkbox "Subscribe" \[ref_\d+\] checked[\s\S]*link "Link 8"/);
  assert.doesNotMatch(out, /only what is new/);
});

test('a read that its caller has given up on tells the agent nothing, so nothing counts as shown', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/delta.html` }));
  const id = await tabOf(`${base}/delta.html`);
  await ctx.pages().find(p => p.url().includes('/delta.html')).evaluate(() => more.click());     // the page changed; the agent has not been told
  const read = by => sw.evaluate(([tabId, by]) => chrome.scripting.executeScript({ target: { tabId }, args: [by],
    func: by => window.__sc.readPage('viewport', 40000, 0, 'delta', by).then(() => 'answered', e => e.message) }).then(r => r[0].result), [id, by]);
  assert.match(await read(Date.now() - 1), /too busy to read in time/);          // it got to the page late
  assert.match(await read(Date.now() + 50), /too busy to read in time/);         // it was still waiting for the page to settle when time was up
  const out = await click(ref(nav, /checkbox "Subscribe"/));
  assert.match(out, /^\+ link "Extra A" \[ref_\d+\]$/m, 'what appeared meanwhile is still told');
});

test('asking again for a page that has not changed lists it, for clients that cannot pass full', async () => {
  await A.call('navigate', { url: `${base}/delta.html` });
  await A.call('read_page', {});
  assert.match(text(await A.call('read_page', {})), /^(.*\n)?Unchanged since your last read_page/);
  const third = text(await A.call('read_page', {}));
  assert.doesNotMatch(third, /Unchanged/);
  assert.match(third, /link "Link 8"/);
  assert.match(text(await A.call('read_page', {})), /Unchanged since your last read_page/);    // and then it says so again
});

test('a listing inside another reply does not make the next read_page say unchanged: the model may never have seen it', async () => {
  await A.call('navigate', { url: `${base}/delta.html` });
  await A.call('read_page', { full: true });                           // stands in for request_user's or a click's listing, which a harness can hide
  const next = text(await A.call('read_page', {}));
  assert.doesNotMatch(next, /Unchanged/);
  assert.match(next, /link "Link 8"/);
});

test('a ref the page has hidden is refused, not clicked at the corner of the page', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/delta.html` }));
  const more = ref(nav, /button "Show more"/);
  const extra = ref(await click(more), /link "Extra A"/);
  await click(more);                                                  // closes it again: the link is hidden
  await assert.rejects(A.call('computer', { action: 'left_click', ref: extra }), new RegExp(`${extra} is hidden now`));
  assert.match(await click(more), /^\+ link "Extra A" \[ref_\d+\]$/m, 'and shown again, it works');
  assert.doesNotMatch(await click(extra), /hidden now/);
});

test('a notice of a frame that cannot be read is told once, not with every action', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/frame.html` }));
  assert.match(nav, /^iframe \(cross-origin, not readable/m);
  const out = await click(ref(nav, /checkbox "Agree"/));
  assert.match(out, /^~ checkbox "Agree" \[ref_\d+\] checked$/m);
  assert.doesNotMatch(out, /iframe/);
});

test('a delta says when the page changed its title, which the listing of controls does not show', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/delta.html` }));
  const menu = await click(ref(nav, /button "Menu"/));
  assert.doesNotMatch(menu, /^Page: /m, 'the title is as the agent was told');
  const out = await click(ref(menu, /menuitem "Delete"/));
  assert.match(out, /Page now: only what is new[^\n]*\nPage: Preferences \(deleted\) — .*delta\.html\n~ button "Menu"/);
});

test('a click that changes the address says so once, not again in the delta', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/big.html` }));
  const out = await click(ref(nav, /link "Item 2"/));                // a link to an anchor on the same page
  assert.match(out, /^Clicked link "Item 2"\. Page changed: Big page — .*big\.html#r2\n\nPage now: /);
  assert.doesNotMatch(out, /^Page: /m);
});

test('scrolling lists only the rows that came into range; scrolling back lists nothing', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/big.html` }));
  const down = text(await A.call('computer', { action: 'scroll', scroll_direction: 'down', scroll_amount: 10 }));
  assert.match(down, /Page now: only what is new/);
  const rows = s => [...s.matchAll(/link "Item (\d+)"/g)].map(m => Number(m[1]));
  assert.ok(rows(down).length > 5, `no new rows in:\n${down}`);
  assert.ok(Math.min(...rows(down)) > Math.max(...rows(nav)), 'rows the agent was already shown are listed again');
  assert.match(down, /showing elements near the viewport/, 'the scroll note stays');
  assert.doesNotMatch(down, /^- /m, 'rows that only scrolled out of range are still there');
  const up = text(await A.call('computer', { action: 'scroll', scroll_direction: 'up', scroll_amount: 10 }));
  assert.match(up, /Page now: no new or changed elements or messages \(other text is not compared: use get_page_text\)\./);
  assert.doesNotMatch(up, /link "Item/);
});

test('having read the page with its structure, the next delta is still just the change', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/delta.html` }));
  await A.call('read_page', { filter: 'all' });                    // indents lines by depth; the listing after an action does not
  const out = await click(ref(nav, /checkbox "Subscribe"/));
  assert.match(out, /Page now: only what is new[^\n]*\n~ checkbox "Subscribe" \[ref_\d+\] checked$/);
});

test('read_page says when nothing changed since its last call; full: true lists it all again', async () => {
  await A.call('navigate', { url: `${base}/delta.html` });
  const first = text(await A.call('read_page', {}));
  assert.match(first, /link "Link 8"/);
  const again = text(await A.call('read_page', {}));
  assert.match(again, /Unchanged since your last read_page \(13 elements; refs still valid; page text is not compared\)\. Pass full: true to list everything again\./);
  assert.doesNotMatch(again, /link "Link 8"/);
  assert.match(text(await A.call('read_page', { full: true })), /link "Link 8"/);
  await click(ref(first, /checkbox "Subscribe"/));
  assert.match(text(await A.call('read_page', {})), /checkbox "Subscribe" \[ref_\d+\] checked[\s\S]*link "Link 8"/);
});

test('a page that redraws its list gets the whole listing, not a diff longer than the page', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/delta.html` }));
  const out = await click(ref(nav, /button "Redraw links"/));
  assert.match(out, /Page now:\nPreferences — .*delta\.html\n[\s\S]*link "Link 1" \[ref_\d+\]/);
  assert.doesNotMatch(out, /only what is new|^- /m);
});

test('the listing after a batch is a delta too', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/delta.html` }));
  const out = text(await A.call('browser_batch', { actions: [{ tool: 'computer', args: { action: 'left_click', ref: ref(nav, /checkbox "Subscribe"/) } }] }));
  assert.match(out, /^1\. computer left_click: Clicked checkbox "Subscribe"\.\n\nPage now: only what is new[^\n]*\n~ checkbox "Subscribe" \[ref_\d+\] checked$/);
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
  assert.doesNotMatch(out, /only what is new/);
  assert.match(text(await A.call('read_page', {})), /link "Link 8"/);
});
