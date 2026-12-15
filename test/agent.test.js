// Unit tests for the command language and the streaming agent loop (no browser).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLine, lineSplitter, runAgent, observePage, describe, refNames } from '../extension/agent.js';

test('parses each command', () => {
  assert.deepEqual(parseLine('N example.com').args, { url: 'example.com' });
  assert.deepEqual(parseLine('C ref_3').args, { action: 'left_click', ref: 'ref_3' });
  assert.deepEqual(parseLine('C 120 340').args, { action: 'left_click', coordinate: [120, 340] });
  assert.deepEqual(parseLine('T ref_5 Ada Lovelace').args, { action: 'type', ref: 'ref_5', text: 'Ada Lovelace', clear: true });
  assert.deepEqual(parseLine('T ref_5 "quoted text"').args.text, 'quoted text');
  assert.deepEqual(parseLine('S ref_6 Pro').args, { ref: 'ref_6', value: 'Pro' });
  assert.deepEqual(parseLine('S ref_7 true').args, { ref: 'ref_7', value: true });
  assert.deepEqual(parseLine('K ctrl+a Backspace').args, { action: 'key', text: 'ctrl+a Backspace' });
  assert.equal(parseLine('D').args.scroll_direction, 'down');
  assert.equal(parseLine('R').read, true);
  assert.equal(parseLine('G').tool, 'get_page_text');
  assert.equal(parseLine('A price is $35.00\\nin stock').answer, 'price is $35.00\nin stock');
  assert.equal(parseLine('- C ref_1').args.ref, 'ref_1');        // tolerates list bullets
  assert.equal(parseLine('```'), null);
  assert.equal(parseLine('<<END>>'), null);
  assert.match(parseLine('Z ref_1').error, /unknown command/);
});

test('the log says what a command did, in the words of the page listing', () => {
  const names = refNames('textbox "Name" [ref_2]\n  combobox "Plan" [ref_4] value="Free"\ncheckbox "Send me news" [ref_5]\nbutton "Create \\"it\\"" [ref_6]\nlink [ref_7]');
  assert.deepEqual(names.get('ref_6'), { role: 'button', name: 'Create "it"' });
  for (const [line, said] of [
    ['T ref_2 Ada Lovelace', 'Typed “Ada Lovelace” into Name'],
    ['T ref_2', 'Cleared Name'],
    ['S ref_4 Team', 'Chose “Team” in Plan'],
    ['S ref_5 true', 'Checked “Send me news”'],
    ['S ref_5 false', 'Unchecked “Send me news”'],
    ['C ref_6', 'Clicked “Create "it"”'],
    ['C ref_7', 'Clicked an element'],
    ['C 10 20', 'Clicked at 10, 20'],
    ['T ref_9 hi', 'Typed “hi”'],
    ['K Enter', 'Pressed Enter'],
    ['D', 'Scrolled down'],
    ['G', 'Read the page text'],
    ['R', 'Looked at the page again'],
    ['N back', 'Went back'],
    ['N https://en.wikipedia.org/wiki/Web_browser', 'Opened en.wikipedia.org/wiki/Web_browser'],
    ['N example.com', 'Opened example.com'],
    ['Z ref_1', 'Z ref_1'],                                   // not a command: shown as written
  ]) assert.equal(describe(line, names), said, line);
  assert.equal(describe('T ref_2 ' + 'x'.repeat(80), names), `Typed “${'x'.repeat(39)}…” into Name`, 'long text is cut');
});

test('splitter emits complete lines across chunk boundaries', () => {
  const got = [];
  const s = lineSplitter(l => got.push(l));
  for (const c of ['N exa', 'mple.com\nC re', 'f_1\nT ref_2 hi']) s.push(c);
  assert.deepEqual(got, ['N example.com', 'C ref_1']);
  s.end();
  assert.deepEqual(got, ['N example.com', 'C ref_1', 'T ref_2 hi']);
});

// A fake model that streams scripted replies slowly, one char at a time.
function fakeModel(replies, msPerChunk = 5) {
  let i = 0;
  return async function* (cfg, system, messages, signal) {
    const text = replies[i++];
    for (const ch of text) {
      if (signal.aborted) throw new Error('aborted');
      await new Promise(r => setTimeout(r, msPerChunk));
      yield ch;
    }
  };
}

test('commands run while the model is still streaming', async () => {
  const log = [];
  const t0 = Date.now();
  let streamEnd = 0;
  const reply = 'C ref_1\nT ref_2 hello\nC ref_3\n' + 'x'.repeat(0) + 'R\n<<END>>';
  const res = await runAgent({
    task: 't', cfg: {},
    stream: async function* (...a) {
      const first = !streamEnd;
      for await (const c of fakeModel([first ? reply : 'A done\n<<END>>'], 10)(...a)) yield c;
      if (first) streamEnd = Date.now() - t0;
    },
    exec: async (tool, args) => { log.push({ at: Date.now() - t0, tool, args }); return 'ok'; },
    observe: async () => 'page',
  });
  assert.equal(res.answer, 'done');
  assert.equal(log.length, 3);
  // Measured against the real end of the first reply, so a slow machine stretches both sides equally.
  assert.ok(log[0].at < streamEnd * 0.5, `first action at ${log[0].at}ms; first reply finished at ${streamEnd}ms`);
});

test('a failing command skips the rest, aborts the stream and reports the error', async () => {
  const ran = [];
  let seen;
  const res = await runAgent({
    task: 't', cfg: {},
    stream: fakeModel(['C ref_1\nC ref_bad\nC ref_3\nC ref_4\n<<END>>', 'A recovered\n<<END>>'], 2),
    exec: async (tool, args) => {
      if (args.ref === 'ref_bad') throw new Error('ref_bad is stale or not found');
      ran.push(args.ref); return 'ok';
    },
    observe: async () => 'page',
    emit: e => { if (e.type === 'step' && e.step === 2) seen = true; },
  });
  assert.deepEqual(ran, ['ref_1']);
  assert.ok(seen);
  assert.equal(res.answer, 'recovered');
});

test('observation after a batch includes each result and the fresh page', async () => {
  let second;
  await runAgent({
    task: 't', cfg: {},
    stream: async function* (cfg, sys, messages) {
      if (messages.length === 1) { yield 'C ref_1\nK Enter\n<<END>>'; return; }
      second = messages.at(-1).content; yield 'A ok\n<<END>>';
    },
    exec: async (tool, args) => `did ${args.action}`,
    observe: async () => 'PAGE-LISTING',
  });
  assert.match(second, /C ref_1 -> did left_click/);
  assert.match(second, /K Enter -> did key/);
  assert.match(second, /Current page:\nPAGE-LISTING/);
});

test('stopping skips the commands that have not started yet; the one in flight finishes', async () => {
  const ctl = new AbortController();
  const ran = [], results = [];
  const run = runAgent({
    task: 't', cfg: {}, signal: ctl.signal,
    stream: async function* () { yield 'C ref_1\nC ref_2\nC ref_3\n<<END>>'; },     // one chunk: all three are queued at once
    exec: async (tool, args) => {
      ran.push(args.ref);
      if (args.ref === 'ref_1') { ctl.abort(); await new Promise(r => setTimeout(r, 30)); }   // Stop is pressed while this one runs
      return 'ok';
    },
    observe: async () => 'page',
    emit: e => { if (e.type === 'result') results.push(e.line); },
  });
  await assert.rejects(run, /stopped/);
  assert.deepEqual(ran, ['ref_1']);
  assert.deepEqual(results, ['C ref_1'], 'the command that was already running reports its result');
});

// The panel tells the worker when a run is over, and the worker takes the overlay down: a run that has failed must not have a command still on its way to the page.
test('when the model\'s stream breaks, the command that is running finishes, what is queued behind it is not run, and only then does the run fail', async () => {
  const log = [];
  const run = runAgent({
    task: 't', cfg: {},
    stream: async function* () { yield 'C ref_1\nC ref_2\n'; await new Promise(r => setTimeout(r, 20)); throw new Error('the connection dropped'); },
    exec: async (tool, args) => { log.push(`start ${args.ref}`); await new Promise(r => setTimeout(r, 150)); log.push(`end ${args.ref}`); return 'ok'; },
    observe: async () => 'page',
  });
  await assert.rejects(run, /the connection dropped/);
  assert.deepEqual(log, ['start ref_1', 'end ref_1'], 'nothing is still running when the run has failed');
  await new Promise(r => setTimeout(r, 300));
  assert.deepEqual(log, ['start ref_1', 'end ref_1'], 'and the second command never started');
});

// A weak model costs a slow call for each reply: what it is told about the commands is about spending as few as it can.
test('the model is told to write several commands per reply, not to look again after an action, and to answer as soon as the task is done', async () => {
  let system;
  await runAgent({
    task: 't', cfg: {},
    stream: async function* (cfg, sys) { system = sys; yield 'A done\n<<END>>'; },
    exec: async () => 'ok', observe: async () => 'page',
  });
  assert.match(system, /Write every step you can already predict in ONE reply, several commands/);
  assert.match(system, /a reply with one command is a wasted call/);
  assert.match(system, /Don't use R or G to look again after an action/);
  assert.match(system, /Stop and answer as soon as the task is done, or the answer is already on the page you were shown/);
  assert.match(system, /Never put A in the same reply as an action: you have not seen what it did/, 'an answer is not given before its action has been seen to work');
  assert.ok(system.length < 2400, `the prompt is sent with every call: ${system.length} characters`);
});

// Its model sees only the latest listing and has no way to ask again, so the built-in agent is never told "unchanged".
test('the built-in agent always reads the whole page', async () => {
  const asked = [];
  await observePage(async (tool, args) => { asked.push([tool, args]); return tool === 'read_page' ? 'button "Go" [ref_1]' : ''; });
  assert.deepEqual(asked[0], ['read_page', { full: true }]);
});

test('a page that waits on a dialog is observed as the dialog, with nothing read after it', async () => {
  const asked = [];
  const line = 'dialog confirm "Remove Dana?" is open: computer {action:"key", text:"Enter"} accepts, "Escape" cancels';
  assert.equal(await observePage(async tool => { asked.push(tool); return line; }), line);
  assert.deepEqual(asked, ['read_page']);
});
