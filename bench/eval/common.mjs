// Shared by the Superficial Control runners for fastbrowse's eval harness (~/fastbrowse/evals/run.ts).
// Each attempt: a fresh headless Chromium profile under the attempt's TMPDIR, with the extension loaded
// from SC_EXT (a snapshot taken when the eval started) and a private bridge dir.
import path from 'node:path';
import fs from 'node:fs';

export const ROOT = path.resolve(import.meta.dirname, '../..');
export async function startBrowser() {
  const tmp = process.env.TMPDIR;
  process.env.SC_HOME = path.join(tmp, 'sc-home');
  const { launch } = await import(path.join(ROOT, 'test/launch.js'));
  const r = await launch({ profile: path.join(tmp, 'sc-profile'), scHome: process.env.SC_HOME,
    ext: process.env.SC_EXT, animate: process.env.SC_ANIMATE === '0' ? false : process.env.SC_ANIMATE || 'fast' });
  for (let i = 0; i < 50 && !(fs.existsSync(`${process.env.SC_HOME}/run`) && fs.readdirSync(`${process.env.SC_HOME}/run`).length); i++) await new Promise(res => setTimeout(res, 100));
  return r;
}
// Print the outcome and exit at once. Closing a persistent Chromium profile can take 30 s on this machine
// (Playwright's close timeout; it happens with no extension loaded too), and the eval times the runner until it
// exits, so a graceful close would be charged to the agent. Playwright kills the browser on process exit, and the
// eval harness also kills anything left in the attempt's temp dir.
export const result = (answer, error) => { console.log('EVAL_RESULT ' + JSON.stringify({ answer, error })); process.exit(0); };
