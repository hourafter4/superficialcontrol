// Render docs/brand/bench.html to docs/brand/bench.png (1600x900 @2x) with headless Chromium.
//   node docs/brand/render-bench.mjs
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2 });
await page.goto(pathToFileURL(path.join(here, 'bench.html')).href);
await page.screenshot({ path: path.join(here, 'bench.png') });
await browser.close();
