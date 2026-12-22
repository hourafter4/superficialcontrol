import os from 'node:os';
// A slider is listed as one, with its value and ends, and form_input sets it. (store.steampowered.com's price range is `<input type=range role=button>`: the listing said `button ""`, with no
// value, no minimum and no maximum; `form_input "Free"` was refused, and three attempts spent 4 to 18 calls and one the 420 s on finding the slider. The year control of Our World in Data
// is a div with role=slider: "is a slider, not a form field: click it instead", and a click only moves the thumb to where the pointer is.)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-sliders`;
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
const fails = p => p.then(() => 'did not fail', e => e.message);
const page = () => ctx.pages().find(p => p.url().includes('ranges.html'));
const open = async () => text(await A.call('navigate', { url: `${base}/ranges.html` }));

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx } = await launch({ scHome: SC_HOME, profile: '.profiles/sliders' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
  A = new BrowserClient('sliders');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

test('a range input that says role=button is a slider, named from the heading of its panel, with its value, ends and what the page shows for it', async () => {
  const nav = await open();
  assert.match(nav, /^slider "Narrow by Price" \[ref_\d+\] value=13 min=0 max=13 shows="Any Price"$/m, nav);
  assert.match(nav, /^button "Narrow by Price" \[ref_\d+\]$/m, 'the header is a button, as it is');
  assert.match(nav, /^slider "Start time: 2023" \[ref_\d+\] value=2023 min=1950 max=2023$/m, 'and a slider of divs has its numbers');
});

test('form_input takes a number, an end, or the words the page shows for a value, and fires the input and change events', async () => {
  const nav = await open();
  const price = ref(nav, /^slider "Narrow by Price"/);
  assert.equal(text(await A.call('form_input', { ref: price, value: 'Free' })), 'slider "Narrow by Price": value set to 0; it shows "Free"');
  assert.equal(await page().inputValue('#maxprice_input'), 'free', 'the page took it: its own field says so');
  assert.deepEqual(await page().evaluate(() => window.log.slice(-2)), ['input 0', 'change 0']);
  assert.equal(text(await A.call('form_input', { ref: price, value: 5 })), 'slider "Narrow by Price": value set to 5; it shows "Under 25,--€"');
  assert.equal(text(await A.call('form_input', { ref: price, value: 'max' })), 'slider "Narrow by Price": value set to 13; it shows "Any Price"');
  assert.equal(text(await A.call('form_input', { ref: price, value: 'Under 10' })), 'slider "Narrow by Price": value set to 2; it shows "Under 10,--€"', 'words that only one value has');
  const too = text(await A.call('form_input', { ref: price, value: 99 }));
  assert.match(too, /value set to 13 \(it goes from 0 to 13\)/);
  assert.match(text(await A.call('read_page', { full: true })), /^slider "Narrow by Price" \[ref_\d+\] value=13 min=0 max=13 shows="Any Price"$/m);
});

test('words that no value shows, or that several do, are refused with what each value shows, and the slider is where it was', async () => {
  const nav = await open();
  const price = ref(nav, /^slider "Narrow by Price"/);
  const said = await fails(A.call('form_input', { ref: price, value: 'Cheap' }));
  assert.match(said, /^slider "Narrow by Price": no value of it shows "Cheap"; it shows 0: "Free", 1: "Under 5,--€", 2: "Under 10,--€"/);
  assert.match(await fails(A.call('form_input', { ref: price, value: 'Under' })), /no value of it shows "Under"/, 'a part that all of them have is not one value');
  assert.equal(await page().inputValue('#price_range'), '13', 'put back');
  assert.equal(await page().inputValue('#maxprice_input'), '', 'and the page told so: its field is what it was');
});

test('a slider made of divs is moved with the keys until it says the value, and the reply says what it shows', async () => {
  const nav = await open();
  const handle = ref(nav, /^slider "Start time: 2023"/);
  assert.equal(text(await A.call('form_input', { ref: handle, value: 1960 })), 'slider "Start time: 2023": value set to 1960');
  assert.equal(await page().getAttribute('#handle', 'aria-valuenow'), '1960');
  assert.equal(await page().title(), 'time 1960');
  assert.equal(text(await A.call('form_input', { ref: handle, value: 'max' })), 'slider "Start time: 2023": value set to 2023');
  assert.equal(text(await A.call('form_input', { ref: handle, value: 'min' })), 'slider "Start time: 2023": value set to 1950');
  assert.equal(text(await A.call('form_input', { ref: handle, value: 'year 1990' })), 'slider "Start time: 2023": value set to 1990', 'the number in what was asked');
  assert.equal(text(await A.call('form_input', { ref: handle, value: 1990 })), 'slider "Start time: 2023": already 1990');
  assert.match(await fails(A.call('form_input', { ref: handle, value: 'soon' })), /give a number from 1950 to 2023, or min or max/);
});

test('in a batch a slider is set with the fields around it, as any field is', async () => {
  const nav = await open();
  const out = text(await A.call('browser_batch', { actions: [
    { tool: 'form_input', args: { ref: ref(nav, /^slider "Narrow by Price"/), value: 'Free' } },
    { tool: 'form_input', args: { ref: ref(nav, /^slider "Start time: 2023"/), value: 1999 } }] }));
  assert.match(out, /^1\. form_input: slider "Narrow by Price": value set to 0; it shows "Free"\n2\. form_input: slider "Start time: 2023": value set to 1999/);
});

test('a number with thousands separators is read right for a slider of divs (and "1,5" is one and a half); what is not a number is refused', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/slider-keys.html` }));
  const price = ref(nav, /^slider "Price"/), rating = ref(nav, /^slider "Rating"/);
  const at = id => ctx.pages().find(p => p.url().includes('slider-keys')).getAttribute(`#${id}`, 'aria-valuenow');
  for (const [value, set] of [['1,000', 1000], ['$1,001', 1001], ['1,002.0', 1002], ['1 000', 1000], ['about 1,003 items', 1003]]) {
    assert.equal(text(await A.call('form_input', { ref: price, value })), `slider "Price": value set to ${set}`, value);
    assert.equal(await at('price'), String(set), value);
  }
  assert.equal(text(await A.call('form_input', { ref: rating, value: '1,5' })), 'slider "Rating": value set to 1.5');
  assert.equal(text(await A.call('form_input', { ref: rating, value: '2,50' })), 'slider "Rating": value set to 2.5');
  for (const value of ['1.000,5', '1,2,3', 'one thousand'])
    assert.match(await fails(A.call('form_input', { ref: price, value })), /give a number from 0 to 2000/, value);
  assert.equal(await at('price'), '1003', 'where it was');
});
