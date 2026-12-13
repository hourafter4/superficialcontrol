// The first screenshot of a tab whose debugger comes with that very call. Chrome shows a bar ("started debugging this browser") on a tab the
// extension attaches to, and the bar takes about 24 px of the tab a moment later: the page still reports its old, taller viewport until then, a
// screenshot cut to that viewport runs past the end of what is drawn, and the picture wraps around: the bottom strip is the top of the page again.
// A tab that was attached before (a navigate, an earlier action), or a background tab (drawn for the call, so attached first), is not affected.
// At display scale 1: that is where it was seen, and on a 2x display the same bar did not change the picture in any run.
import os from 'node:os';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-first-screenshot`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launchRaw } = await import('./raw.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');
const shots = await import('./shots.js');

let raw, srv, base, A;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const { text } = shots;
async function until(probe, what, ms = 4000) {
  const t0 = Date.now();
  for (;;) {
    const v = await probe();
    if (v) return v;
    if (Date.now() - t0 > ms) assert.fail(`${what}: not there after ${ms} ms`);
    await sleep(50);
  }
}
const front = () => raw.worker(`chrome.tabs.query({}).then(ts => JSON.stringify(ts.find(t => t.active).id))`).then(JSON.parse);

before(async () => {
  ({ srv, base } = await serve());
  raw = await launchRaw({ scHome: SC_HOME, profile: '.profiles/first-screenshot', dpr: 1 });
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
  A = new BrowserClient('first-screenshot');
});
after(async () => { A?.close(); await raw?.close(); srv?.close(); });

// One tab in front that nothing has attached to, and its screenshot straight away: the call attaches, then measures, then captures.
async function firstShot(n, zoom) {
  const user = await front();
  const made = text(await A.call('tabs_create', { url: `${base}/corners.html?first${n}`, foreground: true }));
  const id = Number(made.match(/tabId=(\d+)/)[1]);
  try {
    await until(async () => (await raw.page(`corners.html?first${n}`, 'document.readyState')) === 'complete', 'the page to load');
    if (zoom) { await raw.worker(`chrome.tabs.setZoom(${id}, ${zoom})`); await sleep(300); }
    return await A.call('computer', { action: 'screenshot' });
  } finally {
    await raw.worker(`chrome.tabs.remove(${id})`);                       // (not tabs_close: a tab opened in front is the user's to close)
    await raw.worker(`chrome.tabs.update(${user}, { active: true })`);
  }
}

test('the first screenshot of a tab in front, whose debugger the call itself attaches, shows the whole viewport, every time', async () => {
  const bad = [];
  for (let n = 0; n < 16; n++) {
    const shot = await firstShot(n);
    await shots.assertWholeViewport(raw, shot).catch(e => bad.push(`#${n}: ${e.message}`));
  }
  assert.deepEqual(bad, [], `${bad.length} of 16 first screenshots were wrapped or cut`);
});

test('and so does one at a browser zoom of 50%, where the old clip gave a picture a quarter full', async () => {
  const bad = [];
  for (let n = 100; n < 106; n++) await shots.assertWholeViewport(raw, await firstShot(n, 0.5)).catch(e => bad.push(`#${n}: ${e.message}`));
  assert.deepEqual(bad, [], `${bad.length} of 6 first screenshots at 50% were wrong`);
});
