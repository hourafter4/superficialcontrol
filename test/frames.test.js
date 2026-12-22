import os from 'node:os';
// A frame of another site that is a layer over the page or a part a person would use (a consent wall) is read: its controls are listed under its iframe line with refs that carry the
// frame, and click, type and form_input take them. (theguardian.com for a visitor from the EU: the only thing on screen was a consent wall in a frame, `iframe (cross-origin, not readable:
// use a screenshot and coordinates)` was all the listing said, and a model without screenshots did 40 calls of clicks that went nowhere.)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { skip, unskip } from './clock.js';

const SC_HOME = `${os.tmpdir()}/sc-frames`;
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
  return line.match(/\[(ref_[\w]+)\]/)[1];
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fails = p => p.then(() => 'did not fail', e => e.message);
const open = async (page = 'covered-wall.html') => { const nav = text(await A.call('navigate', { url: `${base}/${page}` })); await sleep(600); return nav; };
const title = async () => text(await A.call('get_page_text', {})).split('\n')[0];
const frame = () => ctx.pages().find(p => p.url().includes('covered-wall') || p.url().includes('frame-pages')).frames().find(f => f.url().includes('consent-frame'));

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/frames' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
  A = new BrowserClient('frames');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

test('a consent wall in a frame of another site is the first thing listed, with its controls under it', async () => {
  await open();
  const lines = text(await A.call('read_page', { full: true })).split('\n');
  assert.match(lines[1], /^iframe "SP Consent Message" \[ref_\d+\] \(cross-origin; its controls follow\) at x=0 y=0 w=1280 h=800$/, 'first, as nothing under it can be clicked');
  assert.match(lines[2], /^heading "We value your privacy" \[ref_f\d+_\d+\] level=2$/);
  assert.match(lines[3], /^button "Accept all" \[ref_f\d+_\d+\]$/);
  assert.match(lines[4], /^button "Reject all and subscribe" \[ref_f\d+_\d+\]$/);
  assert.match(lines[5], /^button "Store and\/or access information on a device" \[ref_f\d+_\d+\]$/);
  assert.match(lines.join('\n'), /^link "Business" \[ref_\d+\]$/m, 'and the page behind it');
});

test('a click on a control of the frame is made in the frame: the consent is given, the wall goes, and the page is clickable', async () => {
  await open();
  const tree = text(await A.call('read_page', { full: true }));
  const said = text(await A.call('computer', { action: 'left_click', ref: ref(tree, /^button "Accept all"/) }));
  assert.equal(said.split('\n')[0], 'Clicked button "Accept all".');
  assert.doesNotMatch(said.split('\n').slice(1).join('\n'), /iframe|Accept all/, 'the wall is gone');
  assert.match(said, /^link "Business" \[ref_\d+\]$/m);
  assert.match(await title(), /frame says consent: accepted/);
  const out = text(await A.call('computer', { action: 'left_click', ref: ref(tree, /^link "Business"/) }));
  assert.match(out.split('\n')[0], /^Clicked link "Business"\. Page changed: /, 'the link that was behind it');
});

test('what a click in the frame changes in it is listed as what is new, and a field of the frame is typed into and set', async () => {
  await open();
  const tree = text(await A.call('read_page', { full: true }));
  const said = text(await A.call('computer', { action: 'left_click', ref: ref(tree, /^button "Store and\/or access/) }));
  assert.match(said, /^Page now: only what is new/m);
  assert.match(said, /^\+ textbox "Email for the newsletter" \[ref_f\d+_\d+\]$/m, said);
  const mail = ref(said, /^\+ textbox "Email for the newsletter"/);
  assert.match(text(await A.call('computer', { action: 'type', ref: mail, text: 'ada@example.org' })), /^Typed 15 chars\./);       // (the frame's page writes its title on each key: the reply lists what changed)
  assert.equal(await frame().evaluate(() => document.getElementById('mail').value), 'ada@example.org', 'in the field of the frame');
  assert.match(text(await A.call('form_input', { ref: mail, value: 'bo@example.org' })), /^textbox "Email for the newsletter": value set$/);
  assert.equal(await frame().evaluate(() => document.getElementById('mail').value), 'bo@example.org');
  assert.match(text(await A.call('read_page', { full: true })), /^textbox "Email for the newsletter" \[ref_f\d+_\d+\] value="bo@example.org"$/m);
});

test('read_page within a ref of the frame lists that control of the frame; within the iframe line, what is in the frame', async () => {
  await open();
  const tree = text(await A.call('read_page', { full: true }));
  const one = text(await A.call('read_page', { within: ref(tree, /^button "Accept all"/) }));
  assert.equal(one.split('\n').filter(l => /\[ref_/.test(l)).length, 1, one);
  assert.match(one, /^button "Accept all" \[ref_f\d+_\d+\]$/m);
  const inside = text(await A.call('read_page', { within: ref(tree, /^iframe "SP Consent Message"/) }));
  assert.match(inside, /^button "Accept all" \[ref_f\d+_\d+\]$/m, 'a frame is read through: its controls are in it');
  assert.doesNotMatch(inside, /link "Business"/, 'and the page behind it is not');
});

test('an ad, though it is big and of another site, is not read for the page', async () => {
  const nav = await open('frame-ad.html');
  assert.match(nav, /^iframe \(cross-origin, not readable: use a screenshot and coordinates\) at x=\d+ y=\d+ w=600 h=400$/m);
  assert.doesNotMatch(nav, /Accept all/);
});

test('find looks in the frame when the page has no words of what it is asked for', async () => {
  await open();
  const said = text(await A.call('find', { query: 'Accept all' }));
  assert.match(said, /^In the frame of another site ref_\d+:\n1 match for "Accept all":\nbutton "Accept all" \[ref_f\d+_\d+\]$/, said);
  const out = text(await A.call('computer', { action: 'left_click', ref: ref(said, /^button "Accept all"/) }));
  assert.equal(out.split('\n')[0], 'Clicked button "Accept all".');
  assert.match(await title(), /frame says consent: accepted/);
  assert.match(text(await A.call('find', { query: 'Nothing like this' })), /^Nothing on the page matches/, 'and says so when neither has it');
});

test('a ref of a frame that is gone is stale, and says so', async () => {
  await open();
  const tree = text(await A.call('read_page', { full: true }));
  const [accept, reject] = [/^button "Accept all"/, /^button "Reject all/].map(re => ref(tree, re));
  await A.call('computer', { action: 'left_click', ref: accept });
  assert.match(await fails(A.call('computer', { action: 'left_click', ref: reject })), /^ref_f\d+_\d+ is stale or not found/);
  assert.match(await fails(A.call('form_input', { ref: reject, value: 'x' })), /^ref_f\d+_\d+ is stale or not found/);
});

test('a layer of the page over the frame is what a click at a control of the frame would land on: it is not made, and the reply says so', async () => {
  await open('frame-layer.html');
  const tree = text(await A.call('read_page', { full: true }));
  assert.match(await fails(A.call('computer', { action: 'left_click', ref: ref(tree, /^button "Accept all"/) })),
    /^Not clicked: button "Accept all" is covered by <div\.scrim>\. Answer or close that first\.$/);
  assert.doesNotMatch(await title(), /consent/);
});

test('keys go to the focus, and when that is in the frame the reply says so', async () => {
  await open();
  const tree = text(await A.call('read_page', { full: true }));
  await A.call('computer', { action: 'left_click', ref: ref(tree, /^button "Reject all/) });
  const said = text(await A.call('computer', { action: 'key', text: 'End' }));
  assert.match(said, /The focus is in a frame of another site: keys go there, and this page cannot say what they did/);
});

// ---------- the frame is a site, and what is done in it is looked at before it is done ----------
const host = () => new URL(base).host;
const frameHost = () => `localhost:${new URL(base).port}`;
const set = o => sw.evaluate(o => chrome.storage.local.set(o), o);
const prompts = () => ctx.pages().filter(p => p.url().includes('permission.html'));
const press = (win, sel) => win.click(sel).catch(e => { if (!/closed/i.test(e.message)) throw e; });
async function answer(button) {
  const win = await ctx.waitForEvent('page', { predicate: p => p.url().includes('permission.html'), timeout: 20000 });
  await win.waitForSelector('#title');
  const asked = await win.textContent('#title');
  await press(win, `#${button}`);
  return asked;
}

test('in "ask" mode the user is asked about the host of the frame before it is read: a refusal leaves a line that says so, and "allow" lists it', async () => {
  await open();                                                        // (in "act": the frame is loaded)
  await set({ permMode: 'ask', sites: { [host()]: true } });           // (the page is allowed: the frame is another site)
  try {
    const [asked, refused] = await Promise.all([answer('deny'), A.call('read_page', { full: true }).then(text)]);
    assert.match(asked, new RegExp(frameHost().replace('.', '\\.')));
    assert.match(refused, /^iframe "SP Consent Message" \[ref_\d+\] \(cross-origin, not readable: the user has not allowed that site; use a screenshot and coordinates\) at x=0/m, refused);
    assert.doesNotMatch(refused, /Accept all/);
    const [, allowed] = await Promise.all([answer('session'), A.call('read_page', { full: true }).then(text)]);
    assert.match(allowed, /^button "Accept all" \[ref_f\d+_\d+\]$/m);
    assert.match(text(await A.call('read_page', { full: true })), /Accept all/, 'and it is not asked again');
  } finally { await set({ permMode: 'act', sites: {} }); }
});

test('a click in the frame goes through the check before an action: "Pay now" in a payment frame asks, and the answer is kept', async () => {
  await set({ confirmActions: 'money' });
  try {
    await A.call('navigate', { url: `${base}/frame-pay.html` });
    await sleep(600);
    const tree = text(await A.call('read_page', { full: true }));
    const pay = ref(tree, /^button "Pay now"/);
    const [asked, err] = await Promise.all([answer('deny'), A.call('computer', { action: 'left_click', ref: pay }).then(() => null, e => e)]);
    assert.match(asked, /click .Pay now./);
    assert.match(err?.message, /did not allow clicking .Pay now./);
    assert.doesNotMatch(await title(), /paid/, 'the button was not pressed');
    const [, out] = await Promise.all([answer('allow'), A.call('computer', { action: 'left_click', ref: pay })]);
    assert.match(text(out).split('\n')[0], /^Clicked button "Pay now"\./);
    await sleep(200);
    assert.match(await title(), /paid/, 'and it was, when the user allowed it');
  } finally { await set({ confirmActions: 'off' }); for (const p of prompts()) await p.close().catch(() => {}); }
});

// ---------- a control of the frame that is reached some other way is looked at in the frame too ----------
const done = () => ctx.pages().find(p => p.url().includes('account.html')).frames().find(f => f.url().includes('account-frame')).evaluate(() => document.getElementById('done').textContent);
const account = async (query = '') => { await open(`account.html${query}`); return text(await A.call('read_page', { full: true })); };
const asking = async fn => {
  await set({ confirmActions: 'money' });
  try { await fn(); } finally { await set({ confirmActions: 'off' }); for (const p of prompts()) await p.close().catch(() => {}); }
};
const file = new URL('./fixtures/item.html', import.meta.url).pathname;

test('an option that form_input picks in a dropdown of a frame of another site is looked at in the frame: "Delete account" asks', () => asking(async () => {
  const box = ref(await account(), /^combobox "Action"/);
  const [asked, err] = await Promise.all([answer('deny'), fails(A.call('form_input', { ref: box, value: 'Delete account' }))]);
  assert.match(asked, /click .Delete account./);
  assert.match(err, /did not allow clicking .Delete account./);
  assert.doesNotMatch(await done(), /picked/, 'not picked');
  assert.match(text(await A.call('form_input', { ref: box, value: 'Keep' })), /picked "Keep"/, 'and an option that does nothing of the kind does not ask');
  assert.equal(prompts().length, 0);
}));

test('a key press while the focus is in a frame of another site is looked at in that frame: Enter on its "Delete account" asks', () => asking(async () => {
  const tree = await account();
  await A.call('computer', { action: 'left_click', ref: ref(tree, /^textbox "Reason"/) });          // (the focus is in the frame)
  const [asked, err] = await Promise.all([answer('deny'), fails(A.call('computer', { action: 'key', text: 'Tab Enter' }))]);       // (Tab: on to the button)
  assert.match(asked, /press Enter on .Delete account./);
  assert.match(err, /did not allow pressing Enter on .Delete account./);
  const [again] = await Promise.all([answer('deny'), fails(A.call('computer', { action: 'key', text: 'Enter' }))]);       // (the first key of a call, which comes with the look of the page)
  assert.match(again, /press Enter on .Delete account./);
  assert.doesNotMatch(await done(), /deleted/, 'not pressed');
}));

test('typing with no ref while a password field of a frame of another site has the focus is looked at in that frame: "sensitive" asks', async () => {
  await A.call('computer', { action: 'left_click', ref: ref(await account(), /^textbox "Password"/) });       // (the focus is in the frame)
  await set({ permMode: 'sensitive', sites: {} });
  try {
    await sleep(100);
    const [asked, err] = await Promise.all([answer('deny'), fails(A.call('computer', { action: 'type', text: 'hunter22' }))]);
    assert.match(asked, /type into a password field/);
    assert.match(err, /did not allow .* to type into a password field/);
    const frame = ctx.pages().find(p => p.url().includes('account.html')).frames().find(f => f.url().includes('account-frame'));
    assert.equal(await frame.evaluate(() => document.getElementById('pw').value), '', 'not typed');
  } finally { await set({ permMode: 'act' }); for (const p of prompts()) await p.close().catch(() => {}); }
});

test('typing with the ref of the frame itself clicks its middle: a password field there is looked at in the frame too', async () => {
  const tree = await account();
  const frame = ctx.pages().find(p => p.url().includes('account.html')).frames().find(f => f.url().includes('account-frame'));
  await frame.evaluate(() => { document.getElementById('pw').style.cssText = 'position:fixed;left:250px;top:190px;width:200px;height:40px'; });       // (where a click on the iframe lands)
  await set({ permMode: 'sensitive', sites: {} });
  try {
    await sleep(100);
    const [asked, err] = await Promise.all([answer('deny'), fails(A.call('computer', { action: 'type', ref: ref(tree, /^iframe "Account form"/), text: 'hunter22' }))]);
    assert.match(asked, /type into a password field/);
    assert.match(err, /did not allow .* to type into a password field/);
    assert.equal(await frame.evaluate(() => document.getElementById('pw').value), '', 'not typed');
  } finally { await set({ permMode: 'act' }); for (const p of prompts()) await p.close().catch(() => {}); }
});

test('a key press with the focus on the page itself costs no look of its own, though a frame of the page is read', () => asking(async () => {
  await account();
  await sw.evaluate(() => {
    const run = chrome.scripting.executeScript.bind(chrome.scripting);
    globalThis.realRun = run;
    globalThis.aims = 0;
    chrome.scripting.executeScript = o => { if (o.args?.[0] === 'aim') aims++; return run(o); };
  });
  try {
    await A.call('computer', { action: 'key', text: 'Enter' });
    assert.equal(await sw.evaluate(() => aims), 0);
  } finally { await sw.evaluate(() => { chrome.scripting.executeScript = realRun; }); }
}));

test('file_upload on an input in a frame of another site is refused before the click: no chooser would come, and the browser would open its own file picker', async () => {
  const input = ref(await account(), /^button "Attach CV"/);
  const said = await fails(A.call('file_upload', { ref: input, paths: [file] }));
  assert.match(said, /^Not attached: button "Attach CV" is in a frame of another site/);
  assert.match(said, /request_user/);
  assert.doesNotMatch(await done(), /file clicked/, 'not clicked');
});

test('a frame of the same site on another address is in the page\'s process: its file input takes a file', async () => {
  const other = await serve();
  try {
    const input = ref(await account(`?origin=${encodeURIComponent(other.base)}`), /^button "Attach CV"/);
    assert.match(text(await A.call('file_upload', { ref: input, paths: [file] })), /^Attached item\.html to button "Attach CV"\./);
    assert.match(await done(), /file item\.html;/);
  } finally { other.srv.close(); }
});

// Last: the question about the frame's site is left unanswered for this session.
test('find while the user has not answered whether the frame\'s site is allowed says so, not that nothing matches', async t => {
  t.after(() => unskip(sw));
  const B = new BrowserClient('frames-find');          // (a session that has not been allowed the frame's site)
  try {
    await B.call('navigate', { url: `${base}/covered-wall.html` });       // (in "act", where nothing is asked)
    await sleep(600);
    await set({ permMode: 'ask', sites: { [host()]: true } });
    const said = B.call('find', { query: 'Accept all' }).then(text, e => e.message);
    const win = await ctx.waitForEvent('page', { predicate: p => p.url().includes('permission.html'), timeout: 20000 });
    await win.waitForSelector('#title');
    await skip(sw, 46000);                                  // (the 45 s that a call waits for an answer)
    assert.match(await said, /^Waiting for the user to allow frames-find on localhost:\d+: a prompt is open in the browser\./);
    await unskip(sw);
    await press(win, '#deny');
  } finally { B.close(); await set({ permMode: 'act', sites: {} }); }
});
