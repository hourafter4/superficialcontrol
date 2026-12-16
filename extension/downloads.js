// What the download tool accepts and what it says. Pure (no chrome.* calls), so that it runs under Node for tests, as agent.js does; sw.js does the downloading.

// "1.5 MB", as Chrome's own list gives sizes.
export function humanSize(n) {
  if (!(n >= 0)) return 'unknown size';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${i && n < 10 ? Math.round(n * 10) / 10 : Math.round(n)} ${units[i]}`;
}

// What the file is called: its name where Chrome has saved it (or will), else the last part of its address (a download has no name for a moment, and none while a Save dialog is open).
const base = p => String(p).split(/[\\/]/).pop();
export function nameOf(item) {
  if (item.filename) return base(item.filename);
  let u;
  try { u = new URL(item.finalUrl || item.url); } catch { return item.url || 'a file'; }
  if (u.protocol === 'data:') return 'a data: file';
  if (u.protocol === 'blob:') return 'a file the page made';
  try { return decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() ?? '') || u.host; } catch { return u.host; }
}

// What Chrome means by an interruption, for the ones an agent meets on the way to a file (the rest say their code).
const WHY = {
  SERVER_BAD_CONTENT: 'the server has no such file: HTTP 404',
  SERVER_FORBIDDEN: 'the server refused it: HTTP 403, a sign-in or another address may be needed',
  SERVER_UNAUTHORIZED: 'the server wants a sign-in: HTTP 401',
  USER_CANCELED: 'the user cancelled it in Chrome',
  FILE_NO_SPACE: 'the disk is full',
};
// A download Chrome has not flagged: the user did not need to decide anything, or has decided to keep it.
const SAFE = new Set(['safe', 'accepted', 'allowlistedByPolicy', 'deepScannedSafe']);

// One look at a download, in words: end is whether there is nothing more to wait for (done, failed, flagged, gone), and text what to tell the agent. A file that Chrome flags is not
// accepted from here: keeping it is the user's to decide in Chrome, and the reply says so.
export function downloadSays(item) {
  if (!item) return { end: true, text: "That download is not in Chrome's list any more: it was removed." };
  const name = nameOf(item), id = item.id;
  if (item.state === 'interrupted') return { end: true, text: `Download of ${name} failed: ${item.error ?? 'interrupted'}${WHY[item.error] ? ` (${WHY[item.error]})` : ''}.` };
  if (item.state === 'complete') {
    const size = humanSize(item.fileSize >= 0 ? item.fileSize : item.bytesReceived);
    if (item.exists === false) return { end: true, text: `Downloaded ${name} (${size}) to ${item.filename}, but the file is not there now: it was moved or deleted.` };
    return { end: true, text: `Downloaded ${name} (${size}${item.mime ? `, ${item.mime}` : ''}) to ${item.filename}` };
  }
  if (!SAFE.has(item.danger)) {
    return { end: true, text: `${name} (id ${id}): Chrome flagged this file as dangerous; it is not saved unless the user keeps it in Chrome's downloads (chrome://downloads). Call download with id: ${id} later to see whether they did.` };
  }
  const part = item.totalBytes > 0 ? `${Math.floor(100 * item.bytesReceived / item.totalBytes)}%` : `${humanSize(item.bytesReceived)} so far`;
  const dialog = item.filename ? '' : ' No file name has been chosen yet: Chrome may be showing the user a Save dialog that they need to answer.';
  return { end: false, text: `Still downloading ${name} (${part}${item.paused ? ', paused in Chrome' : ''}, id ${id}). Call download with id: ${id} to keep waiting.${dialog}` };
}

// A name inside the Downloads folder, as Chrome takes it: no absolute path and no "..", and not empty (Chrome only says "Invalid filename"). Null when it is fine.
export function filenameProblem(name) {
  const eg = 'e.g. {filename: "reports/q3.csv"}';
  if (typeof name !== 'string' || !name.trim() || /[\0-\x1f]/.test(name)) return `download filename needs a name for the file inside the Downloads folder, ${eg}`;
  if (/^([/\\~]|[a-z]:)/i.test(name)) return `download filename is a name inside the Downloads folder, not an absolute path or one from ~ (${eg})`;
  if (name.split(/[\\/]/).includes('..')) return `download filename may not go up with ".." (${eg})`;
  return null;
}

// The address to download: as written, or taken from the page the session is on when it is a relative one. Only http(s) and data: (a browser downloads file: and ftp: too: a file
// from this computer is not what a page can send). { url } or { error }.
export function downloadUrl(raw, page) {
  let u;
  try { u = new URL(raw, /^https?:/i.test(page ?? '') ? page : undefined); } catch {
    return { error: `download cannot make an address of ${JSON.stringify(String(raw))}${/^https?:/i.test(page ?? '') ? '' : ': a relative one needs a page in this session to start from, so give the whole address (https://…)'}` };
  }
  if (!/^(https?|data):$/.test(u.protocol)) return { error: `download takes an http(s) or data: address, not ${u.protocol}` };
  return { url: u.href };
}

// Does this download come from that page? What a click on the page starts has the page as its referrer (a file the page makes itself too); one with no referrer says nothing against it.
// Used with the time: see ownerOf in sw.js.
const originOf = u => { try { const o = new URL(u).origin; return o === 'null' ? '' : o; } catch { return ''; } };
export function related(item, tabUrl) {
  const page = originOf(tabUrl);
  return !page || !item.referrer || originOf(item.referrer) === page;
}
