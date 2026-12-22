import os from 'node:os';
// End-to-end: real Chromium + extension + native host + socket client, against local fixture pages.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-e2e`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch, EXT_ID } = await import('./launch.js');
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

// ---------- the two ends of a drag ----------
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fails = p => p.then(() => 'did not fail', e => e.message);
const tabOf = name => ctx.pages().find(p => p.url().includes(name));
const open = async name => { await A.call('navigate', { url: `${base}/${name}` }); return text(await A.call('read_page', { full: true })); };
const local = name => new URL(`./fixtures/${name}`, import.meta.url).pathname;
const APART = /^Not dragged: both ends of a drag must be on screen together/;
const drag = args => A.call('computer', { action: 'left_click_drag', ...args });

test('a drag to a card just below the fold: going to it scrolls the page, and the first card is found again where it is now', async () => {
  const tree = await open('drag-scroll.html');
  const said = text(await drag({ start_ref: ref(tree, /button "Card A"/), ref: ref(tree, /button "Card Near"/) }));
  assert.match(said, /^Dragged button "Card A" to button "Card Near"/);
  assert.deepEqual(await tabOf('drag-scroll').evaluate(() => window.ev), ['mousedown:a', 'mouseup:near']);
});

test('a drag between a ref and a point works while nothing scrolls', async () => {
  const tree = await open('drag-scroll.html?point');
  const a = ref(tree, /button "Card A"/);
  await tabOf('drag-scroll').evaluate(() => scrollTo(0, 0));
  await drag({ start_ref: a, coordinate: [120, 700] });
  await drag({ start_coordinate: [120, 520], coordinate: [120, 700] });
  await drag({ start_coordinate: [120, 700], ref: a });
  assert.deepEqual(await tabOf('drag-scroll').evaluate(() => window.ev), ['mousedown:a', 'mouseup:DIV', 'mousedown:a', 'mouseup:DIV', 'mousedown:DIV', 'mouseup:a']);       // (the DIV is the page's empty space)
});

test('a drag whose two ends cannot be on screen together, or whose point is moved by going to its ref, is refused, and nothing is pressed', async () => {
  const tree = await open('drag-scroll.html?apart');
  const [a, near, far] = [/button "Card A"/, /button "Card Near"/, /button "Card Far"/].map(re => ref(tree, re));
  for (const args of [{ start_ref: a, ref: far }, { start_ref: far, ref: a }, { start_coordinate: [120, 520], ref: far }, { start_ref: far, coordinate: [120, 520] },
    { start_coordinate: [120, 520], ref: near }]) {
    await tabOf('drag-scroll').evaluate(() => scrollTo(0, 0));
    assert.match(await fails(drag(args)), APART, JSON.stringify(args));
  }
  assert.deepEqual(await tabOf('drag-scroll').evaluate(() => window.ev), []);
});

// ---------- files ----------
test('file_upload refuses several files for an input that takes one, as the file chooser does, and attaches none', async () => {
  const tree = await open('widgets.html');
  await assert.rejects(A.call('file_upload', { ref: ref(tree, /button "Choose file"/), paths: [local('item.html'), local('list.html')] }), /takes one file; got 2/);
  assert.equal(await tabOf('widgets.html').evaluate(() => document.getElementById('f').files.length), 0);
});

test('file_upload attaches to a file input inside a shadow root', async () => {
  const tree = await open('shadow-upload.html');
  assert.match(text(await A.call('file_upload', { ref: ref(tree, /button "Shadow file"/), paths: [local('item.html')] })), /^Attached item\.html/);
  assert.equal(await tabOf('shadow-upload').locator('#out').innerText(), 'item.html');
});

// ---------- the debugger ----------
test('two calls at the same moment on a tab in front both work: the debugger is attached once, and a failed attach is not kept', async () => {
  const sw = ctx.serviceWorkers()[0];
  await sw.evaluate(() => {
    const real = chrome.debugger.attach.bind(chrome.debugger);
    globalThis.realAttach = real;
    globalThis.attaches = 0;
    globalThis.failNext = false;
    chrome.debugger.attach = async (...x) => {
      attaches++;
      const fail = failNext;
      failNext = false;
      await new Promise(r => setTimeout(r, 200));          // (both calls are in while the first attach is under way)
      if (fail) throw new Error('no debugger today');
      return real(...x);
    };
  });
  const front = async query => {
    const made = text(await A.call('tabs_create', { url: `${base}/form.html?${query}`, foreground: true }));
    await sleep(500);
    return Number(made.match(/tabId=(\d+)/)[1]);
  };
  const both = tabId => Promise.all([A.call('computer', { action: 'screenshot', tabId }), A.call('computer', { action: 'left_click', coordinate: [30, 60], tabId })]
    .map(p => p.then(() => 'ok', e => e.message)));
  try {
    const one = await front('one');
    assert.deepEqual(await both(one), ['ok', 'ok']);
    const two = await front('two');
    await sw.evaluate(() => { failNext = true; });
    assert.deepEqual(await both(two), ['no debugger today', 'no debugger today']);       // (both waited for the one attach)
    assert.deepEqual(await both(two), ['ok', 'ok']);
    assert.equal(await sw.evaluate(() => attaches), 3);
    for (const tabId of [one, two]) await A.call('tabs_close', { tabId });
  } finally { await sw.evaluate(() => { chrome.debugger.attach = realAttach; }); }
});

// Chrome stops a service worker now and then, and the debugger stays on the tabs that it had. (Last: it takes the worker, and with it the sessions of the tests above.)
test('a tab that the worker before this one left the debugger on can be used again', async () => {
  const user = await ctx.newPage();
  await user.goto(`${base}/form.html?left-attached`);
  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${EXT_ID}/sidepanel.html`);
  const tabId = await panel.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, user.url());
  // A call as a run of the side panel makes it, without ending the run: the worker's debugger stays on the tab.
  const use = () => panel.evaluate(id => new Promise(res => {
    const port = chrome.runtime.connect({ name: 'panel' });
    port.onMessage.addListener(m => { if (m.id === 1) res(m.error ?? 'ok'); });
    port.postMessage({ id: 1, tool: 'computer', args: { action: 'screenshot' }, tabId: id, label: 'test' });
  }), tabId);
  assert.equal(await use(), 'ok');
  const cdp = await ctx.newCDPSession(panel);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await cdp.detach();
  await sleep(500);
  assert.equal(await use(), 'ok');
});
