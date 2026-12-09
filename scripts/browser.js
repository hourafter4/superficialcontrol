import os from 'node:os';
// Starts the throwaway test browser (extension loaded, host registered) + fixture server and keeps them up.
//   node scripts/browser.js [--headed] [--port 8765]
import fs from 'node:fs';
const SC_HOME = process.env.SC_HOME || `${os.tmpdir()}/sc-live`;
process.env.SC_HOME = SC_HOME;
const { launch } = await import('../test/launch.js');
const { serve } = await import('../test/server.js');
const args = process.argv.slice(2);
const port = Number(args[args.indexOf('--port') + 1]) || 8765;
const { base } = await serve(args.includes('--port') ? port : 8765);
const { ctx } = await launch({ scHome: SC_HOME, profile: '.profiles/live', headless: !args.includes('--headed') });
console.log(JSON.stringify({ SC_HOME, base }));
process.on('SIGTERM', async () => { await ctx.close(); process.exit(0); });
