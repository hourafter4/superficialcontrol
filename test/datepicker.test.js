import os from 'node:os';
// The days of an open calendar are controls, named by their date; a field that opens a calendar is not a dropdown, and form_input on it types the date and presses Tab. (nvd.nist.gov: the
// field was `combobox "Published Date(s)"`, so `form_input "Custom Range…"` answered `value set (typed only: pick an option from the list)`; the calendar's days were td and span, which the
// listing leaves out, so a model clicked "Choose Year" and "Choose Month" for 17 calls and pressed Enter 33 times; a range that was typed counts only when the box loses the focus.)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-dates`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');

let ctx, srv, base, A;
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const ref = (tree, re) => {
  const line = tree.split('\n').find(l => re.test(l));
  assert.ok(line, `no line matching ${re} in:\n${tree}`);
  return line.match(/\[(ref_\d+)\]/)[1];
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const page = () => ctx.pages().find(p => p.url().includes('datepicker.html'));
const open = async () => text(await A.call('navigate', { url: `${base}/datepicker.html` }));
const click = r => A.call('computer', { action: 'left_click', ref: r }).then(text);

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx } = await launch({ scHome: SC_HOME, profile: '.profiles/dates' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
  A = new BrowserClient('dates');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

test('a field that opens a calendar says it is a date; the days of the open calendar are buttons named by their date, the neighbouring months\' too', async () => {
  const nav = await open();
  assert.match(nav, /^combobox "Published Date\(s\)" \[ref_\d+\] date expanded=false$/m, nav);
  assert.match(nav, /^textbox "Birthday" \[ref_\d+\] date$/m);
  const out = await click(ref(nav, /^combobox "Published Date/));
  const days = [...out.matchAll(/^\+? ?button "(\d+ \w+ 2022)" \[ref_\d+\]/gm)].map(m => m[1]);
  assert.deepEqual(days.slice(0, 3), ['27 February 2022', '28 February 2022', '1 March 2022'], out);
  assert.equal(days.includes('31 March 2022'), true);
  assert.deepEqual(days.slice(-2), ['1 April 2022', '2 April 2022'], 'the grid shows the days of the next month after the last: named as theirs');
  assert.equal(days.length, 35);
  assert.match(out, /^\+? ?button "16 March 2022" \[ref_\d+\]$/m, 'the cell that had a tab stop is named by its date too');
  assert.match(out, /button "Choose Month"/);
});

test('a day is clicked by its date, and the page takes it', async () => {
  const nav = await open();
  const out = await click(ref(nav, /^combobox "Published Date/));
  await click(ref(out, /^\+? ?button "15 March 2022"/));
  assert.equal(await page().inputValue('#range'), '03/15/2022');
  const again = await click(ref(await A.call('read_page', { full: true }).then(text), /^combobox "Published Date/));
  const next = ref(again, /^\+? ?button "28 February 2022"/);
  await click(next);
  assert.equal(await page().inputValue('#range'), '02/28/2022', 'a day of the month before is the day of the month before');
});

test('the months and the years of the pickers are buttons too', async () => {
  const nav = await open();
  const out = await click(ref(nav, /^combobox "Published Date/));
  const months = await click(ref(out, /^\+? ?button "Choose Month"/));
  assert.deepEqual([...months.matchAll(/^\+? ?button "(\w{3})" \[ref_\d+\]$/gm)].map(m => m[1]), ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], months);
  const june = await click(ref(months, /^\+? ?button "Jun"/));
  assert.match(june, /^\+? ?button "1 June 2022" \[ref_\d+\]$/m, 'back to the days, of the month chosen');
  const years = await click(ref(june, /^\+? ?button "Choose Year"/));
  assert.deepEqual([...years.matchAll(/^\+? ?button "(\d{4})" \[ref_\d+\]$/gm)].map(m => m[1]), Array.from({ length: 10 }, (_, i) => String(2020 + i)), years);
  const back = await click(ref(years, /^\+? ?button "2019"|^\+? ?button "2024"/));
  assert.match(back, /^\+? ?button "1 June 2024" \[ref_\d+\]$/m);
});

test('find looks for a day by its date', async () => {
  const nav = await open();
  await click(ref(nav, /^combobox "Published Date/));
  assert.match(text(await A.call('find', { query: '1 March 2022' })), /^\d+ matches for "1 March 2022" .*:\nbutton "1 March 2022" \[ref_\d+\]/, 'the day that is the date first (the 11th, 12th... have the words that begin with the query\'s)');
});

test('form_input on a field that opens a calendar types the date and presses Tab, and says what the field shows; a date input takes the date as people write it', async () => {
  const nav = await open();
  const said = text(await A.call('form_input', { ref: ref(nav, /^combobox "Published Date/), value: '03/01/2022 - 06/28/2022' }));
  assert.match(said, /^combobox "Published Date\(s\)": value set, and Tab pressed so that the page takes it; the field shows "03\/01\/2022 - 06\/28\/2022"$/, said);
  assert.equal(await page().evaluate(() => window.dateTaken), '03/01/2022 - 06/28/2022', 'the box lost the focus: the page has it');
  const bday = ref(nav, /^textbox "Birthday"/);
  assert.equal(text(await A.call('form_input', { ref: bday, value: '03/01/2022' })), 'textbox "Birthday": value set');
  assert.equal(await page().inputValue('#bday'), '2022-03-01');
  for (const [given, iso] of [['28.06.2022', '2022-06-28'], ['25/12/2021', '2021-12-25'], ['1 March 2022', '2022-03-01'], ['March 1, 2022', '2022-03-01'], ['2022-06-05', '2022-06-05']]) {
    await A.call('form_input', { ref: bday, value: given });
    assert.equal(await page().inputValue('#bday'), iso, given);
  }
});
