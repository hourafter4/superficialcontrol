import os from 'node:os';
// End-to-end: real Chromium + extension + native host + socket client, against local fixture pages.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-e2e`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, srv, base, A, B;
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const ref = (tree, re) => {
  const line = tree.split('\n').find(l => re.test(l));
  assert.ok(line, `no line matching ${re} in:\n${tree}`);
  return line.match(/\[(ref_\d+)\]/)[1];
};

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx } = await launch({ scHome: SC_HOME, profile: '.profiles/e2e' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await new Promise(r => setTimeout(r, 100));
  A = new BrowserClient('harness-A');
  B = new BrowserClient('harness-B');
});
after(async () => { A?.close(); B?.close(); await ctx?.close(); srv?.close(); });

test('navigate + read_page returns refs with labels and state', async () => {
  assert.match(text(await A.call('navigate', { url: `${base}/form.html` })), /Signup form/);
  const tree = text(await A.call('read_page', {}));
  assert.match(tree, /heading "Sign up" \[ref_\d+\] level=1/);
  assert.match(tree, /textbox "Email" \[ref_\d+\]/);
  assert.match(tree, /combobox "Plan" \[ref_\d+\] value="Free"/);
  assert.match(tree, /button "Create account" \[ref_\d+\]/);
});

test('browser_batch fills and submits a form with trusted input', async () => {
  const tree = text(await A.call('read_page', { full: true }));    // the last test read this page: without full, "unchanged"
  const out = text(await A.call('browser_batch', { actions: [
    { tool: 'computer', args: { action: 'type', ref: ref(tree, /textbox "Name"/), text: 'Ada Lovelace' } },
    { tool: 'computer', args: { action: 'type', ref: ref(tree, /textbox "Email"/), text: 'ada@example.com' } },
    { tool: 'form_input', args: { ref: ref(tree, /combobox "Plan"/), value: 'Pro' } },
    { tool: 'form_input', args: { ref: ref(tree, /checkbox/), value: true } },
    { tool: 'computer', args: { action: 'left_click', ref: ref(tree, /button "Create account"/) } },
  ] }));
  assert.match(out, /5\. computer left_click: Clicked .*Page changed: Account created/);
  const page = text(await A.call('get_page_text', {}));
  assert.match(page, /name=Ada Lovelace/);
  assert.match(page, /email=ada@example.com/);
  assert.match(page, /plan=pro/);
  assert.match(page, /news=yes/);
});

test('refs go stale after navigation, with a clear error', async () => {
  await A.call('navigate', { url: `${base}/form.html` });
  const r = ref(text(await A.call('read_page', {})), /textbox "Name"/);
  await A.call('navigate', { url: `${base}/list.html` });
  await assert.rejects(A.call('computer', { action: 'left_click', ref: r }), /stale or not found/);
});

test('batch stops at the first failure and says what did not run', async () => {
  const out = text(await A.call('browser_batch', { actions: [
    { tool: 'computer', args: { action: 'scroll', scroll_direction: 'down' } },
    { tool: 'computer', args: { action: 'left_click', ref: 'ref_9999' } },
    { tool: 'navigate', args: { url: `${base}/form.html` } },
  ] }));
  assert.match(out, /1\. computer scroll: Scrolled down/);
  assert.match(out, /2\. computer left_click: FAILED/);
  assert.match(out, /Stopped; 1 later action\(s\) not run/);
});

test('keyboard: type into search and press Enter', async () => {
  await A.call('navigate', { url: `${base}/list.html` });
  const tree = text(await A.call('read_page', {}));
  assert.doesNotMatch(tree, /Lathe/);
  await A.call('computer', { action: 'type', ref: ref(tree, /searchbox "Search products"/), text: 'la' });
  await A.call('computer', { action: 'key', text: 'Enter' });
  assert.match(text(await A.call('read_page', {})), /link "Lathe"/);
});

test('screenshot is a viewport-sized JPEG in CSS pixels', async () => {
  const c = await A.call('computer', { action: 'screenshot' });
  const img = c.find(x => x.type === 'image');
  assert.equal(img.mimeType, 'image/jpeg');
  const buf = Buffer.from(img.data, 'base64');
  let i = 2;                                   // find SOF0/SOF2 marker for real pixel size
  while (i < buf.length && !(buf[i] === 0xff && (buf[i + 1] === 0xc0 || buf[i + 1] === 0xc2))) i++;
  const h = buf.readUInt16BE(i + 5), w = buf.readUInt16BE(i + 7);
  assert.match(text(c), new RegExp(`Screenshot ${w}x${h}`));
  assert.ok(w >= 1200 && w <= 1300, `width ${w}`);
});

test('sessions cannot touch each other\'s tabs', async () => {
  const ctxA = text(await A.call('tabs_context', {}));
  const tabId = Number(ctxA.match(/tabId=(\d+)/)[1]);
  await assert.rejects(B.call('read_page', { tabId }), /not in this session/);
  assert.match(text(await B.call('tabs_context', {})), /No tabs yet/);
});

test('type with clear replaces an existing value', async () => {
  await A.call('navigate', { url: `${base}/form.html` });
  const tree = text(await A.call('read_page', {}));
  const r = ref(tree, /textbox "Name"/);
  await A.call('computer', { action: 'type', ref: r, text: 'first value' });
  await A.call('computer', { action: 'type', ref: r, text: 'second', clear: true });
  assert.match(text(await A.call('read_page', {})), /textbox "Name" \[ref_\d+\] value="second"/);
});

test('page-changing actions return a viewport listing; read_page has everything', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/form.html` }));
  assert.match(nav, /Page now:\n.*Signup form/);
  assert.match(nav, /button "Create account"/);
  assert.doesNotMatch(nav, /Browse the catalogue/, 'link 900px below the fold should not be in the viewport listing, nor its name in the page text');
  assert.match(nav, /showing elements near the viewport/);
  assert.match(text(await A.call('read_page', {})), /link "Browse the catalogue"/);
  const clicked = text(await A.call('computer', { action: 'key', text: 'Tab' }));
  assert.match(clicked, /Page now:/);
});

test('an alert is accepted and reported; a confirm is held for the agent to answer, so the tab never freezes', async () => {
  await A.call('navigate', { url: `${base}/extras.html` });
  ctx.pages().find(p => p.url().includes('extras.html')).on('dialog', () => {});          // Playwright dismisses a dialog nobody listens for
  const tree = text(await A.call('read_page', {}));
  const c = text(await A.call('computer', { action: 'left_click', ref: ref(tree, /button "Delete"/) }));
  assert.match(c, /dialog confirm "Delete everything\?" is open: computer \{action:"key", text:"Enter"\} accepts, "Escape" cancels$/);
  assert.match(text(await A.call('computer', { action: 'key', text: 'Enter' })), /accepted the confirm/);
  const a = text(await A.call('computer', { action: 'left_click', ref: ref(tree, /button "Say hi"/) }));
  assert.match(a, /alert dialog appeared: "hello"/);
  assert.match(text(await A.call('get_page_text', {})), /alerted/);
});

test('a tab opened by the user or another program does not join the session in front', async () => {
  await A.call('navigate', { url: `${base}/form.html` });
  const before = text(await A.call('tabs_context', {}));
  const outside = await ctx.newPage();                      // Chrome names A's front tab as its opener
  await outside.goto(`${base}/item.html?i=Outside`);
  await new Promise(r => setTimeout(r, 600));
  assert.equal(text(await A.call('tabs_context', {})), before);
  const groupId = await ctx.serviceWorkers()[0].evaluate(async u => (await chrome.tabs.query({ url: u }))[0].groupId, outside.url());
  assert.equal(groupId, -1, 'not in the agent\'s tab group');
  await outside.close();
});

test('window.open() from the agent\'s page still joins the session', async () => {
  await A.call('navigate', { url: `${base}/form.html?popup` });
  const page = ctx.pages().find(p => p.url().includes('form.html?popup'));
  await page.evaluate(u => { window.open(u); }, `${base}/item.html?i=Popup`);
  await new Promise(r => setTimeout(r, 600));
  const list = text(await A.call('tabs_context', {}));
  assert.match(list, /\* tabId=\d+ .*i=Popup/);
  await A.call('tabs_close', { tabId: Number(list.match(/\* tabId=(\d+)/)[1]) });
});

test('links that open a new tab join the session and become current; tabs_close works', async () => {
  await A.call('navigate', { url: `${base}/extras.html` });
  const tree = text(await A.call('read_page', {}));
  const c = text(await A.call('computer', { action: 'left_click', ref: ref(tree, /link "Open Anvil in new tab"/) }));
  assert.match(c, /opened a new tab \(tabId=(\d+)\)/);
  const newId = Number(c.match(/tabId=(\d+)/)[1]);
  assert.match(text(await A.call('get_page_text', {})), /Anvil[\s\S]*\$35\.00|\$35\.00/);
  const ctxA = text(await A.call('tabs_context', {}));
  assert.match(ctxA, new RegExp(`\\* tabId=${newId}`));
  assert.match(text(await A.call('tabs_close', { tabId: newId })), new RegExp(`Closed tabId=${newId}`));
  assert.doesNotMatch(text(await A.call('tabs_context', {})), new RegExp(`tabId=${newId}`));
});

test('file_upload works through an Upload button that builds its file input on click', async () => {
  await A.call('navigate', { url: `${base}/upload.html` });
  const tree = text(await A.call('read_page', {}));
  const files = [new URL('./fixtures/item.html', import.meta.url).pathname, new URL('./fixtures/list.html', import.meta.url).pathname];
  assert.match(text(await A.call('file_upload', { ref: ref(tree, /button "Upload asset"/), paths: files })), /Attached item\.html, list\.html/);
  assert.match(text(await A.call('get_page_text', {})), /item\.html:\d+,list\.html:\d+/);
  await assert.rejects(A.call('file_upload', { ref: ref(tree, /button "Does nothing"/), paths: files }), /did not open a file chooser/);
});

test('file_upload attaches to a file input inside a same-origin frame', async () => {
  await A.call('navigate', { url: `${base}/upload.html` });
  const tree = text(await A.call('read_page', {}));
  const file = new URL('./fixtures/item.html', import.meta.url).pathname;
  assert.match(text(await A.call('file_upload', { ref: ref(tree, /button "Frame file"/), paths: [file] })), /Attached item\.html/);
  const page = ctx.pages().find(p => p.url().includes('upload.html'));
  assert.equal(await page.frameLocator('#frame').locator('#innerOut').innerText(), 'item.html');
});

test('opacity-0 checkboxes are listed and named from their row; get_page_text keeps text outside main', async () => {
  await A.call('navigate', { url: `${base}/widgets.html` });
  const tree = text(await A.call('read_page', {}));
  await A.call('computer', { action: 'left_click', ref: ref(tree, /checkbox "buy milk"/) });
  assert.match(text(await A.call('get_page_text', {})), /1 items left/);
});

test('html5 drag and drop between refs', async () => {
  await A.call('navigate', { url: `${base}/widgets.html` });
  const tree = text(await A.call('read_page', {}));
  const r = text(await A.call('computer', { action: 'left_click_drag', start_ref: ref(tree, /draggable "A"/), ref: ref(tree, /draggable "B"/) }));
  assert.match(r, /html5 drag/);
  assert.match(text(await A.call('read_page', {})), /draggable "B"[\s\S]*draggable "A"/);
});

test('same-origin iframe content is readable and clickable', async () => {
  await A.call('navigate', { url: `${base}/widgets.html` });
  const tree = text(await A.call('read_page', {}));
  await A.call('computer', { action: 'type', ref: ref(tree, /textbox "Inner name"/), text: 'Ada' });
  await A.call('computer', { action: 'left_click', ref: ref(tree, /button "Send"/) });
  assert.match(text(await A.call('get_page_text', {})), /inner says Ada/);
});

test('file_upload attaches local files to a file input', async () => {
  await A.call('navigate', { url: `${base}/widgets.html` });
  const tree = text(await A.call('read_page', {}));
  const file = new URL('./fixtures/item.html', import.meta.url).pathname;
  assert.match(text(await A.call('file_upload', { ref: ref(tree, /button "Choose file"/), paths: [file] })), /Attached item\.html/);
  assert.match(text(await A.call('get_page_text', {})), new RegExp(`item\\.html:${fs.statSync(file).size}`));
});

test('browser_batch accepts flat items as well as {tool, args}', async () => {
  await A.call('navigate', { url: `${base}/form.html` });
  const tree = text(await A.call('read_page', {}));
  const out = text(await A.call('browser_batch', { actions: [
    { tool: 'computer', action: 'type', ref: ref(tree, /textbox "Name"/), text: 'Flat' },
    { tool: 'form_input', args: { ref: ref(tree, /combobox "Plan"/), value: 'Team' } },
  ] }));
  assert.match(out, /1\. computer type: Typed 4 chars/);
  assert.match(text(await A.call('read_page', {})), /textbox "Name" \[ref_\d+\] value="Flat"[\s\S]*value="Team"/);
});

test('bot-check pages are flagged instead of waited on', async () => {
  assert.match(text(await A.call('navigate', { url: `${base}/challenge.html` })), /bot-check \/ CAPTCHA page[\s\S]*request_user/);
});
