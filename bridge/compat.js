// What the shim says to the browser extension, whichever version of it is loaded. The extension and this bridge are updated apart (the
// extension only when its owner reloads it), so the slips models make are fixed here, where an older extension gets the fix too (the
// extension fixes them as well, for an older bridge). Keep the two alike: extension/tools.js (actionOf, urlOf, usage) and content.js (el).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const ACTIONS = ['left_click', 'double_click', 'triple_click', 'right_click', 'hover', 'left_click_drag', 'type', 'key', 'scroll', 'wait', 'screenshot'];

// "click" is left_click, and any case, dash or space does for the underscore ("Double-click").
export const actionOf = v => {
  const k = String(v ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  return k === 'click' ? 'left_click' : k;
};
// "27", 27, "ref27" and "[ref_27]" are ref_27 (and "[ref_f4_27]" is ref_f4_27, a control of a frame); anything else is left for the extension to refuse.
export const refOf = v => {
  const m = /^\W*(?:ref_?)?(?:(f\d+)_)?(\d+)\W*$/i.exec(String(v).trim());
  return m ? `ref_${m[1] ? `${m[1].toLowerCase()}_` : ''}${m[2]}` : v;
};

// "123" is the tab 123: the extension knows its tabs by number, and told "123" says that it is not in this session.
export const tabOf = v => typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v;

// A url that arrives wrapped in JSON, as weak models write it ('{"url":"https://x"}', '"https://x"'), is the address inside; any other is left as it is.
export const urlOf = v => {
  const t = typeof v === 'string' ? v.trim() : '';
  if (!/^[{"]/.test(t)) return v;
  try {
    const j = JSON.parse(t), u = typeof j === 'string' ? j : j?.url;
    return typeof u === 'string' ? urlOf(u.trim()) : v;
  } catch { return v; }
};

// What an agent means by `expect`: a string is text that must be on the page; an object says text, gone, url, or ref with the value that field must show (and the
// words models write for them: contains, absent, url_contains). Anything else is left for what checks it to refuse. extension/tools.js has the same, for an older bridge.
export const expectOf = v => {
  if (typeof v === 'string') return v.trim() ? { text: v } : v;
  if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
  const o = { ...v };
  for (const [to, from] of [['text', 'contains'], ['gone', 'absent'], ['url', 'url_contains']]) if (from in o) { o[to] ??= o[from]; delete o[from]; }
  return o;
};
// fields as models write it: a list of {ref, value}, or {"ref_3": "x", "ref_4": "y"}.
export const fieldsOf = v => v && typeof v === 'object' && !Array.isArray(v) ? ('ref' in v ? [v] : Object.entries(v).map(([ref, value]) => ({ ref, value }))) : v;       // (one {ref, value} is one field)

// The arguments of a call as the extension should get them: refs written properly, `value` or `key` for the `text` of type and key, a url without
// the JSON around it, a tabId as a number, and each item of a batch in its long form ({tool: "wait"} is {tool: "computer", args: {action: "wait"}}).
export function fix(tool, args = {}) {
  const a = { ...args };
  for (const k of ['ref', 'start_ref']) if (a[k] != null) a[k] = refOf(a[k]);
  if (a.tabId != null) a.tabId = tabOf(a.tabId);
  if ((tool === 'navigate' || tool === 'tabs_create') && a.url != null) a.url = urlOf(a.url);
  if (a.expect != null) a.expect = expectOf(a.expect);
  if (tool === 'form_input' && a.fields != null) {
    a.fields = fieldsOf(a.fields);
    if (Array.isArray(a.fields)) a.fields = a.fields.map(f => f && typeof f === 'object' && f.ref != null ? { ...f, ref: refOf(f.ref) } : f);
  }
  if (tool === 'computer' && a.action != null) {
    a.action = actionOf(a.action);
    if (a.action === 'type') a.text ??= a.value;
    if (a.action === 'key') a.text ??= a.value ?? a.key;
  }
  if (tool === 'browser_batch' && Array.isArray(a.actions)) {
    a.actions = a.actions.map(item => {
      if (!item || typeof item !== 'object' || !item.tool) return item;
      const { tool: t, args: inner, ...flat } = item, act = actionOf(t);
      return ACTIONS.includes(act) ? { tool: 'computer', args: fix('computer', { action: act, ...flat, ...inner }) } : { tool: t, args: fix(t, { ...flat, ...inner }) };
    });
  }
  return a;
}

// Arguments only a newer extension understands. One that does not would ignore the argument and say it did the job (to_text on an older
// one just scrolls a screen), so they are sent only to an extension that says it has them: `tabs_context` with caps: true answers
// "sc-caps {...}" from a newer one, and with its list of tabs from an older one.
const needs = (tool, a) => [...(tool === 'computer' && a.to_text != null ? ['to_text'] : []), ...(tool === 'find' ? ['find'] : []), ...(tool === 'download' ? ['download'] : []),
  ...(tool === 'read_page' && a.within != null ? ['within'] : []), ...(a.expect != null ? ['expect'] : []), ...(tool === 'form_input' && a.fields != null ? ['fields'] : [])];
async function abilities(client) {
  if (client.caps?.length) return client.caps;                 // asked once when it said something; an older one is asked again: it may have been reloaded
  const [first] = await client.call('tabs_context', { caps: true });
  const said = /^sc-caps (\{.*\})$/.exec(first?.text ?? '')?.[1];
  return client.caps = said ? JSON.parse(said).caps : [];
}

// The paths of a file_upload, looked at on the machine that has the files: Chrome takes one that is not there, or a folder, puts an unreadable empty
// file in the input, and the tool says "Attached". "~/" is the home folder.
const filesOf = paths => paths.map(p => {
  const file = String(p).startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : String(p);
  if (path.isAbsolute(file)) try { if (fs.statSync(file).isFile()) return file; } catch { /* not there */ }
  throw new Error(`file_upload: ${JSON.stringify(p)} is not a file on this computer: give the absolute path of one that exists`);
});

// fix() and a refusal of what cannot work (on either side): the arguments to send.
export async function prepare(client, tool, args) {
  const a = fix(tool, args);
  if (tool === 'computer' && a.action === 'key' && a.text == null) throw new Error('key needs text, e.g. {action: "key", text: "Escape"}');       // (an older extension ends in a TypeError)
  for (const c of [{ tool, args: a }, ...(tool === 'browser_batch' ? a.actions ?? [] : [])]) if (c?.tool === 'file_upload' && Array.isArray(c.args.paths)) c.args.paths = filesOf(c.args.paths);
  const need = [...new Set([...needs(tool, a), ...(tool === 'browser_batch' ? (a.actions ?? []).flatMap(i => needs(i?.tool, i?.args ?? {})) : [])])];
  if (need.length) {
    const have = await abilities(client);
    const missing = need.filter(c => !have.includes(c));
    if (missing.length) throw new Error(`this browser's Superficial Control is older than this tool: reload the extension to use ${missing.join(', ')}`);
  }
  return a;
}
