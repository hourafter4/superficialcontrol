// Chrome lets an extension put files into a page only with "Allow access to file URLs" on, which a store install starts without; an unpacked one, as the tests load it, starts with it on,
// which is why no test saw that DOM.setFileInputFiles then answers "Not allowed". No extension can ask for the switch: file_upload says where the user turns it on. Chrome restarts the
// extension at each change of it (and, for an unpacked one, only with developer mode on: else it leaves it off).
import os from 'node:os';
import fs from 'node:fs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const SC_HOME = `${os.tmpdir()}/sc-files`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch, EXT_ID } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(probe, what, ms = 10000) {
  const t0 = Date.now();
  for (let v; !(v = await probe());) {
    if (Date.now() - t0 > ms) assert.fail(`${what}: not there after ${ms} ms`);
    await sleep(50);
  }
}
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const FILE = new URL('./fixtures/item.html', import.meta.url).pathname;
const sockets = () => { try { return fs.readdirSync(`${SC_HOME}/run`).filter(f => f.endsWith('.sock')); } catch { return []; } };

let ctx, srv, base, extensions, A;
before(async () => {
  ({ srv, base } = await serve());
  ({ ctx } = await launch({ scHome: SC_HOME, profile: '.profiles/files' }));
  await until(() => sockets().length, 'the host');
  extensions = await ctx.newPage();
  await extensions.goto('chrome://extensions');
  await extensions.evaluate(() => new Promise(r => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }, () => r())));
  A = new BrowserClient('Codex');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

// The switch, as the user sets it in chrome://extensions. Over once the extension has started again and its bridge is up.
async function fileAccess(on) {
  const old = sockets(), worker = ctx.waitForEvent('serviceworker', { timeout: 10000 });
  await extensions.evaluate(([id, on]) => new Promise(r => chrome.developerPrivate.updateExtensionConfiguration({ extensionId: id, fileAccess: on }, () => r())), [EXT_ID, on]);
  const sw = await worker;
  await until(() => sockets().some(f => !old.includes(f)) && !sockets().some(f => old.includes(f)), 'the new host, and the old one gone');
  assert.equal(await sw.evaluate(() => chrome.extension.isAllowedFileSchemeAccess()), on);
}
async function openPage(name) {
  await A.call('navigate', { url: `${base}/${name}` });
  const tree = text(await A.call('read_page', {})), page = ctx.pages().filter(p => p.url() === `${base}/${name}`).at(-1);       // (a restart leaves the tabs of before open)
  await page.evaluate(() => { window.clicks = 0; addEventListener('click', () => window.clicks++, true); });
  return { page, ref: label => new RegExp(`${label} \\[(ref_\\d+)\\]`).exec(tree)[1] };
}
async function welcomeLine(shown) {
  const welcome = await ctx.newPage();
  await welcome.goto(`chrome-extension://${EXT_ID}/welcome.html`);
  await welcome.locator('#files').waitFor({ state: shown ? 'visible' : 'hidden' });
  const said = shown ? await welcome.locator('#files').innerText() : '';
  if (shown) assert.equal(await welcome.locator('#files').evaluate(e => e.offsetHeight < 2 * parseFloat(getComputedStyle(e).lineHeight)), true, 'it is one line');
  await welcome.close();
  return said;
}

test('with "Allow access to file URLs" off, file_upload says so and where to turn it on, before anything is clicked or marked', async () => {
  await fileAccess(false);
  for (const [name, label] of [['widgets.html', 'button "Choose file"'], ['upload.html', 'button "Upload asset"']]) {      // (an input of the page's, and one built at the click)
    const { page, ref } = await openPage(name);
    await assert.rejects(A.call('file_upload', { ref: ref(label), paths: [FILE] }),
      /^Error: Not attached: [^\n]*"Allow access to file URLs"[^\n]*chrome:\/\/extensions, Superficial, Details[^\n]*restarts[^\n]*/, name);
    assert.deepEqual(await page.evaluate(() => [window.clicks, document.querySelectorAll('[data-sc-file]').length]), [0, 0], name);
  }
  assert.equal(await welcomeLine(true), 'For file uploads, turn on "Allow access to file URLs" (chrome://extensions, Superficial, Details).');
});

test('with it on, the files are attached, and the welcome page says nothing of it', async () => {
  await fileAccess(true);
  const { page, ref } = await openPage('widgets.html');
  assert.match(text(await A.call('file_upload', { ref: ref('button "Choose file"'), paths: [FILE] })), /^Attached item\.html to button "Choose file"/);
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('input[type=file]')].some(i => i.files[0]?.name === 'item.html')), true);
  await welcomeLine(false);
});
