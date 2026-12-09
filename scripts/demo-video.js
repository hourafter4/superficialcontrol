import os from 'node:os';
// Records docs/demo.gif: a scripted harness session driving the fixture pages through the bridge.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const SC_HOME = `${os.tmpdir()}/sc-demo`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch } = await import('../test/launch.js');
const { serve } = await import('../test/server.js');
const { BrowserClient } = await import('../bridge/client.js');

const vid = `${os.tmpdir()}/sc-demo-video`;
fs.rmSync(vid, { recursive: true, force: true });
const { srv, base } = await serve();
const { ctx } = await launch({ scHome: SC_HOME, profile: '.profiles/demo', video: vid, animate: 'smooth' });
await new Promise(r => setTimeout(r, 1500));
const c = new BrowserClient('claude-code');
const t = x => x.filter(y => y.type === 'text').map(y => y.text).join('\n');
const ref = (tree, re) => tree.split('\n').find(l => re.test(l)).match(/\[(ref_\d+)\]/)[1];

await c.call('navigate', { url: `${base}/form.html` });
let tree = t(await c.call('read_page', {}));
await c.call('browser_batch', { actions: [
  { tool: 'computer', args: { action: 'type', ref: ref(tree, /textbox "Name"/), text: 'Ada Lovelace' } },
  { tool: 'computer', args: { action: 'type', ref: ref(tree, /textbox "Email"/), text: 'ada@example.com' } },
  { tool: 'form_input', args: { ref: ref(tree, /combobox "Plan"/), value: 'Pro' } },
  { tool: 'form_input', args: { ref: ref(tree, /checkbox/), value: true } },
  { tool: 'computer', args: { action: 'left_click', ref: ref(tree, /button "Create account"/) } },
] });
await new Promise(r => setTimeout(r, 800));
await c.call('navigate', { url: `${base}/list.html` });
tree = t(await c.call('read_page', {}));
await c.call('computer', { action: 'left_click', ref: ref(tree, /button "Load more"/) });
await c.call('computer', { action: 'type', ref: ref(tree, /searchbox/), text: 'lathe' });
await c.call('computer', { action: 'key', text: 'Enter' });
tree = t(await c.call('read_page', {}));
await c.call('computer', { action: 'left_click', ref: ref(tree, /link "Lathe"/) });
await new Promise(r => setTimeout(r, 1500));
c.close();
const pages = ctx.pages();
const videos = await Promise.all(pages.map(p => p.video()?.path()).filter(Boolean));
await ctx.close(); srv.close();
// The agent's tab is the longest recording.
const best = videos.map(v => [v, fs.statSync(v).size]).sort((a, b) => b[1] - a[1])[0][0];
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', best, '-vf',
  'fps=15,scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=bayer',
  'docs/demo.gif']);
console.log('wrote docs/demo.gif', fs.statSync('docs/demo.gif').size, 'bytes');
