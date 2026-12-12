// A screenshot is as big as it says, whatever the display's scale factor and the page's zoom. The browser launch.js starts is Playwright's, which
// answers for every page it drives; these run in a Chromium of their own (raw.js), at the scale of a Retina display (2).
import os from 'node:os';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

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
