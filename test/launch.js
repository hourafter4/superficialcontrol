// Launch Playwright's bundled Chromium with the extension loaded and the native host registered
// in a throwaway profile. Never touches the user's real browser profiles.
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const EXT_ID = 'gpphbacnojlglabncfbmmcinlnhghbfb';
// The browser started here is a "main" one (its host is not on the agent profile): a client of these tests must not go looking for,
// or start, the agent browser.
process.env.SC_BROWSER ||= 'main';

export async function launch({ profile = '.profiles/test', scHome, video, headless = true, ext: extDir, animate = 'fast', permMode = 'act' } = {}) {
  const dir = path.resolve(root, profile);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  execFileSync(process.execPath, [path.join(root, 'bridge/install.js'), '--profile', dir]);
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
  // Automation skips the site-permission prompt unless a test asks for it (permMode: 'ask').
  await sw.evaluate(m => chrome.storage.local.set({ permMode: m }), permMode);
  if (animate !== 'fast') await sw.evaluate(v => chrome.storage.local.set({ animate: v }), animate === true ? 'smooth' : animate);
  return { ctx, sw };
}
