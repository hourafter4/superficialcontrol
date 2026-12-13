// WCAG contrast audit of rendered text. `auditTree` runs inside a page (or in an extension's isolated world, over the overlay's closed
// shadow root): it measures every piece of visible text against the background it is really drawn on. `summarize` folds the rows into
// one line per colour pair. Used by docs/brand/screens.mjs --contrast=<file>.
//   Required: 4.5:1, or 3:1 for text of 18 px and up.

// Self-contained on purpose: it is sent to the page as source.
export function auditTree(root) {
  const parse = c => {
    let m = c.match(/^rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
    if (m) return [+m[1], +m[2], +m[3], m[4] == null ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : +m[4]];
    m = c.match(/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/);
    if (m) return [m[1] * 255, m[2] * 255, m[3] * 255, m[4] == null ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : +m[4]];
    return null;
  };
  const lum = ([r, g, b]) => [r, g, b].map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const hex = c => '#' + c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
  const parentOf = e => e.parentElement || (e.getRootNode() instanceof ShadowRoot ? e.getRootNode().host : null);
  const backdrop = e => {                                       // what is behind an element: its ancestors' backgrounds, composed
    const layers = [];
    for (let n = e; n; n = parentOf(n)) {
      const bg = parse(getComputedStyle(n).backgroundColor);
      if (bg && bg[3] > 0) { layers.push(bg); if (bg[3] >= 1) break; }
    }
    return layers.reverse().reduce((base, [r, g, b, a]) => [base[0] * (1 - a) + r * a, base[1] * (1 - a) + g * a, base[2] * (1 - a) + b * a], [255, 255, 255]);
  };
  const opacityOf = e => { let o = 1; for (let n = e; n; n = parentOf(n)) o *= +getComputedStyle(n).opacity; return o; };
  const rows = [];
  const add = (e, text, fgCss, kind) => {
    const cs = getComputedStyle(e), fg = parse(fgCss);
    if (!fg || !text.trim() || cs.visibility === 'hidden' || e.matches(':disabled')) return;
    if (![...e.getClientRects()].some(r => r.width > 0 && r.height > 0)) return;
    const bg = backdrop(e), a = fg[3] * opacityOf(e);
    const eff = [0, 1, 2].map(i => bg[i] * (1 - a) + fg[i] * a);
    const size = parseFloat(cs.fontSize);
    rows.push({ el: e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).join('.') : '') + (e.id ? '#' + e.id : ''),
      text: text.trim().replace(/\s+/g, ' ').slice(0, 36), kind, fg: hex(eff), bg: hex(bg), size, weight: +cs.fontWeight, ratio: ratio(eff, bg), need: size >= 18 ? 3 : 4.5 });
  };
  for (const e of root.querySelectorAll('*')) {
    if (e.matches('script,style,option')) continue;
    const own = [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.data).join(' ');
    if (own.trim()) add(e, own, getComputedStyle(e).color, 'text');
    if (e.matches('input,textarea')) {
      if (e.value && e.type !== 'checkbox') add(e, e.type === 'password' ? 'password' : e.value, getComputedStyle(e).color, 'value');
      else if (e.placeholder) add(e, e.placeholder, getComputedStyle(e, '::placeholder').color, 'placeholder');
    }
    if (e.matches('select') && e.selectedOptions[0]) add(e, e.selectedOptions[0].text, getComputedStyle(e).color, 'value');
  }
  return rows;
}

// One line per distinct (foreground, background, size class): the lowest ratio and where it was seen.
export function summarize(audits) {
  const pairs = new Map();
  for (const { surface, scheme, rows } of audits) {
    for (const r of rows) {
      const k = `${scheme}|${r.fg}|${r.bg}|${r.need}`;
      const p = pairs.get(k) || { scheme, fg: r.fg, bg: r.bg, need: r.need, ratio: r.ratio, seen: [], count: 0 };
      p.count++; p.ratio = Math.min(p.ratio, r.ratio);
      const where = `${surface}: ${r.el} "${r.text}"`;
      if (p.seen.length < 2 && !p.seen.includes(where)) p.seen.push(where);
      pairs.set(k, p);
    }
  }
  return [...pairs.values()].sort((a, b) => a.ratio - b.ratio);
}
