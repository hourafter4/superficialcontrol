#!/usr/bin/env node
// Chrome Web Store releases from the terminal (Chrome Web Store API v2):
//   node scripts/store.js auth       once: sign in with Google in the browser; keeps a refresh token (--no-open: only print the address)
//   node scripts/store.js upload     upload dist/superficial-control-<manifest version>.zip (npm run package first)
//   node scripts/store.js submit     submit the uploaded version for review (published when it passes)
//   node scripts/store.js status     the item's upload and review state
//   node scripts/store.js cancel     cancel a review in progress
// Settings and the token live in ~/.superficialcontrol/store.json (mode 600, outside the repo):
//   { "clientId": "…", "clientSecret": "…", "publisherId": "…", "refreshToken": "…" }
// clientId and clientSecret: a Google Cloud OAuth client of type "Desktop app", in a project with the Chrome Web Store API on.
// publisherId (optional): the developer dashboard's Account page; without it the v1.1 API is used. Nothing secret is ever printed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ITEM = 'febdmenhgffmgafdjbnnlkpdcpikcmhh';
const SCOPE = 'https://www.googleapis.com/auth/chromewebstore';
const API = 'https://chromewebstore.googleapis.com';
const FILE = path.join(process.env.SC_HOME || path.join(os.homedir(), '.superficialcontrol'), 'store.json');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const read = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } };
const save = cfg => { fs.mkdirSync(path.dirname(FILE), { recursive: true, mode: 0o700 }); fs.writeFileSync(FILE, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 }); fs.chmodSync(FILE, 0o600); };
const die = msg => { console.error(msg); process.exit(1); };
const need = (cfg, ...keys) => { const missing = keys.filter(k => !cfg[k]); if (missing.length) die(`${FILE} needs ${missing.join(', ')} (see the top of scripts/store.js)`); };

async function auth(cfg) {
  need(cfg, 'clientId', 'clientSecret');
  const code = await new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname !== '/') { res.writeHead(404).end(); return; }
      const c = u.searchParams.get('code'), err = u.searchParams.get('error');
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end(c ? 'Signed in. You can close this tab.' : `Not signed in: ${err}`);
      server.close();
      c ? resolve(c) : reject(new Error(err || 'no code'));
    });
    server.listen(0, '127.0.0.1', () => {
      const redirect = `http://127.0.0.1:${server.address().port}`;
      cfg._redirect = redirect;
      const url = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
        client_id: cfg.clientId, redirect_uri: redirect, response_type: 'code', scope: SCOPE, access_type: 'offline', prompt: 'consent',
      });
      console.log('Opening Google sign-in in the browser. If nothing opens, visit:\n' + url);
      if (!process.argv.includes('--no-open')) spawn('open', [url], { stdio: 'ignore', detached: true }).on('error', () => {});
    });
    setTimeout(() => { server.close(); reject(new Error('no sign-in within 5 minutes')); }, 300000).unref();
  });
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({
    code, client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: cfg._redirect, grant_type: 'authorization_code' }) });
  const j = await r.json();
  if (!j.refresh_token) die(`Google gave no refresh token: ${j.error_description || j.error || r.status}`);
  delete cfg._redirect;
  save({ ...cfg, refreshToken: j.refresh_token });
  console.log(`Signed in. The token is kept in ${FILE}.`);
}

async function token(cfg) {
  need(cfg, 'clientId', 'clientSecret', 'refreshToken');
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({
    client_id: cfg.clientId, client_secret: cfg.clientSecret, refresh_token: cfg.refreshToken, grant_type: 'refresh_token' }) });
  const j = await r.json();
  if (!j.access_token) die(`Could not refresh the token (${j.error || r.status}): run "node scripts/store.js auth" again.`);
  return j.access_token;
}

// v2 needs the publisher ID; without one, the v1.1 API (same token, no publisher in the path) does the same jobs.
const V1 = 'https://www.googleapis.com/chromewebstore/v1.1/items', V1_UP = 'https://www.googleapis.com/upload/chromewebstore/v1.1/items';
const v1 = { upload: ['PUT', `${V1_UP}/${ITEM}`], fetchStatus: ['GET', `${V1}/${ITEM}?projection=DRAFT`], publish: ['POST', `${V1}/${ITEM}/publish`] };
async function call(cfg, method, verb, body) {
  const at = await token(cfg);
  let url = `${API}${body ? '/upload' : ''}/v2/publishers/${cfg.publisherId}/items/${ITEM}:${verb}`;
  if (!cfg.publisherId) {
    if (!v1[verb]) die(`${verb} needs publisherId in ${FILE} (the developer dashboard's Account page)`);
    [method, url] = v1[verb];
  }
  const r = await fetch(url, { method, headers: { authorization: `Bearer ${at}`, ...(body ? { 'content-type': 'application/zip' } : {}), ...(method === 'POST' && !body ? { 'content-length': '0' } : {}) }, body });
  const text = await r.text();
  let j; try { j = JSON.parse(text); } catch { j = { raw: text }; }
  if (!r.ok) die(`${verb} failed (${r.status}): ${JSON.stringify(j.error || j)}`);
  return j;
}

const [cmd] = process.argv.slice(2);
const cfg = read();
if (cmd === 'auth') await auth(cfg);
else if (cmd === 'upload') {
  const version = JSON.parse(fs.readFileSync(path.join(root, 'extension/manifest.json'), 'utf8')).version;
  const zip = path.join(root, 'dist', `superficial-control-${version}.zip`);
  if (!fs.existsSync(zip)) die(`${path.relative(root, zip)} is missing: run npm run package first`);
  let j = await call(cfg, 'POST', 'upload', fs.readFileSync(zip));
  for (let i = 0; i < 30 && j.uploadState === 'IN_PROGRESS'; i++) {
    await new Promise(r => setTimeout(r, 2000));
    j = await call(cfg, 'GET', 'fetchStatus');
    j = { uploadState: j.lastAsyncUploadState || j.uploadState, ...j };
  }
  console.log(`upload of ${version}:`, JSON.stringify(j, null, 2));
  if (!['SUCCESS', 'SUCCEEDED'].includes(j.uploadState)) process.exitCode = 1;   // `upload && submit` must not submit an older draft
}
else if (cmd === 'submit') console.log(JSON.stringify(await call(cfg, 'POST', 'publish'), null, 2));
else if (cmd === 'status') console.log(JSON.stringify(await call(cfg, 'GET', 'fetchStatus'), null, 2));
else if (cmd === 'cancel') console.log(JSON.stringify(await call(cfg, 'POST', 'cancelSubmission'), null, 2));
else die('usage: node scripts/store.js auth | upload | submit | status | cancel');
