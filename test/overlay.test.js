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

// Count pixels of the default session colour (LYSIU purple #8958FE, possibly blended into the glow) in an image,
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

test('glow, cursor and highlight are on screen while acting', async () => {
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
  assert.ok(o.edge, 'glow border should be visible at the viewport edge');
  assert.ok(o.total > 2000, `expected glow+cursor+highlight pixels, got ${o.total}`);
});

// Starting an action puts the glow up and sets the status pill in a single overlay call. The overlay lives in a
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
  assert.equal(o.edge, false, 'glow leaked into model screenshot');
  assert.ok(o.total < 200, `overlay pixels leaked: ${o.total}`);
});
