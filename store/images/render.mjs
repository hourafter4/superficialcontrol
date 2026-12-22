// Chrome Web Store images: 5 screenshots (1280x800), the small promo tile (440x280) and the marquee (1400x560).
//   node store/images/render.mjs
//   SC_EXTENSION=<folder> node store/images/render.mjs     (another copy of extension/, e.g. `git archive HEAD extension`, when the working tree has changes that are not committed)
// Every product picture is a real capture: the extension runs in the throwaway test browser (test/launch.js), driven through the bridge like a
// harness would, on public Wikipedia pages and on a small sign-up page of our own that the browser is given at example.com (nothing is signed in to
// and nothing is submitted). The side panel is the real sidepanel.html, clicked through like a user would; the one model it is connected to is a
// stand-in that answers the connection check and the two questions asked (the browser is given it at api.anthropic.com, no key leaves the machine).
// Only the caption band and the layout around the captures are composed in HTML.
// Captures are page screenshots taken by Playwright, never the real screen.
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

// ---------------------------------------------------------------- the pages and the stand-in model
const WIKI = 'https://en.wikipedia.org/wiki';
const SITE = 'https://example.com';
const SIGNUP = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sign up</title><style>
body{font:16px/1.4 system-ui,sans-serif;margin:40px;max-width:560px;color:#111;background:#fff}
h1{margin:0 0 8px;font-size:32px}
label{display:block;margin:14px 0 4px}
input,select{font:inherit;padding:7px 10px;width:100%;border:1px solid #b4b4bb;border-radius:6px;background:#fff}
label.check{display:flex;align-items:center;gap:8px;margin-top:18px}
label.check input{width:auto;margin:0}
button{margin-top:18px;padding:8px 16px;font:inherit;border:1px solid #b4b4bb;border-radius:6px;background:#efeff1}
</style></head><body><h1>Sign up</h1>
<form action="/welcome" method="get">
<label for="name">Name</label><input id="name" name="name">
<label for="email">Email</label><input id="email" name="email" type="email" placeholder="you@example.com">
<label for="plan">Plan</label><select id="plan" name="plan"><option value="free">Free</option><option value="pro">Pro</option><option value="team">Team</option></select>
<label class="check"><input type="checkbox" name="news" value="yes"> Send me product news</label>
<button type="submit">Create account</button>
</form></body></html>`;
const WELCOME = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Account created</title></head><body style="font:16px/1.4 system-ui,sans-serif;margin:40px"><h1>Account created</h1></body></html>';
// The browser is given the sign-up page at example.com, so the tab shows a host a person would recognise and nothing is served from this machine's ports.
const sitePages = ctx => ctx.route(u => u.hostname === 'example.com', route => {
  const { pathname } = new URL(route.request().url());
  if (pathname === '/signup') return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: SIGNUP });
  if (pathname === '/welcome') return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: WELCOME });
  route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' });
});

// The model the side panel is connected to on slide 4: the connection check and an answer to each of two questions, in Anthropic's wire format (what
// agent.js speaks to the Claude preset). The answers are read off the sign-up page above, which is the page the questions are about. A model takes a
// moment: so does this one (the log says how long each call took).
const ANSWERS = [
  [/what does this page ask/i, 'A A name, an email, a plan (Free, Pro or Team) and whether you want product news.'],
  [/which button/i, 'A “Create account”, at the bottom of the form.'],
];
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
const sse = events => events.map(e => `data: ${JSON.stringify(e)}\n\n`).join('');
const standIn = ctx => ctx.route('https://api.anthropic.com/v1/messages', async route => {
  const r = route.request();
  if (r.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
  const body = JSON.parse(r.postData());
  if (!body.stream) return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify({ content: [{ type: 'text', text: 'OK' }] }) });
  const answer = ANSWERS.find(([asked]) => asked.test(body.messages[0].content))?.[1];
  if (!answer) throw new Error(`the stand-in model was asked something it has no answer for: ${body.messages[0].content.slice(0, 200)}`);
  await sleep(900);
  route.fulfill({ status: 200, contentType: 'text/event-stream', headers: CORS, body: sse([
    { type: 'message_start', message: { usage: { input_tokens: 900 } } },
    { type: 'content_block_delta', delta: { type: 'text_delta', text: answer } },
    { type: 'message_delta', usage: { output_tokens: 24 } },
  ]) });
});

// ---------------------------------------------------------------- captures
let listing = '', found = '';                       // read_page and find output shown on slide 5

async function browser({ animate = 'smooth', permMode = 'act', seed } = {}) {
  fs.rmSync(`${SC_HOME}/run`, { recursive: true, force: true });                    // a socket of the browser before this one is not this one's
  const b = await launch({ scHome: SC_HOME, profile: '.profiles/store-images', animate, permMode, ext: process.env.SC_EXTENSION });
  if (seed) await b.sw.evaluate(s => chrome.storage.local.set(s), seed);
  for (let i = 0; i < 80 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
  await sitePages(b.ctx);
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

// Frames taken while a call is in flight, the last one kept in which the agent's box is round its target: when the call ends the agent is thinking and the
// product takes the box down. `ok` is asked of every frame as well (the hero's page must still be the page the click started on).
async function lastFrame(sw, page, pending, ok = () => true) {
  let done = false, keep = null;
  pending.finally(() => { done = true; }).catch(() => {});
  while (!done) {
    const before = await overlayOf(sw, page).catch(() => null);
    const frame = await page.screenshot();
    const after = await overlayOf(sw, page).catch(() => null);
    if (ok() && before?.hl > .9 && after?.hl > .9) keep = frame;
  }
  await pending.catch(() => {});
  if (!keep) throw new Error('no frame had the agent\'s box round its target');
  return keep;
}

// What the overlay shows in a page: its state, the cursor's place and the box of its name pill (the overlay is in a closed shadow root: the
// extension's own script world can read it).
async function overlayOf(sw, page) {
  const id = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, page.url());
  const [{ result }] = await sw.evaluate(tabId => chrome.scripting.executeScript({ target: { tabId }, func: () => {
    for (const host of document.documentElement.children) {
      const sh = chrome.dom.openOrClosedShadowRoot(host), root = sh?.querySelector('.root');
      if (root) { const t = sh.querySelector('.tag').getBoundingClientRect(); return { classes: [...root.classList], pill: sh.querySelector('.txt').textContent, hl: +getComputedStyle(sh.querySelector('.hl')).opacity, pos: window.__sc.overlay.pos(), tag: { left: t.left, top: t.top, right: t.right, bottom: t.bottom }, w: innerWidth, h: innerHeight }; }
    }
  } }), id);
  return result;
}

{
  const { ctx, sw } = await browser();
  const claude = new BrowserClient('Claude Code');   // first session: LYSIU purple
  const codex = new BrowserClient('Codex');          // second session: blue
  try {
    // 5. The same kind of page as the model reads it: hovering a link, plus the read_page listing it got and what find gives for a question. First, in a
    // fresh session: a ref is never reused, so every page read before this one would have counted the numbers up (a fresh read of this page stays in
    // the hundreds, as it always did; the card must not show thousands).
    let { page, listing: l } = await open(claude, ctx, `${WIKI}/Web_browser`, 700, 580);
    listing = l;
    const top = Math.max(...[...listing.matchAll(/\[ref_(\d+)\]/g)].map(m => Number(m[1])));
    if (top >= 1000) throw new Error(`the listing on slide 5 runs up to ref_${top}: capture it first, in a fresh session`);
    found = text(await claude.call('find', { query: 'web server' }));
    shots.read = await lastFrame(sw, page, claude.call('computer', { action: 'hover', ref: refIn(listing, /link "Web server"/) }));
    fs.writeFileSync(path.join(RAW, 'read.png'), shots.read);

    // 1. Hero: Claude Code clicking a link in a Wikipedia article. Frames are taken during the glide; the last
    // one before the click navigates away is kept (cursor on the target, highlight, status line).
    ({ page, listing: l } = await open(claude, ctx, `${WIKI}/Web_browser`, 1120, 580));
    shots.hero = await lastFrame(sw, page, claude.call('computer', { action: 'left_click', ref: refIn(l, /link "Application software"/) }), () => page.url().endsWith('/Web_browser'));
    fs.writeFileSync(path.join(RAW, 'hero.png'), shots.hero);

    // 2. Two agents at once, each in its own colour: Claude Code filling a form, Codex searching Wikipedia. Each page is taken the moment its own call
    // ends. A second later the overlay goes calm (softer outline, "Waiting for the agent"), which is the right state between two calls and not the one
    // this picture is about: a page that was calm when it was taken is typed into again.
    const { page: form, listing: f } = await open(claude, ctx, `${SITE}/signup`, 548, 560);
    await claude.call('computer', { action: 'type', ref: refIn(f, /textbox "Name"/), text: 'Ada Lovelace', clear: true });
    const { page: search, listing: s } = await open(codex, ctx, `${WIKI}/Special:Search`, 548, 560);
    const live = async (C, page, name, args, settle) => {
      for (let attempt = 0; attempt < 5; attempt++) {
        await C.call('computer', args);
        await settle?.();
        await snap(page, name);
        const o = await overlayOf(sw, page);
        if (o.classes.includes('on') && /^Typing/.test(o.pill)) return;     // the pill says what was typed for a second after the call; the outline softens then too
      }
      throw new Error(`${name}: the overlay was calm each time it was taken`);
    };
    await Promise.all([
      live(claude, form, 'form', { action: 'type', ref: refIn(f, /textbox "Email"/), text: 'ada@example.com', clear: true }),
      live(codex, search, 'search', { action: 'type', ref: refIn(s, /^combobox /), text: 'Analytical Engine', clear: true },
        () => search.waitForSelector('.cdx-menu-item', { timeout: 700 }).catch(() => {})),
    ]);

    // 3. The handoff card on a sign-in page (nothing is typed or submitted).
    ({ page, listing: l } = await open(claude, ctx, `${WIKI}/Special:UserLogin`, 1120, 580));
    await claude.call('computer', { action: 'left_click', ref: refIn(l, /textbox "Username"/) });   // it got as far as the username field
    const ask = claude.call('request_user', { reason: 'Sign in to Wikipedia, then press Done.', kind: 'login', timeout_s: 3 });
    await sleep(1500);
    await snap(page, 'handoff');
    if (!(await overlayOf(sw, page)).classes.includes('waiting')) throw new Error('the card for the user was not up when the handoff was taken');
    await ask.catch(() => {});
  } finally {
    claude.close(); codex.close();
    await ctx.close();
  }
}

{
  // 4. The side panel, three states of the real sidepanel.html at the width Chrome gives a side panel: the Agents view with Claude Code at work and
  // Codex paused, the model settings the gear opens (a button for each provider), and the Ask view with a model connected. The panel opens first, so
  // it is in no agent's session.
  const { ctx } = await browser();
  const claude = new BrowserClient('Claude Code', undefined, { via: 'mcp', project: 'history-site', task: 'Research early computers', model: 'claude-opus-5-5' });   // first session: LYSIU purple
  const codex = new BrowserClient('Codex', undefined, { via: 'cli', project: 'web-app', task: 'Test the sign-up form', model: 'gpt-6-luna' });          // second session: blue
  try {
    const panel = await ctx.newPage();
    await panel.setViewportSize({ width: 360, height: 580 });
    await panel.emulateMedia({ colorScheme: 'light' });
    await panel.goto(`chrome-extension://${EXT_ID}/sidepanel.html`);
    await panel.evaluate(() => document.fonts.ready);
    await open(claude, ctx, `${WIKI}/Ada_Lovelace`, 1120, 580);
    await codex.call('navigate', { url: `${SITE}/signup` });
    const theirs = panel.locator('.sess', { hasText: 'Codex' });
    await theirs.locator('button.pause').click();                    // the Pause button on the agent's card, pressed
    await theirs.locator('.badge', { hasText: 'Paused' }).waitFor({ timeout: 10000 });
    await panel.locator('.ico.spin').waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
    // The service worker pushes status to the panel as it changes: hover the intended links, in this order, until a snapshot lands mid-glide and shows
    // Claude Code working.
    const inView = text(await claude.call('read_page', { filter: 'viewport' })).split('\n');
    for (const name of ['Analytical engine', 'Charles Babbage', 'Computer programmer']) {
      const line = inView.find(x => x.trim().startsWith(`link "${name}" [ref_`));
      if (!line) continue;
      const hover = claude.call('computer', { action: 'hover', ref: line.match(/\[(ref_\d+)\]/)[1] });
      let done = false;
      hover.finally(() => { done = true; }).catch(() => {});
      while (!done && !(await panel.locator('.sess.working', { hasText: 'Hovering' }).count())) await sleep(40);
      if (!done) { await panel.mouse.move(0, 0); await snap(panel, 'agents'); }
      await hover.catch(() => {});
      if (shots.agents) break;
    }
    if (!shots.agents) throw new Error('the Agents view never showed Claude Code working on one of the intended links');
  } finally {
    claude.close(); codex.close();
    await ctx.close();
  }
}

{
  // The model settings and the Ask view, in a browser with the default settings (fast animation, asking before a new site; example.com was allowed).
  const { ctx, sw } = await browser({ animate: 'fast', permMode: 'ask', seed: { sites: { 'example.com': true } } });
  await standIn(ctx);
  try {
    const target = await ctx.newPage();                              // the tab the Ask view acts on
    await target.goto(`${SITE}/signup`);
    const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, `${SITE}/signup`);
    const panel = await ctx.newPage();
    await panel.setViewportSize({ width: 360, height: 580 });
    await panel.emulateMedia({ colorScheme: 'light' });
    await panel.goto(`chrome-extension://${EXT_ID}/sidepanel.html?tab=${tabId}`);
    await panel.evaluate(() => document.fonts.ready);
    const still = async () => { await panel.evaluate(() => document.activeElement?.blur()); await panel.mouse.move(0, 0); await sleep(500); };
    // The gear opens the sheet over the Agents view, the first thing a new user sees: nothing is connected, so the Model section is the grid of providers.
    await panel.click('#gear');
    await panel.locator('#picks').waitFor();
    await panel.evaluate(() => { document.getElementById('settings').scrollTop = 10; });
    await still();
    await snap(panel, 'providers');
    // Claude: its card, a key (the stand-in takes any), Connect. The connection check goes out, the model answers, the section becomes the row.
    await panel.click('#picks [data-provider=claude]');
    await panel.fill('#apiKey', 'sk-ant-demo');
    await panel.click('#connectModel');
    await panel.locator('#current').waitFor({ timeout: 10000 });
    await panel.keyboard.press('Escape');
    await panel.locator('#settings').waitFor({ state: 'hidden' });
    await panel.click('#viewAsk');
    for (const [i, question] of ['What does this page ask for?', 'Which button creates the account?'].entries()) {
      await panel.fill('#task', question);
      await panel.click('#go');
      await panel.locator('.answer').nth(i).waitFor({ timeout: 30000 });
      await panel.locator('#stop').waitFor({ state: 'hidden' });
    }
    await still();
    await snap(panel, 'ask');
  } finally {
    await ctx.close();
  }
}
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
h1{margin:0;font-weight:600;letter-spacing:-.02em;word-spacing:.08em;line-height:1.1;color:var(--text)}
.sub{margin:0;color:var(--text-secondary);font-weight:400}
.shot{display:block;border-radius:12px;border:1px solid var(--border);box-shadow:var(--shadow)}
.mono{font-family:var(--mono)}
`;
const brandLine = `<div class="brand"><i>${icon}</i>Superficial Control · by LYSIU</div>`;

// Screenshot slide: caption band on top, real captures below.
function slide(head, sub, body, gap = 24) {
  return `<style>${CSS}
  .cap{position:absolute;left:80px;top:36px;right:80px}
  .cap h1{font-size:38px;margin-top:20px}
  .cap .sub{font-size:17px;margin-top:10px}
  .cap .sub .mono{font-size:15px;color:var(--text)}
  .area{position:absolute;left:80px;right:80px;top:188px;bottom:32px;display:flex;gap:${gap}px;align-items:flex-start}
  </style>
  <div class="cap">${brandLine}<h1>${head}</h1><p class="sub">${sub}</p></div>
  <div class="area">${body}</div>`;
}

// What the model gets: the listing from the article's title on (the site's menus come first in the real listing), long names shortened, and the reply of
// find to a question about the same page.
const refLines = listing.split('\n').filter(l => /\[ref_\d+\]/.test(l));
const listingLines = refLines.slice(Math.max(0, refLines.findIndex(l => /level=1/.test(l))))
  .filter(l => !/^radio |ctrl-|protected|saved items/.test(l)).slice(0, 18)
  .map(l => l.trim().replace(/"([^"]{30})[^"]+"/, '"$1…"'));
const foundLines = found.split('\n').map(l => l.trim()).filter(Boolean);
const refs = s => esc(s).replace(/\[(ref_\d+)\]/g, '<span style="color:var(--text)">[$1]</span>');
const listingCard = `<div class="shot mono" style="width:396px;height:580px;background:#fff;padding:18px;font-size:11.5px;line-height:1.72;color:var(--text-secondary);overflow:hidden">`
  + `<div style="font:500 12px/1 var(--sans);color:var(--text);margin-bottom:12px">What the model gets</div>`
  + `<div style="color:var(--text-muted)">read_page</div>`
  + `<div style="white-space:pre">${listingLines.map(refs).join('\n')}</div>`
  + `<div style="color:var(--text-muted)">…</div>`
  + `<div style="margin-top:12px;color:var(--text-muted)">find "web server"</div>`
  + `<div style="white-space:pre-wrap">${foundLines.map(refs).join('\n')}</div>`
  + `</div>`;

const SLIDES = {
  '1-any-agent': () => slide('Any agent can drive your real Chrome.',
    'Coding agents, MCP clients or your own script, with every action shown on screen.',
    `<img class="shot" src="${img('hero')}" width="1120" height="580">`),
  '2-every-agent-its-colour': () => slide('Every agent gets its own colour.',
    'A coloured outline round the tab, a named cursor and a status line with its dot, so you always know who is acting.',
    `<img class="shot" src="${img('form')}" width="548" height="560"><img class="shot" src="${img('search')}" width="548" height="560">`),
  '3-sign-in-stays-with-you': () => slide('Sign-ins stay with you.',
    'At a login, 2FA, CAPTCHA or a decision, the agent hands you the tab and waits for your answer.',
    `<img class="shot" src="${img('handoff')}" width="1120" height="580">`),
  '4-any-model-side-panel': () => slide('See every agent. Bring any model.',
    'Agents shows who has which tab, with a Pause button. In Ask, press your provider, paste a key and run any model you bring.',
    ['agents', 'providers', 'ask'].map(n => `<img class="shot" src="${img(n)}" width="360" height="580">`).join(''), 20),
  '5-compact-page-reads': () => slide('Fast because pages are read compactly.',
    'The model gets one line per element with a stable ref, not the raw page, and <span class="mono">find</span> looks up just the part it needs.',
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

// The store's sizes, and opaque 24-bit RGB: the store rejects a screenshot with an alpha channel.
const SIZE = f => f.startsWith('screenshot-') ? [1280, 800] : f.startsWith('promo-small-') ? [440, 280] : [1400, 560];
for (const f of fs.readdirSync(here).filter(f => f.endsWith('.png'))) {
  const b = fs.readFileSync(path.join(here, f)), [w, h] = SIZE(f);
  if (b.readUInt32BE(16) !== w || b.readUInt32BE(20) !== h) throw new Error(`${f} is ${b.readUInt32BE(16)}x${b.readUInt32BE(20)}, the store wants ${w}x${h}`);
  if (b[24] !== 8 || b[25] !== 2) throw new Error(`${f} is not 8-bit RGB without alpha (bit depth ${b[24]}, colour type ${b[25]})`);
}
console.log('wrote', fs.readdirSync(here).filter(f => f.endsWith('.png')).join(', '), '\nraw captures in', RAW);
