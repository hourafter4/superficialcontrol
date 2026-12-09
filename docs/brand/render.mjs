// Render the brand sources in docs/brand/ to PNGs with headless Chromium (Playwright).
//   node docs/brand/render.mjs
// Writes extension/icon{16,32,48,128}.png, docs/brand/banner.png and docs/brand/screens/icons.png.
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

// README banner.
const banner = await browser.newPage({ viewport: { width: 1280, height: 400 }, deviceScaleFactor: 2 });
await banner.goto(pathToFileURL(path.join(here, 'banner.html')).href);
await banner.evaluate(() => document.fonts.ready);
await banner.screenshot({ path: path.join(here, 'banner.png') });

await browser.close();
console.log('rendered icons, contact sheet and banner');
