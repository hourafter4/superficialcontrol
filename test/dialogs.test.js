import os from 'node:os';
// confirm() and prompt() are held, not accepted for the agent: the action that raised one returns at once with the question and how to
// answer it, every call on the tab says the same until it is answered with a key, and the agent decides with the message in front of it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-dialogs`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, sw, srv, base;
const clients = [];
const agent = name => { const c = new BrowserClient(name); clients.push(c); return c; };
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const ref = (tree, re) => {
  const line = tree.split('\n').find(l => re.test(l));
  assert.ok(line, `no line matching ${re} in:\n${tree}`);
  return line.match(/\[(ref_\d+)\]/)[1];
};
const timed = async p => { const t0 = performance.now(); const r = await p; return [r, performance.now() - t0]; };
const key = (A, k) => A.call('computer', { action: 'key', text: k }).then(text);
const REMOVE_DANA = 'dialog confirm "Remove Dana Whitfield from the team? They lose access immediately." is open: computer {action:"key", text:"Enter"} accepts, "Escape" cancels';

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/dialogs' }));
  ctx.on('page', p => p.on('dialog', () => {}));          // Playwright dismisses a dialog nobody listens for: here the extension answers them
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await new Promise(r => setTimeout(r, 100));
});
after(async () => { for (const c of clients) c.close(); await ctx?.close(); srv?.close(); });

// Opens the members page whose Remove buttons ask first, and returns the agent, the refs of its Remove buttons by name and what is in the page.
async function members(name) {
  const A = agent(name);
  const nav = text(await A.call('navigate', { url: `${base}/members.html?confirm` }));
  const remove = who => nav.split('\n').find(l => l.includes('button "Remove"') && l.includes(`row "${who}`)).match(/\[(ref_\d+)\]/)[1];
  return { A, remove, left: async () => (await A.call('get_page_text', {}).then(text)) };
}

test('a confirm is held: the click that raised it returns at once with the question and how to answer it', async () => {
  const { A, remove } = await members('Dialog One');
  const [out, ms] = await timed(A.call('computer', { action: 'left_click', ref: remove('Dana Whitfield') }).then(text));
  assert.ok(ms < 2500, `the click took ${Math.round(ms)} ms`);
  assert.match(out, /^Clicked button "Remove"\./);
  assert.ok(out.endsWith(`\n${REMOVE_DANA}`), out);
  assert.doesNotMatch(out, /Page now|has not taken the input/);
  await key(A, 'Escape');
});

test('while it is open every call on the tab answers with the same line at once, and tabs_context still works', async () => {
  const { A, remove } = await members('Dialog Two');
  await A.call('computer', { action: 'left_click', ref: remove('Dana Whitfield') });
  for (const [tool, args] of [['read_page', {}], ['get_page_text', {}], ['navigate', { url: `${base}/form.html` }], ['computer', { action: 'left_click', ref: remove('Greg Olsen') }],
    ['computer', { action: 'key', text: 'Tab' }], ['computer', { action: 'screenshot' }], ['form_input', { ref: remove('Iris Park'), value: 'x' }]]) {
    const [out, ms] = await timed(A.call(tool, args).then(text));
    assert.equal(out, REMOVE_DANA, `${tool}: ${out}`);
    assert.ok(ms < 2500, `${tool} took ${Math.round(ms)} ms`);
  }
  assert.match(text(await A.call('tabs_context', {})), /members\.html/);
  await key(A, 'Escape');
});

test('Enter accepts it: the page goes on, and the reply is what changed', async () => {
  const { A, remove, left } = await members('Dialog Three');
  await A.call('computer', { action: 'left_click', ref: remove('Dana Whitfield') });
  const out = await key(A, 'Return');
  assert.match(out, /^Pressed Return: accepted the confirm\./);
  assert.match(out, /^- button "Remove" \[ref_\d+\] \(row "Dana Whitfield"\)$/m);
  assert.match(out, /^\+ status "Dana Whitfield was removed\."$/m);
  assert.doesNotMatch(await left(), /Dana Whitfield dana@/);
});

test('a confirm that is answered after the 3 s that input is waited for is not reported as a page that has not taken the input', async () => {
  const { A, remove } = await members('Dialog Slow');
  await A.call('computer', { action: 'left_click', ref: remove('Dana Whitfield') });
  await new Promise(r => setTimeout(r, 3500));          // a model takes its time
  const out = await key(A, 'Enter');
  assert.match(out, /^Pressed Enter: accepted the confirm\./);
  assert.doesNotMatch(out, /has not taken the input|busy/);
  assert.match(out, /^\+ status "Dana Whitfield was removed\."$/m);
});

test('Escape cancels it: the page goes on as if the user had said no', async () => {
  const { A, remove, left } = await members('Dialog Four');
  await A.call('computer', { action: 'left_click', ref: remove('Greg Olsen') });
  const out = await key(A, 'Esc');
  assert.match(out, /^Pressed Esc: cancelled the confirm\./);
  assert.match(await left(), /Greg Olsen/);
  assert.doesNotMatch(await left(), /was removed/);
});

test('another key leaves it open, and so do two keys at once', async () => {
  const { A, remove } = await members('Dialog Five');
  await A.call('computer', { action: 'left_click', ref: remove('Dana Whitfield') });
  assert.equal(await key(A, 'Tab'), REMOVE_DANA);
  assert.equal(await key(A, 'Down Enter'), REMOVE_DANA);
  assert.match(await key(A, 'Enter'), /^Pressed Enter: accepted the confirm\./);
});

test('a batch stops at the step that raised it, and says which steps ran and what the page asks', async () => {
  const { A, remove } = await members('Dialog Six');
  const out = text(await A.call('browser_batch', { actions: [
    { tool: 'computer', args: { action: 'left_click', ref: remove('Dana Whitfield') } },
    { tool: 'computer', args: { action: 'left_click', ref: remove('Greg Olsen') } },
    { tool: 'computer', args: { action: 'left_click', ref: remove('Iris Park') } },
  ] }));
  assert.match(out, /^1\. computer left_click: Clicked button "Remove"\.\ndialog confirm "Remove Dana Whitfield from the team\?/);
  assert.match(out, /\nStopped; 2 later action\(s\) not run/);
  assert.doesNotMatch(out, /Greg|Iris|Page now/);
  await key(A, 'Escape');
});

test('a prompt is held too: type sets the answer, Enter accepts it, Escape gives null', async () => {
  const A = agent('Dialog Seven');
  const nav = text(await A.call('navigate', { url: `${base}/prompt.html` }));
  const out = text(await A.call('computer', { action: 'left_click', ref: ref(nav, /button "Ask my name"/) }));
  assert.match(out, /\ndialog prompt "What is your name\?" is open: .*type.*Enter accepts|\ndialog prompt "What is your name\?" is open: /);
  assert.match(text(await A.call('computer', { action: 'type', text: 'Ada' })), /^Typed 3 chars into the prompt/);
  assert.match(await key(A, 'Enter'), /status "Hello, Ada"/);
  const again = text(await A.call('computer', { action: 'left_click', ref: ref(nav, /button "Ask my name"/) }));
  assert.match(again, /dialog prompt/);
  assert.match(await key(A, 'Escape'), /status "Hello, null"/);
});

test('a page that asks twice in a row is held again after the first answer', async () => {
  const A = agent('Dialog Eight');
  const nav = text(await A.call('navigate', { url: `${base}/prompt.html` }));
  assert.match(text(await A.call('computer', { action: 'left_click', ref: ref(nav, /button "Delete twice"/) })), /dialog confirm "Delete the project\?"/);
  const second = await key(A, 'Enter');
  assert.match(second, /^Pressed Enter: accepted the confirm\./);
  assert.match(second, /\ndialog confirm "Really delete it, for good\?" is open:/);
  assert.doesNotMatch(second, /Page now/);
  assert.match(await key(A, 'Enter'), /status "Deleted"/);
});

// The point of holding a dialog is that the agent decides with the page's question in front of it: a key it sends answers the question it was shown.
test('a key answers the question the agent was shown, not a later one that it was not', async () => {
  const A = agent('Dialog Stale');
  const nav = text(await A.call('navigate', { url: `${base}/prompt.html` }));
  const page = ctx.pages().filter(p => p.url().includes('prompt.html')).at(-1);
  const seen = []; page.on('dialog', d => seen.push(d));                     // lets this test act as the user, in their own browser
  assert.match(text(await A.call('computer', { action: 'left_click', ref: ref(nav, /button "Delete twice"/) })), /dialog confirm "Delete the project\?"/);
  await seen[0].accept();                                                     // the user answers question 1 while the agent thinks; the page asks question 2
  await new Promise(r => setTimeout(r, 500));
  assert.equal(seen.length, 2, 'the page asked a second question');
  const out = await key(A, 'Enter');                                          // meant for question 1
  assert.match(out, /^dialog confirm "Really delete it, for good\?" is open: /, out);
  assert.doesNotMatch(out, /Pressed/, 'nothing was answered');
  assert.match(await key(A, 'Escape'), /status "Kept"/);                      // now it has seen question 2: cancels it
});

test('an answer the browser does not take is reported, not called accepted', async () => {
  const { A, remove } = await members('Dialog Failed');
  await A.call('computer', { action: 'left_click', ref: remove('Dana Whitfield') });
  const id = Number(text(await A.call('tabs_context', {})).match(/tabId=(\d+)/)[1]);
  await sw.evaluate(t => chrome.debugger.detach({ tabId: t }), id);          // the debugger is gone: what Enter has to answer with
  const [msg, ms] = await timed(A.call('computer', { action: 'key', text: 'Enter' }).then(() => 'did not fail', e => e.message));
  assert.match(msg, /^could not answer the confirm: /, msg);
  assert.ok(ms < 4000, `it took ${Math.round(ms)} ms`);
});

// When the browser says no dialog is showing, the close event never reached the worker (it was answered where the worker does not listen): the
// hold is stale, and keeping it would answer every call and every key on the tab with a question nobody asks any more.
test('a key for a dialog that the browser says is not showing ends the hold and says so', async () => {
  const { A, remove } = await members('Dialog Gone');
  const page = ctx.pages().filter(p => p.url().includes('members.html?confirm')).at(-1);
  const opened = new Promise(r => page.once('dialog', r));
  await A.call('computer', { action: 'left_click', ref: remove('Dana Whitfield') });
  const id = Number(text(await A.call('tabs_context', {})).match(/\* tabId=(\d+)/)[1]);
  await sw.evaluate(tab => chrome.debugger.detach({ tabId: tab }), id);                              // the worker hears no more of this page's dialogs
  await (await opened).dismiss();                                                                    // and it is closed, elsewhere
  await sw.evaluate(tab => chrome.debugger.attach({ tabId: tab }, '1.3').then(() => chrome.debugger.sendCommand({ tabId: tab }, 'Page.enable')), id);
  const out = await key(A, 'Enter');
  assert.match(out, /^The confirm was already closed: the page is not waiting on it any more\./, out);
  assert.match(text(await A.call('read_page', {})), /button "Add member"/, 'the tab is free: a listing, not the question');
});

test('an alert is still accepted at once, and said', async () => {
  const A = agent('Dialog Nine');
  const nav = text(await A.call('navigate', { url: `${base}/extras.html` }));
  const out = text(await A.call('computer', { action: 'left_click', ref: ref(nav, /button "Say hi"/) }));
  assert.match(out, /alert dialog appeared: "hello" — accepted/);
  assert.doesNotMatch(out, /dialog alert/);
});

test('when the dialog is closed some other way, as when the user answers it, the hold ends and the agent can go on', async () => {
  const { A, remove, left } = await members('Dialog Ten');
  await A.call('computer', { action: 'left_click', ref: remove('Dana Whitfield') });
  const id = Number(text(await A.call('tabs_context', {})).match(/\* tabId=(\d+)/)[1]);
  await sw.evaluate(tab => chrome.debugger.sendCommand({ tabId: tab }, 'Page.handleJavaScriptDialog', { accept: true }), id);        // not by the agent's key
  await new Promise(r => setTimeout(r, 400));
  assert.doesNotMatch(await left(), /Dana Whitfield dana@/, 'it was accepted');
  assert.match(text(await A.call('read_page', {})), /button "Add member"/);
});

test('the session ending dismisses a dialog that is still open in a tab the user keeps, so the page is not left frozen', async () => {
  const { A, remove } = await members('Dialog Eleven');
  await A.call('computer', { action: 'left_click', ref: remove('Dana Whitfield') });
  const page = ctx.pages().filter(p => p.url().includes('members.html?confirm')).at(-1);
  await page.bringToFront();                               // the user has gone to the tab: it is theirs now, and stays when the session ends
  A.close();
  const log = await page.evaluate(() => document.querySelector('tbody').rows.length);        // answered once the dialog is closed
  assert.equal(log, 7, 'nobody was removed: it was dismissed');
});

test('a tab that is not kept closes with the session even with a dialog open in it', async () => {
  const { A, remove } = await members('Dialog Twelve');
  await A.call('computer', { action: 'left_click', ref: remove('Dana Whitfield') });
  const page = ctx.pages().filter(p => p.url().includes('members.html?confirm')).at(-1);
  const closed = page.waitForEvent('close', { timeout: 5000 });
  A.close();
  await closed;
});

test('a question the page asks after the click returned ends the listing that follows it, instead of waiting for the 15 s limit; the next listing is whole', async () => {
  const A = agent('Dialog Late');
  const nav = text(await A.call('navigate', { url: `${base}/archive.html` }));
  const [out, ms] = await timed(A.call('computer', { action: 'left_click', ref: ref(nav, /button "Archive"/) }).then(text));
  assert.ok(ms < 8000, `the click took ${Math.round(ms)} ms`);
  assert.ok(out.endsWith('\ndialog confirm "Archive 3 files?" is open: computer {action:"key", text:"Enter"} accepts, "Escape" cancels'), out);
  const answer = await key(A, 'Enter');
  assert.match(answer, /^Pressed Enter: accepted the confirm\./);
  assert.match(answer, /^status "Archived\."$/m);
  assert.match(answer, /^heading "Files" \[ref_\d+\]/m, 'the listing the dialog interrupted was never seen: whole, not what changed');
});

// The model's own read is the call most likely to be in flight when a timer or a fetch raises a confirm: the page is blocked on it and
// cannot answer, so the read ends with the question instead of waiting for the page's 15 s limit.
test('a read the model makes while a timer raises a confirm answers with the question at once, and the next one is a whole listing', async () => {
  const A = agent('Dialog Overlap');
  const nav = text(await A.call('navigate', { url: `${base}/timer-confirm.html` }));
  await A.call('computer', { action: 'left_click', ref: ref(nav, /button "Start"/) });
  const [out, ms] = await timed(A.call('read_page', {}).then(text));        // the click has returned, the page is still changing, the question comes at 2.5 s
  assert.ok(ms < 6000, `the read took ${Math.round(ms)} ms`);
  assert.match(out, /^dialog confirm "Delete everything now\?" is open: /);
  assert.match(await key(A, 'Escape'), /^Pressed Escape: cancelled the confirm\./);
  assert.match(text(await A.call('read_page', {})), /^Late — http\S* ?\S*\n?[^]*heading "Late confirm"/, 'a listing the model never saw is not "unchanged"');
});

// A screenshot is a call to the page like the others: a confirm that opens while it is in flight blocks it, and it ends with the question.
test('a confirm that opens during a screenshot ends it with the question at once, instead of at the 15 s limit', async () => {
  const A = agent('Dialog Shot');
  await A.call('navigate', { url: `${base}/form.html` });
  const page = ctx.pages().filter(p => p.url().includes('form.html')).at(-1);
  await page.evaluate(() => {
    setTimeout(() => { const t = Date.now(); while (Date.now() - t < 300); }, 0);          // busy: what is asked of the page meanwhile waits for the end of it,
    setTimeout(() => { confirm('Leave?'); }, 100);                                       // and the question comes right after
  });
  const [out, ms] = await timed(A.call('computer', { action: 'screenshot' }).then(text));
  assert.ok(ms < 8000, `the screenshot took ${Math.round(ms)} ms: ${out.slice(0, 120)}`);
  assert.equal(out, 'dialog confirm "Leave?" is open: computer {action:"key", text:"Enter"} accepts, "Escape" cancels');
  assert.match(await key(A, 'Escape'), /^Pressed Escape: cancelled the confirm\./);
});
