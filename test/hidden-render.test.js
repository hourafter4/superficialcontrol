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
const shots = await import('./shots.js');

let raw, srv, base, A;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const { text, image, claimed, near } = shots;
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
const colors = (shot, points, cssWidth) => shots.colors(raw, shot, points, cssWidth);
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

const assertWholeViewport = shot => shots.assertWholeViewport(raw, shot);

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

test('at a browser zoom of 125% a page that is scrolled down gives the part that is in view, from the right place', async () => {
  await A.call('navigate', { url: `${base}/corners.html?scrollzoom` });
  const tab = await raw.worker(`chrome.tabs.query({}).then(ts => ts.find(t => t.url.includes('corners.html?scrollzoom')).id)`);
  try {
    await raw.worker(`chrome.tabs.setZoom(${tab}, 1.25)`);
    await sleep(300);
    // A teal band at 1500 px down the page, and the page scrolled to 1450: the band is 50 to 150 px (CSS) below the top of the viewport.
    await raw.page('corners.html?scrollzoom', `document.body.insertAdjacentHTML('beforeend', '<div style="position:absolute;left:0;top:1500px;width:100%;height:100px;background:rgb(0,160,160)"></div><div style="height:4000px"></div>'); scrollTo(0, 1450)`);
    await sleep(300);
    const shot = await A.call('computer', { action: 'screenshot' });
    const [w] = claimed(shot);
    const [band, above, below] = await colors(shot, [[w / 2, 100], [w / 2, 20], [w / 2, 200]], w);
    assert.ok(near(band, [0, 160, 160]), `where the band is, the screenshot shows ${band}`);
    assert.ok(near(above, [238, 238, 238]) && near(below, [238, 238, 238]), `above and below the band it shows ${above} and ${below}: the page`);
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
// A limit in milliseconds judges the machine as much as the code, and a busy one is slow in bursts: what is timed is done up to three times and has to be within the limit
// once (code that waits for what these tests say it must not wait for waits every time). `run` returns what it made and how long that took.
async function within(limit, run) {
  let best;
  for (let i = 0; i < 3 && !(best && best[1] < limit); i++) { const got = await run(); if (!best || got[1] < best[1]) best = got; }
  return best;
}

test('a picture that is not the size the reply says is taken again from the metrics as they are then', async () => {
  await A.call('navigate', { url: `${base}/corners.html?retake` });
  // The first reading of the metrics is wrong, as one that came a moment before the page was told its size would be: the page seems a half wider than it is.
  await raw.worker(`(() => {
    globalThis.realSend = chrome.debugger.sendCommand;
    globalThis.captures = 0; let lied = false;
    chrome.debugger.sendCommand = async (target, method, params) => {
      const r = await globalThis.realSend.call(chrome.debugger, target, method, params);
      if (method === 'Page.captureScreenshot') globalThis.captures++;
      if (method === 'Page.getLayoutMetrics' && !lied) { lied = true; r.cssLayoutViewport = { ...r.cssLayoutViewport, clientWidth: r.cssLayoutViewport.clientWidth * 1.5 }; }
      return r;
    };
  })()`);
  try {
    await assertWholeViewport(await A.call('computer', { action: 'screenshot' }));
    assert.equal(await raw.worker('globalThis.captures'), 2, 'the first picture was the wrong size and was taken again');
  } finally { await raw.worker(`chrome.debugger.sendCommand = globalThis.realSend`); }          // (back to the browser's own)
});

test('a screenshot of a tab in front does not wait for pictures at all', async () => {
  const s = await stuck(), user = await front();
  try {
    const tab = text(await A.call('tabs_create', { url: stuckPage(s, 'w=200&h=120'), foreground: true }));
    await sleep(500);                                  // the page has asked for its picture, which is not coming
    const [, ms] = await within(FAST, () => timed(A.call('computer', { action: 'screenshot' })));
    assert.ok(ms < FAST, `the screenshot took ${Math.round(ms)} ms of a tab that is in front`);
    await raw.worker(`chrome.tabs.remove(${Number(tab.match(/tabId=(\d+)/)[1])})`);               // (not tabs_close: a tab opened in front is the user's to close)
  } finally { s.closeAllConnections(); s.close(); await raw.worker(`chrome.tabs.update(${user.id}, { active: true })`); }      // (Chrome would otherwise go to the agent's tab next door)
});

test('a screenshot of a background tab gives up on a picture that has not started to come after half a second', async () => {
  const s = await stuck();
  try {
    await A.call('navigate', { url: stuckPage(s, 'w=200&h=120&stuck') });
    await sleep(300);
    const [shot, ms] = await within(1100, () => timed(A.call('computer', { action: 'screenshot' })));
    assert.ok(ms < 1100, `the screenshot took ${Math.round(ms)} ms: it waited the whole limit for a picture that is not coming`);
    assert.ok(image(shot), 'and it is a screenshot');
  } finally { s.closeAllConnections(); s.close(); }
});

test('a screenshot of a background tab does not wait for a pixel, nor for pictures that are not on the screen', async () => {
  const s = await stuck();
  try {
    await A.call('navigate', { url: stuckPage(s, 'w=1&h=1&pixel') });
    await sleep(300);
    const [, pixel] = await within(FAST, () => timed(A.call('computer', { action: 'screenshot' })));
    assert.ok(pixel < FAST, `the screenshot took ${Math.round(pixel)} ms with a 1x1 picture that is not coming`);
    await A.call('navigate', { url: `${base}/gallery.html` });
    await sleep(500);
    const lazy = JSON.parse(await raw.page('gallery.html', `JSON.stringify([...document.images].map(i => i.complete))`));
    assert.ok(lazy.some(c => !c) && lazy.some(c => c), `some of the pictures are fetched and some are far off, which the browser does not fetch: ${lazy}`);
    // (A picture on the screen that is still coming is waited for, as it should be, and on a busy machine the local ones are slow: time the screenshot once they have come.)
    await until(() => raw.page('gallery.html', `[...document.images].filter(i => { const b = i.getBoundingClientRect(); return b.width >= 4 && b.height >= 4 && b.bottom > 0 && b.top < innerHeight && b.right > 0 && b.left < innerWidth; }).every(i => i.complete)`), 'the pictures on the screen to have come', 10000);
    const [, gallery] = await within(FAST, () => timed(A.call('computer', { action: 'screenshot' })));
    assert.ok(gallery < FAST, `the screenshot took ${Math.round(gallery)} ms of a row of lazy pictures, most of them off to the right`);
  } finally { s.closeAllConnections(); s.close(); }
});

test('a click that starts a transition returns when it has ended, and the screenshot shows the new slide, not two halves', async () => {
  const [out, ms] = await within(1900, async () => {
    const nav = text(await A.call('navigate', { url: `${base}/slider.html` }));
    return timed(A.call('computer', { action: 'left_click', ref: ref(nav, /button "Next slide"/) }));
  });
  assert.ok(ms < 1900, `the click took ${Math.round(ms)} ms (the page has a 600 ms transition; it used to sit out about 2 s for a transition that could not run)`);
  // On a quiet machine the reply already says so; one that is busy can list the page a moment early, so the page is asked until it has: its transitionend has run. (Asked for its text:
  // read_page lists controls, and the words "Slide 2" are in a span.)
  await until(async () => /Slide 2/.test(text(out)) || /Slide 2/.test(text(await A.call('get_page_text', {}))), `the page to say it has arrived (the reply was: ${text(out).slice(0, 200)})`, 15000);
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
  await raw.worker(`chrome.tabs.remove(${Number(text(front).match(/tabId=(\d+)/)[1])})`);          // (not tabs_close: a tab opened in front is the user's to close)
});
