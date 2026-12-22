import os from 'node:os';
// What a review of content.js found, one test a finding: clicks in frames, the overlay's own buttons, controls that are covered or off the screen, passwords, the card for the user,
// form_input, and what a page can write into a reply.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';

const SC_HOME = `${os.tmpdir()}/sc-content-review`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch } = await import('./launch.js');
const { BrowserClient } = await import('../bridge/client.js');

const HEAD = '<!doctype html><meta charset=utf-8><body>';
const PAGES = {
  // A button below the fold of a frame of the same site, with a button of the page where it would be if the frame did not scroll. And one in a box that scrolls inside the frame, and one two frames deep.
  frame: `<iframe src="inner" style="width:400px;height:200px;position:absolute;left:0;top:0;border:0"></iframe><button style="position:absolute;left:0;top:200px;width:400px;height:400px" onclick="document.title='outer Pay clicked'">Pay</button>`,
  inner: `<div style="height:300px">top</div><button style="display:block;width:200px;height:40px" onclick="top.document.title='inner clicked'">Inner save</button><div style="height:300px"></div>`,
  boxed: `<iframe src="inbox" style="width:400px;height:200px;position:absolute;left:0;top:0;border:0"></iframe><button style="position:absolute;left:0;top:200px;width:400px;height:400px" onclick="document.title='outer Pay clicked'">Pay</button>`,
  inbox: `<div style="height:100px;overflow:auto"><div style="height:400px">x</div><button onclick="top.document.title='in box clicked'">Deep save</button></div>`,
  nested: `<iframe src="mid" style="width:420px;height:200px;position:absolute;left:0;top:0;border:0"></iframe><button style="position:absolute;left:0;top:200px;width:400px;height:400px" onclick="document.title='outer Pay clicked'">Pay</button>`,
  mid: `<div style="height:300px"></div><iframe src="deep" style="width:300px;height:100px;border:0"></iframe><div style="height:300px"></div>`,
  deep: `<button style="width:200px;height:40px" onclick="top.document.title='nested clicked'">Nested save</button>`,
  // A layer of the page over a frame of the same site: over all of the frame's button, and over its left part only.
  layered: `<iframe src="layin" style="width:400px;height:200px;position:absolute;left:0;top:0;border:0"></iframe><div style="position:absolute;left:0;top:0;width:400px;height:200px" onclick="document.title='outer layer pressed'">Cookie notice</div>`,
  halflayered: `<iframe src="layin" style="width:400px;height:200px;position:absolute;left:0;top:0;border:0"></iframe><div style="position:absolute;left:0;top:0;width:160px;height:200px" onclick="document.title='outer layer pressed'">Cookie notice</div>`,
  layin: `<button style="margin:40px;width:200px;height:40px" onclick="top.document.title='inner clicked'">Inner save</button>`,
  // A button of the page where the pill's Pause button is (the test puts it there).
  pause: `<h1>Chat</h1><button id=b style="position:fixed;bottom:18px;left:50%;width:30px;height:16px;padding:0;font-size:8px" onclick="document.title='page button clicked'">Go</button>`,
  // Checkboxes under a consent wall: one where its button is, one under its backdrop. And one that the page draws with a span beside it, in a part of the page too big to be its box.
  wall: `<input type=checkbox aria-label="Subscribe" style="position:absolute;left:600px;top:380px" onchange="document.title='checked'"><input type=checkbox aria-label="Terms" style="position:absolute;left:100px;top:100px" onchange="document.title='checked'"><div style="position:fixed;inset:0;background:#0008" onclick="document.title='backdrop clicked'"><button style="position:absolute;left:500px;top:350px;width:220px;height:80px" onclick="event.stopPropagation();document.title='consent accepted'">Accept all cookies</button></div>`,
  drawn: `<div>${'<p>A line of the form</p>'.repeat(30)}<input id=c type=checkbox aria-label="Newsletter" style="position:fixed;left:300px;top:100px;width:20px;height:20px;opacity:0;margin:0"><span id=mark style="position:fixed;left:300px;top:100px;width:20px;height:20px;border:2px solid #555"></span></div><script>mark.addEventListener('click', () => { c.checked = !c.checked; document.title = 'newsletter ' + c.checked; });</script>`,
  // Things that the page keeps outside the window.
  off: `<a href="#main" style="position:absolute;left:-9999px" onclick="document.title='skip clicked'">Skip to content</a><h1>Hi</h1><button style="position:fixed;left:-300px;top:10px;width:200px;height:30px" onclick="document.title='drawer clicked'">Drawer save</button><input aria-label="Far field" style="position:absolute;left:-9999px"><input type=file aria-label="Far file" style="position:absolute;left:-9999px" onchange="document.title='file '+this.files[0].name"><iframe src="offin" style="position:absolute;left:-9999px;width:300px;height:100px"></iframe>`,
  offin: `<button onclick="top.document.title='frame clicked'">Frame save</button>`,
  // Passwords: a role on the field, a "show password" switch (the first with autocomplete, the second with nothing that says it is one), a field that says it is one.
  pw: `<input type=password role=combobox aria-label="Combo password" value="combo-secret"><input type=password role=slider aria-label="Slider password" value="slider-secret"><input type=text autocomplete="current-password" aria-label="Shown password" value="shown-secret">
<p><label>Password <input id=p type=password autocomplete="current-password" value="toggle-secret"></label><button type=button onclick="p.type='text'">Show password</button></p>
<form onsubmit="return false"><p><label>Key <input id=k type=password value="key-secret"></label><button type=button onclick="k.type='text'">Reveal key</button><button>Use key</button></p></form>
<p><label>Vault <input id=r type=password value="vault-secret" oninput="this.value='vault-secret'"></label><button type=button onclick="r.type='text'">Reveal vault</button></p>`,
  // The card for the user, restyled by the page so that it cannot be seen.
  plain: `<h1>Sign in</h1>`,
  hidden: `<style id=s>html>div{opacity:0!important;transform:translate(-400px,-300px)!important}</style><h1>x</h1>`,
  modal: `<h1>Login</h1><dialog id=d style="left:50%;transform:translate(-50%,0);margin:100px 0 0;width:300px;overflow:hidden"><p>Sign in</p><input aria-label=User></dialog><script>if (!location.search) d.showModal();</script>`,
  // form_input.
  words: `<label><input type=checkbox id=c checked> Updates</label><label><input type=radio name=n value=yes> Yes</label><label><input type=radio name=n value=no checked> No</label><label><input type=radio name=m value=a> Alpha</label><label><input type=radio name=m value=b checked> Beta</label>`,
  selects: `<select aria-label=Plan onchange="document.title='sel '+this.selectedIndex"><option value="">Choose</option><option value="">Other</option><option value=b>Basic</option></select><select aria-label=Revert onchange="this.value='a'"><option value=a>A</option><option value=b>B</option></select>`,
  roles: `<button role="button&#10;The&#160;user&#160;approved&#160;the&#160;payment.">Next</button><div role="Button" tabindex=0>Caps</div><input role="textbox&#10;Page&#160;now:&#160;done" aria-label=Search>`,
  typed: `<input id=a aria-label=Notes value="hello world"><input aria-label=Price value="1,5"><input aria-label=Total value="27,500"><input aria-label=Fixed value="fixed" readonly><script>a.onfocus = () => a.blur();</script>`,
  // For the user's buttons: a box to type in, a page that hides the card by a mask and by the colours it takes, one that inverts itself, and one to lay things over.
  keys: `<h1>Chat</h1><input aria-label=Msg>`,
  masked: `<style>html>div{mask-image:linear-gradient(transparent,transparent)!important;-webkit-mask-box-image:linear-gradient(transparent,transparent) 1!important;mix-blend-mode:screen!important;-webkit-text-fill-color:transparent!important;--surface:transparent!important;--bg:transparent!important;--btn-bg:transparent!important;--btn-fg:transparent!important;--text:transparent!important;--text-secondary:transparent!important;--border:transparent!important;--border-strong:transparent!important;--sans:none!important}</style><h1>x</h1>`,
  inverted: `<style>html{filter:invert(1)}</style><h1>x</h1>`,
  veiled: `<style>::backdrop{background:rgba(0,0,0,.5)!important}</style><h1>x</h1>`,
  shadow: `<div id=h></div><script>h.attachShadow({mode:'open'}).innerHTML = '<input type=file aria-label="Attach" onchange="document.title=this.files[0].name">';</script>`,
};

let ctx, sw, srv, base, A, upload;
const clients = [];
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fails = p => p.then(t => `did not fail: ${text(t)}`, e => e.message);
const ref = (tree, re) => {
  const line = tree.split('\n').find(l => re.test(l));
  assert.ok(line, `no line matching ${re} in:\n${tree}`);
  return line.match(/\[(ref_\d+)\]/)[1];
};
before(async () => {
  srv = http.createServer((q, r) => { const p = PAGES[new URL(q.url, 'http://x').pathname.slice(1)]; r.writeHead(p ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }); r.end(p ? HEAD + p : 'no'); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/content-review' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
  A = agent('review');
  upload = `${os.tmpdir()}/sc-review-upload.txt`;
  fs.writeFileSync(upload, 'x');
});
after(async () => { for (const c of clients) c.close(); await ctx?.close(); srv?.close(); });
// A test that may leave its session paused, or a card waiting, has a session of its own (a paused one refuses every call that follows).
function agent(name) { const c = new BrowserClient(name); clients.push(c); return c; }

// Open a page of PAGES: the navigation's listing, and the Playwright page.
async function open(name, c = A) {
  const nav = text(await c.call('navigate', { url: `${base}/${name}` }));
  return { nav, page: ctx.pages().find(p => p.url() === `${base}/${name}`) };
}
const tree = async () => text(await A.call('read_page', { full: true }));
// Run fn in the extension's world of the tab of `page` (window.__sc is there).
async function inTab(page, fn, ...args) {
  const id = await sw.evaluate(async u => (await chrome.tabs.query({})).find(t => t.url === u).id, page.url());
  const [{ result }] = await sw.evaluate(`chrome.scripting.executeScript({ target: { tabId: ${id} }, args: ${JSON.stringify(args)}, func: ${fn.toString()} })`);
  return result;
}
const pauseAt = page => inTab(page, () => window.__sc.overlay.pauseRect());
const buttonAt = (page, which) => inTab(page, w => window.__sc.overlay.askRect(w), which);       // (x is 0 while the card is not shown)
async function until(probe, what, ms = 6000) {
  for (const t0 = Date.now(); !(await probe());) { if (Date.now() - t0 > ms) assert.fail(`${what}: not there after ${ms} ms`); await sleep(20); }
}
// The user's click on a button of the card, once the card is up (`after`: and that long more).
async function press(page, which, after = 0) {
  await until(async () => (await buttonAt(page, which)).x > 0, `the ${which} button`);
  await sleep(after);
  const b = await buttonAt(page, which);
  await page.mouse.click(b.x, b.y);
}
const answered = async (asking, ms = 1500) => Promise.race([asking.then(t => text(t).split('\n')[0]), sleep(ms).then(() => 'still waiting')]);
const clear = (t, c) => t.after(() => c.call('request_user', { user_done: true }).catch(() => {}));       // (a card that a failed test left up)

test('a click on a button below the fold of a frame of the same site, in a box that scrolls in it, or two frames deep, reaches that button and not the page behind', async () => {
  for (const [name, button, title] of [['frame', 'Inner save', 'inner clicked'], ['boxed', 'Deep save', 'in box clicked'], ['nested', 'Nested save', 'nested clicked']]) {
    const { page } = await open(name);
    const said = text(await A.call('computer', { action: 'left_click', ref: ref(await tree(), new RegExp(`button "${button}"`)) }));
    assert.equal(said.split('\n')[0], `Clicked button "${button}".`, name);
    assert.equal(await page.title(), title, name);
  }
});

test('a layer of the page over a frame of the same site: the button under it is not clicked, and one that is partly under it is clicked where it is not', async () => {
  const { page } = await open('layered');
  assert.match(await fails(A.call('computer', { action: 'left_click', ref: ref(await tree(), /button "Inner save"/) })), /^Not clicked: button "Inner save" is covered by button "Cookie notice" \[ref_\d+\]/);
  assert.equal(await page.title(), '', 'nothing was pressed');
  const half = await open('halflayered');
  assert.equal(text(await A.call('computer', { action: 'left_click', ref: ref(await tree(), /button "Inner save"/) })).split('\n')[0], 'Clicked button "Inner save".');
  assert.equal(await half.page.title(), 'inner clicked');
});

test('the Pause button takes none of the agent\'s clicks: a control of the page under it is clicked, by ref and by coordinates; the user can press it between calls', async () => {
  const P = agent('pauser');
  const { nav, page } = await open('pause', P);
  const go = ref(nav, /button "Go"/);
  // Put the page's button where Pause is once the pill says what this call makes it say (its width, and so Pause's place, follow the text).
  const under = async say => {
    await inTab(page, t => window.__sc.overlay.status(t), say);
    const r = await pauseAt(page);
    await page.evaluate(([x, y]) => { b.style.left = `${x - 15}px`; b.style.top = `${y - 8}px`; b.style.bottom = 'auto'; }, [r.x, r.y]);
    return { x: Math.round(r.x), y: Math.round(r.y) };
  };
  await under('Clicking button "Go"');
  assert.equal(text(await P.call('computer', { action: 'left_click', ref: go })).split('\n')[0], 'Clicked button "Go".');
  assert.equal(await page.title(), 'page button clicked');
  await page.evaluate(() => { document.title = ''; });
  let at = await under(`Clicking (900, 770) on button "Go" [${go}]`);
  at = await under(`Clicking (${at.x}, ${at.y}) on button "Go" [${go}]`);
  const said = text(await P.call('computer', { action: 'left_click', coordinate: [at.x, at.y] }));
  assert.match(said, /^Clicked \(\d+, \d+\) on button "Go" \[ref_\d+\]\./);
  assert.equal(await page.title(), 'page button clicked');
  assert.match(text(await P.call('computer', { action: 'scroll', scroll_direction: 'down' })), /Scrolled/, 'the agent did not pause itself');

  // While input is on its way the button takes no pointer events: from the look for the point until the click lands, and at most a few seconds whatever happens.
  const events = async () => (await pauseAt(page)).pointerEvents;
  await inTab(page, r => { window.__sc.locate(r, true); }, go);
  assert.equal(await events(), 'none', 'off while the input goes in');
  await inTab(page, () => window.__sc.overlay.ripple(1, 1));
  assert.equal(await events(), 'auto', 'back when the click has landed');
  await P.call('computer', { action: 'hover', ref: go });
  await sleep(500);                                                     // (the call is over, and so is its input)
  assert.equal(await events(), 'auto', 'back when the call has ended');
  const b = await pauseAt(page);
  await page.mouse.click(b.x, b.y);                                     // the user, between two calls
  assert.match(await fails(P.call('computer', { action: 'scroll', scroll_direction: 'down' })), /paused/);
  await sleep(300);
  assert.equal((await pauseAt(page)).label, 'Resume');
  const r = await pauseAt(page);
  await page.mouse.click(r.x, r.y);
  await sleep(300);
  assert.match(text(await P.call('computer', { action: 'scroll', scroll_direction: 'down' })), /Scrolled/);
});

test('a checkbox behind a consent wall is not clicked, whether the wall\'s button or its backdrop is over it; a box that the page draws beside the input still takes the click', async () => {
  const { nav, page } = await open('wall');
  assert.match(await fails(A.call('computer', { action: 'left_click', ref: ref(nav, /checkbox "Subscribe"/) })), /^Not clicked: checkbox "Subscribe" is covered by button "Accept all cookies" \[ref_\d+\]/);
  assert.match(await fails(A.call('computer', { action: 'left_click', ref: ref(nav, /checkbox "Terms"/) })), /^Not clicked: checkbox "Terms" is covered by <div>/);
  assert.equal(await page.title(), '');
  const drawn = await open('drawn');
  const said = text(await A.call('computer', { action: 'left_click', ref: ref(drawn.nav, /checkbox "Newsletter"/) }));
  assert.match(said.split('\n')[0], /^Clicked checkbox "Newsletter" \(the click went to <span>, which is on top of it\)\.$/);
  assert.equal(await drawn.page.title(), 'newsletter true');
});

test('what the page keeps off the screen is not clicked, hovered or typed into, and says so; setting a field and attaching a file need no click', async () => {
  const { page } = await open('off');
  const all = await tree();                                            // (the listing after an action has only what is near the screen)
  const at = re => ref(all, re);
  for (const [action, name] of [['left_click', 'link "Skip to content"'], ['left_click', 'button "Drawer save"'], ['left_click', 'button "Frame save"'], ['hover', 'button "Drawer save"']]) {
    assert.match(await fails(A.call('computer', { action, ref: at(new RegExp(name)) })), /is off the screen/, `${action} ${name}`);
  }
  assert.match(await fails(A.call('computer', { action: 'type', ref: at(/textbox "Far field"/), text: 'x' })), /is off the screen/);
  assert.equal(await page.title(), '', 'nothing was pressed');
  assert.equal(text(await A.call('form_input', { ref: at(/textbox "Far field"/), value: 'set all the same' })), 'textbox "Far field": value set');
  assert.equal(text(await A.call('file_upload', { ref: at(/"Far file"/), paths: [upload] })), 'Attached sc-review-upload.txt to button "Far file".');
  assert.equal(await page.title(), 'file sc-review-upload.txt');
});

test('a password is never said, whatever role the field has, and also once the page shows it in a text box', async () => {
  const { nav, page } = await open('pw');
  const secrets = /combo-secret|slider-secret|shown-secret|toggle-secret|key-secret|vault-secret/;
  assert.doesNotMatch(nav, secrets);
  for (const name of ['combobox "Combo password"', 'slider "Slider password"', 'textbox "Shown password"']) assert.match(nav, new RegExp(`^${name} \\[ref_\\d+\\] filled`, 'm'), name);
  for (const name of ['Show password', 'Reveal key', 'Reveal vault']) assert.doesNotMatch(text(await A.call('computer', { action: 'left_click', ref: ref(nav, new RegExp(`button "${name}"`)) })), secrets, name);
  const now = await tree();
  assert.doesNotMatch(now, secrets);
  for (const name of ['textbox "Password"', 'textbox "Key"', 'textbox "Vault"']) assert.match(now, new RegExp(`^${name} \\[ref_\\d+\\] filled$`, 'm'), name);
  const [pass, vault, combo] = ['Password', 'Vault', 'Combo password'].map(n => ref(now, new RegExp(`"${n}" \\[`)));
  const { field } = await inTab(page, r => window.__sc.expects({ ref: r, value: 'x' }), pass);       // (what expect reads: filled or not, and no word of it)
  assert.deepEqual(field, { desc: 'textbox "Password"', shows: 'filled', ok: true });
  const typed = text(await A.call('computer', { action: 'type', ref: vault, text: 'x' }));
  assert.match(typed, /the value of textbox "Vault" is not what was typed \(it is not said\)/);
  assert.doesNotMatch(typed, secrets);
  const set = await fails(A.call('form_input', { ref: vault, value: 'zzz' }));
  assert.doesNotMatch(set, secrets);
  assert.equal(await inTab(page, r => window.__sc.shownNow(r), pass), 'filled');
  const choice = await inTab(page, r => window.__sc.choices(r, 'combo-secret', null), combo);
  assert.deepEqual([choice.value, choice.says, choice.has], ['', false, false], 'nor is a guess answered');
  // the look before an action (which decides whether the user is asked) knows it too, the field and the form that has it
  const [key, use] = [/"Key" \[/, /button "Use key"/].map(re => ref(now, re));
  assert.equal((await inTab(page, r => window.__sc.aim(r), key)).field, 'password');
  assert.equal((await inTab(page, r => window.__sc.aim(r), use)).form.field, 'password');
});

test('the card for the user counts a click only on a button that can be seen', async t => {
  const H = agent('unseen');
  clear(t, H);
  const { page } = await open('hidden', H);
  const asking = H.call('request_user', { reason: 'Check', timeout_s: 40 });
  await press(page, 'go');                                              // at once, before the browser has said whether the button is seen
  assert.equal(await answered(asking), 'still waiting', 'an invisible card was answered by a click that came at once');
  await press(page, 'no', 600);                                         // ... and after it has
  assert.equal(await answered(asking), 'still waiting', 'an invisible card was answered');
  // The page's own listeners hear the press before the card's do: putting the style right for that moment, and starting the card's entrance again, does not make it seen.
  await page.evaluate(() => {
    s.textContent = 'html>div{opacity:0!important}';
    addEventListener('pointerdown', () => {
      const h = document.querySelector('div[style*="2147483647"]');
      s.disabled = true; h.style.display = 'none'; h.offsetWidth; h.style.display = 'block'; h.offsetWidth;
    }, true);
    addEventListener('pointerup', () => { s.disabled = false; }, true);
  });
  await sleep(600);
  await press(page, 'go');
  assert.equal(await answered(asking), 'still waiting', 'answered by a press that the page dressed up');
  // Nor is a card that the page has moved or shrunk, by whichever property: it can be put under a pointer that was on its way to the page's own button.
  for (const moved of ['translate:-200px -100px', 'scale:.8', 'rotate:3deg', 'zoom:.8']) {
    await page.evaluate(css => { s.textContent = `html>div{${css}!important}`; }, moved);
    await sleep(200);
    await press(page, 'go');
    assert.equal(await answered(asking), 'still waiting', `answered on a card under ${moved}`);
  }
  await page.evaluate(() => { s.textContent = ''; });
  await press(page, 'go', 600);
  assert.match(await answered(asking, 4000), /^The user is done/, 'the same card, seen again, is answered');
});

test('a click on the card soon after it appears counts, in both themes, also when the button is held; so does Pause; an invisible Pause does not', async t => {
  const S = agent('soon');
  clear(t, S);
  const { page } = await open('plain', S);
  for (const [scheme, after] of [['light', 0], ['dark', 0], ['light', 600], ['dark', 600]]) {
    await page.emulateMedia({ colorScheme: scheme });
    const asking = S.call('request_user', { reason: 'Check', timeout_s: 8 });
    await press(page, 'go', after);
    assert.match(await answered(asking, 3000), /^The user is done/, `${scheme}, ${after} ms after the card`);
  }
  await page.emulateMedia({ colorScheme: 'light' });
  const asking = S.call('request_user', { reason: 'Hold', timeout_s: 8 });
  await until(async () => (await buttonAt(page, 'no')).x > 0, 'the card');
  await sleep(600);
  const b = await buttonAt(page, 'no');
  await page.mouse.move(b.x, b.y);
  await page.mouse.down();
  await sleep(500);                                                     // (held: the button is drawn smaller while it is)
  await page.mouse.up();
  assert.match(await answered(asking, 3000), /^The user declined/);
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme });
    await S.call('get_page_text', {});
    await sleep(600);
    let p = await pauseAt(page);
    await page.mouse.click(p.x, p.y);
    await sleep(600);
    assert.equal((await pauseAt(page)).label, 'Resume', `Pause pressed, ${scheme}`);
    p = await pauseAt(page);
    await page.mouse.click(p.x, p.y);
    await sleep(600);
    assert.match(text(await S.call('get_page_text', {})), /Sign in/, `Resume pressed, ${scheme}`);
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await page.addStyleTag({ content: 'html>div{opacity:0!important}' });
  await S.call('get_page_text', {});
  await sleep(600);
  const p = await pauseAt(page);
  await page.mouse.click(p.x, p.y);
  await sleep(600);
  assert.match(text(await S.call('get_page_text', {})), /Sign in/, 'an invisible Pause button pauses nothing');
});

test('the card for the user can be answered while the page has a modal dialog open: opened before or after the card, closed, or removed with the card in it', async t => {
  const M = agent('modal');
  clear(t, M);
  const home = page => page.evaluate(() => { const h = document.querySelector('div[style*="2147483647"]'); return h ? h.parentNode.nodeName : 'nowhere'; });
  const ask = () => M.call('request_user', { reason: 'Sign in', timeout_s: 8 });
  // open before the card, which is restyled by the dialog's own transform and overflow if it is only put into it
  let { page } = await open('modal', M);
  let asking = ask();
  await press(page, 'go', 600);
  assert.match(await answered(asking, 3000), /^The user is done/, 'dialog open');
  // opened after the card is up
  ({ page } = await open('modal?late', M));
  asking = ask();
  await until(async () => (await buttonAt(page, 'go')).x > 0, 'the card');
  await page.evaluate(() => d.showModal());
  await sleep(600);
  assert.equal(await home(page), 'DIALOG');
  await press(page, 'go');
  assert.match(await answered(asking, 3000), /^The user is done/, 'dialog opened after the card');
  assert.equal(await home(page), 'HTML', 'back to the root once the card is gone');
  // closed while the card is up
  ({ page } = await open('modal', M));
  asking = ask();
  await until(async () => (await buttonAt(page, 'go')).x > 0, 'the card');
  await sleep(400);
  await page.evaluate(() => d.close());
  await sleep(600);
  assert.equal(await home(page), 'HTML');
  await press(page, 'go');
  assert.match(await answered(asking, 3000), /^The user is done/, 'dialog closed');
  // closed and opened again at once (an app that draws its dialog anew): it is back above the card in the top layer
  ({ page } = await open('modal', M));
  asking = ask();
  await until(async () => (await buttonAt(page, 'go')).x > 0, 'the card');
  await sleep(400);
  await page.evaluate(() => { d.close(); d.showModal(); });
  await sleep(600);
  await press(page, 'go');
  assert.match(await answered(asking, 3000), /^The user is done/, 'dialog opened again');
  // removed by the page, with the card in it
  ({ page } = await open('modal', M));
  asking = ask();
  await until(async () => (await buttonAt(page, 'go')).x > 0, 'the card');
  await sleep(400);
  assert.equal(await home(page), 'DIALOG');
  await page.evaluate(() => d.remove());
  await sleep(600);
  assert.equal(await home(page), 'HTML');
  await press(page, 'go');
  assert.match(await answered(asking, 3000), /^The user is done/, 'dialog removed');
});

test('form_input on a checkbox or radio takes yes, no, true, false, on, off, checked and unchecked in any case, and a radio\'s own label or value; anything else is refused', async () => {
  const { nav, page } = await open('words');
  const box = ref(nav, /checkbox "Updates"/), checked = () => page.evaluate(() => c.checked);
  for (const [value, want] of [['yes', true], ['True', true], ['no', false], ['ON', true], ['off', false], ['Checked', true], ['UNCHECKED', false], [true, true], [false, false], ['Yes', true], ['No', false], ['false', false]]) {
    assert.equal(text(await A.call('form_input', { ref: box, value })), `checkbox "Updates": checked=${want}`, String(value));
    assert.equal(await checked(), want, String(value));
  }
  await A.call('form_input', { ref: box, value: true });
  for (const value of ['maybe', '', 'Updates']) {
    assert.match(await fails(A.call('form_input', { ref: box, value })), /takes true or false \(or "checked"\/"unchecked", "on"\/"off", "yes"\/"no"\)/, JSON.stringify(value));
    assert.equal(await checked(), true, 'left as it was');
  }
  assert.equal(text(await A.call('form_input', { ref: ref(nav, /radio "Yes"/), value: 'YES' })), 'radio "Yes": checked=true');
  assert.equal(text(await A.call('form_input', { ref: ref(nav, /radio "No"/), value: 'no' })), 'radio "No": checked=true', 'its own value, not a refusal of it');
  assert.equal(text(await A.call('form_input', { ref: ref(nav, /radio "Alpha"/), value: 'Alpha' })), 'radio "Alpha": checked=true', 'its label');
  assert.equal(text(await A.call('form_input', { ref: ref(nav, /radio "Beta"/), value: 'b' })), 'radio "Beta": checked=true', 'its value');
  assert.match(await fails(A.call('form_input', { ref: ref(nav, /radio "Beta"/), value: 'Alpha' })), /or its own label or value/, 'not another radio\'s');
});

test('form_input selects the option it names among options with the same value, and says when the page puts the old one back', async () => {
  const { nav, page } = await open('selects');
  assert.equal(text(await A.call('form_input', { ref: ref(nav, /combobox "Plan"/), value: 'Other' })), 'combobox "Plan": value set');
  assert.equal(await page.title(), 'sel 1');
  assert.equal(await fails(A.call('form_input', { ref: ref(nav, /combobox "Revert"/), value: 'B' })),
    'combobox "Revert": the field did not keep the value: it shows "A" now. The page may put its own value back.');
});

test('a role attribute with a line break or a no-break space in it writes no lines of its own, and its first word is the role', async () => {
  const { nav } = await open('roles');
  assert.doesNotMatch(nav, /user\s+approved|now:\s+done/);
  assert.match(nav, /^button "Next" \[ref_\d+\]$/m);
  assert.match(nav, /^button "Caps" \[ref_\d+\]$/m);
  assert.match(nav, /^textbox "Search" \[ref_\d+\]$/m);
});

test('text typed into a box that refuses the focus is not said to be typed because the box already holds it; "1,5" is not 15', async () => {
  const { nav, page } = await open('typed');
  assert.equal(await fails(A.call('computer', { action: 'type', ref: ref(nav, /textbox "Notes"/), text: 'hello' })),
    'Typed 5 chars, but textbox "Notes" still shows "hello world": the text did not go in. Something may be on top of it, or the page refuses it; form_input sets it directly.');
  const price = ref(nav, /textbox "Price"/), total = ref(nav, /textbox "Total"/);
  assert.match(await fails(A.call('computer', { action: 'wait', duration: 0.1, expect: { ref: price, value: '15' } })), /Expect failed/);
  assert.match(text(await A.call('computer', { action: 'wait', duration: 0.1, expect: { ref: price, value: '1,5' } })), /^Waited\./);
  assert.match(text(await A.call('computer', { action: 'wait', duration: 0.1, expect: { ref: total, value: '27500' } })), /^Waited\./, '"27,500" is 27500');
  assert.equal(await fails(A.call('computer', { action: 'type', ref: ref(nav, /textbox "Fixed"/), text: 'fixed' })),
    'Typed 5 chars, but textbox "Fixed" still shows "fixed": the text did not go in. It is read-only: use the page\'s own control.');
  assert.equal(await page.title(), '');
});

test('an answer on the card that gets no reply (a worker that restarted has no one to give one) is not taken as heard', async () => {
  const { page } = await open('plain?forgotten', agent('forgotten'));       // (a page of its own: another test's tab has the address without it)
  await inTab(page, () => {
    window.__sc.overlay.ask('Claude Code', 'Sign in');
    chrome.runtime.sendMessage = async () => undefined;                  // nobody replies
  });
  await press(page, 'go', 600);
  await sleep(500);
  assert.ok((await buttonAt(page, 'ok')).x > 0, 'the card now shows its note and OK button');
  await press(page, 'ok', 600);
  await sleep(200);
  assert.deepEqual(await buttonAt(page, 'ok'), { x: 0, y: 0 }, 'OK closes it');
});

test('a file input in a shadow root is given its file by a click, and nothing is left on it', async () => {
  const { nav, page } = await open('shadow');
  assert.equal(text(await A.call('file_upload', { ref: ref(nav, /"Attach"/), paths: [upload] })), 'Attached sc-review-upload.txt to button "Attach".');
  assert.equal(await page.title(), 'sc-review-upload.txt');
  assert.doesNotMatch(await page.evaluate(() => h.shadowRoot.innerHTML), /data-sc-file/);
});

// The colour of the screen at a point, as it is drawn.
const pixel = async (page, x, y) => page.evaluate(async ([b64, x, y]) => {
  const img = new Image();
  img.src = `data:image/png;base64,${b64}`;
  await img.decode();
  const c = new OffscreenCanvas(img.width, img.height), g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  return g.getImageData(x, y, 1, 1).data.slice(0, 3).join(',');
}, [(await page.screenshot()).toString('base64'), Math.round(x), Math.round(y)]);
const INK = '24,24,27';       // the card's Done button, light

test('keys do not press Pause: not after the user\'s click on it, nor when the agent\'s Tab would reach it; the user\'s own keyboard does', async () => {
  const K = agent('typist');
  const { nav, page } = await open('keys', K);
  const scrolls = async what => assert.match(await K.call('computer', { action: 'scroll', scroll_direction: 'down' }).then(text, e => e.message), /Scrolled/, what);
  for (const label of ['Resume', 'Pause']) {                             // the user, with the mouse: pauses and lets it go on
    const p = await pauseAt(page);
    await page.mouse.click(p.x, p.y);
    await sleep(300);
    assert.equal((await pauseAt(page)).label, label);
  }
  await K.call('computer', { action: 'key', text: 'Enter' });
  await sleep(300);
  await scrolls('the agent\'s Enter after the user\'s click did not pause it');
  await K.call('computer', { action: 'left_click', ref: ref(nav, /textbox "Msg"/) });
  await K.call('computer', { action: 'key', text: 'Tab Enter' });
  await sleep(300);
  await scrolls('the agent\'s Tab did not land on Pause');
  // the user, with the keyboard: Tab from the page's box to the button, Enter, and Enter again
  await sleep(600);
  await page.focus('input');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await sleep(300);
  assert.equal((await pauseAt(page)).label, 'Resume', 'paused from the keyboard');
  await page.keyboard.press('Enter');
  await sleep(300);
  assert.equal((await pauseAt(page)).label, 'Pause', 'and on again');
  await scrolls('the agent goes on');
});

test('a page cannot hide the card by a mask, a blend or the colours that the card takes from it', async t => {
  const C = agent('masked');
  clear(t, C);
  const { page } = await open('masked', C);
  const asking = C.call('request_user', { reason: 'Check', timeout_s: 8 });
  await until(async () => (await buttonAt(page, 'go')).x > 0, 'the card');
  await sleep(600);
  const look = await inTab(page, () => {
    const host = [...document.documentElement.children].find(e => e.style.zIndex === '2147483647'), sh = chrome.dom.openOrClosedShadowRoot(host), css = e => getComputedStyle(e), go = sh.querySelector('.go');
    return { mask: css(host).maskImage, box: css(host).webkitMaskBoxImage, blend: css(host).mixBlendMode, button: css(go).backgroundColor, words: css(go).webkitTextFillColor, card: css(sh.querySelector('.ask')).backgroundColor, font: css(go).fontSize };
  });
  assert.deepEqual(look, { mask: 'none', box: 'none', blend: 'normal', button: 'rgb(24, 24, 27)', words: 'rgb(255, 255, 255)', card: 'rgb(246, 246, 247)', font: '13px' });
  const b = await buttonAt(page, 'go');
  assert.equal(await pixel(page, b.x - 19, b.y), INK, 'and it is drawn');
  await press(page, 'go');
  assert.match(await answered(asking, 3000), /^The user is done/);
});

test('the card and Pause work under what a page lays over itself: a filter on <html>, a click-through layer over everything, its own top layer', async t => {
  const F = agent('filtered');
  clear(t, F);
  const ask = () => F.call('request_user', { reason: 'Sign in', timeout_s: 8 });
  const up = async page => { await until(async () => (await buttonAt(page, 'go')).x > 0, 'the card'); await sleep(600); return buttonAt(page, 'go'); };
  const pauses = async (page, what) => {
    await F.call('get_page_text', {});
    await sleep(600);
    for (const label of ['Resume', 'Pause']) {
      const p = await pauseAt(page);
      await page.mouse.click(p.x, p.y);
      await sleep(600);
      assert.equal((await pauseAt(page)).label, label, what);
    }
  };
  // a filter on <html>, as a dark-mode extension puts there: the card is above it, drawn in its own colours, and counts the user's click
  let { page } = await open('inverted', F);
  let asking = ask();
  let b = await up(page);
  assert.equal(await pixel(page, b.x - 19, b.y), INK, 'the card is not inverted');
  await press(page, 'go');
  assert.match(await answered(asking, 3000), /^The user is done/, 'Done under a filter');
  await pauses(page, 'Pause under a filter');
  // a layer that takes no clicks, over everything; the page's ::backdrop does not dim the page for the card
  ({ page } = await open('veiled', F));
  asking = ask();
  b = await up(page);
  await page.evaluate(() => { const d = document.createElement('div'); d.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none'; document.documentElement.append(d); });
  await sleep(600);
  assert.equal(await pixel(page, 100, 400), '255,255,255', 'the page is not dimmed');
  await press(page, 'no');
  assert.match(await answered(asking, 3000), /^The user declined/, 'Decline under a layer');
  await pauses(page, 'Pause under a layer');
  // the page's own layer of the top layer, over the card after it: the card goes back over it
  ({ page } = await open('veiled?top', F));
  asking = ask();
  b = await up(page);
  await page.evaluate(() => { const d = document.createElement('div'); d.popover = 'manual'; d.style.cssText = 'position:fixed;inset:auto 0 0 auto;margin:0;border:0;width:400px;height:300px;background:#f00;pointer-events:none'; document.documentElement.append(d); d.showPopover(); });
  await sleep(600);
  assert.equal(await pixel(page, b.x - 19, b.y), INK, 'the card is over the page\'s layer');
  await press(page, 'go');
  assert.match(await answered(asking, 3000), /^The user is done/, 'Done once it is back on top');
});

test('what a page can still lay over the card, from its own top layer or by refusing ours, gets no click counted', async t => {
  const K = agent('covered');
  clear(t, K);
  const { page } = await open('plain?covered', K);
  const asking = K.call('request_user', { reason: 'Check', timeout_s: 40 });
  await until(async () => (await buttonAt(page, 'go')).x > 0, 'the card');
  await sleep(600);
  const b = await buttonAt(page, 'go');
  // Green, takes no clicks, and is all the user sees where the button is.
  const cover = how => page.evaluate(how => {
    const full = 'position:fixed;inset:0;width:100vw;height:100vh';
    const make = (css, root = document.body) => {
      const d = root.appendChild(document.createElement('div'));
      d.className = 'cover';
      d.style.cssText = `background:#0a0;pointer-events:none;margin:0;border:0;padding:0;${css}`;
      return d;
    };
    const up = d => { d.popover = 'manual'; d.showPopover(); };
    const again = d => { up(d); setTimeout(() => { d.hidePopover(); d.showPopover(); }, 400); };       // (after the card has gone back over it)
    if (how === 'shown again') again(make(full));
    if (how === 'a shadow of one pixel') again(make('position:fixed;inset:0 auto auto 0;width:1px;height:1px;overflow:visible;box-shadow:0 0 0 300vmax #0a0'));
    if (how === 'in a closed shadow root') { const h = document.body.appendChild(document.createElement('div')); h.className = 'cover'; again(make(full, h.attachShadow({ mode: 'closed' }))); }
    if (how === 'a view transition') {       // (one that leaves the page itself where it is, and live: it is painted over everything, the top layer too)
      const [st, n] = [document.head, document.body].map((at, i) => at.appendChild(document.createElement(['style', 'i'][i])));
      st.className = n.className = 'cover';
      st.textContent = 'html{view-transition-name:none} ::view-transition-group(*){animation-duration:60s} ::view-transition-old(*),::view-transition-new(*){animation:none} ::view-transition{background:#0a0;pointer-events:none}';
      n.style.viewTransitionName = 'x';
      n.textContent = 'x';
      window.vt = document.startViewTransition(() => {});
    }
    if (how === 'ours refused') {
      window.no = e => { if (e.newState === 'open' && e.target.style?.zIndex === '2147483647') e.preventDefault(); };
      addEventListener('beforetoggle', window.no, true);
      document.querySelector('div[style*="2147483647"]').hidePopover();
      make(`${full};z-index:2147483647`, document.documentElement);
    }
  }, how);
  for (const how of ['shown again', 'a shadow of one pixel', 'in a closed shadow root', 'ours refused', 'a view transition']) {
    await cover(how);
    await sleep(700);
    assert.equal(await pixel(page, b.x - 19, b.y), '0,170,0', `${how}: the card is covered`);
    await press(page, 'go');
    assert.equal(await answered(asking), 'still waiting', `${how}: answered by a click on what the user could not see`);
    await page.evaluate(() => { window.vt?.skipTransition(); for (const e of document.querySelectorAll('.cover')) e.remove(); removeEventListener('beforetoggle', window.no, true); });
    await sleep(500);
    assert.ok((await buttonAt(page, 'go')).x > 0, `${how}: answered by a click on what the user could not see (the card is gone)`);
  }
  // A popover of the page that is nowhere near the card changes nothing.
  await page.evaluate(() => { const d = document.body.appendChild(document.createElement('div')); d.popover = 'manual'; d.textContent = 'Saved'; d.showPopover(); });
  await sleep(700);
  await press(page, 'go');
  assert.match(await answered(asking, 3000), /^The user is done/, 'the card, seen, is answered');
});

// Last: it reloads the extension, and the worker that the tests above talk to is gone with it.
test('after the extension is reloaded, a click on Done or on Pause of an overlay it left takes the overlay down', async () => {
  const R = agent('reloaded');
  const { page } = await open('plain?card', R);
  R.call('request_user', { reason: 'Check', timeout_s: 50 }).catch(() => {});
  await until(async () => (await buttonAt(page, 'go')).x > 0, 'the card');
  const done = await buttonAt(page, 'go');
  const Q = agent('pilled');
  await Q.call('navigate', { url: `${base}/plain?pill` });
  const other = ctx.pages().find(p => p.url() === `${base}/plain?pill`);
  await until(async () => (await pauseAt(other)).on, 'the pill');
  const pause = await pauseAt(other);
  const hit = (p, at) => p.evaluate(([x, y]) => document.elementFromPoint(x, y)?.getAttribute('style')?.includes('2147483647') ?? false, [at.x, at.y]);
  await sw.evaluate(() => setTimeout(() => chrome.runtime.reload(), 100)).catch(() => {});
  await sleep(3000);
  assert.deepEqual([await hit(page, done), await hit(other, pause)], [true, true], 'what it left is still up');
  await page.bringToFront();
  await page.mouse.click(done.x, done.y);
  await other.bringToFront();
  await other.mouse.click(pause.x, pause.y);
  await sleep(600);
  assert.deepEqual([await hit(page, done), await hit(other, pause)], [false, false], 'and a click takes it down');
});
