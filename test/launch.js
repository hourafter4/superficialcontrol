// Launch Playwright's bundled Chromium with the extension loaded and the native host registered
// in a throwaway profile. Never touches the user's real browser profiles.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const EXT_ID = 'gpphbacnojlglabncfbmmcinlnhghbfb';
// The browser started here is a "main" one (its host is not on the agent profile): a client of these tests must not go looking for,
// or start, the agent browser, and is never asked where agents should work (SC_BROWSER pins it).
process.env.SC_BROWSER ||= 'main';

// Where a profile lives. Under `npm test` (isolate.js) it is in the process's own folder, so that no other file or run can clear it; else where the caller says.
export const profileDir = profile => process.env.SC_TEST_DIR ? path.join(process.env.SC_TEST_DIR, path.basename(profile)) : path.resolve(root, profile);

// What `node bridge/install.js --profile DIR` does, with a wrapper of the profile's own. install.js's is bridge/host.sh: one file for every call (and the one the
// user's own browser starts), emptied and written again by each, and a browser that starts the host in that moment runs nothing. (setup.test.js tests install.js.)
export function registerHost(dir) {
  const wrapper = path.join(dir, 'host.sh');
  fs.writeFileSync(wrapper, `#!/bin/sh\nexec "${process.execPath}" "${path.join(root, 'bridge/host.js')}" "$@"\n`, { mode: 0o755 });
  fs.mkdirSync(path.join(dir, 'NativeMessagingHosts'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'NativeMessagingHosts/com.superficialcontrol.bridge.json'), JSON.stringify({
    name: 'com.superficialcontrol.bridge', description: 'Superficial Control bridge', path: wrapper, type: 'stdio', allowed_origins: [`chrome-extension://${EXT_ID}/`],
  }, null, 2));
}

export async function launch({ profile = '.profiles/test', scHome, video, headless = true, ext: extDir, animate = 'fast', permMode = 'act', confirmActions = 'off', downloads } = {}) {
  const dir = profileDir(profile);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  registerHost(dir);
  // downloads: a folder that the browser saves its files in, as the user's setting for "Downloads" would say (and no question asked where to save): never the user's own folder.
  if (downloads) {
    fs.mkdirSync(downloads, { recursive: true });
    fs.mkdirSync(path.join(dir, 'Default'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'Default/Preferences'), JSON.stringify({ download: { default_directory: fs.realpathSync(downloads), prompt_for_download: false } }));
  }
  const ext = extDir || path.join(root, 'extension');
  const ctx = await chromium.launchPersistentContext(dir, {
    channel: 'chromium',
    headless,
    viewport: { width: 1280, height: 800 },
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
    env: { ...process.env, ...(scHome ? { SC_HOME: scHome } : {}) },
    ...(video ? { recordVideo: { dir: video, size: { width: 1280, height: 800 } } } : {}),
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  // animate: 'fast' (the default), 'smooth' (demo recordings) or false
  // Automation skips the site-permission prompt unless a test asks for it (permMode: 'ask' or 'sensitive'), and the question before a click that buys, pays or deletes
  // (confirmActions: 'money' or 'all'): fixtures have buttons called Delete and Pay. confirmActions: null leaves it unset, as it is for a user who never opened the setting: 'money'.
  await sw.evaluate(v => chrome.storage.local.set(v), { permMode, ...(confirmActions === null ? {} : { confirmActions }) });
  if (animate !== 'fast') await sw.evaluate(v => chrome.storage.local.set({ animate: v }), animate === true ? 'smooth' : animate);
  if (downloads) await saveIn(ctx, sw, downloads);
  return { ctx, sw };
}

// Playwright takes every download for itself (named by a GUID, in its own folder); that is lifted, so that Chrome names, numbers and places a file as it does for a user, in the folder
// the profile says. Proved by a download of its own: one that landed anywhere else is removed again and the test stops, so that nothing is left in the user's Downloads.
async function saveIn(ctx, sw, folder) {
  await (await ctx.browser().newBrowserCDPSession()).send('Browser.setDownloadBehavior', { behavior: 'default' });
  const item = await sw.evaluate(async () => {
    const id = await chrome.downloads.download({ url: 'data:text/plain,where', saveAs: false, conflictAction: 'uniquify' });
    for (let i = 0; i < 100; i++) {
      const [d] = await chrome.downloads.search({ id });
      if (d?.state !== 'in_progress') return d;
      await new Promise(r => setTimeout(r, 50));
    }
  });
  const inside = item?.state === 'complete' && path.dirname(fs.realpathSync(item.filename)) === fs.realpathSync(folder);
  if (item?.filename) fs.rmSync(item.filename, { force: true });
  if (!inside) throw new Error(`a test download landed in ${item?.filename ?? 'no file'}, not in ${folder}`);
}
