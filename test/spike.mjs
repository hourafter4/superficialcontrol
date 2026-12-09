import { launch } from './launch.js';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
const run = promisify(execFile);
const scHome = '/private/tmp/claude-501/sc-spike';
fs.rmSync(scHome, { recursive: true, force: true });
const { ctx, sw } = await launch({ scHome });
sw.on('console', m => console.log('[sw]', m.text()));
console.log('sw', sw.url());
await new Promise(r => setTimeout(r, 2000));
const env = { ...process.env, SC_HOME: scHome };
for (const args of [['tabs_context'], ['navigate', 'https://example.com'], ['read_page']]) {
  try {
    const { stdout, stderr } = await run(process.execPath, ['bridge/cli.js', ...args], { env, timeout: 20000 });
    console.log('>', args.join(' '), '\n', stdout, stderr);
  } catch (e) { console.log('ERR', args, e.killed ? 'TIMEOUT' : '', e.stdout, e.stderr); }
}
await ctx.close();
