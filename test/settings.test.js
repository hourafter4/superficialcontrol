import os from 'node:os';
// Side panel settings and keyboard access: Escape, the address check on Connect, Saved feedback, key reveal, view tabs, reduced motion.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SC_HOME = `${os.tmpdir()}/sc-settings`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch, EXT_ID } = await import('./launch.js');
const { serve } = await import('./server.js');
const { mockLLM } = await import('./mockllm.js');

const SEED = { provider: 'openai', baseUrl: 'http://127.0.0.1:9/v1', apiKey: 'sk-saved', model: 'saved-model', animate: 'smooth', permMode: 'ask' };
const BASE_ERROR = 'Base URL must start with http:// or https://';

let ctx, sw, srv, base, llm;
before(async () => {
  ({ srv, base } = await serve());
  llm = await mockLLM({ msPerChunk: 300, chunk: 1 });       // slow on purpose: a run that stays active for a few seconds
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/settings' }));
});
after(async () => { await ctx?.close(); srv?.close(); llm?.srv.close(); });

// A fresh panel page on the Agents view with exactly `seed` saved.
async function openPanel(t, seed = SEED, query = '') {
  await sw.evaluate(s => chrome.storage.local.clear().then(() => chrome.storage.local.set(s)), seed);
  const page = await ctx.newPage();
  t.after(() => page.close());
  await page.addInitScript(() => { try { localStorage.removeItem('view'); } catch { /* none */ } });
  await page.goto(`chrome-extension://${EXT_ID}/sidepanel.html${query}`);
  await page.waitForFunction(() => document.getElementById('modelTag').textContent !== '');   // settings loaded
  return page;
}
// The raw fields (Provider, Base URL, API key, Model) are on the Other card: Change, then Other. With nothing connected the grid is showing already.
async function openOther(page) {
  if (await page.locator('#change').isVisible()) await page.click('#change');
  await page.click('#picks [data-provider=other]');
}
const stored = () => sw.evaluate(keys => chrome.storage.local.get(keys), Object.keys(SEED));
const active = page => page.evaluate(() => document.activeElement.id);
const values = page => page.evaluate(() => Object.fromEntries(['provider', 'baseUrl', 'apiKey', 'model', 'animate', 'permMode'].map(id => [id, document.getElementById(id).value])));

test('Escape closes settings without saving, puts the saved values back and returns focus to the gear', async t => {
  const page = await openPanel(t);
  const gear = page.locator('#gear');
  assert.equal(await gear.getAttribute('aria-controls'), 'settings');
  assert.equal(await gear.getAttribute('aria-expanded'), 'false');

  await gear.click();
  assert.equal(await gear.getAttribute('aria-expanded'), 'true');
  await openOther(page);
  assert.deepEqual(await values(page), SEED, 'the fields start from what is saved');
  await page.selectOption('#provider', 'anthropic');
  await page.fill('#baseUrl', 'https://typed.example');
  await page.fill('#apiKey', 'sk-typed');
  await page.fill('#model', 'typed-model');
  await page.selectOption('#animate', 'off');
  await page.selectOption('#permMode', 'act');
  await page.keyboard.press('Escape');                       // focus is somewhere inside settings

  assert.equal(await page.locator('#settings').isVisible(), false);
  assert.equal(await gear.getAttribute('aria-expanded'), 'false');
  assert.equal(await active(page), 'gear');
  assert.equal(await page.evaluate(() => document.activeElement.matches(':focus-visible')), true, 'a keyboard user sees the ring on the gear');
  assert.deepEqual(await stored(), SEED, 'nothing was saved');
  await gear.click();
  assert.deepEqual(await values(page), SEED, 'closing without saving put the saved values back');
  assert.equal(await page.getAttribute('#baseUrl', 'placeholder'), 'https://openrouter.ai/api/v1', 'the provider hint follows the restored provider');

  // The gear itself closes and restores too.
  await openOther(page);
  await page.fill('#model', 'typed-again');
  await gear.click();
  assert.equal(await gear.getAttribute('aria-expanded'), 'false');
  await gear.click();
  assert.equal(await page.inputValue('#model'), 'saved-model');

  // Escape from outside settings (focus in the Ask box) closes them too, and does nothing once they are closed.
  await page.click('#viewAsk');
  await page.focus('#task');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#settings').isVisible(), false);
  assert.equal(await active(page), 'gear');
  await page.focus('#task');
  await page.keyboard.press('Escape');
  assert.equal(await active(page), 'task', 'with settings closed Escape leaves focus where it is');
});

test('every way of opening settings keeps the gear in step, and Escape closes them all', async t => {
  const page = await openPanel(t, { ...SEED, model: '' });
  await page.click('#viewAsk');
  await page.click('#addModel');                              // "Add a model key"
  assert.equal(await page.getAttribute('#gear', 'aria-expanded'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.provider), 'openrouter', 'the first provider is ready');
  await page.keyboard.press('Escape');
  assert.equal(await page.getAttribute('#gear', 'aria-expanded'), 'false');
  assert.equal(await active(page), 'gear');

  await page.fill('#task', 'anything');                       // Run without a model opens settings
  await page.click('#go');
  assert.equal(await page.locator('#settings').isVisible(), true);
  assert.equal(await page.getAttribute('#gear', 'aria-expanded'), 'true');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#settings').isVisible(), false);
  assert.equal(await page.getAttribute('#gear', 'aria-expanded'), 'false');
});

test('Escape leaves settings open while a run is active', async t => {
  const target = await ctx.newPage();
  t.after(() => target.close());
  await target.goto(`${base}/list.html`);
  const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, `${base}/list.html`);
  const page = await openPanel(t, { ...SEED, baseUrl: llm.base, model: 'mock-agent', permMode: 'act' }, `?tab=${tabId}`);
  await page.click('#viewAsk');
  await page.fill('#task', 'What is on this page?');
  await page.click('#go');
  await page.locator('#stop').waitFor({ timeout: 10000 });    // the run is under way
  await page.click('#gear');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#settings').isVisible(), true, 'Escape belongs to the run while one is active');
  assert.equal(await page.getAttribute('#gear', 'aria-expanded'), 'true');

  await page.locator('#go').waitFor({ timeout: 40000 });      // the run is over (finished or stopped)
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#settings').isVisible(), false, 'with no run, Escape closes settings');
});

// The Ask view stops a run on Escape and settings close on Escape: with both in play, a run comes first and gets the key alone.
test('Escape during a run with settings open stops the run and leaves settings open, the next Escape closes them', async t => {
  const target = await ctx.newPage();
  t.after(() => target.close());
  await target.goto(`${base}/list.html`);
  const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, `${base}/list.html`);
  const page = await openPanel(t, { ...SEED, baseUrl: llm.base, model: 'mock-agent', permMode: 'act' }, `?tab=${tabId}`);
  await page.click('#viewAsk');
  await page.fill('#task', 'What is on this page?');
  await page.click('#go');
  await page.locator('#stop').waitFor({ timeout: 10000 });
  await page.click('#gear');
  await openOther(page);
  await page.fill('#model', 'edited-while-running');          // an unsaved edit, and focus inside settings
  await page.keyboard.press('Escape');

  await page.locator('.stopped').waitFor({ timeout: 15000 });
  assert.equal(await page.innerText('.stopped'), 'Stopped.');
  assert.equal(await page.locator('.error').count(), 0, 'a stop is not an error');
  assert.equal(await page.locator('#settings').isVisible(), true, 'that Escape went to the run alone');
  assert.equal(await page.getAttribute('#gear', 'aria-expanded'), 'true');
  assert.equal(await page.inputValue('#model'), 'edited-while-running', 'and settings were not touched');
  assert.equal(await page.locator('.answer').count(), 0, 'the run was cut short, not finished');
  await page.locator('#go').waitFor({ timeout: 10000 });

  await page.keyboard.press('Escape');                        // nothing runs now: the key closes settings
  assert.equal(await page.locator('#settings').isVisible(), false);
  assert.equal(await page.getAttribute('#gear', 'aria-expanded'), 'false');
  await page.click('#gear');
  assert.equal(await page.inputValue('#model'), 'mock-agent', 'closing put the saved value back');
});

test('Connect refuses a Base URL that is not http(s), under the field, and saves nothing', async t => {
  const page = await openPanel(t);
  await page.click('#gear');
  await openOther(page);
  const err = page.locator('#baseErr');
  assert.equal(await err.isVisible(), false, 'no error until Save is pressed');
  assert.equal(await page.getAttribute('#baseUrl', 'aria-invalid'), null);

  for (const bad of ['localhost:11434/v1', 'ftp://example.com/v1', 'javascript:alert(1)', 'not a url', 'http://']) {
    await page.fill('#model', 'edited-model');
    await page.fill('#baseUrl', bad);
    await page.click('#connectModel');
    assert.equal(await err.isVisible(), true, `error for ${bad}`);
    assert.equal(await err.innerText(), BASE_ERROR);
    assert.equal(await page.locator('#settings').isVisible(), true, 'settings stay open');
    assert.equal(await page.getAttribute('#baseUrl', 'aria-invalid'), 'true');
    assert.equal(await page.getAttribute('#baseUrl', 'aria-describedby'), 'baseErr');
    assert.equal(await active(page), 'baseUrl', 'focus goes to the field to fix');
    assert.equal(await page.innerText('#connectModel'), 'Connect', 'nothing was tried');
    assert.deepEqual(await stored(), SEED, `nothing saved for ${bad}`);
  }
  const field = await page.locator('#baseUrl').boundingBox();
  const msg = await err.boundingBox();
  assert.ok(msg.y >= field.y + field.height - 1 && msg.y - (field.y + field.height) < 24, 'the message sits right under the Base URL field');

  await page.fill('#baseUrl', 'http://127.0.0.1:9/v2');       // editing clears the message
  assert.equal(await err.isVisible(), false);
  assert.equal(await page.getAttribute('#baseUrl', 'aria-invalid'), null);
  assert.equal(await page.getAttribute('#baseUrl', 'aria-describedby'), null);

  // The error does not outlive the settings: close with a bad value, reopen, no message.
  await page.fill('#baseUrl', 'nope');
  await page.click('#connectModel');
  assert.equal(await err.isVisible(), true);
  await page.keyboard.press('Escape');
  await page.click('#gear');
  assert.equal(await err.isVisible(), false);
  assert.equal(await page.inputValue('#baseUrl'), SEED.baseUrl);
});

// Click Save inside the page and record how the button reads and when settings close, so the ~1 s is measured without
// round trips to the test process.
const saveAndWatch = page => page.evaluate(() => new Promise(resolve => {
  const save = document.getElementById('save'), settings = document.getElementById('settings');
  const t0 = performance.now(), labels = [];
  new MutationObserver(() => { const label = save.textContent; if (labels.at(-1)?.label !== label) labels.push({ label, at: performance.now() - t0 }); })
    .observe(save, { childList: true, characterData: true, subtree: true });
  new MutationObserver(() => { if (settings.hidden) resolve({ labels, closedAt: performance.now() - t0 }); })
    .observe(settings, { attributes: true, attributeFilter: ['hidden'] });
  save.click();
}));

test('a good Save reads Saved for about a second, then settings close', async t => {
  const page = await openPanel(t);
  await page.click('#gear');
  await page.selectOption('#animate', 'off');
  await page.selectOption('#permMode', 'act');
  const { labels, closedAt } = await saveAndWatch(page);
  const saved = labels.find(l => l.label === 'Saved');
  assert.ok(saved, `the button said Saved: ${JSON.stringify(labels)}`);
  assert.ok(closedAt - saved.at >= 900 && closedAt - saved.at < 2500, `Saved lasted ${Math.round(closedAt - saved.at)} ms`);
  assert.equal(await page.getAttribute('#gear', 'aria-expanded'), 'false');
  assert.equal(await active(page), 'gear', 'focus was in settings (the Save button), so it goes back to the gear');
  assert.equal(await page.innerText('#save'), 'Save', 'the label is back for next time');
  const s = await stored();
  assert.equal(s.animate, false);
  assert.equal(s.permMode, 'act');
  assert.deepEqual({ ...s, animate: SEED.animate, permMode: SEED.permMode }, SEED, 'the model is not touched: it has its own Connect');
  await page.click('#gear');
  assert.equal(await page.inputValue('#animate'), 'off');
  assert.equal(await page.inputValue('#permMode'), 'act');
});

test('Connect: the address check is not case sensitive, and what is saved is what was typed', async t => {
  const page = await openPanel(t);
  await page.click('#gear');
  await openOther(page);
  const typed = `${base.replace('http:', 'HTTP:')}/llm/v1`;       // HTTP://127.0.0.1:port/llm/v1
  await page.fill('#baseUrl', typed);
  await page.fill('#apiKey', 'good-key');
  await page.fill('#model', 'new-model');
  await page.click('#connectModel');
  await page.locator('#current').waitFor();
  const s = await stored();
  assert.equal(s.baseUrl, typed);
  assert.equal(s.model, 'new-model');
  assert.equal(s.apiKey, 'good-key');
  assert.equal(s.animate, SEED.animate, 'the rest of settings is left to Save');
  assert.equal(await page.innerText('#currentText'), 'Other\nnew-model');
});

test('editing while Saved is showing keeps settings open; Escape closes at once and resets the button', async t => {
  const page = await openPanel(t);
  await page.click('#gear');
  const kept = await page.evaluate(() => new Promise(resolve => {
    const save = document.getElementById('save'), animate = document.getElementById('animate');
    save.click();
    const wait = setInterval(() => {
      if (save.textContent !== 'Saved') return;
      clearInterval(wait);
      animate.value = 'off';
      animate.dispatchEvent(new Event('input', { bubbles: true }));
      setTimeout(() => resolve({ hidden: document.getElementById('settings').hidden, label: save.textContent, animate: animate.value }), 1500);
    }, 5);
  }));
  assert.deepEqual(kept, { hidden: false, label: 'Save', animate: 'off' });

  const escaped = await page.evaluate(() => new Promise(resolve => {
    const save = document.getElementById('save');
    save.click();
    const wait = setInterval(() => {
      if (save.textContent !== 'Saved') return;
      clearInterval(wait);
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      setTimeout(() => resolve({ hidden: document.getElementById('settings').hidden, label: save.textContent, focus: document.activeElement.id }), 50);
    }, 5);
  }));
  assert.deepEqual(escaped, { hidden: true, label: 'Save', focus: 'gear' });
  await page.click('#gear');
  assert.equal(await page.inputValue('#animate'), 'off', 'that Save wrote the edited value');
});

test('saving twice in a row arms one auto-close, so settings reopened afterwards stay open', async t => {
  const page = await openPanel(t);
  await page.click('#gear');
  const stayed = await page.evaluate(() => new Promise(resolve => {
    const save = document.getElementById('save'), settings = document.getElementById('settings');
    save.click(); save.click();                                 // a double click: two saves are in flight
    const wait = setInterval(() => {
      if (save.textContent !== 'Saved') return;
      clearInterval(wait);
      setTimeout(() => {                                        // both saves are done by now
        document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        setTimeout(() => {
          document.getElementById('gear').click();              // reopened inside the first Save's second
          setTimeout(() => resolve(!settings.hidden), 1300);    // past the moment the first Save would have closed them
        }, 50);
      }, 300);
    }, 5);
  }));
  assert.equal(stayed, true, 'a leftover timer from the first Save closed the settings that were opened afterwards');
});

test('the API key field has a Show/Hide toggle', async t => {
  const page = await openPanel(t);
  await page.click('#gear');
  await openOther(page);
  const key = page.locator('#apiKey'), toggle = page.locator('#reveal');
  // The visible word and the accessible name change together, and the name alone carries the state: no aria-pressed on top.
  const expectKey = async (shown, why) => {
    const [word, name] = shown ? ['Hide', 'Hide API key'] : ['Show', 'Show API key'];
    assert.equal(await key.getAttribute('type'), shown ? 'text' : 'password', why);
    assert.equal(await toggle.innerText(), word, why);
    assert.equal(await toggle.getAttribute('aria-label'), name, why);
    assert.equal(await toggle.getAttribute('aria-pressed'), null, `${why}: no aria-pressed`);
    assert.equal(await page.getByRole('button', { name, exact: true }).count(), 1, `${why}: the browser names the button "${name}"`);
  };
  assert.equal(await page.getByLabel('API key', { exact: true }).getAttribute('id'), 'apiKey', 'the label still names the field');
  await expectKey(false, 'starts hidden');

  await toggle.click();
  await expectKey(true, 'after a click');
  assert.equal(await key.inputValue(), 'sk-saved');

  await toggle.focus();                                       // and from the keyboard
  await page.keyboard.press('Space');
  await expectKey(false, 'after Space');

  await toggle.click();                                       // a revealed key does not stay revealed once settings close
  await page.keyboard.press('Escape');
  await page.click('#gear');
  await openOther(page);
  await expectKey(false, 'after settings were closed and reopened');
});

test('Left and Right arrows move between the Agents, Ask and Log views', async t => {
  const page = await openPanel(t);
  for (const [tab, view] of [['viewAgents', 'agents'], ['viewAsk', 'log'], ['viewLog', 'actionLog']]) {
    assert.equal(await page.getAttribute(`#${tab}`, 'aria-controls'), view);
    assert.equal(await page.getAttribute(`#${view}`, 'role'), 'tabpanel');
    assert.equal(await page.getAttribute(`#${view}`, 'aria-labelledby'), tab);
  }
  const state = () => page.evaluate(() => ({
    selected: ['viewAgents', 'viewAsk', 'viewLog'].filter(id => document.getElementById(id).getAttribute('aria-selected') === 'true'),
    tabindex: ['viewAgents', 'viewAsk', 'viewLog'].map(id => document.getElementById(id).getAttribute('tabindex')),
    shown: ['agents', 'log', 'ask', 'actionLog'].filter(id => !document.getElementById(id).hidden),
    focus: document.activeElement.id,
  }));
  assert.deepEqual(await state(), { selected: ['viewAgents'], tabindex: ['0', '-1', '-1'], shown: ['agents'], focus: '' });

  await page.focus('#gear');                                  // roving tabindex for real: Tab lands on the selected tab and skips the others
  await page.keyboard.press('Tab');
  assert.equal(await active(page), 'viewAgents');
  await page.keyboard.press('Tab');
  assert.notEqual(await active(page), 'viewAsk');

  await page.focus('#viewAgents');
  await page.keyboard.press('ArrowRight');
  assert.deepEqual(await state(), { selected: ['viewAsk'], tabindex: ['-1', '0', '-1'], shown: ['log', 'ask'], focus: 'viewAsk' });
  await page.keyboard.press('ArrowRight');
  assert.deepEqual(await state(), { selected: ['viewLog'], tabindex: ['-1', '-1', '0'], shown: ['actionLog'], focus: 'viewLog' });
  await page.keyboard.press('ArrowRight');                    // wraps around
  assert.deepEqual(await state(), { selected: ['viewAgents'], tabindex: ['0', '-1', '-1'], shown: ['agents'], focus: 'viewAgents' });
  await page.keyboard.press('ArrowLeft');
  assert.deepEqual(await state(), { selected: ['viewLog'], tabindex: ['-1', '-1', '0'], shown: ['actionLog'], focus: 'viewLog' });
  await page.keyboard.press('ArrowLeft');
  assert.deepEqual(await state(), { selected: ['viewAsk'], tabindex: ['-1', '0', '-1'], shown: ['log', 'ask'], focus: 'viewAsk' });
  await page.keyboard.press('ArrowDown');                     // only Left and Right do anything
  await page.keyboard.press('Home');
  assert.deepEqual(await state(), { selected: ['viewAsk'], tabindex: ['-1', '0', '-1'], shown: ['log', 'ask'], focus: 'viewAsk' });
  await page.keyboard.press('ArrowLeft');
  assert.deepEqual(await state(), { selected: ['viewAgents'], tabindex: ['0', '-1', '-1'], shown: ['agents'], focus: 'viewAgents' });

  // The choice is remembered like a click would be, and a click keeps the roving tabindex right.
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(() => localStorage.getItem('view')), 'ask');
  await page.click('#viewLog');
  assert.equal(await page.evaluate(() => localStorage.getItem('view')), 'log');
  await page.click('#viewAgents');
  assert.deepEqual((await state()).tabindex, ['0', '-1', '-1']);
});

// role=tabpanel on a <main> replaces its landmark role, which would leave the panel with no main landmark at all.
// Read from Chromium's own accessibility tree: <main> is display:contents (so the panels stay children of the body),
// and what matters is that it is still exposed.
test('the panel keeps one main landmark, holding whichever tab panel is showing', async t => {
  const page = await openPanel(t);
  const cdp = await ctx.newCDPSession(page);
  for (const view of ['viewAgents', 'viewAsk', 'viewAgents']) {
    await page.click(`#${view}`);
    const nodes = (await cdp.send('Accessibility.getFullAXTree')).nodes.filter(n => !n.ignored);
    const byId = new Map(nodes.map(n => [n.nodeId, n]));
    const mains = nodes.filter(n => n.role.value === 'main');
    const panels = nodes.filter(n => n.role.value === 'tabpanel');
    assert.equal(mains.length, 1, `one main landmark on ${view}`);
    assert.equal(panels.length, 1, 'the panel that is showing is exposed as a tab panel');
    let inside = false;
    for (let p = byId.get(panels[0].parentId); p; p = byId.get(p.parentId)) inside ||= p === mains[0];
    assert.ok(inside, 'and it sits inside the landmark');
  }
  assert.deepEqual(await page.evaluate(() => ['agents', 'log'].map(id => document.getElementById(id).tagName)), ['DIV', 'DIV'], 'the tab panels are not <main> themselves');
});

test('prefers-reduced-motion: no rise, open, pulse or spin animation, no transform transitions, spinner is a still ring', async t => {
  const page = await openPanel(t);
  await page.click('#gear');
  const probe = () => page.evaluate(() => {
    document.body.insertAdjacentHTML('beforeend',
      '<div id="probe"><div class="msg user">a</div><div class="step">b</div><div class="answer">c</div>'
      + '<div class="act run"><span class="st"></span></div><div class="sess"><span class="ico spin"></span></div></div>');
    const cs = sel => getComputedStyle(document.querySelector(sel));
    const out = {
      open: cs('#settings').animationName,
      rise: ['.msg.user', '.step', '.answer'].map(s => cs(`#probe ${s}`).animationName),
      pulse: cs('#probe .act.run .st').animationName,
      spin: cs('#probe .ico.spin').animationName,
      ring: [cs('#probe .ico.spin').borderTopWidth, cs('#probe .ico.spin').borderTopLeftRadius],
      transition: cs('#save').transitionProperty,
    };
    document.getElementById('probe').remove();
    return out;
  });

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const normal = await probe();
  assert.equal(normal.open, 'open');
  assert.deepEqual(normal.rise, ['rise', 'rise', 'rise']);
  assert.equal(normal.pulse, 'pulse');
  assert.equal(normal.spin, 'spin');
  assert.match(normal.transition, /transform/);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  const still = await probe();
  assert.equal(still.open, 'none');
  assert.deepEqual(still.rise, ['none', 'none', 'none']);
  assert.equal(still.pulse, 'none');
  assert.equal(still.spin, 'none');
  assert.deepEqual(still.ring, ['2px', '50%'], 'the spinner is still a ring, it just does not turn');
  assert.doesNotMatch(still.transition, /transform|all/);
  await page.hover('#save');
  assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('save')).transform), 'none', 'no hover lift either');
});

// ---------- one panel per window ----------
const all = () => sw.evaluate(() => chrome.storage.local.get(null));
// A second panel on what is stored, as another window has.
async function otherPanel(t) {
  const page = await ctx.newPage();
  t.after(() => page.close());
  await page.goto(`chrome-extension://${EXT_ID}/sidepanel.html`);
  await page.waitForFunction(() => document.getElementById('modelTag').textContent !== '');
  return page;
}
const save = async page => {
  await page.click('#save');
  await page.waitForFunction(() => document.getElementById('save').textContent === 'Saved');
  await page.locator('#settings').waitFor({ state: 'hidden' });
};
const settles = (page, id, value) => page.waitForFunction(([i, v]) => document.getElementById(i).value === v, [id, value], { timeout: 3000 });

test('Save writes only the settings changed in this panel', async t => {
  const page = await openPanel(t);
  await page.click('#gear');
  await page.selectOption('#animate', 'off');
  await save(page);
  const s = await all();
  assert.deepEqual([s.animate, s.permMode, 'confirmActions' in s, 'askWait' in s], [false, 'ask', false, false], 'what was not touched is not written');
});

test('a panel follows what another window saves, but not over an edit of its own', async t => {
  const a = await openPanel(t);
  const b = await otherPanel(t);
  await a.click('#gear');
  await a.selectOption('#animate', 'off');                       // edited here, not saved
  await b.click('#gear');
  await b.selectOption('#animate', 'fast');
  await b.selectOption('#permMode', 'sensitive');
  await b.selectOption('#confirmActions', 'all');
  await b.selectOption('#askWait', '30');
  await save(b);
  await settles(a, 'permMode', 'sensitive');
  assert.deepEqual(await a.evaluate(() => ['animate', 'confirmActions', 'askWait'].map(id => document.getElementById(id).value)), ['off', 'all', '30']);
  await save(a);
  const s = await all();
  assert.deepEqual([s.animate, s.permMode, s.confirmActions, s.askWait], [false, 'sensitive', 'all', 30]);
  await b.click('#gear');
  assert.equal(await b.inputValue('#animate'), 'off', 'and with its settings closed a panel follows too');
});

test('Disconnect in one panel takes the model and the key out of the others', async t => {
  const a = await openPanel(t);
  const b = await otherPanel(t);
  const c = await otherPanel(t);
  await c.click('#gear');
  await openOther(c);                                            // the connected provider's card, key and model filled in
  assert.equal(await c.inputValue('#apiKey'), 'sk-saved');
  await b.click('#gear');
  await b.click('#disconnect');
  for (const page of [a, c]) {
    await settles(page, 'apiKey', '');
    assert.equal(await page.textContent('#modelTag'), 'No model set');
    assert.notEqual(await page.inputValue('#model'), 'saved-model');
  }
  await a.click('#gear');
  assert.equal(await a.locator('#current').isVisible(), false);
  assert.equal(await a.locator('#picks').isVisible(), true);
});

test('a card being filled in keeps what was typed, and is never given the key of a model another window connects', async t => {
  const a = await openPanel(t);
  const b = await otherPanel(t);
  await a.click('#gear');
  await openOther(a);
  await a.fill('#model', 'typed-model');
  await b.evaluate(() => chrome.storage.local.set({ provider: 'anthropic', baseUrl: 'https://api.anthropic.com', apiKey: 'sk-ant-other', model: 'claude-other', preset: 'claude' }));
  await a.waitForFunction(() => document.getElementById('modelTag').textContent === 'claude-other', null, { timeout: 3000 });
  assert.deepEqual(await a.evaluate(() => ['provider', 'baseUrl', 'apiKey', 'model'].map(id => document.getElementById(id).value)), ['openai', SEED.baseUrl, 'sk-saved', 'typed-model']);
  assert.equal(await a.locator('#card').isVisible(), true);
});
