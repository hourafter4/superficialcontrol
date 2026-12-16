import os from 'node:os';
// download: the browser fetches a file for the agent (the user's sign-ins apply) and the reply is the absolute path it was saved at. A file is asked for by its address, by the click of a ref
// or by an id, and an action that starts one by itself says so in its result, with the id to wait on. What a download says when it is slow, fails or is flagged. The browser saves into a
// folder of the test's own (launch's `downloads`), never the user's.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

const SC_HOME = `${os.tmpdir()}/sc-download`;
const FILES = `${os.tmpdir()}/sc-download-files`;
fs.rmSync(SC_HOME, { recursive: true, force: true });
fs.rmSync(FILES, { recursive: true, force: true });
process.env.SC_HOME = SC_HOME;
const { launch } = await import('./launch.js');
const { serve } = await import('./server.js');
const { BrowserClient } = await import('../bridge/client.js');
const { downloadSays, downloadUrl, filenameProblem, humanSize, nameOf, related } = await import('../extension/downloads.js');

let ctx, sw, srv, base, A;
const text = c => c.filter(x => x.type === 'text').map(x => x.text).join('\n');
const fails = p => p.then(() => 'did not fail', e => e.message);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const files = () => fs.readdirSync(FILES, { recursive: true }).sort();
// "Downloaded report.csv (18 B, text/csv) to /abs/path/report.csv"
const saved = reply => {
  const m = /^Downloaded (.+) \(([^()]*)\) to (\/.+)$/.exec(reply);
  assert.ok(m, `not a finished download: ${reply}`);
  return { name: m[1], what: m[2], file: m[3] };
};
const inFolder = file => path.dirname(fs.realpathSync(file)) === fs.realpathSync(FILES);
// The ref of the control that a listing gives with these words in its line.
const refOf = (tree, words) => /\[(ref_\d+)\]/.exec(tree.split('\n').find(l => l.includes(words)) ?? '')?.[1];
const REPORT = 'name,qty\nwidget,3\n';
// What a call said, and the note of a download that it started: in its own result, or in the next one when the browser was slow to say that it had started (the note waits for it).
const told = async reply => /A download started/.test(reply) ? reply : `${reply}\n${text(await A.call('read_page', {}))}`;
// `sc <args>`, as a script or an agent without MCP runs it.
const cli = (...args) => new Promise((res, rej) => execFile(process.execPath, [path.join(import.meta.dirname, '../bridge/cli.js'), ...args],
  { env: { ...process.env, SC_HOME, SC_NAME: 'cli', SC_SESSION: 'cli-download' } }, (e, out, err) => e ? rej(new Error(err.trim() || e.message)) : res(out.trim())));

before(async () => {
  ({ srv, base } = await serve());
  ({ ctx, sw } = await launch({ scHome: SC_HOME, profile: '.profiles/download', downloads: FILES }));
  for (let i = 0; i < 50 && !(fs.existsSync(`${SC_HOME}/run`) && fs.readdirSync(`${SC_HOME}/run`).length); i++) await sleep(100);
  A = new BrowserClient('download');
});
after(async () => { A?.close(); await ctx?.close(); srv?.close(); });

test('an address is downloaded with the browser and the reply is the absolute path of the file, which holds what the server sent', async () => {
  const r = saved(text(await A.call('download', { url: `${base}/files/report.csv` })));
  assert.equal(r.name, 'report.csv');
  assert.equal(r.what, '18 B, text/csv');
  assert.ok(path.isAbsolute(r.file));
  assert.ok(inFolder(r.file), 'in the folder the browser saves downloads in');
  assert.equal(fs.readFileSync(r.file, 'utf8'), REPORT);
});

test('sc download <address> downloads from the command line, and sc download \'{...}\' takes any of the arguments', async () => {
  assert.equal(fs.readFileSync(saved(await cli('download', `${base}/files/report.csv`)).file, 'utf8'), REPORT);
  const named = saved(await cli('download', JSON.stringify({ url: `${base}/files/report.csv`, filename: 'cli/r.csv' })));
  assert.ok(named.file.endsWith('/cli/r.csv'), named.file);
  assert.equal(await cli('download', '{"id": 987654}').then(() => 'did not fail', e => e.message), 'error: download 987654 is not a download of this session');
});

test('the name is the one the server gives, and a file is never written over: the next one has a number', async () => {
  const first = saved(text(await A.call('download', { url: `${base}/files/invoice` })));
  assert.equal(first.name, 'invoice-007.pdf');
  assert.equal(first.what, '20 B, application/pdf');
  const again = saved(text(await A.call('download', { url: `${base}/files/invoice` })));
  assert.notEqual(again.file, first.file);
  assert.match(again.name, /^invoice-007 \(\d+\)\.pdf$/);
  assert.equal(fs.readFileSync(first.file, 'utf8'), '%PDF-1.4 invoice 007', 'the first is as it was');
  assert.equal(fs.readFileSync(again.file, 'utf8'), '%PDF-1.4 invoice 007');
});

test('a relative address is the session page\'s; without a page it is refused, and says what to do', async () => {
  await A.call('navigate', { url: `${base}/download.html` });
  for (const url of ['/files/report.csv', 'files/report.csv', `//${new URL(base).host}/files/report.csv`]) {
    const r = saved(text(await A.call('download', { url })));
    assert.equal(fs.readFileSync(r.file, 'utf8'), REPORT, url);
  }
  const B = new BrowserClient('no-page');
  try {
    assert.match(await fails(B.call('download', { url: '/files/report.csv' })), /^download cannot make an address of "\/files\/report\.csv": a relative one needs a page in this session to start from, so give the whole address/);
    assert.match(await fails(B.call('download', { url: `${base}/files/report.csv`, tabId: 12345 })), /^tab 12345 is not in this session; call tabs_context$/);
  } finally { B.close(); }
});

test('filename names the file inside the Downloads folder, subfolders included, and never over another', async () => {
  const r = saved(text(await A.call('download', { url: `${base}/files/report.csv`, filename: 'reports/q3.csv' })));
  assert.equal(r.name, 'q3.csv');
  assert.ok(r.file.endsWith('/reports/q3.csv'), r.file);
  assert.equal(path.dirname(path.dirname(fs.realpathSync(r.file))), fs.realpathSync(FILES));
  assert.equal(fs.readFileSync(r.file, 'utf8'), REPORT);
  const second = saved(text(await A.call('download', { url: `${base}/files/report.csv`, filename: 'reports/q3.csv' })));
  assert.match(second.file, /\/reports\/q3 \(\d+\)\.csv$/);
});

test('a filename that leaves the Downloads folder, or is not a name, is refused before anything is downloaded; so is filename without a url', async () => {
  const before = files();
  for (const filename of ['../x.csv', 'reports/../../x.csv', '/etc/x.csv', '~/x.csv', 'C:\\x.csv', '..\\x.csv', '', '  ', 'a\u0000b']) {
    const said = await fails(A.call('download', { url: `${base}/files/report.csv`, filename }));
    assert.match(said, /^download filename /, JSON.stringify(filename));
    assert.match(said, /e\.g\. \{filename: "reports\/q3\.csv"\}/, JSON.stringify(filename));
  }
  assert.match(await fails(A.call('download', { ref: 'ref_1', filename: 'x.csv' })), /^download takes filename only with url, e\.g\. /);
  assert.match(await fails(A.call('download', { id: 1, filename: 'x.csv' })), /^download takes filename only with url/);
  assert.deepEqual(files(), before, 'nothing was saved');
});

test('only http(s) and data: addresses are downloaded: not a file of this computer, not a browser page, not a script', async () => {
  const before = files();
  for (const [url, says] of [
    ['file:///etc/hosts', /^download takes an http\(s\) or data: address, not file:$/],
    ['ftp://example.com/a.zip', /not ftp:$/],
    ['javascript:alert(1)', /not javascript:$/],
    ['blob:http://127.0.0.1/abc', /not blob:$/],
    ['chrome://downloads', /browser and extension pages are off limits/],
    ['view-source:https://example.com', /^view-source: pages are off limits/],
    ['https://chromewebstore.google.com/detail/x', /Chrome Web Store is off limits/],
  ]) assert.match(await fails(A.call('download', { url })), says, url);
  assert.deepEqual(files(), before, 'nothing was saved');
});

test('a data: address is a file too', async () => {
  const r = saved(text(await A.call('download', { url: 'data:text/plain;base64,aGVsbG8=' })));
  assert.equal(r.what, '5 B, text/plain');
  assert.equal(fs.readFileSync(r.file, 'utf8'), 'hello');
});

test('a call that says none of url, ref and id, or more than one, or something that is not one, is told what to write', async () => {
  assert.match(await fails(A.call('download', {})), /^download needs url, ref or id, e\.g\. \{url: "https:\/\/example\.com\/report\.pdf"\}, \{ref: "ref_3"\}/);
  assert.match(await fails(A.call('download', { filename: 'a.csv' })), /^download needs url, ref or id/);
  assert.equal(await fails(A.call('download', { url: `${base}/files/report.csv`, ref: 'ref_1' })), 'download takes one of url, ref or id, not url and ref');
  assert.equal(await fails(A.call('download', { id: 1, ref: 'ref_1', url: 'https://example.com' })), 'download takes one of url, ref or id, not url and ref and id');
  assert.equal(await fails(A.call('download', { id: 'soon' })), 'download id is the number that a reply gave, e.g. {id: 12}');
  assert.match(await fails(A.call('download', { url: '  ' })), /^download url is an address/);
});

test('the click of a ref that starts a download: a link that says download, a link the server answers with a file, and a button whose script builds the file', async () => {
  await A.call('navigate', { url: `${base}/download.html` });
  const tree = text(await A.call('read_page', {}));
  const link = saved(text(await A.call('download', { ref: refOf(tree, 'link "Download the report"') })));
  assert.match(link.name, /^report( \(\d+\))?\.csv$/);
  assert.equal(fs.readFileSync(link.file, 'utf8'), REPORT);
  const served = saved(text(await A.call('download', { ref: refOf(tree, 'link "Invoice (PDF)"') })));
  assert.match(served.name, /^invoice-007( \(\d+\))?\.pdf$/);
  const made = saved(text(await A.call('download', { ref: refOf(tree, 'button "Export notes"') })));
  assert.match(made.name, /^notes( \(\d+\))?\.txt$/);
  assert.equal(made.what, '20 B, text/plain');
  assert.equal(fs.readFileSync(made.file, 'utf8'), 'notes from the page\n');
  assert.ok([link, served, made].every(r => inFolder(r.file)));
});

test('a ref whose click starts nothing says so after 5 s, and what the click said; a ref that is not there is the click\'s own error', async () => {
  await A.call('navigate', { url: `${base}/download.html` });
  const tree = text(await A.call('read_page', {}));
  const t0 = Date.now();
  const said = await fails(A.call('download', { ref: refOf(tree, 'button "Do nothing"') }));
  assert.match(said, /^The click was done, but no download started within 5 s of it\. The click said: Clicked button "Do nothing"/);
  assert.ok(Date.now() - t0 >= 4900, 'it waited for one');
  assert.match(await fails(A.call('download', { ref: 'ref_9999' })), /stale or not found/);
});

test('an action that starts a download says so in its own result, with the id; download with that id waits for it and gives the path', async () => {
  await A.call('navigate', { url: `${base}/download.html` });
  const tree = text(await A.call('read_page', {}));
  const click = await told(text(await A.call('computer', { action: 'left_click', ref: refOf(tree, 'link "Download the report"') })));
  const note = /A download started: (report( \(\d+\))?\.csv) \(id (\d+)\)\. Call download with id: \3 to wait for it and get its path\./.exec(click);
  assert.ok(note, click);
  const got = saved(text(await A.call('download', { id: Number(note[3]) })));
  assert.equal(got.name, note[1], 'the name the note gave');
  assert.equal(fs.readFileSync(got.file, 'utf8'), REPORT);
  assert.equal(text(await A.call('download', { id: Number(note[3]) })), `Downloaded ${got.name} (${got.what}) to ${got.file}`, 'and again, later');
  assert.doesNotMatch(text(await A.call('computer', { action: 'scroll', scroll_direction: 'down' })), /A download started/, 'told once');
});

test('the same in a batch, for the link the server answers with a file, and for navigating to one; the page that makes its own file is told too', async () => {
  await A.call('navigate', { url: `${base}/download.html` });
  const tree = text(await A.call('read_page', {}));
  const batch = await told(text(await A.call('browser_batch', { actions: [{ tool: 'computer', args: { action: 'left_click', ref: refOf(tree, 'link "Invoice (PDF)"') } }] })));
  assert.match(batch, /^1\. computer left_click: Clicked link "Invoice \(PDF\)"[^]*A download started: invoice-007( \(\d+\))?\.pdf \(id \d+\)\./m);
  const nav = await told(text(await A.call('navigate', { url: `${base}/files/invoice` })));
  assert.match(nav, /^http:\/\/127\.0\.0\.1:\d+\/files\/invoice is a file, not a page: Chrome downloads it instead of opening it, and this tab stays on Reports — .*\/download\.html\n/);
  assert.match(nav, /A download started: invoice-007( \(\d+\))?\.pdf \(id \d+\)\. Call download with id: \d+ to wait for it and get its path\./);
  const blob = await told(text(await A.call('computer', { action: 'left_click', ref: refOf(tree, 'button "Export notes"') })));
  assert.match(blob, /A download started: notes( \(\d+\))?\.txt \(id \d+\)\./);
  await A.call('navigate', { url: `${base}/download.html` });                      // a key that follows a link is an action too: Enter on the first link of the page
  await A.call('computer', { action: 'key', text: 'Tab' });
  const key = await told(text(await A.call('computer', { action: 'key', text: 'Enter' })));
  assert.match(key, /A download started: report( \(\d+\))?\.csv \(id \d+\)\./);
  const item = text(await A.call('browser_batch', { actions: [{ tool: 'download', args: { url: `${base}/files/report.csv` } }] }));
  assert.match(item, /^1\. download: Downloaded report( \(\d+\))?\.csv \(18 B, text\/csv\) to \/.+$/m);
});

test('a download is its session\'s alone: another agent\'s, one nobody started and one that is not there are all "not a download of this session", and say nothing of the file', async () => {
  const B = new BrowserClient('other-agent');
  try {
    const theirs = saved(text(await B.call('download', { url: `${base}/files/report.csv`, filename: 'secret-of-b.csv' })));
    const [{ id: b }] = await sw.evaluate(() => chrome.downloads.search({ orderBy: ['-startTime'], limit: 1 }));
    const said = await fails(A.call('download', { id: b }));
    assert.equal(said, `download ${b} is not a download of this session`);
    assert.doesNotMatch(said, /secret|\/tmp|csv/);
    assert.equal(fs.readFileSync(theirs.file, 'utf8'), REPORT);
    assert.match(text(await B.call('download', { id: b })), /^Downloaded secret-of-b\.csv /, 'it is B\'s');
    // The user's own, or another program's, a while after anything an agent did (a download that starts just after an agent acts on a page of its own is taken for the agent's).
    await sleep(3300);
    const other = await sw.evaluate(async url => {
      const id = await chrome.downloads.download({ url, saveAs: false, conflictAction: 'uniquify' });
      return id;
    }, `${base}/files/report.csv`);
    await sleep(500);
    assert.equal(await fails(A.call('download', { id: other })), `download ${other} is not a download of this session`);
    assert.equal(await fails(B.call('download', { id: other })), `download ${other} is not a download of this session`);
    assert.doesNotMatch(text(await A.call('read_page', {})), /A download started/);
    assert.equal(await fails(A.call('download', { id: 987654 })), 'download 987654 is not a download of this session');
  } finally { B.close(); }
});

test('two agents acting on one site: the one waiting for a download gets it, and another action is nobody\'s, told to neither', async () => {
  const B = new BrowserClient('same-site');
  try {
    await A.call('navigate', { url: `${base}/download.html` });
    await B.call('navigate', { url: `${base}/download.html` });
    const tree = text(await A.call('read_page', {}));
    const link = refOf(tree, 'link "Download the report"');
    const busy = B.call('computer', { action: 'wait', duration: 4 });                 // B acts on the same page for 4 s
    await sleep(300);
    const mine = saved(text(await A.call('download', { ref: link })));
    assert.equal(fs.readFileSync(mine.file, 'utf8'), REPORT, 'waiting for it, A has it');
    const click = text(await A.call('computer', { action: 'left_click', ref: link }));
    assert.doesNotMatch(click, /A download started/, 'with B acting too, it cannot be told whose it is');
    assert.equal(text(await busy), 'Waited.', 'and B is not told of it either');
  } finally { B.close(); }
});

test('an interrupted download says why, in the words of the cause where there is one', async () => {
  assert.equal(text(await A.call('download', { url: `${base}/files/missing.zip` })).replace(/^Download of \S+ failed/, 'Download failed'), 'Download failed: SERVER_BAD_CONTENT (the server has no such file: HTTP 404).');
  assert.match(text(await A.call('download', { url: `${base}/files/private.zip` })), /^Download of \S+ failed: SERVER_FORBIDDEN \(the server refused it: HTTP 403, a sign-in or another address may be needed\)\.$/);
});

test('a download that takes longer than the wait says how far it is and how to keep waiting; the next call has the file', async () => {
  const slow = text(await A.call('download', { url: `${base}/files/slow.bin`, timeout_s: 1 }));
  const m = /^Still downloading slow( \(\d+\))?\.bin \((\d+)%, id (\d+)\)\. Call download with id: (\d+) to keep waiting\.$/.exec(slow);
  assert.ok(m, slow);
  assert.equal(m[3], m[4]);
  assert.ok(Number(m[2]) < 100, `${m[2]}%`);
  const done = saved(text(await A.call('download', { id: Number(m[3]) })));
  assert.match(done.what, /^1000 B, /);
  assert.equal(fs.statSync(done.file).size, 1000);
});

test('a site the user has not allowed is asked about first, as for navigate: refused, nothing is downloaded; allowed, it is', async () => {
  const other = base.replace('127.0.0.1', 'localhost');
  const C = new BrowserClient('Windsurf');
  const answer = async button => {
    const prompt = await ctx.waitForEvent('page', { predicate: p => p.url().includes('permission.html'), timeout: 10000 });
    await prompt.waitForSelector('#host:not(:empty)');
    const host = await prompt.textContent('#host');
    await prompt.click(`#${button}`);
    return host;
  };
  const before = files();
  await sw.evaluate(() => chrome.storage.local.set({ permMode: 'ask' }));
  try {
    const [host, refused] = await Promise.all([answer('deny'), fails(C.call('download', { url: `${other}/files/report.csv` }))]);
    assert.equal(host, new URL(other).host);
    assert.match(refused, /^The user did not allow Windsurf on localhost:\d+\. Don't retry/);
    assert.deepEqual(files(), before, 'nothing was saved');
    const [, ok] = await Promise.all([answer('session'), C.call('download', { url: `${other}/files/report.csv` })]);
    assert.equal(fs.readFileSync(saved(text(ok)).file, 'utf8'), REPORT);
  } finally {
    await sw.evaluate(() => chrome.storage.local.set({ permMode: 'act' }));
    C.close();
  }
});

// The words a download is told in, for what the browser cannot be made to do here: flag a file as dangerous, pause one, leave one without a name while its Save dialog is open.
test('what a download says: finished, failed, flagged by Chrome, paused, still without a name (a Save dialog), removed, or gone from disk', () => {
  const item = o => ({ id: 7, state: 'in_progress', danger: 'safe', filename: '/Users/me/Downloads/data.zip', url: 'https://example.com/data.zip', bytesReceived: 0, totalBytes: 0, fileSize: 0, mime: 'application/zip', ...o });
  assert.deepEqual(downloadSays(item({ state: 'complete', fileSize: 2299456, bytesReceived: 2299456 })), { end: true, text: 'Downloaded data.zip (2.2 MB, application/zip) to /Users/me/Downloads/data.zip' });
  assert.equal(downloadSays(item({ state: 'complete', fileSize: -1, bytesReceived: 800, mime: '' })).text, 'Downloaded data.zip (800 B) to /Users/me/Downloads/data.zip');
  assert.equal(downloadSays(item({ state: 'complete', danger: 'accepted', fileSize: 5, exists: false })).text, 'Downloaded data.zip (5 B) to /Users/me/Downloads/data.zip, but the file is not there now: it was moved or deleted.');
  assert.deepEqual(downloadSays(item({ danger: 'file' })), { end: true, text: "data.zip (id 7): Chrome flagged this file as dangerous; it is not saved unless the user keeps it in Chrome's downloads (chrome://downloads). Call download with id: 7 later to see whether they did." });
  for (const danger of ['url', 'content', 'uncommon', 'host', 'unwanted', 'passwordProtected']) assert.match(downloadSays(item({ danger })).text, /Chrome flagged this file as dangerous/, danger);
  for (const danger of ['safe', 'accepted', 'allowlistedByPolicy', 'deepScannedSafe']) assert.equal(downloadSays(item({ danger })).end, false, `${danger} is not a reason to stop`);
  assert.deepEqual(downloadSays(item({ bytesReceived: 400, totalBytes: 1000 })), { end: false, text: 'Still downloading data.zip (40%, id 7). Call download with id: 7 to keep waiting.' });
  assert.equal(downloadSays(item({ bytesReceived: 1536, totalBytes: -1 })).text, 'Still downloading data.zip (1.5 KB so far, id 7). Call download with id: 7 to keep waiting.');
  assert.equal(downloadSays(item({ bytesReceived: 100, totalBytes: 1000, paused: true })).text, 'Still downloading data.zip (10%, paused in Chrome, id 7). Call download with id: 7 to keep waiting.');
  const dialog = downloadSays(item({ filename: '' }));
  assert.equal(dialog.end, false);
  assert.equal(dialog.text, 'Still downloading data.zip (0 B so far, id 7). Call download with id: 7 to keep waiting. No file name has been chosen yet: Chrome may be showing the user a Save dialog that they need to answer.');
  assert.equal(downloadSays(item({ state: 'interrupted', error: 'NETWORK_FAILED' })).text, 'Download of data.zip failed: NETWORK_FAILED.');
  assert.equal(downloadSays(item({ state: 'interrupted', error: 'USER_CANCELED' })).text, 'Download of data.zip failed: USER_CANCELED (the user cancelled it in Chrome).');
  assert.deepEqual(downloadSays(undefined), { end: true, text: "That download is not in Chrome's list any more: it was removed." });
});

test('sizes, names, addresses and filenames', () => {
  assert.deepEqual([0, 8, 1000, 1024, 1536, 10240, 2299456, 28327543, 5 * 1024 ** 3, -1].map(humanSize), ['0 B', '8 B', '1000 B', '1 KB', '1.5 KB', '10 KB', '2.2 MB', '27 MB', '5 GB', 'unknown size']);
  assert.equal(nameOf({ filename: '/a/b/c.txt' }), 'c.txt');
  assert.equal(nameOf({ filename: 'C:\\Users\\me\\c.txt' }), 'c.txt');
  assert.equal(nameOf({ filename: '', url: 'https://example.com/files/q%203.csv?x=1' }), 'q 3.csv');
  assert.equal(nameOf({ filename: '', url: 'https://example.com/' }), 'example.com');
  assert.equal(nameOf({ filename: '', url: 'data:text/plain,hi' }), 'a data: file');
  assert.equal(nameOf({ filename: '', url: 'blob:https://example.com/3f2a' }), 'a file the page made');
  assert.equal(nameOf({ filename: '', url: 'nonsense' }), 'nonsense');
  const page = 'https://example.com/docs/index.html';
  assert.deepEqual(downloadUrl('https://example.com/a.zip', undefined), { url: 'https://example.com/a.zip' });
  assert.deepEqual(downloadUrl('/files/a.zip', page), { url: 'https://example.com/files/a.zip' });
  assert.deepEqual(downloadUrl('a.zip', page), { url: 'https://example.com/docs/a.zip' });
  assert.deepEqual(downloadUrl('../a.zip?x=1', page), { url: 'https://example.com/a.zip?x=1' });
  assert.deepEqual(downloadUrl('data:text/plain,hi', page), { url: 'data:text/plain,hi' });
  assert.match(downloadUrl('/a.zip', 'about:blank').error, /needs a page in this session to start from/);
  assert.match(downloadUrl('/a.zip', 'chrome://newtab/').error, /needs a page/);
  assert.equal(downloadUrl('file:///etc/hosts', page).error, 'download takes an http(s) or data: address, not file:');
  assert.equal(downloadUrl('mailto:a@b.c', page).error, 'download takes an http(s) or data: address, not mailto:');
  assert.equal(filenameProblem('q3.csv'), null);
  assert.equal(filenameProblem('reports/2026/q3.csv'), null);
  assert.equal(filenameProblem('a..b.csv'), null, 'two dots in a name are a name');
  for (const bad of ['', ' ', '/x', '\\x', '~/x', '~', 'c:\\x', 'D:x', '..', '../x', 'a/../x', 'a\\..\\x', 'a\u0007b', undefined, 5]) assert.ok(filenameProblem(bad), JSON.stringify(bad));
});

test('a download comes from the page when its referrer is the page\'s site, or says nothing; not when it names another', () => {
  const page = 'https://example.com/docs/index.html';
  assert.equal(related({ referrer: 'https://example.com/docs/index.html', url: 'https://example.com/a.zip' }, page), true);
  assert.equal(related({ referrer: 'https://example.com/', url: 'https://cdn.example.net/a.zip' }, page), true, 'a link to another site from this page');
  assert.equal(related({ referrer: 'https://example.com/', url: 'blob:https://example.com/3f2a' }, page), true);
  assert.equal(related({ referrer: '', url: 'https://cdn.example.net/a.zip' }, page), true, 'no referrer: the time is all there is');
  assert.equal(related({ referrer: 'https://other.example/page', url: 'https://other.example/a.zip' }, page), false);
  assert.equal(related({ referrer: 'https://other.example/page', url: 'https://example.com/a.zip' }, page), false, 'another page asked for it');
  assert.equal(related({ referrer: 'https://other.example/', url: 'https://other.example/a.zip' }, 'about:blank'), true, 'a page that has no site says nothing against it');
});
