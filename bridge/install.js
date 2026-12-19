#!/usr/bin/env node
// Registers the native messaging host so the extension can reach the bridge.
//   node bridge/install.js                 -> every Chromium browser found on this machine
//   node bridge/install.js --profile DIR   -> only a custom --user-data-dir (used by tests)
//   node bridge/install.js --extension-id ID   (or SC_EXTENSION_ID=ID) -> also allow another extension ID
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stableNode } from './paths.js';

const HOST = 'com.superficialcontrol.bridge';
const DEV_ID = 'gpphbacnojlglabncfbmmcinlnhghbfb';   // Load unpacked: pinned by "key" in extension/manifest.json
// Chrome Web Store item ID (chromewebstore.google.com/detail/superficial-control/febdmenhgffmgafdjbnnlkpdcpikcmhh).
// The store build has no "key", so the store assigns this ID instead of DEV_ID.
const STORE_ID = 'febdmenhgffmgafdjbnnlkpdcpikcmhh';
const here = path.dirname(fileURLToPath(import.meta.url));

const H = os.homedir();
const BROWSERS = process.platform === 'darwin' ? [
  `${H}/Library/Application Support/Google/Chrome`,
  `${H}/Library/Application Support/Google/Chrome Beta`,
  `${H}/Library/Application Support/Google/Chrome for Testing`,
  `${H}/Library/Application Support/Chromium`,
  `${H}/Library/Application Support/Microsoft Edge`,
  `${H}/Library/Application Support/BraveSoftware/Brave-Browser`,
  `${H}/Library/Application Support/Arc/User Data`,
  `${H}/Library/Application Support/Vivaldi`,
] : [
  `${H}/.config/google-chrome`, `${H}/.config/chromium`, `${H}/.config/microsoft-edge`,
  `${H}/.config/BraveSoftware/Brave-Browser`, `${H}/.config/vivaldi`,
];

const args = process.argv.slice(2);
const profiles = args.flatMap((a, i) => a === '--profile' ? [path.resolve(args[i + 1])] : []);
const targets = profiles.length ? profiles : BROWSERS.filter(d => fs.existsSync(d));
const extra = [...args.flatMap((a, i) => a === '--extension-id' ? [args[i + 1]] : []), process.env.SC_EXTENSION_ID]
  .flatMap(v => v ? v.split(',') : []).map(v => v.trim());
const ids = [...new Set([DEV_ID, STORE_ID, ...extra].filter(Boolean))];
const badId = ids.find(id => !/^[a-p]{32}$/.test(id));
if (badId) { console.error(`not a Chrome extension ID: ${badId} (32 letters a-p)`); process.exit(1); }

// Chrome starts hosts with a minimal PATH, so the wrapper pins the absolute node binary.
const wrapper = path.join(here, 'host.sh');
fs.writeFileSync(wrapper, `#!/bin/sh\nexec "${process.env.SC_NODE || stableNode()}" "${path.join(here, 'host.js')}" "$@"\n`, { mode: 0o755 });

const manifest = JSON.stringify({
  name: HOST,
  description: 'Superficial Control bridge',
  path: wrapper,
  type: 'stdio',
  allowed_origins: ids.map(id => `chrome-extension://${id}/`),
}, null, 2);

for (const dir of targets) {
  const d = path.join(dir, 'NativeMessagingHosts');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, `${HOST}.json`), manifest);
  console.log('installed', path.join(d, `${HOST}.json`));
}
if (!targets.length) console.log('no Chromium browsers found; pass --profile <user-data-dir>');
