import os from 'node:os';
// Do and check in one call: an `expect` on an action or on a batch item (text on the page, text gone, the address, what a field shows), waited for up to 3 s; when it does
// not hold the call fails, says the action was done and what the page shows instead, and a batch stops there. And form_input with several fields, each result said.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-expect`;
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
const fails = p => p.then(() => 'did not fail', e => e.message);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pageText = async () => text(await A.call('get_page_text', {}));
const tree = async () => text(await A.call('read_page', { full: true }));
const load = async () => { const nav = text(await A.call('navigate', { url: `${base}/expect.html` })); return re => ref(nav, re); };

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx } = await launch({ scHome: SC_HOME, profile: '.profiles/expect' }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await new Promise(r => setTimeout(r, 100));
  A = new BrowserClient('expect');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

test('a batch fills a field, clicks, and checks the result in the same call: the line of the page that has it comes back, and the page answered late', async () => {
  const at = await load();
  const out = text(await A.call('browser_batch', { actions: [
    { tool: 'form_input', args: { ref: at(/textbox "Loan amount"/), value: '27500' } },
    { tool: 'computer', args: { action: 'left_click', ref: at(/button "Calculate"/) }, expect: { text: 'Payment every month' } },
  ] }));
  assert.match(out, /^1\. form_input: textbox "Loan amount": value set\n2\. computer left_click: Clicked button "Calculate"\.\n {3}Expect ok: text "Payment every month" \(the page says "Payment every month: \$598\.36"\)\./);
  assert.doesNotMatch(out.split('\n\n')[0], /Stopped/);
});

test('gone, url and what a field shows are checked too, each said when it holds', async () => {
  const at = await load();
  assert.match(text(await A.call('computer', { action: 'left_click', ref: at(/button "Load"/), expect: { gone: 'Loading' } })), /Clicked button "Load"\.\nExpect ok: "Loading" is gone\./, 'it waited for the spinner to go');
  const go = text(await A.call('computer', { action: 'left_click', ref: at(/button "Go to thanks"/), expect: { url: '#thanks', text: 'Thank you' } }));
  assert.match(go, /Expect ok: the address has "#thanks"; text "Thank you" \(the page says "Thank you for your order"\)\./);
  const fields = text(await A.call('browser_batch', { actions: [
    { tool: 'form_input', args: { ref: at(/combobox "Plan"/), value: 'Pro' }, expect: { ref: at(/combobox "Plan"/), value: 'pro' } },
    { tool: 'form_input', args: { ref: at(/checkbox "I agree"/), value: true }, expect: { ref: at(/checkbox "I agree"/), value: true } },
    { tool: 'wait', duration: 0.1, expect: { ref: at(/textbox "Loan amount"/), value: '100,000' } },
  ] }));
  assert.match(fields, /1\. form_input: combobox "Plan": value set\n {3}Expect ok: combobox "Plan" shows "Pro"\./);
  assert.match(fields, /2\. form_input: checkbox "I agree": checked=true\n {3}Expect ok: checkbox "I agree" shows "checked"\./);
  assert.match(fields, /3\. computer wait: Waited\.\n {3}Expect not proven: textbox "Loan amount" showed "100000" before the action, so this does not show the action worked\./, '100000 and 100,000 are the same number, and it was that before');
});

test('a string is text, and the words models use for the keys are taken', async () => {
  const at = await load();
  assert.match(text(await A.call('computer', { action: 'left_click', ref: at(/button "Calculate"/), expect: 'Payment every month' })), /Expect ok: text "Payment every month"/);
  assert.match(text(await A.call('computer', { action: 'wait', duration: 0.1, expect: { contains: 'payment', absent: 'Loading', url_contains: 'expect.html' } })), /^Waited\.\nExpect ok: "Loading" is gone\. Not proven: the address had "expect\.html" before the action; text "payment" was on the page before the action\.$/);
});

test('what does not hold: the action was done, each thing that is wrong is said, and so is what the page shows', async () => {
  const at = await load();
  const r = (await fails(A.call('computer', { action: 'left_click', ref: at(/button "Submit empty"/), expect: { text: 'Thank you', gone: 'Email is required', url: '/nope' } }))).split('\n\n')[0];
  assert.match(r, /^Clicked button "Submit empty"\.\nExpect failed after 3 s \(the action above was done\): the address is "http:\/\/127\.0\.0\.1:\d+\/expect\.html", which has no "\/nope"; text "Thank you" is not on the page; "Email is required" is still on the page \("Email is required"\)\. The page shows: message "Email is required" \| "Calculate Slow calculate Submit empty Go to thanks Load"\. The page may still be working: read it again before repeating the action\.$/);      // (the line that has "thank", the nearest to the words)
});

test('a field that shows something else than expected says what it shows', async () => {
  const at = await load();
  const r = await fails(A.call('computer', { action: 'wait', duration: 0.1, expect: { ref: at(/textbox "Locked"/), value: 'x' } }));
  assert.equal(r, 'Waited.\nExpect failed after 3 s (the action above was done): textbox "Locked" shows "keep", not "x". The page may still be working: read it again before repeating the action.');
});

test('a batch stops at the first expect that does not hold: what follows is not run, and the page is as it was', async () => {
  const at = await load();
  const out = text(await A.call('browser_batch', { actions: [
    { tool: 'computer', args: { action: 'left_click', ref: at(/button "Submit empty"/) }, expect: { text: 'Thank you' } },
    { tool: 'computer', args: { action: 'left_click', ref: at(/button "Calculate"/) } },
  ] }));
  assert.match(out, /^1\. computer left_click: Clicked button "Submit empty"\.\n {3}Expect failed after 3 s \(the action above was done\): text "Thank you" is not on the page\. The page shows: message "Email is required"/);
  assert.match(out, /\nStopped; 1 later action\(s\) not run\./);
  assert.doesNotMatch(out.split('\n\n')[0], /FAILED/, 'the click worked: it is the expectation that did not');
  await sleep(600);
  assert.doesNotMatch(await pageText(), /Payment every month/, 'the second click was not made');
});

test('an expect on the batch is the last action\'s, and is checked once', async () => {
  const at = await load();
  const out = text(await A.call('browser_batch', { actions: [{ tool: 'wait', duration: 0.1 }, { tool: 'computer', args: { action: 'left_click', ref: at(/button "Calculate"/) } }], expect: { text: 'Payment' } }));
  assert.equal(out.split('\n\n')[0].split('Expect ok').length - 1, 1);
  assert.match(out, /\n2\. computer left_click: Clicked button "Calculate"\.\n {3}Expect ok: text "Payment"/);
  assert.doesNotMatch(out, /1\. computer wait: Waited\. Expect/);
});

test('an expect that cannot be checked is refused before anything is done: not a key it does not have, not half of a field check', async () => {
  const at = await load();
  const calc = at(/button "Calculate"/);
  for (const [expect, want] of [
    [{ title: 'x' }, /^expect has no "title": it takes text, gone, url, or ref with value, e\.g\. \{text: "Thank you"\} or \{ref: "ref_3", value: "4"\}$/],
    [{}, /^expect needs text, gone, url, or ref with value, e\.g\./],
    [42, /^expect needs text, gone, url, or ref with value, e\.g\./],
    [{ ref: 'ref_1' }, /^expect ref needs value: what that field must show/],
    [{ value: 'x' }, /^expect value needs ref: the field that must show it/],
    [{ text: '  ' }, /^expect text needs the words to look for, e\.g\. \{text: "Thank you"\}$/],
  ]) assert.match(await fails(A.call('computer', { action: 'left_click', ref: calc, expect })), want, JSON.stringify(expect));
  const batch = await fails(A.call('browser_batch', { actions: [{ tool: 'computer', args: { action: 'left_click', ref: calc } }, { tool: 'wait', duration: 0.1, expect: { title: 'x' } }] }));
  assert.match(batch, /^browser_batch item 2: expect has no "title"/);
  await sleep(600);
  assert.doesNotMatch(await pageText(), /Payment every month/, 'nothing was clicked, not even the first item of the batch');
});

test('form_input sets several fields in one call and says each result; the first that fails ends it and says what was not set', async () => {
  const at = await load();
  const [amt, term, plan, agree] = [/textbox "Loan amount"/, /spinbutton "Term"/, /combobox "Plan"/, /checkbox "I agree"/].map(at);
  const out = text(await A.call('form_input', { fields: [{ ref: amt, value: '27500' }, { ref: term, value: '4' }, { ref: plan, value: 'Pro' }, { ref: agree, value: true }] }));
  assert.equal(out, ['1. textbox "Loan amount": value set', '2. spinbutton "Term": value set', '3. combobox "Plan": value set', '4. checkbox "I agree": checked=true'].join('\n'));
  const now = await tree();
  assert.match(now, /textbox "Loan amount" \[ref_\d+\] value="27500"/);
  assert.match(now, /spinbutton "Term" \[ref_\d+\] value="4"/);
  const stop = await fails(A.call('form_input', { fields: [{ ref: amt, value: '1' }, { ref: 'ref_99999', value: 'x' }, { ref: term, value: '5' }] }));
  assert.equal(stop, ['Not all fields were set:', '1. textbox "Loan amount": value set', '2. ref_99999: FAILED ref_99999 is stale or not found. Re-read the page.', 'Stopped; 1 later field(s) not set.'].join('\n'));
  const after = await tree();
  assert.match(after, /textbox "Loan amount" \[ref_\d+\] value="1"/, 'the first was set');
  assert.match(after, /spinbutton "Term" \[ref_\d+\] value="4"/, 'the one after the failure was not');
  assert.match(text(await A.call('form_input', { fields: { [amt]: '5' } })), /^1\. textbox "Loan amount": value set$/, '{ref: value} is a list of fields too');
  assert.equal(await fails(A.call('form_input', { fields: [{ ref: amt }] })), 'form_input fields needs a list of ref and value, e.g. fields: [{ref: "ref_3", value: "text"}]');
  assert.equal(await fails(A.call('form_input', {})), 'form_input needs ref and value, e.g. {ref: "ref_3", value: "text"}');
});

test('fields in a batch item read as the item\'s own, and an expect after them is checked', async () => {
  const at = await load();
  const out = text(await A.call('browser_batch', { actions: [
    { tool: 'form_input', args: { fields: [{ ref: at(/textbox "Loan amount"/), value: '27500' }, { ref: at(/spinbutton "Term"/), value: '4' }] }, expect: { ref: at(/spinbutton "Term"/), value: '4' } },
    { tool: 'computer', args: { action: 'left_click', ref: at(/button "Calculate"/) }, expect: { text: '598.36' } },
  ] }));
  assert.match(out, /^1\. form_input: 1\. textbox "Loan amount": value set\n {3}2\. spinbutton "Term": value set\n {3}Expect ok: spinbutton "Term" shows "4"\.\n2\. computer left_click: /);
  const bad = text(await A.call('browser_batch', { actions: [{ tool: 'form_input', args: { fields: [{ ref: at(/textbox "Loan amount"/), value: '9' }, { ref: 'ref_99999', value: 'x' }] } }, { tool: 'wait', duration: 0.1 }] }));
  assert.match(bad, /^1\. form_input: FAILED Not all fields were set:\n {3}1\. textbox "Loan amount": value set\n {3}2\. ref_99999: FAILED ref_99999 is stale or not found\. Re-read the page\.\nStopped; 1 later action\(s\) not run\./);
});

test('form_input says what a field shows when it is not what it was given: a mask is a note, a field that did not keep the value is a failure', async () => {
  const at = await load();
  const kept = text(await A.call('form_input', { ref: at(/textbox "Phone"/), value: '5551234567' }));
  assert.equal(kept, 'textbox "Phone": value set, but it shows "(555) 123-4567" now', 'a mask wrote it another way: said, and the value is in it');
  assert.equal(text(await A.call('form_input', { ref: at(/textbox "Loan amount"/), value: '27500' })), 'textbox "Loan amount": value set', 'what it was given: nothing to add');
  assert.equal(text(await A.call('form_input', { ref: at(/spinbutton "Term"/), value: 4 })), 'spinbutton "Term": value set', 'a number for a number box');
  const hint = ' It may refuse this format (a number box takes digits only), or the page may put its own value back.';
  assert.equal(await fails(A.call('form_input', { ref: at(/spinbutton "Term"/), value: '27,500' })), 'spinbutton "Term": the field did not keep the value: it shows "" now.' + hint, 'a number box that refuses the comma');
  assert.equal(await fails(A.call('form_input', { ref: at(/textbox "Date"/), value: 'the week after next' })), 'textbox "Date": the field did not keep the value: it shows "" now.' + hint, 'a date it cannot read');
  assert.equal(text(await A.call('form_input', { ref: at(/textbox "Date"/), value: '15 Mar 2027' })), 'textbox "Date": value set', 'a date as people write it is the date the field takes (2027-03-15)');
  assert.equal(await fails(A.call('form_input', { ref: at(/textbox "Locked"/), value: 'x' })), 'textbox "Locked": the field did not keep the value: it shows "keep" now.' + hint, 'a page that puts its own value back');
});

test('a field that did not keep the value ends fields and a batch there: the next field is not set and the click after it is not made', async () => {
  const at = await load();
  const bad = await fails(A.call('form_input', { fields: [{ ref: at(/spinbutton "Term"/), value: '27,500' }, { ref: at(/textbox "Loan amount"/), value: '5' }] }));
  assert.match(bad, /^Not all fields were set:\n1\. ref_\d+: FAILED spinbutton "Term": the field did not keep the value: it shows "" now\./);
  assert.match(bad, /\nStopped; 1 later field\(s\) not set\.$/);
  assert.match(await tree(), /^textbox "Loan amount" \[ref_\d+\] value="100000"/m, 'the second field was not set');
  const out = text(await A.call('browser_batch', { actions: [
    { tool: 'form_input', args: { ref: at(/spinbutton "Term"/), value: '27,500' } },
    { tool: 'computer', args: { action: 'left_click', ref: at(/button "Calculate"/) } },
  ] }));
  assert.match(out, /^1\. form_input: FAILED spinbutton "Term": the field did not keep the value: it shows "" now\./);
  assert.match(out, /\nStopped; 1 later action\(s\) not run\./);
  await sleep(600);
  assert.doesNotMatch(await pageText(), /Payment every month/, 'Calculate was not clicked on an empty box');
});

test('text typed into a box that offers a list is a note on its own and a failure when more is to be done: in fields, in a batch', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/choosing.html` }));
  const city = ref(nav, /combobox "City"/);
  assert.equal(text(await A.call('form_input', { ref: city, value: 'Vil' })), 'combobox "City": value set (typed only: pick an option from the list)');
  const fields = await fails(A.call('form_input', { fields: [{ ref: city, value: 'Vil' }, { ref: ref(nav, /combobox "Gender"/), value: 'Female' }] }));
  assert.match(fields, /^Not all fields were set:\n1\. ref_\d+: FAILED combobox "City": the text is typed, but no option is picked: click an option of its list\nStopped; 1 later field\(s\) not set\.$/);
  const out = text(await A.call('browser_batch', { actions: [{ tool: 'form_input', args: { ref: city, value: 'Vil' } }, { tool: 'wait', duration: 0.1 }] }));
  assert.match(out, /^1\. form_input: FAILED combobox "City": the text is typed, but no option is picked: click an option of its list\nStopped; 1 later action\(s\) not run\./);
});

test('a screenshot in a batch gives no image, and its line says that one takes a call of its own', async () => {
  await load();
  const out = await A.call('browser_batch', { actions: [{ tool: 'screenshot' }, { tool: 'computer', args: { action: 'screenshot' }, expect: { url: 'expect.html' } }] });
  assert.ok(out.every(x => x.type === 'text'), 'a batch is text');
  const [first, second] = [/^1\. computer screenshot.*$/m, /^2\. computer screenshot.*$/m].map(re => re.exec(text(out))?.[0] ?? '');
  for (const line of [first, second]) assert.match(line, /Screenshot \d+x\d+ .*No image: a batch gives none, so call screenshot on its own\.$/);
  const unmet = text(await A.call('browser_batch', { actions: [{ tool: 'screenshot', expect: { text: 'not on this page' } }] }));
  assert.match(unmet, /^1\. computer screenshot: Screenshot .*No image: a batch gives none, so call screenshot on its own\.\n {3}Expect failed/);
  const alone = await A.call('computer', { action: 'screenshot' });                  // on its own it has the image, and says nothing of one
  assert.ok(alone.some(x => x.type === 'image'));
  assert.doesNotMatch(text(alone), /No image/);
});

test('fields given one {ref, value} is one field', async () => {
  const at = await load();
  const r = text(await A.call('form_input', { fields: { ref: at(/textbox "Loan amount"/), value: '5000' } }));
  assert.equal(r, '1. textbox "Loan amount": value set');
});

test('a check that held before the action is not "ok": it proves nothing about the action, and the reply says so', async () => {
  const at = await load();
  const first = text(await A.call('computer', { action: 'left_click', ref: at(/button "Calculate"/), expect: { text: 'Payment every month' } }));
  assert.match(first, /\nExpect ok: text "Payment every month" /, 'it was not there before the first click');
  const [again] = text(await A.call('computer', { action: 'left_click', ref: at(/button "Calculate"/), expect: { text: 'Payment every month' } })).split('\n\n');
  assert.equal(again, 'Clicked button "Calculate".\nExpect not proven: text "Payment every month" was on the page before the action, so this does not show the action worked.');
  assert.doesNotMatch(again, /Expect ok/);
  const mixed = text(await A.call('computer', { action: 'left_click', ref: at(/button "Calculate"/), expect: { text: 'Payment every month', gone: 'Loading', url: 'expect.html' } })).split('\n\n')[0];
  assert.equal(mixed, 'Clicked button "Calculate".\nExpect ok: "Loading" is gone. Not proven: the address had "expect.html" before the action; text "Payment every month" was on the page before the action.');
  const field = text(await A.call('computer', { action: 'wait', duration: 0.1, expect: { ref: at(/textbox "Locked"/), value: 'keep' } }));
  assert.equal(field, 'Waited.\nExpect not proven: textbox "Locked" showed "keep" before the action, so this does not show the action worked.');
});

test('a call that failed its expect carries the page as an action does, and says that it may be slow; "Expect" is on a line of its own, after the address', async () => {
  const at = await load();
  const bad = await fails(A.call('computer', { action: 'left_click', ref: at(/button "Submit empty"/), expect: { text: 'Thank you' } }));
  const [reply, listing] = bad.split('\n\n');
  assert.match(reply, /^Clicked button "Submit empty"\.\nExpect failed after 3 s \(the action above was done\): text "Thank you" is not on the page\. The page shows: message "Email is required" \| .*\. The page may still be working: read it again before repeating the action\.$/);
  assert.match(listing, /^Page now:/, 'what is new on the page, without a read_page');
  const hash = text(await A.call('computer', { action: 'left_click', ref: at(/button "Go to thanks"/), expect: { url: '#thanks' } }));
  assert.match(hash, /^Clicked button "Go to thanks"\. Page changed: .*#thanks\nExpect ok: the address has "#thanks"\./);
});

test('a click that goes to another page: the address and the text of the page that came are what is checked, and what it shows when it is not what was expected', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/form.html` }));
  const out = text(await A.call('browser_batch', { actions: [
    { tool: 'form_input', args: { fields: [{ ref: ref(nav, /textbox "Name"/), value: 'Ada' }, { ref: ref(nav, /combobox "Plan"/), value: 'Pro' }] } },
    { tool: 'computer', args: { action: 'left_click', ref: ref(nav, /button "Create account"/) }, expect: { url: '/result.html?name=Ada', text: 'Account created' } },
  ] }));
  assert.match(out, /^1\. form_input: 1\. textbox "Name": value set\n {3}2\. combobox "Plan": value set\n2\. computer left_click: Clicked button "Create account"\. Page changed: .*Expect ok: the address has "\/result\.html\?name=Ada"; text "Account created" \(the page says "Account created"\)\./s);
  const nav2 = text(await A.call('navigate', { url: `${base}/form.html` }));
  const bad = await fails(A.call('computer', { action: 'left_click', ref: ref(nav2, /button "Create account"/), expect: { text: 'Welcome back' } }));
  assert.match(bad, /Expect failed after 3 s \(the action above was done\): text "Welcome back" is not on the page\. The page shows: "Account created" \| "name=" \| "email="\./);
});

test('fields use the dropdown code of form_input: a dropdown the page draws is picked with its clicks, and the result is that of one call', async () => {
  const nav = text(await A.call('navigate', { url: `${base}/dropdowns.html` }));
  const out = text(await A.call('form_input', { fields: [{ ref: ref(nav, /combobox "All time"/), value: 'Past Year' }, { ref: ref(nav, /combobox "Sort by"/), value: 'oldest' }] }));
  assert.equal(out, ['1. combobox "All time": picked "Past Year"; it shows "Past Year" now', '2. combobox "Sort by": picked "Oldest"; it shows "Oldest" now'].join('\n'));
});

// What a user sees: text in a shadow root inside a shadow root, text put directly under one, a frame's shadow root; and not the options a closed <select> is not showing,
// nor text that is transparent, hidden, or put off the page (innerText has all of those, and the first it leaves out).
const check = async expect => text(await A.call('computer', { action: 'wait', duration: 0.1, expect }));
const seen = async () => { await A.call('navigate', { url: `${base}/seen.html` }); };

test('expect text finds what is in a shadow root inside a shadow root, text directly under a shadow root, and a shadow root in a frame', async () => {
  await seen();
  for (const t of ['Order confirmed', 'Outer shadow text: Cart is empty', 'Saved', 'Frame plain text: Welcome', 'Receipt sent', 'Dispatch shipped today']) {
    const r = await check({ text: t });
    assert.match(r, new RegExp(`Expect (ok|not proven): text "${t}"`), t);
    assert.doesNotMatch(r, /Expect failed/, t);
  }
  assert.match(await fails(A.call('computer', { action: 'wait', duration: 0.1, expect: { gone: 'Order confirmed' } })), /Expect failed after 3 s \(the action above was done\): "Order confirmed" is still on the page/, 'gone is not a pass for text that is there');
  assert.match(await check({ gone: 'Hidden shadow text' }), /Expect ok: "Hidden shadow text" is gone/, 'what a shadow root hides is not shown');
  assert.match(await check({ gone: 'p { margin' }), /Expect ok: "p \{ margin" is gone/, 'a style in a shadow root is not text');
});

test('the options of a closed select are not on the page, the one it shows is; a list box shows all of them', async () => {
  await seen();
  assert.match(await check({ gone: 'Enterprise' }), /Expect ok: "Enterprise" is gone/);
  const at = ref(text(await A.call('read_page', { full: true })), /combobox "Plan"/);
  const set = text(await A.call('form_input', { ref: at, value: 'Pro', expect: { text: 'Pro' } }));
  assert.match(set, /Expect ok: text "Pro"/, 'what it shows now');
  assert.match(await check({ gone: 'Free' }), /Expect ok: "Free" is gone/, 'and not the one it showed');
  assert.match(await check({ text: 'Green' }), /Expect (ok|not proven): text "Green"/, 'a list box shows its options');
});

test('text that is transparent, hidden, off the page or pushed out of its box is not on the page; its visible part, and what a user can scroll to, is', async () => {
  await seen();
  for (const gone of ['Transparent words', 'Fading words', 'Hidden by visibility', 'Off the page words', 'Above the page words', 'Pushed away words', 'Inside the details']) {
    assert.match(await check({ gone }), new RegExp(`Expect ok: "${gone}" is gone`), gone);
  }
  assert.match(await check({ text: 'Visible again' }), /Expect (ok|not proven): text "Visible again"/);
  await A.call('computer', { action: 'left_click', ref: ref(text(await A.call('read_page', { full: true })), /button "More"/) });
  assert.match(await check({ text: 'Inside the details' }), /Expect (ok|not proven): text "Inside the details"/, 'once it is open');
});

// The address is the place a page is at: a login that sends the user to /login?next=/dashboard is not "on /dashboard".
test('expect url looks in the origin, the path and the hash; the query string only when what is expected has ? = or & in it; %20 is a space either way', async () => {
  await A.call('navigate', { url: `${base}/expect.html?next=/dashboard&q=hello%20world#top` });
  for (const url of ['expect.html', '127.0.0.1', '#top', 'EXPECT.HTML', 'next=/dashboard', '?next=', 'q=hello world', 'q=hello%20world', '&q=']) {
    assert.match(await check({ url }), /Expect (ok|not proven): the address (has|had) /, url);
  }
  const bad = await fails(A.call('computer', { action: 'wait', duration: 0.1, expect: { url: 'dashboard' } }));
  assert.match(bad, /^Waited\.\nExpect failed after 3 s \(the action above was done\): the address is "http:\/\/127\.0\.0\.1:\d+\/expect\.html\?next=\/dashboard&q=hello%20world#top", which has no "dashboard" \(it is in the query string only: words with \?, = or & are looked for there\)\./);
  assert.match(await fails(A.call('computer', { action: 'wait', duration: 0.1, expect: { url: 'world' } })), /which has no "world" \(it is in the query string only/, 'a word of a parameter value');
  assert.doesNotMatch(await fails(A.call('computer', { action: 'wait', duration: 0.1, expect: { url: 'nothing' } })), /query string/, 'and no hint when it is nowhere');
});

test('form_input and navigate take an expect like every action; the expect of a batch and the expect of its last item are both checked', async () => {
  const at = await load();
  const set = text(await A.call('form_input', { ref: at(/spinbutton "Term"/), value: '7', expect: { ref: at(/spinbutton "Term"/), value: '7' } }));
  assert.equal(set, 'spinbutton "Term": value set\nExpect ok: spinbutton "Term" shows "7".');
  assert.match(text(await A.call('navigate', { url: `${base}/form.html`, expect: { text: 'Create account' } })).split('\n\n')[0], /^Navigated\. .*\nExpect ok: text "Create account"/);
  assert.match(await fails(A.call('navigate', { url: `${base}/form.html`, expect: { text: 'Nothing like this' } })), /^Navigated\. .*\nExpect failed after 3 s \(the action above was done\): text "Nothing like this" is not on the page/);
  const at2 = await load();
  const calc = { tool: 'computer', args: { action: 'left_click', ref: at2(/button "Calculate"/) }, expect: { text: 'Payment every month' } };
  const both = text(await A.call('browser_batch', { actions: [calc], expect: { text: 'Payment' } }));
  assert.match(both.split('\n\n')[0], /^1\. computer left_click: Clicked button "Calculate"\.\n {3}Expect ok: text "Payment every month" \(the page says "Payment every month: \$598\.36"\)\.\n {3}Expect ok: text "Payment" /, 'both');
  const at3 = await load();
  const out = text(await A.call('browser_batch', { actions: [{ ...calc, args: { action: 'left_click', ref: at3(/button "Calculate"/) } }], expect: { text: 'Definitely not on this page' } }));
  assert.match(out.split('\n\n')[0], /\n {3}Expect ok: text "Payment every month" .*\n {3}Expect failed after 3 s \(the action above was done\): text "Definitely not on this page" is not on the page/s, 'the one of the batch is not dropped because its item has its own');
});

test('expect on a password field says only that it is filled or empty: a wrong guess is not told apart from a right one', async () => {
  const at = await load();
  const pw = at(/textbox "Password"/);
  const set = text(await A.call('form_input', { ref: pw, value: 'correct horse', expect: { ref: pw, value: 'a guess' } }));
  assert.equal(set, 'textbox "Password": value set\nExpect ok: textbox "Password" shows "filled".');
  assert.doesNotMatch(set, /correct horse|guess"\)/);
  const bad = await fails(A.call('computer', { action: 'wait', duration: 0.1, expect: { ref: pw, value: '' } }));
  assert.match(bad, /^Waited\.\nExpect failed after 3 s \(the action above was done\): textbox "Password" shows "filled", not ""\./);
  assert.doesNotMatch(bad, /correct horse/);
});

test('expect waits for a page that answers late, and gives up after about 3 s', async () => {
  const at = await load();
  const t0 = Date.now();
  const slow = text(await A.call('computer', { action: 'left_click', ref: at(/button "Slow calculate"/), expect: { text: '(slow)' } }));
  const waited = Date.now() - t0;
  assert.match(slow, /\nExpect ok: text "\(slow\)" \(the page says "Payment every month: \$598\.36 \(slow\)"\)\./);
  assert.ok(waited >= 1400 && waited < 3500, `waited ${waited} ms for a page that answers in 1.5 s`);
  const t1 = Date.now();
  await fails(A.call('computer', { action: 'wait', duration: 0.1, expect: { text: 'Never on this page' } }));
  const gave = Date.now() - t1;
  assert.ok(gave >= 2900 && gave < 6000, `gave up after ${gave} ms`);
});
