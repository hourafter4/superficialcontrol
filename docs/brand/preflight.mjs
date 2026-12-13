// Slop pre-flight for Superficial Control: the spec's mechanical rules (docs/brand/review-2026-12-13.md, "Slop pre-flight").
//   node docs/brand/preflight.mjs [label] [--json file]      (SC_ROOT=<dir> scans another checkout, to compare)
// Scans the extension's CSS, HTML and the overlay's inline styles (scope "extension") and the brand sources: the icons, the banner and the
// store images' composition (scope "brand"). Prints the counts and a PASS/FAIL per rule. Colours are classified in OKLCH: a grey is "cool"
// (the zinc ramp, hue 286, chroma up to .016), "pure" (chroma 0) or "tinted" (anything with a colour cast); only status colours and the
// agent's colour (set through --c and --ink) may carry a hue.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.SC_ROOT || path.resolve(here, '../..');

// sRGB hex -> OKLCH (the colour space the grey-family and hue checks measure in)
const hexToRgb = h => { h = h.replace('#', ''); if (h.length === 3) h = [...h].map(c => c + c).join(''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); };
const lin = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
function oklch([r, g, b]) {
  const [R, G, B] = [r, g, b].map(lin);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const C = Math.hypot(a, bb); let H = Math.atan2(bb, a) * 180 / Math.PI; if (H < 0) H += 360;
  return { L, C, H };
}


const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const label = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'run';
const jsonOut = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;

// ---------------------------------------------------------------- the spec's allowances
const SANS = 'system-ui,-apple-system,"segoeui",roboto,sans-serif';
const MONO = 'ui-monospace,"sfmono",menlo,consolas,monospace';
const SCALE = new Set(['0', '8px', '12px', '999px', '50%']);
const STATUS = new Set(['#15803d', '#22c55e', '#dc2626', '#f87171']);          // success and danger, nothing else may be hued
const ELEVATION = '01px2pxrgba(0,0,0,.12),08px24pxrgba(0,0,0,.16)';             // normalised: spaces removed
const AGENT_VARS = /var\(--(c|ink|agent[\w-]*|accent[\w-]*)\b/;

// ---------------------------------------------------------------- sources
function overlayTemplate() {
  const m = read('extension/content.js').match(/sh\.innerHTML = `([\s\S]*?)`;/);
  if (!m) throw new Error('overlay template not found in content.js');
  return m[1];
}
function composeCss() {                                  // the HTML/CSS composed in store/images/render.mjs (not the capture code)
  const js = read('store/images/render.mjs');
  return js.slice(js.indexOf('// ---------------------------------------------------------------- composition'));
}
const SOURCES = {
  extension: [
    ['sidepanel.css', 'css', read('extension/sidepanel.css')],
    ['sidepanel.html', 'html', read('extension/sidepanel.html')],
    ['permission.html', 'html', read('extension/permission.html')],
    ['welcome.html', 'html', read('extension/welcome.html')],
    ['content.js overlay', 'html', overlayTemplate()],
  ],
  brand: [
    ['icon.svg', 'html', read('docs/brand/icon.svg').replace(/#8958FE/gi, 'var(--c)')],        // the mark's ring is LYSIU purple by the spec: read as the agent/brand default
    ['icon-small.svg', 'html', read('docs/brand/icon-small.svg').replace(/#8958FE/gi, 'var(--c)')],
    ['banner.html', 'html', read('docs/brand/banner.html')],
    ['store/images/render.mjs (composition)', 'html', composeCss()],
  ],
};

// ---------------------------------------------------------------- CSS parsing
const stripComments = s => s.replace(/\/\*[\s\S]*?\*\//g, '');
function decls(body) {
  const res = []; let depth = 0, cur = '';
  const push = s => { const m = s.match(/^\s*([a-zA-Z-]+)\s*:\s*([\s\S]+?)\s*$/); if (m) res.push({ prop: m[1].toLowerCase(), val: m[2] }); };
  for (const ch of body) {
    if (ch === '(') depth++; else if (ch === ')') depth--;
    if (ch === ';' && depth === 0) { push(cur); cur = ''; } else cur += ch;
  }
  push(cur);
  return res;
}
function parseCss(css, ctx = '') {
  css = stripComments(css);
  const out = []; let i = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i);
    if (open < 0) break;
    const prelude = css.slice(i, open).trim();
    let depth = 1, j = open + 1;
    while (j < css.length && depth) { if (css[j] === '{') depth++; else if (css[j] === '}') depth--; j++; }
    const body = css.slice(open + 1, j - 1);
    if (/^@(media|supports|layer|keyframes)/.test(prelude)) out.push(...parseCss(body, `${ctx} ${prelude}`.trim()));
    else out.push(...decls(body).map(d => ({ sel: prelude.replace(/\s+/g, ' '), ctx, ...d })));
    i = j;
  }
  return out;
}
// Everything in a file that carries styling, as declarations: <style> blocks, style="" attributes, SVG paint attributes.
function declsOf(kind, text) {
  if (kind === 'css') return parseCss(text);
  const out = [];
  const stripped = text.replace(/<script[\s\S]*?<\/script>/g, '');
  for (const m of stripped.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) out.push(...parseCss(m[1]));
  for (const m of stripped.matchAll(/\sstyle="([^"]*)"/g)) out.push(...decls(m[1]).map(d => ({ sel: '[style]', ctx: '', ...d })));
  const unmarked = stripped.replace(/<svg class="mark"[\s\S]*?<\/svg>/g, '');            // the brand mark may carry the LYSIU purple (spec: "stays as the mark's colour")
  for (const m of unmarked.matchAll(/\s(fill|stroke|stop-color|flood-color)="([^"]*)"/g)) out.push({ sel: 'svg', ctx: '', prop: m[1], val: m[2] });
  for (const m of stripped.matchAll(/\s(rx)="([^"]*)"/g)) out.push({ sel: 'svg', ctx: '', prop: 'svg-rx', val: m[2] });
  return out;
}
const htmlText = text => text.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/g, ' ');

// ---------------------------------------------------------------- helpers
const norm = s => s.toLowerCase().replace(/['"\s]/g, '');
function varsOf(all) {                                   // first definition of every custom property
  const v = new Map();
  for (const d of all) if (d.prop.startsWith('--') && !v.has(d.prop)) v.set(d.prop, d.val);
  return v;
}
function resolve(val, vars, depth = 0) {
  if (depth > 6) return val;
  return val.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^)]*))?\)/g, (m, name, fb) => vars.has(name) ? resolve(vars.get(name), vars, depth + 1) : (fb ?? m));
}
const toHex = ([r, g, b]) => '#' + [r, g, b].map(n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('');
const HUE_NAMES = [[330, 10, 'pink'], [10, 32, 'red'], [32, 50, 'orange'], [50, 100, 'amber'], [100, 165, 'green'], [165, 215, 'teal'], [215, 250, 'sky'], [250, 275, 'blue'], [275, 330, 'violet']];
function classify(hex) {
  const o = oklch(hexToRgb(hex));
  let kind;
  if (o.C < 0.0005) kind = 'pure';                        // exactly achromatic greys (#222, #333, #fafafa): the zinc ramp has a hue (286) even where it is faint
  else if (o.C <= 0.016 && o.H >= 270 && o.H <= 300) kind = 'cool';   // the zinc family
  else if (o.C < 0.06) kind = 'tinted';                  // a grey with a colour cast: violet-tinted, warm
  else kind = 'hued';
  const hue = kind === 'hued' ? HUE_NAMES.find(([a, b]) => a > b ? (o.H >= a || o.H < b) : (o.H >= a && o.H < b))[2] : null;
  const grey = o.C < 0.06 && o.L > 0.04 && o.L < 0.975;  // pure white/black and near-white paper are the endpoints, not greys
  return { kind, hue, grey, ...o };
}
function colourTokens(val) {                              // literal colours in a value, as #rrggbb (alpha ignored)
  const v = val.replace(/url\([^)]*\)/g, '');
  const found = [];
  for (const m of v.matchAll(/#([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{4}|[0-9a-f]{3})\b/gi)) {
    let h = m[1]; if (h.length === 4) h = h.slice(0, 3); if (h.length === 8) h = h.slice(0, 6);
    found.push(toHex(hexToRgb('#' + h)));
  }
  for (const m of v.matchAll(/rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})/gi)) found.push(toHex([+m[1], +m[2], +m[3]]));
  for (const m of v.matchAll(/(?<![\w-])(white|black)(?![\w-])/gi)) found.push(m[1].toLowerCase() === 'white' ? '#ffffff' : '#000000');
  return found;
}
function splitTop(s) { const out = []; let d = 0, cur = ''; for (const ch of s) { if (ch === '(') d++; else if (ch === ')') d--; if (ch === ',' && d === 0) { out.push(cur.trim()); cur = ''; } else cur += ch; } out.push(cur.trim()); return out.filter(Boolean); }
function shadowLayers(d, vars) {
  const val = resolve(d.val, vars);
  if (/^none$/i.test(val.trim())) return [];
  if (d.prop === 'filter') return [...val.matchAll(/drop-shadow\(((?:[^()]|\([^()]*\))*)\)/g)].map(m => m[1]);
  if (d.prop === 'box-shadow' || d.prop === 'text-shadow') return splitTop(val);
  return [];
}
function parseShadow(layer, rawLayer) {
  rawLayer = rawLayer ?? layer;
  const inset = /\binset\b/.test(layer);
  const noColour = layer.replace(/color-mix\((?:[^()]|\([^()]*\))*\)/g, ' ').replace(/(?:rgba?|hsla?)\([^)]*\)/g, ' ').replace(/var\([^)]*\)/g, ' ').replace(/#[0-9a-f]{3,8}\b/gi, ' ');
  const lens = [...noColour.matchAll(/(-?\d*\.?\d+)(px|em|rem)?(?![\w.])/g)].map(m => parseFloat(m[1]));
  const [x = 0, y = 0, blur = 0, spread = 0] = lens;
  const cols = colourTokens(layer);
  const hued = cols.some(c => classify(c).kind === 'hued' || classify(c).kind === 'tinted');
  const agent = AGENT_VARS.test(rawLayer);
  const coloured = hued || agent;
  const glow = (blur > 0 && x === 0 && y === 0) || (coloured && blur > 0);
  const ring = blur === 0 && spread > 0 && x === 0 && y === 0;
  return { inset, x, y, blur, spread, coloured, glow, ring };
}

// ---------------------------------------------------------------- scan one scope
function scan(files) {
  const all = []; const perFile = {};
  for (const [name, kind, text] of files) { const ds = declsOf(kind, text).map(d => ({ ...d, file: name })); all.push(...ds); perFile[name] = { kind, text }; }
  const vars = varsOf(all);

  // colours
  const colours = new Map();                              // hex -> Set(files)
  const chromeColours = new Set();                        // the same, without the agent-identity defaults (--c, --ink)
  const hued = [], agentUses = [], derived = [];
  for (const d of all) {
    if (d.prop === 'svg-rx') continue;
    const isAgentDefault = /^--(c|ink)$/.test(d.prop);
    for (const hex of colourTokens(d.val)) {
      if (!colours.has(hex)) colours.set(hex, new Set());
      colours.get(hex).add(d.file);
      if (!isAgentDefault) chromeColours.add(hex);
      const c = classify(hex);
      if ((c.kind === 'hued' || c.kind === 'tinted') && !STATUS.has(hex) && !isAgentDefault) hued.push({ file: d.file, sel: d.sel, prop: d.prop, hex, kind: c.kind, hue: c.hue });
    }
    if (AGENT_VARS.test(d.val)) agentUses.push({ file: d.file, sel: d.sel, prop: d.prop });
    if (/color-mix\(/.test(d.val)) derived.push({ file: d.file, sel: d.sel, prop: d.prop });
  }
  const cls = [...colours.keys()].map(h => ({ hex: h, ...classify(h) }));
  const greyFamilies = new Set(cls.filter(c => c.grey).map(c => c.kind));
  const hueFamilies = new Set(cls.filter(c => c.kind === 'hued').map(c => c.hue));
  const chromeHues = new Set([...chromeColours].map(classify).filter(c => c.kind === 'hued').map(c => c.hue));

  // radii
  const radii = new Map();
  for (const d of all) {
    if (!/^border(-(top|bottom)-(left|right)|-start-start|-start-end|-end-start|-end-end)?-radius$/.test(d.prop)) continue;
    for (const t of resolve(d.val, vars).split(/[\s/]+/).filter(Boolean)) {
      const k = /^0(px)?$/.test(t) ? '0' : t;
      if (!radii.has(k)) radii.set(k, new Set());
      radii.get(k).add(`${d.file}: ${d.sel}`);
    }
  }
  const offScale = [...radii.keys()].filter(k => !SCALE.has(k));

  // gradients and blur filters
  let gradients = 0, blurs = 0;
  const gradientAt = [];
  for (const d of all) { const n = (d.val.match(/(?:repeating-)?(?:linear|radial|conic)-gradient\(/g) || []).length; if (n) { gradients += n; gradientAt.push(`${d.file}: ${d.sel} ${d.prop}`); } if (/(?<!drop-shadow\()blur\(\s*[\d.]+px/.test(d.val) && /filter/.test(d.prop)) blurs++; }
  for (const [name, { text }] of Object.entries(perFile)) { const n = (text.match(/<(linear|radial)Gradient/g) || []).length; if (n) { gradients += n; gradientAt.push(`${name}: <svg gradient> x${n}`); } }

  // shadows
  const shadows = []; const elevations = new Set();
  const normShadow = t => norm(t).replace(/(?<![\d])0\./g, '.');
  for (const d of all) {
    const layers = shadowLayers(d, vars);
    if (!layers.length) continue;
    const parsed = layers.map(l => ({ file: d.file, sel: d.sel, prop: d.prop, layer: l, ...parseShadow(l, l) }));
    shadows.push(...parsed);
    const el = parsed.filter(p => !p.ring && !p.coloured).map(p => normShadow(p.layer));
    if (el.length) elevations.add(el.join(','));
  }
  const colouredShadows = shadows.filter(s => s.coloured), glowShadows = shadows.filter(s => s.glow);
  const badElevation = [...elevations].filter(e => e !== ELEVATION);

  // fonts
  const stacks = new Map();
  for (const d of all) {
    let fam = null;
    if (d.prop === 'font-family') fam = resolve(d.val, vars);
    else if (d.prop === 'font') { const r = resolve(d.val, vars); const m = r.match(/\d*\.?\d+(?:px|rem|em|pt|%)(?:\s*\/\s*[\d.]+(?:px|rem|em|%)?)?\s+([\s\S]+)$/); if (m) fam = m[1]; }
    if (!fam || /^(inherit|initial|unset)$/.test(fam.trim())) continue;
    const k = norm(fam);
    if (!stacks.has(k)) stacks.set(k, { fam: fam.trim(), uses: 0 });
    stacks.get(k).uses++;
  }
  const badStacks = [...stacks.keys()].filter(k => k !== norm(SANS) && k !== norm(MONO));
  const fontFaces = all.filter(d => d.prop === 'src' && /woff2?/.test(d.val)).length;

  // tracked and uppercase
  const rules = new Map();
  for (const d of all) { const k = `${d.file}|${d.ctx}|${d.sel}`; if (!rules.has(k)) rules.set(k, []); rules.get(k).push(d); }
  let upper = 0, tracked = 0, trackedUpper = 0, monoEyebrow = 0; const trackedAt = [];
  for (const [k, ds] of rules) {
    const up = ds.some(d => d.prop === 'text-transform' && /uppercase/.test(d.val));
    const ls = ds.find(d => d.prop === 'letter-spacing' || (d.prop === 'font' && /letter-spacing/.test(d.val)));
    const lsv = ls ? parseFloat((ls.val.match(/-?\d*\.?\d+(?=\s*(?:em|px))/) || ['0'])[0]) : 0;
    const isTracked = lsv >= 0.02 && /em/.test(ls?.val || '') || lsv >= 0.5 && /px/.test(ls?.val || '');
    const mono = ds.some(d => (d.prop === 'font' || d.prop === 'font-family') && norm(resolve(d.val, vars)).includes('monospace'));
    if (up) upper++;
    if (isTracked) tracked++;
    if (up && isTracked) { trackedUpper++; trackedAt.push(k.replace(/\|\|?/g, ' | ')); }
    if (mono && (up || isTracked)) monoEyebrow++;
  }
  let capsText = 0; const capsAt = [];
  const strings = (name, text) => /\.mjs\b/.test(name)                  // a script: only what is in its quotes can be seen on a page
    ? [...text.matchAll(/(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g)].map(m => m[2].replace(/<[^>]+>|\$\{[^}]*\}/g, ' ')).join(' \n ')
    : htmlText(text);
  for (const [name, { kind, text }] of Object.entries(perFile)) {
    if (kind !== 'html') continue;
    for (const m of strings(name, text).matchAll(/\b[A-Z][A-Z_]{3,}\b(?:\s*·\s*[A-Z_ ]{3,})?|\b[A-Z]{3,}\s+\d\b/g)) { if (['LYSIU', 'CAPTCHA'].includes(m[0].trim())) continue; capsText++; capsAt.push(`${name}: ${m[0].trim()}`); }   // a name and an acronym, not a style
  }

  // emoji in visible text
  let emoji = 0;
  for (const [, { kind, text }] of Object.entries(perFile)) if (kind === 'html') emoji += (htmlText(text).match(/\p{Extended_Pictographic}/gu) || []).length;

  // sizes (information)
  const sizes = new Set();
  for (const d of all) {
    if (d.prop === 'font-size') sizes.add(d.val.trim());
    if (d.prop === 'font') { const m = resolve(d.val, vars).match(/(\d*\.?\d+)px/); if (m) sizes.add(m[1] + 'px'); }
  }

  return {
    colours: colours.size, coloursList: [...colours.keys()].sort(),
    greys: cls.filter(c => c.grey).length, greyFamilies: [...greyFamilies].sort(),
    hueFamilies: [...hueFamilies].sort(), chromeHues: [...chromeHues].sort(), huedColours: cls.filter(c => c.kind === 'hued').map(c => c.hex).sort(),
    tintedColours: cls.filter(c => c.kind === 'tinted').map(c => c.hex).sort(),
    huedOutsideAllowed: hued, agentUses, derivedMixes: derived.length,
    radii: [...radii.keys()].sort((a, b) => parseFloat(a) - parseFloat(b)), offScale,
    gradients, gradientAt, blurFilters: blurs,
    shadows: shadows.length, colouredShadows: colouredShadows.length, glowShadows: glowShadows.length,
    colouredAt: colouredShadows.map(s => `${s.file}: ${s.sel} ${s.prop}`), glowAt: glowShadows.map(s => `${s.file}: ${s.sel} ${s.prop}`),
    elevationShadows: elevations.size, badElevation,
    fontStacks: [...stacks.values()].map(s => `${s.fam} (x${s.uses})`), badStacks: badStacks.length, fontFaces,
    uppercaseRules: upper, trackedRules: tracked, trackedUppercase: trackedUpper, trackedAt, monoEyebrows: monoEyebrow, capsText, capsAt,
    emoji, sizes: [...sizes].sort((a, b) => parseFloat(a) - parseFloat(b)),
  };
}

// ---------------------------------------------------------------- extension-only extras
const fontFiles = fs.existsSync(path.join(ROOT, 'extension/fonts')) ? fs.readdirSync(path.join(ROOT, 'extension/fonts')).filter(f => /\.(woff2?|ttf|otf)$/.test(f)) : [];
const copyFiles = ['extension/sidepanel.html', 'extension/permission.html', 'extension/welcome.html'];
const scriptCopy = ['extension/sidepanel.js', 'extension/permission.js', 'extension/welcome.js', 'extension/onboard.js', 'extension/content.js'];
const prototypeCopy = [
  ...copyFiles.flatMap(f => read(f).split('\n').map((l, i) => ({ f, i: i + 1, l })).filter(x => /prototype/i.test(htmlText(x.l))).map(x => `${x.f}:${x.i}`)),
  ...scriptCopy.flatMap(f => read(f).split('\n').map((l, i) => ({ f, i: i + 1, l })).filter(x => /(['"`])[^'"`\n]*\bprototype\b[^'"`\n]*\1/i.test(x.l) && !/\.prototype\b/.test(x.l)).map(x => `${x.f}:${x.i}`)),
];
const jsEmoji = ['extension/sidepanel.js', 'extension/permission.js', 'extension/welcome.js', 'extension/onboard.js', 'extension/content.js'].flatMap(f => (read(f).match(/\p{Extended_Pictographic}/gu) || []).map(() => f));

// ---------------------------------------------------------------- report
const ext = scan(SOURCES.extension), brand = scan(SOURCES.brand);
const ALLOWED_AGENT_SEL = [/\.sess \.dot/, /^\.dot$/, /\.ring/, /\.edge/, /\.cur/, /\.tag/, /\.hl/, /\.rip/, /\.pill .*\.dot/, /\.ask::before/, /^\.ask:before/, /^svg$/];
const agentMisuse = ext.agentUses.filter(u => !ALLOWED_AGENT_SEL.some(re => re.test(u.sel)));
const checks = (r, name, extra = {}) => {
  const out = [];
  out.push(['no hue outside ink, neutrals, success, danger', r.huedOutsideAllowed.length === 0 && r.tintedColours.length === 0, `${r.huedOutsideAllowed.length} hued literals outside the allowance, ${r.tintedColours.length} tinted greys`]);
  out.push(['one grey family', r.greyFamilies.length <= 1, `grey families: ${r.greyFamilies.join(', ') || 'none'}`]);
  if (extra.agentMisuse) out.push(['agent colour only on agent identity', extra.agentMisuse.length === 0, `${extra.agentMisuse.length} uses of the agent/accent colour outside agent identity`]);
  out.push(['every radius on the scale (0, 8, 12, 999, 50%)', r.offScale.length === 0, `off-scale: ${r.offScale.join(' ') || 'none'}`]);
  out.push(['no gradients', r.gradients === 0 && r.blurFilters === 0, `${r.gradients} gradients, ${r.blurFilters} blur filters`]);
  out.push(['no coloured or glow shadows', r.colouredShadows === 0 && r.glowShadows === 0, `${r.colouredShadows} coloured, ${r.glowShadows} glow`]);
  out.push(['one elevation shadow', r.badElevation.length === 0, `${r.elevationShadows} distinct elevation value(s), ${r.badElevation.length} off-spec`]);
  out.push(['only the two font stacks, no @font-face', r.badStacks === 0 && r.fontFaces === 0, `${r.badStacks} other stacks, ${r.fontFaces} @font-face`]);
  out.push(['no tracked capitals, no caps text, no mono eyebrows', r.trackedUppercase === 0 && r.capsText === 0 && r.monoEyebrows === 0, `${r.trackedUppercase} tracked uppercase rules, ${r.capsText} caps strings, ${r.monoEyebrows} mono eyebrows`]);
  out.push(['no emoji', r.emoji === 0 && (extra.jsEmoji?.length || 0) === 0, `${r.emoji} in markup${extra.jsEmoji ? `, ${extra.jsEmoji.length} in scripts` : ''}`]);
  return out;
};
const swColors = (read('extension/sw.js').match(/const COLORS = (\[\[[\s\S]*?\]\]);/) || [])[1];
const PALETTE = [['#8958FE', 'purple'], ['#2F6FEB', 'blue'], ['#0D9488', 'cyan'], ['#D97706', 'yellow'], ['#DB2777', 'pink']];
const paletteOk = !!swColors && JSON.stringify(eval(swColors).map(([c, g]) => [c.toUpperCase(), g])) === JSON.stringify(PALETTE);
const extChecks = [...checks(ext, 'extension', { agentMisuse, jsEmoji }),
  ['session colours are the spec palette (purple, blue, teal, amber, pink; no red)', paletteOk, swColors ? swColors.replace(/\s+/g, ' ') : 'COLORS not found'],
  ['font files removed', fontFiles.length === 0, `${fontFiles.length} font files in extension/fonts`],
  ['"prototype" out of user copy', prototypeCopy.length === 0, prototypeCopy.join(', ') || 'none']];
const brandChecks = checks(brand, 'brand');

const line = r => `colours ${r.colours} (${r.greys} greys in ${r.greyFamilies.length} families [${r.greyFamilies.join('/')}], ${r.huedColours.length} hued, ${r.chromeHues.length} hue families in chrome [${r.chromeHues.join('/')}]) | radii ${r.radii.length} distinct (${r.offScale.length} off-scale) | gradients ${r.gradients} | shadows ${r.shadows} (${r.colouredShadows} coloured, ${r.glowShadows} glow) | font stacks ${r.fontStacks.length} (${r.badStacks} off-spec) | tracked caps ${r.trackedUppercase} (+${r.capsText} caps strings)`;
const lines = [];
lines.push(`== slop pre-flight: ${label} ==`);
lines.push(`EXTENSION  ${line(ext)}`);
lines.push(`BRAND      ${line(brand)}`);
lines.push('');
for (const [title, r, cs] of [['extension', ext, extChecks], ['brand sources (icons, banner, store images)', brand, brandChecks]]) {
  lines.push(`-- ${title}`);
  for (const [n, ok, d] of cs) lines.push(`  ${ok ? 'PASS' : 'FAIL'}  ${n}  [${d}]`);
}
lines.push('');
lines.push(`extension colours: ${ext.coloursList.join(' ')}`);
lines.push(`extension radii: ${ext.radii.join(' ')}`);
lines.push(`extension font stacks: ${ext.fontStacks.join(' || ')}`);
lines.push(`extension font sizes: ${ext.sizes.join(' ')}`);
lines.push(`extension coloured shadows: ${ext.colouredAt.join('; ') || 'none'}`);
lines.push(`extension glow shadows: ${ext.glowAt.join('; ') || 'none'}`);
lines.push(`extension tracked uppercase rules: ${ext.trackedAt.join('; ') || 'none'}`);
lines.push(`extension caps strings: ${ext.capsAt.join('; ') || 'none'}`);
lines.push(`extension hued literals outside the allowance: ${ext.huedOutsideAllowed.map(h => `${h.hex}@${h.sel}`).join('; ') || 'none'}`);
lines.push(`extension agent/accent colour uses (${ext.agentUses.length}): ${ext.agentUses.map(u => `${u.sel} {${u.prop}}`).join('; ')}`);
lines.push(`extension agent/accent uses outside agent identity: ${agentMisuse.map(u => `${u.sel} {${u.prop}}`).join('; ') || 'none'}`);
lines.push(`extension font files: ${fontFiles.join(' ') || 'none'}`);
lines.push(`brand gradients at: ${brand.gradientAt.join('; ') || 'none'}`);
lines.push(`brand radii: ${brand.radii.join(' ')}`);
const failing = [...extChecks, ...brandChecks].filter(c => !c[1]).length;
lines.push('', `RESULT ${failing === 0 ? 'PASS' : 'FAIL'} (${failing} failing checks)`);
console.log(lines.join('\n'));
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ label, extension: ext, brand, extChecks, brandChecks, agentMisuse, fontFiles, prototypeCopy }, null, 2));
process.exit(0);
