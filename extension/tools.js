// Tool executor. Every action goes: locate target -> animate overlay -> trusted CDP input -> wait for page to settle.
// Tool names and argument shapes follow Claude's published browser toolset where it makes sense,
// so prompts and skills written for Claude in Chrome carry over.
import { filenameProblem } from './downloads.js';
import { subject, seenSubject, coveredBy, valueSays } from './actionlog.js';

const attached = new Map();   // tabId -> { mainFrame, loading, waiters: [] }
const lastPos = new Map();    // tabId -> {x, y}   cursor position survives navigations
// Refs are numbered by one counter for all of a session's tabs, so that a ref names one element in one tab: a ref from another tab
// can never be another element's number, and can be told where it is from. Tabs of a session share a space: the next number to give
// out, the highest one given, and for each tab the numbers it has listed.
const spaceOf = new Map();    // tabId -> its session's ref space
const lit = new Map();        // tabId -> { session }: the session whose overlay an action put up in it (see keepUp); a new object each time it does
const pillIn = new WeakMap();  // session -> the tab its latest call acted on (or its card for the user is in): the one tab of the session that has the pill and the cursor
export const pillTab = session => pillIn.get(session);
export const space = s => (s.refs ??= { next: 1, top: 0, listed: new Map() });
export const bind = (tabId, s) => spaceOf.set(tabId, space(s));
// Animation pace, set in the side panel: 'fast' (default: short glide, visuals don't hold up the action),
// 'smooth' (slower glide and visible typing, for demos and recordings) or 'off' (stored as animate: false).
let pace = 'fast';
const toPace = v => v === false ? 'off' : v === 'smooth' ? 'smooth' : 'fast';
// How long an agent's pill, outline and cursor stay up in a tab after its last call there: a model may think for a minute before the next one.
// The page takes them down itself (see rest() in content.js), so that they go whatever the worker is doing. Only tests set another time (overlayIdle, ms; not under a second).
const IDLE = 60000;
let idle = IDLE;
const toIdle = v => v >= 1000 ? v : IDLE;
chrome.storage.local.get(['animate', 'overlayIdle']).then(v => { pace = toPace(v.animate); idle = toIdle(v.overlayIdle); });
chrome.storage.onChanged.addListener(c => { if (c.animate) pace = toPace(c.animate.newValue); if (c.overlayIdle) idle = toIdle(c.overlayIdle.newValue); });

// When input (or a navigation) was last sent to each tab, or its page last finished loading: a page may answer a
// moment later, so a read soon afterwards can't skip readPage's wait for the page to settle.
const drove = new Map();      // tabId -> ms
const cdp = (tabId, method, params = {}) => {
  if (/^(Input\.|Page\.navigate|DOM\.setFileInputFiles)/.test(method)) drove.set(tabId, Date.now());
  const p = chrome.debugger.sendCommand({ tabId }, method, params);
  return method.startsWith('Input.') ? taken(tabId, p, params.type) : p;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const withTimeout = (p, ms) => Promise.race([p, sleep(ms)]);

// Waits on the page itself (its scripts, a screenshot, a navigation) are bounded: a frozen or busy page (or one behind a
// dialog) fails fast with this, never hangs. Input is handed back sooner and says so instead (INPUT_WAIT).
const PAGE_DEADLINE = 15000;
const inTime = (p, ms = PAGE_DEADLINE) => {
  let t;
  const late = new Promise((_, no) => { t = setTimeout(() => no(new Error(`the page did not answer within ${PAGE_DEADLINE / 1000} s (it may be frozen, busy or behind a dialog). Try again, take a screenshot, or navigate again.`)), ms); });
  return Promise.race([p, late]).finally(() => clearTimeout(t));
};

// CDP answers an input event only once the page has handled it, so a page stuck in a long script holds the action
// until the script ends. Don't wait that long: note it, and let the caller skip reading the page (the read would
// only wait for the same script). Except for a pointer move and a wheel turn: a background tab draws no frames, so its
// page takes a move at its next frame (about 5 s on) and a wheel turn not at all until it is shown. Slow is normal there.
const INPUT_WAIT = 3000;
const stuck = new Map();      // tabId -> the latest input the page has not taken yet
export const busy = tabId => stuck.has(tabId);
function taken(tabId, p, type) {
  let timer;
  const late = new Promise(res => {
    timer = setTimeout(() => {
      if (type !== 'mouseMoved' && type !== 'mouseWheel') {
        if (!stuck.has(tabId)) note(tabId, `The page has not taken the input after ${INPUT_WAIT / 1000} s: it is busy (a long script) or frozen, so it may not have reacted yet.`);
        stuck.set(tabId, p);
        p.finally(() => { if (stuck.get(tabId) === p) stuck.delete(tabId); }).catch(() => {});
      }
      res();
    }, INPUT_WAIT);
  });
  return orDialog(tabId, Promise.race([p, late])).finally(() => clearTimeout(timer));       // also when a dialog ends the wait: the page is not busy, it is asking
}

// ---------- dialogs ----------
// An alert or a beforeunload is accepted at once and mentioned in the next result. A confirm or a prompt is held: the page is blocked on
// it, so the action that raised it ends there (it would only wait), every call on the tab says so until the agent answers it with a key
// (Enter accepts, Escape cancels), and the agent decides with what it asks in front of it. A prompt takes its answer from `type` first.
const held = new Map();       // tabId -> { type, message, text } of the confirm or prompt its page is waiting on
const watching = new Map();   // tabId -> functions to call when its page opens one
export const dialogOf = tabId => held.get(tabId);
export const dialogLine = d => {
  d.told = true;                    // the agent has now been given its question: only then does a key answer it
  const m = d.message.length > 300 ? d.message.slice(0, 299) + '…' : d.message;
  return `dialog ${d.type} ${JSON.stringify(m)} is open: ` + (d.type === 'prompt'
    ? `computer {action:"type", text:"<answer>"} sets the answer (now ${JSON.stringify(d.text)}), {action:"key", text:"Enter"} accepts, "Escape" cancels`
    : 'computer {action:"key", text:"Enter"} accepts, "Escape" cancels');
};
// The key that answers it: one Enter or one Escape, or what models call them.
const answerKey = a => {
  const ks = String(a.text ?? a.value ?? a.key ?? '').trim().split(/\s+/);
  const k = ks.length === 1 && KEY_NAMES[ks[0].toLowerCase()];
  return k === 'Enter' || k === 'Escape' ? k : null;
};
// Is this call an answer to the held dialog d (what a call on its tab may do while it is open)?
export const answers = (name, a, d) => name === 'computer' && (actionOf(a) === 'key' ? !!answerKey(a) : d.type === 'prompt' && actionOf(a) === 'type' && !a.ref && !a.coordinate);
// A session is over and its tab stays with the user. Dismiss a dialog that is still open (a page left on one is frozen), and let go of the
// debugger: its bar goes from the tab, and what it switched on (a background tab drawing) with it.
export async function release(tabId) {
  lit.delete(tabId);
  if (held.delete(tabId)) await cdp(tabId, 'Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
  forget(tabId);
  clearTimeout(attached.get(tabId)?.netOff);
  attached.delete(tabId);
  await chrome.debugger.detach({ tabId }).catch(() => {});             // (also one that a worker before this one attached: this one has no record of it)
}
// A call to the page that ends because the page opened a confirm or a prompt: it is blocked on it and cannot answer. The message is the dialog.
export class DialogOpen extends Error { constructor(dialog) { super('the page opened a dialog'); this.dialog = dialog; } }
// Tabs whose last listing was asked for and never delivered, because the page opened a dialog meanwhile: the page counts it as shown when it
// goes on, so the next one is a whole listing.
const unseen = new Set();
export const undelivered = tabId => unseen.add(tabId);       // (and when the service worker gives nothing of what a call read: see vetted there)
// A wait on the page ends when the page opens a confirm or a prompt: it is blocked on it, and nothing will come until it is answered.
export function orDialog(tabId, p) {
  let off;
  const opened = held.has(tabId) ? Promise.resolve() : new Promise(res => {
    const set = watching.get(tabId) || watching.set(tabId, new Set()).get(tabId);
    set.add(res); off = () => set.delete(res);
  });
  return Promise.race([p, opened]).finally(() => off?.());
}

chrome.debugger.onDetach.addListener(src => { clearTimeout(attached.get(src.tabId)?.netOff); attached.delete(src.tabId); held.delete(src.tabId); forget(src.tabId); });
chrome.tabs.onRemoved.addListener(id => { lit.delete(id); held.delete(id); watching.delete(id); unseen.delete(id); attached.delete(id); forget(id); lastPos.delete(id); spaceOf.get(id)?.listed.delete(id); spaceOf.delete(id); notes.delete(id); opened.delete(id); drove.delete(id); told.delete(id); unmoved.delete(id); stirred.delete(id); framesOf.delete(id); });
// Notes for the next tool result in a tab (dialogs handled, popups opened, ...).
export const notes = new Map();   // tabId -> string[]
export function note(tabId, msg) { (notes.get(tabId) || notes.set(tabId, []).get(tabId)).push(msg); }

// When an agent's page last opened a window itself (window.open, target=_blank), and to which URL. The new tab's
// openerTabId can't tell: Chrome names the front tab as opener, which is the user's tab when the agent works in the
// background, and it names the agent's tab as opener of tabs the user opens while looking at it.
const opened = new Map();   // tabId -> { at: ms, url }
// The agent tab whose page just opened a window to `url` (any URL if either side doesn't know it), or null.
export async function pageOpener(url) {
  for (let i = 0; i < 5; i++) {                      // the event normally lands before tabs.onCreated
    for (const [tabId, o] of opened) {
      if (Date.now() - o.at < 1000 && (!url || !o.url || o.url === url)) { opened.delete(tabId); return tabId; }
    }
    await sleep(40);
  }
  return null;
}

chrome.debugger.onEvent.addListener((src, method, params) => {
  const st = attached.get(src.tabId);
  if (!st) return;
  // A JS dialog blocks the page (and any pending input) until answered. An alert or a beforeunload says nothing the agent needs to decide:
  // accepted at once, and told. A confirm or a prompt is the page's question, held for the agent (see above).
  if (method === 'Page.javascriptDialogOpening') {
    if (params.type === 'confirm' || params.type === 'prompt') {
      held.set(src.tabId, { type: params.type, message: params.message, text: params.defaultPrompt ?? '' });
      for (const wake of watching.get(src.tabId) || []) wake();
    } else {
      cdp(src.tabId, 'Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
      note(src.tabId, `A ${params.type} dialog appeared: "${params.message}" — accepted.`);
    }
  }
  if (method === 'Page.javascriptDialogClosed') held.delete(src.tabId);       // answered, here or by the user in their own browser
  if (method === 'Page.windowOpen') opened.set(src.tabId, { at: Date.now(), url: params.url });
  if (method === 'Input.dragIntercepted') st.drag?.(params.data);
  if (method === 'Page.fileChooserOpened') st.chooser?.(params);
  if (method === 'Network.requestWillBeSent') { if (NET_TYPES.has(params.type) && !NOT_DATA.test(params.request.url)) st.pending.set(params.requestId, { url: params.request.url, method: params.request.method, at: Date.now() }); }
  else if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') st.pending.delete(params.requestId);
  if (method === 'Page.frameStartedLoading' && params.frameId === st.mainFrame) {
    st.loading = true; held.delete(src.tabId); framesOf.delete(src.tabId);       // (the frames of the page it leaves are gone with it)
    spaceOf.get(src.tabId)?.listed.delete(src.tabId);              // the refs of the page it leaves are gone with it: they are not "from" this tab any more
  }
  if (method === 'Page.frameStoppedLoading' && params.frameId === st.mainFrame) {
    st.loading = false;
    drove.set(src.tabId, Date.now());          // a slow load ended just now: the page may still be rendering
    st.waiters.splice(0).forEach(f => f());
  }
});

// Calls that start on a tab at the same moment wait for the one attach: a second of their own would fail ("Another debugger is already attached"). A failed one is not kept.
const attaching = new Map();  // tabId -> the attach that is under way
async function attach(tabId) {
  if (attached.has(tabId)) return attached.get(tabId);
  let p = attaching.get(tabId);
  if (!p) attaching.set(tabId, p = attachNow(tabId).finally(() => attaching.delete(tabId)));
  return p;
}
async function attachNow(tabId) {
  // A worker before this one (Chrome stops one now and then) may have left the debugger on the tab, and this one knows nothing of it: let go of it and take it again. If that
  // fails too, it is DevTools or another extension that holds the tab, and the error stands.
  await chrome.debugger.attach({ tabId }, '1.3').catch(async e => {
    if (!/Another debugger is already attached/.test(e.message)) throw e;
    await chrome.debugger.detach({ tabId }).catch(() => {});
    await chrome.debugger.attach({ tabId }, '1.3');
  });
  await cdp(tabId, 'Page.enable');
  const { frameTree } = await cdp(tabId, 'Page.getFrameTree');
  const st = { mainFrame: frameTree.frame.id, loading: false, waiters: [], at: Date.now(), pending: new Map(), net: null, mark: 0, netOff: 0 };       // (at: the debugging bar comes with the debugger, see screenshot(); pending: see "requests in flight")
  attached.set(tabId, st);
  return st;
}

// A tab nobody is looking at draws no frames, and the page cannot tell: its lazy images are never told they are on screen, a transition stands
// where it was and never says it ended (a slider that waits for that stays "busy"), a click waits out the 1.5 s the page is given to settle, and
// a screenshot is one frame forced out of a page that is half way. While a call works on such a tab, the browser is told that its page is
// visible and focused (Emulation.setFocusEmulationEnabled, the switch Playwright throws for every page it drives). Measured on a hidden tab:
// 2 ms to switch on, the first frame 15 ms later, then 60 a second, a pointer move taken at once (hidden: 4.5 s late) and a wheel turn taken
// (hidden: never). The tab is not shown or activated for real, and what the user is looking at is not touched. It is switched off LINGER ms
// after the last call on it ends: long enough for what the call started to go on a moment (an observer's image, the next batch of a list),
// short enough that a page that animates all the time (a spinner, an ad) is drawn for a part of the time only, and an idle tab draws nothing again.
// Per tab: how many calls are running on it, whether it is switched on (and the switching, a promise), and the timer that switches it off.
const LINGER = 2000;
const awake = new Map();
const forget = tabId => { clearTimeout(awake.get(tabId)?.off); awake.delete(tabId); };
export async function drawing(tabId, tab) {
  if (tab.active) return () => {};                                  // the tab in front of its window draws anyway
  const w = awake.get(tabId) || awake.set(tabId, { n: 0, on: null, ready: false, off: null }).get(tabId);
  w.n++;
  clearTimeout(w.off);
  // Best effort: a page the debugger cannot reach is read as it is. One that is stuck in a long script does not answer: the call goes on after 1 s.
  w.on ??= attach(tabId).then(() => cdp(tabId, 'Emulation.setFocusEmulationEnabled', { enabled: true })).then(() => { w.ready = true; }, () => { w.on = null; });
  if (!w.ready) await withTimeout(w.on, 1000);
  return () => {
    if (--w.n > 0 || awake.get(tabId) !== w) return;
    w.off = setTimeout(() => {
      forget(tabId);
      if (attached.has(tabId)) cdp(tabId, 'Emulation.setFocusEmulationEnabled', { enabled: false }).catch(() => {});
    }, LINGER);
  };
}

// ---------- requests in flight ----------
// A page that draws itself from data (a list from a fetch, a form from an XHR) has not finished when its load event has: what it is still waiting for is the requests it has sent and not had
// answered. The debugger's Network domain says so; it is switched on when a call works on the tab, stays on while a request is pending (60 s at most) and NET_LINGER after the last call
// (a page that streams or polls sends it many events, and none are asked for while nobody acts). Only fetch and XHR count, not what a page sends to count or sell (NOT_DATA), and only
// a request sent since the call began is waited for (what the page was doing before is not what the action did). A call waits for them PENDING_WAIT ms at most (a navigation NAV_WAIT), and
// a listing says when some are still pending (stillLoading).
const NET_TYPES = new Set(['XHR', 'Fetch']);
const NOT_DATA = /google-analytics|googletagmanager|doubleclick|googlesyndication|facebook\.(net|com\/tr)|hotjar|segment\.(io|com)|sentry|datadog|newrelic|nr-data|clarity\.ms|mixpanel|amplitude|optimizely|quantserve|scorecardresearch|taboola|outbrain|criteo|adnxs|bat\.bing|linkedin\.com\/px|tiktok|\/collect(\?|$|\/)|\/beacon|\/pixel|telemetry|analytics|\/log(ging)?(\?|$|\/)|\/track(ing)?(\?|$|\/)/i;
const NET_LINGER = 10000, PENDING_WAIT = 1500, NAV_WAIT = 2500, STILL_AFTER = 1500, REQUEST_LIFE = 120000;
async function watchNet(tabId) {
  const st = attached.get(tabId);
  if (!st) return;
  st.mark = Date.now();
  clearTimeout(st.netOff);
  st.netOff = setTimeout(function off() {
    if (st.pending.size && Date.now() - st.mark < 60000) { st.netOff = setTimeout(off, NET_LINGER); return; }
    st.net = null; st.pending.clear();
    cdp(tabId, 'Network.disable').catch(() => {});
  }, NET_LINGER);
  st.net ??= cdp(tabId, 'Network.enable').then(() => true, () => { st.net = null; return false; });
  await st.net;
}
const sentSince = (st, at) => [...st.pending.values()].filter(r => r.at >= at && Date.now() - r.at < REQUEST_LIFE);
async function quiesce(tabId, ms) {
  const st = attached.get(tabId);
  if (!st?.net || !ms) return;
  for (const end = Date.now() + ms; Date.now() < end && !busy(tabId) && sentSince(st, st.mark - 50).length;) await orDialog(tabId, sleep(50));
}
// What to tell about the requests that have been pending for a while, or ''.
function stillLoading(tabId) {
  const st = attached.get(tabId);
  if (!st?.net) return '';
  const now = Date.now(), old = [...st.pending.values()].filter(r => now - r.at >= STILL_AFTER && now - r.at < REQUEST_LIFE).sort((a, b) => a.at - b.at);
  if (!old.length) return '';
  const [first] = old;
  let path = first.url.slice(0, 80);
  try { const u = new URL(first.url); path = `${u.pathname}${u.search ? '?…' : ''}`.slice(0, 80); } catch { /* not an address: as it is */ }
  return `(Still loading: ${old.length} request${old.length === 1 ? '' : 's'} pending, the oldest ${first.method} ${path} for ${Math.round((now - first.at) / 1000)} s. What the page draws from ${old.length === 1 ? 'it' : 'them'} is not here yet: wait, then read_page again.)`;
}

// After an action: give the page a beat to start navigating; if it did, wait for it to finish (capped); then, a moment more for the requests that it sent (see above).
async function settle(tabId, startWait = 120, cap = 10000, requests = PENDING_WAIT) {
  await sleep(startWait);
  const st = attached.get(tabId);
  if (st?.loading) await orDialog(tabId, withTimeout(new Promise(r => st.waiters.push(r)), cap));
  await quiesce(tabId, requests);
}

// A click that starts a navigation or a form's submit may not have started it yet: cvbankas.lt cancels the submit, disables its button, runs its tracking and sends the form
// 0.65 s later. A page is at work while the control that was clicked stays disabled, and the page it has to show comes next: wait for that, PENDING ms at most, so that
// the reply is the new page (or the answer, once the control is back) and not the old page with a disabled button. Only for a button that submits a form, and not one that
// was disabled before the click: a step that disables its Next button, or a link to the page one is on, is the page's answer and is listed as it is.
const PENDING = 3000;
async function working(tabId, ref) {
  const st = attached.get(tabId);
  if (!st || busy(tabId)) return;                                               // (a page that has not taken the click is stuck, and would not answer the question either)
  let disabled = true;
  for (const end = Date.now() + PENDING; !st.loading && Date.now() < end;) {
    if (!await withTimeout(call(tabId, 'locked', [ref]).catch(() => false), 700)) { disabled = false; break; }       // enabled again (the page has answered), or gone
    await sleep(100);
  }
  if (st.loading) await settle(tabId, 0);                                       // it has started: wait for it to end
  else if (disabled) note(tabId, `The control is still disabled after ${PENDING / 1000} s: it may be disabled on purpose, or the page may still be working (wait, then read_page).`);
}

// A ref that carries a frame (ref_f4_27: a control of a frame of another site, which the listing gave out under the frame's iframe line) is run in that frame: the page script there is
// the one that has the element. The tools that take a ref have it as their first argument.
const FRAME_REF = /^\W*ref_?f(\d+)_(\d+)\W*$/i;
const BY_REF = new Set(['locate', 'setValue', 'choices', 'locked', 'aim', 'watch', 'markFileInput']);
export const frameOf = ref => Number(FRAME_REF.exec(typeof ref === 'string' ? ref : '')?.[1]) || 0;

// Chrome can keep the extension from websites: "Site access" in chrome://extensions on "On click" (a new install may start like that) or on some sites only. A script injected into a page it
// keeps the extension from never settles, so none is (mustReach), and a call that needs such a page asks the user first (needAccess in sw.js). Whether every site is granted is read once and
// kept by Chrome's events: while it is, nothing is looked up.
let everySite, reading;
const readAccess = () => reading = chrome.permissions.contains({ origins: ['<all_urls>'] }).then(v => { everySite = v; });
readAccess();
chrome.permissions.onAdded.addListener(readAccess);
chrome.permissions.onRemoved.addListener(readAccess);
// May a script be put into the page at this address? (Chrome's own pages and about:blank answer at once, with an error, and are left to.)
export async function reaches(url) {
  if (everySite) return true;
  await reading;
  if (everySite || !/^https?:/i.test(url ?? '')) return true;
  let at;
  try { at = new URL(url); } catch { return true; }       // (not an address: the browser says so)
  return chrome.permissions.contains({ origins: [`${at.protocol}//${at.hostname}/*`] });
}
// Where the script would go: the frame's page, else the tab's, and the one it is going to.
async function mustReach(tabId, frameId) {
  const urls = frameId ? [framesOf.get(tabId)?.get(frameId)?.href] : await chrome.tabs.get(tabId).then(t => [t.url, t.pendingUrl]);
  for (const url of urls) {
    if (!await reaches(url)) throw new Error('Chrome keeps Superficial from this page, so it cannot be seen or used. The user turns that on in chrome://extensions: Superficial, Site access, On all sites.');
  }
}

// Run a function from content.js in the tab's isolated world, injecting it first if needed. frameId: in that frame of the tab (0, the page itself, unless the first argument of a tool
// that takes a ref is a ref of a frame).
export async function call(tabId, path, args = [], frameId = BY_REF.has(path) ? frameOf(args[0]) : 0) {
  const scope = frameId ? { tabId, frameIds: [frameId] } : { tabId };
  const run = async () => {
    const got = await orDialog(tabId, inTime(chrome.scripting.executeScript({
      target: scope,
      func: async (path, args) => {
        if (!window.__sc) return { missing: true };
        const [a, b] = path.split('.');
        const fn = b ? window.__sc[a][b].bind(window.__sc[a]) : window.__sc[a];
        try { return { ok: true, value: await fn(...args) }; } catch (e) { return { ok: false, error: e.message }; }
      },
      args: [path, args],
    })));
    if (got === undefined) {                                 // the page opened a confirm or a prompt meanwhile, and will not answer before it is
      const d = held.get(tabId);
      if (!d) return run();                                  // (and it has been answered since: ask again)
      if (path === 'readPage') unseen.add(tabId);
      throw new DialogOpen(d);
    }
    return got[0]?.result;
  };
  // (A frame that is gone says so in its own words: the ref is stale.)
  const inFrame = p => frameId ? p.catch(e => { throw /frame|No tab/i.test(e.message) && !/Cannot access|extensions gallery/i.test(e.message) ? new Error(`${FRAME_REF.test(args[0]) ? args[0].replace(/^\W*|\W*$/g, '') : 'the ref'} is stale or not found: its frame is gone. Re-read the page.`) : e; }) : p;
  if (!everySite) await mustReach(tabId, frameId);
  let r = await inFrame(run());
  if (r?.missing) {
    await inFrame(inTime(chrome.scripting.executeScript({ target: scope, files: ['content.js'] })));
    // A script from before the ranges (the files on disk are older than this worker) takes no number with a read: it is seeded once, here, from
    // a range of its own, so that it does not number every new page from 1 (a ref of the page before would name another element), nor
    // another tab injected in the same turn alike (a stale ref of one would name an element of the other).
    const [probe] = await inTime(chrome.scripting.executeScript({ target: scope, func: () => !!window.__sc?.floors }));
    if (probe?.result === false) {
      const own = take(tabId, RANGE);
      await inTime(chrome.scripting.executeScript({ target: scope, func: n => window.__sc?.seed?.(n), args: [own?.floor ?? 1] }));
    }
    r = await inFrame(run());
  }
  if (!r) throw new Error('page did not respond (navigating, or a page extensions cannot access)');
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

// A command to the page itself (a screenshot) rather than to its script: it ends, as call() does, when the page opens a confirm or a prompt, which
// it is blocked on and cannot answer. The question is the result.
async function inPage(tabId, method, params, ms) {
  for (;;) {
    const got = await orDialog(tabId, inTime(cdp(tabId, method, params), ms));
    if (got !== undefined) return got;
    const d = held.get(tabId);
    if (d) throw new DialogOpen(d);                          // (if it has been answered since, ask again)
  }
}

// Overlay calls are decoration: they never fail an action and never block it for long.
export async function ov(tabId, path, args = [], ms = 700) {
  if (pace === 'off' && path !== 'overlay.visible') return;
  try { return await withTimeout(call(tabId, 'overlay.' + path, args), ms); } catch { /* chrome:// page, mid-navigation, etc. */ }
}

// The session's overlay is up in this tab (an action put it there, or a card for the user): the session keeps it up with its calls (see keepUp). A new object each time.
// This tab is where the agent works now, so it has the pill and the cursor; the tab it worked in before goes on showing the outline only, as soon as the agent has left it.
// Not for a session that has ended (a call that was still running when it did), nor for a tab that is no longer the session's: it is the user's now, and the
// overlay would stay on it for the idle time. Says whether it was done.
export function lights(session, tabId) {
  if (session.ended || !session.tabs.has(tabId)) return false;
  const was = pillIn.get(session);
  lit.set(tabId, { session });
  pillIn.set(session, tabId);
  if (was !== tabId && lit.get(was)?.session === session) ov(was, 'rest', [idle, false]);
  return true;
}

async function begin(tabId, session, status) {
  if (!lights(session, tabId)) return;
  session.activity = status;                       // shown in the side panel's agent list
  session.activityAt = Date.now();
  session.onActivity?.();                          // tells the side panel
  const shown = ov(tabId, 'begin', [session.label, session.color, lastPos.get(tabId), status, awake.has(tabId)]);       // (a tab drawn only for this call: the glow does not animate)
  if (pace === 'smooth') await shown;               // fast: the overlay catches up while the action runs
}
// A call of a session, on whatever tab, whether it worked or not, is the agent at work (the service worker calls this when each call ends). In every tab of the
// session that shows its overlay the page keeps it up, calm, and takes it down when no call comes for `idle` ms: so control looks continuous, tab by tab, from the
// first call to the last. The pill and the cursor are in the tab the agent works in (pillIn); the others it used show the outline. The page says whether an overlay
// is up in it (and it was not hidden meanwhile, nor the page left): a tab where it says none is is forgotten, unless an action has shown one there since the question
// was asked (the answer is about the page as it was). No answer (a busy page, one that cannot be scripted) says nothing about its overlay: the tab is asked again
// with the next call.
export function keepUp(session) {
  if (session.ended) return;
  const p = pillIn.get(session), here = session.tabs.has(p) ? p : session.tabId;   // the pill tab was closed or handed over: the tab the session works in takes it
  for (const [id, was] of lit) if (was.session === session && session.tabs.has(id)) ov(id, 'rest', [idle, id === here]).then(up => { if (up === false && lit.get(id) === was) lit.delete(id); });
}

// Tabs whose last key press left the page where it was scrolled and the focus where it was. The service worker says that nothing changed if its listing agrees (see withPage).
const unmoved = new Map();      // tabId -> { frame }: whether the focus is in a frame of another site (see view in content.js)
export const stayed = tabId => { const v = unmoved.get(tabId); unmoved.delete(tabId); return v; };
// Tabs whose page drew something while the last text was typed into them: the reply to that type lists what changed (see withPage), as the reply to a click does. Text typed into a
// plain box changes nothing else, and its reply stays the one line it was, with no wait for the page to settle.
const stirred = new Set();
export const reacted = tabId => stirred.delete(tabId);

const told = new Map();       // tabId -> the "title — address" line the agent was last given for the tab
async function pageInfo(tabId) {
  const t = await chrome.tabs.get(tabId);
  const info = `${t.title || '(untitled)'} — ${t.url}`;
  told.set(tabId, info);
  return info;
}

// A point named by coordinates, with what is there (the nearest listed element and its ref, else its tag and text): so a click
// that was aimed blind says what it hit. An older content script has no hit(): the point alone. The page answers on its main thread,
// so a busy one is not waited for (the click goes on without the name); `look` false: the name would not be used (scroll).
// seen: also what a click there reaches (aim in content.js), said with the answer: the check before the click (gate) takes it, and goes to the page for it only when it has none.
async function point(tabId, [x, y], look = true, seen = false) {
  let on = null, saw;
  if (look) {
    const range = take(tabId, RANGE), args = [x, y, range?.floor];
    const plain = () => call(tabId, 'hit', args).then(on => ({ on }));
    const ask = (seen ? call(tabId, 'hitSeen', args).catch(e => /not a function/.test(e.message) ? plain() : Promise.reject(e)) : plain()).catch(() => undefined);       // (an older page script has no hitSeen)
    const got = await withTimeout(ask, 700);      // undefined: no answer yet, and it may still give a number out
    if (got !== undefined) { listed(tabId, got.on || '', range); on = got.on; saw = got.seen; }
    if (seen && got?.on === null) await inWindow(tabId, x, y);       // (nothing is at a point outside the window: a press there would reach nothing)
  }
  return { x, y, desc: `(${x}, ${y})${on ? ` on ${on}` : ''}`, ...(saw !== undefined ? { seen: saw, seenAt: Date.now() } : {}) };
}

// Refuse a press at a point outside the window. A point is counted in the CSS pixels of what the window shows, as a screenshot's are.
async function inWindow(tabId, x, y) {
  const { clientWidth: w, clientHeight: h } = (await inPage(tabId, 'Page.getLayoutMetrics', {})).cssLayoutViewport;
  if (x < 0 || y < 0 || x >= w || y >= h) throw new Error(`(${x}, ${y}) is outside the page's window, which is ${Math.round(w)}x${Math.round(h)}: take a point that a screenshot shows.`);
}

// A control that something else is on top of, at every point of it (the page says so: loc.covered, from content.js): a click would land on that, not on the control, so none is made.
// The error says so (covered), and the action log notes what covers it: it is not a failure of the page.
const coveredSays = (loc, did) => `Not ${did}: ${loc.desc} is covered by ${loc.covered}. Answer or close that first.`;
const covered = (message, loc, rec) => { rec.note = coveredBy(loc); return Object.assign(new Error(message), { covered: true }); };

// want: the point comes with what a click there reaches (see point).
async function target(tabId, args, look = true, want = false, s) {
  if (args.ref) { const loc = await where(tabId, s, args.ref, want); if (loc.seen !== undefined) loc.seenAt = Date.now(); return loc; }
  if (args.coordinate) return point(tabId, args.coordinate, look, want);
  throw new Error('need ref or coordinate');       // (usage() says so first, with the action's name)
}

// Is what was at an end's point when it was read still there? Reading the other end of a drag scrolls to it, and then the point may be on something else.
async function still(tabId, end) {
  if (end.seen === undefined || end.seen?.error) return true;       // (nothing was said of what is there)
  let at = [end.x, end.y];
  const fid = frameOf(end.frameRef);
  if (fid) { const box = await call(tabId, 'frameBox', [framesOf.get(tabId).get(fid).iframe]); at = [end.x - box.x, end.y - box.y]; }
  return (await call(tabId, 'aim', [null, at], fid))?.id === end.seen?.id;
}
// The two ends of a drag, both where they are on screen now. A ref is scrolled to as it is read, which may take the other end off its place: what was read first is looked at again,
// and if something else is at its point, both are read again. A coordinate is a place in the window as the agent saw it: it is read first, and the page must not scroll after it
// (a map or a canvas stays under it all the same).
async function dragEnds(tabId, a, s) {
  const from = a.start_ref ? { ref: a.start_ref } : { coordinate: a.start_coordinate }, to = a.ref ? { ref: a.ref } : { coordinate: a.coordinate };
  const swap = from.ref && !to.ref, [first, second] = swap ? [to, from] : [from, to];
  const read = end => target(tabId, end, true, true, s);
  const scroll = async () => !first.ref && second.ref ? JSON.stringify((await inPage(tabId, 'Page.getLayoutMetrics', {})).cssVisualViewport, ['pageX', 'pageY']) : '';
  let one = await read(first);
  const was = await scroll();
  let two = await read(second);
  if (second.ref && (!await still(tabId, one) || was !== await scroll())) {
    if (first.ref) { one = await read(first); two = await read(second); }
    if (!first.ref || !await still(tabId, one)) throw new Error('Not dragged: both ends of a drag must be on screen together, and going to one of them scrolled the page. Scroll so that both show, take a screenshot, and drag again.');
  }
  return swap ? [two, one] : [one, two];
}

// ---------- frames of other sites ----------
// A frame of another site that the listing named as worth reading (content.js, wide) is read by the page script that is in it, and its controls are listed under its iframe line, with
// refs that carry the frame (ref_f4_27). The frame's number is what Chrome gives it for as long as its iframe is in the page. Which iframe holds it is found by the size of its window
// (a frame's window is as big as its iframe's content) and the names it goes by; one that cannot be told from another is not read. A frame of another site is a site: the user is
// asked about it as about a page (s.allow), and what is done in it goes through the check before an action as any click does.
const framesOf = new Map();        // tabId -> Map(frame number -> { iframe: the ref of its iframe in the page, href })
const WORTH = /^([+~-]?) *iframe .*?\[(ref_\d+)\] \(cross-origin; its controls follow\)/gm;
const FRAMES_MAX = 3;              // frames read for one listing
const FRAME_CHARS = 6000;          // what the listing of one may take
const NEW_OR_CHANGED = 'Page now: only what is new (+), changed (~) or gone (-) since you last saw this page (earlier refs still valid):';
function probeFrame() { return { href: location.href, w: innerWidth, h: innerHeight, name: window.name }; }       // (run in each frame of the tab: self-contained)

// The address a frame has now: it may have gone on to another site since it was read, and the user's answer was about the site it was then.
async function hrefOf(tabId, id) {
  if (!everySite) await mustReach(tabId, id);
  const [r] = await inTime(chrome.scripting.executeScript({ target: { tabId, frameIds: [id] }, func: () => location.href }));
  return r?.result ?? '';
}
async function frameFor(tabId, s, iframe) {
  const mine = framesOf.get(tabId) ?? framesOf.set(tabId, new Map()).get(tabId);
  let have = [...mine].find(([, f]) => f.iframe === iframe);
  if (have) have[1].href = await hrefOf(tabId, have[0]);
  else {
    const want = await call(tabId, 'frameInfo', [iframe]);
    const probed = await inTime(chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: probeFrame }));
    const near = probed.filter(f => f.frameId !== 0 && f.result && Math.abs(f.result.w - want.cw) <= 2 && Math.abs(f.result.h - want.ch) <= 2);
    const by = (list, ok) => list.length > 1 && list.filter(ok).length === 1 ? list.filter(ok) : list;
    const pick = by(by(near, f => !!want.name && f.result.name === want.name), f => !!want.src && f.result.href === want.src);
    if (pick.length !== 1) throw new Error(pick.length ? 'it cannot be told from another frame' : 'its page could not be found');
    have = [pick[0].frameId, { iframe, href: pick[0].result.href }];
    mine.set(...have);
  }
  // (The user's answer, as for a page: a refusal ends the read of this frame. It takes their time, and the frame has it too: after a question its address is read again.)
  for (let i = 0; await s.allow?.(have[1].href); i++) {
    if (i === 3) throw new Error('its address kept changing while the user was deciding');
    have[1].href = await hrefOf(tabId, have[0]);
  }
  return { id: have[0], ...have[1] };
}

// The listing of the frames that the page's listing named, put where they were named: under the iframe line, or in the delta of what changed. mode: the page's own.
async function withFrames(tabId, s, a, mode, r) {
  const delta = r?.delta !== undefined, text = delta ? r.delta : r;
  if (typeof text !== 'string') return r;
  const unchanged = !delta && /^Unchanged since your last read_page/.test(text);
  // The frames the listing names (not one that it says is gone), and, when it says only what changed, those that were read before: what changed in them is not in its lines.
  const named = [...text.matchAll(WORTH)], gone = new Set(named.filter(m => m[1] === '-').map(m => m[2]));
  const told = new Set(named.filter(m => m[1] !== '-').map(m => m[2]));
  const before = delta || unchanged ? [...(framesOf.get(tabId)?.values() ?? [])].map(f => f.iframe).filter(i => !told.has(i) && !gone.has(i)) : [];
  const refs = [...told, ...before].slice(0, FRAMES_MAX);
  if (!refs.length) return r;
  let out = text;
  for (const iframe of refs) {
    let lines = [], why = '';
    try {
      const f = await frameFor(tabId, s, iframe);
      lines = await readFrame(tabId, f, a, delta ? 'delta' : unchanged ? 'read' : 'full');
    } catch (e) {
      if (e instanceof DialogOpen || /^Waiting for the user/.test(e.message)) throw e;       // (the page asks a question, or the user has not answered: the call ends there, as a page's would)
      const dead = /is stale or not found|gone/i.test(e.message);
      if (dead) for (const [id, f] of framesOf.get(tabId) ?? []) if (f.iframe === iframe) framesOf.get(tabId).delete(id);
      if (!told.has(iframe)) continue;                                      // (one that was read before and is not named now: nothing to say of it)
      why = /^The user did not allow/.test(e.message) ? 'the user has not allowed that site' : dead ? 'it is gone' : /Cannot access|extensions gallery|blocked/i.test(e.message) ? 'extensions cannot read it' : e.message.length < 60 ? e.message : 'it could not be read';
    }
    out = putFrame(out, iframe, lines, why, delta);
  }
  return delta ? { delta: out } : out;
}
// find in each frame of another site that is worth reading (the first with a match answers): its matches, said to be in that frame.
async function inFrames(tabId, s, query) {
  for (const iframe of (await call(tabId, 'wideFrames', [])).slice(0, FRAMES_MAX)) {
    const f = await frameFor(tabId, s, iframe).catch(e => { if (/^Waiting for the user/.test(e.message)) throw e; return null; });
    if (!f) continue;
    const range = take(tabId, RANGE);
    const found = await call(tabId, 'find', [query, range?.floor, f.id], f.id).catch(() => null);
    if (found) listed(tabId, found, range);
    if (found && /^(\d+ match(?:es)? for|\d+ of \d+ matches for)/.test(found)) return `In the frame of another site ${iframe}:\n${found}`;
  }
  return null;
}
async function readFrame(tabId, f, a, mode) {
  const range = take(tabId, RANGE);
  const r = await call(tabId, 'readPage', [a.filter || 'interactive', FRAME_CHARS, Date.now() - (drove.get(tabId) || 0), mode, Date.now() + PAGE_DEADLINE, false, range?.floor, f.id], f.id);
  const text = r.delta ?? r;
  listed(tabId, text, range);
  const own = l => /[[(]ref_f\d+_\d+[\])]/.test(l);
  if (mode === 'delta') return r.delta !== undefined ? text.split('\n').filter(l => /^[+~-] /.test(l)) : text.split('\n').filter(own).map(l => `+ ${l}`);       // (a frame seen the first time lists all: all new)
  return /^Unchanged since your last read_page/.test(text) ? [] : text.split('\n').filter(l => l.trim());
}
function putFrame(text, iframe, lines, why, delta) {
  const all = text.split('\n'), i = all.findIndex(l => l.includes(`[${iframe}] (cross-origin; its controls follow)`));
  if (why) {
    if (i >= 0) all[i] = all[i].replace('(cross-origin; its controls follow)', `(cross-origin, not readable: ${why}; use a screenshot and coordinates)`);
    return all.join('\n');
  }
  if (!lines.length) return text;
  if (i >= 0) all.splice(i + 1, 0, ...lines); else all.push(...lines);          // (not in this delta: told before; what changed in the frame comes at its end)
  const out = all.join('\n');
  return delta ? out.replace(/^Page now: no new or changed[^\n]*/, NEW_OR_CHANGED) : out;
}

// Where a ref is, in the top viewport, scrolled to: the page script that has the element says (a frame's in its own coordinates, and then inTop makes them the page's).
async function where(tabId, s, ref, look) {
  const fid = frameOf(ref);
  if (!fid) return call(tabId, 'locate', [ref, look]);
  const f = framesOf.get(tabId)?.get(fid);
  if (!f) throw new Error(`${ref.replace(/^\W*|\W*$/g, '')} is stale or not found. Re-read the page.`);
  const address = () => hrefOf(tabId, fid).catch(() => { throw new Error(`${ref.replace(/^\W*|\W*$/g, '')} is stale or not found: its frame is gone. Re-read the page.`); });
  f.href = await address();
  for (let i = 0; await s?.allow?.(f.href); i++) {                    // (as in frameFor)
    if (i === 3) throw new Error(`${ref.replace(/^\W*|\W*$/g, '')} is stale or not found: its frame kept moving. Re-read the page.`);
    f.href = await address();
  }
  const loc = await inTop(tabId, ref, await call(tabId, 'locate', [ref, look]));
  loc.frameRef = ref;                                  // (the check before a click looks at this ref again, after the user's answer, as it first did)
  return loc;
}
// A place in a frame of another site (its own coordinates) as it is in the top viewport: where its iframe is, added; what is over the iframe there, if it is not the iframe, as `covered`
// (the click would land on that); and the frame's own page for the check before an action (a payment frame asks whatever its buttons say), as the iframe line says it.
async function inTop(tabId, ref, loc) {
  const f = framesOf.get(tabId)?.get(frameOf(ref)), key = String(ref).replace(/^\W*|\W*$/g, '');
  const box = f && await call(tabId, 'frameBox', [f.iframe, [loc.x, loc.y]]).catch(() => ({ gone: true }));
  if (!box || box.gone) throw new Error(`${key} is stale or not found: its frame is gone. Re-read the page.`);
  loc.x += box.x; loc.y += box.y;
  if (loc.rect) { loc.rect.x += box.x; loc.rect.y += box.y; }
  if (box.covered && !loc.covered) loc.covered = box.covered;
  f.frame = box.frame;
  if (loc.seen && !loc.seen.error) loc.seen = { ...loc.seen, frame: box.frame };
  return loc;
}
// What an input reaches, as the page script says (aim in content.js): for a control of a frame of another site, with the frame's own page added. ref: a ref, or { frame, at }: the point,
// in a frame of another site, of what has no ref (an option of a list there).
export async function aimIn(tabId, ref, at, withNear) {
  const own = typeof ref === 'object' ? ref : null, fid = own ? own.frame : frameOf(ref);
  const v = await call(tabId, 'aim', [own ? null : ref ?? null, own ? own.at : at ?? null, !!withNear], fid);
  // A key goes to what has the focus: when the page says that is a frame of another site that is read, the frame says what it is.
  const keys = !ref && !at && v?.frame ? await focusedFrame(tabId, v.id) : 0;
  if (keys) {
    const inner = await call(tabId, 'aim', [null, null, !!withNear], keys);
    return inner ? { ...inner, frame: v.frame } : v;
  }
  const f = fid && framesOf.get(tabId)?.get(fid);
  return f?.frame && v && !v.error ? { ...v, frame: f.frame } : v;
}
// The number of the frame of another site that is read whose iframe is the element the page calls `id`, or 0. (What the page calls an iframe is asked once, and kept with its frame.)
async function focusedFrame(tabId, id) {
  for (const [fid, f] of framesOf.get(tabId) ?? []) if ((f.id ??= (await call(tabId, 'aim', [f.iframe]).catch(() => null))?.id) === id) return fid;
  return 0;
}

// A read or a lookup by coordinates gives out refs. Each takes a range of numbers of its own before it asks the page, so that two of them
// in flight (two tabs read in the same turn) cannot give out the same one: the calls run in parallel, and a counter read when each is
// asked for would be the same. 3000 is more refs than a listing of 40000 characters can hold.
const RANGE = 3000;
function take(tabId, size) {
  const sp = spaceOf.get(tabId);
  if (!sp) return undefined;
  const floor = sp.next;
  sp.next += size;
  return { floor, end: sp.next };
}

// The numbers a reply gave out: the one ref each line of its listing carries (`role "name" [ref_N]`, or a field's `error "..." (ref_N)`), read
// up to the page's own text. A name, a value or a line of the page can say "[ref_N]" as well: that is the page's words, not a number it was
// given, and a page that prints [ref_99999999999999999999] would carry the counter of every tab of the session off with it. The name is
// skipped as the JSON string it is, so what it says cannot pass for the ref after it; nothing at or above 1e9 is a number it gave out.
const GIVEN = /^(?:[+~-] )? *[a-z]+(?: "(?:[^"\\]|\\.)*")? [[(]ref_(?:f\d+_)?(\d+)[\])]/;
function given(text) {
  const refs = [];
  for (const line of text.split('\n')) {
    if (line === 'Page text:' || line === 'New page text:') break;
    const n = Number(GIVEN.exec(line)?.[1]);
    if (n < 1e9) refs.push(n);
  }
  return refs;
}

// The refs a reply gives are this tab's from now on; the next number is above them.
// The part of its range that the call did not use goes back, unless another range was taken since: a gap is only left where reads overlapped.
function listed(tabId, text, range) {
  const sp = spaceOf.get(tabId);
  if (!sp) return;
  const mine = sp.listed.get(tabId) || sp.listed.set(tabId, new Set()).get(tabId);
  for (const n of given(text)) { mine.add(n); if (n > sp.top) sp.top = n; if (n >= sp.next) sp.next = n + 1; }
  if (range && sp.next === range.end) sp.next = Math.max(range.floor, sp.top + 1);
}

// A ref that another tab of the session was given, used on this one: told where it is from (a ref of the tab itself, or one nobody
// was given, is left for the page to say: stale). Asked before the tool runs.
export async function foreign(s, tabId, a, linked) {
  const sp = space(s);
  for (const r of [a.ref, a.start_ref]) {
    const n = Number(/^\W*(?:ref_?)?(?:f\d+_)?(\d+)\W*$/i.exec(String(r ?? '').trim())?.[1]);
    if (!n) continue;
    if (sp.listed.get(tabId)?.has(n)) {
      // Given in this tab and in another (a page from before the ranges numbers its own tab): without tabId it could be either.
      const also = [...sp.listed].filter(([t, set]) => t !== tabId && set.has(n)).map(([t]) => t);
      if (also.length && a.tabId == null) throw new Error(`ref_${n} was given in tabs ${[tabId, ...also].join(' and ')}: pass tabId to say which`);
      continue;
    }
    const owner = [...sp.listed].find(([t, set]) => t !== tabId && set.has(n))?.[0];
    if (owner == null) continue;
    const name = async t => {
      const x = await chrome.tabs.get(t).catch(() => null), due = x && await s.due?.(x.url || x.pendingUrl);       // (a page that the user has not allowed is not quoted)
      return `${t}${x ? ` (${due ? `not allowed by the user yet — ${due.host}` : JSON.stringify(clipTitle(x.title))}${linked?.has(t) ? ', a link opened it' : ''})` : ''}`;
    };
    throw new Error(`ref_${n} is from tab ${await name(owner)}, not this call's tab ${await name(tabId)}. Pass tabId: ${owner} to use it there, or read_page to list this tab's refs.`);
  }
}
const clipTitle = t => ((t || '(untitled)').length > 40 ? (t || '').slice(0, 39) + '…' : t || '(untitled)');

// wait: until the page has taken the move. Only a hover needs that; whatever follows a move (a press, a wheel turn) is taken
// after it, in order, and a background tab holds a lone move for seconds.
async function moveTo(tabId, loc, wait = false) {
  // Smooth waits for the cursor to land; fast lets the short glide finish while the action runs.
  const shown = Promise.all([loc.rect && ov(tabId, 'highlight', [loc.rect]), ov(tabId, 'move', [loc.x, loc.y, pace === 'fast'], 800)]);
  if (pace === 'smooth') await shown;
  lastPos.set(tabId, { x: loc.x, y: loc.y });
  const moved = cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: loc.x, y: loc.y });
  if (wait) await moved; else moved.catch(() => {});
}

// Every input that does something goes through gate(): the service worker looks at what the input is about to reach, the page as it is at that moment, and asks the user when settings say
// so (see "asking before an action" in sw.js). It throws to refuse. Whatever tool led here (a click, type with a ref, a drag, a dropdown picked by form_input, an upload that clicks, a key
// in a sequence), a press is looked at where it is made, at the point it is made at: not at what the call said it was about.
const gate = (s, tabId, step) => s.gate(tabId, step);

async function click(tabId, loc, s, { button = 'left', clickCount = 1 } = {}) {
  await moveTo(tabId, loc);
  await gate(s, tabId, { act: 'click', at: [loc.x, loc.y], clicks: clickCount, button, ...(loc.frameRef ? { frameRef: loc.frameRef } : {}), ...(loc.seen !== undefined ? { seen: [loc.seen], seenAt: loc.seenAt } : {}) });
  for (let i = 1; i <= clickCount; i++) {
    await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: loc.x, y: loc.y, button, clickCount: i });
    await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: loc.x, y: loc.y, button, clickCount: i });
  }
  ov(tabId, 'ripple', [loc.x, loc.y]);
  ov(tabId, 'highlight', [null]);
}

const KEYS = {
  Enter: [13, '\r'], Tab: [9], Escape: [27], Backspace: [8], Delete: [46], Space: [32, ' '],
  ArrowUp: [38], ArrowDown: [40], ArrowLeft: [37], ArrowRight: [39],
  PageUp: [33], PageDown: [34], Home: [36], End: [35],
};
// Names models use for them (Down, Return, Esc, PgDn ...) and any spelling of the names above.
const KEY_NAMES = {
  ...Object.fromEntries(Object.keys(KEYS).map(k => [k.toLowerCase(), k])),
  down: 'ArrowDown', up: 'ArrowUp', left: 'ArrowLeft', right: 'ArrowRight', return: 'Enter', esc: 'Escape', del: 'Delete',
  pgup: 'PageUp', pgdn: 'PageDown', pgdown: 'PageDown', spacebar: 'Space',
};
const EDIT_COMMANDS = { a: 'selectAll', c: 'copy', v: 'paste', x: 'cut', z: 'undo' };
// The modifiers, and the other names models use for them ("controlormeta" is the Mac's command key, elsewhere ctrl). The gate in sw.js reads them too: see isTyped there.
const MOD = { alt: 1, option: 1, ctrl: 2, control: 2, meta: 4, cmd: 4, command: 4, super: 4, win: 4, controlormeta: /Mac/.test(navigator.platform) ? 4 : 2, shift: 8 };

async function pressKey(tabId, combo) {
  const parts = combo.split('+');
  let key = parts.pop();
  let modifiers = 0;
  for (const m of parts) {
    if (!Object.hasOwn(MOD, m.toLowerCase())) throw new Error(`unknown modifier ${JSON.stringify(m)} in ${JSON.stringify(combo)}: use ctrl, shift, alt or cmd`);
    modifiers |= MOD[m.toLowerCase()];
  }
  if (key.length > 1) key = KEY_NAMES[key.toLowerCase()] ?? key;
  const named = KEYS[key];
  const single = key.length === 1;
  if (!named && !single) throw new Error(`unknown key ${JSON.stringify(key)}`);       // (quoted whole: the action log leaves quoted words out)
  const keyCode = named ? named[0] : key.toUpperCase().charCodeAt(0);
  const text = named ? named[1] : (modifiers & 6 ? undefined : key);
  const code = named ? (key === 'Space' ? 'Space' : key) : /[a-z]/i.test(key) ? 'Key' + key.toUpperCase() : /\d/.test(key) ? 'Digit' + key : undefined;
  const edit = modifiers & 8 && key.toLowerCase() === 'z' ? 'redo' : EDIT_COMMANDS[key.toLowerCase()];
  const commands = (modifiers & 6) && single && edit ? [edit] : undefined;
  const base = { modifiers, windowsVirtualKeyCode: keyCode, key: key === 'Space' ? ' ' : key, code };
  await cdp(tabId, 'Input.dispatchKeyEvent', { ...base, type: text ? 'keyDown' : 'rawKeyDown', text, commands });
  await cdp(tabId, 'Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
}

// What the action log says of a call's keys: a key the tool has a name for (Enter, Tab, ctrl+a) by that name; any other (a letter, a digit, a word that is no key at all) only counted, because
// keys sent one by one can be a password.
function keysSay(keys) {
  const named = [];
  let chars = 0;
  for (const k of keys.split(/\s+/).filter(Boolean)) {
    const parts = k.split('+'), last = parts.pop();
    const mods = parts.every(m => Object.hasOwn(MOD, m.toLowerCase())), shortcut = parts.some(m => /^(ctrl|control|cmd|meta|command|controlormeta|super|win)$/i.test(m));
    if (mods && (Object.hasOwn(KEY_NAMES, last.toLowerCase()) || (shortcut && [...last].length === 1))) named.push(k);       // (ctrl+a is a shortcut, not a letter)
    else chars += mods && [...last].length === 1 ? 1 : [...k].length;                                                         // (a letter, with shift or alt or without; else whatever was written)
  }
  return [named.length && named.slice(0, 8).join(' ') + (named.length > 8 ? ' …' : ''), chars && `${chars} character${chars === 1 ? '' : 's'}`].filter(Boolean).join(' + ');
}

// What a key of each printable character of a US keyboard is (its code and virtual key code), so that a page that reads a key event as it reads a person's gets one.
const PUNCT = { ' ': ['Space', 32], '`': ['Backquote', 192], '~': ['Backquote', 192], '-': ['Minus', 189], '_': ['Minus', 189], '=': ['Equal', 187], '+': ['Equal', 187],
  '[': ['BracketLeft', 219], '{': ['BracketLeft', 219], ']': ['BracketRight', 221], '}': ['BracketRight', 221], '\\': ['Backslash', 220], '|': ['Backslash', 220],
  ';': ['Semicolon', 186], ':': ['Semicolon', 186], "'": ['Quote', 222], '"': ['Quote', 222], ',': ['Comma', 188], '<': ['Comma', 188], '.': ['Period', 190], '>': ['Period', 190],
  '/': ['Slash', 191], '?': ['Slash', 191] };
const SHIFTED_DIGITS = ')!@#$%^&*(';
function keyOf(c) {
  if (/[a-z]/i.test(c)) return { code: 'Key' + c.toUpperCase(), vk: c.toUpperCase().charCodeAt(0) };
  if (/\d/.test(c)) return { code: 'Digit' + c, vk: c.charCodeAt(0) };
  const d = SHIFTED_DIGITS.indexOf(c);
  if (d >= 0) return { code: 'Digit' + d, vk: 48 + d };
  const p = PUNCT[c];
  return p ? { code: p[0], vk: p[1] } : { code: undefined, vk: c.charCodeAt(0) };
}
// Text of up to KEYED_MAX printable ASCII characters is typed key by key, into a field that is known to have the focus: a page that listens for keydown, keypress or keyup (a tag box
// that shows its suggestions on keyup, a mask, a search that waits for a pause) gets them, as it does from a person. Long text, a newline, a character that is not on a US keyboard, and
// a focus that is not a field (a key there is a page's shortcut, not text) go in as one insertion, as before.
const KEYED_MAX = 80;
const keyed = text => text.length <= KEYED_MAX && /^[\x20-\x7e]+$/.test(text);

async function typeText(tabId, text, s, look, field = false) {
  await gate(s, tabId, { act: 'type', ...look });                       // (into what has the focus now: a click before it may have moved it; look: what has it, as the call that watched it said)
  if (!field || !keyed(text)) {
    // Short strings are inserted in small chunks so the typing is visible; long ones go in at once.
    if (pace !== 'smooth' || text.length > 80) return cdp(tabId, 'Input.insertText', { text });
    for (let i = 0; i < text.length; i += 3) {
      await cdp(tabId, 'Input.insertText', { text: text.slice(i, i + 3) });
      await sleep(12);
    }
    return;
  }
  // The events go out one after the other without waiting for each answer: the browser takes them in the order they were sent, and the call costs one wait, not one for each.
  const sent = [];
  for (const [i, c] of [...text].entries()) {
    const k = keyOf(c), base = { key: c, code: k.code, windowsVirtualKeyCode: k.vk, modifiers: 0 };
    const down = cdp(tabId, 'Input.dispatchKeyEvent', { ...base, type: 'keyDown', text: c, unmodifiedText: c }), up = cdp(tabId, 'Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
    if (pace === 'smooth') { await down; await up; if (i % 3 === 2) await sleep(12); } else sent.push(down, up);       // (smooth: a character at a time, so that the typing is seen)
  }
  await Promise.all(sent);
}

// Press at one point, glide to another, release. HTML5 drag-and-drop is intercepted through CDP and
// replayed as drag events, because a synthetic mouse can't drive the OS drag loop.
async function drag(tabId, from, to, s) {
  const st = attached.get(tabId);
  await moveTo(tabId, from);
  await gate(s, tabId, { act: 'drag', from: [from.x, from.y], to: [to.x, to.y], ...(from.seen !== undefined && to.seen !== undefined ? { seen: [from.seen, to.seen], seenAt: Math.min(from.seenAt, to.seenAt) } : {}) });       // (a drag that starts and ends on one control is a click on it)
  await cdp(tabId, 'Input.setInterceptDrags', { enabled: true });
  let dragData = null;
  st.drag = d => { dragData = d; };
  try {
    await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', clickCount: 1 });
    const steps = 12;
    const anim = ov(tabId, 'move', [to.x, to.y], 900);
    for (let i = 1; i <= steps; i++) {
      const x = from.x + (to.x - from.x) * i / steps, y = from.y + (to.y - from.y) * i / steps;
      await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1 });
      if (dragData) break;
      await sleep(16);
    }
    await anim;
    lastPos.set(tabId, { x: to.x, y: to.y });
    if (dragData) {                                   // HTML5 drag: replay as drag events at the target
      for (const type of ['dragEnter', 'dragOver', 'drop']) {
        await cdp(tabId, 'Input.dispatchDragEvent', { type, x: to.x, y: to.y, data: dragData });
      }
    } else {
      await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: to.x, y: to.y, button: 'left', buttons: 1 });
    }
    await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: to.x, y: to.y, button: 'left', clickCount: 1 });
    return dragData ? 'html5' : 'mouse';
  } finally {
    st.drag = null;
    await cdp(tabId, 'Input.setInterceptDrags', { enabled: false }).catch(() => {});
  }
}

// Scroll until `text` is on screen: first look for it in the page (a long page has it all in the DOM, and it is scrolled to at
// once), else scroll a screen and look again (a virtualized list only has the row once it is near). Bounded by SCREENS, and it
// stops where the page does. The page's own scroll events are sent from inside it (seek), so it works in a tab nobody is looking at.
const SCREENS = 20;
async function scrollToText(tabId, text, loc, up) {
  const q = JSON.stringify(text), screens = n => `${n} screen${n === 1 ? '' : 's'}`;
  let n = 0, still = 0;
  for (;;) {
    const r = await call(tabId, 'seek', [text, loc.x, loc.y, up ? -1 : 1, n < SCREENS]).catch(e => {      // the last look only looks
      throw /not a function/.test(e.message) ? new Error('scroll to_text needs this page reloaded: it was open before the extension was updated') : e;
    });
    drove.set(tabId, Date.now());
    if (r.found) {
      const way = r.way && r.way !== (up ? -1 : 1) ? `${r.way > 0 ? 'down' : 'up'} ` : '';          // it was the other way
      return r.found === 'here' && !n ? `${q} is already on screen.` : `Scrolled ${n ? `${screens(n)} ${up ? 'up' : 'down'} ` : way}to ${q}.`;
    }
    if (r.hidden) return `${q} is in the page but not shown (inside something collapsed or hidden): open that first, then scroll to it.`;
    const other = r.room ? ` It looked ${up ? 'up' : 'down'} only: scroll_direction "${up ? 'down' : 'up'}" looks the other way.` : '';
    if (n >= SCREENS) return `${q} not found after ${screens(n)} (the limit): scroll further, or try other words.`;
    if (r.moved) { n++; still = 0; } else if (++still >= 2) return `${q} not found after ${screens(n)}: that is the end of the page.${other}`;
    await sleep(r.moved ? 120 : 300);          // a page that draws its rows (or loads more) on scroll needs a moment
  }
}

// The pixel size of a JPEG, from its header (which is in the first few kilobytes, before the picture's data).
function jpegSize(b64) {
  const b = Uint8Array.from(atob(b64.slice(0, 32768)), c => c.charCodeAt(0));
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) { i++; continue; }
    if (b[i + 1] >= 0xc0 && b[i + 1] <= 0xc3) return { w: (b[i + 7] << 8) | b[i + 8], h: (b[i + 5] << 8) | b[i + 6] };
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
  }
  return null;
}

// Chrome's "started debugging this browser" bar comes with the debugger and takes some 60 px off the tab, growing for about 1.5 s. What is drawn shrinks a
// frame ahead of what the page is told, so for that long the page's idea of its height is a few pixels more than there is, a clip made from it runs past the
// drawn part, and at one image pixel per CSS pixel Chrome wraps the picture around (the bottom strip is the top of the page again; 5 of 16 first screenshots
// of a tab in front, at scale 1; at scale 2 or another zoom the picture is taken afresh and nothing wraps). So then the viewport is asked for as it is drawn.
const BAR_MS = 2000;
// How long a screenshot of a tab that is not in front lets the page finish what it is doing first (lazy images on their way, a transition under way).
const SETTLE = 1500;
async function screenshot(tabId) {
  const t0 = Date.now(), left = () => Math.max(1000, PAGE_DEADLINE - (Date.now() - t0));      // the page deadline is counted from here: the wait below is part of it
  // The tab in front draws all the time and what it shows is what the user sees, so there is nothing to wait for: only a tab drawn for this call (drawing()) is let settle.
  // (An older content script has no such function; a page that does not answer, being frozen or busy, is not waited for: its screenshot fails at the deadline.)
  if (awake.get(tabId)?.ready) await withTimeout(call(tabId, 'settled', [SETTLE]).catch(() => {}), SETTLE + 300);
  await ov(tabId, 'visible', [false]);
  try {
    // One try: the metrics, and the picture taken from them.
    const shoot = async () => {
      const m = await inPage(tabId, 'Page.getLayoutMetrics', {}, left());
      const vv = m.cssVisualViewport;
      // The clip is in the browser's own units, which are the CSS pixels times the page zoom (125% at 1.25), and the image comes out `scale` times as many pixels
      // as the clip has, times the display's scale factor (2 on a Retina display). One image pixel per CSS pixel, as the reply says, is scale 1 / devicePixelRatio
      // (the zoom times the display's factor, which the metrics give in the device pixels of the layout viewport). At zoom 1 on a 1x display all of it is 1.
      const zoom = m.visualViewport?.zoom > 0 ? m.visualViewport.zoom : 1;
      const dpr = m.layoutViewport?.clientWidth / m.cssLayoutViewport?.clientWidth;
      const flat = Date.now() - (attached.get(tabId)?.at ?? 0) < BAR_MS && Math.abs(dpr - 1) < 1e-6 && Math.abs((m.visualViewport?.scale ?? 1) - 1) < 1e-6;
      const { data } = await inPage(tabId, 'Page.captureScreenshot', {
        format: 'jpeg', quality: 60,
        ...(flat ? {} : { clip: { x: vv.pageX * zoom, y: vv.pageY * zoom, width: vv.clientWidth * zoom, height: vv.clientHeight * zoom, scale: dpr > 0 && Number.isFinite(dpr) ? 1 / dpr : 1 } }),
      }, left());
      const size = jpegSize(data);
      return { data, size, says: flat && size ? { w: size.w, h: size.h } : { w: Math.round(vv.clientWidth), h: Math.round(vv.clientHeight) } };
    };
    let got = await shoot();
    // A picture that is not the size the reply says was made from metrics that had changed or were not right: they are read again, and it is taken once more.
    if (got.size && (Math.abs(got.size.w - got.says.w) > 1 || Math.abs(got.size.h - got.says.h) > 1)) got = await shoot();
    return { data: got.data, mimeType: 'image/jpeg', width: got.says.w, height: got.says.h };
  } finally {
    await ov(tabId, 'visible', [true]);
  }
}

// ---------- arguments ----------
export const ACTIONS = ['left_click', 'double_click', 'triple_click', 'right_click', 'hover', 'left_click_drag', 'type', 'key', 'scroll', 'wait', 'screenshot'];
// The action a call means: "click" is left_click, and any case, dash or space does for the underscore ("Double-click").
export const actionOf = a => {
  const k = String(a.action ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  return k === 'click' ? 'left_click' : k;
};
// A url that arrives wrapped in JSON, as weak models write it ('{"url":"https://x"}', '"https://x"'), is the address inside; any other is left as it is.
// (bridge/compat.js does the same, for an older extension.)
export const urlOf = v => {
  const t = typeof v === 'string' ? v.trim() : '';
  if (!/^[{"]/.test(t)) return v;
  try {
    const j = JSON.parse(t), u = typeof j === 'string' ? j : j?.url;
    return typeof u === 'string' ? urlOf(u.trim()) : v;
  } catch { return v; }
};
// A missing or misnamed argument is told in one line with what to write, before anything is done: never a JavaScript error from inside a tool.
export function usage(name, a) {
  const pair = c => Array.isArray(c) && c.length === 2 && c.every(Number.isFinite);
  if (a.expect != null) { const bad = expectProblem(a.expect); if (bad) return bad; }          // (before the action: an expect that cannot be checked is not found out after it)
  switch (name) {
    case 'navigate': return a.url ? null : 'navigate needs url, e.g. {url: "https://example.com"} (or "back", "forward")';
    case 'find': return String(a.query ?? '').trim() ? null : 'find needs query, e.g. {query: "Add to cart"}';
    case 'read_page': return a.within == null || (typeof a.within === 'string' && a.within.trim()) ? null : 'read_page within is a ref, e.g. {within: "ref_51"}: it lists only what is inside that element';
    case 'download': {
      const given = ['url', 'ref', 'id'].filter(k => a[k] != null);
      if (given.length !== 1) return given.length ? `download takes one of url, ref or id, not ${given.join(' and ')}` : 'download needs url, ref or id, e.g. {url: "https://example.com/report.pdf"}, {ref: "ref_3"} (clicks what starts the download) or {id: 12} (waits for a download that a click started)';
      if (a.url != null && (typeof a.url !== 'string' || !a.url.trim())) return 'download url is an address, e.g. {url: "https://example.com/report.pdf"}';
      if (a.id != null && !Number.isInteger(Number(a.id))) return 'download id is the number that a reply gave, e.g. {id: 12}';
      if (a.filename == null) return null;
      return a.url == null ? 'download takes filename only with url, e.g. {url: "https://example.com/q3.csv", filename: "reports/q3.csv"}' : filenameProblem(a.filename);
    }
    case 'form_input': {
      if (a.fields == null) return a.ref && a.value != null ? null : 'form_input needs ref and value, e.g. {ref: "ref_3", value: "text"}';
      const list = fieldsOf(a.fields);
      return Array.isArray(list) && list.length && list.every(f => f && f.ref && f.value != null) ? null : 'form_input fields needs a list of ref and value, e.g. fields: [{ref: "ref_3", value: "text"}]';
    }
    case 'file_upload': return a.ref && Array.isArray(a.paths) && a.paths.length ? null : 'file_upload needs ref and paths, e.g. {ref: "ref_3", paths: ["/path/to/file"]}';
    case 'browser_batch': {
      if (!(Array.isArray(a.actions) && a.actions.length)) return 'browser_batch needs actions, e.g. [{tool: "computer", args: {action: "left_click", ref: "ref_3"}}]';
      for (const [i, x] of a.actions.entries()) {            // an expect that cannot be checked is found before the first action, not at the item that has it
        const bad = x && typeof x === 'object' && (x.expect ?? x.args?.expect) != null && expectProblem(x.expect ?? x.args.expect);
        if (bad) return `browser_batch item ${i + 1}: ${bad}`;
      }
      return null;
    }
    case 'computer': {
      const act = actionOf(a);
      if (!ACTIONS.includes(act)) return `${a.action == null ? 'computer needs action' : `unknown action ${JSON.stringify(a.action)}`}: use ${ACTIONS.join(', ')}`;
      if ((a.coordinate != null && !pair(a.coordinate)) || (a.start_coordinate != null && !pair(a.start_coordinate))) return 'coordinate must be [x, y]: two numbers';
      if (['left_click', 'double_click', 'triple_click', 'right_click', 'hover'].includes(act) && !a.ref && !a.coordinate) return `${act} needs ref (from read_page) or coordinate [x, y]`;
      if (act === 'left_click_drag' && (!(a.start_ref || a.start_coordinate) || !(a.ref || a.coordinate))) return 'left_click_drag needs start_ref or start_coordinate, and ref or coordinate to drop on';
      if (act === 'type' && (a.text ?? a.value) == null) return 'type needs text';
      if (act === 'key' && !String(a.text ?? a.value ?? a.key ?? '').trim()) return 'key needs text, e.g. {action: "key", text: "Escape"}';
      if (act === 'scroll' && a.scroll_direction && !['up', 'down', 'left', 'right'].includes(a.scroll_direction)) return 'scroll_direction must be up, down, left or right';
    }
  }
  return null;
}

// ---------- expect ----------
// A call may say what it must have made true: expect {text, gone, url, ref and value}. It is checked after the action, waiting for the page up to EXPECT_MS (a page answers a
// click late: it fetches, then draws), and said after the action's own reply; if it does not hold the call fails, and the reply says that the action was done and what the
// page shows instead, so that a batch stops there and the agent need not read the page to find out. (bridge/compat.js has expectOf and fieldsOf too, for an older extension.)
export const EXPECT_MS = 3000;
export const expectOf = v => {
  if (typeof v === 'string') return v.trim() ? { text: v } : v;
  if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
  const o = { ...v };
  for (const [to, from] of [['text', 'contains'], ['gone', 'absent'], ['url', 'url_contains']]) if (from in o) { o[to] ??= o[from]; delete o[from]; }
  return o;
};
export const fieldsOf = v => v && typeof v === 'object' && !Array.isArray(v) ? ('ref' in v ? [v] : Object.entries(v).map(([ref, value]) => ({ ref, value }))) : v;       // (one {ref, value} is one field)
const EXPECT_SAYS = 'text, gone, url, or ref with value, e.g. {text: "Thank you"} or {ref: "ref_3", value: "4"}';
// Why this cannot be checked, or null. Not a key it does not have (it would be ignored, and the agent would believe it was checked).
export function expectProblem(v) {
  const w = expectOf(v);
  if (!w || typeof w !== 'object' || Array.isArray(w)) return `expect needs ${EXPECT_SAYS}`;
  const odd = Object.keys(w).find(k => !['text', 'gone', 'url', 'ref', 'value'].includes(k));
  if (odd) return `expect has no ${JSON.stringify(odd)}: it takes ${EXPECT_SAYS}`;
  for (const k of ['text', 'gone', 'url']) if (w[k] != null && (typeof w[k] !== 'string' || !w[k].trim())) return `expect ${k} needs the words to look for, e.g. {${k}: "Thank you"}`;
  if (w.ref != null && w.value == null) return 'expect ref needs value: what that field must show, e.g. {ref: "ref_3", value: "4"}';
  if (w.ref == null && w.value != null) return 'expect value needs ref: the field that must show it, e.g. {ref: "ref_3", value: "4"}';
  if (w.text == null && w.gone == null && w.url == null && w.ref == null) return `expect needs ${EXPECT_SAYS}`;
  return null;
}

// Does the address have these words? Its origin, path and hash are looked in, as it is written and as a browser writes it (%20 is a space); the query string only when what is
// asked has ? = or & in it, or when `query` says so: a page that sends the user to /login?next=/dashboard is not "on /dashboard".
export function urlHas(url, want, query = /[?=&]/.test(want)) {
  let u = null;
  try { u = new URL(url); } catch { /* not an address: all of it */ }
  const dec = t => { try { return decodeURIComponent(t); } catch { return t; } };
  const where = !u || query ? url : u.href.slice(0, u.href.length - u.search.length - u.hash.length) + u.hash;
  const [hay, needles] = [[where, dec(where)], [want, dec(want)]].map(l => l.map(t => t.toLowerCase()));
  return hay.some(h => needles.some(n => h.includes(n)));
}

// One look at the page and the address: what holds ({ key, say, line }: which of the checks, in words, and the line of the page that has the words) and what does not
// (in words), and for what is not on the page whether to say what the page shows (miss).
export async function probe(tabId, want) {
  const met = [], bad = [], miss = {}, q = JSON.stringify;
  if (want.url != null) {
    const url = (await chrome.tabs.get(tabId)).url || '';
    if (urlHas(url, want.url)) met.push({ key: 'url', say: `the address has ${q(want.url)}`, was: `the address had ${q(want.url)}` });
    else bad.push(`the address is ${q(url.length > 100 ? url.slice(0, 99) + '…' : url)}, which has no ${q(want.url)}${urlHas(url, want.url, true) ? ' (it is in the query string only: words with ?, = or & are looked for there)' : ''}`);
  }
  if (want.text != null || want.gone != null || want.ref != null) {
    const r = await withTimeout(call(tabId, 'expects', [want]).catch(e => {
      if (e instanceof DialogOpen) throw e;
      if (/not a function/.test(e.message)) throw new Error('expect needs this page reloaded: it was open before the extension was updated');
      return { error: e.message };                                                         // (a page that is changing: look again)
    }), 1500);
    if (r === undefined) bad.push('the page did not answer in time (it may be busy, loading or frozen)');
    else if (r.error) bad.push(r.error);
    else {
      if (want.text != null) {
        miss.text = !r.text.found;
        if (r.text.found) met.push({ key: 'text', say: `text ${q(want.text)}`, was: `text ${q(want.text)} was on the page`, line: r.text.line }); else bad.push(`text ${q(want.text)} is not on the page`);
      }
      if (want.gone != null) {
        if (r.gone.found) bad.push(`${q(want.gone)} is still on the page${r.gone.line ? ` (${q(r.gone.line)})` : ''}`); else met.push({ key: 'gone', say: `${q(want.gone)} is gone` });
      }
      if (want.ref != null) {
        if (r.field.ok) met.push({ key: 'field', say: `${r.field.desc} shows ${q(r.field.shows)}`, was: `${r.field.desc} showed ${q(r.field.shows)}` }); else bad.push(r.field.error || `${r.field.desc} shows ${q(r.field.shows)}, not ${q(String(want.value))}`);
      }
    }
  }
  return { ok: !bad.length, met, bad, miss };
}
// What already held before the action: a check that passes for that reason proves nothing, and is said so (a result that was there from the last time).
export async function beforehand(tabId, want) {
  try { return new Set((await probe(tabId, want)).met.map(m => m.key)); } catch { return new Set(); }
}
// Look until it holds or EXPECT_MS is up; if it does not hold, what the page shows (its messages and the lines that have the words) goes with it.
export async function verify(tabId, want, before = new Set(), ms = EXPECT_MS) {
  const end = Date.now() + ms;
  let got = await probe(tabId, want);
  while (!got.ok && Date.now() < end) { await sleep(Math.min(150, Math.max(0, end - Date.now()))); got = await probe(tabId, want); }
  if (!got.ok && got.miss.text) got.seen = await withTimeout(call(tabId, 'glance', [want.text]).catch(() => null), 1500) || '';
  // (Not for gone: a spinner that has not come up yet is gone too, and that is how it is meant.)
  got.met = got.met.map(m => ({ ...m, held: m.key !== 'gone' && before.has(m.key) }));
  return got;
}
// What a check that holds comes to, in a line. One that held before the action proves nothing about it (the result of the last time, a page that did not change), and is not
// called ok: a model that reads "Expect ok" goes on as if the action had worked.
export function verdict(got) {
  const fresh = got.met.filter(m => !m.held).map(m => m.line ? `${m.say} (the page says ${JSON.stringify(m.line)})` : m.say).join('; ');
  const held = got.met.filter(m => m.held).map(m => `${m.was} before the action`).join('; ');
  return !held ? `Expect ok: ${fresh}.` : !fresh ? `Expect not proven: ${held}, so this does not show the action worked.` : `Expect ok: ${fresh}. Not proven: ${held}.`;
}

// A dropdown the page draws (a div, a button that opens a list: no <select>) is chosen the way a user does it, with real clicks: open it if it is closed, click the option
// that says `value` (as it says it: not one that only has the words, and not one of several), and say what the control shows now. A list this call opened is closed again if the
// page leaves it up (a list of checkboxes stays open after a tick, over what is below it). It is only picked if the page took it: nothing changed is an error, so that a batch
// stops and the agent does not go on as if it were set. What the page says is given in part (a long option, a long value): the reply is not the page.
const shortly = (t, n = 80) => t.length > n ? t.slice(0, n - 1) + '…' : t;
async function pick(tabId, a, loc, s, rec) {
  const want = String(a.value), q = JSON.stringify(shortly(want));
  if (!want.trim()) throw new Error(`${loc.desc} is a dropdown: form_input needs the text of the option to choose, and the value is empty`);
  const look = async () => {
    const c = await call(tabId, 'choices', [a.ref, want, Date.now() - (drove.get(tabId) || 0)]);
    if (c.hit && frameOf(a.ref)) {
      c.hit.frameRef = { frame: frameOf(a.ref), at: [c.hit.x, c.hit.y] };       // (the check before its click looks at its own point, in the frame that has it)
      await inTop(tabId, a.ref, c.hit);
    }
    return c;
  };
  const url = async () => (await chrome.tabs.get(tabId)).url, urlBefore = await url();
  let c = await look();
  const was = c.value, wasBeside = c.beside, opened = !c.open;
  if (c.says && opened) return `already shows ${JSON.stringify(shortly(c.value))}`;                // set, not toggled
  if (opened) {
    if (loc.covered) throw covered(coveredSays(loc, 'set'), loc, rec);       // (a click would press what covers it)
    await click(tabId, loc, s);
    await settle(tabId);
    c = await look();
  }
  let up = c.open, said, failed;                                                     // up: the list is there now (not once the page has gone on to another page)
  try {
    if (!c.hit) {
      if (!c.options.length) throw new Error(`${loc.desc} did not open a list of options: click it and read_page to see what it does`);
      throw new Error(c.twice.length ? `${q} is the text of ${c.twice.length} options of ${loc.desc}${c.twice.some(Boolean) ? ` (${c.twice.map(g => g || 'no group').join(', ')})` : ''}: form_input cannot tell them apart. Click the one you want`
        : `no option ${q} in ${loc.desc}; options: ${c.options.map(o => shortly(o)).join(', ')}${c.more ? ', …' : ''}`);
    }
    const text = JSON.stringify(shortly(c.hit.text));
    if (c.hit.selected === true) said = `already ${text} (selected)`;                      // a checkbox clicked again would be cleared
    else {
      if (c.hit.covered) throw covered(coveredSays(c.hit, 'set'), c.hit, rec);
      await click(tabId, c.hit, s);
      await settle(tabId);
      const after = () => look().catch(e => { if (/stale or not found|did not respond/.test(e.message)) return null; throw e; });
      const ticked = n => n.hit?.selected === true && (n.hit.box || !n.value);
      const beside = n => !n.open && n.beside && !wasBeside;             // (the list is gone, and the choice is written around the control)
      let now = await after();
      // A page may write the choice a while after its list has gone (after its closing animation, or with a script that it loads at the first pick): it is looked for a little longer.
      for (const end = Date.now() + 2000; now && now.value === was && !ticked(now) && !beside(now) && Date.now() < end;) { await sleep(150); now = await after(); }
      up = !!now?.open;
      const shows = now && JSON.stringify(shortly(now.value));
      // Taken if it shows the choice where it did not before, or a box is ticked now (an option that the page marks may be marked because the pointer is over it).
      if (!now) said = await url() !== urlBefore ? `picked ${text}; the page went on to another page: ${await pageInfo(tabId)}`       // (a filter that applies at once)
        : `picked ${text}, but ${loc.desc} is not on the page now, so it could not be checked (read_page shows what is there)`;                // (drawn again, and not found)
      else if (now.value !== was && now.has) said = `picked ${text}; it shows ${shows} now`;
      else if (ticked(now)) said = `picked ${text}${now.value ? `; it shows ${shows} now` : ''}`;
      else if (now.value !== was) said = `picked ${text}; it shows ${shows} now (it was ${JSON.stringify(shortly(was))})`;
      else if (beside(now)) said = `picked ${text}; it shows beside the control now`;
      else throw new Error(`clicked ${text}, but ${loc.desc} still shows ${shows}: the page did not take it (read_page shows what changed)`);
    }
  } catch (e) { failed = e; }
  const left = opened && up && await shut(tabId, a, look, s);
  if (failed) throw failed;
  return said + (left ? ' (its list is still open: click it to close it)' : '');
}
// Close a list that this call opened and the page left up: click what opens it, as a user does (a page may ignore the first click after a tick: cvbankas.lt), and once more.
// Not Escape: in a dialog it closes the dialog, and the choice with it. True if it is still up.
async function shut(tabId, a, look, s) {
  for (let i = 0; i < 2; i++) {
    try {
      const at = await where(tabId, s, a.ref);                                    // (where it is now: the page may have scrolled to the option)
      if (at.covered) return true;                                                // (a click would press what covers it: the list stays up)
      await click(tabId, at, s);
      await settle(tabId);
      if (!(await look()).open) return false;
    } catch { return false; }                                                          // (the page has gone on, and the list with it)
  }
  return true;
}

// The first number in what was asked of a slider ("1960", "year 1960", "$1,000"), or NaN. A space or a comma with three digits after it parts thousands (1 000, 1,000,000);
// any other comma is a decimal mark ("1,5" is one and a half).
function numberIn(asked) {
  const n = /[-+]?\d+(?:[.,]\d+)*/.exec(asked.replace(/(?<!\d)\d{1,3}(?:\s\d{3})+(?!\d)/g, m => m.replace(/\s/g, '')))?.[0];
  return n ? Number(/^[-+]?\d+(,\d{3})+(\.\d+)?$/.test(n) ? n.replace(/,/g, '') : n.replace(/^([-+]?\d+),(\d+)$/, '$1.$2')) : NaN;
}

// A slider that the page draws (a div with role=slider, a year on a chart) is moved as a person moves it with the keyboard: it has the focus, Home or End when the value is one of its ends,
// else the arrow keys, as many as it takes, looking at what it says its value is as it goes (a step may be 1, or 10, or the page may count the other way). The number is the first in
// what was asked ("1960", "year 1960"); min and max are its ends.
async function slide(tabId, a, loc) {
  const asked = String(a.value), words = asked.trim().toLowerCase();
  const read = () => call(tabId, 'sliderNow', [a.ref]);
  let at = await read();
  const to = ['min', 'minimum', 'lowest'].includes(words) ? at.min : ['max', 'maximum', 'highest'].includes(words) ? at.max : numberIn(asked);
  if (!Number.isFinite(to)) throw new Error(`${loc.desc}: give a number${Number.isFinite(at.min) && Number.isFinite(at.max) ? ` from ${at.min} to ${at.max}` : ''}, or min or max`);
  const say = () => `value set to ${at.now}${at.text && at.text !== String(at.now) ? `; it shows ${JSON.stringify(shortly(at.text, 40))}` : ''}`;
  if (at.now === to) return `already ${at.now}`;
  if (!await call(tabId, 'focusOn', [a.ref])) throw new Error(`${loc.desc} did not take the focus: click it, then use the arrow keys`);
  if (to <= at.min) await pressKey(tabId, 'Home'); else if (to >= at.max) await pressKey(tabId, 'End');
  at = await read();
  for (let round = 0; round < 5 && at.now !== to; round++) {
    let way = to > at.now ? 'ArrowRight' : 'ArrowLeft';
    const first = at.now;
    await pressKey(tabId, way);                                          // (one key first: how far it moves, and which way, is the page's)
    await sleep(40);
    at = await read();
    const step = at.now - first;
    if (!step) throw new Error(`${loc.desc} stays at ${first} when its arrow key is pressed: it is moved some other way (click it, or drag it)`);
    way = (to - at.now) * step > 0 ? way : way === 'ArrowRight' ? 'ArrowLeft' : 'ArrowRight';
    const n = Math.min(150, Math.floor(Math.abs(to - at.now) / Math.abs(step)));
    for (let left = n; left > 0; left -= 50) await Promise.all(Array.from({ length: Math.min(50, left) }, () => pressKey(tabId, way)));
    await sleep(40);
    at = await read();
  }
  if (at.now !== to) throw new Error(`${loc.desc} is at ${at.now} after the arrow keys, not ${to}${at.now < to ? ' (it may stop short of it)' : ''}`);
  return say();
}

// One field of form_input: where it is, what the page says when it is set (a dropdown the page draws is picked with clicks). With more to do after it (the next field, the next
// action of a batch), text typed into a box that offers a list is not a choice made: that is a failure, so that they are not done on it.
async function setField(tabId, a, s, more = false, looked = false, rec) {
  const loc = await where(tabId, s, a.ref, 'ref'), seenAt = Date.now();                 // (with what the ref is, for the check before it is set)
  rec.el = rec.el ? `${rec.el}, ${subject(loc)}` : subject(loc);                        // (several fields: each in turn)
  await begin(tabId, s, `Setting ${loc.desc}`);
  await moveTo(tabId, loc);
  if (!looked) await gate(s, tabId, { act: 'set', ref: a.ref, ...(loc.seen !== undefined ? { seen: [loc.seen], seenAt } : {}) });       // (looked: the fields of a list were all looked at before the first was set)
  let r = await orDialog(tabId, call(tabId, 'setValue', [a.ref, a.value])) ?? 'the page opened a dialog';
  if (r?.pick) r = await pick(tabId, a, loc, s, rec);
  else if (r?.slide) r = await slide(tabId, a, loc);
  else if (r?.tab) {                                      // a date typed in a box that opens a calendar counts when the box loses the focus: as a person does it, with Tab
    await pressKey(tabId, 'Tab');
    await sleep(60);
    const now = await call(tabId, 'shownNow', [a.ref]).catch(() => null);
    r = `value set, and Tab pressed so that the page takes it${now ? `; the field shows ${JSON.stringify(shortly(now, 60))}` : ''}`;
  }
  ov(tabId, 'ripple', [loc.x, loc.y]);
  ov(tabId, 'highlight', [null]);
  if (more && /\(typed only: pick an option/.test(r)) throw new Error(`${loc.desc}: the text is typed, but no option is picked: click an option of its list`);
  return `${loc.desc}: ${r}`;
}

// Is a frame of this address in the tab's own process? The tab's frame tree lists those that are: a frame of another site has a process of its own, and is not in it.
async function inProcess(tabId, href) {
  const origin = new URL(href).origin, has = n => n.frame.securityOrigin === origin || !!n.childFrames?.some(has);
  return has((await cdp(tabId, 'Page.getFrameTree')).frameTree);
}

// ---------- tools ----------
// Each returns a string, or { text, image }.
export const tools = {
  async navigate(tabId, a, s, rec) {
    await attach(tabId);
    const url = a.url;
    await begin(tabId, s, url === 'back' || url === 'forward' ? `Going ${url}` : `Opening ${url}`);
    await watchNet(tabId);
    if (url === 'back' || url === 'forward') {
      const h = await cdp(tabId, 'Page.getNavigationHistory');
      const e = h.entries[h.currentIndex + (url === 'back' ? -1 : 1)];
      if (!e) throw new Error(`no ${url} history`);
      await inTime(cdp(tabId, 'Page.navigateToHistoryEntry', { entryId: e.id }));
    } else {
      const full = /^[a-z]+:/i.test(url) ? url : 'https://' + url;
      const r = await inTime(cdp(tabId, 'Page.navigate', { url: full }));
      if (r.isDownload) {       // (the browser answers net::ERR_ABORTED)
        const t = await chrome.tabs.get(tabId), due = await s.due?.(t.url || t.pendingUrl);       // (the page it stays on was not looked at: said as tabs_context says a tab)
        rec.stays = true;
        return `${full} is a file, not a page: Chrome downloads it instead of opening it, and this tab stays on ${due ? `(not allowed by the user yet) — ${due.host}` : await pageInfo(tabId)}`;
      }
      if (r.errorText) throw new Error(`navigation failed: ${r.errorText}`);
    }
    await settle(tabId, 150, 15000, NAV_WAIT);
    await begin(tabId, s, 'Opened page');
    return 'Navigated. ' + await pageInfo(tabId);
  },

  // `now` is the service worker asking for the listing it appends after an action: only what is new or changed since the
  // agent last saw the page, or everything when `full`. Called by the agent, it lists everything, or says nothing changed
  // since its last call.
  async read_page(tabId, a, s) {
    await begin(tabId, s, 'Reading page');
    const redo = unseen.delete(tabId);                // a listing that was never delivered: the page counts it as shown, this one is whole
    const within = a.within == null ? '' : String(a.within).trim();
    const mode = a.full || redo || within ? 'full' : a.now ? 'delta' : 'read';
    // 40000 is readPage's own default size; the time since the last input, the mode, when we stop waiting, whether this is the listing
    // that follows an action (it adds the page's text) and the next ref number of the session go after it, so an older content.js ignores
    // them (and answers with the whole listing, which is read as one).
    const range = take(tabId, RANGE);
    // A part of the page is read where it is: in the frame a ref of a frame is in. A listing is cut short (cap, 20000 characters; 12000 after an action; a part read with within, 30000): see foldRows in content.js.
    let into = 0;
    if (within && frameOf(within)) {
      const known = framesOf.get(tabId)?.get(frameOf(within));
      if (!known) throw new Error(`${within} is in a frame of another site that is not listed now: read_page lists it again`);
      into = (await frameFor(tabId, s, known.iframe)).id;
    }
    let r = await call(tabId, 'readPage', [a.filter || 'interactive', 40000, Date.now() - (drove.get(tabId) || 0), mode, Date.now() + PAGE_DEADLINE, !!a.now, range?.floor, into || undefined, within ? { within, hard: 30000 } : { cap: a.now ? 12000 : 20000 }], into);
    listed(tabId, r.delta ?? r, range);
    if (!into) r = await withFrames(tabId, s, a, mode, r);                // (a frame of another site that the page's listing names: its controls, under its line)
    const tree = r.delta ?? r;
    const was = told.get(tabId), info = await pageInfo(tabId), loading = stillLoading(tabId);
    if (r.delta) {                      // a delta lists controls only: say when the title or address is not what the agent was last given
      if (info === was) return loading ? `${tree}\n${loading}` : tree;
      const [head, ...rest] = tree.split('\n');
      return [head, `Page: ${info}`, ...rest, ...(loading ? [loading] : [])].join('\n');
    }
    const page = `${info}\n${tree || '(no interactive elements found)'}${loading ? `\n${loading}` : ''}`;
    return a.now ? `Page now:\n${page}` : page;
  },

  async get_page_text(tabId, a, s) {
    await begin(tabId, s, 'Reading text');
    const t = await call(tabId, 'pageText', []);
    return `${await pageInfo(tabId)}\n${t}`;
  },

  // A search of the page by what it says (find in content.js). The refs it gives out are this tab's from now on, as a read's are.
  async find(tabId, a, s) {
    const query = String(a.query);
    await begin(tabId, s, `Looking for ${JSON.stringify(query.length > 30 ? query.slice(0, 29) + '…' : query)}`);
    const range = take(tabId, RANGE);
    const found = await call(tabId, 'find', [query, range?.floor]).catch(e => {
      throw /not a function/.test(e.message) ? new Error('find needs this page reloaded: it was open before the extension was updated') : e;
    });
    listed(tabId, found, range);
    // What the page has no words of may be in a frame of another site that is worth reading (a consent wall): looked for there, and said so.
    if (/^(Nothing on the page matches|No control or heading has)/.test(found)) {
      const hits = await inFrames(tabId, s, query).catch(e => { if (/^Waiting for the user/.test(e.message)) throw e; return null; });       // (the question is still open: not "nothing matches")
      if (hits) return hits;
      const loading = stillLoading(tabId);                // (the page may not have drawn it yet)
      if (loading) return `${found}\n${loading}`;
    }
    return found;
  },

  async form_input(tabId, a, s, rec) {
    await attach(tabId);
    if (a.fields == null) { rec.note = valueSays(a.value); return setField(tabId, a, s, a.inBatch, false, rec); }
    // Several fields in one call: each as form_input sets one, each result said. The first that fails ends it (what follows may need it: a dropdown that shows the next field),
    // and the reply says which were not set. A page that opens a dialog meanwhile ends it too, and the dialog is the end of the reply.
    const list = fieldsOf(a.fields), lines = [];
    rec.note = `${list.length} field${list.length === 1 ? '' : 's'}`;
    for (const f of list) await gate(s, tabId, { act: 'set', ref: f.ref });          // all of them are looked at before the first is set: a refusal leaves the form as it was
    for (const [i, f] of list.entries()) {
      try { lines.push(`${i + 1}. ${await setField(tabId, { ref: f.ref, value: f.value }, s, true, true, rec)}`); } catch (e) {
        const later = list.length - i - 1;
        if (e instanceof DialogOpen) { lines.push(`${i + 1}. ${f.ref}: the page opened a dialog${later ? `; ${later} later field(s) not set` : ''}`); return lines.join('\n'); }
        lines.push(`${i + 1}. ${f.ref}: FAILED ${e.message}`);
        if (later) lines.push(`Stopped; ${later} later field(s) not set.`);
        throw Object.assign(new Error(`Not all fields were set:\n${lines.join('\n')}`), { refusal: e.refusal });
      }
    }
    return lines.join('\n');
  },

  // Put local files into a file input (the ref may be the input, its label, or a wrapper around it).
  async file_upload(tabId, a, s, rec) {
    rec.note = a.paths.map(p => String(p).split('/').pop()).join(', ');                 // (the names of the files, not what is in them)
    // Without "Allow access to file URLs", which a store install starts without, Chrome refuses the files ("Not allowed"), after whatever was clicked for them. No extension can ask for it.
    if (!await chrome.extension.isAllowedFileSchemeAccess()) throw new Error('Not attached: Chrome gives a page no file from this extension while its "Allow access to file URLs" is off. Ask the user to turn it on: chrome://extensions, Superficial, Details, "Allow access to file URLs". Chrome restarts the extension when they do: after that, open the page again and attach the files.');
    await attach(tabId);
    const loc = await where(tabId, s, a.ref);
    rec.el = subject(loc);
    // A frame of another site has a process of its own, which the interception of the file chooser (below) does not reach: a click there would open the system's own file picker.
    const fid = frameOf(a.ref);
    if (fid && !await inProcess(tabId, framesOf.get(tabId).get(fid).href)) throw new Error(`Not attached: ${loc.desc} is in a frame of another site, which takes no file from here (a click there would open the system's file picker). Ask the user to attach it: request_user.`);
    await begin(tabId, s, `Attaching ${a.paths.length} file(s)`);
    await moveTo(tabId, loc);
    const token = fid ? null : await call(tabId, 'markFileInput', [a.ref]).catch(() => null);       // (an input in a frame cannot be reached by selector from here: its button is clicked, below)
    let direct = false;                                     // (the files were put into the input without a click)
    if (token) {
      try {
        const { root } = await cdp(tabId, 'DOM.getDocument', { depth: 0 });
        const { nodeId } = await cdp(tabId, 'DOM.querySelector', { nodeId: root.nodeId, selector: `[data-sc-file="${token}"]` });
        if (nodeId) {                                       // (0: it is in a shadow root, where a selector from the document does not look: clicked, below)
          // As the chooser does (below): Chrome would take the first of several files for an input that takes one, and say nothing.
          if (a.paths.length > 1 && !(await cdp(tabId, 'DOM.getAttributes', { nodeId })).attributes.some((v, i) => i % 2 === 0 && v === 'multiple')) throw new Error(`${loc.desc} takes one file; got ${a.paths.length}`);
          await cdp(tabId, 'DOM.setFileInputFiles', { nodeId, files: a.paths });
          direct = true;
        }
      } finally {
        await call(tabId, 'unmark', [token]).catch(() => {});
      }
    }
    if (!direct) {
      // No file input to reach (built on click, as Play Console does, in a shadow root, or inside a frame): click the ref with the
      // file chooser intercepted, so the picker never shows, and hand the files to the input that opened it.
      if (loc.covered) throw covered(coveredSays(loc, 'attached'), loc, rec);
      const st = attached.get(tabId);
      const chooser = new Promise(r => { st.chooser = r; });
      await cdp(tabId, 'Page.setInterceptFileChooserDialog', { enabled: true });
      try {
        await click(tabId, loc, s);
        const c = await withTimeout(chooser, 3000);
        if (!c) throw new Error(`${loc.desc} did not open a file chooser. Use the ref of the upload button or file input, or read_page with filter "all" after opening the upload dialog.`);
        if (c.mode === 'selectSingle' && a.paths.length > 1) throw new Error(`${loc.desc} takes one file; got ${a.paths.length}`);
        await cdp(tabId, 'DOM.setFileInputFiles', { backendNodeId: c.backendNodeId, files: a.paths });
      } finally {
        st.chooser = null;
        await cdp(tabId, 'Page.setInterceptFileChooserDialog', { enabled: false }).catch(() => {});
      }
    }
    ov(tabId, 'ripple', [loc.x, loc.y]);
    return `Attached ${a.paths.map(p => p.split('/').pop()).join(', ')} to ${loc.desc}.`;
  },

  // rec: what the action log keeps of this call (see sw.js): the element it was about, and a note (how much was typed, which keys): never what was typed.
  async computer(tabId, a, s, rec) {
    await attach(tabId);
    const act = actionOf(a);
    let out = '';
    switch (act) {
      case 'left_click': case 'double_click': case 'triple_click': case 'right_click': {
        const loc = await target(tabId, a, true, true, s);
        rec.el = subject(loc);
        if (loc.covered) throw covered(coveredSays(loc, 'clicked'), loc, rec);
        await begin(tabId, s, `Clicking ${loc.desc}`);
        const urlBefore = (await chrome.tabs.get(tabId)).url;
        await watchNet(tabId);
        await click(tabId, loc, s, { button: act === 'right_click' ? 'right' : 'left',
          clickCount: act === 'double_click' ? 2 : act === 'triple_click' ? 3 : 1 });
        await settle(tabId);
        if (a.ref && loc.off === false && loc.submits) await working(tabId, a.ref);
        const t = await chrome.tabs.get(tabId);
        out = `Clicked ${loc.desc}${loc.over ? ` (the click went to ${loc.over}, which is on top of it)` : ''}.` + (t.url !== urlBefore ? ` Page changed: ${await pageInfo(tabId)}` : '');
        break;
      }
      case 'left_click_drag': {
        const [from, to] = await dragEnds(tabId, a, s);
        rec.el = `${subject(from)} → ${subject(to)}`;
        for (const end of [from, to]) if (end.covered) throw covered(coveredSays(end, 'dragged'), end, rec);
        await begin(tabId, s, `Dragging ${from.desc} to ${to.desc}`);
        const kind = await drag(tabId, from, to, s);
        await settle(tabId);
        out = `Dragged ${from.desc} to ${to.desc} (${kind} drag).`;
        break;
      }
      case 'hover': {
        const loc = await target(tabId, a, true, false, s);
        rec.el = subject(loc);
        await begin(tabId, s, `Hovering ${loc.desc}`);
        await moveTo(tabId, loc, true);
        out = `Hovering ${loc.desc}.`;
        break;
      }
      case 'type': {
        stirred.delete(tabId);                                // (said of this text only)
        const text = a.text ?? a.value;                       // models write value for text as often as text
        rec.note = valueSays(String(text));
        const asked = held.get(tabId);
        if (asked?.type === 'prompt') {                       // the answer to the page's question, given with Enter
          rec.el = 'a prompt dialog';
          asked.text = String(text);
          out = `Typed ${asked.text.length} chars into the prompt: Enter accepts it, Escape cancels.`;
          break;
        }
        if (a.ref || a.coordinate) {
          const loc = await target(tabId, a, true, true, s);
          rec.el = subject(loc);
          if (loc.covered) throw covered(`${coveredSays(loc, 'typed')} (form_input sets it without a click.)`, loc, rec);
          await begin(tabId, s, `Typing into ${loc.desc}`);
          await click(tabId, loc, s);
          if (a.clear) await pressKey(tabId, 'ctrl+a');
        } else await begin(tabId, s, 'Typing');
        const typed = String(text);
        const watched = await withTimeout(call(tabId, 'watch', [a.ref ?? null, true]).catch(() => null), 700), seenAt = Date.now();       // (to tell afterwards whether the text reached the field, and what has the focus now; an older page script has no such thing, and says nothing)
        if (!rec.el || watched?.seen?.field) rec.el = seenSubject(watched?.seen) || rec.el;       // (what has the focus, when no ref said; a secret field is said to be one whichever look found it out)
        const inFrame = !!watched?.seen?.frame && !!await focusedFrame(tabId, watched.seen.id);       // (as for a key: the check looks into the frame, see aimIn)
        await ov(tabId, 'typing', [typed]);
        await typeText(tabId, typed, s, watched?.seen !== undefined && !inFrame ? { seen: [watched.seen], seenAt } : undefined, watched?.seen?.editable === true);
        // Text that went nowhere is not "Typed 1 chars.": a reply that reads as success sent a model back to read the page and try again. Text that went in and is not in the box
        // (a widget took it) says what the box shows: a model that types it again, or sets it with form_input, has it twice.
        const said = await withTimeout(call(tabId, 'landed', [typed], frameOf(a.ref)).catch(() => null), 1500) || {};
        if (said.lost) throw new Error(`Typed ${typed.length} chars, but ${said.lost}`);
        if (said.stirred) stirred.add(tabId);                  // the page drew something while it was typed to (suggestions, a count): the reply lists what is new, as a click's does
        out = `Typed ${typed.length} chars${said.note ? `; ${said.note}` : ''}.`;
        break;
      }
      case 'key': {
        unmoved.delete(tabId);                                // (said of this key only: not of an earlier one, whose reply was never made)
        const keys = String(a.text ?? a.value ?? a.key).trim();            // as for type: models write value, or key, for text
        rec.note = keysSay(keys);
        const asked = held.get(tabId);
        if (asked) {                                          // only an answer got through (dispatchTool): Enter accepts, Escape cancels
          rec.el = `a ${asked.type} dialog`;
          const accept = answerKey(a) === 'Enter';
          const failed = await cdp(tabId, 'Page.handleJavaScriptDialog', { accept, ...(accept && asked.type === 'prompt' ? { promptText: asked.text } : {}) }).then(() => '', e => e.message);
          if (failed && !/no dialog is showing/i.test(failed)) throw new Error(`could not answer the ${asked.type}: ${failed}`);       // (it stays held: it may well be open)
          held.delete(tabId);
          if (failed) {                                       // the browser says none is open: it was closed where this worker did not hear it
            out = `The ${asked.type} was already closed: the page is not waiting on it any more. Page: ${await pageInfo(tabId)}`;
            break;
          }
          drove.set(tabId, Date.now());
          await settle(tabId);
          out = `Pressed ${keys}: ${accept ? 'accepted' : 'cancelled'} the ${asked.type}. Page: ${await pageInfo(tabId)}`;
          break;
        }
        await begin(tabId, s, `Pressing ${keys}`);
        const view = look => withTimeout(call(tabId, 'view', [look]).catch(() => null), 700);       // (null: an older page script has none, or the page is busy: then nothing is said about it)
        const was = await view(true), seen = was?.seen, seenAt = Date.now();                        // (the look at what has the focus comes with it: the first key is gated on that)
        rec.el = seenSubject(seen);
        if (was) delete was.seen;
        const inFrame = !!seen?.frame && !!await focusedFrame(tabId, seen.id);       // (then the check looks into the frame, see aimIn, and not with the look of the page)
        const list = keys.split(/\s+/);
        await watchNet(tabId);
        for (const [i, k] of list.entries()) {
          // Each key is looked at when it is pressed, at what has the focus then (an Enter after a Tab is on the control the Tab came to). A refusal says which keys were already pressed:
          // the call that comes again sends the rest, not the keys that moved the focus once already.
          try { await gate(s, tabId, { act: 'key', key: k, ...(i === 0 && seen !== undefined && !inFrame ? { seen: [seen], seenAt } : {}) }); } catch (e) {
            if (i && !(e instanceof DialogOpen)) throw Object.assign(new Error(`${e.message} (Already pressed: ${list.slice(0, i).join(' ')}. When you call again, send only the keys that are left: ${list.slice(i).join(' ')}.)`), { refusal: e.refusal });
            throw e;
          }
          await pressKey(tabId, k);
        }
        await settle(tabId);
        const now = was && await view();
        if (now && JSON.stringify(now) === JSON.stringify(was)) unmoved.set(tabId, { frame: !!now.frame });
        out = `Pressed ${keys}. Page: ${await pageInfo(tabId)}`;
        break;
      }
      case 'scroll': {
        const dir = a.scroll_direction || 'down';
        const loc = (a.ref || a.coordinate) ? await target(tabId, a, false, false, s) : { ...(lastPos.get(tabId) || { x: 400, y: 300 }) };
        if (a.ref || a.coordinate) rec.el = subject(loc);
        rec.note = a.to_text ? 'to a text on the page' : dir;
        if (a.to_text) {
          await begin(tabId, s, `Scrolling to ${JSON.stringify(a.to_text)}`);
          out = await scrollToText(tabId, String(a.to_text), loc, dir === 'up');
          lastPos.set(tabId, { x: loc.x, y: loc.y });
          break;
        }
        await begin(tabId, s, `Scrolling ${dir}`);
        await watchNet(tabId);
        const amt = (a.scroll_amount || 3) * 100;
        const [dx, dy] = { up: [0, -amt], down: [0, amt], left: [-amt, 0], right: [amt, 0] }[dir];
        // A tab that is hidden all the same (drawing() could not switch it on) never takes a wheel turn (it would scroll when the tab is shown):
        // scroll its page from inside. (A content script from before scrollAt has no such function: it answers like a tab that is shown.)
        const inside = await call(tabId, 'scrollAt', [loc.x, loc.y, dx, dy]).catch(e => { if (/not a function/.test(e.message)) return false; throw e; });
        if (inside) { lastPos.set(tabId, { x: loc.x, y: loc.y }); drove.set(tabId, Date.now()); }
        else {
          await moveTo(tabId, loc);
          await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseWheel', x: loc.x, y: loc.y, deltaX: dx, deltaY: dy });
          await sleep(200);
        }
        await quiesce(tabId, PENDING_WAIT);                   // (a page that loads more when it is scrolled to: its rows are in the listing that follows)
        out = `Scrolled ${dir}.`;
        break;
      }
      case 'wait': {
        await begin(tabId, s, 'Waiting');
        const seconds = Math.min(10, a.duration || 1);
        rec.note = `${seconds} s`;
        await sleep(seconds * 1000);
        out = a.duration > 10 ? `Waited ${seconds} s, the most that one call can wait (${a.duration} s was asked for).` : 'Waited.';
        break;
      }
      case 'screenshot': {
        const img = await screenshot(tabId);
        return { text: `Screenshot ${img.width}x${img.height} (viewport CSS px; use these as coordinates). ${await pageInfo(tabId)}`, image: img };
      }
    }
    return out;
  },
};
