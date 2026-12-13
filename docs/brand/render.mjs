// Render the brand sources in docs/brand/ to PNGs with headless Chromium (Playwright).
//   node docs/brand/render.mjs
// Writes extension/icon{16,32,48,128}.png, docs/brand/banner.png, docs/brand/screens/icons.png (the shipped icon on light and dark toolbars)
// and docs/brand/screens/icon-options.png (the three candidates A, B and C, for the owner to choose from; A is shipped).
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const svg = name => fs.readFileSync(path.join(here, name), 'utf8');

const browser = await chromium.launch();
const page = await browser.newPage();

// Icons: the master (icon.svg) for 48 and 128, the small-size composition (icon-small.svg) for 16 and 32.
const icons = [[16, 'icon-small.svg'], [32, 'icon-small.svg'], [48, 'icon.svg'], [128, 'icon.svg']];
for (const [size, src] of icons) {
  await page.setViewportSize({ width: size, height: size });
  const s = svg(src).replace(/width="\d+" height="\d+"/, `width="${size}" height="${size}"`);
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block}</style>${s}`);
  await page.screenshot({ path: path.join(root, `extension/icon${size}.png`), omitBackground: true });
}

// Contact sheet: every icon at its real pixel size and at 4x, on a light and a dark toolbar.
const cell = (bg, fg) => `<div style="background:${bg};color:${fg};padding:20px 24px;display:flex;gap:28px;align-items:end">
  ${icons.map(([s]) => `<figure style="margin:0;display:grid;gap:6px;justify-items:center">
    <img src="${pathToFileURL(path.join(root, `extension/icon${s}.png`))}" width="${s}" height="${s}">
    <figcaption style="font:11px ui-monospace,monospace">${s}</figcaption></figure>`).join('')}
  ${icons.slice(0, 2).map(([s]) => `<img src="${pathToFileURL(path.join(root, `extension/icon${s}.png`))}" width="${s * 4}" height="${s * 4}" style="image-rendering:pixelated">`).join('')}
</div>`;
await page.setViewportSize({ width: 560, height: 300 });
await page.goto(pathToFileURL(path.join(here, 'banner.html')).href);   // file:// origin so the <img> file URLs load
await page.setContent(`<body style="margin:0">${cell('#f1f3f4', '#202124')}${cell('#202124', '#e8eaed')}</body>`);
fs.mkdirSync(path.join(here, 'screens'), { recursive: true });
await page.screenshot({ path: path.join(here, 'screens/icons.png'), fullPage: true });

// The three candidates. A is icon.svg and icon-small.svg (shipped); B and C are drawn here from the same cursor.
const INK = '#18181b', PURPLE = '#8958FE', WHITE = '#ffffff';
const CURSOR_128 = 'M47 43 L67.6 95.3 L74.8 73.5 L96.5 66.7 Z', CURSOR_16 = 'M4.6 3.9 L7.5 11.9 L8.6 8.6 L11.9 7.5 Z';
const big = (tile, cursor) => `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><rect x="8" y="8" width="112" height="112" rx="25" fill="${tile}"/>`
  + `<path transform="translate(64 64) scale(1.3) translate(-71.75 -69.15)" fill="${cursor}" stroke="${cursor}" stroke-width="2" stroke-linejoin="round" d="${CURSOR_128}"/></svg>`;
const small = (tile, cursor) => `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><rect width="16" height="16" rx="3.5" fill="${tile}"/>`
  + `<path transform="translate(8 8) scale(1.25) translate(-8.25 -7.9)" fill="${cursor}" stroke="${cursor}" stroke-width=".5" stroke-linejoin="round" d="${CURSOR_16}"/></svg>`;
const OPTIONS = [
  ['A', 'Ink tile, white cursor, purple ring (shipped)', svg('icon.svg'), svg('icon-small.svg')],
  ['B', 'Purple tile, white cursor', big(PURPLE, WHITE), small(PURPLE, WHITE)],
  ['C', 'Ink tile, purple cursor', big(INK, PURPLE), small(INK, PURPLE)],
];
const shot = async (markup, size) => {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block}</style>${markup.replace(/width="\d+" height="\d+"/, `width="${size}" height="${size}"`)}`);
  return `data:image/png;base64,${(await page.screenshot({ omitBackground: true })).toString('base64')}`;
};
const rows = [];
for (const [id, note, large, little] of OPTIONS) rows.push({ id, note, 128: await shot(large, 128), 48: await shot(large, 48), 32: await shot(little, 32), 16: await shot(little, 16) });
const panel = (bg, fg, sub) => `<section style="background:${bg};color:${fg};padding:20px 24px;display:grid;gap:18px">${rows.map(r => `<div style="display:flex;gap:22px;align-items:end">
  <div style="width:150px;align-self:center;display:grid;gap:4px"><b style="font:600 28px system-ui">${r.id}</b><span style="font:12px/1.4 system-ui;color:${sub}">${r.note}</span></div>
  <img src="${r[128]}" width="128" height="128"><img src="${r[48]}" width="48" height="48"><img src="${r[32]}" width="32" height="32"><img src="${r[16]}" width="16" height="16">
  <img src="${r[32]}" width="128" height="128" style="image-rendering:pixelated"><img src="${r[16]}" width="128" height="128" style="image-rendering:pixelated"></div>`).join('')}</section>`;
await page.setViewportSize({ width: 1180, height: 620 });
await page.setContent(`<body style="margin:0;display:grid;grid-template-columns:1fr 1fr">${panel('#f1f3f4', '#202124', '#5f6368')}${panel('#202124', '#e8eaed', '#9aa0a6')}</body>`);
await page.screenshot({ path: path.join(here, 'screens/icon-options.png'), fullPage: true });

// README banner.
const banner = await browser.newPage({ viewport: { width: 1280, height: 400 }, deviceScaleFactor: 2 });
await banner.goto(pathToFileURL(path.join(here, 'banner.html')).href);
await banner.evaluate(() => document.fonts.ready);
await banner.screenshot({ path: path.join(here, 'banner.png') });

await browser.close();
console.log('rendered icons, icon options, contact sheet and banner');
