import os from 'node:os';
// A listing says "This looks like a bot-check / CAPTCHA page" so that the agent does not wait on one. It has to rest on what a challenge is made of: a provider's own frame,
// element or script, or its words as what the page is about. It used to fire on the words alone, anywhere in the page title or the first 600 characters of the page, so the
// compose dialog of a reply (a page whose title quotes a post that mentions a CAPTCHA), an article, or a login form that says "captcha" had the agent stop and ask the user
// to solve one that was not there. The pages are served from here (their frames are of the providers' own addresses, which the browser is not let reach).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';

const SC_HOME = `${os.tmpdir()}/sc-botcheck`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch } = await import('./launch.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, srv, base, A;
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');

const html = (title, body, head = '') => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>${head}</head><body style="font:16px system-ui;margin:40px">${body}</body></html>`;
const filler = n => Array.from({ length: n }, (_, i) => `<p>Paragraph ${i + 1}. The committee met on Tuesday to review the quarterly figures for the northern region and agreed to meet again next month.</p>`).join('');
const SAID = 'ok so cloudflare just asked me to verify you are human, then said "just a moment", are you a robot? the captcha again';   // what a post about it says

// The providers' frames, as they are in their pages (sizes, titles and addresses as the providers write them).
const frame = (src, w, h, title = '') => `<iframe src="${src}" title="${title}" width="${w}" height="${h}" style="border:0"></iframe>`;
const TURNSTILE = frame('https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/turnstile/if/ov2/av0/rcv/q1w2e/0x4AAAAAAAx/auto/fbE/new/normal/auto/', 300, 65, 'Widget containing a Cloudflare security challenge');
const HCAPTCHA_PUZZLE = frame('https://newassets.hcaptcha.com/captcha/v1/6f1c2b9/static/hcaptcha.html#frame=challenge&id=0abc&host=example.test&sitekey=10000000-ffff-ffff-ffff-000000000001', 400, 520, 'Main content of the hCaptcha challenge');
const RECAPTCHA_PUZZLE = frame('https://www.google.com/recaptcha/api2/bframe?hl=en&v=abc&k=6LcTest', 400, 580, 'recaptcha challenge expires in two minutes');
const RECAPTCHA_BOX = frame('https://www.google.com/recaptcha/api2/anchor?ar=1&k=6LcTest&co=aHR0cDo&hl=en&v=abc&size=normal&cb=q1w2e', 304, 78, 'reCAPTCHA');
const RECAPTCHA_BADGE = frame('https://www.google.com/recaptcha/api2/anchor?ar=1&k=6LcTest&co=aHR0cDo&hl=en&v=abc&size=invisible&cb=q1w2e', 256, 60, 'reCAPTCHA');
const DATADOME = frame('https://geo.captcha-delivery.com/captcha/?initialCid=AHrlq&hash=abc&cid=xyz&t=fe&s=1234', 600, 500);
// The script of Cloudflare's challenge page, put in as the page puts it, and the one it puts in the ordinary pages of the sites it serves.
const ORCHESTRATE = `<script>(function(){var a=document.createElement('script');a.src='/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1?ray=8a1b2c3d4e5f6789';document.getElementsByTagName('head')[0].appendChild(a);}());</script>`;
const DETECTION = '<script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js?ray=8a1b2c3d4e5f6789"></script>';
const over = frames => `<div style="position:fixed;top:20px;left:20px;z-index:9999;background:#fff;border:1px solid #ccc">${frames}</div>`;      // a puzzle that is shown
const waiting = frames => `<div style="visibility:hidden;position:absolute;top:-10000px">${frames}</div>`;                                           // one that waits to be asked for
const FORM = `<h1>Create your account</h1><form><label>Name <input name="n"></label><br><label>Email <input name="e" type="email"></label><br><label>Password <input name="p" type="password"></label><br><button type="button">Sign up</button></form>`;

// The compose dialog X opens for a reply (its address becomes /compose/post and its title stays the post's): a modal with the text box "Post text", the Reply button
// still disabled, and the post it answers behind it.
const DIALOG = `<div role="dialog" aria-modal="true" aria-labelledby="dlg" style="position:fixed;top:60px;left:50%;transform:translateX(-50%);width:560px;background:#fff;border:1px solid #ccc;padding:16px">
  <button aria-label="Close">x</button> <a href="/compose/post/unsent/drafts">Drafts</a>
  <div id="dlg">Replying to @maya</div>
  <div role="textbox" contenteditable="true" aria-label="Post text" aria-multiline="true" data-placeholder="Post your reply" style="min-height:80px;border:1px solid #ddd"></div>
  <button aria-label="Add photos or video">Media</button> <button disabled>Reply</button>
</div>`;

const routes = {
  '/status/1': html(`Maya on X: &quot;${SAID}&quot; / X`, `
    <header><nav aria-label="Primary"><a href="/home">Home</a> <a href="/explore">Explore</a> <a href="/notifications">Notifications</a></nav></header>
    <main><article aria-label="Post"><h1 style="font-size:1em">Post</h1><div>Maya @maya</div><div>${SAID}</div>
      <button aria-label="Reply" id="reply">Reply</button> <button aria-label="Repost">Repost</button> <button aria-label="Like">Like</button></article></main>
    <script>document.getElementById('reply').addEventListener('click', () => {
      history.pushState({}, '', '/compose/post');
      document.body.insertAdjacentHTML('beforeend', ${JSON.stringify(DIALOG)});
    });</script>`),
  // Pages that are not bot-checks, with the words of one or the frames of one.
  '/article': html('Are you a robot? Why CAPTCHAs fail the people they are meant to serve', `<h1>${SAID}</h1>${filler(24)}`),
  '/login-words': html('Sign in', `<h1>Sign in</h1><p>${SAID}</p><form><label>Email <input name="e" type="email"></label><br><label>Password <input name="p" type="password"></label><br><button type="button">Log in</button></form>
    <div class="grecaptcha-badge" style="position:fixed;bottom:14px;right:-186px;width:256px;height:60px;overflow:hidden">${RECAPTCHA_BADGE}</div>
    ${waiting(RECAPTCHA_PUZZLE)}<div style="display:none">${HCAPTCHA_PUZZLE}</div><textarea name="g-recaptcha-response" style="display:none"></textarea>`, DETECTION),
  '/thanks': html('Thanks', `<h1>Thanks</h1><p>Your message was sent.</p><div class="grecaptcha-badge" style="position:fixed;bottom:14px;right:-186px;width:256px;height:60px;overflow:hidden">${RECAPTCHA_BADGE}</div>`),
  '/login-widget': html('Sign in', `<h1>Sign in</h1><form><label>Email <input name="e" type="email"></label><br><label>Password <input name="p" type="password"></label><br>${TURNSTILE}<br><button type="button">Log in</button></form>`),
  '/refused': html('Notice', `<h1>Verifying you are human</h1>${filler(24)}`),
  '/forbidden': html('Forbidden', '<h1>Forbidden</h1><p>You do not have permission to view this page.</p>'),
  // Bot-checks.
  '/cf-managed': html('Just a moment...', `<h1>example.test</h1><p>Verifying you are human. This may take a few seconds.</p>${TURNSTILE}<input type="hidden" name="cf-turnstile-response"><p>example.test needs to review the security of your connection before proceeding.</p>`, ORCHESTRATE),
  '/cf-block': html('Attention Required! | Cloudflare', `<div id="cf-wrapper"><h1>Sorry, you have been blocked</h1><h2>You are unable to access example.test</h2><h2>Why have I been blocked?</h2>
    <p>This website is using a security service to protect itself from online attacks. The action you just performed triggered the security solution.</p><h2>What can I do to resolve this?</h2>
    <p>You can email the site owner to let them know you were blocked. Please include what you were doing when this page came up and the Cloudflare Ray ID found at the bottom of this page.</p>
    <p>Cloudflare Ray ID: 8a1b2c3d4e5f &bull; Your IP: <button>Click to reveal</button> &bull; Performance &amp; security by <a href="https://www.cloudflare.com">Cloudflare</a></p></div>`),
  '/gate': html('example.test', '<h1>Verify you are human</h1><p>Complete the check below to continue.</p><button>Continue</button>'),
  '/hcaptcha': html('Create your account', `${FORM}${filler(20)}${over(HCAPTCHA_PUZZLE)}`),
  '/recaptcha': html('Create your account', `${FORM}${filler(20)}${over(RECAPTCHA_PUZZLE)}`),
  '/recaptcha-waiting': html('Create your account', `${FORM}${filler(20)}${waiting(RECAPTCHA_PUZZLE)}`),
  '/datadome': html('example.test', DATADOME),
  '/sorry': html('http://127.0.0.1/search?q=x', `<h1>About this page</h1><p>Our systems have detected unusual traffic from your computer network. This page checks to see if it is really you sending the requests, and not a robot.</p>${RECAPTCHA_BOX}<p>IP address: 203.0.113.9<br>Time: 2026-12-16T00:00:00Z</p>`),
  // As Glassdoor and Indeed serve it: a page of the site's own, with no word of a check in its title or its first lines, and Cloudflare's script (403).
  '/cf-branded': html('Security | Example', `<h1>Humans only</h1><p>Example has been built on the contributions of real employees and job seekers. We use advanced security systems to keep our site safe.</p><p>If you have been mistakenly blocked, please review our <a href="/help">Help Center article</a> for troubleshooting steps.</p>`, ORCHESTRATE),
  // As DataDome answers (403): the site's name for a title, a line for a browser without scripts, and its script, which builds the check.
  '/datadome-403': `<html lang="en"><head><title>example.test</title><style>#cmsg{animation: A 1.5s;}@keyframes A{0%{opacity:0;}99%{opacity:0;}100%{opacity:1;}}</style></head><body style="margin:0"><p id="cmsg">Please enable JS and disable any ad blocker</p><script data-cfasync="false">var dd={'rt':'c','cid':'AHrlqAAAAAMADkmLaANYCqwA','hsh':'229542D5C186C7F5A5BB092FBDD92B','t':'fe','s':48621,'host':'geo.captcha-delivery.com'}</script><script data-cfasync="false" src="https://ct.captcha-delivery.com/c.js"></script></body></html>`,
  '/cf-script': html('Example Store', `<h1>Example Store</h1>${filler(24)}`, ORCHESTRATE),
  '/px': html('Example Store', `<h1>Example Store</h1>${filler(24)}<div id="px-captcha" role="main" aria-label="Human verification challenge"></div>`),
};

const refusing = { '/cf-branded': 1, '/datadome-403': 1 };         // pages that are served with 403, as the real ones are
before(async () => {
  srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const code = Number(u.searchParams.get('status')) || (u.pathname in refusing ? 403 : 200);
    if (u.pathname.startsWith('/cdn-cgi/')) { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(''); }
    if (!(u.pathname in routes)) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(code, { 'content-type': 'text/html; charset=utf-8' });
    res.end(routes[u.pathname]);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
  ({ ctx } = await launch({ scHome: SC_HOME, profile: '.profiles/botcheck' }));
  await ctx.route(/^https:\/\/(challenges\.cloudflare\.com|newassets\.hcaptcha\.com|www\.google\.com\/recaptcha|(geo|ct)\.captcha-delivery\.com)\//,
    route => /\.js$/.test(route.request().url()) ? route.fulfill({ contentType: 'text/javascript', body: '' }) : route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>widget</title><p>widget</p>' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await new Promise(r => setTimeout(r, 100));
  A = new BrowserClient('botcheck');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

const NOTE = /This looks like a bot-check \/ CAPTCHA page[\s\S]*request_user/;
const open = async path => text(await A.call('navigate', { url: `${base}${path}` }));
const ref = (tree, re) => tree.split('\n').find(l => re.test(l)).match(/\[(ref_\d+)\]/)[1];

test('the compose dialog a reply opens is not a bot-check, though the post it answers and the page title say "verify you are human", "just a moment" and "captcha"', async () => {
  const post = await open('/status/1');
  assert.match(post, /button "Reply"/);
  assert.doesNotMatch(post, NOTE, 'the post itself');
  const opened = text(await A.call('computer', { action: 'left_click', ref: ref(post, /button "Reply"/) }));
  assert.match(opened, /textbox "Post text"/, 'the dialog is there, as the agent sees it');
  assert.match(opened, /button "Reply" \[ref_\d+\] disabled/);
  assert.doesNotMatch(opened, NOTE, 'the dialog');
  assert.doesNotMatch(text(await A.call('read_page', { full: true })), NOTE, 'read again');
});

// Not bot-checks: the words, or frames that are not a check.
for (const [what, path, shows] of [
  ['an article whose title and first lines say "are you a robot" and "captcha"', '/article', /heading "ok so cloudflare/],
  ['a login form that says the words, with an invisible reCAPTCHA\'s badge, a puzzle that waits to be asked for, a hidden hCaptcha and Cloudflare\'s detection script', '/login-words', /textbox "Email"/],
  ['a login form with a Turnstile widget in it: a form with a widget is a form', '/login-widget', /textbox "Email"/],
  ['a short page with nothing but an invisible reCAPTCHA\'s badge', '/thanks', /heading "Thanks"/],
  ['a signup form with a reCAPTCHA puzzle that waits to be asked for', '/recaptcha-waiting', /textbox "Email"/],
  ['a page with the words as its heading, long, from a server that answered 200', '/refused', /heading "Verifying you are human"/],
  ['a short page the server refused (403) without a word of a check', '/forbidden?status=403', /heading "Forbidden"/],
]) test(`not a bot-check: ${what}`, async () => {
  const seen = await open(path);
  assert.match(seen, shows, 'the page was read');
  assert.doesNotMatch(seen, NOTE);
});

// Bot-checks, each by what it is made of (the pages that are only long and quiet but for one thing are there to show that one thing is enough).
for (const [what, path, shows] of [
  ['Cloudflare\'s "Just a moment..." (its title and words, a Turnstile frame, its script)', '/cf-managed', /heading "example\.test"/],
  ['Cloudflare\'s "Attention Required!" block page', '/cf-block', /heading "Sorry, you have been blocked"/],
  ['a page whose first lines say "Verify you are human", with nothing to fill in', '/gate', /heading "Verify you are human"/],
  ['an hCaptcha puzzle that is shown, over a signup form', '/hcaptcha', /textbox "Email"/],
  ['a reCAPTCHA puzzle that is shown, over a signup form', '/recaptcha', /textbox "Email"/],
  ['a DataDome frame and nothing else', '/datadome', /iframe \(cross-origin/],
  ['Google\'s "unusual traffic" page: a reCAPTCHA checkbox on a page that is only that', '/sorry', /heading "About this page"/],
  ['Cloudflare\'s challenge, as Glassdoor and Indeed serve it: no word of a check in the title or the first lines, its script (403)', '/cf-branded', /heading "Humans only"/],
  ['DataDome\'s answer (403): a line for a browser without scripts, and its script', '/datadome-403', /Please enable JS/],
  ['Cloudflare\'s challenge script in a long page', '/cf-script', /heading "Example Store"/],
  ['PerimeterX\'s box in a long page', '/px', /heading "Example Store"/],
  ['a long page the server refused (403) that has the words as its heading', '/refused?status=403', /heading "Verifying you are human"/],
]) test(`a bot-check: ${what}`, async () => {
  const seen = await open(path);
  assert.match(seen, shows, 'the page was read');
  assert.match(seen, NOTE);
});
