import os from 'node:os';
// The overlay must be visible to the user mid-action, and absent from the model's own screenshots.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-overlay`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, sw, srv, base, C, scratch;
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Count pixels of the default session colour (LYSIU purple #8958FE, as the ring, cursor and highlight draw it) in an image,
// measured inside the browser (no image libs needed).
async function accent(b64, mime) {
  return scratch.evaluate(async ({ b64, mime }) => {
    const img = new Image();
    img.src = `data:${mime};base64,${b64}`;
    await img.decode();
    const c = new OffscreenCanvas(img.width, img.height);
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, img.width, img.height).data;
    const isO = i => d[i] > 100 && d[i] < 215 && d[i + 1] < 150 && d[i + 2] > 200 && d[i] - d[i + 1] > 25;
    let total = 0;
    for (let i = 0; i < d.length; i += 4) if (isO(i)) total++;
    const edge = isO(((img.height >> 1) * img.width + 1) * 4);   // pixel 1px in from the left edge
    return { total, edge };
  }, { b64, mime });
}

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/overlay' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await new Promise(r => setTimeout(r, 100));
  C = new BrowserClient('overlay-test');
  scratch = await ctx.newPage();
});
after(async () => { C?.close(); await ctx?.close(); srv?.close(); });

test('the ring, cursor and highlight are on screen while acting', async () => {
  await C.call('navigate', { url: `${base}/form.html` });
  const tree = text(await C.call('read_page', {}));
  const r = tree.match(/textbox "Name" \[(ref_\d+)\]/)[1];
  const page = ctx.pages().find(p => p.url().includes('form.html'));
  const pending = C.call('computer', { action: 'left_click', ref: r });
  await new Promise(res => setTimeout(res, 150));            // mid-glide
  const shot = await page.screenshot();
  await pending;
  fs.mkdirSync('test-results', { recursive: true });
  fs.writeFileSync('test-results/overlay-mid-action.png', shot);
  const o = await accent(shot.toString('base64'), 'image/png');
  assert.ok(o.edge, 'the ring should be visible at the viewport edge');
  assert.ok(o.total > 2000, `expected ring+cursor+highlight pixels, got ${o.total}`);
});

// Starting an action puts the ring up and sets the status pill in a single overlay call. The overlay lives in a
// closed shadow root, so the page itself can't be asked; the extension's own script world can.
test('an action starts with the agent\'s name, colour and status text together', async () => {
  await C.call('navigate', { url: `${base}/form.html` });
  await C.call('get_page_text', {});
  const page = ctx.pages().find(p => p.url().includes('form.html'));
  const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u + '*' }))[0].id, page.url().split('?')[0]);
  const [{ result }] = await sw.evaluate(id => chrome.scripting.executeScript({ target: { tabId: id }, func: () => {
    for (const host of document.documentElement.children) {
      const sh = chrome.dom.openOrClosedShadowRoot(host);
      if (sh) return { on: sh.querySelector('.root').classList.contains('on'), tag: sh.querySelector('.tag').textContent,
        pill: sh.querySelector('.txt').textContent, color: host.style.getPropertyValue('--c') };
    }
  } }), tabId);
  assert.deepEqual(result, { on: true, tag: 'overlay-test', pill: 'Reading text', color: '#8958FE' });
});

test('model screenshots exclude the overlay', async () => {
  const c = await C.call('computer', { action: 'screenshot' });
  const img = c.find(x => x.type === 'image');
  const o = await accent(img.data, img.mimeType);
  assert.equal(o.edge, false, 'the ring leaked into model screenshot');
  assert.ok(o.total < 200, `overlay pixels leaked: ${o.total}`);
});

// ---- the look: ring, name pill, motion, ask card. The overlay is in a closed shadow root, so `fn(shadowRoot, ...args)` runs over it in the
// extension's own script world, where window.__sc is too. (An extension's service worker may not eval, so the function goes in as source.)
async function inOverlay(page, fn, ...args) {
  const id = await sw.evaluate(async u => (await chrome.tabs.query({ url: u + '*' }))[0].id, page.url().split('?')[0]);
  const [{ result }] = await sw.evaluate(`chrome.scripting.executeScript({ target: { tabId: ${id} }, args: ${JSON.stringify(args)}, func: async (...a) => {
    for (const host of document.documentElement.children) { const sh = chrome.dom.openOrClosedShadowRoot(host); if (sh?.querySelector('.root')) return (${fn.toString()})(sh, ...a); }
  } })`);
  return result;
}
const luminance = css => css.match(/\d+/g).slice(0, 3).map(Number).reduce((sum, v, i) => sum + (((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

async function overlayPage(query) {
  await C.call('navigate', { url: `${base}/form.html?${query}` });
  await C.call('get_page_text', {});                                    // an action: the content script is in and the overlay is up
  return ctx.pages().find(p => p.url().includes(`form.html?${query}`));
}

test('the ring is a solid 4 px line that does not animate; with a soft inner edge it is 5 px while the agent waits', async () => {
  const page = await overlayPage('ring');
  const look = () => inOverlay(page, sh => {
    const ring = getComputedStyle(sh.querySelector('.ring')), edge = getComputedStyle(sh.querySelector('.edge'));
    const looping = [...sh.querySelectorAll('*')].flatMap(e => e.getAnimations()).filter(a => a.effect.getTiming().iterations === Infinity).length;
    return { width: ring.borderTopWidth, style: ring.borderTopStyle, glow: ring.boxShadow, looping, edge: edge.opacity };
  });
  assert.deepEqual(await look(), { width: '4px', style: 'solid', glow: 'none', looping: 0, edge: '0' });
  await inOverlay(page, () => window.__sc.overlay.ask('overlay-test', 'Sign in', '#8958FE'));
  await sleep(450);                                                     // the edge fades in
  assert.deepEqual(await look(), { width: '5px', style: 'solid', glow: 'none', looping: 0, edge: '1' });
  await inOverlay(page, () => window.__sc.overlay.clearAsk());
  await sleep(450);
  assert.deepEqual(await look(), { width: '4px', style: 'solid', glow: 'none', looping: 0, edge: '0' });
});

test('the name pill is the agent colour darkened until white text on it reads at 4.5:1, whichever colour the service worker sends', async () => {
  const page = await overlayPage('ink');
  for (const hex of ['#8958FE', '#2F6FEB', '#0D9488', '#D97706', '#DB2777', '#0E9AC8' /* what an older worker sent */]) {
    const [bg, fg, radius] = await inOverlay(page, (sh, hex) => {
      window.__sc.overlay.show('Agent', hex);
      const tag = getComputedStyle(sh.querySelector('.tag'));
      return [tag.backgroundColor, tag.color, tag.borderTopLeftRadius];
    }, hex);
    assert.equal(fg, 'rgb(255, 255, 255)');
    assert.equal(radius, '999px');
    assert.ok(contrast(fg, bg) >= 4.5, `${hex}: white on ${bg} is ${contrast(fg, bg).toFixed(2)}:1`);
  }
});

test('with reduced motion the cursor jumps and a click leaves no ripple', async () => {
  const page = await overlayPage('calm');
  for (const [reduced, expected] of [['no-preference', { glides: 1, ripples: 1 }], ['reduce', { glides: 0, ripples: 0 }]]) {
    await page.emulateMedia({ reducedMotion: reduced });
    const got = await inOverlay(page, async sh => {
      await window.__sc.overlay.move(100, 100, true);
      const moving = window.__sc.overlay.move(600, 400, true);
      const glides = sh.querySelector('.cur').getAnimations().filter(a => !(a instanceof CSSTransition)).length;   // read before the move has finished (the cursor softening between calls is a transition, not a glide)
      await moving;
      const before = sh.querySelectorAll('.rip').length;                // the previous round's ripple may still be fading out
      window.__sc.overlay.ripple(300, 300);
      return { glides, ripples: sh.querySelectorAll('.rip').length - before };
    });
    assert.deepEqual(got, expected, reduced);
  }
  await page.emulateMedia({ reducedMotion: 'no-preference' });
});

test('the ask card is a neutral surface in the user\'s colour scheme with a dot in the agent colour, no coloured edge, and an ink primary button', async () => {
  const page = await overlayPage('card');
  const SHADOW = 'rgba(0, 0, 0, 0.12) 0px 1px 2px 0px, rgba(0, 0, 0, 0.16) 0px 8px 24px 0px';          // the one elevation
  for (const [scheme, surface, ink] of [['light', 'rgb(246, 246, 247)', 'rgb(24, 24, 27)'], ['dark', 'rgb(30, 30, 33)', 'rgb(244, 244, 245)']]) {
    await page.emulateMedia({ colorScheme: scheme });
    const got = await inOverlay(page, async sh => {
      window.__sc.overlay.ask('Claude Code', 'Sign in', '#2F6FEB');
      await new Promise(r => setTimeout(r, 300));                      // its entrance, and the colour change if the scheme just flipped, have settled
      const ask = getComputedStyle(sh.querySelector('.ask')), edge = getComputedStyle(sh.querySelector('.ask'), '::before'), dot = getComputedStyle(sh.querySelector('.ask .dot'));
      return { surface: ask.backgroundColor, radius: ask.borderTopLeftRadius, shadow: ask.boxShadow, edge: edge.content, dot: [dot.backgroundColor, dot.width],
        primary: getComputedStyle(sh.querySelector('.go')).backgroundColor, title: sh.querySelector('.who').textContent, waiting: sh.querySelector('.root').classList.contains('waiting') };
    });
    assert.deepEqual(got, { surface, radius: '12px', shadow: SHADOW, edge: 'none', dot: ['rgb(47, 111, 235)', '8px'], primary: ink, title: 'Claude Code needs you', waiting: true }, scheme);
    await inOverlay(page, () => window.__sc.overlay.clearAsk());
  }
  await page.emulateMedia({ colorScheme: 'light' });
});

// A press shows at once: the button goes to .97 in 100 to 150 ms on the strong ease-out and comes back on release. The mouse goes down on the real
// button and is let go elsewhere, so no click is made and the card stays up.
test('a pressed button in the ask card scales to .97 within 100 to 150 ms, and is back to size on release', async () => {
  const page = await overlayPage('press');
  await inOverlay(page, () => window.__sc.overlay.ask('Claude Code', 'Sign in', '#2F6FEB'));
  await sleep(300);
  const at = await inOverlay(page, () => window.__sc.overlay.askRect('go'));
  const look = () => inOverlay(page, sh => {
    const b = getComputedStyle(sh.querySelector('.go')), i = b.transitionProperty.split(', ').indexOf('transform');
    return { transform: b.transform, ms: parseFloat(b.transitionDuration.split(', ')[i]) * 1000, ease: b.transitionTimingFunction.includes('cubic-bezier(0.23, 1, 0.32, 1)') };
  });
  try {
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await sleep(300);
    const pressed = await look();
    await page.mouse.move(2, 2);
    await page.mouse.up();
    await sleep(300);
    const released = await look();
    assert.equal(pressed.transform, 'matrix(0.97, 0, 0, 0.97, 0, 0)');
    assert.ok(pressed.ms >= 100 && pressed.ms <= 150, `the press takes ${pressed.ms} ms`);
    assert.ok(pressed.ease, 'on the strong ease-out');
    assert.equal(released.transform, 'none');
  } finally { await inOverlay(page, () => window.__sc.overlay.clearAsk()); }
});

// The Pause button is part of the pill: it is there to be clicked only while the pill is up, and a screenshot for the model (which hides the overlay) has no trace of it.
test('the Pause button is clickable only while the pill is up, and is not in the model\'s screenshots', async () => {
  const page = await overlayPage('pz');
  const look = () => inOverlay(page, sh => { const c = getComputedStyle(sh.querySelector('.pz')); return [sh.querySelector('.root').classList.contains('on'), c.visibility, c.pointerEvents]; });
  assert.deepEqual(await look(), [true, 'visible', 'auto']);
  await inOverlay(page, () => window.__sc.overlay.visible(false));
  assert.equal((await look())[1], 'hidden');
  await inOverlay(page, () => window.__sc.overlay.visible(true));
  await inOverlay(page, () => window.__sc.overlay.hide());
  assert.deepEqual(await look(), [false, 'hidden', 'none']);
});

test('the Pause button says what a click does: Resume while the agent is paused, Pause again once it lets go of the tab', async () => {
  const page = await overlayPage('pzlabel');
  const look = () => inOverlay(page, sh => ({ label: sh.querySelector('.pz').textContent, on: sh.querySelector('.root').classList.contains('on') }));
  await inOverlay(page, () => window.__sc.overlay.paused(true, 'Agent'));
  assert.deepEqual(await look(), { label: 'Resume', on: true });
  await inOverlay(page, () => window.__sc.overlay.hide());
  assert.deepEqual(await look(), { label: 'Resume', on: true }, 'a paused agent\'s pill stays');
  await inOverlay(page, () => window.__sc.overlay.hide(true));
  assert.deepEqual(await look(), { label: 'Pause', on: false });
  await inOverlay(page, () => window.__sc.overlay.show('Agent'));
  assert.deepEqual(await look(), { label: 'Pause', on: true });
});
