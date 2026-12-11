import os from 'node:os';
// Page reading: read_page waits for the page to settle, but only as long as it has to.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';

const SC_HOME = `${os.tmpdir()}/sc-reading`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, sw, srv, base, A;
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/reading' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await new Promise(r => setTimeout(r, 100));
  A = new BrowserClient('reading');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

test('a click whose page renders 250 ms later still shows up in "Page now"', async () => {
  await A.call('navigate', { url: `${base}/late.html` });
  const ref = text(await A.call('read_page', {})).match(/button "Load" \[(ref_\d+)\]/)[1];
  const out = text(await A.call('computer', { action: 'left_click', ref }));
  assert.match(out, /Page now:[\s\S]*button "Arrived"/);
});

// readPage run inside the tab (the isolated world the tools use) once the page has been still for 300 ms.
// `sinceInput` is what the service worker passes: ms since it last sent input to the tab (null: no age is passed,
// as an older service worker calls it; executeScript can't carry undefined). A button is added
// 50 ms after the read starts, so it shows up in the listing only if the read waited.
//   'once'     nothing else happens
//   'always'   a button every 40 ms, starting 100 ms before the read: the page never settles
//   'overlay'  our overlay is detached and attached again just before the read
//   'rewrite'  the page replaces its whole document just before the read
async function readWhileChanging(sinceInput, mode = 'once') {
  await A.call('navigate', { url: `${base}/late.html` });
  await A.call('read_page', {});                                   // makes sure content.js is in the tab
  const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u + '*' }))[0].id, `${base}/late.html`);
  return sw.evaluate(async ([tabId, since, mode]) => {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, args: [since, mode], func: async (since, mode) => {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      await sleep(300);
      if (mode === 'overlay') {
        const host = [...document.documentElement.children].find(e => e.style.zIndex === '2147483647');
        host.remove();
        await sleep(300);
        window.__sc.overlay.show('Agent');
        await sleep(20);                                           // let the observer see it
      }
      if (mode === 'rewrite') {
        document.open(); document.write('<body><button>Rewritten</button>'); document.close();
        await sleep(20);
      }
      const add = () => { const b = document.createElement('button'); b.textContent = 'Added'; document.body.append(b); };
      const timer = mode === 'always' ? setInterval(add, 40) : setTimeout(add, 50);
      if (mode === 'always') await sleep(100);
      const t0 = performance.now();
      const tree = await window.__sc.readPage('interactive', 40000, since ?? undefined);
      const ms = performance.now() - t0;
      clearInterval(timer); clearTimeout(timer);
      for (const b of document.querySelectorAll('button')) if (b.textContent === 'Added') b.remove();
      return { tree, ms };
    } });
    return result;
  }, [tabId, sinceInput, mode]);
}

test('a read of a page that has been still, with no recent input, does not wait', async () => {
  const r = await readWhileChanging(1e9);
  assert.doesNotMatch(r.tree, /button "Added"/, 'the read should have happened before the button was added');
});

test('a read soon after input waits, and sees a change that lands inside the wait', async () => {
  const r = await readWhileChanging(100);
  assert.match(r.tree, /button "Added"/);
});

// A service worker from before this change is still running until the extension is reloaded: it calls readPage with no age.
test('a read with no input age, as an older service worker makes it, waits too', async () => {
  const r = await readWhileChanging(null);
  assert.match(r.tree, /button "Added"/);
});

test('a page that never stops changing is read at the cap, not later', async () => {
  const r = await readWhileChanging(1e9, 'always');
  assert.ok(r.ms >= 1400 && r.ms < 4000, `waited ${Math.round(r.ms)} ms, expected about 1500`);
  assert.match(r.tree, /button "Added"/);
});

test('our own overlay being attached does not make the page look busy', async () => {
  const r = await readWhileChanging(1e9, 'overlay');
  assert.doesNotMatch(r.tree, /button "Added"/, 'the overlay appearing was counted as a page change');
});

test('a page that replaces its whole document is still watched', async () => {
  const r = await readWhileChanging(1e9, 'rewrite');
  assert.match(r.tree, /button "Rewritten"/);
  assert.match(r.tree, /button "Added"/, 'the document swap was not noticed, so the read did not wait');
});

// The service worker tells readPage how long ago it last sent input to the tab. A load that takes a while must count
// from when it ends: the page can still render a moment after it has loaded, so a read right then must not skip the wait.
test('a read right after a slow load counts as soon after input', async () => {
  const slow = http.createServer((req, res) => setTimeout(() => {          // the answer takes 2.5 s, longer than the 1.5 s cap
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<!doctype html><title>Slow</title><button>Go</button>');
  }, 2500));
  await new Promise(r => slow.listen(0, '127.0.0.1', r));
  try {
    await sw.evaluate(() => {                                               // note the age every readPage call is given
      globalThis.__since = [];
      const run = chrome.scripting.executeScript.bind(chrome.scripting);
      globalThis.__run = run;
      chrome.scripting.executeScript = inj => { if (inj.args?.[0] === 'readPage') globalThis.__since.push(inj.args[1][2]); return run(inj); };
    });
    await A.call('navigate', { url: `http://127.0.0.1:${slow.address().port}/` });
    await sw.evaluate(() => { globalThis.__since.length = 0; });
    await A.call('read_page', {});
    const [since] = await sw.evaluate(() => globalThis.__since);
    assert.ok(since < 1500, `the read was told input was ${since} ms ago, so it would skip the wait for a page that only just loaded`);
  } finally {
    await sw.evaluate(() => { if (globalThis.__run) chrome.scripting.executeScript = globalThis.__run; });
    slow.closeAllConnections(); slow.close();
  }
});
