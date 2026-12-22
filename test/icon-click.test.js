import os from 'node:os';
// A control that is a picture (the arrows of a calendar, a close box) is clicked at a point of its SVG, and the check that looks at what a click would reach (on whenever the
// setting for actions that buy or delete is not off, which is how most people have it) asked the browser for the shadow root of that SVG element, which is not an HTML element:
// "The extension could not look at what this would reach (Error in invocation of dom.openOrClosedShadowRoot(HTMLElement element)), so it was not done". On nvd.nist.gov the arrows
// of the calendar could not be clicked: 4 calls of 3 attempts.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-icons`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, srv, base, A;
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const page = () => ctx.pages().find(p => p.url().includes('icon-buttons.html'));

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx } = await launch({ scHome: SC_HOME, profile: '.profiles/icons', confirmActions: null }));        // (the setting as it is for a user who never opened it)
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
  A = new BrowserClient('icons');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

test('a button that is only a picture is clicked, with the check of what a click reaches on', async () => {
  const tree = text(await A.call('navigate', { url: `${base}/icon-buttons.html` }));
  for (const [name, id] of [['Next Month', 'next'], ['Previous Month', 'prev'], ['Close', 'close']]) {
    const ref = tree.match(new RegExp(`button "${name}" \\[(ref_\\d+)\\]`))[1];
    assert.equal(text(await A.call('computer', { action: 'left_click', ref })).split('\n')[0], `Clicked button "${name}".`);
    assert.equal(await page().evaluate(() => window.last), id);
  }
  const hit = text(await A.call('computer', { action: 'left_click', coordinate: await page().evaluate(() => { const b = document.getElementById('next').getBoundingClientRect(); return [Math.round(b.x + b.width / 2), Math.round(b.y + b.height / 2)]; }) }));
  assert.match(hit, /^Clicked \(\d+, \d+\) on /, hit);
  assert.equal(await page().evaluate(() => window.last), 'next');
});
