// Chrome Web Store images: 5 screenshots (1280x800), the small promo tile (440x280) and the marquee (1400x560).
//   node store/images/render.mjs
// Every product picture is a real capture: the extension runs in the throwaway test browser (test/launch.js),
// driven through the bridge like a harness would, on the local fixture pages and on public Wikipedia pages
// (nothing is signed in to). Only the caption band and the layout around the captures are composed in HTML.
// Captures are page screenshots taken by Playwright, never the real screen. Nothing is signed in to and nothing is submitted.
// Look: paper background, ink headlines with no coloured half, the brand line in regular weight, every capture framed with a 1 px border,
// radius 12 and the one shadow (docs/brand/README.md). No fonts are embedded: the system stack.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const RAW = path.join(os.tmpdir(), 'sc-store-raw');          // raw captures, for checking; not part of the repo
fs.rmSync(RAW, { recursive: true, force: true });
fs.mkdirSync(RAW, { recursive: true });
const SC_HOME = path.join(os.tmpdir(), 'sc-store-images');
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch, EXT_ID } = await import('../../test/launch.js');
const { serve } = await import('../../test/server.js');
const { BrowserClient } = await import('../../bridge/client.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const refIn = (listing, re) => {
  const line = listing.split('\n').find(l => re.test(l));
  if (!line) throw new Error(`no element matching ${re} in:\n${listing.slice(0, 2000)}`);
  return line.match(/\[(ref_\d+)\]/)[1];
};

const shots = {};                                   // name -> PNG buffer
async function snap(page, name) {
  shots[name] = await page.screenshot();
  fs.writeFileSync(path.join(RAW, `${name}.png`), shots[name]);
}

// ---------------------------------------------------------------- captures
const { srv, base } = await serve();
const WIKI = 'https://en.wikipedia.org/wiki';
let listing = '';                                   // read_page output shown on slide 5

async function browser() {
  const b = await launch({ scHome: SC_HOME, profile: '.profiles/store-images', animate: 'smooth' });
  // Agents act without the per-site prompt here: the captures are about the overlay, not the prompt.
  await b.sw.evaluate(() => chrome.storage.local.set({ permMode: 'act' }));
  for (let i = 0; i < 80 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
  return b;
}
// Open a URL in the session's tab at a given viewport size, then return the fresh listing.
async function open(C, ctx, url, width, height) {
  await C.call('navigate', { url });
  const last = decodeURIComponent(new URL(url).pathname.split('/').pop());   // survives redirects like /w/index.php?title=…
  const page = ctx.pages().find(p => decodeURIComponent(p.url()).includes(last));
  await page.setViewportSize({ width, height });
  await page.evaluate(() => document.fonts.ready);
  await sleep(300);
  return { page, listing: text(await C.call('read_page', {})) };
}

// Where the agent's cursor is and the box of its name pill, in the page's viewport (the overlay is in a closed shadow root: the extension's
// own script world can read it).
async function overlayOf(sw, page) {
  const id = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, page.url());
  const [{ result }] = await sw.evaluate(tabId => chrome.scripting.executeScript({ target: { tabId }, func: () => {
    for (const host of document.documentElement.children) {
      const sh = chrome.dom.openOrClosedShadowRoot(host);
      if (sh?.querySelector('.root')) { const t = sh.querySelector('.tag').getBoundingClientRect(); return { pos: window.__sc.overlay.pos(), tag: { left: t.left, top: t.top, right: t.right, bottom: t.bottom }, w: innerWidth, h: innerHeight }; }
    }
  } }), id);
  return result;
}

{
  const { ctx } = await browser();
  const claude = new BrowserClient('Claude Code');   // first session: LYSIU purple
  const codex = new BrowserClient('Codex');          // second session: blue
  try {
    // 5. The same kind of page as the model reads it: hovering a link, plus the read_page listing it got. First, in a fresh session: a ref is
    // never reused, so every page read before this one would have counted the numbers up (a fresh read of this page stays in the hundreds, as
    // it always did; the card must not show thousands).
    let { page, listing: l } = await open(claude, ctx, `${WIKI}/Web_browser`, 700, 580);
    listing = l;
    const top = Math.max(...[...listing.matchAll(/\[ref_(\d+)\]/g)].map(m => Number(m[1])));
    if (top >= 1000) throw new Error(`the listing on slide 5 runs up to ref_${top}: capture it first, in a fresh session`);
    await claude.call('computer', { action: 'hover', ref: refIn(listing, /link "Web server"/) });
    await sleep(300);
    await snap(page, 'read');

    // 1. Hero: Claude Code clicking a link in a Wikipedia article. Frames are taken during the glide; the last
    // one before the click navigates away is kept (cursor on the target, highlight, status line).
    ({ page, listing: l } = await open(claude, ctx, `${WIKI}/Web_browser`, 1120, 580));
    let pending = claude.call('computer', { action: 'left_click', ref: refIn(l, /link "Application software"/) });
    let done = false;
    pending.finally(() => { done = true; }).catch(() => {});
    while (!done) {
      const frame = await page.screenshot();
      if (!page.url().endsWith('/Web_browser')) break;
      shots.hero = frame;
    }
    fs.writeFileSync(path.join(RAW, 'hero.png'), shots.hero);
    await pending.catch(() => {});

    // 2. Two agents at once, each in its own colour: Claude Code filling a form, Codex searching Wikipedia.
    ({ page, listing: l } = await open(claude, ctx, `${base}/form.html`, 548, 560));
    await claude.call('computer', { action: 'type', ref: refIn(l, /textbox "Name"/), text: 'Ada Lovelace', clear: true });
    pending = claude.call('computer', { action: 'type', ref: refIn(l, /textbox "Email"/), text: 'ada@example.com', clear: true });
    const form = page;
    const { page: search, listing: s } = await open(codex, ctx, `${WIKI}/Special:Search`, 548, 560);
    const searching = codex.call('computer', { action: 'type', ref: refIn(s, /^combobox /), text: 'Analytical Engine', clear: true });
    await sleep(900);
    await snap(form, 'form');
    await snap(search, 'search');
    await Promise.all([pending, searching].map(p => p.catch(() => {})));

    // 3. The handoff card on a sign-in page (nothing is typed or submitted).
    ({ page } = await open(claude, ctx, `${WIKI}/Special:UserLogin`, 1120, 580));
    const ask = claude.call('request_user', { reason: 'Sign in to Wikipedia, then press Done.', kind: 'login', timeout_s: 3 });
    await sleep(1500);
    await snap(page, 'handoff');
    await ask.catch(() => {});
  } finally {
    claude.close(); codex.close();
    await ctx.close();
  }
}

{
  // 4. The side panel's Agents view next to the page one agent is working in: Claude Code pointing at a link
  // while Codex waits for the user to sign in. The panel opens first, so it is in no agent's session.
  const { ctx, sw } = await browser();
  const claude = new BrowserClient('Claude Code', undefined, { via: 'mcp', project: 'history-site', task: 'Research early computers', model: 'claude-opus-5-5' });   // first session: LYSIU purple
  const codex = new BrowserClient('Codex', undefined, { via: 'cli', project: 'wiki-edits', task: 'Fix article links', model: 'gpt-6-luna' });          // second session: blue
  try {
    const panel = await ctx.newPage();
    await panel.setViewportSize({ width: 380, height: 580 });
    await panel.emulateMedia({ colorScheme: 'light' });
    await panel.goto(`chrome-extension://${EXT_ID}/sidepanel.html`);
    await panel.evaluate(() => document.fonts.ready);
    const { page } = await open(claude, ctx, `${WIKI}/Analytical_engine`, 716, 580);
    await codex.call('navigate', { url: `${WIKI}/Difference_engine` });
    await codex.call('tabs_create', { url: `${WIKI}/Special:UserLogin` });
    const ask = codex.call('request_user', { reason: 'Sign in to Wikipedia, then press Done.', kind: 'login', timeout_s: 30 });
    await panel.locator('.sess.waiting').waitFor({ timeout: 10000 });
    await panel.locator('.ico.spin').waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
    // The service worker pushes status to the panel as it changes: hover the intended links, in this order, until a snapshot lands
    // mid-glide and shows Claude Code working. Each one must be a link in the first paragraph, well inside the frame, so that the cursor
    // lands on it and its name pill is not cut off by the frame's edge: both are checked, and the capture fails rather than keep a bad frame.
    const intended = ['Charles Babbage', 'difference engine', 'mechanical calculator'];
    const inView = text(await claude.call('read_page', { filter: 'viewport' })).split('\n');
    for (const name of intended) {
      const line = inView.find(x => x.trim().startsWith(`link "${name}" [ref_`));
      if (!line) continue;
      const hover = claude.call('computer', { action: 'hover', ref: line.match(/\[(ref_\d+)\]/)[1] });
      let done = false;
      hover.finally(() => { done = true; }).catch(() => {});
      while (!done && !(await panel.locator('.sess.working').count())) await sleep(40);
      if (!done) await snap(panel, 'panel');
      await hover.catch(() => {});
      if (!shots.panel) continue;
      const o = await overlayOf(sw, page);                       // the cursor has landed: is it on the link, and is the name pill in the frame?
      const under = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('a')?.textContent?.trim(), [o.pos.x, o.pos.y]);
      if (under !== name) throw new Error(`the hover landed on ${JSON.stringify(under)}, not on "${name}"`);
      if (o.tag.left < 8 || o.tag.top < 8 || o.tag.right > o.w - 8 || o.tag.bottom > o.h - 8) throw new Error(`the name pill ${JSON.stringify(o.tag)} is cut off by the ${o.w}x${o.h} frame`);
      await snap(page, 'panel-page');
      break;
    }
    if (!shots.panel || !shots['panel-page']) throw new Error('the Agents view never showed Claude Code working on one of the intended links');
    await codex.call('request_user', { user_done: true }).catch(() => {});
    await ask.catch(() => {});
  } finally {
    claude.close(); codex.close();
    await ctx.close();
  }
}
srv.close();
fs.rmSync(path.join(root, '.profiles/store-images'), { recursive: true, force: true });

// ---------------------------------------------------------------- composition
const icon = fs.readFileSync(path.join(root, 'docs/brand/icon.svg'), 'utf8').replace(/width="\d+" height="\d+"/, 'width="100%" height="100%"');
const img = name => `data:image/png;base64,${shots[name].toString('base64')}`;
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

const CSS = `
:root{--text:#18181b;--text-secondary:#52525b;--text-muted:#6c6c75;--border:#e4e4e7;
  --sans:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;--mono:ui-monospace,"SF Mono",Menlo,Consolas,monospace;
  --shadow:0 1px 2px rgba(0,0,0,.12),0 8px 24px rgba(0,0,0,.16)}
*{box-sizing:border-box}
html,body{margin:0;overflow:hidden}
body{background:#fafafa;color:var(--text);font-family:var(--sans);position:relative;-webkit-font-smoothing:antialiased}
.brand{display:flex;align-items:center;gap:10px;font-size:15px;font-weight:400;color:var(--text-secondary)}
.brand i{display:block;width:28px;height:28px}
h1{margin:0;font-weight:600;letter-spacing:-.02em;line-height:1.1;color:var(--text)}
.sub{margin:0;color:var(--text-secondary);font-weight:400}
.shot{display:block;border-radius:12px;border:1px solid var(--border);box-shadow:var(--shadow)}
.mono{font-family:var(--mono)}
`;
const brandLine = `<div class="brand"><i>${icon}</i>Superficial Control · by LYSIU</div>`;

// Screenshot slide: caption band on top, real captures below.
function slide(head, sub, body) {
  return `<style>${CSS}
  .cap{position:absolute;left:80px;top:36px;right:80px}
  .cap h1{font-size:38px;margin-top:20px}
  .cap .sub{font-size:17px;margin-top:10px}
  .area{position:absolute;left:80px;right:80px;top:188px;bottom:32px;display:flex;gap:24px;align-items:flex-start}
  </style>
  <div class="cap">${brandLine}<h1>${head}</h1><p class="sub">${sub}</p></div>
  <div class="area">${body}</div>`;
}

// The listing from the article's title on (the site's menus come first in the real listing), long names shortened.
const refLines = listing.split('\n').filter(l => /\[ref_\d+\]/.test(l));
const listingLines = refLines.slice(Math.max(0, refLines.findIndex(l => /level=1/.test(l))))
  .filter(l => !/^radio |ctrl-|protected|saved items/.test(l)).slice(0, 26)
  .map(l => l.trim().replace(/"([^"]{30})[^"]+"/, '"$1…"'));
const listingCard = `<div class="shot mono" style="width:396px;height:580px;background:#fff;padding:18px;font-size:11.5px;line-height:1.72;color:var(--text-secondary);overflow:hidden;white-space:pre">`
  + `<div style="font:500 12px/1 var(--sans);color:var(--text);margin-bottom:12px">What the model gets</div>`
  + listingLines.map(l => esc(l).replace(/\[(ref_\d+)\]/, '<span style="color:var(--text)">[$1]</span>')).join('\n')
  + `</div>`;

const SLIDES = {
  '1-any-agent': () => slide('Any agent can drive your real Chrome.',
    'Coding agents, MCP clients or your own script, with every action shown on screen.',
    `<img class="shot" src="${img('hero')}" width="1120" height="580">`),
  '2-every-agent-its-colour': () => slide('Every agent gets its own colour.',
    'An outline round the tab, a named cursor and a status line, all in the agent\'s colour, so you always know who is acting.',
    `<img class="shot" src="${img('form')}" width="548" height="560"><img class="shot" src="${img('search')}" width="548" height="560">`),
  '3-sign-in-stays-with-you': () => slide('Sign-ins stay with you.',
    'At a login, 2FA, CAPTCHA or a decision, the agent hands you the tab and waits for your answer.',
    `<img class="shot" src="${img('handoff')}" width="1120" height="580">`),
  '4-any-model-side-panel': () => slide('See which agent has which tab.',
    'Each agent, its tabs and what it is doing, with a Pause button. Its Ask view runs any model you bring.',
    `<img class="shot" src="${img('panel-page')}" width="716" height="580"><img class="shot" src="${img('panel')}" width="380" height="580">`),
  '5-compact-page-reads': () => slide('Fast because pages are read compactly.',
    'The model gets one line per element with a stable ref, not the raw page.',
    `<img class="shot" src="${img('read')}" width="700" height="580">${listingCard}`),
};

const composer = await chromium.launch();
const out = async (name, html, width, height) => {
  const p = await composer.newPage({ viewport: { width, height } });
  await p.setContent(html);
  await p.evaluate(() => document.fonts.ready);
  await p.evaluate(() => Promise.all([...document.images].map(i => i.decode())));
  await p.screenshot({ path: path.join(here, `${name}.png`) });   // opaque page: 24-bit RGB, no alpha
  await p.close();
};

for (const [name, html] of Object.entries(SLIDES)) await out(`screenshot-${name}`, html(), 1280, 800);

// Small promo tile, 440x280: the mark, the name, one line.
await out('promo-small-440x280', `<style>${CSS}
  body{padding:34px 36px}
  .m{width:56px;height:56px}
  h1{font-size:32px;margin-top:20px}
  .sub{font-size:15px;margin-top:10px;line-height:1.45}
  .by{position:absolute;left:36px;bottom:26px;font-size:12px;color:var(--text-muted)}
  </style><div class="m">${icon}</div><h1>Superficial Control</h1>
  <p class="sub">Any agent, any model, your real browser.<br>Every action on screen.</p>
  <div class="by">by LYSIU</div>`, 440, 280);

// Marquee, 1400x560: the README banner's layout, with two agents' real captures on the right. Scaled to ~0.6 the
// 2 px tab outline would survive on some edges only, so its edge is cropped off; the named cursors show who acts.
await out('marquee-1400x560', `<style>${CSS}
  .l{position:absolute;left:80px;top:0;bottom:0;width:560px;display:flex;flex-direction:column;justify-content:center}
  .l h1{font-size:54px;margin-top:26px}
  .l .sub{font-size:19px;margin-top:18px;line-height:1.5}
  .r{position:absolute;top:110px;width:330px;height:337px;overflow:hidden}
  .r img{position:absolute;left:-2px;top:-2px;width:calc(100% + 4px);height:calc(100% + 4px)}
  </style>
  <div class="l">${brandLine}<h1>Any agent.<br>Any model.<br>Your real Chrome.</h1>
  <p class="sub">Every click and keystroke shown on screen.</p></div>
  <div class="shot r" style="left:680px"><img src="${img('form')}"></div>
  <div class="shot r" style="left:1030px"><img src="${img('search')}"></div>`, 1400, 560);

await composer.close();
console.log('wrote', fs.readdirSync(here).filter(f => f.endsWith('.png')).join(', '), '\nraw captures in', RAW);
