// What the shim says to the browser extension, whichever version of it is loaded. The extension and this bridge are updated apart (the
// extension only when its owner reloads it), so the slips models make are fixed here, where an older extension gets the fix too (the
// extension fixes them as well, for an older bridge). Keep the two alike: extension/tools.js (actionOf, usage) and content.js (el).
export const ACTIONS = ['left_click', 'double_click', 'triple_click', 'right_click', 'hover', 'left_click_drag', 'type', 'key', 'scroll', 'wait', 'screenshot'];

// "click" is left_click, and any case, dash or space does for the underscore ("Double-click").
export const actionOf = v => {
  const k = String(v ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  return k === 'click' ? 'left_click' : k;
};
// "27", 27, "ref27" and "[ref_27]" are ref_27; anything else is left for the extension to refuse.
export const refOf = v => {
  const n = /^\W*(?:ref_?)?(\d+)\W*$/i.exec(String(v).trim())?.[1];
  return n ? `ref_${n}` : v;
};

// The arguments of a call as the extension should get them: refs written properly, `value` or `key` for the `text` of type and key, and
// each item of a batch in its long form ({tool: "wait"} is {tool: "computer", args: {action: "wait"}}).
export function fix(tool, args = {}) {
  const a = { ...args };
  for (const k of ['ref', 'start_ref']) if (a[k] != null) a[k] = refOf(a[k]);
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
