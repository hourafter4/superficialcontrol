import os from 'node:os';
// Honest errors and forgiving inputs: a refusal says why and what to do instead; the slips models make most (a bare ref number,
// "Down Return", {tool: "wait"}, value for text) work; a click by coordinates says what it hit.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-inputs`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');
const { errorSays } = await import('../extension/actionlog.js');

let ctx, sw, srv, base, A;
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const ref = (tree, re) => {
  const line = tree.split('\n').find(l => re.test(l));
  assert.ok(line, `no line matching ${re} in:\n${tree}`);
  return line.match(/\[(ref_\d+)\]/)[1];
};
const timed = async p => { const t0 = performance.now(); const r = await p; return [r, performance.now() - t0]; };
const fields = async () => { const nav = text(await A.call('navigate', { url: `${base}/fields.html` })); return [nav, s => ref(nav, s)]; };
const pageText = async () => text(await A.call('get_page_text', {}));
const fails = p => p.then(() => 'did not fail', e => e.message);

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/inputs' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await new Promise(r => setTimeout(r, 100));
  A = new BrowserClient('inputs');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

// ---------- form_input ----------

test('form_input on a read-only field says the page sets it through its own control', async () => {
  const [, at] = await fields();
  const r = at(/textbox "Delivery date"/);
  assert.equal(await fails(A.call('form_input', { ref: r, value: '15 Mar 2027' })), `${r} is read-only; the page sets it through its own control (e.g. a date picker): use that`);
});

test('form_input on a disabled field says it is disabled', async () => {
  const [, at] = await fields();
  const r = at(/combobox "Frequency/);
  assert.match(await fails(A.call('form_input', { ref: r, value: 'Weekly' })), new RegExp(`^${r} is disabled`));
});

test('form_input on a switch or a checkbox widget clicks it when its state differs, and reports the state', async () => {
  const [, at] = await fields();
  const sw1 = at(/switch "Digests"/), cb = at(/checkbox "Announcements"/);
  assert.match(text(await A.call('form_input', { ref: sw1, value: true })), /switch "Digests": checked=true$/);
  assert.match(text(await A.call('form_input', { ref: sw1, value: true })), /checked=true$/, 'already on: left as it is');
  assert.match(text(await A.call('form_input', { ref: cb, value: false })), /checkbox "Announcements": checked=false$/);
  const tree = text(await A.call('read_page', { full: true }));
  assert.match(tree, /switch "Digests" \[ref_\d+\] checked/);
  assert.doesNotMatch(tree, /checkbox "Announcements" \[ref_\d+\] checked/);
});

test('form_input on something that is not a form field says to click it', async () => {
  const [, at] = await fields();
  const b = at(/button "Plain"/), sw1 = at(/switch "Digests"/);
  assert.equal(await fails(A.call('form_input', { ref: b, value: 'x' })), `${b} is a button, not a form field: click it instead`);
  assert.equal(await fails(A.call('form_input', { ref: sw1, value: 'weekly' })), `${sw1} is a switch, not a form field: click it instead`);
});

// ---------- computer ----------

test('type accepts value for text, and says what it needs when it has neither', async () => {
  const [, at] = await fields();
  const r = at(/textbox "Name"/);
  assert.match(text(await A.call('computer', { action: 'type', ref: r, value: 'Ada' })), /^Typed 3 chars\./);
  assert.match(text(await A.call('read_page', { full: true })), /textbox "Name" \[ref_\d+\] value="Ada"/);
  assert.equal(await fails(A.call('computer', { action: 'type', ref: r })), 'type needs text');
});

test('a ref may be written as its number, or without the underscore', async () => {
  const [, at] = await fields();
  const n = at(/button "Plain"/).replace('ref_', '');
  await A.call('computer', { action: 'left_click', ref: n });
  await A.call('computer', { action: 'left_click', ref: `ref${n}` });
  await A.call('computer', { action: 'left_click', ref: `REF_${n}` });
  assert.match(await pageText(), /plain plain plain/);
  assert.match(await fails(A.call('computer', { action: 'left_click', ref: 'button' })), /not a ref: refs look like ref_27/);
  assert.match(await fails(A.call('computer', { action: 'left_click', ref: '9999' })), /ref_9999 is stale or not found/);
});

test('keys: Down, Up, Left, Right, Return, Esc, Del, PgDn, PgUp are the keys they say, and several can be given at once', async () => {
  const [, at] = await fields();
  await A.call('computer', { action: 'left_click', ref: at(/textbox "Keys"/) });
  await A.call('computer', { action: 'key', text: 'Down Return' });
  await A.call('computer', { action: 'key', text: 'Up Left Right Esc Del PgDn PgUp' });
  assert.match(await pageText(), /ArrowDown Enter ArrowUp ArrowLeft ArrowRight Escape Delete PageDown PageUp/);
  await assert.rejects(A.call('computer', { action: 'key', text: 'Sideways' }), /unknown key "Sideways"/);
});

test('key takes the keys as text, value or key, and says what it needs when it has none', async () => {
  const [, at] = await fields();
  await A.call('computer', { action: 'left_click', ref: at(/textbox "Keys"/) });
  assert.match(text(await A.call('computer', { action: 'key', value: 'Down' })), /^Pressed Down\./);
  assert.match(text(await A.call('computer', { action: 'key', key: 'Return' })), /^Pressed Return\./);
  assert.match(await pageText(), /ArrowDown Enter/);
  const hint = 'key needs text, e.g. {action: "key", text: "Escape"}';
  assert.equal(await fails(A.call('computer', { action: 'key' })), hint);
  assert.equal(await fails(A.call('computer', { action: 'key', text: '  ' })), hint);
});

test('a missing or misnamed argument gets a one-line usage hint, never a JavaScript error', async () => {
  await fields();
  const cases = [
    ['navigate', {}], ['form_input', {}], ['form_input', { ref: 'ref_1' }], ['file_upload', {}], ['file_upload', { ref: 'ref_1' }],
    ['browser_batch', {}], ['browser_batch', { actions: [null] }], ['browser_batch', { actions: [{}] }],
    ['computer', {}], ['computer', { action: 'nope' }],
    ...['left_click', 'double_click', 'triple_click', 'right_click', 'hover'].map(action => ['computer', { action }]),
    ['computer', { action: 'left_click', coordinate: [5] }], ['computer', { action: 'left_click', coordinate: 'a' }],
    ['computer', { action: 'left_click_drag' }], ['computer', { action: 'left_click_drag', start_coordinate: [1, 1] }],
    ['computer', { action: 'type' }], ['computer', { action: 'key' }], ['computer', { action: 'scroll', scroll_direction: 'sideways' }],
  ];
  for (const [tool, args] of cases) {
    const msg = await A.call(tool, args).then(c => `RETURNED ${text(c)}`, e => e.message);       // a batch reports what failed in its text
    assert.doesNotMatch(msg, /Cannot read|undefined|not iterable|not a function|TypeError/, `${tool} ${JSON.stringify(args)}: ${msg}`);
    assert.match(msg, tool === 'browser_batch' && args.actions ? /^RETURNED 1\. FAILED an action needs a tool/ : /^[a-z_]+ needs |^unknown action |^coordinate must|^scroll_direction must/, `${tool} ${JSON.stringify(args)}: ${msg}`);
    assert.ok(msg.length < 240, `${tool} ${JSON.stringify(args)}: ${msg}`);
  }
  assert.match(await fails(A.call('computer', { action: 'nope' })), /left_click.*screenshot/, 'it names the actions there are');
});

test('computer takes click, double-click and Right Click for the actions they mean, and a ref as [ref_N]', async () => {
  const [, at] = await fields();
  const r = at(/button "Plain"/);
  assert.match(text(await A.call('computer', { action: 'click', ref: r })), /^Clicked button "Plain"\./);
  await A.call('computer', { action: 'double-click', ref: `[${r}]` });
  await A.call('computer', { action: 'Right Click', ref: r });
  assert.match(await pageText(), /plain plain plain/);
});

test('tabs_context says what the extension can do when asked, for the bridge to know what it may send', async () => {
  assert.equal(text(await A.call('tabs_context', { caps: true })), 'sc-caps {"caps":["to_text","find","expect","fields","download","within"]}');
});

test('a click by coordinates says what it hit: the nearest listed element with its ref, else its tag and text', async () => {
  await fields();
  const pub = text(await A.call('computer', { action: 'left_click', coordinate: [410, 440] }));
  const m = pub.match(/^Clicked \(410, 440\) on button "Publish changes" \[(ref_\d+)\]\./);
  assert.ok(m, pub);
  assert.match(await pageText(), /published/);
  await A.call('computer', { action: 'left_click', ref: m[1] });              // the ref it named is good
  assert.match(await pageText(), /published published/);
  assert.match(text(await A.call('computer', { action: 'left_click', coordinate: [410, 500] })), /^Clicked \(410, 500\) on <div> "Plain text box"\./);
  assert.match(text(await A.call('computer', { action: 'left_click', coordinate: [1000, 700] })), /^Clicked \(1000, 700\) on <html>\./);
  assert.match(text(await A.call('computer', { action: 'hover', coordinate: [410, 440] })), /^Hovering \(410, 440\) on button "Publish changes" \[ref_\d+\]\./);
});

test('a scroll by coordinates does not look up what is there: its reply would not use it', async () => {
  await fields();
  await sw.evaluate(() => {
    const run = chrome.scripting.executeScript.bind(chrome.scripting);
    globalThis.looked = 0;
    globalThis.realRun = run;
    chrome.scripting.executeScript = opts => { if (opts.args?.[0] === 'hit') looked++; return run(opts); };
  });
  try {
    assert.match(text(await A.call('computer', { action: 'scroll', coordinate: [410, 440], scroll_direction: 'down' })), /^Scrolled down\./);
    assert.equal(await sw.evaluate(() => looked), 0);
    await A.call('computer', { action: 'hover', coordinate: [410, 440] });
    assert.equal(await sw.evaluate(() => looked), 1, 'a hover names what is there');
  } finally {
    await sw.evaluate(() => { chrome.scripting.executeScript = realRun; });
  }
});

// ---------- browser_batch ----------

test('browser_batch takes a computer action as the tool: {tool: "wait"}', async () => {
  const [, at] = await fields();
  const out = text(await A.call('browser_batch', { actions: [
    { tool: 'wait', duration: 0.1 },
    { tool: 'left_click', ref: at(/button "Plain"/) },
    { tool: 'scroll', scroll_direction: 'down' },
    { tool: 'key', text: 'Tab' },
  ] }));
  assert.match(out, /^1\. computer wait: Waited\.\n2\. computer left_click: Clicked button "Plain"\.\n3\. computer scroll: Scrolled down\.\n4\. computer key: Pressed Tab\./);
  assert.match(await pageText(), /plain/);
});

// ---------- navigate ----------

// Weak models write the url as JSON: {"url":"https://x"} or "https://x". The bridge unwraps it (compat.test.js); so does the extension, for a bridge that does not.
test('a url wrapped in JSON is the address inside: navigate, back, tabs_create, and the browser\'s own pages are still refused', async () => {
  assert.match(text(await A.call('navigate', { url: `{"url":"${base}/list.html"}` })), /^Navigated\. Catalogue — \S+\/list\.html/);
  assert.match(text(await A.call('navigate', { url: JSON.stringify(`${base}/form.html`) })), /^Navigated\. Signup form — \S+\/form\.html/);
  assert.match(text(await A.call('navigate', { url: JSON.stringify('back') })), /^Navigated\. Catalogue — \S+\/list\.html/);
  const made = text(await A.call('tabs_create', { url: `{"url":"${base}/fields.html"}` }));
  assert.match(made, /^Created tabId=\d+/);
  // tabs_create returns before the new tab has committed its page: until it has, tabs_context lists it as "(untitled) — " with no address.
  const onFields = new RegExp(`\\* tabId=${made.match(/\d+/)[0]} .* — \\S+/fields\\.html`);
  let listed = '';
  for (let i = 0; i < 100 && !onFields.test(listed = text(await A.call('tabs_context', {}))); i++) await new Promise(r => setTimeout(r, 100));
  assert.match(listed, onFields, 'the new tab is on that page');
  assert.match(await fails(A.call('navigate', { url: '{"url":"chrome://version"}' })), /off limits/);
  assert.match(text(await A.call('navigate', { url: `${base}/list.html?q={"a":1}` })), /^Navigated\. Catalogue — \S+\/list\.html\?q=/, 'an address that has braces in it is not wrapped');
});

// ---------- pages an extension cannot use ----------

test('pages the browser keeps to itself are refused at once, with one clear line', async () => {
  for (const [url, says] of [[`view-source:${base}/form.html`, /view-source/], ['chrome://version', /off limits/], ['chrome-extension://abc/x.html', /off limits/],
    ['https://chromewebstore.google.com/detail/x', /Chrome Web Store/]]) {
    const [msg, ms] = await timed(fails(A.call('navigate', { url })));
    assert.match(msg, says, url);
    assert.match(msg, /off limits/, url);
    assert.ok(ms < 1500, `${url} took ${Math.round(ms)} ms`);
    assert.match(await fails(A.call('tabs_create', { url })), /off limits/, url);
  }
});

test('only the browser\'s own pages are refused: a look-alike address is a site, and about:blank is a page', async () => {
  for (const url of ['edge://settings', 'brave://settings', 'about:version']) assert.match(await fails(A.call('navigate', { url })), /off limits/, url);
  assert.doesNotMatch(await fails(A.call('navigate', { url: 'https://chromewebstore.google.com.invalid/detail/x' })), /Web Store|off limits/);
  assert.match(text(await A.call('navigate', { url: 'about:blank' })), /^Navigated\./);
});

test('a tool name that is not a tool is unknown, even when every object has it', async () => {
  assert.equal(await fails(A.call('constructor', {})), 'unknown tool "constructor"');
  assert.equal(await fails(A.call('toString', {})), 'unknown tool "toString"');
});

test('a read on a tab that sits on such a page fails at once, saying so', async () => {
  await A.call('navigate', { url: `${base}/form.html` });
  const id = await sw.evaluate(async u => (await chrome.tabs.query({ url: u + '*' }))[0].id, `${base}/form.html`);
  await sw.evaluate(([id, url]) => chrome.tabs.update(id, { url }), [id, `view-source:${base}/form.html`]);
  await new Promise(r => setTimeout(r, 600));
  for (const call of [() => A.call('read_page', {}), () => A.call('get_page_text', {}), () => A.call('computer', { action: 'left_click', coordinate: [5, 5] })]) {
    const [msg, ms] = await timed(fails(call()));
    assert.match(msg, /^extensions cannot read this page/);
    assert.ok(ms < 1500, `took ${Math.round(ms)} ms`);
  }
  assert.match(text(await A.call('tabs_create', { url: `${base}/form.html` })), /Created tabId=\d+/, 'another tab is the way out');
});

// ---------- what the keys, a wait and a point are ----------
const nameBox = () => ctx.pages().find(p => p.url().includes('fields.html'));
const selected = () => nameBox().evaluate(() => { const n = document.getElementById('name'); return [n.value, n.selectionEnd - n.selectionStart]; });

test('keys: command, ControlOrMeta, option, super and win are the modifiers they say; an unknown one is refused, and nothing is typed', async () => {
  const [, at] = await fields();
  await A.call('computer', { action: 'type', ref: at(/textbox "Name"/), text: 'hello' });
  await nameBox().evaluate(() => {
    window.mods = [];
    document.getElementById('name').addEventListener('keydown', e => window.mods.push(['altKey', 'ctrlKey', 'metaKey'].filter(k => e[k]).join()));
  });
  const mac = process.platform === 'darwin';
  for (const [key, mod] of [['Command+a', 'metaKey'], ['ControlOrMeta+a', mac ? 'metaKey' : 'ctrlKey'], ['Super+a', 'metaKey'], ['Win+a', 'metaKey']]) {
    await nameBox().evaluate(() => { document.getElementById('name').setSelectionRange(5, 5); window.mods.length = 0; });
    await A.call('computer', { action: 'key', text: key });
    assert.deepEqual(await selected(), ['hello', 5], `${key} selects all, and types no "a"`);
    assert.deepEqual(await nameBox().evaluate(() => window.mods), [mod], key);
  }
  await nameBox().evaluate(() => { window.mods.length = 0; });
  await A.call('computer', { action: 'key', text: 'Option+Left' });
  assert.deepEqual(await nameBox().evaluate(() => window.mods), ['altKey'], 'option is alt');
  await nameBox().evaluate(() => { window.mods.length = 0; document.getElementById('name').setSelectionRange(5, 5); });
  assert.match(await fails(A.call('computer', { action: 'key', text: 'Hyper+a' })), /^unknown modifier "Hyper" in "Hyper\+a"/);
  assert.deepEqual(await selected(), ['hello', 0]);
  assert.deepEqual(await nameBox().evaluate(() => window.mods), [], 'no key went to the page');
  // in the action log a shortcut is named, as ctrl+a is, and not counted as so many characters
  await new Promise(r => setTimeout(r, 2500));
  const { actionLog } = await sw.evaluate(() => chrome.storage.local.get('actionLog'));
  assert.ok(actionLog.some(e => e.note === 'Command+a'), JSON.stringify(actionLog.filter(e => e.act === 'key').map(e => e.note)));
});

test('ctrl or cmd with shift+z redoes what ctrl or cmd+z undid', async () => {
  const [, at] = await fields();
  await A.call('computer', { action: 'type', ref: at(/textbox "Name"/), text: 'Ada' });
  for (const mod of ['ctrl', 'cmd']) {
    await A.call('computer', { action: 'key', text: `${mod}+z` });
    assert.notEqual((await selected())[0], 'Ada', `${mod}+z`);
    await A.call('computer', { action: 'key', text: `${mod}+shift+z` });
    assert.equal((await selected())[0], 'Ada', `${mod}+shift+z`);
  }
});

test('an unknown key is quoted so that the action log leaves it out, a backslash and all', async () => {
  const said = await fails(A.call('computer', { action: 'key', text: 'hunter2\\' }));
  assert.equal(said, 'unknown key "hunter2\\\\"');
  assert.doesNotMatch(errorSays(new Error(said)), /hunter2/);
});

test('wait says when it waited less than was asked: 10 s is the most for one call', async () => {
  await fields();
  assert.equal(text(await A.call('computer', { action: 'wait', duration: 0.1 })), 'Waited.');
  const [said, ms] = await timed(A.call('computer', { action: 'wait', duration: 60 }));
  assert.equal(text(said), 'Waited 10 s, the most that one call can wait (60 s was asked for).');
  assert.ok(ms < 20000, `${Math.round(ms)} ms`);
});

test('a click, or typing, at a point outside the window is refused with the size of the window, which is what a screenshot shows', async () => {
  await fields();
  assert.equal(await fails(A.call('computer', { action: 'left_click', coordinate: [5000, 5000] })),
    "(5000, 5000) is outside the page's window, which is 1280x800: take a point that a screenshot shows.");
  for (const [action, coordinate] of [['double_click', [1280, 400]], ['right_click', [400, 800]], ['triple_click', [-5, 20]], ['type', [20, 5000]]])
    assert.match(await fails(A.call('computer', { action, coordinate, text: 'x' })), /is outside the page's window, which is 1280x800/, `${action} ${coordinate}`);
  assert.match(await fails(A.call('computer', { action: 'left_click_drag', start_coordinate: [10, 10], coordinate: [5000, 10] })), /is outside the page's window/);
  assert.match(text(await A.call('computer', { action: 'left_click', coordinate: [1279, 799] })), /^Clicked \(1279, 799\)/, 'the last pixel is in it');
});
