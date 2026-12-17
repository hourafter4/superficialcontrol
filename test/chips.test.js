import os from 'node:os';
// A radio button or a checkbox that no label wraps or points to is named by the words that follow it: a chip (a span), after a box that draws the mark, or after the box that holds only
// the input. What comes before it is more likely the heading of the group, and is not taken for its name.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-chips`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, srv, base, A;
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const sleep = ms => new Promise(r => setTimeout(r, ms));

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx } = await launch({ scHome: SC_HOME, profile: '.profiles/chips' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
  A = new BrowserClient('chips');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

test('radios and checkboxes with a chip for a label are named by it, as far as the next control', async () => {
  const tree = text(await A.call('navigate', { url: `${base}/chips.html` }));
  const lines = tree.split('\n').filter(l => /^(radio|checkbox)/.test(l)).map(l => l.replace(/ \[ref_\d+\]/, ''));
  assert.deepEqual(lines, [
    'radio "1 hour" checked', 'radio "2 hours"', 'radio "Half a day"',                         // the chip is the next element, or comes after the box that draws the mark
    'radio "Small"', 'radio "Medium"', 'radio "Large"',                                      // the input is alone in its box: what follows the box
    'checkbox "Insurance"', 'checkbox "Breakfast"', 'checkbox "Late checkout"',               // a chip, a text node, a chip after a break
    'radio "Card"', 'radio "Cash"',                                                           // a label that wraps: as before
    'radio', 'radio',                                                                         // the words before them are the group's, not theirs
  ], tree);
});

test('a radio named by its chip is chosen by its name', async () => {
  const tree = text(await A.call('read_page', { full: true }));
  const ref = tree.match(/radio "Half a day" \[(ref_\d+)\]/)[1];
  assert.match(text(await A.call('computer', { action: 'left_click', ref })), /^Clicked radio "Half a day"\./);
  assert.equal(await ctx.pages().find(p => p.url().includes('chips.html')).evaluate(() => document.querySelector('input[name=len]:checked').value), '3');
});
