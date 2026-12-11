// Chrome Web Store images: 5 screenshots (1280x800), the small promo tile (440x280) and the marquee (1400x560).
//   node store/images/render.mjs
// Every product picture is a real capture: the extension runs in the throwaway test browser (test/launch.js),
// driven through the bridge like a harness would, on the local fixture pages and on public Wikipedia pages
// (nothing is signed in to). Only the caption band and the layout around the captures are composed in HTML.
// Captures are page screenshots taken by Playwright, never the real screen.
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

{
  const { ctx } = await browser();
  const claude = new BrowserClient('Claude Code');   // first session: LYSIU purple
  const codex = new BrowserClient('Codex');          // second session: cyan
  try {
    // 1. Hero: Claude Code clicking a link in a Wikipedia article. Frames are taken during the glide; the last
    // one before the click navigates away is kept (cursor on the target, highlight, status line).
    let { page, listing: l } = await open(claude, ctx, `${WIKI}/Web_browser`, 1120, 580);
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

    // 5. The same kind of page as the model reads it: hovering a link, plus the read_page listing it got.
    ({ page, listing } = await open(claude, ctx, `${WIKI}/Web_browser`, 700, 580));
    await claude.call('computer', { action: 'hover', ref: refIn(listing, /link "Web server"/) });
    await sleep(300);
    await snap(page, 'read');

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
  const { ctx } = await browser();
  const claude = new BrowserClient('Claude Code', undefined, { via: 'mcp', project: 'history-site', task: 'Research early computers', model: 'claude-opus-5-5' });   // first session: LYSIU purple
  const codex = new BrowserClient('Codex', undefined, { via: 'cli', project: 'wiki-edits', task: 'Fix article links', model: 'gpt-6-luna' });          // second session: cyan
  try {
    const panel = await ctx.newPage();
    await panel.setViewportSize({ width: 380, height: 580 });
    await panel.emulateMedia({ colorScheme: 'dark' });
    await panel.goto(`chrome-extension://${EXT_ID}/sidepanel.html`);
    await panel.evaluate(() => document.fonts.ready);
    const { page } = await open(claude, ctx, `${WIKI}/Analytical_engine`, 716, 580);
    await codex.call('navigate', { url: `${WIKI}/Difference_engine` });
    await codex.call('tabs_create', { url: `${WIKI}/Special:UserLogin` });
    const ask = codex.call('request_user', { reason: 'Sign in to Wikipedia, then press Done.', kind: 'login', timeout_s: 30 });
    await panel.locator('.sess.waiting').waitFor({ timeout: 10000 });
    await panel.locator('.ico.spin').waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
    // The service worker pushes status to the panel as it changes: hover links in view (so nothing scrolls) until
    // a snapshot lands mid-glide and shows Claude Code working.
    const inView = text(await claude.call('read_page', { filter: 'viewport' })).split('\n');
    const links = inView.slice(Math.max(0, inView.findIndex(x => /level=1/.test(x)))).filter(x => /^\s*link "[^"[]{6,}" \[ref_\d+\]/.test(x));   // article links, not "View history [ctrl-…]"
    for (const line of links.slice(0, 8)) {
      const hover = claude.call('computer', { action: 'hover', ref: line.match(/\[(ref_\d+)\]/)[1] });
      let done = false;
      hover.finally(() => { done = true; }).catch(() => {});
      while (!done && !(await panel.locator('.sess.working').count())) await sleep(40);
      if (!done) await snap(panel, 'panel');
      await hover.catch(() => {});
      if (shots.panel) { await snap(page, 'panel-page'); break; }   // the page once the cursor has landed
    }
    if (!shots.panel) throw new Error('the Agents view never showed Claude Code working');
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
const b64 = f => fs.readFileSync(f).toString('base64');
const font = (fam, w, f) => `@font-face{font-family:${fam};font-weight:${w};src:url(data:font/woff2;base64,${b64(path.join(root, 'extension/fonts', f))}) format('woff2')}`;
const icon = fs.readFileSync(path.join(root, 'docs/brand/icon.svg'), 'utf8').replace(/width="\d+" height="\d+"/, 'width="100%" height="100%"');
const img = name => `data:image/png;base64,${shots[name].toString('base64')}`;
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

const CSS = `
${font('Poppins', 400, 'poppins-400.woff2')}${font('Poppins', 500, 'poppins-500.woff2')}${font('Poppins', 600, 'poppins-600.woff2')}
${font('JetBrains Mono', 400, 'jetbrains-mono-400.woff2')}
*{box-sizing:border-box}
html,body{margin:0;overflow:hidden}
body{background:#000;color:#f4f4f6;font-family:Poppins,sans-serif;position:relative;
  background-image:radial-gradient(ellipse 70% 60% at 12% 0%,rgba(137,88,254,.26),transparent 70%),
    radial-gradient(ellipse 50% 50% at 100% 100%,rgba(14,154,200,.10),transparent 70%),
    radial-gradient(rgba(255,255,255,.05) 1px,transparent 1px);
  background-size:auto,auto,24px 24px}
.brand{display:flex;align-items:center;gap:12px;font:400 13px/1 'JetBrains Mono',monospace;letter-spacing:.18em;text-transform:uppercase;color:#b8b8c6}
.brand i{display:block;width:30px;height:30px}
.brand b{font-weight:400;color:#787890}
h1{margin:0;font-weight:600;letter-spacing:-.02em;line-height:1.1}
h1 em{font-style:normal;color:#8958FE}
.sub{margin:0;color:#b8b8c6;font-weight:400}
.shot{display:block;border-radius:12px;border:1px solid #333;box-shadow:0 24px 60px rgba(0,0,0,.6),0 0 0 6px rgba(137,88,254,.08)}
.mono{font-family:'JetBrains Mono',monospace}
`;
const brandLine = `<div class="brand"><i>${icon}</i>Superficial Control <b>· by LYSIU</b></div>`;

// Screenshot slide: caption band on top, real captures below.
function slide(head, sub, body) {
  return `<style>${CSS}
  .cap{position:absolute;left:80px;top:36px;right:80px}
  .cap h1{font-size:38px;margin-top:22px}
  .cap .sub{font-size:17px;margin-top:10px}
  .area{position:absolute;left:80px;right:80px;top:196px;bottom:24px;display:flex;gap:24px;align-items:flex-start}
  </style>
  <div class="cap">${brandLine}<h1>${head}</h1><p class="sub">${sub}</p></div>
  <div class="area">${body}</div>`;
}

// The listing from the article's title on (the site's menus come first in the real listing), long names shortened.
const refLines = listing.split('\n').filter(l => /\[ref_\d+\]/.test(l));
const listingLines = refLines.slice(Math.max(0, refLines.findIndex(l => /level=1/.test(l))))
  .filter(l => !/^radio |ctrl-|protected|saved items/.test(l)).slice(0, 26)
  .map(l => l.trim().replace(/"([^"]{30})[^"]+"/, '"$1…"'));
const listingCard = `<div class="shot mono" style="width:396px;height:580px;background:#0a0a0a;padding:18px 18px;font-size:11.5px;line-height:1.72;color:#b8b8c6;overflow:hidden;white-space:pre">`
  + `<div style="color:#8958FE;letter-spacing:.14em;font-size:10.5px;margin-bottom:10px">READ_PAGE · WHAT THE MODEL GETS</div>`
  + listingLines.map(l => esc(l).replace(/\[(ref_\d+)\]/, '<span style="color:#f4f4f6">[$1]</span>')).join('\n')
  + `</div>`;

const SLIDES = {
  '1-any-agent': () => slide('Any agent can drive <em>your real Chrome.</em>',
    'Claude Code, Codex, OpenCode, Cursor or your own script, with every action shown on screen.',
    `<img class="shot" src="${img('hero')}" width="1120" height="580">`),
  '2-every-agent-its-colour': () => slide('Every agent gets <em>its own colour.</em>',
    'A glow around the tab, a named cursor and a status line, so you always know who is acting.',
    `<img class="shot" src="${img('form')}" width="548" height="560"><img class="shot" src="${img('search')}" width="548" height="560">`),
  '3-sign-in-stays-with-you': () => slide('Sign-ins <em>stay with you.</em>',
    'At a login, 2FA, CAPTCHA or a decision, the agent hands you the tab and waits for your answer.',
    `<img class="shot" src="${img('handoff')}" width="1120" height="580">`),
  '4-any-model-side-panel': () => slide('See which agent <em>has which tab.</em>',
    'Each agent, its tabs and what it is doing, with a Pause button. Its Ask view runs any model you bring.',
    `<img class="shot" src="${img('panel-page')}" width="716" height="580"><img class="shot" src="${img('panel')}" width="380" height="580">`),
  '5-compact-page-reads': () => slide('Fast because pages are <em>read compactly.</em>',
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
  .m{width:64px;height:64px}
  h1{font-size:34px;margin-top:22px}
  .sub{font-size:15px;margin-top:10px;line-height:1.45}
  .by{position:absolute;left:36px;bottom:26px;font:400 11px/1 'JetBrains Mono',monospace;letter-spacing:.18em;color:#787890}
  </style><div class="m">${icon}</div><h1>Superficial Control</h1>
  <p class="sub">Any agent, any model, your real browser.<br>Every action on screen.</p>
  <div class="by">BY LYSIU</div>`, 440, 280);

// Marquee, 1400x560: the README banner's layout, with two agents' real captures on the right.
await out('marquee-1400x560', `<style>${CSS}
  .l{position:absolute;left:80px;top:0;bottom:0;width:560px;display:flex;flex-direction:column;justify-content:center}
  .l h1{font-size:54px;margin-top:26px}
  .l .sub{font-size:19px;margin-top:18px;line-height:1.5}
  .r{position:absolute;top:110px;width:330px;height:337px}
  </style>
  <div class="l">${brandLine}<h1>Any agent.<br>Any model.<br><em>Your real Chrome.</em></h1>
  <p class="sub">Every click and keystroke shown on screen.</p></div>
  <img class="shot r" style="left:680px" src="${img('form')}">
  <img class="shot r" style="left:1030px" src="${img('search')}">`, 1400, 560);

await composer.close();
console.log('wrote', fs.readdirSync(here).filter(f => f.endsWith('.png')).join(', '), '\nraw captures in', RAW);
