// An agent's tab opens in the background, and a tab nobody is looking at draws no frames: its lazy images are never told they are on screen,
// a transition stands where it was and never says it ended, and a screenshot is one forced frame of a page that is half way. The browser
// launch.js starts counts every page as visible, so these run in a Chromium of their own (raw.js) where the tab really is hidden,
// at the scale of a Retina display (2) because a screenshot has to be as big as it says on one.
import os from 'node:os';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';

const SC_HOME = `${os.tmpdir()}/sc-hidden-render`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launchRaw } = await import('./raw.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let raw, srv, base, A;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const image = c => c.find(x => x.type === 'image');
const ref = (tree, re) => tree.split('\n').find(l => re.test(l))?.match(/\[(ref_\d+)\]/)?.[1] ?? assert.fail(`no line matching ${re} in:\n${tree}`);
const timed = async p => { const t0 = performance.now(); const r = await p; return [r, performance.now() - t0]; };
async function until(probe, what, ms = 4000) {
  const t0 = Date.now();
  for (;;) {
    const v = await probe();
    if (v) return v;
    if (Date.now() - t0 > ms) assert.fail(`${what}: not there after ${ms} ms`);
    await sleep(50);
  }
}
// The pixel size of a JPEG, from its header.
function jpegSize(b64) {
  const b = Buffer.from(b64, 'base64');
  for (let i = 2; i < b.length;) {
    if (b[i] !== 0xff) { i++; continue; }
    if (b[i + 1] >= 0xc0 && b[i + 1] <= 0xc3) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
    i += 2 + b.readUInt16BE(i + 2);
  }
}
// The colours of a screenshot at points given in CSS pixels, read in the first tab of the browser (a page can decode a JPEG).
const colors = (shot, points, cssWidth) => raw.page('about:blank', `(async () => {
  const img = new Image(); img.src = 'data:image/jpeg;base64,${image(shot).data}'; await img.decode();
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const x = c.getContext('2d'); x.drawImage(img, 0, 0);
  const k = img.width / ${cssWidth};
  return JSON.stringify(${JSON.stringify(points)}.map(([px, py]) => Array.from(x.getImageData(Math.round(px * k), Math.round(py * k), 1, 1).data.slice(0, 3))));
})()`).then(JSON.parse);
const claimed = shot => text(shot).match(/Screenshot (\d+)x(\d+)/).slice(1).map(Number);
// Is a colour near another (JPEG moves it a little)?
const near = (rgb, want) => Math.max(...rgb.map((v, i) => Math.abs(v - want[i]))) < 70;
const GREEN = [40, 170, 40], GREY = [187, 187, 187];       // the image that has loaded, and the box it is in until it has
const visibility = part => raw.page(part, 'document.visibilityState');
const tabs = () => raw.worker(`chrome.tabs.query({}).then(ts => JSON.stringify(ts.map(t => ({ id: t.id, url: t.url, active: t.active }))))`).then(JSON.parse);
const front = async () => (await tabs()).find(t => t.active);          // the tab the user is looking at (the welcome page the extension opens on install)

before(async () => {
  ({ srv, base } = await serve());
  raw = await launchRaw({ scHome: SC_HOME, profile: '.profiles/hidden-render', dpr: 2 });
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
  A = new BrowserClient('hidden-render');
});
after(async () => { A?.close(); await raw?.close(); srv?.close(); });

// A screenshot of corners.html: each corner has its colour, and the points where a picture tiled 2x2 would show a seam are the grey of the page.
async function assertWholeViewport(shot) {
  const [w, h] = claimed(shot);
  const { w: iw, h: ih } = jpegSize(image(shot).data);
  assert.ok(Math.abs(iw - w) <= 1 && Math.abs(ih - h) <= 1, `the reply says ${w}x${h} (CSS pixels, to use as coordinates) and the image is ${iw}x${ih}`);
  const at = [[20, 20], [w - 20, 20], [20, h - 20], [w - 20, h - 20], [w / 2 + 30, 20], [20, h / 2 + 30], [w / 2 + 30, h / 2 + 30]];
  const [tl, tr, bl, br, ...seams] = await colors(shot, at, w);
  assert.ok(near(tl, [204, 0, 0]) && near(tr, [0, 136, 0]) && near(bl, [0, 0, 204]) && near(br, [238, 136, 0]), `the corners are ${[tl, tr, bl, br].join(' | ')}`);
  for (const c of seams) assert.ok(near(c, [238, 238, 238]), `inside the picture, away from the corners, ${c} is not the page`);
}

test('on a 2x display a screenshot is as big as it says: one pixel per CSS pixel, the whole viewport, once', async () => {
  await A.call('navigate', { url: `${base}/corners.html` });
  assert.equal(await raw.page('corners.html', 'devicePixelRatio'), 2, 'the display is 2x');
  await assertWholeViewport(await A.call('computer', { action: 'screenshot' }));
});

test('at a browser zoom of 125% a screenshot still shows the whole viewport, not the corner of it', async () => {
  await A.call('navigate', { url: `${base}/corners.html?zoom` });
  const tab = await raw.worker(`chrome.tabs.query({}).then(ts => ts.find(t => t.url.includes('corners.html?zoom')).id)`);
  try {
    await raw.worker(`chrome.tabs.setZoom(${tab}, 1.25)`);
    await sleep(300);
    await assertWholeViewport(await A.call('computer', { action: 'screenshot' }));
  } finally { await raw.worker(`chrome.tabs.setZoom(${tab}, 1)`); }
});

test('lazy images load when the agent scrolls to them, in a tab nobody is looking at', async () => {
  await A.call('navigate', { url: `${base}/lazy.html` });
  const loaded = id => raw.page('lazy.html', `${id}.complete && ${id}.naturalWidth > 0`);
  assert.equal(await loaded('native'), false, 'far below: not fetched yet');
  await A.call('computer', { action: 'scroll', scroll_direction: 'down', scroll_amount: 33 });
  await until(() => loaded('native'), 'the browser\'s lazy image (loading=lazy) to load');
  await A.call('computer', { action: 'scroll', scroll_direction: 'down', scroll_amount: 38 });
  await until(() => loaded('observed'), 'the image the page\'s IntersectionObserver gives its address to');
  const shot = await A.call('computer', { action: 'screenshot' });
  const [w] = claimed(shot);
  const top = await raw.page('lazy.html', 'Math.round(observed.getBoundingClientRect().top)');
  const [c] = await colors(shot, [[240, top + 100]], w);
  assert.ok(near(c, GREEN) && !near(c, GREY), `the screenshot shows ${c} where the image is: not the green image`);
});

test('a screenshot waits for a picture that is on its way, up to a limit, instead of showing the grey box it is in', async () => {
  const green = fs.readFileSync(new URL('./fixtures/lazy-green.png', import.meta.url));
  // The start of the picture comes at once (the page can tell it has a size) and the rest 900 ms later: a picture that is on its way, not one that is not coming.
  const slow = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'image/png' }); res.write(green.subarray(0, 100)); setTimeout(() => res.end(green.subarray(100)), 900); });
  await new Promise(r => slow.listen(0, '127.0.0.1', r));
  try {
    // The page asks for the picture 100 ms after it has loaded, and the server takes 900 ms to finish it: it is on its way when the call that follows the navigation returns.
    await A.call('navigate', { url: `${base}/slow-image.html?src=${encodeURIComponent(`http://127.0.0.1:${slow.address().port}/pic.png`)}` });
    const shot = await A.call('computer', { action: 'screenshot' });
    const top = await raw.page('slow-image.html', 'Math.round(pic.getBoundingClientRect().top)');
    const [c] = await colors(shot, [[240, top + 100]], claimed(shot)[0]);
    assert.ok(near(c, GREEN), `the screenshot shows ${c} where the picture goes: the grey box, not the picture`);
  } finally { slow.closeAllConnections(); slow.close(); }
});

// What a screenshot waits for, and what it does not. A picture that never comes (a stuck request, a tracking pixel whose server does not answer, a row of
// lazy pictures far off to the side) must not hold up every screenshot of the page for the whole wait, and a tab the user can see needs no wait at all.
const stuck = () => new Promise(r => { const s = http.createServer(() => {}); s.listen(0, '127.0.0.1', () => r(s)); });     // takes the request and never answers
const stuckPage = (s, size) => `${base}/slow-image.html?${size}&src=${encodeURIComponent(`http://127.0.0.1:${s.address().port}/never.png`)}`;
const FAST = 450;       // ms: a screenshot is about 150 here, a picture's patience is 500 and the whole wait 1500

test('a screenshot of a tab in front does not wait for pictures at all', async () => {
  const s = await stuck(), user = await front();
  try {
    const tab = text(await A.call('tabs_create', { url: stuckPage(s, 'w=200&h=120'), foreground: true }));
    await sleep(500);                                  // the page has asked for its picture, which is not coming
    const [, ms] = await timed(A.call('computer', { action: 'screenshot' }));
    assert.ok(ms < FAST, `the screenshot took ${Math.round(ms)} ms of a tab that is in front`);
    await A.call('tabs_close', { tabId: Number(tab.match(/tabId=(\d+)/)[1]) });
  } finally { s.closeAllConnections(); s.close(); await raw.worker(`chrome.tabs.update(${user.id}, { active: true })`); }      // (Chrome would otherwise go to the agent's tab next door)
});

test('a screenshot of a background tab gives up on a picture that has not started to come after half a second', async () => {
  const s = await stuck();
  try {
    await A.call('navigate', { url: stuckPage(s, 'w=200&h=120&stuck') });
    await sleep(300);
    const [shot, ms] = await timed(A.call('computer', { action: 'screenshot' }));
    assert.ok(ms < 1100, `the screenshot took ${Math.round(ms)} ms: it waited the whole limit for a picture that is not coming`);
    assert.ok(image(shot), 'and it is a screenshot');
  } finally { s.closeAllConnections(); s.close(); }
});

test('a screenshot of a background tab does not wait for a pixel, nor for pictures that are not on the screen', async () => {
  const s = await stuck();
  try {
    await A.call('navigate', { url: stuckPage(s, 'w=1&h=1&pixel') });
    await sleep(300);
    const [, pixel] = await timed(A.call('computer', { action: 'screenshot' }));
    assert.ok(pixel < FAST, `the screenshot took ${Math.round(pixel)} ms with a 1x1 picture that is not coming`);
    await A.call('navigate', { url: `${base}/gallery.html` });
    await sleep(500);
    const lazy = JSON.parse(await raw.page('gallery.html', `JSON.stringify([...document.images].map(i => i.complete))`));
    assert.ok(lazy.some(c => !c) && lazy.some(c => c), `some of the pictures are fetched and some are far off, which the browser does not fetch: ${lazy}`);
    const [, gallery] = await timed(A.call('computer', { action: 'screenshot' }));
    assert.ok(gallery < FAST, `the screenshot took ${Math.round(gallery)} ms of a row of lazy pictures, most of them off to the right`);
  } finally { s.closeAllConnections(); s.close(); }
});

test('a click that starts a transition returns when it has ended, and the screenshot shows the new slide, not two halves', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/slider.html` }));
  const next = ref(nav, /button "Next slide"/);
  const [out, ms] = await timed(A.call('computer', { action: 'left_click', ref: next }));
  assert.ok(ms < 1400, `the click took ${Math.round(ms)} ms (the page has a 600 ms transition)`);
  assert.match(text(out), /Slide 2/, 'the page says it has arrived: its transitionend has run');
  const shot = await A.call('computer', { action: 'screenshot' });
  const [w] = claimed(shot);
  const view = JSON.parse(await raw.page('slider.html', `JSON.stringify(view.getBoundingClientRect())`));
  const [left, middle, right] = await colors(shot, [20, 190, 380].map(dx => [view.left + dx, view.top + 20]), w);
  for (const c of [left, middle, right]) assert.ok(near(c, [34, 170, 34]), `a strip of the slide is ${c}: the green slide is not all there`);
});

test('the tab stays in the background, is drawn only while the agent works on it, and is hidden again after', async () => {
  const user = await front();
  await A.call('navigate', { url: `${base}/slider.html?rest` });
  const mine = (await tabs()).find(t => t.url.includes('slider.html?rest'));
  assert.equal(mine.active, false, 'opened in the background');
  const working = A.call('computer', { action: 'wait', duration: 2 });
  await sleep(700);
  assert.equal(await visibility('slider.html?rest'), 'visible', 'a call is working on the tab: it draws');
  await working;
  assert.equal((await tabs()).find(t => t.id === mine.id).active, false, 'still not activated');
  assert.equal((await front()).id, user.id, 'the user\'s tab is still the one in front');
  await until(async () => (await visibility('slider.html?rest')) === 'hidden', 'the tab to go back to being hidden after the agent is quiet', 8000);
});

test('the overlay is marked still in a tab that is drawn only for a call, and not in a tab the user can see', async () => {
  // (The ring no longer breathes, so the mark changes nothing you can see: it stays as the overlay's record of which kind of tab it is in.)
  await A.call('navigate', { url: `${base}/slider.html?glow` });
  const hidden = await raw.overlay('slider.html?glow');
  assert.ok(hidden.includes('on') && hidden.includes('still'), `in a background tab the overlay is ${hidden}`);
  const front = await A.call('tabs_create', { url: `${base}/form.html?glowfront`, foreground: true });
  await A.call('read_page', {});
  const shown = await raw.overlay('form.html?glowfront');
  assert.ok(shown.includes('on') && !shown.includes('still'), `in a tab in front the overlay is ${shown}`);
  await A.call('tabs_close', { tabId: Number(text(front).match(/tabId=(\d+)/)[1]) });
});
