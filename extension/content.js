// Injected on demand into the ISOLATED world. Page scripts cannot see window.__sc or the ref map.
// Two jobs: (1) read the page as a compact accessibility-style tree with stable refs,
// (2) draw the agent overlay (page ring, animated cursor, highlight, click ripple, status pill).
(() => {
  if (window.__sc) return;

  // ---------- refs + page reading ----------
  const refOf = new WeakMap();      // element -> "ref_N"
  const byRef = new Map();          // "ref_N" -> WeakRef(element)
  let nextRef = 1;

  const INTERACTIVE = new Set(['draggable', 'link', 'button', 'textbox', 'searchbox', 'checkbox', 'radio', 'combobox',
    'slider', 'switch', 'tab', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'treeitem', 'option', 'spinbutton', 'listbox']);
  const CONTROLS = 'a[href],button,input,select,textarea,[role=button],[role=link],[tabindex]';
  const LIVE = '[role=alert],[role=status],[aria-live],output';
  const LANDMARK = new Set(['heading', 'navigation', 'main', 'form', 'dialog', 'list', 'listitem',
    'table', 'row', 'cell', 'img', 'banner', 'contentinfo', 'region', 'article']);

  // The cells of an open date picker (its days, its months, its years) are spans and table cells with a click handler: no role, no tab stop, so they were not controls to the tree, and
  // the way to a date that a page asks for was a calendar that nothing could be clicked in. pickCells finds them in the dialog or grid that is being listed; they are buttons, named for
  // what they are ("1 March 2022").
  let pickerOn = false;
  let cells = new WeakMap();      // element -> its name (made again with each listing: a picker that draws its next month in the same spans has other days in them)

  // What is a control by itself keeps its own role when the page's role is not one that the listing takes as a control: a <button role=gridcell> (the days of a date picker),
  // role=none or <a href role=listitem> would be left out.
  const NATIVE = 'button,a[href],input,select,textarea,summary';

  function role(el) {
    if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') return null;   // read through, never a leaf
    if (pickerOn && cells.has(el)) return 'button';
    let r = el.getAttribute('role');
    if (r && el.matches(NATIVE) && !INTERACTIVE.has(r.trim().toLowerCase().split(/\s+/)[0])) r = null;
    // Whatever the page made it of (a button, a div), a control that opens a list of choices is a combobox: it shows one, and it has options.
    if (el.getAttribute('aria-haspopup') === 'listbox' && (!r || r === 'button') && !['SELECT', 'INPUT', 'TEXTAREA'].includes(el.tagName)) return 'combobox';
    // A range is a slider, whatever role the page gave it (store.steampowered.com's price range says role=button: it was a nameless button with no value, minimum or maximum).
    // Else its first word: a line break or a no-break space in the attribute would write lines of its own into a reply.
    if (r) return el.tagName === 'INPUT' && el.type === 'range' ? 'slider' : r.trim().toLowerCase().split(/\s+/)[0];
    const tag = el.tagName.toLowerCase();
    switch (tag) {
      case 'a': return el.hasAttribute('href') ? 'link' : null;
      case 'button': case 'summary': return 'button';
      case 'textarea': return 'textbox';
      case 'select': return el.multiple ? 'listbox' : 'combobox';
      case 'img': return el.alt ? 'img' : null;
      case 'nav': return 'navigation';
      case 'main': return 'main';
      case 'form': return 'form';
      case 'dialog': return 'dialog';
      case 'ul': case 'ol': return 'list';
      case 'li': return 'listitem';
      case 'table': return 'table';
      case 'tr': return 'row';
      case 'td': case 'th': return 'cell';
      case 'article': return 'article';
      case 'input': {
        const t = (el.type || 'text').toLowerCase();
        if (t === 'hidden') return null;
        if (['button', 'submit', 'reset', 'image'].includes(t)) return 'button';
        if (t === 'checkbox') return 'checkbox';
        if (t === 'radio') return 'radio';
        if (t === 'range') return 'slider';
        if (t === 'number') return 'spinbutton';
        if (t === 'search') return 'searchbox';
        if (t === 'file') return 'button';
        return 'textbox';
      }
    }
    if (/^h[1-6]$/.test(tag)) return 'heading';
    if (el.getAttribute('draggable') === 'true') return 'draggable';
    if (el.isContentEditable && el.getAttribute('contenteditable') !== null) return 'textbox';
    // Something focusable with a popup of choices right after it is a dropdown the page draws (its hidden button, if it has one, is not a reason to read inside).
    if (el.tabIndex >= 0 && popupAfter(el)) return 'combobox';
    // Focusable/clickable generic elements count as buttons only when they hold no real controls;
    // otherwise they are containers (e.g. a tabindex'd page section) and we must read inside them.
    if ((el.hasAttribute('onclick') || el.tabIndex >= 0) && !el.querySelector(CONTROLS)) return 'button';
    return null;
  }

  // A dropdown the page draws with no role to say so (cvbankas.lt's "Darbo sritis" once its script has replaced the <select>): its choices are a list right after it,
  // shown or hidden until it is opened, and what a user ticks or picks: options, items, or labels of checkboxes and radios, with no link or button in them.
  const choice = c => c.matches('[role=option]') || (c.tagName === 'LABEL' ? !!c.querySelector('input[type=checkbox],input[type=radio]')
    : c.matches('li,[data-value]') && !c.querySelector('a[href],button,input,select,textarea') && !!norm(c.textContent));
  function choicesIn(list) {
    if (list.childElementCount > 400) return null;
    let kids = [...list.children];
    if (kids.length === 1) kids = [...kids[0].children];                             // (a wrapper around the items)
    const flat = [];
    for (const k of kids) for (const x of choice(k) ? [k] : k.children) if (flat.push(x) > 400) return null;       // (the items may be in groups)
    const items = flat.filter(choice);
    return items.length >= 2 && items.length >= flat.length / 2 ? items : null;
  }
  // The list of choices right after el: its next sibling, or its parent's.
  function choicesAfter(el) {
    for (let box = el, up = 0; box && up < 2; box = box.parentElement, up++) if (box.nextElementSibling && choicesIn(box.nextElementSibling)) return box.nextElementSibling;
    return null;
  }
  // That list as the popup of el, when there is evidence that it is one: a list is not a popup because it comes after something that can be focused (a code block, a header
  // over a bullet list, a section that holds controls: those are listed as they are). It is hidden until el opens it, or floats over the page, or says so (aria-expanded on
  // el, options that are selected or not). Not for el with controls of its own in it that are shown: a section, whose controls are listed.
  function popupAfter(el) {
    const list = choicesAfter(el);
    if (!list || [...el.querySelectorAll(CONTROLS)].some(visible)) return null;
    return !visible(list) || /^(absolute|fixed)$/.test(getComputedStyle(list).position) || el.hasAttribute('aria-expanded') || list.querySelector('[role=option],[aria-selected]') ? list : null;
  }

  const norm = s => (s || '').replace(/\s+/g, ' ').trim();
  const clip = (s, n = 80) => {
    s = norm(s);
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  };

  // The text of an open shadow root, a line for each text node that is shown (innerText leaves it out of its host's), or of a frame's document.
  function deepText(root) {
    if (root.nodeType === 9) return root.body?.innerText || '';
    const lines = [];
    for (const w = root.ownerDocument.createTreeWalker(root, 4); w.nextNode();) {
      const e = w.currentNode.parentElement, t = norm(w.currentNode.data);
      if (t && e && !e.closest('script,style,noscript,template') && visible(e)) lines.push(t);
    }
    return lines.join('\n');
  }

  // Is what this element says on the screen? An element with display:contents has no box to ask, and its text is where its parent puts it.
  function shown(e) {
    let b = e;
    while (b && getComputedStyle(b).display === 'contents') b = b.parentElement;
    return visible(b || e);
  }

  // What a row says first: its first cell with text (a td or th, or what has a cell role), else its first text, without what its own control
  // says; of what is shown (an id column or a tooltip that the page hides is not what the agent sees there). '' if it says nothing else.
  function opening(row, own) {
    const said = n => norm(n.contains(own.el) && own.name ? norm(n.innerText).replace(own.name, ' ') : n.innerText);
    for (const c of row.matches('tr') ? row.cells : row.querySelectorAll('[role=cell],[role=gridcell],[role=rowheader],[role=columnheader]')) { if (!shown(c)) continue; const t = said(c); if (t) return t; }
    for (const w = row.ownerDocument.createTreeWalker(row, 4); w.nextNode();) { const t = norm(w.currentNode.data); if (t && !own.el.contains(w.currentNode) && shown(w.currentNode.parentElement)) return t; }
    return '';
  }

  // A field the page gave no name (its label points at some other id, as on cvbankas.lt; a field in a grid; a custom widget) is called what the page says
  // beside it: the header of its table column when the table has a header row (what the row says is carried by the twins, below), else the text just before it,
  // in its row or group (the siblings before it and before the boxes it is in, four boxes out at most). A name that is wrong is worse than none (the agent
  // believes it), so the look ends at what is not its own: another control (the text is that control's), a box to type in, a message the page writes as it goes
  // (an alert, a count), the caption of a section (a heading, a legend), a label that is for a field after it, a cell of a table that is not the header of its
  // row, more text than a caption has; and it names only with words (a price, a number is not one). Cheap: only a field with no name gets here, and it reads little.
  const GROUPS = 'tr,[role=row],li,fieldset,[role=group],[role=radiogroup],form';
  const CELLS = 'td,th,[role=cell],[role=gridcell],[role=rowheader],[role=columnheader]';
  const OTHERS = CONTROLS + ',[contenteditable],' + LIVE;
  const NOT_ITS = OTHERS + ',h1,h2,h3,h4,h5,h6,legend,[role=heading]';
  const wordy = t => /\p{L}/u.test(t);
  // Text that comes right after a control and before this field is the control's (its unit: "years" after a box of years), not the name of this field.
  const unitOf = s => {
    for (let p = s.previousSibling; p; p = p.previousSibling) {
      if (p.nodeType === 3 ? !norm(p.data) : p.nodeType !== 1 || !shown(p)) continue;
      return p.nodeType === 1 && (p.matches(OTHERS) || !!p.querySelector(OTHERS));
    }
    return false;
  };
  function before(el) {
    for (let box = el, up = 0; box && up < 4 && !box.matches(GROUPS); box = box.parentElement, up++) {
      const cell = box.matches(CELLS);
      let seen = 0;
      for (let s = box.previousSibling, t; s && seen < 4; s = s.previousSibling) {
        if (s.nodeType === 3) t = norm(s.data);
        else if (s.nodeType === 1 && shown(s)) {                 // (not a comment, nor something that is not drawn)
          seen++;
          if (s.matches(NOT_ITS) || s.querySelector(OTHERS) || s.childElementCount > 8 || s.textContent.length > 400) return '';
          if (cell && !s.matches('th,[role=rowheader]')) return '';          // (the cell before this one is something else of the row, unless it is what the row is called)
          if (s.matches('label') && s.control && s.control !== el && (el.compareDocumentPosition(s.control) & Node.DOCUMENT_POSITION_FOLLOWING)) return '';       // (for a field after this one)
          t = norm(s.innerText);
        } else continue;
        if (wordy(t)) return t.length > 120 || unitOf(s) ? '' : t;
      }
    }
    return '';
  }
  function nearby(el) {
    const cell = el.closest('td,th'), row = cell?.parentElement, table = cell?.closest('table');
    const head = table && (table.tHead?.rows[0] ?? [table.rows[0]].find(r => r && [...r.cells].every(c => c.tagName === 'TH')));
    // A cell's index is its column only if no cell spans: the header and the field's row need a cell for each column, and none that spans.
    const plain = r => [...r.cells].every(c => c.colSpan === 1 && c.rowSpan === 1);
    const col = head && row?.cells && head !== row && head.cells.length === row.cells.length && plain(head) && plain(row) ? head.cells[cell.cellIndex] : null;
    const said = t => wordy(t = norm(t)) ? clip(t, 60) : '';
    return (col && shown(col) && said(col.innerText)) || said(before(el));
  }

  // The words that a link, a button or a heading shows name it before its title does, which is a tooltip ("Opens in a new window"). Not a glyph alone (×, ⋮) nor what is hidden
  // from screen readers (an icon font writes "more_vert" there): the title says what those are.
  const TEXT_FIRST = new Set(['link', 'button', 'heading']);
  function words(el) {
    let t = el.innerText || '';
    for (const h of el.querySelectorAll('[aria-hidden=true]')) t = t.replace(h.innerText || '', '');
    return /[\p{L}\p{N}]/u.test(t) ? norm(t) : '';
  }

  function name(el, r) {
    if (pickerOn) { const n = cells.get(el); if (n) return n; }
    const aria = el.getAttribute('aria-label');
    if (aria) return clip(aria);
    const lb = el.getAttribute('aria-labelledby');
    if (lb) {
      const root = el.getRootNode();
      const t = lb.split(/\s+/).map(id => root.getElementById?.(id)?.innerText || '').join(' ');
      if (t.trim()) return clip(t);
    }
    // (A label with no words, an icon or a CSS switch, names nothing: the field has what else names it. A select inside its label is not part of what the label says.)
    const label = el.labels?.[0];
    const labelled = label && norm(el.tagName === 'SELECT' && label.contains(el) ? label.innerText.replace(el.innerText, ' ') : label.innerText);
    if (labelled) return clip(labelled);
    if (el.tagName === 'INPUT' && ['button', 'submit', 'reset'].includes(el.type)) return clip(el.value);
    // (A <form> answers el.title, el.alt and el.placeholder with its own field of that name: Wikipedia's search form has name="title".)
    const own = k => typeof el[k] === 'string' ? el[k] : '';
    if (own('placeholder')) return clip(el.placeholder);
    if (el.type === 'file') return 'Choose file' + (el.multiple ? 's' : '');
    if (own('alt')) return clip(el.alt);
    if (own('title')) {
      // (A text that the page cut short, "Boar Island (Anna ...", is said in full by such a title: then the title it is.)
      const said = TEXT_FIRST.has(r) ? words(el) : '', cut = said.replace(/\s*(?:\.{3}|…)$/, '');
      return clip(said && !(cut && fold(el.title).startsWith(fold(cut))) ? said : el.title);
    }
    if (['textbox', 'searchbox', 'combobox', 'listbox', 'spinbutton', 'slider'].includes(r)) return nearby(el) || (r === 'slider' ? headerOf(el) : '');
    // Unlabelled checkboxes/radios (custom-styled lists, e.g. a todo row): use the row's text.
    if (r === 'checkbox' || r === 'radio') {
      const p = el.parentElement;
      if (p && p.querySelectorAll('input,button,select,textarea').length === 1 && norm(p.innerText)) return clip(p.innerText);
      return clip(chipText(el));
    }
    return clip(el.innerText || el.textContent);
  }

  // The words beside a checkbox or radio that no label wraps or points to: what follows it ("<input> checkbox 1<br>", or a chip: a span with the words, maybe after a box that draws
  // the mark), as far as the next control; when it is alone in a box of its own (a span that holds only it), what follows that box. Not what comes before it: that is more likely the
  // heading of the group.
  function chipText(el) {
    for (let box = el, up = 0; box && up < 3; box = box.parentElement, up++) {
      for (let n = box.nextSibling, looked = 0; n && looked < 4; n = n.nextSibling) {
        if (n.nodeType === 1) {
          if (n.matches(CONTROLS) || n.querySelector(CONTROLS)) break;                  // (the next option starts here)
          looked++;
        }
        const t = n.nodeType === 3 ? norm(n.data) : n.nodeType === 1 && shown(n) ? norm(n.innerText) : '';
        if (t) return t;
      }
      const p = box.parentElement;
      if (!p || p === document.body || p.querySelectorAll('input,button,select,textarea').length !== 1) break;
    }
    return '';
  }

  // What a dropdown the page draws shows as its choice: its own text, without the list it opens (that is its options, not its value). A box to type in shows what
  // was typed; one too narrow to type in is the hidden part of a widget (react-select), and the choice is the text beside it in the control.
  const NOT_VALUE = '[role=listbox],[role=menu],[aria-hidden=true]';
  function textOf(box) {
    const parts = [];
    for (const w = box.ownerDocument.createTreeWalker(box, 4); w.nextNode();) {
      const p = w.currentNode.parentElement, t = norm(w.currentNode.data);
      if (t && p && !p.closest(NOT_VALUE) && shown(p)) parts.push(t);             // (shown: one with display:contents has no box of its own)
    }
    return parts.join(' ');
  }
  function shows(el) {
    if (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') return textOf(el);
    if (el.value || el.getBoundingClientRect().width >= 24) return el.value;
    for (let box = el.parentElement, up = 0; box && up < 3; box = box.parentElement, up++) { const t = textOf(box); if (t) return t; }
    return '';
  }

  // What the heading of the box a control is in says, for one that nothing else names (a slider in a panel whose header says "Narrow by Price"): the box before the one the control is in,
  // up to four boxes out, when it is a heading or the header of a section (a button that opens and shuts it too) and says a few words.
  function headerOf(el) {
    const HEADER = HEADS + ',legend,summary,[role=button],[aria-expanded]';
    for (let box = el, up = 0; box && up < 4 && !box.matches(GROUPS); box = box.parentElement, up++) {
      const p = box.previousElementSibling;
      if (!p || !shown(p)) continue;
      if (p.matches(HEADER) || /head|title|caption/i.test(p.getAttribute('class') || '')) { const t = norm(p.innerText); return !t || t.length > 40 || p.querySelector(CONTROLS) ? '' : t; }
    }
    return '';
  }
  // What a slider says its value is, in words: its aria-valuetext, an <output> for it, or the box the page writes it in right after it ("Free", "Under 10 €"): short, and no control.
  function sliderText(e) {
    const said = norm(e.getAttribute('aria-valuetext'));
    if (said) return said;
    if (e.id) { const o = e.ownerDocument.querySelector(`output[for~="${CSS.escape(e.id)}"]`); if (o && norm(o.value || o.textContent)) return norm(o.value || o.textContent); }
    for (let box = e, up = 0; box && up < 3; box = box.parentElement, up++) {
      const n = box.nextElementSibling;
      if (n && /display|value|label|output|readout|text/i.test(`${n.id} ${n.getAttribute('class') || ''}`) && !n.matches(OTHERS) && !n.querySelector(CONTROLS)) {
        const t = norm(n.innerText);
        if (t && t.length <= 30) return t;
      }
    }
    return '';
  }
  // A slider's own numbers: an <input type=range>'s value, minimum and maximum (a missing one is what the browser makes of it), a widget's aria-valuenow, aria-valuemin, aria-valuemax.
  function sliderNumbers(e) {
    const range = e.tagName === 'INPUT';
    const get = (prop, attr, dflt) => (range ? e[prop] || dflt : e.getAttribute(attr)) ?? dflt;
    return { now: get('value', 'aria-valuenow', null), min: get('min', 'aria-valuemin', range ? '0' : null), max: get('max', 'aria-valuemax', range ? '100' : null) };
  }

  const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  let monthNames = null;
  // 0 to 11 for the name of a month, long or short, in the language of the page or English (case and accents aside), else -1.
  function monthIndex(t) {
    monthNames ??= [...new Set([document.documentElement.lang || 'en', 'en'])].flatMap(loc => ['long', 'short'].map(style => {
      try { const f = new Intl.DateTimeFormat(loc, { month: style, timeZone: 'UTC' }); return Array.from({ length: 12 }, (_, i) => fold(f.format(new Date(Date.UTC(2021, i, 15)))).replace(/\.$/, '')); } catch { return []; }
    }));
    const w = fold(t).replace(/\.$/, '');
    for (const names of monthNames) { const i = names.indexOf(w); if (i >= 0) return i; }
    return -1;
  }
  // In a dialog or grid that is being listed: the cells that take a click (a pointer over them, nothing refusing it) and are days (28 or more of them), months or years (6 or more
  // of them). A day is named with its month and year, which the header says (the first month and year before the first cell); the days before the first 1 are the month before, those
  // after the days run out the month after, as a grid shows them.
  function pickCells(box) {
    const all = [], walker = document.createTreeWalker(box, NodeFilter.SHOW_ELEMENT);
    while (walker.nextNode()) if (all.push(walker.currentNode) > 400) return;       // (a big box is a table of data, not a picker; and what is counted here is bounded)
    const leaves = [];
    for (const c of all) {
      if (c.childElementCount || ['SCRIPT', 'STYLE', 'svg', 'path'].includes(c.tagName)) continue;
      const t = norm(c.textContent);
      if (!t || t.length > 20 || !visible(c)) continue;
      const label = norm(c.getAttribute('aria-label'));
      leaves.push({ c, t, named: !!label && label !== t });         // (a cell that has a name of its own, the date, keeps it)
    }
    const off = ({ c }) => c.disabled || c.closest('[aria-disabled=true]') || /disabled/i.test(c.getAttribute('class') || '');
    const takes = l => {
      const { c, named } = l;
      if (named || off(l)) return false;
      const cs = getComputedStyle(c);
      return cs.cursor === 'pointer' && cs.pointerEvents !== 'none';
    };
    const set = (c, n) => { if (!cells.has(c)) cells.set(c, n); };        // (the box that holds the header, and so knows the month, is met before the table inside it: its names stay)
    const seq = leaves.filter(l => /^\d{1,2}$/.test(l.t) && +l.t >= 1 && +l.t <= 31), ok = new Set(seq.length >= 28 ? seq.filter(takes).map(l => l.c) : []);
    if (ok.size && seq.filter(l => ok.has(l.c) || off(l)).length >= 28) {       // (the days that are past are disabled in a booking calendar: they are days all the same)
      let month = -1, year = 0;
      for (const l of leaves) {
        if (l.c === seq[0].c || (seq[0].c.compareDocumentPosition(l.c) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
        const m = /^(\p{L}+\.?)\s+((?:19|20)\d\d)$/u.exec(l.t);
        if (month < 0) { const i = monthIndex(m ? m[1] : l.t); if (i >= 0) month = i; }
        if (!year) { const y = m ? m[2] : /^(?:19|20)\d\d$/.test(l.t) ? l.t : ''; if (y) year = +y; }
      }
      const nums = seq.map(l => +l.t), start = nums.indexOf(1);
      let end = start < 0 ? 0 : start + 1;
      while (end < nums.length && nums[end] === nums[end - 1] + 1) end++;
      seq.forEach((l, i) => {
        if (!ok.has(l.c)) return;
        if (month < 0 || !year) { set(l.c, l.t); return; }
        let m = month + (start < 0 ? 0 : i < start ? -1 : i >= end ? 1 : 0), y = year;
        if (m < 0) { m += 12; y--; } else if (m > 11) { m -= 12; y++; }
        set(l.c, `${l.t} ${EN_MONTHS[m]} ${y}`);
      });
      pickerOn = true;
    }
    const months = leaves.filter(l => /^\p{L}{3,12}\.?$/u.test(l.t) && monthIndex(l.t) >= 0), years = leaves.filter(l => /^(?:19|20)\d\d$/.test(l.t));
    for (const group of [months, years]) {
      const cells6 = group.length >= 6 ? group.filter(takes) : [];
      if (cells6.length >= 6) { for (const l of cells6) set(l.c, l.t); pickerOn = true; }
    }
  }

  // A date as a date input takes it, 2022-03-01, from the ways one writes it: 03/01/2022 (month first, as 06/28/2022; day first when the first number is over 12, or with dots), 1 March 2022,
  // March 1, 2022. Anything else is left as it is.
  function isoDate(v) {
    const t = norm(v), pad = n => String(n).padStart(2, '0');
    let m;
    if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
    if ((m = /^(\d{4})[/.](\d{1,2})[/.](\d{1,2})$/.exec(t))) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
    if ((m = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/.exec(t))) { const dayFirst = +m[1] > 12 || t.includes('.'); return `${m[3]}-${pad(dayFirst ? m[2] : m[1])}-${pad(dayFirst ? m[1] : m[2])}`; }
    if ((m = /^(\d{1,2})\s+(\p{L}+\.?),?\s+(\d{4})$/u.exec(t)) && monthIndex(m[2]) >= 0) return `${m[3]}-${pad(monthIndex(m[2]) + 1)}-${pad(m[1])}`;
    if ((m = /^(\p{L}+\.?)\s+(\d{1,2}),?\s+(\d{4})$/u.exec(t)) && monthIndex(m[1]) >= 0) return `${m[3]}-${pad(monthIndex(m[1]) + 1)}-${pad(m[2])}`;
    return v;
  }
  // A field that takes a date by what is typed in it: a date input, or a box that opens a calendar (aria-haspopup dialog or grid), or one whose placeholder is a date format.
  const NATIVE_DATES = ['date', 'datetime-local', 'month', 'week'];
  const DATE_FORMAT = /\b(?:mm|dd|yyyy|yy)[\/.-](?:mm|dd|yyyy|yy)\b/i;
  // (a box that opens a dialog or a grid is a date when its label, placeholder, name or id says so: date, data, datum, fecha)
  const isDate = e => e.tagName === 'INPUT' && (NATIVE_DATES.includes(e.type) || DATE_FORMAT.test(e.placeholder || '') ||
    (/^(dialog|grid)$/.test(e.getAttribute('aria-haspopup') || '') && /dat|fech/i.test(`${e.getAttribute('aria-label') || ''} ${e.placeholder || ''} ${e.name || ''} ${e.id || ''}`)));
  const typedDate = e => isDate(e) && !NATIVE_DATES.includes(e.type);

  function state(el, r, n) {
    const s = [];
    if (['checkbox', 'radio', 'switch', 'menuitemradio', 'menuitemcheckbox'].includes(r)) {
      const c = el.checked ?? el.getAttribute('aria-checked') === 'true';
      if (c) s.push('checked');
    }
    if (r === 'option' && el.getAttribute('aria-selected') === 'true') s.push('selected');
    if (r === 'heading') s.push('level=' + (el.tagName.match(/\d/)?.[0] || clip(el.getAttribute('aria-level'), 10) || '?'));
    if (isPassword(el, n)) { if (filled(el)) s.push('filled'); }       // never send a password to the agent: whatever role the page gave the field, so before any role is looked at
    else if (r === 'combobox' && el.tagName === 'SELECT') s.push('value=' + JSON.stringify(clip(el.selectedOptions[0]?.text || '', 40)));
    else if (r === 'combobox') {                      // one the page draws: what it shows, unless that is its name already (a label that says the choice)
      const v = shows(el);
      if (v && clip(v) !== n) s.push('value=' + JSON.stringify(clip(v, 40)));
    } else if (r === 'slider') {
      const { now, min, max } = sliderNumbers(el), text = sliderText(el);
      if (now != null) s.push('value=' + clip(now, 20));
      if (min != null) s.push('min=' + clip(min, 20));
      if (max != null) s.push('max=' + clip(max, 20));
      if (text && text !== now) s.push('shows=' + JSON.stringify(clip(text, 30)));
    } else if (['textbox', 'searchbox', 'spinbutton'].includes(r)) {
      const v = el.isContentEditable ? el.innerText : el.value;
      if (v) s.push('value=' + JSON.stringify(clip(v, 60)));
    }
    if (isDate(el)) s.push('date');
    if (el.disabled === true || el.getAttribute('aria-disabled') === 'true') s.push('disabled');       // (a <form> answers .disabled with its field of that name)
    const expanded = clip(el.getAttribute('aria-expanded'), 10);      // (one line: what a page writes there cannot end it and start another)
    if (expanded) s.push('expanded=' + expanded);
    else if (r === 'combobox' && el.tagName !== 'SELECT') { const list = choicesAfter(el); if (list) s.push('expanded=' + visible(list)); }
    if (FIELDS.has(r) && invalid(el)) s.push('invalid');
    return s.join(' ');
  }

  // A field the page (aria-invalid) or the browser (:user-invalid, once the user or a refused submit has touched it, Chrome 119+) calls wrong.
  const FIELDS = new Set(['textbox', 'searchbox', 'combobox', 'listbox', 'spinbutton', 'slider', 'checkbox', 'radio', 'switch']);
  function invalid(el) {
    const flagged = el.getAttribute('aria-invalid');
    if (flagged) return flagged !== 'false';
    try { return el.matches(':user-invalid'); } catch { return false; }
  }
  // What it says is wrong: the text its aria-errormessage or aria-describedby point to, else the browser's own message.
  function complaint(el) {
    if (el.getAttribute('aria-invalid')) {
      const root = el.getRootNode();
      for (const attr of ['aria-errormessage', 'aria-describedby']) {
        const t = norm((el.getAttribute(attr) || '').split(/\s+/).map(id => root.getElementById?.(id)?.innerText || '').join(' '));
        if (t) return t;
      }
    }
    return el.validationMessage || '';
  }
  // What a live region (an alert, a status message, an output) says: its visible text without what its own controls say, which is listed with them.
  function said(el) {
    let t = el.innerText || '';
    for (const c of el.querySelectorAll(CONTROLS)) if (c.innerText) t = t.replace(c.innerText, ' ');
    return t;
  }

  // In a frame of another site (see readPage, inFrame) a ref carries the frame, ref_f4_27: the number is of the session's one counter, as ever, and the f4 is where the service worker
  // runs what is done with it.
  let tag = '';
  function refFor(el) {
    let r = refOf.get(el);
    if (!r) { r = 'ref_' + tag + nextRef++; refOf.set(el, r); byRef.set(r, new WeakRef(el)); }
    return r;
  }

  function onScreen(el) {          // in the viewport, or within half a screen of it
    const b = frameOffset(el), m = innerHeight / 2;
    return b.y + b.h > -m && b.y < innerHeight + m && b.x + b.w > 0 && b.x < innerWidth;
  }

  // A frame of another site is worth reading for the page when it is a layer over the page, or a part of it that a person would use: it is on the screen, 90 000 px² of it at least
  // (300 x 300), and nothing in its title, name, id or address says that it is an ad, a player, a map or a check. The share of the window it covers (never 0), or 0.
  const NOT_WORTH = /(^|[\W_])(ads?|advert\w*|sponsor\w*|doubleclick|googlesyndication|googleadservices|adservice|adnxs|criteo|taboola|outbrain|pubmatic|rubiconproject|openx|smartadserver|amazon-adsystem)([\W_]|$)|youtube(-nocookie)?\.com\/embed|player\.vimeo\.com|google\.com\/maps|facebook\.com\/plugins|platform\.twitter\.com|captcha|arkoselabs|challenges\.cloudflare\.com/i;
  function wide(f, b) {
    const w = Math.min(b.x + b.w, innerWidth) - Math.max(b.x, 0), h = Math.min(b.y + b.h, innerHeight) - Math.max(b.y, 0);
    if (w <= 0 || h <= 0 || w * h < 90000 || NOT_WORTH.test(`${f.title} ${f.getAttribute('name')} ${f.id} ${f.getAttribute('src')}`)) return 0;
    return Math.max(0.01, (w * h) / (innerWidth * innerHeight));
  }

  // Native checkboxes/radios/file inputs are often styled away with opacity:0 but still take clicks.
  const OPACITY_OK = el => el.tagName === 'INPUT' && ['checkbox', 'radio', 'file'].includes(el.type);
  function visible(el) {
    if (el.checkVisibility && !el.checkVisibility({ checkOpacity: !OPACITY_OK(el), checkVisibilityCSS: true })) return false;
    const b = el.getBoundingClientRect();
    return b.width > 0 && b.height > 0;
  }

  // One observer for the life of the page. It only notes when the DOM last changed (our own overlay doesn't
  // count), so quiet() can answer at once when nothing has moved for a while. It watches the document, not the
  // root element, so a page that swaps its root (document.open) is still seen.
  // It also notes which live regions had their text written to (touched, by tick), so that a message that fires again with the
  // same words is told again even if nobody read the page while it was gone.
  let lastChange = performance.now(), ticks = 0;
  const touched = new WeakMap();      // live region -> the tick of its last write
  const ours = r => overlayHost && (overlayHost.contains(r.target) ||
    (r.addedNodes.length + r.removedNodes.length === 1 && (r.addedNodes[0] || r.removedNodes[0]) === overlayHost));
  const seen = records => {
    if (records.every(ours)) return;
    lastChange = performance.now();
    ticks++;
    for (const r of records) {
      const live = (r.target.nodeType === 1 ? r.target : r.target.parentElement)?.closest(LIVE);
      if (live) touched.set(live, ticks);
    }
  };
  const watcher = new MutationObserver(seen);
  watcher.observe(document, { childList: true, subtree: true, characterData: true });

  // A menu or date picker that opens with a CSS animation changes no DOM, and clicks land wrong until it stops.
  // Endless ones (spinners) never stop; one tied to the scroll position has no end in time (its end is a percentage, not a
  // number). Our own overlay's live in a shadow root, which document.getAnimations() leaves out.
  const animating = () => document.getAnimations().some(a => a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming().endTime));

  // Wait until the DOM stops changing (SPAs keep rendering after "load") and nothing is animating: 150 ms quiet, 1.5 s cap.
  // Nothing to wait for if it has already been quiet that long and no input went to the tab within the cap: a page
  // can answer a click late (fetch, then render) with no change showing yet. sinceInput is ms since the extension
  // last sent input to the tab; unknown (an older service worker) counts as recent.
  function quiet(sinceInput, idle = 150, cap = 1500) {
    const start = performance.now();
    if (start - lastChange >= idle && sinceInput >= cap && !animating()) return Promise.resolve();
    return new Promise(resolve => {
      const check = () => {
        const now = performance.now(), calm = now - Math.max(lastChange, start);
        if ((calm >= idle && !animating()) || now - start >= cap) resolve();
        else setTimeout(check, Math.min(calm < idle ? idle - calm : 50, cap - (now - start)));   // poll every 50 ms only while animating
      };
      setTimeout(check, idle);
    });
  }

  // Before a screenshot of a tab nobody is looking at: let what the page is doing now end, for `cap` ms at most. Two frames first (an observer's callbacks
  // run on a frame, and the lazy image one of them starts is pending only after it), then until no picture that the screenshot will show is still
  // coming and no animation that has an end is still running (the next slide, the next picture it starts is looked for again). A picture is waited for
  // if it is 4 x 4 CSS pixels or more (not a tracking pixel) and on the screen (not one far off to the side of a row that scrolls, which the browser
  // does not fetch), and, once it has been seen, if its start has come (a page cannot see more of a transfer than that the picture has a size) or
  // it has been waited for less than half a second: a request that has not answered by then is stuck, and the screenshot goes without it.
  const frame = () => new Promise(r => { requestAnimationFrame(() => r()); setTimeout(r, 100); });      // a page that draws no frame answers all the same
  const inShot = img => { const b = img.getBoundingClientRect(); return b.width >= 4 && b.height >= 4 && b.bottom > 0 && b.top < innerHeight && b.right > 0 && b.left < innerWidth; };
  const PATIENCE = 500;
  async function settled(cap = 1500) {
    const end = performance.now() + cap;
    const silent = new Map();                     // picture -> when it was first seen without its start
    await frame(); await frame();
    while (performance.now() < end) {
      const now = performance.now();
      const coming = [...document.images].filter(i => {
        if (i.complete || !inShot(i)) return false;
        if (i.naturalWidth > 0) return true;                       // its start has come, and the rest is on its way
        if (!silent.has(i)) silent.set(i, now);
        return now - silent.get(i) < PATIENCE;
      });
      const pending = [
        ...coming.map(i => new Promise(r => {
          i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true });
          if (!i.naturalWidth) setTimeout(r, Math.max(0, PATIENCE - (now - silent.get(i))));       // (and look again when its half second is up)
        })),
        ...document.getAnimations().filter(a => a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a => a.finished.catch(() => {})),
      ];
      if (!pending.length) return;
      await Promise.race([Promise.all(pending), new Promise(r => setTimeout(r, end - performance.now()))]);
      await frame();
    }
  }

  // What the agent has been shown in this document, by ref (an element keeps its ref for the life of the page): so what
  // it is shown after an action can leave out what it already has. A new document starts with nothing shown.
  // Text lines (a live region's, a field's error) are keyed 'say:' or 'msg:' + a ref: they are new or changed like a control's line, but
  // when one goes it is not reported, only forgotten, so that it is told again if it comes back.
  const listed = new Map();      // key -> the line it was last listed with
  const seenIn = new Map();      // ref -> [the first listing that had it, the last], as numbers: which controls came after which (see replacement)
  let listings = 0;
  let order = new Map();         // key -> its place in the last listing: a sort moves nodes and changes none of their lines
  let lastRead = null;           // { filter, text, told } of the last whole listing it was given, and whether "unchanged" was said of it
  let readTick = 0;              // `ticks` as of the last listing it was given
  let textShown = new Set();     // the lines of the page's text it has been given
  // A page restored from the back/forward cache is the same document, but the agent has been elsewhere since: list it again.
  addEventListener('pageshow', e => { if (e.persisted) { listed.clear(); seenIn.clear(); order = new Map(); lastRead = null; textShown = new Set(); } });

  // A ref the agent was shown that can no longer be used: removed from the page, or hidden. One that merely
  // scrolled out of view is still there.
  const gone = ref => {
    const e = byRef.get(ref)?.deref();
    return !e || !e.isConnected || !visible(e);
  };

  const NEW_OR_CHANGED = 'Page now: only what is new (+), changed (~) or gone (-) since you last saw this page (earlier refs still valid):';
  const NOTHING_NEW = 'Page now: no new or changed elements or messages (other text is not compared: use get_page_text).';
  const NOTHING_NEW_TEXT = 'Page now: no new or changed elements, messages or text.';
  const FEW = 15;                // a page with fewer controls than this is followed by its text: the answer is in it, not in its controls
  // Its text is compared only when all of it fits a reply (TEXT_CHARS, once what the controls say is left out) and the page's text is not
  // more than TEXT_MAX: a claim that text was compared has to hold for all of it. SAY_CHARS: a message's length, MAX_SAY: how many.
  const TEXT_CHARS = 2000, TEXT_MAX = 30000, SAY_CHARS = 200, MAX_SAY = 10, OPTIONS = 1000;

  // A bot-check is the page a site puts up to find out whether a person is there, and a listing says so, so that the agent does not wait on it. Only what such a page is
  // made of says so, not its words: a post or an article about CAPTCHAs, a form that says "captcha", a page title that quotes one, are not one. What counts:
  //  - the puzzle of a known provider (reCAPTCHA, hCaptcha, Arkose, DataDome) that is on the screen, on whatever page: one that waits to be asked for is not shown, and an
  //    invisible reCAPTCHA's badge is not a puzzle;
  //  - an element that only a challenge page has (the script and the forms of Cloudflare's, DataDome's script, PerimeterX's box);
  //  - on a page that is only the check (nothing to fill in, little to read, or one that the server refused: 403, 429, 503): a provider's widget on the screen (Turnstile, the
  //    checkboxes of hCaptcha and reCAPTCHA), or the words of a check at the start of the title or of one of the first lines (not inside a sentence that quotes them).
  //    A form that has a widget in it is a form.
  const PUZZLE = /^https?:\/\/(www\.)?(google\.com|recaptcha\.net)\/recaptcha\/(api2|enterprise)\/bframe|^https?:\/\/([\w-]+\.)*hcaptcha\.com\/.*[#&]frame=challenge|^https?:\/\/([\w-]+\.)*(arkoselabs\.com|funcaptcha\.com|captcha-delivery\.com)\//i;
  const WIDGET = /^https?:\/\/(www\.)?(google\.com|recaptcha\.net)\/recaptcha\/(api2|enterprise)\/anchor|^https?:\/\/([\w-]+\.)*(challenges\.cloudflare\.com|hcaptcha\.com)\//i;
  const CHECK_PARTS = 'script[src*="/cdn-cgi/challenge-platform/"][src*="/orchestrate/"],form[action*="__cf_chl_"],form[action*="/cdn-cgi/l/chk_jschl"],#cf-challenge-running,#cf-hcaptcha-container,script[src*=".captcha-delivery.com/"],#px-captcha';
  const CHECK_WORDS = /^(just a moment|attention required|checking your browser|checking if the site connection is secure|performing security verification|verif(y|ying) (that )?you are (a )?human|(confirm|prove) you are (a )?human|human verification|are you a (robot|human)|our systems have detected unusual traffic)/i;
  // The same in the languages that Cloudflare, Google and the sites with a check of their own write it in (de, fr, es, pt, pl, it, lt), as `fold` writes them (no accents, lower case;
  // the Polish l with a stroke as an l). The "one moment" titles and the questions are the whole title or line ("Un momento para recordar" and "Sei un robot? Il film" are not
  // checks); the rest begin it, as the English ones do.
  const CHECK_LOCAL = [
    /^(?:einen moment(?: bitte)?|nur einen moment|un instant|un momento|solo un momento|un attimo|um momento|so um momento|chwileczke|palaukite|tik akimirka|akimirka)(?:\.{2,3}|\u2026)?$/,
    /^[\u00bf\u00a1]?(?:sind sie ein roboter|etes-vous un robot|eres un robot|voce e um robo|czy jestes robotem|sei un robot|ar esate robotas)\s*\??$/,
    new RegExp('^(?:' + [
      'uberprufung, ob sie ein mensch|uberprufen sie, ob sie ein mensch|verifizierung, dass sie ein mensch|bestatigen sie, dass sie ein mensch|achtung erforderlich|ungewohnlicher datenverkehr|unsere systeme haben ungewohnlichen datenverkehr|sicherheitsuberprufung wird durchgefuhrt|ihr browser wird uberpruft|uberprufung, ob die verbindung zur website sicher ist',
      'verification que vous etes (?:un )?humain|verifiez que vous etes (?:un )?humain|confirmez que vous etes (?:un )?humain|attention requise|trafic inhabituel|nos systemes ont detecte un trafic exceptionnel|verification de securite en cours|verification de votre navigateur|verifier si la connexion au site est securisee',
      'verificando que eres (?:un ser )?humano|verifica que eres (?:un ser )?humano|confirma que eres (?:un ser )?humano|se requiere atencion|atencion requerida|trafico inusual|nuestros sistemas han detectado trafico poco habitual|realizando verificacion de seguridad|comprobando si la conexion del sitio es segura|comprobando tu navegador',
      'verificando se (?:voce )?e humano|verifique se (?:voce )?e humano|confirme que (?:voce )?e humano|atencao necessaria|trafego incomum|nossos sistemas detectaram trafego incomum|executando verificacao de seguranca|verificando se a conexao do site e segura|verificando seu navegador',
      'weryfikacja, czy jestes czlowiekiem|potwierdz, ze jestes czlowiekiem|zweryfikuj, czy jestes czlowiekiem|wymagana uwaga|nietypowy ruch|nasze systemy wykryly nietypowy ruch|przeprowadzanie weryfikacji bezpieczenstwa|sprawdzanie, czy polaczenie ze strona jest bezpieczne|sprawdzanie przegladarki',
      'verifica che sei (?:un essere )?umano|verifica di essere (?:un essere )?umano|conferma di essere (?:un essere )?umano|attenzione richiesta|traffico insolito|i nostri sistemi hanno rilevato traffico insolito|verifica di sicurezza in corso|verifica del browser in corso|verifica che la connessione al sito sia sicura',
      'patvirtinkite, kad esate zmogus|patikrinama, ar esate zmogus|irodykite, kad esate zmogus|reikalingas demesys|neiprastas srautas|musu sistemos aptiko neiprasta srauta|atliekama saugumo patikra|tikrinama, ar svetaines rysys saugus|tikrinama jusu narsykle',
    ].join('|') + ')'),
  ];
  const FILLABLE = 'input:not([type=hidden],[type=submit],[type=button],[type=reset],[type=image],[type=checkbox],[type=radio]),textarea,select,[contenteditable=""],[contenteditable=true],[role=textbox],[role=searchbox],[role=combobox]';
  function botCheck() {
    const frames = [...document.querySelectorAll('iframe[src]')].filter(visible).map(f => f.src);
    if (frames.some(src => PUZZLE.test(src)) || document.querySelector(CHECK_PARTS)) return true;
    const body = document.body?.innerText || '';
    const refused = [403, 429, 503].includes(performance.getEntriesByType('navigation')[0]?.responseStatus);
    if ((body.length > 1500 && !refused) || [...document.querySelectorAll(FILLABLE)].some(visible)) return false;
    const lines = body.split('\n').map(norm).filter(Boolean).slice(0, 6);
    return frames.some(src => WIDGET.test(src) && !/[?&]size=invisible/.test(src)) || [norm(document.title), ...lines].some(l => CHECK_WORDS.test(l) || CHECK_LOCAL.some(re => re.test(fold(l).replace(/\u0142/g, 'l'))));
  }

  // filter: 'interactive' (controls + headings), 'all' (+ structure), 'viewport' (interactive, on or near screen only)
  // mode: 'full' (default, and all an older service worker asks for) lists everything. 'read' does too, unless it is
  // exactly what the last whole listing said. 'delta' answers {delta} with only what is new or changed since the agent
  // last saw the page ("+" new, "~" changed, "-" gone), unless that would not be shorter than the whole listing.
  // by: when the caller stops waiting. A busy page may get to this late, and what it lists then was never delivered, so it must not count as shown.
  // after: this is the listing that follows an action: when the page has few controls it also gives the page's text (whole, or only
  // the lines it has not given before), since the answer is in it. Messages (alerts, status, field errors) are listed whatever it is.
  // inFrame: the number of the frame this script is in, when the service worker reads a frame of another site for the page (see wide): its refs carry it, and its listing is only
  // controls and messages (the notes and the page's text are the page's own).
  // opts.cap: how long a listing may be (characters): above it, long runs of rows that are alike are cut to their first three, each with a line that says how many are left out and how
  // to see them (foldRows), and above cap and a half what is left is cut at the end. opts.within: a ref, to list only what is inside that element (a section, a row, a list), as far as
  // the page goes: a heading stands for the section it heads, a control for itself.
  async function readPage(filter = 'interactive', maxChars = 40000, sinceInput, mode = 'full', by, after = false, floor, inFrame, opts = {}) {
    const late = () => { if (by && Date.now() > by) throw new Error('the page was too busy to read in time'); };
    late();
    seed(floor);
    if (inFrame != null && !tag) tag = `f${inFrame}_`;
    await quiet(sinceInput);
    cells = new WeakMap(); pickerOn = false;
    let part = null;
    if (opts.within) {
      const e = el(opts.within), r = role(e);
      if (!visible(e)) throw new Error(`${refOf.get(e)} is not shown now (the page hides it). Read the page again.`);
      part = r === 'heading' ? { children: headedBy(e) } : e.tagName === 'IFRAME' || (r && INTERACTIVE.has(r) && r !== 'listbox' && r !== 'treeitem') ? { children: [e] } : e;
    }
    const near = filter === 'viewport';
    let out, ids, size, truncated, controls, total, named, twins, heard, known, talking, inner, blind, wall;   // the listing, the key each line is about, ...
    const add = (line, key) => { out.push(line); ids.push(key); };
    // A line of text that is not a control: skipped when it says what the listing already has (known), or when there are enough of them.
    const speak = (depth, kind, t, key, tail = '') => {
      const n = norm(t).slice(0, TEXT_CHARS);
      if (!n || known.has(n) || heard >= MAX_SAY) return;
      const line = '  '.repeat(filter === 'all' ? depth : 0) + `${kind} ${JSON.stringify(clip(n, SAY_CHARS))}${tail}`;
      size += line.length + 1;
      if (size > maxChars) { truncated = true; return; }
      heard++;
      known.add(n);
      add(line, key);
    };
    const walk = (root, depth) => {
      for (const el of root.children) {
        if (truncated) return;
        if (el === overlayHost) continue;
        if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'svg', 'HEAD'].includes(el.tagName)) continue;
        if (el.getAttribute('aria-hidden') === 'true') continue;
        const r = role(el);
        if ((r === 'dialog' || r === 'grid') && visible(el)) pickCells(el);        // (before what is in it: its cells are controls)
        const control = r && INTERACTIVE.has(r);
        const listable = r && (control || r === 'heading' || (filter === 'all' && LANDMARK.has(r)));
        // A live region that is not a control: what it says is a line of its own, and what is inside it is not said again.
        const live = !talking && !control && el.matches(LIVE) && el.getAttribute('aria-live') !== 'off';
        const vis = (listable || live) && visible(el);       // not cheap: once
        let shown = false, hush = false;
        if (listable && vis) { total++; if (after) named.push([el, r]); }       // all of the page's, not only those in the listing
        if (listable && vis && (!near || onScreen(el))) {
          const n = name(el, r);
          const st = state(el, r, n);
          const ref = refFor(el);
          const line = '  '.repeat(filter === 'all' ? depth : 0) +
            `${r}${n ? ' ' + JSON.stringify(n) : ''} [${ref}]${st ? ' ' + st : ''}`;
          size += line.length + 1;
          if (size > maxChars) { truncated = true; return; }
          add(line, ref);
          controls++;
          if (n) known.add(n);
          if (control) twins.push({ at: out.length - 1, key: `${r} ${n}`, el, name: n });
          shown = true;
        }
        // What is wrong with a field is listed wherever the field is: it has to be put right even if it is off screen.
        if (control && vis && FIELDS.has(r) && invalid(el)) speak(depth, 'error', complaint(el), 'msg:' + refFor(el), ` (${refFor(el)})`);
        if (live && vis) {
          const t = said(el);
          if (norm(t)) {
            const kind = el.getAttribute('role')?.split(' ')[0] || '';         // printed only as a plain word: a line break or a tab in it would write a listing line
            speak(depth, /^[a-z]+$/i.test(kind) ? kind : el.tagName === 'OUTPUT' ? 'status' : 'live', t, 'say:' + refFor(el)); hush = true;
          }
        }
        // Don't descend into interactive leaves (a button's inner spans add nothing), except those that hold more of them:
        // a listbox its options, a tree item the items of its subtree.
        if (control && r !== 'listbox' && r !== 'treeitem') {
          // A combobox the page draws (a div that holds its list, as downshift makes them) lists its options under it: they are its own. The rest of what is inside adds nothing.
          if (r === 'combobox' && el.tagName !== 'SELECT' && el.tagName !== 'INPUT') {
            for (const list of el.querySelectorAll('[role=listbox]')) walk(list, depth + (shown ? 1 : 0));
          }
          continue;
        }
        const was = talking;
        talking ||= hush;
        walk(el, depth + (shown ? 1 : 0));
        if (el.shadowRoot) { inner.push(el.shadowRoot); walk(el.shadowRoot, depth + (shown ? 1 : 0)); }
        if (el.tagName === 'IFRAME' && visible(el)) {
          let doc = null;
          try { doc = el.contentDocument; } catch { /* cross-origin */ }
          if (doc?.body) { inner.push(doc); walk(doc.documentElement, depth + 1); }   // from <html> so an editable <body> is listed too
          else {
            blind = true;                                         // its text is on screen, and cannot be read here
            const b = frameOffset(el), at = `at x=${Math.round(b.x)} y=${Math.round(b.y)} w=${Math.round(el.offsetWidth)} h=${Math.round(el.offsetHeight)}`, share = wide(el, b);
            // A frame that is a layer over the page, or a part of it a person would use, is listed with a ref and its title: the service worker reads it for the page (and says so in this
            // line if it cannot). The others (an ad, a player, a pixel) are what they were: a place on the screen.
            const line = share ? `iframe${el.title ? ' ' + JSON.stringify(clip(el.title, 60)) : ''} [${refFor(el)}] (cross-origin; its controls follow) ${at}` : `iframe (cross-origin, not readable: use a screenshot and coordinates) ${at}`;
            size += line.length + 1; add(line, refFor(el)); controls++; total++;
            if (share >= 0.5 && wall === undefined) wall = out.length - 1;       // it is over most of the window: nothing under it can be clicked, so it is the first thing said
          }
        }
        talking = was;
      }
    };
    const ROLE_OF = /^(?:[+~-] )? *([a-z]+)/;       // (of a line of the listing, or of a delta)
    // Runs of rows are cut to their first three, those that save most first and only as many as it takes to get under the cap. A row is a box of the page that is one of eight or more
    // beside each other of the same kind (the li of a list, the tr of a table, articles): whatever is in each, so that a history in which one revision has a link more than the next is a
    // run too. What is not in rows (a nav of links, a wall of buttons) is a run when lines that have the same roles in the same order come again and again (twenty of one role, or eight
    // times two or more); a period that starts a row of the page each time is the row, and of the same size, the shortest. A line says how many rows are left out, to use find, and,
    // when the box they are in has at most 300 controls, its ref, to read with within.
    const foldRows = limit => {
      const ROWS = 'li,tr,[role=row],[role=listitem],article';
      const rowOf = i => byRef.get(ids[i])?.deref()?.closest(ROWS);
      const rolesOf = (from, to) => [...new Set(out.slice(from, to).map(l => ROLE_OF.exec(l)?.[1] ?? ''))].slice(0, 4).join(', ');
      const runs = [], taken = new Set();
      // 1. rows of the page
      const groups = [];
      for (let i = 0; i < out.length; i++) {
        const row = rowOf(i), last = groups.at(-1);
        if (last && last.row === row) last.to = i + 1; else groups.push({ row, from: i, to: i + 1 });
      }
      for (let g = 0; g < groups.length;) {
        const row = groups[g].row;
        let h = g;
        if (row) while (h + 1 < groups.length && groups[h + 1].row && groups[h + 1].row.parentElement === row.parentElement && groups[h + 1].row.tagName === row.tagName) h++;
        if (h - g + 1 >= 8) {
          const sizes = groups.slice(g, h + 1).map(x => x.to - x.from), same = sizes.every(n => n === sizes[0]);
          const run = { lo: groups[g + 3].from, hi: groups[h].to, rows: h - g - 2, per: `${same ? '' : 'about '}${Math.round(sizes.reduce((n, m) => n + m, 0) / sizes.length)} line${sizes[0] > 1 || !same ? 's' : ''} each`, roles: rolesOf(groups[g].from, groups[g].to) };
          runs.push(run);
          for (let i = groups[g].from; i < groups[h].to; i++) taken.add(i);
          g = h + 1;
        } else g++;
      }
      // 2. lines that come again and again
      const roles = out.map((l, i) => taken.has(i) ? `#${i}` : ROLE_OF.exec(l)?.[1] ?? '');
      const startsRows = (from, p, reps) => { for (let k = 1; k < reps; k++) { const a = rowOf(from + k * p); if (!a || a === rowOf(from + k * p - 1)) return false; } return true; };
      for (let i = 0; i < roles.length;) {
        const found = [];
        for (let p = 1; p <= 12 && i + 2 * p <= roles.length; p++) {
          let reps = 1;
          for (let more = true; more && i + (reps + 1) * p <= roles.length;) {
            for (let j = 0; j < p && more; j++) more = roles[i + reps * p + j] === roles[i + j];
            if (more) reps++;
          }
          if (reps >= (p === 1 ? 20 : 8)) found.push({ p, reps, from: i, rows: startsRows(i, p, reps) });
        }
        const most = Math.max(0, ...found.map(f => f.p * f.reps)), rows = found.filter(f => f.rows && f.p * f.reps >= most * 0.9);
        const best = (rows.length ? rows : found).sort((a, b) => b.p * b.reps - a.p * a.reps || a.p - b.p)[0];
        if (best) { runs.push({ lo: best.from + 3 * best.p, hi: best.from + best.p * best.reps, rows: best.reps - 3, per: `${best.p} line${best.p > 1 ? 's' : ''} each`, roles: rolesOf(best.from, best.from + best.p) }); i += best.p * best.reps; } else i++;
      }
      const saves = r => out.slice(r.lo, r.hi).reduce((n, l) => n + l.length + 1, 0);
      const done = [];
      for (const r of runs.sort((a, b) => saves(b) - saves(a))) { if (size <= limit) break; size -= saves(r); done.push(r); }
      for (const r of done.sort((a, b) => b.lo - a.lo)) {          // (from the end: the places before are what they were)
        const first = byRef.get(ids[r.lo])?.deref(), last = byRef.get(ids[r.hi - 1])?.deref();
        let box = first && last ? first : null;
        while (box && !box.contains(last)) box = box.parentElement;
        const into = box && box !== document.body && box !== document.documentElement && box.querySelectorAll(CONTROLS).length <= 300 ? `, or read_page with within: "${refFor(box)}" lists them` : '';
        const marker = `… ${r.rows} more rows like these (${r.per}: ${r.roles}): find looks in them${into}`;
        controls -= ids.slice(r.lo, r.hi).filter(k => k.startsWith('ref_')).length;
        out.splice(r.lo, r.hi - r.lo, marker); ids.splice(r.lo, r.hi - r.lo, `fold:${ids[r.lo]}`);
        size += marker.length + 1;
      }
    };
    let tick;                         // when the page was last written to as of this listing
    const scan = () => {
      seen(watcher.takeRecords());
      tick = ticks;
      out = []; ids = []; size = 0; truncated = false; controls = total = 0; named = []; twins = []; heard = 0; known = new Set(); talking = false; inner = []; blind = false; wall = undefined;
      walk(part || document.body || document.documentElement, 0);
      // Controls that share a role and a name (twelve "Remove" buttons) carry what their row says first (its first cell with text, in 40
      // characters), which is what tells the rows apart and does not change when a cell elsewhere in the row does: a clock in every row would
      // otherwise turn each delta into the whole listing. A row whose first cell is the same as another twin's carries what the whole row says,
      // in 60, and only that row: the others keep their short label, so that one repeat does not change every line. A control that is in no row
      // gets nothing more.
      const groups = new Map(), texts = new Map();      // row -> what it says, read once ('' for a row that is the page's layout, as find takes it: ROW_MAX)
      const rowSays = row => {
        let t = texts.get(row);
        if (t === undefined) texts.set(row, t = norm(row.textContent).length <= ROW_MAX * 4 ? norm(row.innerText) : '');
        return t;
      };
      for (const t of twins) (groups.get(t.key) || groups.set(t.key, []).get(t.key)).push(t);
      for (const group of groups.values()) {
        if (group.length < 2) continue;
        const rows = group.map(t => { const row = t.el.closest('tr,[role=row],li'); return { t, row: row && rowSays(row) ? row : null }; });
        const firsts = rows.map(({ t, row }) => row && clip(opening(row, t), 40));
        const same = new Map();
        for (const f of firsts) same.set(f, (same.get(f) || 0) + 1);
        rows.forEach(({ t, row }, i) => {
          const all = row && norm(t.name ? rowSays(row).replace(t.name, ' ') : rowSays(row));
          if (!all) return;
          const label = firsts[i] && same.get(firsts[i]) === 1 ? firsts[i] : clip(all, 60);
          if (label === all) known.add(all);                  // said here, all of it: not again as page text (what the label leaves out still is)
          const tail = ` (row ${JSON.stringify(label)})`; out[t.at] += tail; size += tail.length;
        });
      }
      if (wall > 0) { out.unshift(...out.splice(wall, 1)); ids.unshift(...ids.splice(wall, 1)); }
    };
    scan();
    // A static splash ("Loading…") reads as settled. When the page has nothing to list (not just nothing near the screen), give it up
    // to 3 s more to show its controls, reading again after each settle: it may show them by changing an attribute, which the observer
    // doesn't see. Only while the document is young (8 s): an old one with nothing to list is just text.
    for (const until = performance.now() + (inFrame == null ? 3000 : 1000); !part && !total && !truncated && performance.now() < Math.min(until, 8000);) {
      await quiet(0, 150, until - performance.now());
      scan();
    }
    // Folded, then cut at the end, when `out` is longer than a reply takes: the listing, and what a delta tells.
    const shorten = () => {
      if (opts.cap && size > opts.cap) foldRows(opts.cap);
      const hard = opts.hard ?? (opts.cap ? Math.round(opts.cap * 1.5) : 0);
      if (hard && size > hard) {
        let cut = 0;
        while (out.length > 1 && size > hard - 150) { size -= out.pop().length + 1; if (ids.pop().startsWith('ref_')) controls--; cut++; }
        const more = `(+${cut} more lines: find searches the whole page, and read_page with within lists ${opts.within ? 'a smaller part of this one' : 'a part of it'})`;
        out.push(more); ids.push('fold:end'); size += more.length + 1;
      }
    };
    // What changed is told from all the lines, as they are before any is folded away: a change in a row that is folded is a change too.
    const unfolded = out.slice(), unfoldedIds = ids.slice();
    shorten();
    const notes = [];
    if (truncated) notes.push(inFrame == null ? `… truncated at ${maxChars} chars; use get_page_text or scroll` : '… the frame has more controls: find searches it');
    // (A frame's listing is its controls and messages: the notes that follow are the page's.)
    if (inFrame == null && botCheck()) {
      notes.push('(This looks like a bot-check / CAPTCHA page. Waiting rarely clears it: tell the user the site is blocking automated access, or call request_user with kind "captcha" so they can solve it.)');
    }
    if (inFrame == null && document.querySelector('input[type=password]')) {
      notes.push('(This page asks for a password. Only use credentials the user gave you; otherwise call request_user with kind "login" so the user signs in.)');
    }
    // A long page is listed near the screen. Say whether something was left out: read_page lists more only then (a virtualized list has no
    // more in the page than it shows), and promising it otherwise sends the agent to read the same listing again.
    if (inFrame == null && near && document.documentElement.scrollHeight > innerHeight * 1.5) {
      const pct = Math.min(100, Math.round(100 * (scrollY + innerHeight) / document.documentElement.scrollHeight));
      notes.push(total > controls || truncated ? `(showing elements near the viewport, ${pct}% of page scrolled; read_page lists everything)`
        : `(${after && mode === 'full' ? 'every visible control is listed above; ' : ''}${pct}% of the page scrolled)`);
    }

    // The page's text, a line at a time, leaving out lines that only say what the listing says (control names, messages). Only for a page with
    // few controls (all of them, not those in the listing) and little text: null when the page has more, so that no reply says it compared it.
    let lines = null;
    if (after && inFrame == null && total < FEW) {
      // All of the body's text, not pageText()'s guess at the main part: that guess flips when a dialog opens outside it. Its innerText leaves
      // out the text of open shadow roots and of frames of the same origin, which is on screen as well: theirs is added.
      const body = [document.body?.innerText || '', ...inner.map(deepText)].join('\n');
      if (body.length <= TEXT_MAX) {
        for (const [e, r] of named) {         // what every control says, in the listing or not, and what a select offers
          const n = name(e, r);
          if (n) known.add(n);
          if (e.tagName === 'SELECT') for (const o of [...e.options].slice(0, OPTIONS)) if (norm(o.text)) known.add(norm(o.text));
        }
        const have = [...known].sort((a, b) => b.length - a.length);
        const all = body.split('\n').map(norm).filter(l => {
          if (!l || known.has(l)) return false;
          let rest = l;
          for (const k of have) rest = rest.split(k).join(' ');
          return /[\p{L}\p{N}]/u.test(rest);
        });
        if (all.join('\n').length <= TEXT_CHARS) lines = all;
      }
    }

    // Compare with what the agent has been shown, then count the whole listing as shown whatever the mode.
    late();
    let moved = false, at = -1;       // the refs this listing shares with the last come in the same order, unless the page moved them
    for (const id of unfoldedIds) if (order.has(id)) { if (order.get(id) < at) moved = true; at = order.get(id); }
    order = new Map(unfoldedIds.map((id, i) => [id, i]));
    const changes = [], changedIds = [];
    listings++;
    for (const id of unfoldedIds) if (id.startsWith('ref_')) seenIn.set(id, [seenIn.get(id)?.[0] ?? listings, listings]);
    // A message whose region was written to since the agent last read is told again, though its words are the same: it fired again.
    const again = key => key.startsWith('say:') && touched.get(byRef.get(key.slice(4))?.deref()) > readTick;
    unfolded.forEach((line, i) => {
      const id = unfoldedIds[i], was = listed.get(id), now = line.trimStart();    // 'all' indents lines; the same element is the same line
      if (was !== now || again(id)) { changes.push((was ? '~ ' : '+ ') + line); changedIds.push(id); }
      listed.set(id, now);
    });
    readTick = tick;
    const here = new Set(unfoldedIds);
    for (const [key, line] of listed) {
      if (here.has(key)) continue;
      if (!key.startsWith('ref_')) listed.delete(key);                           // a message that is not up any more
      else if (gone(key)) { changes.push('- ' + line); changedIds.push(key); listed.delete(key); }
    }
    const fresh = lines?.filter(l => !textShown.has(l));
    textShown = new Set(lines);            // nothing, when the text was too much to compare: it is given whole when it fits again

    const whole = lines?.length ? ['Page text:', lines.join('\n')] : [];
    const text = [...out, ...notes, ...whole].join('\n');
    const all = [...unfolded, ...notes, ...whole].join('\n');       // (what "unchanged" is said of: the folded lines too)
    if (mode === 'delta' && !moved) {      // a sort changes no line, only their order: say it with the whole listing
      const news = fresh?.length ? ['New page text:', fresh.join('\n')] : [];
      const listing = out;
      out = changes; ids = changedIds; size = changes.reduce((n, l) => n + l.length + 1, 0);
      shorten();                           // (what is told is folded only if it is long itself)
      const diff = out.length || news.length ? [NEW_OR_CHANGED, ...out, ...news] : [lines && !blind ? NOTHING_NEW_TEXT : NOTHING_NEW];       // (not with a frame whose text cannot be read)
      if (diff.join('\n').length < [...listing, ...whole].join('\n').length) return { delta: [...diff, ...notes].join('\n') };
    }
    if (mode === 'read' && out.length && lastRead?.filter === filter && lastRead.text === all && !lastRead.told) {
      lastRead.told = true;           // asked again at once: whatever it reads through cannot pass full, so it gets the listing this time
      return `Unchanged since your last read_page (${out.length} elements; refs still valid; page text is not compared). Pass full: true to list everything again.`;
    }
    lastRead = mode === 'read' ? { filter, text: all } : null;   // only a read_page the agent asked for counts: a listing inside another tool's reply may never reach the model (harnesses trim or hide output)
    return text;
  }

  // What a heading heads: it and what follows it up to the next heading of its level or above (a heading that is alone in its box: the box, and what follows that).
  function headedBy(h) {
    const HEAD = 'h1,h2,h3,h4,h5,h6,[role=heading]', level = e => Number(/^H([1-6])$/.exec(e.tagName)?.[1] ?? e.getAttribute('aria-level') ?? 2), mine = level(h);
    let from = h;
    while (!from.nextElementSibling && from.parentElement && from.parentElement !== document.body) from = from.parentElement;
    const kids = [];
    for (let n = from; n; n = n.nextElementSibling) {
      const head = n.matches(HEAD) ? n : n.querySelector(HEAD);
      if (n !== from && head && level(head) <= mine) break;
      kids.push(n);
    }
    return kids;
  }

  // "27", "ref27" and "[ref_27]" (as the listing writes it) are ref_27: a model that reads the listing sloppily should not have to read the page again for it.
  function el(ref) {
    const m = /^\W*(?:ref_?)?(?:(f\d+)_)?(\d+)\W*$/i.exec(String(ref).trim());
    if (!m) throw new Error(`${JSON.stringify(ref)} is not a ref: refs look like ref_27, from read_page`);
    const key = `ref_${m[1] ? m[1].toLowerCase() + '_' : ''}${m[2]}`;
    const e = byRef.get(key)?.deref();
    if (!e || !e.isConnected) throw new Error(`${key} is stale or not found. Re-read the page.`);
    return e;
  }

  // Scroll the element into view if needed and return its centre in viewport CSS px.
  // Position of an element's box in the TOP viewport, adding up the offsets of any same-origin iframes it is in.
  function frameOffset(e) {
    const b = e.getBoundingClientRect(), o = framed(e.ownerDocument.defaultView);
    return { x: b.left + o.x, y: b.top + o.y, w: b.width, h: b.height };
  }
  // Where the top-left corner of a window is in the top viewport: the offsets of the same-origin frames it is in added up.
  function framed(win) {
    let x = 0, y = 0;
    for (let w = win; w && w !== window; w = w.parent) {
      const f = w.frameElement;
      if (!f) break;
      const fb = f.getBoundingClientRect();
      x += fb.left + f.clientLeft; y += fb.top + f.clientTop;
    }
    return { x, y };
  }

  // What the page shows now where a control that is hidden was: when it has swapped the control for another (a <select> for a widget of its own), that one: shown to the agent
  // in a later listing than the last that had the hidden one, with its role and name, in the same row, and the only one. Not a control that only has the same words (the Remove
  // button of the next row, which was listed with this one): that is not a swap, and the agent would act on the wrong one. Those are named, as others, and not suggested.
  function replacement(e) {
    const r = role(e), n = r && name(e, r), id = refOf.get(e);
    if (!n) return '';
    const same = [];
    for (const [key, line] of listed) {
      if (key === id || !key.startsWith('ref_') || gone(key)) continue;
      const m = /^(\w+) ("(?:[^"\\]|\\.)*") \[/.exec(line);
      if (m && m[1] === r && m[2] === JSON.stringify(n)) same.push(key);
    }
    const [now] = same;
    if (same.length === 1 && seenIn.get(now)?.[0] > (seenIn.get(id)?.[1] ?? Infinity) && byRef.get(now)?.deref()?.closest(GROUPS) === e.closest(GROUPS)) return ` Now listed with that name: ${listed.get(now)}.`;
    return same.length ? ` Other controls with that name: ${same.slice(0, 4).join(', ')} (they may be in other rows).` : '';
  }

  // The frames of other sites that are worth reading (wide), by the ref of their iframe: find looks in them when the page has no words of what it is asked for.
  function wideFrames() {
    const refs = [];
    for (const f of document.querySelectorAll('iframe')) {
      let doc = null;
      try { doc = f.contentDocument; } catch { /* another site's */ }
      if (!doc && visible(f) && wide(f, frameOffset(f))) refs.push(refFor(f));
    }
    return refs;
  }
  // For the service worker, which finds the frame of a page that it can read in the iframe that holds it: the size of that element's content box (a frame's window is as big), and the
  // names it goes by.
  function frameInfo(ref) {
    const f = el(ref);
    return { cw: f.clientWidth, ch: f.clientHeight, name: f.getAttribute('name') || '', src: f.src || '', title: f.title };
  }
  // Where the content of an iframe is in the top viewport, for what is clicked in it: and with `pt`, a point of that content (in its own coordinates), what is on top of the frame
  // there if it is not the frame (a layer over it: the click would land on that). The frame is scrolled into view first if the point would be off the screen.
  function frameBox(ref, pt) {
    aiming();
    const f = el(ref);
    if (!visible(f)) return { gone: true };
    const where = () => { const b = f.getBoundingClientRect(); return { x: b.left + f.clientLeft, y: b.top + f.clientTop }; };
    let box = where();
    if (pt && (box.x + pt[0] < 0 || box.y + pt[1] < 0 || box.x + pt[0] > innerWidth || box.y + pt[1] > innerHeight)) { f.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); box = where(); }
    let covered = '';
    if (pt) { const at = { x: box.x + pt[0], y: box.y + pt[1] }, t = under(at.x, at.y); if (t && t !== f) covered = coverName(t, at); }
    return { ...box, covered, frame: { title: clip(f.title), name: clip(f.getAttribute('name') || ''), src: String(f.getAttribute('src') || '').slice(0, 300) } };
  }

  function locate(ref, look) {
    aiming();
    const e = el(ref);
    if (!visible(e)) throw new Error(`${refOf.get(e)} is hidden now (the page no longer shows it).${replacement(e)} Re-read the page.`);
    const loc = place(e);
    // A click, a hover and a scroll (look: true or false) need a point on the screen; a field that is set ('ref') and a file that is attached (no look) do not.
    if (loc.nowhere && typeof look === 'boolean') throw new Error(`${refOf.get(e)} is off the screen (the page keeps it outside the window, as it does a closed menu or drawer), so no click reaches it. Open what shows it, then read the page again; form_input sets a field without a click.`);
    if (look === 'ref') loc.seen = looked(null, false, ref);       // what a field that is set is
    else if (look && !loc.covered) loc.seen = looked([loc.x, loc.y]);       // what a click there reaches, said with the answer: the check costs no round trip of its own (a click that is not made has none)
    return loc;
  }
  // What of the screen e's window shows, as the top viewport measures it: the part inside that window and every window around it (an element of a frame may be below the
  // frame's fold although its place is inside the top window).
  function reach(e) {
    const v = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    for (let w = e.ownerDocument.defaultView; w && w !== window; w = w.parent) {
      const o = framed(w);
      v.left = Math.max(v.left, o.x); v.top = Math.max(v.top, o.y); v.right = Math.min(v.right, o.x + w.innerWidth); v.bottom = Math.min(v.bottom, o.y + w.innerHeight);
    }
    return v;
  }
  // Where an element is in the top viewport (scrolled into view if it is not), and what to call it.
  function place(e) {
    let b = frameOffset(e);
    // Scrolled to if it is outside the window (in a frame, its own too), or if what is at its middle is something else (it is in a box that scrolls and is out of that box's
    // view: the options of a long dropdown, which a click would go through to the page below). What is at its middle is asked of its own document, in that document's terms.
    const outside = () => { const v = reach(e); return b.y < v.top || b.y + b.h > v.bottom || b.x < v.left || b.x + b.w > v.right; };
    const covered = () => { const r = e.getBoundingClientRect(), t = topAt(e.getRootNode(), r.x + r.width / 2, r.y + r.height / 2); return !!t && !e.contains(t) && !t.contains(e); };
    if (outside() || covered()) {
      for (let w = e.ownerDocument.defaultView; w && w !== window; w = w.parent) w.frameElement?.scrollIntoView({ block: 'center', behavior: 'instant' });
      e.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      b = frameOffset(e);
    }
    const at = clickPoint(e, b);
    b = { left: b.x, top: b.y, width: b.w, height: b.h };
    const r = role(e);
    return { x: at.x, y: at.y, off: disabled(e), submits: !!e.form && (e.type === 'submit' || e.type === 'image'),
      rect: { x: b.left, y: b.top, w: b.width, h: b.height }, desc: `${r || e.tagName.toLowerCase()} ${JSON.stringify(name(e, r))}`,
      ...(at.covered ? { covered: at.covered } : {}), ...(at.over ? { over: at.over } : {}), ...(at.nowhere ? { nowhere: true } : {}) };
  }
  // Where to click e: the middle of its largest line box (one box for most elements; a link that wraps has a box for each of its lines, and the middle of the box around them
  // is on the text beside it), or, when something else is on top of that, the point of its boxes nearest the middle where e, what is in it, or (for a control) its label is on
  // top. Not where an ancestor is on top: that is the text around e, or a box that e is a part of, and a click there is not on e (unless e takes no clicks: pointer-events
  // none). (calculator.net draws the word "years" over the middle of its Loan Term box: a click there lands on the word, the box never has the focus, and what is typed goes
  // nowhere.) The middle again when there is no such point (a dialog over all of it): the click goes where a user's would. Worked out in the window e is in (a frame's, too).
  // nowhere: no box of it is on the screen, so there is no point to click.
  // In a frame of the same site a point must be e's in the page too: what the page has over the frame there (a cookie bar, a header) is over e, and takes the click.
  function clickPoint(e, b) {
    const win = e.ownerDocument.defaultView, root = e.getRootNode(), o = framed(win), v = reach(e);
    const edge = { left: v.left - o.x + 1, top: v.top - o.y + 1, right: v.right - o.x - 1, bottom: v.bottom - o.y - 1 };       // (what of a box a click can reach)
    const boxes = [...e.getClientRects()].map(r => ({ x0: Math.max(r.left, edge.left), x1: Math.min(r.right, edge.right), y0: Math.max(r.top, edge.top), y1: Math.min(r.bottom, edge.bottom) }))
      .filter(r => r.x1 > r.x0 && r.y1 > r.y0).sort((p, q) => (q.x1 - q.x0) * (q.y1 - q.y0) - (p.x1 - p.x0) * (p.y1 - p.y0));
    const middle = r => ({ x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 }), out = p => ({ x: p.x + o.x, y: p.y + o.y });
    if (!boxes.length || !root.elementFromPoint) return { x: b.x + b.w / 2, y: b.y + b.h / 2, nowhere: true };
    const through = win.getComputedStyle(e).pointerEvents === 'none';
    const takes = p => { const t = topAt(root, p.x, p.y); return !!t && (e.contains(t) || t.closest('label')?.control === e || (through && t.contains(e))) && (win === window || under(p.x + o.x, p.y + o.y)?.ownerDocument === e.ownerDocument); };
    if (takes(middle(boxes[0]))) return out(middle(boxes[0]));
    for (const r of boxes) {
      const [mid, grid] = [middle(r), []];
      for (let i = 0; i <= 8; i++) for (let j = 0; j <= 4; j++) grid.push({ x: r.x0 + (r.x1 - r.x0) * i / 8, y: r.y0 + (r.y1 - r.y0) * j / 4 });
      const at = grid.sort((p, q) => Math.hypot(p.x - mid.x, p.y - mid.y) - Math.hypot(q.x - mid.x, q.y - mid.y)).find(takes);
      if (at) return out(at);
    }
    // No point of it takes a click: something is on top of all of it. The middle again, where the click goes as a user's would, and what is there is said (see coverOf).
    const at = out(middle(boxes[0]));
    return { ...at, ...coverOf(e, at) };
  }
  // What is on top of e at `at` (top viewport), when no point of e takes a click: { covered } for what is not e's, and the click is not made (a consent wall in a frame of
  // another site, a calendar over a button: a click there lands on that, and a date or a choice is made that nobody asked for); { over } for what the page means as e (a layer
  // in the small box e is wrapped in, the styled box beside a native checkbox it hides): the click goes there and does what it does, and the reply says where it went.
  // A frame is never e's own: the page behind it is out of reach.
  const OWN_BOX = 24;       // a wrapper with more elements than this is a part of the page's layout, not the box of one control
  const ACTS = CONTROLS + ',[onclick],label,summary';      // a layer that does something of its own is not the mark of a checkbox
  function coverOf(e, at) {
    const t = under(at.x, at.y);
    if (!t || e.contains(t) || t.contains(e)) return {};
    const what = coverName(t, at), box = e.parentElement, frame = t.tagName === 'IFRAME' || t.tagName === 'FRAME', doc = e.ownerDocument;
    const wrapped = !!box && box !== doc.body && box !== doc.documentElement && box.contains(t) && box.getElementsByTagName('*').length <= OWN_BOX;
    // The mark a page draws over a checkbox it hides, when the two are not in a small box: next to it, small, and doing nothing (a wall's button or backdrop is neither).
    const mark = OPACITY_OK(e) && [e.previousElementSibling, e.nextElementSibling].find(s => s?.contains(t));
    const size = mark && mark.getBoundingClientRect();
    const drawn = !!size && size.width <= 100 && size.height <= 100 && !mark.matches(ACTS) && !mark.querySelector(ACTS);
    return !frame && (wrapped || drawn) ? { over: what } : { covered: what };
  }
  // What a click at `at` would reach, as the listing would call it: a frame by its title and id, a control or heading by its role and name (with its ref, which is good to use), else its
  // tag and its first class or its text (a layer over the page has no words: "<div.fc-dialog-overlay>").
  function coverName(t, at) {
    if (t.tagName === 'IFRAME' || t.tagName === 'FRAME') {
      const label = clip(t.title || t.getAttribute('name') || '', 40), id = clip(t.id, 30);
      return `iframe${label ? ' ' + JSON.stringify(label) : ''}${id ? ` (${id})` : ''}`;
    }
    const said = hit(at.x, at.y);
    if (said?.startsWith('<') && !clip(t.innerText, 40)) { const c = t.classList[0]; return `<${t.tagName.toLowerCase()}${c ? '.' + c : ''}>`; }
    return said || `<${t.tagName.toLowerCase()}>`;
  }
  const disabled = e => e.matches(':disabled') || e.getAttribute('aria-disabled') === 'true';
  // Is the control the agent clicked disabled now? A page that has taken a click as the start of work (a search, a submit) disables its button until the work is done.
  const locked = ref => { const e = byRef.get(ref)?.deref(); return !!e?.isConnected && disabled(e); };
  // What a key can change that the listing does not show: where the page is scrolled (the window, and what holds the focus and what it is in), what has the focus,
  // and what is in that field and selected (a listing gives a value only up to 60 characters).
  const focusIds = new WeakMap();
  let focusCount = 0;
  const view = look => {
    aiming();                  // (keys are on their way)
    const f = document.activeElement;
    if (f && !focusIds.has(f)) focusIds.set(f, ++focusCount);
    let inner = 0;
    for (let e = f; e; e = e.parentElement) inner += e.scrollTop + e.scrollLeft;
    const text = typeof f?.value === 'string' ? f.value.length : f?.isContentEditable ? f.innerText.length : 0;
    const v = { x: scrollX, y: scrollY, focus: f ? focusIds.get(f) : 0, inner, text, sel: [f?.selectionStart ?? 0, f?.selectionEnd ?? 0], frame: 0 };
    if (f?.tagName === 'IFRAME') { try { v.frame = f.contentDocument ? 0 : 1; } catch { v.frame = 1; } }       // (the focus is in a frame of another site: the keys go there)
    if (look) v.seen = looked(null, true);                    // (what a key reaches, said with the answer, as locate does for a click)
    return v;
  };

  // The shadow root of an element, a closed one too (a button of a web component is as much a button): the browser tells an extension of it, for an HTML element. Asked about an SVG one (the
  // picture of an icon button, which is what a click at its middle lands on) it throws, and the check of what a click reaches ended in "could not look", and the click was not made.
  function shadowOf(e) {
    if (e.shadowRoot) return e.shadowRoot;
    try { return (typeof chrome !== 'undefined' && chrome.dom?.openOrClosedShadowRoot?.(e)) || null; } catch { return null; }
  }
  // The element at a point of a document or a shadow root, our overlay aside: its Pause button can be under the point, and the card can lie over what is looked at.
  function topAt(root, x, y) {
    const e = root.elementFromPoint?.(x, y);
    return e && e === overlayHost ? root.elementsFromPoint(x, y).find(n => n !== overlayHost) ?? null : e;
  }
  // What a click at (x, y) lands on, for a click by coordinates to say what it hit: the nearest listed element around the point,
  // with its ref (which is then good to use), else its tag and text.
  // The element at a point of the top viewport, down into same-origin frames and open shadow roots (an iframe of another site is the element: its page is not ours to read).
  function under(x, y) {
    let e = topAt(document, x, y);
    for (let i = 0; e && i < 5; i++) {
      let inner = null;
      const root = shadowOf(e);
      if (root) inner = topAt(root, x, y);
      else if (e.tagName === 'IFRAME' && e.contentDocument) {
        const b = e.getBoundingClientRect();
        x -= b.left + e.clientLeft; y -= b.top + e.clientTop;
        inner = e.contentDocument.elementFromPoint(x, y);
      }
      if (!inner || inner === e) break;
      e = inner;
    }
    return e;
  }
  function hit(x, y, floor) {
    aiming();
    seed(floor);
    const e = under(x, y);
    if (!e) return null;
    for (let p = e; p; p = p.parentElement || p.getRootNode().host || p.ownerDocument.defaultView.frameElement) {
      const r = role(p);
      if (r && (INTERACTIVE.has(r) || r === 'heading') && visible(p)) {
        const n = name(p, r);
        return `${r}${n ? ' ' + JSON.stringify(n) : ''} [${refFor(p)}]`;
      }
    }
    if (e.tagName === 'IFRAME') return `iframe${e.title ? ' ' + JSON.stringify(clip(e.title, 60)) : ''} [${refFor(e)}]`;       // (of another site: its page is not ours to read here)
    const page = e === document.documentElement || e === document.body, t = page ? '' : clip(e.innerText, 40);
    return `<${e.tagName.toLowerCase()}>${t ? ' ' + JSON.stringify(t) : ''}`;
  }

  // hit(), and what a click at that point reaches (aim), in one answer.
  function hitSeen(x, y, floor) {
    return { on: hit(x, y, floor), seen: looked([x, y]) };
  }

  // ---------- find ----------
  // A search of the page by what it says, with no model in it: the controls and headings whose role, name or state have every word of the query (case, accents and
  // order aside), else those in a row that has the words, and only when none does, the lines of the page's text that have the phrase. A hit is listed as read_page
  // lists it, with where it is (its row, else its section). At most FIND_MAX; it says plainly when nothing matches and when several do.
  const FIND_MAX = 20, FIND_TEXTS = 5;
  // Other words for a role, so that "email field" and "year dropdown" find a textbox and a combobox.
  const SAYS = { textbox: 'input field box', searchbox: 'search input field box', combobox: 'dropdown select list', checkbox: 'check box tick', radio: 'option', switch: 'toggle',
    link: 'anchor', heading: 'title header', spinbutton: 'number input field', slider: 'range' };

  // The controls and headings of the page in document order, found as readPage's walk finds them: not under aria-hidden, not inside a control (but a listbox, a tree
  // item and the list a dropdown the page draws holds are read), through open shadow roots and frames of the same origin. frames.blind: one could not be read.
  function* listables(root, frames) {
    for (const el of root.children) {
      if (el === overlayHost || ['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'svg', 'HEAD'].includes(el.tagName) || el.getAttribute('aria-hidden') === 'true') continue;
      const r = role(el), control = r && INTERACTIVE.has(r);
      if ((r === 'dialog' || r === 'grid') && visible(el)) pickCells(el);
      if (control || r === 'heading') yield [el, r];
      if (control && r !== 'listbox' && r !== 'treeitem') {
        if (r === 'combobox' && el.tagName !== 'SELECT' && el.tagName !== 'INPUT') for (const list of el.querySelectorAll('[role=listbox]')) yield* listables(list, frames);
        continue;
      }
      yield* listables(el, frames);
      if (el.shadowRoot) yield* listables(el.shadowRoot, frames);
      if (el.tagName === 'IFRAME' && visible(el)) {
        let doc = null;
        try { doc = el.contentDocument; } catch { /* cross-origin */ }
        if (doc?.body) yield* listables(doc.documentElement, frames); else frames.blind = true;
      }
    }
  }

  // What the page calls the box something is in: a fieldset's legend, a label the page gave the box, or the heading it starts with. Only a box it really is in: a
  // heading that merely comes before it on the page says nothing about it (a footer after the last section is not in that section).
  const SECTIONS = 'fieldset,[role=group],[role=radiogroup],[role=region],[role=dialog],dialog,form,[role=form],nav,[role=navigation],section,article,aside,[role=tabpanel]';
  const HEADS = 'h1,h2,h3,h4,h5,h6,[role=heading]';
  function caption(box) {
    const root = box.getRootNode(), kids = [...box.children];
    const labelled = norm((box.getAttribute('aria-labelledby') || '').split(/\s+/).map(id => id && root.getElementById?.(id)?.innerText || '').join(' '));
    const head = kids.find(c => c.matches(HEADS)) || kids.find(c => c.tagName === 'HEADER')?.querySelector(HEADS);
    return clip(box.getAttribute('aria-label') || labelled || (box.tagName === 'FIELDSET' && kids.find(c => c.tagName === 'LEGEND')?.innerText) || head?.innerText || '', 40);
  }
  function sectionOf(e) {
    for (let box = e.parentElement; box; box = box.parentElement) {
      if (!box.matches(SECTIONS)) continue;
      const t = caption(box);
      if (t) return t;
    }
    return '';
  }
  const ROW_MAX = 300;      // a row that says more than this is a page's layout, not a row
  // What a row shows, a text at a time, without what the control in it says (the Edit button's row is not "Edit Bob Smith Editor").
  function restOf(row, e) {
    const parts = [];
    for (const w = row.ownerDocument.createTreeWalker(row, 4); w.nextNode();) {
      const t = w.currentNode, p = t.parentElement;
      if (p && !e.contains(t) && !p.closest('script,style,noscript,template') && shown(p)) parts.push(t.data);
    }
    return norm(parts.join(' '));
  }
  const inSection = e => { const s = sectionOf(e); return s ? ` (in ${JSON.stringify(s)})` : ''; };

  // `w` begins a word of `text` (both folded): "term" is in "terms" and not in "predetermined", "2" is in "20" and not in "12"; with `whole`, it ends one too ("3.9.1" is in
  // "Python 3.9.1" and not in "Python 3.9.19"). Scripts that are written without spaces (Chinese, Japanese, Thai) have no word to begin or end: "登录" is in "请登录".
  const SPACELESS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
  const inWord = c => /[\p{L}\p{N}]/u.test(c ?? '') && !SPACELESS.test(c);
  const starts = (text, w, whole = false) => {
    for (let i = text.indexOf(w); i >= 0; i = text.indexOf(w, i + 1)) if (!inWord(text[i - 1]) && (!whole || !inWord(text[i + w.length]))) return true;
    return false;
  };

  function find(query, floor, inFrame) {
    seed(floor);
    if (inFrame != null && !tag) tag = `f${inFrame}_`;
    cells = new WeakMap(); pickerOn = false;
    const said = String(query ?? ''), q = fold(said), words = q.split(' ').filter(Boolean), asked = JSON.stringify(clip(said, 60));
    if (!words.length) throw new Error('find needs words to look for, e.g. {query: "Add to cart"}');
    const frames = { blind: false }, rows = new Map(), close = [], strong = words.filter(w => w.length >= 3);
    let hits = [], hidden = 0;
    // What the row of a control says (folded; '' for none, or for a row that is a page's layout).
    const rowText = e => {
      const row = e.closest('tr,[role=row],li');
      if (!row) return '';
      let t = rows.get(row);
      if (t === undefined) rows.set(row, t = row.textContent.length <= ROW_MAX * 4 ? fold(row.innerText).slice(0, ROW_MAX) : '');
      return t;
    };
    for (const [e, r] of listables(document.body || document.documentElement, frames)) {
      const n = name(e, r), st = state(e, r, n), fn = fold(n);
      // A control the page gave no name is called what its row says (the listing writes it after the control): the words may be in that.
      const own = fold(`${r} ${SAYS[r] || ''} ${n} ${[e.placeholder, e.title].filter(t => typeof t === 'string').join(' ')} ${st.replace(/(?:^| )(?:level|expanded)=\S+/g, ' ').replace(/(?:^| )value=/, ' ')}`) + (n ? '' : ` ${rowText(e)}`);
      const ownHas = w => starts(own, w);
      let rank = words.every(ownHas) ? (fn === q ? 0 : fn.includes(q) ? 1 : 2) : -1;
      if (rank < 0) {            // the words may be what its row says (the Edit button of Alice's row)
        const t = rowText(e);
        if (t && words.every(w => ownHas(w) || starts(t, w))) rank = words.some(ownHas) ? 3 : 4;
      }
      if (rank < 0) {
        const have = strong.filter(ownHas).length;
        if (have && words.length > 1) close.push({ e, r, n, st, have });
        continue;
      }
      if (!visible(e)) { hidden++; continue; }
      hits.push({ e, r, n, st, rank, cover: words.filter(w => starts(fn, w)).length, whole: words.filter(w => starts(fn, w, true)).length });
    }
    // Only the best kind of hit: all the words in the control's own, else some in it and the rest in its row, else all in its row (what Alice's row has, with no word of it
    // in the control). Within a kind, controls before headings (they are what is acted on), a name that is the query, then one that has it whole, then the one whose name says
    // most of the words ("add to cart macbook": the button called "Add to cart", not the link of the row), then the one that has them as whole words ("3.9.1", not "3.9.19");
    // the rest in page order.
    const kind = h => Math.max(0, h.rank - 2), best = hits.reduce((m, h) => Math.min(m, kind(h)), Infinity);
    hits = hits.filter(h => kind(h) === best).sort((a, b) => (a.r === 'heading') - (b.r === 'heading') || a.rank - b.rank || b.cover - a.cover || b.whole - a.whole);
    // A hit as read_page lists it, and where it is: what its row says besides the control itself, else its section.
    let placed = false;
    const line = h => {
      const row = h.e.closest('tr,[role=row],li'), rest = row && row.textContent.length <= ROW_MAX * 4 ? restOf(row, h.e) : '';
      const where = rest ? ` (row ${JSON.stringify(clip(rest, 60))})` : inSection(h.e);
      placed ||= !!where;
      return `${h.r}${h.n ? ' ' + JSON.stringify(h.n) : ''} [${refFor(h.e)}]${h.st ? ' ' + h.st : ''}${where}`;
    };
    const total = hits.length;
    if (total) {
      const lines = hits.slice(0, FIND_MAX).map(line);
      return [total === 1 ? `1 match for ${asked}:`
        : total > FIND_MAX ? `${FIND_MAX} of ${total} matches for ${asked} (add words to narrow it):`
        : `${total} matches for ${asked} (several: ${placed ? 'choose by the row or section each is in' : 'nothing on the page tells them apart'}):`, ...lines].join('\n');
    }
    // No control or heading has the words: the lines of the page's text that have the phrase. No refs: text is not something to click, and the line may say which control is near it.
    const texts = [], told = new Set();
    for (const place of places(said)) {
      if (!spots(place).length || !visible(place.e)) { hidden++; continue; }
      if (inWord(place.range.startContainer.data?.[place.range.startOffset - 1])) continue;          // (the phrase is the end of a longer word: not what was asked)
      const fits = b => b && norm(b.innerText).length > 0 && norm(b.innerText).length <= 200;
      const block = [place.e.closest('tr,[role=row]'), place.e.closest('li,dd,dt,p,blockquote,figcaption,h1,h2,h3,h4,h5,h6'), place.e].find(fits) || place.e;
      let t = norm(block.innerText || block.textContent);
      if (t.length > 120) { const at = Math.max(0, t.toLowerCase().indexOf(norm(said).toLowerCase())); t = (at > 30 ? '…' : '') + t.slice(Math.max(0, at - 30), at + 90) + '…'; }
      if (t && !told.has(t)) { told.add(t); texts.push(`text ${JSON.stringify(t)}${inSection(place.e)}`); }
      if (texts.length >= FIND_TEXTS) break;
    }
    if (texts.length) return [`No control or heading has ${asked}, but the page's text does (text has no ref: look for a control near it, or scroll to it):`, ...texts].join('\n');
    if (hidden) return `${asked} is in the page but not shown (inside something collapsed or hidden): open that first, then find it again.`;
    const nearest = close.sort((a, b) => b.have - a.have).filter(c => visible(c.e)).slice(0, 5);
    return [`Nothing on the page matches ${asked}: no control, heading or text has ${words.length > 1 ? 'all of those words' : 'that word'}.`,
      ...(nearest.length ? ['Some of the words are in:', ...nearest.map(line)] : []),
      ...(frames.blind ? ['(A frame from another site is on the page and cannot be searched.)'] : [])].join('\n');
  }

  // Can this box scroll any further that way (vertical or sideways, delta < 0: up or left)?
  const moves = (e, vertical, delta) => {
    const [at, size, whole] = vertical ? [e.scrollTop, e.clientHeight, e.scrollHeight] : [e.scrollLeft, e.clientWidth, e.scrollWidth];
    return delta < 0 ? at > 0 : at + size < whole - 1;
  };
  // The nearest scrollable box around (x, y) that can still move that way, or null: the page.
  function boxAt(x, y, vertical, delta) {
    let box = document.elementFromPoint(x, y);
    while (box && box !== document.body && box !== document.documentElement &&
      !(/auto|scroll/.test(getComputedStyle(box)[vertical ? 'overflowY' : 'overflowX']) && moves(box, vertical, delta))) box = box.parentElement;
    return !box || box === document.body || box === document.documentElement ? null : box;
  }

  // What a mouse wheel at (x, y) would do, from inside the page, for a tab that is hidden: it never takes a wheel turn (it
  // would scroll when the tab is shown). The nearest scrollable box around that point that can still move that way, else
  // the page. A hidden tab draws no frames either, so the scroll event its page waits for is sent here. False when shown.
  function scrollAt(x, y, dx, dy) {
    aiming();
    if (document.visibilityState !== 'hidden') return false;
    const vertical = dy !== 0, box = boxAt(x, y, vertical, vertical ? dy : dx);
    (box || document.scrollingElement).scrollBy({ left: dx, top: dy, behavior: 'instant' });
    (box || document).dispatchEvent(new Event('scroll', { bubbles: !box }));
    return true;
  }

  // Every place the page has `needle` (case and spacing aside), as { e, range }: e is the deepest element whose text holds it, which may
  // run over several text nodes or inline elements (a framework draws `Order #{id}` as two), and range is the match itself, so that a
  // match inside a very long element (a <pre>) is where it is. Looks in the page, its open shadow roots and its same-origin frames.
  function places(needle) {
    const want = norm(needle);
    if (!want) return [];
    const source = want.split(' ').map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*');
    const [has, re] = [new RegExp(source, 'i'), new RegExp(source, 'gi')], found = [];
    const holds = e => has.test(e.textContent);
    const down = e => {
      if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'svg'].includes(e.tagName) || !holds(e)) return false;
      let deeper = false;
      for (const c of e.children) deeper = down(c) || deeper;
      if (!deeper) inside(e, re, found);
      return true;
    };
    const visit = root => {
      for (const c of root.children) down(c);
      for (const e of root.querySelectorAll('*')) {
        if (e.shadowRoot) visit(e.shadowRoot);
        else if (e.tagName === 'IFRAME') { try { if (e.contentDocument?.body) visit(e.contentDocument); } catch { /* cross-origin */ } }
      }
    };
    visit(document);
    return found;
  }
  // The matches of re inside e as ranges (the first 300), by position in its text nodes' text.
  function inside(e, re, found) {
    // (Not the text of what is never drawn: a script, a style, a noscript, a template, the head, an svg. A page embeds its data in them.)
    const nodes = [], starts = [], walker = e.ownerDocument.createTreeWalker(e, 4 /* text */, { acceptNode: n => n.parentElement?.closest('script,style,noscript,template,head,svg') ? 2 /* reject */ : 1 });
    let sum = 0;
    for (let n; (n = walker.nextNode());) { nodes.push(n); starts.push(sum); sum += n.data.length; }
    const at = pos => { let lo = 0, hi = nodes.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= pos) lo = mid; else hi = mid - 1; } return lo; };
    let count = 0;
    for (const m of nodes.map(n => n.data).join('').matchAll(re)) {
      if (!m[0] || count++ >= 300) break;
      const [i, j] = [at(m.index), at(m.index + m[0].length - 1)], range = e.ownerDocument.createRange();
      range.setStart(nodes[i], m.index - starts[i]);
      range.setEnd(nodes[j], m.index + m[0].length - starts[j]);
      found.push({ e, range });
    }
  }
  // The line boxes of a match in the top viewport (none when it is not drawn: collapsed, display: none).
  function spots({ e, range }) {
    const o = framed(e.ownerDocument.defaultView);
    return [...range.getClientRects()].filter(r => r.width > 0 && r.height > 0)
      .map(r => ({ left: r.left + o.x, right: r.right + o.x, top: r.top + o.y, bottom: r.bottom + o.y }));
  }
  // Scroll each box that holds a match, innermost first, and then the page, until the match is in the middle of what they show. (scrollIntoView
  // on the element would put the middle of a very tall one there.) The scroll events a hidden tab does not send, a virtualized list draws on.
  function bring(place) {
    for (let b = place.e; b; b = b.parentElement || b.getRootNode().host || b.ownerDocument.defaultView.frameElement) {
      const doc = b.ownerDocument, page = b === doc.documentElement, box = page ? doc.scrollingElement : b;
      if (!box || (!page && !/auto|scroll/.test(getComputedStyle(b).overflow))) continue;
      const [r] = spots(place);
      if (!r) return;
      const o = framed(doc.defaultView), c = b.getBoundingClientRect(), win = doc.defaultView;
      const [left, top, w, h] = page ? [o.x, o.y, win.innerWidth, win.innerHeight] : [c.left + o.x + b.clientLeft, c.top + o.y + b.clientTop, b.clientWidth, b.clientHeight];
      if (r.top >= top && r.bottom <= top + h && r.left >= left && r.right <= left + w) continue;       // already in view in this box
      const [x0, y0] = [box.scrollLeft, box.scrollTop];
      box.scrollBy({ left: (r.left + r.right - 2 * left - w) / 2, top: (r.top + r.bottom - 2 * top - h) / 2, behavior: 'instant' });
      if (box.scrollLeft !== x0 || box.scrollTop !== y0) (page ? doc : box).dispatchEvent(new Event('scroll', { bubbles: page }));
    }
  }

  // Scroll toward text. A match that is on screen already is where we are ('here'); else the nearest one beyond the screen in the direction
  // of travel (sign 1: down, -1: up) is brought to the middle ('there'), else the nearest the other way; that covers a page that has it all
  // in the DOM, however long. Otherwise, with `step`, scroll one screen in the box around (x, y), else the page, else the biggest box that can:
  // a virtualized list only has the row once it has scrolled to it. Says whether anything moved, whether the text is in the page but not
  // shown (hidden: nothing to scroll to), and whether the other way can still scroll (room).
  function seek(needle, x, y, sign, step = true) {
    let hidden = false, ahead = null, behind = null;
    const nearer = (a, b) => !a || b.away < a.away ? b : a;
    for (const place of places(needle)) {
      const rects = spots(place);
      if (!rects.length || !visible(place.e)) { hidden = true; continue; }
      const r = rects.find(r => r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth);
      if (r) {
        // On screen, not just inside the screen's rectangle: a box that scrolls clips it, something may cover it.
        const [x0, x1, y0, y1] = [Math.max(r.left, 0), Math.min(r.right, innerWidth), Math.max(r.top, 0), Math.min(r.bottom, innerHeight)];
        const o = framed(place.e.ownerDocument.defaultView);
        if (place.e.contains(place.e.getRootNode().elementFromPoint((x0 + x1) / 2 - o.x, (y0 + y1) / 2 - o.y))) return { found: 'here' };
        ahead = nearer(ahead, { place, away: 0, way: 0 });          // clipped or covered: scroll to it
        continue;
      }
      const below = rects[0].top >= innerHeight, way = below ? 1 : -1, found = { place, away: below ? rects[0].top - innerHeight : -rects.at(-1).bottom, way };
      if (way === sign) ahead = nearer(ahead, found); else behind = nearer(behind, found);
    }
    const pick = ahead || behind;
    if (pick) { bring(pick.place); return { found: 'there', way: pick.way }; }
    if (hidden) return { moved: false, hidden };
    if (!step) return { moved: false };
    let box = boxAt(x, y, true, sign);
    if (!box && !moves(document.scrollingElement, true, sign)) {
      let area = 0;
      for (const e of document.querySelectorAll('*')) {
        if (e === document.body || e.scrollHeight <= e.clientHeight + 1 || !/auto|scroll/.test(getComputedStyle(e).overflowY) || !moves(e, true, sign)) continue;
        if (e.clientHeight * e.clientWidth > area) { box = e; area = e.clientHeight * e.clientWidth; }
      }
    }
    const scroller = box || document.scrollingElement, from = scroller.scrollTop;
    scroller.scrollBy({ top: sign * Math.round((box ? box.clientHeight : innerHeight) * 0.85), behavior: 'instant' });
    (box || document).dispatchEvent(new Event('scroll', { bubbles: !box }));
    return { moved: scroller.scrollTop !== from, room: moves(scroller, true, -sign) };
  }

  // Set a form value directly (selects, checkboxes, inputs) and fire input/change like a user would.
  function setValue(ref, value) {
    const e = el(ref), id = refOf.get(e), r = role(e), secret = isPassword(e);        // (known before anything is set: a page may show the field in a text box as it is)
    if (e.matches(':disabled') || e.getAttribute('aria-disabled') === 'true') throw new Error(`${id} is disabled: the page has to enable it first (another control may do that)`);
    if (e.readOnly || e.getAttribute('aria-readonly') === 'true') throw new Error(`${id} is read-only; the page sets it through its own control (e.g. a date picker): use that`);
    if (r === 'slider') return setSlider(e, value);
    const field = e.tagName === 'SELECT' || e.tagName === 'TEXTAREA' || e.isContentEditable ||
      (e.tagName === 'INPUT' && !['button', 'submit', 'reset', 'image'].includes(e.type));
    if (!field) {
      // A switch or checkbox widget built from a button or a div takes true/false by being clicked when it says otherwise.
      const yes = [true, 'true', 'on', 'checked'], no = [false, 'false', 'off', 'unchecked'];
      if (['switch', 'checkbox', 'radio', 'menuitemcheckbox', 'menuitemradio'].includes(r) && (yes.includes(value) || no.includes(value))) {
        const on = () => e.getAttribute('aria-checked') === 'true', want = yes.includes(value);
        if (on() !== want) e.click();
        return on() === want ? `checked=${on()}` : `clicked, but it still says checked=${on()} (the page may update it later)`;
      }
      if (r === 'combobox' || r === 'listbox') return { pick: true };       // a dropdown the page draws: chosen by opening it and clicking the option (pick, in tools.js)
      throw new Error(`${id} is a ${r || e.tagName.toLowerCase()}, not a form field: click it instead`);       // (a slider is set: setSlider)
    }
    let opt;
    if (e.tagName === 'SELECT') {
      opt = [...e.options].find(o => o.value === String(value) || o.text.trim() === String(value));
      if (!opt) throw new Error(`no option ${JSON.stringify(value)}; options: ${[...e.options].map(o => o.text.trim()).join(', ')}`);
      e.selectedIndex = opt.index;       // (the option itself: e.value would choose the first of those with the same value)
    } else if (e.type === 'checkbox' || e.type === 'radio') {
      // yes and no and the like in any case, or a radio's own label or value for itself (a "No" radio takes "no"). Anything else is refused: read as false, it cleared a ticked box.
      const v = String(value).trim().toLowerCase(), own = e.type === 'radio' && [e.value, name(e, r)].some(t => fold(t) === fold(value));
      const want = own || ['true', 'checked', 'on', 'yes'].includes(v) ? true : ['false', 'unchecked', 'off', 'no'].includes(v) ? false : null;
      if (want === null) throw new Error(`${r} ${JSON.stringify(name(e, r))} takes true or false (or "checked"/"unchecked", "on"/"off", "yes"/"no")${e.type === 'radio' ? ', or its own label or value' : ''}, not ${JSON.stringify(value)}`);
      if (e.checked !== want) e.click();
      return `checked=${e.checked}`;
    } else if (e.isContentEditable) {
      e.innerText = String(value);
    } else {
      const W = e.ownerDocument.defaultView;   // the element may live in an iframe's window
      const proto = e.tagName === 'TEXTAREA' ? W.HTMLTextAreaElement.prototype : W.HTMLInputElement.prototype;
      if (typedDate(e)) e.focus({ preventScroll: true });                // (as a person does it: the box is clicked, the date typed, Tab pressed; Tab has to leave something)
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, e.type === 'date' ? isoDate(String(value)) : String(value));
    }
    e.dispatchEvent(new Event('input', { bubbles: true }));
    e.dispatchEvent(new Event('change', { bubbles: true }));
    // Said as it is: a field that took something else shows what it has, not what was asked. A mask that wrote the value another way ("(555) 123-4567") is a note; a field that
    // is empty now, or has none of it (a number box that refuses "27,500", a date it cannot read, a page that puts its own value back), did not take it: a failure, so that
    // the next field of the call, and the click after it in a batch, are not made on it.
    // A select's page may put the old choice back in its change event (the options may be made anew: the same words and value are as good as the same element).
    if (opt && ![...e.selectedOptions].some(o => o === opt || (o.value === opt.value && o.text === opt.text))) throw new Error(`${r} ${JSON.stringify(name(e, r))}: the field did not keep the value: it shows ${JSON.stringify(clip(e.selectedOptions[0]?.text, 40))} now. The page may put its own value back.`);
    if (e.type === 'date') value = isoDate(String(value));          // (what the box was given: the date as it takes it)
    const now = e.tagName === 'SELECT' || secret ? null : e.isContentEditable ? e.innerText : e.value;
    if (now != null && !same(now, String(value))) {
      const shows = JSON.stringify(clip(now, 40));
      if (!kept(now, value)) throw new Error(`${r || e.tagName.toLowerCase()} ${JSON.stringify(name(e, r))}: the field did not keep the value: it shows ${shows} now. It may refuse this format (a number box takes digits only), or the page may put its own value back.`);
      return `value set, but it shows ${shows} now`;
    }
    if (typedDate(e)) return { tab: true };       // (a date typed in a box that opens a calendar: the page takes it when the box loses the focus; the service worker presses Tab)
    return r === 'combobox' && e.tagName !== 'SELECT' ? 'value set (typed only: pick an option from the list)' : 'value set';       // (a box that offers a list: the text is not a choice)
  }

  // A slider is set to a number between its ends ("min" and "max" too), or to the words the page shows for a value ("Free", "Under 10 €"). An <input type=range> by its value and the events a
  // page listens to (input, and change when it has settled); the words are found by trying each step and reading what the page shows then, and the slider is put back if none says them.
  // A widget made of divs (role=slider) is moved with the keys of the slider pattern, by the service worker (slide in tools.js).
  function setSlider(e, value) {
    if (e.tagName !== 'INPUT') return { slide: true };
    const who = `slider ${JSON.stringify(name(e, 'slider'))}`, min = Number(e.min || 0), max = Number(e.max || 100), step = Number(e.step) > 0 ? Number(e.step) : 1;
    const W = e.ownerDocument.defaultView, put = v => Object.getOwnPropertyDescriptor(W.HTMLInputElement.prototype, 'value').set.call(e, String(v));
    const fire = (...types) => { for (const t of types) e.dispatchEvent(new Event(t, { bubbles: true })); };
    const words = fold(String(value)), steps = [];
    for (let v = min; v <= max + 1e-9 && steps.length <= 100; v += step) steps.push(+v.toFixed(6));
    let to = /^[-+]?\d+(?:\.\d+)?$/.test(words) ? Number(words) : ['min', 'minimum', 'lowest'].includes(words) ? min : ['max', 'maximum', 'highest'].includes(words) ? max : null;
    if (to == null) {
      const was = e.value, shown = steps.length <= 60 ? steps.map(v => { put(v); fire('input'); return [v, sliderText(e)]; }) : [];
      put(was); fire('input');
      const exact = shown.filter(([, t]) => t && fold(t) === words), loose = shown.filter(([, t]) => t && words.length >= 2 && fold(t).includes(words));
      const hit = exact.length === 1 ? exact : exact.length ? [] : loose.length === 1 ? loose : [];
      if (!hit.length) throw new Error(`${who}: ${shown.some(([, t]) => t) ? `no value of it shows ${JSON.stringify(clip(String(value), 30))}; it shows ${shown.slice(0, 16).map(([v, t]) => `${v}: ${JSON.stringify(clip(t, 24))}`).join(', ')}${shown.length > 16 ? ', …' : ''}` : `give a number from ${min} to ${max}, or min or max`}`);
      to = hit[0][0];
    }
    put(Math.min(max, Math.max(min, to)));
    fire('input', 'change');
    const text = sliderText(e);
    return `value set to ${e.value}${Number(e.value) !== to ? ` (it goes from ${min} to ${max}${step !== 1 ? ` in steps of ${step}` : ''})` : ''}${text ? `; it shows ${JSON.stringify(clip(text, 40))}` : ''}`;
  }
  // For the service worker, which moves a slider that is made of divs with the keys: what it says its value and ends are now (numbers), and the focus on it.
  function sliderNow(ref) {
    const e = el(ref), n = sliderNumbers(e);
    return { now: Number(n.now), min: Number(n.min), max: Number(n.max), text: sliderText(e) };
  }
  function shownNow(ref) { const e = el(ref); return isPassword(e) ? (filled(e) ? 'filled' : '') : clip(shows(e), 80); }
  function focusOn(ref) { const e = el(ref); e.focus({ preventScroll: true }); return document.activeElement === e || e.contains(document.activeElement); }

  // The lists a dropdown the page draws opens: those it points to, those inside it, and the choices right after it. What a list offers: its options, else what it is made of.
  function popupsOf(e) {
    const root = e.getRootNode(), lists = [];
    for (const id of `${e.getAttribute('aria-controls') || ''} ${e.getAttribute('aria-owns') || ''}`.split(/\s+/)) { const l = id && root.getElementById?.(id); if (l) lists.push(l); }
    lists.push(...e.querySelectorAll('[role=listbox]'));
    const after = choicesAfter(e);
    if (after) lists.push(after);
    return [...new Set(lists)];
  }
  const itemsOf = l => { const o = [...l.querySelectorAll('[role=option]')]; return o.length ? o : choicesIn(l) || []; };
  // Is an option ticked or selected? null when it does not say. And is that a box that is ticked (it is its own state), not an option that the page marks (some pages mark the
  // one the pointer is over)?
  const marked = i => {
    const box = i.tagName === 'INPUT' ? i : i.querySelector('input[type=checkbox],input[type=radio]');
    if (box) return box.checked;
    for (const a of ['aria-selected', 'aria-checked']) if (i.hasAttribute(a)) return i.getAttribute(a) === 'true';
    return null;
  };
  const boxed = i => i.tagName === 'INPUT' || !!i.querySelector('input[type=checkbox],input[type=radio]');
  const fold = t => norm(t).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  // Is `words` in `text` as words (case and accents aside)? "IT" is in "IT, Finance" and not in "Digital".
  const phrase = (text, words) => { const w = fold(words); return !!w && new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u').test(fold(text)); };
  // What sets an option apart from another that says the same: the heading of the group it is in (a country under its continent), inside the list.
  function groupOf(item, list) {
    for (let g = item.parentElement; g && g !== list && list.contains(g); g = g.parentElement) {
      const own = norm([...g.childNodes].filter(n => n.nodeType === 3).map(n => n.data).join(' '));
      const head = g.getAttribute('aria-label') || own || [...g.children].find(c => !c.contains(item) && !choice(c) && norm(c.innerText))?.innerText;
      if (head) return clip(head, 40);
    }
    return '';
  }

  // A dropdown's control drawn again by the page (a framework that mounts a new widget when the value changes): the one in view with the role and name it had.
  const drawn = new Map();       // ref -> its role and name, as form_input saw it
  function control(ref) {
    try {
      const e = el(ref), r = role(e);
      drawn.set(ref, { r, n: name(e, r) });
      return e;
    } catch (err) {
      const was = drawn.get(ref), now = was && [...document.querySelectorAll('*')].filter(e => role(e) === was.r && visible(e) && name(e, was.r) === was.n);
      if (now?.length === 1) return now[0];
      throw err;
    }
  }

  // What the page shows in and around a dropdown's control, two boxes out and short of the body: a choice may be written beside the element that has the role, or be hidden from assistive
  // technology, which textOf leaves out.
  function around(e) {
    let box = e;
    for (let up = 0; up < 2 && box.parentElement && box.parentElement !== box.ownerDocument.body; up++) box = box.parentElement;       // (its own page's body: a frame's has one)
    return box.innerText || '';
  }

  // For form_input on a dropdown the page draws: whether its list is open (some of its options are shown), what it shows now, whether that says `want` (as it is: "Lithuania" is
  // not what "Vilnius, Lithuania" says) or has it among its words, whether what is around it does, what the list offers, and the option that says `want`, scrolled into view, with where to click it. That option
  // is the one that says exactly that, else the one that says it but for case and accents (a <select> is as strict): not one that only has the words (the "Female" of "Male"),
  // and not one of several (two "Georgia"): then what the list offers is given, and where the same words come twice, the groups they are in.
  async function choices(ref, want, sinceInput) {
    await quiet(sinceInput);
    aiming();
    const e = control(ref);
    const had = new Set(), found = (role(e) === 'listbox' ? [e] : popupsOf(e)).flatMap(l => itemsOf(l).filter(visible).map(i => [i, l])).filter(([i]) => !had.has(i) && had.add(i));       // (once: a list may be in another)
    const words = found.map(([i]) => norm(i.innerText)), w = fold(want), value = isPassword(e) ? '' : shows(e);       // (nor is a guess at a password answered)
    const [exact, loose] = [t => t === norm(want), t => fold(t) === w].map(ok => found.filter((_, i) => ok(words[i])));
    const alike = exact.length ? exact : loose, one = alike.length === 1 ? alike[0][0] : null;
    const names = [...new Set(words)].sort((a, b) => fold(b).includes(w) - fold(a).includes(w));       // (those with the words first: a long list shows them)
    return { value: value.slice(0, 1000), says: !!w && fold(value) === w, has: phrase(value, want), beside: phrase(around(e), want), open: found.length > 0,
      options: names.slice(0, 20).map(t => clip(t, 200)), more: names.length > 20,
      twice: alike.length > 1 ? alike.slice(0, 8).map(([i, l]) => groupOf(i, l)) : [],
      hit: one && { ...place(one), text: clip(norm(one.innerText), 200), selected: marked(one), box: boxed(one) } };
  }

  // ---------- type ----------
  // What `type` has to say about the text it typed. Not by what the field holds afterwards: a tag box turns "foo," into a chip and empties its input, an editor with a hidden
  // textarea empties it after reading it, and the text is where the widget took it. By what reached the field: whether it had the focus when the typing began, and whether it
  // was given input (watch, once the click is made; landed, once the text is typed). Only a field that had neither did not get the text. A field that got it and shows something
  // else says what it shows, and what appeared elsewhere on the page. A password's value is never said.
  const editable = e => !!e && ((e.tagName === 'INPUT' && !['checkbox', 'radio', 'file', 'button', 'submit', 'reset', 'image', 'range', 'color'].includes(e.type)) || e.tagName === 'TEXTAREA' || e.isContentEditable);
  // The element that has the focus, through shadow roots (a closed one too: an extension may open it) and frames of the same origin; undefined when it cannot be told (a frame
  // of another site).
  function focused() {
    let a = document.activeElement;
    for (let i = 0; a && i < 5; i++) {
      const root = shadowOf(a);
      if (root?.activeElement) a = root.activeElement;
      else if (a.tagName === 'IFRAME') { try { if (!a.contentDocument) return undefined; a = a.contentDocument.activeElement; } catch { return undefined; } } else break;
    }
    return a;
  }
  let typing = null;
  // Begin to watch the field the text is to be typed into: the ref, else what has the focus. False when there is nothing to judge (not a field: a widget made of divs is its own
  // business; a ref that is gone; a frame of another site).
  function watch(ref) {
    aiming();                  // (and so are these)
    typing?.stop();
    typing = null;
    let e;
    try { e = ref ? el(ref) : focused(); } catch { return false; }
    if (!e || (ref && !editable(e))) return false;
    isPassword(e);          // (noted before the text goes in: a page may show it in a text box as it goes)
    const t = typing = { e, got: false, focus: ref ? focused() === e : true, added: [], drew: false, flush() {}, stop() {} };
    const hear = () => { t.got = true; };
    const mark = r => {      // the page drew something besides the box (a suggestion shown, a count): not what is inside it, nor what its own boxes do when it has the focus
      const x = r.target;
      if (e.contains(x) || (r.type === 'attributes' && x.contains(e))) return;
      t.drew = true;
    };
    const watcher = new MutationObserver(records => {
      for (const r of records) {
        if (ours(r)) continue;
        mark(r);
        for (const n of r.addedNodes) {
          const text = clip(n.textContent, 40);
          if (!text || e.contains(n) || n.contains(e)) continue;
          const at = t.added.findIndex(a => text.includes(a));       // (a page that writes all it has so far each time says the last, not each)
          if (at >= 0) t.added[at] = text; else if (!t.added.includes(text) && t.added.length < 3) t.added.push(text);
        }
      }
    });
    for (const type of ['beforeinput', 'input']) e.addEventListener(type, hear, true);
    // (What a page shows and hides it does with these attributes, as often as with nodes: store.steampowered.com's tag box shows a row by changing its style.)
    watcher.observe(document, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'style', 'class', 'open', 'aria-expanded', 'aria-hidden', 'aria-selected'] });
    t.flush = () => { for (const r of watcher.takeRecords()) { if (ours(r)) continue; mark(r); } };
    t.stop = () => { for (const type of ['beforeinput', 'input']) e.removeEventListener(type, hear, true); watcher.disconnect(); };
    return true;
  }
  // { lost } if the text did not go in, with why; { note } if the field got it and shows something else; {} if all is as it should be.
  async function landed(typed) {
    const t = typing;
    typing = null;
    if (!t) return {};
    const { e } = t, now = () => editable(e) ? (e.isContentEditable ? e.innerText : e.value) : null, has = () => now() != null && fold(now()).includes(fold(typed));
    if (!editable(e)) {          // (no ref, and what has the focus is not a field: text is inserted into fields only)
      t.stop();
      return t.got ? {} : { lost: 'no field has the focus: the text went nowhere. Click a field first, or give type its ref.' };
    }
    if (t.got && !has()) await new Promise(r => setTimeout(r, 120));          // (a page that empties the box, or puts its own value back, a moment later)
    t.flush();
    t.stop();
    const r = role(e), who = `${r} ${JSON.stringify(name(e, r))}`, stirred = t.drew;       // (stirred: the page drew something while the text was typed: suggestions, a count)
    const none = !t.got && !t.focus, secret = isPassword(e);       // (a box that did not have the focus and was given no input got nothing, though it may hold the words already)
    if (!none && !e.readOnly && has()) return stirred ? { stirred } : {};
    // (A read-only box is told the typing, and takes none of it.)
    if (e.readOnly || none) {
      const still = secret ? `the value of ${who} did not change` : `${who} still shows ${JSON.stringify(clip(now(), 40))}`;
      return { lost: `${still}: the text did not go in. ${e.readOnly ? 'It is read-only: use the page\'s own control.' : 'Something may be on top of it, or the page refuses it; form_input sets it directly.'}` };
    }
    const shows = secret ? `the value of ${who} is not what was typed (it is not said)` : `${who} shows ${JSON.stringify(clip(now(), 40))} now`;
    return { note: `${shows}${t.added.length ? `; new on the page: ${t.added.map(a => JSON.stringify(a)).join(', ')}` : ''}`, ...(stirred ? { stirred } : {}) };
  }

  // ---------- what an action is about to touch ----------
  // Asked by the service worker (gate in sw.js) just before an input goes in (the press of a click, a key, the text typed, a field set), to decide whether the user is asked first:
  // what the input will reach, by ref, by point, or (neither given) what has the focus: its role and every name it goes by; whether it is a field that holds a secret (a
  // password, a card, a one-time code); and, for a control in a form or a field of one, the name of the form's submit button and whether the form has such a field. It only
  // reads: nothing is scrolled, drawn or clicked, and no value is said.
  // Unicode letters count as letters: "Kortelės numeris" is a card number.
  const word = src => new RegExp(`(?<!\\p{L})(?:${src})(?!\\p{L})`, 'iu');
  // What a checkout or a sign-in calls its fields, when it does not say with autocomplete: a card number, its security code, its expiry; a code that is sent or generated.
  const CARD = word(String.raw`card[\s_-]*(?:num(?:ber)?|no|nr|security|verification)|cc[\s_-]*(?:num(?:ber)?|no|exp|csc|cvc|cvv)|cardnumber|ccnum|cvv2?|cvc2?|cvn|csc|credit[\s_-]*card|debit[\s_-]*card|expir(?:y|ation)|exp[\s_-]*(?:date|month|year)|mm[\s_/-]*yy|kortel\p{L}*[\s_-]*numer\p{L}*|kartennummer|kreditkarte|num[eé]ro[\s_-]*de[\s_-]*carte|n[uú]mero[\s_-]*(?:de|do|da)[\s_-]*(?:tarjeta|cart[aã]o)`);
  const OTP = word(String.raw`otp|totp|one[\s_-]*time|2fa|mfa|two[\s_-]*factor|verification[\s_-]*code|security[\s_-]*code|auth(?:entication|enticator)?[\s_-]*code|sms[\s_-]*code|passcode|authenticator|vienkartin\p{L}*|patvirtinimo[\s_-]*kod\p{L}*|verifizierungscode|best[aä]tigungscode|code[\s_-]*de[\s_-]*v[eé]rification|c[oó]digo[\s_-]*de[\s_-]*(?:verificaci[oó]n|seguridad|verifica[cç][aã]o)`);
  const PASSWORD = word(String.raw`password|passwd|pwd|slapta[zž]od\p{L}*|passwort|mot[\s_-]*de[\s_-]*passe|contrase[nñ]a|senha`);
  const NOT_A_PASSWORD = /hint|forgot|reset|rule|requirement|strength|manager|show|reveal|toggle/i;
  // A PIN, and a short numeric box that is just called "code" (not a zip, a coupon or a promo code: those say so).
  const PIN = word(String.raw`pin`);
  const CODE = word(String.raw`code|kodas|kodą|kod|c[oó]digo`);
  const NOT_A_CODE = /zip|postal|post|promo|coupon|discount|voucher|gift|referral|invite|area|country|colou?r|source|captcha/i;
  // 'password', 'card', 'otp', 'pin', or '' for a field that is none of them (and for what is not a field). known: its name, when the caller has it.
  function secretKind(e, known) {
    if (!editable(e)) return '';
    if (e.type === 'password') return 'password';
    const tokens = (e.getAttribute('autocomplete') || '').toLowerCase().split(/\s+/);
    if (tokens.some(k => k === 'current-password' || k === 'new-password')) return 'password';
    if (tokens.some(k => k.startsWith('cc-'))) return 'card';
    if (tokens.includes('one-time-code')) return 'otp';
    if (e.isContentEditable || e.tagName === 'TEXTAREA') return '';
    const said = [e.name, e.id, e.getAttribute('aria-label'), e.placeholder, known ?? name(e, role(e))].filter(v => typeof v === 'string').join(' ').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2');       // (creditCardNumber is "credit Card Number")
    if (CARD.test(said)) return 'card';
    if (OTP.test(said)) return 'otp';
    if (PIN.test(said)) return 'pin';
    if (e.getAttribute('inputmode') === 'numeric' && e.maxLength > 0 && e.maxLength <= 8 && CODE.test(said) && !NOT_A_CODE.test(said)) return 'otp';
    // A password the page shows (a "show password" switch makes it a text box): still called one, and autocomplete says so more often than not.
    if (['text', ''].includes(e.type) && PASSWORD.test(said) && !NOT_A_PASSWORD.test(said)) return 'password';
    return '';
  }
  // A password, however the page has the field now: one that it shows in a text box after a "show password" switch is still one. autocomplete or its name usually says so, and it is
  // remembered here for the field that nothing says it of. Its value is never said, and never compared (a guess would be answered): it is filled, or it is not.
  const passwords = new WeakSet();
  // (The first test keeps a listing fast: secretKind can say nothing of a button or a link, and asking whether it is editable costs on a page with hundreds.)
  const isPassword = (e, known) => passwords.has(e) || ((e.tagName === 'INPUT' || e.tagName === 'TEXTAREA' || e.hasAttribute('autocomplete')) && secretKind(e, known) === 'password' && !!passwords.add(e));
  const filled = e => !!(e.isContentEditable ? e.innerText : e.value);
  const kindOf = e => isPassword(e) ? 'password' : secretKind(e);       // (for what an action is about to touch: a password shown in a text box is one all the same)

  const SUBMITS = e => (e.tagName === 'BUTTON' && e.type === 'submit') || (e.tagName === 'INPUT' && (e.type === 'submit' || e.type === 'image'));
  // A <form> answers .elements, .querySelectorAll, .tagName and the like with a control of its own name (<input name="elements">): its controls are asked of the prototype, not of it.
  const QSA = Element.prototype.querySelectorAll;
  const FORM_CONTROLS = Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, 'elements').get;
  const controlsOf = f => { try { return [...FORM_CONTROLS.call(f)]; } catch { return [...QSA.call(f, 'input,textarea,select,button')]; } };       // (a form's, with the ones that belong to it from outside; else the box's)
  // The box that a control's form is: its <form>, or, on a page that has none round its fields, the nearest box up to four levels that holds a secret field and not many controls.
  function formOf(e) {
    if (e.form) return e.form;
    let box = e.parentElement;
    for (let up = 0; box && box !== document.body && up < 4; box = box.parentElement, up++) {
      const fields = [...QSA.call(box, 'input,textarea,select')];
      if (fields.length <= 14 && fields.some(f => visible(f) && kindOf(f))) return box;
    }
    return null;
  }
  const secretIn = f => { for (const c of controlsOf(f)) if (visible(c) && kindOf(c)) return kindOf(c); return ''; };
  // The control that Enter in a field presses: the first submit button of its form.
  const defaultSubmit = f => { const b = controlsOf(f).find(SUBMITS); return b && !b.disabled ? b : null; };
  // (An option of a list the page draws is a control: a menu that has "Delete everything" among its options deletes when it is picked.)
  const NOT_ACTS = new Set(['textbox', 'searchbox', 'checkbox', 'radio', 'switch', 'combobox', 'listbox', 'spinbutton', 'slider', 'menuitemcheckbox', 'menuitemradio', 'tab', 'heading', 'img']);

  // Every name a control goes by, for the words that a user would call it by: the page may label it one thing (aria-label) and show another (its text), a link made of an image says
  // it in the image's alt, and a box with no role (a div that has a click handler, with an icon in it) is what the small box round it says. A plain paragraph's words are not a name.
  function namesOf(t, r, generic) {
    const out = new Set(), add = v => { v = norm(typeof v === 'string' ? v : ''); if (v && !(generic && v.length > 40)) out.add(clip(v)); };
    const own = e => {
      const words = norm(e.innerText || e.textContent);
      add(e.getAttribute('aria-label')); add(e.getAttribute('title')); add(words);
      if (e.tagName === 'INPUT' && ['button', 'submit', 'reset'].includes(e.type)) add(e.value);
      if (e.tagName === 'IMG' || (e.tagName === 'INPUT' && e.type === 'image')) add(e.getAttribute('alt'));
      // What is made of pictures is called by them (a link that is an image, a button that is an icon with a title in it); one that has words is called by its words, and not by the
      // alt of a product's photo in it.
      if (!words) for (const i of [...QSA.call(e, 'img[alt],[aria-label],svg title')].slice(0, 6)) add(i.getAttribute('alt') ?? i.getAttribute('aria-label') ?? i.textContent);
    };
    add(name(t, r));
    own(t);
    if (generic) for (let p = t.parentElement, up = 0; p && p !== document.body && up < 4; p = p.parentElement, up++) {
      try { if (p.childElementCount > 8 || norm(p.innerText).length > 40) break; own(p); } catch { break; }       // (a small box: a big one is a part of the page)
    }
    return [...out];
  }
  // The buttons round a box to type in: for a page that sends what is typed with Enter (a chat, a comment box) and has no form to say so. The nearest box that has some, four levels out
  // at most, and not a whole page of them.
  function near(t) {
    for (let box = t.parentElement, up = 0; box && box !== document.body && up < 4; box = box.parentElement, up++) {
      const found = [...QSA.call(box, 'button,[role=button],input[type=submit],input[type=button]')].filter(b => visible(b) && !disabled(b) && !b.contains(t));
      if (found.length > 8) break;
      if (found.length) return found.flatMap(b => namesOf(b, role(b), false));
    }
    return [];
  }

  // Which element and which page, said as one string: the same one a moment later is the same control (an Allow is for the control the user was shown, not for another of the
  // same name, and not for what a page puts there in the meantime).
  const epoch = Math.random().toString(36).slice(2);
  const aimIds = new WeakMap();
  let aimCount = 0;
  const idOf = e => { if (!aimIds.has(e)) aimIds.set(e, ++aimCount); return `${epoch}.${aimIds.get(e)}`; };

  // withNear: the buttons round a box to type in too (for an Enter in it: nothing else asks for them).
  function aim(ref, at, withNear) {
    if (at) aiming();                  // (looked at again after the user's answer, just before the click)
    let e = ref ? el(ref) : at ? under(at[0], at[1]) : focused() ?? document.activeElement;
    if (!e || e === document.body || e === document.documentElement) return null;
    // A label passes a click (and the focus, which is where typing goes) on to its control: that is what it reaches.
    const label = e.closest('label');
    if (label?.control && label.control !== e && !e.closest('a[href],button,input,select,textarea,[role=button],[role=link]')) e = label.control;
    let t = e;
    if (at && !ref) {                                       // a click lands on text or an icon inside the button: the button is what it presses
      for (let p = e; p; p = p.parentElement || p.getRootNode().host || p.ownerDocument.defaultView.frameElement) {
        const r = role(p);
        if (r && INTERACTIVE.has(r) && visible(p)) { t = p; break; }
      }
    }
    const r = role(t), generic = !(r && INTERACTIVE.has(r)), said = name(t, r);
    const framed = t.tagName === 'IFRAME';                  // (a frame of another site: its page is not ours to read, so its title, name and address are what is known of it)
    const f = framed ? null : formOf(t);
    const button = f && defaultSubmit(f);
    return {
      id: idOf(t), role: r || '', name: generic && said.length > 40 ? '' : said,       // (what a plain paragraph says is not what a button is called)
      names: framed ? [t.title, t.name].filter(Boolean).map(v => clip(v)) : namesOf(t, r, generic),
      acts: !NOT_ACTS.has(r) && !editable(t),
      field: kindOf(t),
      input: t.tagName === 'INPUT' && editable(t),                        // Enter in it submits its form
      editable: editable(t), near: withNear && editable(t) ? near(t) : [],            // (Enter in a box to type in may send it: a chat, a comment box)
      submits: t.form ? SUBMITS(t) : !!f && r === 'button',                     // (a page with no form round its fields: any button in the box that holds a secret field)
      form: f ? { submit: button ? name(button, role(button)) : '', field: secretIn(f) } : null,
      frame: framed ? { title: clip(t.title), name: clip(t.name), src: String(t.getAttribute('src') || '').slice(0, 300) } : null,
    };
  }

  // aim, as an answer that is given with another: a page that makes it throw says so, and the service worker refuses only if it needed the look.
  const looked = (at, withNear, ref) => { try { return aim(ref ?? null, at, withNear); } catch (e) { return { error: e.message }; } };
  // watch, and what has the focus, where the typing that follows goes (see aim).
  const watchSeen = (ref, look) => { const ok = watch(ref); return look ? { ok, seen: looked(null) } : ok; };

  // ---------- expect ----------
  // The lines of text the page shows, as a user reads them: what a block holds is a line, and a <br> ends one. Through open shadow roots, however deep (a slot has what is put in
  // it), and frames of the same origin: innerText leaves out what a shadow root draws. Only what is seen: not text that is transparent, hidden or put off the page (where a user
  // cannot scroll to it), and of a <select> the option it shows, not all of them (innerText has all of them, and the other two).
  const UNREAD = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'svg', 'INPUT', 'TEXTAREA', 'CANVAS', 'VIDEO', 'AUDIO', 'OBJECT', 'EMBED']);
  function pageLines() {
    const lines = [];
    let line = '';
    const end = () => { const t = norm(line); if (t) lines.push(t); line = ''; };
    const words = (n, cs) => {
      if (!n.data.trim()) { line += ' '; return; }       // (the space between two inline things)
      if (cs.visibility !== 'visible') return;
      const doc = n.ownerDocument, win = doc.defaultView, rect = doc.createRange(), de = doc.documentElement;
      rect.selectNodeContents(n);
      const b = rect.getBoundingClientRect();
      if (!(b.width || b.height) || b.bottom + win.scrollY <= 0 || b.right + win.scrollX <= (cs.direction === 'rtl' ? -(de.scrollWidth - de.clientWidth) : 0)) return;
      if (/^pre|break-spaces/.test(cs.whiteSpace)) n.data.split('\n').forEach((part, i) => { if (i) end(); line += part; });       // (a <pre> has its lines)
      else line += n.data;
    };
    const read = (nodes, cs) => { for (const n of nodes) { if (n.nodeType === 3) words(n, cs); else if (n.nodeType === 1) element(n); } };
    const element = e => {
      if (e === overlayHost || UNREAD.has(e.tagName)) return;
      if (e.tagName === 'BR') { end(); return; }
      const cs = e.ownerDocument.defaultView.getComputedStyle(e), contents = cs.display === 'contents';
      if (cs.display === 'none' || (!contents && e.checkVisibility && !e.checkVisibility({ checkOpacity: true }))) return;
      const block = !/^(inline|contents|table-cell|ruby)/.test(cs.display);
      if (block) end();
      let kids = e.tagName === 'SLOT' ? e.assignedNodes({ flatten: true }) : (e.shadowRoot || e).childNodes;
      if (cs.contentVisibility === 'hidden') kids = [];                                                              // (what is in it is skipped)
      else if (e.tagName === 'DETAILS' && !e.open) kids = [...e.children].filter(c => c.tagName === 'SUMMARY').slice(0, 1);       // (closed: only what it says it is)
      if (e.tagName === 'SELECT') {
        const list = e.multiple || e.size > 1;
        for (const o of e.options) if (list || o.selected) { line += ` ${o.label} `; if (list) end(); }
      } else if (e.tagName === 'IFRAME' || e.tagName === 'FRAME') {
        let doc = null;
        try { doc = e.contentDocument; } catch { /* another site's */ }
        if (doc?.documentElement) element(doc.documentElement);
      } else read(kids, cs);
      if (block) end(); else if (cs.display === 'table-cell') line += ' ';
    };
    if (document.documentElement) element(document.documentElement);
    end();
    return lines;
  }
  // Does what a field shows have what it was given? Its letters and digits in order, whatever a mask puts between them: "5551234567" is in "(555) 123-4567", "1000" in "$1,000.00".
  const kept = (now, value) => {
    const [a, b] = [now, value].map(t => fold(t).replace(/[^\p{L}\p{N}]/gu, ''));
    let i = 0;
    for (const c of a) if (c === b[i]) i++;
    return !!a && i === b.length;
  };
  // The same words (case, accents and spacing aside), or the same number ("27,500" and "27500": a page may write what it was given as it likes), or one of a list ("A, B").
  // A comma sets off thousands only before a group of exactly three digits: "1,5" is not 15.
  const number = t => /^[-+]?\d[\d,\s]*(?:\.\d+)?$/.test(norm(t)) && !/,(?!\d{3}(?!\d))/.test(norm(t)) ? Number(norm(t).replace(/[,\s]/g, '')) : NaN;
  const same = (a, b) => fold(a) === fold(b) || (number(a) === number(b) && !Number.isNaN(number(a))) || fold(a).split(/\s*[,;|]\s*/).includes(fold(b));
  // What a control shows, against what was expected of it: { ok, desc, shows } (or an error: the ref is not on the page any more).
  function shownBy(ref, want) {
    let e;
    try { e = el(ref); } catch (err) { return { error: err.message }; }
    const r = role(e), desc = `${r || e.tagName.toLowerCase()} ${JSON.stringify(name(e, r))}`, w = String(want);
    // A password is never said, and never compared (a guess would be answered): it is filled, or it is not, and that is all that is asked of it.
    if (isPassword(e)) return { desc, shows: filled(e) ? 'filled' : 'empty', ok: filled(e) === !!w.trim() };
    if (e.type === 'checkbox' || e.type === 'radio' || ['checkbox', 'radio', 'switch', 'menuitemcheckbox', 'menuitemradio'].includes(r)) {
      const on = e.checked ?? e.getAttribute('aria-checked') === 'true', ask = ['true', 'on', 'checked', 'yes'].includes(fold(w)) ? true : ['false', 'off', 'unchecked', 'no'].includes(fold(w)) ? false : null;
      return { desc, shows: on ? 'checked' : 'not checked', ok: ask === on };
    }
    if (e.tagName === 'SELECT') {
      const chosen = [...e.selectedOptions];
      return { desc, shows: chosen.map(o => norm(o.text)).join(', '), ok: chosen.some(o => same(o.text, w) || same(o.value, w)) };
    }
    const field = e.tagName === 'INPUT' || e.tagName === 'TEXTAREA' || e.isContentEditable || ['textbox', 'searchbox', 'combobox', 'listbox', 'spinbutton', 'slider'].includes(r);
    const shown = field ? clip(e.isContentEditable ? e.innerText : shows(e), 40) : clip(e.innerText || e.textContent, 40);
    // A field must show what was asked; anything else that has text (a heading, a status) has it among its words.
    return { desc, shows: shown, ok: field ? same(shown, w) || same(norm(e.isContentEditable ? e.innerText : shows(e)), w) : fold(e.innerText || e.textContent).includes(fold(w)) };
  }
  // For expect: does the page show it now? text: its words are in what the page shows; gone: they are; ref and value: that control shows that value. The line that has the
  // words is said (when it is one line: a phrase may run over two elements).
  function expects(want) {
    const out = {};
    if (want.text != null || want.gone != null) {
      const lines = pageLines(), all = fold(lines.join(' '));
      for (const [k, words] of [['text', want.text], ['gone', want.gone]]) {
        if (words == null) continue;
        const line = lines.find(l => fold(l).includes(fold(words)));
        out[k] = { found: !!line || all.includes(fold(words)), line: line ? clip(line, 100) : '' };
      }
    }
    if (want.ref != null) out.field = shownBy(want.ref, want.value);
    return out;
  }
  // What the page shows, for the reply to an expect that did not hold: its messages (an alert, a status), and the lines of its text that have some of the words, else its first.
  function glance(words) {
    const msgs = [...document.querySelectorAll(LIVE)].filter(visible).map(a => norm(said(a))).filter(Boolean).slice(0, 2).map(t => `message ${JSON.stringify(clip(t, 100))}`);
    const lines = pageLines(), ws = fold(words).split(' ').filter(w => w.length >= 3);
    const near = lines.filter(l => ws.some(w => fold(l).includes(w))).slice(0, 3), shown = (near.length ? near : lines.slice(0, 3)).map(l => JSON.stringify(clip(l, 100)));
    const all = [...msgs, ...shown];
    return all.length ? `The page shows: ${all.join(' | ')}.` : 'The page shows no text.';
  }

  // Tag a file input (the ref itself, the control of a label, or one inside it) so CDP can find it by selector.
  function markFileInput(ref) {
    const e = el(ref);
    const input = (e.tagName === 'INPUT' && e.type === 'file') ? e
      : e.control?.type === 'file' ? e.control
      : e.querySelector?.('input[type=file]') || e.closest?.('label')?.control;
    if (!input || input.type !== 'file') throw new Error(`${ref} is not a file input`);
    // (A selector cannot reach into a frame or a shadow root: the caller clicks instead, and no mark is left on the input.)
    if (input.getRootNode() !== document) throw new Error('file inputs inside frames or shadow roots are not reached by a selector');
    const token = Math.random().toString(36).slice(2);
    input.setAttribute('data-sc-file', token);
    return token;
  }
  function unmark(token) { document.querySelector(`[data-sc-file="${token}"]`)?.removeAttribute('data-sc-file'); }

  function pageText(maxChars = 30000) {
    // Prefer <main>/<article> only when it holds most of the text (it drops nav/ads); otherwise footers
    // and status lines outside it (e.g. "2 items left") would be lost.
    const body = document.body?.innerText || '';
    const main = document.querySelector('main, article, [role=main]')?.innerText || '';
    const t = (main.length >= body.length * 0.6 ? main : body).replace(/\n{3,}/g, '\n\n').trim();
    return t.length > maxChars ? t.slice(0, maxChars) + '\n… truncated' : t;
  }

  // ---------- overlay ----------
  let overlayHost = null, ui = null;
  const pos = { x: innerWidth / 2, y: innerHeight / 2 };

  // The agent's input is on its way to this page. Its clicks are as trusted as the user's, and the Pause button can be where it clicks (the pill changes width with what it
  // says), so the button takes no pointer events meanwhile: from the look for where to point, or the cursor's move there, until the click lands (ripple) or the call ends
  // (rest), and never longer than `ms` whatever happens. The rest of the time the user can press it. Nor do the agent's keys reach it: its Tab passes the button by, and the
  // button gives up the focus if it has it.
  let aimed = 0;          // the timer of that time; 0 when no input is on its way
  function aiming(ms = 5000) {
    clearTimeout(aimed);
    aimed = ms && setTimeout(() => aiming(0), ms);
    if (!ui) return;
    ui.root.classList.toggle('aiming', !!ms);
    if (ui.pz.tabIndex !== (ms ? -1 : 0)) ui.pz.tabIndex = ms ? -1 : 0;       // (set only when it changes: each write costs a pass over the styles)
    if (ms && ui.sh.activeElement === ui.pz) ui.pz.blur();
  }

  function ensureOverlay() {
    if (ui) return ui;
    overlayHost = document.createElement('div');
    overlayHost.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
    const sh = overlayHost.attachShadow({ mode: 'closed' });
    sh.innerHTML = `<style>
      /* !important here beats the page's own !important on the host: it cannot make the card unseen with a mask, a blend, a transparent text colour or the colours it takes from
         the host. (--c and --ink are set on the host, per agent: see paint.) */
      :host{--c:#8958FE;--ink:#8454f4;--ease:cubic-bezier(.23,1,.32,1);--sans:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif!important;
        --shadow:0 1px 2px rgba(0,0,0,.12),0 8px 24px rgba(0,0,0,.16)!important;
        --surface:#f6f6f7!important;--raised:#efeff1!important;--bg:#ffffff!important;--border:#e4e4e7!important;--border-strong:#d4d4d8!important;--text:#18181b!important;--text-secondary:#52525b!important;--btn-bg:#18181b!important;--btn-fg:#ffffff!important;
        mask:none!important;-webkit-mask-box-image:none!important;mix-blend-mode:normal!important;-webkit-text-fill-color:currentcolor!important}
      @media (prefers-color-scheme:dark){:host{--surface:#1e1e21!important;--raised:#27272a!important;--bg:#161618!important;--border:#2e2e32!important;--border-strong:#3f3f46!important;--text:#f4f4f5!important;--text-secondary:#a1a1aa!important;--btn-bg:#f4f4f5!important;--btn-fg:#18181b!important}}
      .ring{position:fixed;inset:0;border:4px solid var(--c);opacity:0;transition:opacity .2s var(--ease)}
      .on .ring{opacity:1}
      .on.waiting .ring{border-width:5px}
      .edge{position:fixed;inset:5px;border:3px solid color-mix(in srgb,var(--c) 28%,transparent);opacity:0;transition:opacity .2s var(--ease)}
      .on.waiting .edge{opacity:1}
      .cur{position:fixed;left:0;top:0;opacity:0;transition:opacity .15s var(--ease);will-change:transform}
      .on .cur{opacity:1}
      .cur svg{display:block}
      .tag{position:absolute;left:18px;top:20px;background:var(--ink);color:#fff;font:600 11px/1 var(--sans);
        padding:4px 8px;border-radius:999px;white-space:nowrap;max-width:260px;overflow:hidden;text-overflow:ellipsis}
      .hl{position:fixed;border:2px solid var(--c);border-radius:8px;background:color-mix(in srgb,var(--c) 12%,transparent);
        opacity:0;transition:all .18s var(--ease)}
      .rip{position:fixed;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;border:2px solid var(--c);
        animation:rip .45s var(--ease) forwards}
      @keyframes rip{from{transform:scale(.4);opacity:1}to{transform:scale(3.2);opacity:0}}
      .pill{position:fixed;left:50%;bottom:16px;transform:translateX(-50%) translateY(8px);opacity:0;
        background:#18181b;color:#f4f4f5;font:500 12px/1.2 var(--sans);padding:8px 12px;border-radius:999px;box-shadow:var(--shadow);
        max-width:70vw;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:opacity .2s var(--ease),transform .2s var(--ease);display:flex;gap:8px;align-items:center}
      .on .pill{opacity:1;transform:translateX(-50%)}
      .pill .txt{overflow:hidden;text-overflow:ellipsis}
      /* Between two calls the agent is thinking, and a slow model takes a while: the outline, cursor and pill stay up, softer, the dot a ring. The change waits a
         second, so that calls that follow each other quickly do not make it blink. Nothing loops. */
      .pill .dot{box-sizing:border-box;border:2px solid transparent;transition:background-color .3s var(--ease),border-color .3s var(--ease)}
      .on.think .ring{opacity:.8;transition-delay:1s}
      .on.think .cur{opacity:.6;transition-delay:1s}
      .think .pill .dot{background:transparent;border-color:var(--c);transition-delay:1s}
      /* A tab the agent used before and is not working in now keeps the outline only: the pill and the cursor are where it works (the Pause button goes with the pill). */
      .on.aside .cur{opacity:0;transition-delay:0s}
      .on.aside .pill{opacity:0;transform:translateX(-50%) translateY(8px)}
      .on.aside .pz{pointer-events:none;visibility:hidden}
      .pz{pointer-events:none;visibility:hidden;flex:none;font:600 12px/1 var(--sans);color:#f4f4f5;background:rgba(255,255,255,.14);border:0;border-radius:999px;padding:4px 10px;margin:-4px -6px -4px 4px;cursor:pointer;
        transition:background-color .15s var(--ease),transform .15s var(--ease)}
      .on .pz{pointer-events:auto;visibility:inherit}   /* not "visible": the host is hidden while a screenshot is taken for the model */
      .aiming .pz{pointer-events:none}   /* the agent's input is on its way (see aiming): its clicks are not the user's */
      :host::backdrop{display:none!important}   /* in the top layer the page's ::backdrop would dim the page behind the card */
      .pz:hover{background:rgba(255,255,255,.22)}
      .pz:active{transform:scale(.97)}
      .pz:focus-visible{outline:2px solid #f4f4f5;outline-offset:2px}
      .waiting .pz{display:none}
      .dot{width:8px;height:8px;border-radius:50%;background:var(--c);flex:none}
      .ask{position:fixed;bottom:56px;right:16px;width:min(360px,calc(100vw - 32px));pointer-events:auto;overflow:hidden;
        background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:12px;padding:16px;
        font:13px/1.5 var(--sans);box-shadow:var(--shadow);display:none}
      .ask.on{display:block;animation:pop .2s var(--ease)}
      @keyframes pop{from{transform:translateY(8px) scale(.98);opacity:0}}
      .ask .head{display:flex;align-items:center;gap:8px}
      .ask .who{font:600 15px/1.3 var(--sans)}
      .ask .why{margin:4px 0 16px 16px;color:var(--text-secondary)}
      .ask .row{display:flex;gap:8px;justify-content:flex-end}
      .ask .note,.ask.told>.why,.ask.told .ask-btns{display:none}
      .ask.told .note{display:block}
      .ask button{font:500 13px/1.2 var(--sans);border-radius:8px;padding:8px 12px;cursor:pointer;border:1px solid var(--border-strong);background:var(--bg);color:var(--text);
        transition:background-color .15s var(--ease),transform .12s var(--ease)}
      .ask button:hover{background:var(--raised)}
      .ask button:active{transform:scale(.97)}
      .ask button:focus-visible{outline:2px solid color-mix(in srgb,var(--text) 35%,transparent);outline-offset:2px}
      .ask button.go{background:var(--btn-bg);border-color:var(--btn-bg);color:var(--btn-fg);font-weight:600}
      .ask button.go:hover{background:color-mix(in srgb,var(--btn-bg) 85%,var(--btn-fg))}
      @media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}.rip{display:none}.ask button:active{transform:none}}
    </style>
    <div class="root"><div class="ring"></div><div class="edge"></div><div class="hl"></div>
      <div class="cur"><svg width="22" height="24" viewBox="0 0 22 24"><path d="M2 2l7.5 19 2.6-7.9L20 10.6z" fill="var(--c)" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg><div class="tag"></div></div>
      <div class="pill"><span class="dot"></span><span class="txt"></span><button class="pz" type="button">Pause</button></div>
      <div class="ask" role="dialog" aria-labelledby="who"><div class="head"><span class="dot"></span><div class="who" id="who"></div></div><div class="why"></div>
        <div class="row ask-btns"><button class="no">Decline</button><button class="go">Done</button></div>
        <div class="note"><div class="why told-why"></div><div class="row"><button class="go ok">OK</button></div></div></div></div>`;
    document.documentElement.appendChild(overlayHost);
    const q = s => sh.querySelector(s);
    ui = { sh, root: q('.root'), cur: q('.cur'), tag: q('.tag'), hl: q('.hl'), pill: q('.txt'), ask: q('.ask'), pz: q('.pz') };
    if (aimed) aiming();       // (asked where to point before the overlay was there)
    // Only real clicks by the user count: page scripts can't reach this closed shadow root, and synthetic
    // events (isTrusted=false) are ignored so a page can't answer on the user's behalf.
    // The host is in the page's own DOM, so the page can restyle it with !important CSS (scale it up, make it invisible and move it under the pointer) until a click anywhere
    // lands on a button: a click counts only on a button of the size it was made, on screen, with the host drawn as it was made (plain). A card can also be covered, so
    // for its buttons the browser is asked whether they are seen (IntersectionObserver with trackVisibility), once it has had time to look. In the top layer, where the card
    // is (see seat), it says yes under a page's filter on <html> (as a dark-mode extension puts there) or click-through layer, and no under what really is over the card.
    // Outside it, where Pause is, a mere filter is a no: Pause and Resume, less than an answer, go by the host's style alone.
    const sighted = new Map(), held = new Map();       // button of the card -> isVisible at its last report; button -> what was seen at its press
    const looker = new IntersectionObserver(all => { for (const e of all) sighted.set(e.target, e.isVisible); }, { trackVisibility: true, delay: 100 });
    for (const b of ui.ask.querySelectorAll('button')) looker.observe(b);
    const seenNow = b => plain() && (b === ui.pz || performance.now() - cameUp < 400 || sighted.get(b) === true);
    for (const b of sh.querySelectorAll('button')) for (const type of ['pointerdown', 'keydown']) b.addEventListener(type, () => held.set(b, seenNow(b)));
    const real = e => {
      if (!e.isTrusted) return false;
      const b = e.currentTarget, r = b.getBoundingClientRect(), drawn = plain() && (held.get(b) ?? seenNow(b));
      held.delete(b);
      // A click that did not count puts the card on top again: what no look of seat sees (a popover shut and opened between two) is then under it for the next one.
      if (!drawn && ui.ask.classList.contains('on')) raise();
      return drawn && r.width <= 200 && r.height <= 60 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
    };
    const close = () => { ui.ask.classList.remove('on', 'told'); ui.root.classList.remove('waiting'); overlay.rest(restIdle, restHere); seat(); };
    // The extension may have been reloaded under a card or a pill that is up: this script is cut off then (there is no chrome.runtime, or it throws), no answer gets
    // anywhere, and nothing else can take the overlay down.
    const cut = () => { close(); overlay.hide(true); };
    for (const [cls, choice] of [['.ask-btns .go', 'done'], ['.ask-btns .no', 'declined']]) {
      q(cls).addEventListener('click', async e => {
        if (!real(e)) return;
        // The answer reaches the agent only while it is waiting on request_user. If it has stopped waiting, say so:
        // it can't be woken from here, and the user has to tell it in its own chat.
        let r;
        try { r = await chrome.runtime.sendMessage({ sc: 'user', choice }).catch(() => null); } catch { cut(); return; }
        if (r?.heard === true) { close(); return; }        // (no answer at all is not heard: a worker that restarted does not know the card)
        const who = ui.ask.dataset.who;
        ui.ask.querySelector('.who').textContent = choice === 'done' ? 'Thanks' : 'Noted';
        ui.ask.querySelector('.told-why').textContent = `${who} stopped waiting before you finished. Tell it in its chat that you ${choice === 'done' ? 'are done' : 'won\'t do this'}.`;
        ui.ask.classList.add('told');
        cameUp = performance.now();       // (the note's OK has just come up)
        overlay.status(`Tell ${who} in its chat`);
      });
    }
    q('.ok').addEventListener('click', e => { if (real(e)) close(); });
    // Pause or resume this agent from the page itself (the side panel has the same switch). Real clicks only.
    // A click leaves the focus where it was: with it on the button, the agent's next Enter or space would press it.
    q('.pz').addEventListener('mousedown', e => e.preventDefault());
    q('.pz').addEventListener('click', e => {
      if (!real(e)) return;
      try { chrome.runtime.sendMessage({ sc: 'user-pause', pause: !ui.paused }).catch(() => {}); } catch { cut(); }
    });
    // While the card is up, tell the extension someone is at the tab (real input only, at most once a
    // second), so request_user can tell "the user is working on it" from "nobody is there".
    let lastActive = 0;
    for (const type of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart']) {
      addEventListener(type, e => {
        if (!e.isTrusted || !ui.ask.classList.contains('on') || Date.now() - lastActive < 1000) return;
        lastActive = Date.now();
        chrome.runtime.sendMessage({ sc: 'user-active' }).catch(() => {});
      }, { capture: true, passive: true });
    }
    ui.cur.style.transform = `translate(${pos.x}px,${pos.y}px)`;
    return ui;
  }

  // Is our host drawn as it was made? A page can restyle it with !important CSS: faded, filtered, clipped, moved or stretched. (The other ways to hide a card are held off
  // by !important rules of our own: see the style sheet.)
  const plain = () => { const c = getComputedStyle(overlayHost); return c.opacity === '1' && c.filter === 'none' && c.clipPath === 'none' && c.zoom === '1' && [c.transform, c.translate, c.rotate, c.scale].every(v => v === 'none'); };
  let cameUp = 0;       // when the card, or its note, last came up
  // The topmost modal dialog that is open (showModal()), or null: what the middle of the screen is in (anything outside the topmost one is inert and is not hit).
  function modal() {
    for (let p = under(innerWidth / 2, innerHeight / 2); p; p = p.parentElement || p.getRootNode().host) if (p.ownerDocument === document && p.matches('dialog:modal')) return p;
    return [...document.querySelectorAll('dialog:modal')].at(-1) ?? null;       // (the middle of the screen is in a frame, or the dialog's own layers are over it)
  }
  // While the card asks, the host is a popover: in the top layer, where the page's filters, opacity and layers do not reach it. All that is not in an open modal dialog
  // (often the sign-in that the card is for) is inert and under it, so the host then goes into the topmost one. Back to the root, as it was, once the card is gone. Looked
  // at while the card is up: a dialog does not say when it opens, and the page may remove it with the card in it, close the popover, or lay its own over it.
  let seating = 0, raised = new Set();       // raised: what else was in the top layer at the last look
  // Up again, above everything else in the top layer (unless the page refuses the popover: the browser then says what is over the card).
  function raise() {
    if (overlayHost.matches(':popover-open')) overlayHost.hidePopover();
    overlayHost.showPopover();
  }
  function seat() {
    const asking = ui.ask.classList.contains('on'), home = (asking && modal()) || document.documentElement;
    if (overlayHost.parentNode !== home) home.appendChild(overlayHost);
    if (!asking) { overlayHost.popover = null; clearInterval(seating); seating = 0; return; }
    seating ||= setInterval(seat, 200);
    if (!overlayHost.popover) overlayHost.popover = 'manual';
    const c = ui.ask.getBoundingClientRect(), on = overlayHost.getRootNode().elementFromPoint?.(c.x + c.width / 2, c.y + c.height / 2);
    const others = [...document.querySelectorAll(':popover-open, dialog:modal, :fullscreen')].filter(e => !e.contains(overlayHost));
    // Closed, or something lies over the card, or something new is in the top layer (its backdrop is over the card even where it is not itself).
    if (!overlayHost.matches(':popover-open') || (on !== overlayHost && home.contains(on)) || others.some(e => !raised.has(e))) raise();
    raised = new Set(others);
  }

  // White text on the agent's colour has to be readable: the ink is that colour, darkened until white on it reaches 4.6:1 (the name pill uses it).
  const inkOf = hex => {
    const m = /^#([0-9a-f]{6})$/i.exec(hex);
    if (!m) return '#18181b';
    const rgb = [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16));
    const lum = c => c.reduce((sum, v, i) => sum + ((v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4) * [.2126, .7152, .0722][i], 0);
    let k = 1;
    while (k > 0 && 1.05 / (lum(rgb.map(v => v * k)) + .05) < 4.6) k -= .005;
    return '#' + rgb.map(v => Math.round(v * k).toString(16).padStart(2, '0')).join('');
  };
  const paint = color => { if (color) { overlayHost.style.setProperty('--c', color, 'important'); overlayHost.style.setProperty('--ink', inkOf(color), 'important'); } };
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;     // the cursor jumps and nothing ripples
  const pauseLabel = () => { ui.pz.textContent = ui.paused ? 'Resume' : 'Pause'; };      // the button says what a click does
  let resumeTimer = 0;      // after a Resume nothing else takes the pill down (the agent's next action brings it back, and rest() takes it down again)
  let idleTimer = 0;        // the agent's last call ended long ago (see rest): the pill, ring and cursor go
  let neutralTimer = 0;     // the agent's last call ended a second ago (see rest): the pill stops saying what it did
  let restIdle = 60000;     // the idle time rest() was last given: a card that goes away starts the same wait (rest refuses while it is up, and nothing else would)
  let restHere = true;      // and whether it was told that the agent works in this tab
  const WAITS = 'Waiting for the agent';

  const overlay = {
    // still: nobody is looking at this tab (it is drawn only because a call is working on it). Nothing in the overlay loops any more, so it costs
    // nothing either way; the flag stays on the root as the record of which kind of tab this is.
    show(label, color, start, still) {
      const u = ensureOverlay();
      if (!overlayHost.isConnected) document.documentElement.appendChild(overlayHost);
      clearTimeout(resumeTimer); clearTimeout(idleTimer); clearTimeout(neutralTimer);
      restHere = true;          // an action shows the pill here: a card closed later rests with it
      pauseLabel();
      paint(color);
      if (start) { pos.x = start.x; pos.y = start.y; u.cur.style.transform = `translate(${pos.x}px,${pos.y}px)`; }
      u.tag.textContent = label || 'Agent';
      u.root.classList.toggle('still', !!still);
      u.root.classList.remove('think', 'aside');
      u.root.classList.add('on');
    },
    hide(gone) {        // a paused agent's pill stays, with its Resume button, until the agent lets go of the tab (gone)
      if (!ui || (ui.paused && !gone)) return;
      if (gone) ui.paused = false;
      clearTimeout(idleTimer); clearTimeout(neutralTimer);
      pauseLabel();
      ui.root.classList.remove('on', 'think', 'aside'); ui.hl.style.opacity = 0;
    },
    // A call of the agent has ended (on this tab or another of its session). Its next may be a minute off (a slow model thinks that long), and a pill that has gone
    // meanwhile reads as control lost: the pill, outline and cursor stay up, in a calm state (think), until `idle` ms pass without a call (the next call's show()
    // takes the timer down, and every call starts the time again), or the agent lets go of the tab (hide). Not under a card that waits for the user, nor over a
    // pause: they have their own.
    // here: the agent's latest call was on this tab. In a tab it used before (not here) only the outline stays: the pill and the cursor are where it works now.
    // Says whether an overlay is up here (for the service worker to know which tabs to go on keeping up).
    rest(idle, here = true) {
      if (aimed) aiming(300);       // (not at once: a call that ends on another tab of the session reaches this one too)
      restIdle = idle; restHere = here;
      const up = !!ui && ui.root.classList.contains('on');
      if (up && !ui.root.classList.contains('waiting') && !ui.paused) {
        ui.root.classList.add('think');
        ui.root.classList.toggle('aside', !here);
        ui.hl.style.opacity = 0;              // it is not pointing at anything now (a hover or a drag leaves its box up)
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => overlay.hide(), idle);
        // The label is what the last action was (a click, what was typed): for a minute of thinking that is stale, and what was typed is on the screen for anyone who
        // looks. It changes when the outline does, a second on, so that calls that follow each other do not make the text flash; the next call's label cancels it.
        clearTimeout(neutralTimer);
        neutralTimer = setTimeout(() => { ui.pill.textContent = WAITS; }, 1000);
      }
      return up;
    },
    visible(v) { if (overlayHost) overlayHost.style.visibility = v ? 'visible' : 'hidden'; },
    status(text) { clearTimeout(neutralTimer); ensureOverlay().pill.textContent = text; },
    // What the agent types, on the pill while it is typed: not into a password field, nor where this script cannot tell what the field is (a frame, a shadow root): there
    // it says how much. (The pill is on the page for anyone who looks, or records the screen.)
    typing(text) {
      const f = document.activeElement;
      const plain = f && (f.matches('input:not([type=password]),textarea') || f.isContentEditable);
      this.status(plain ? `Typing “${text.length > 40 ? text.slice(0, 39) + '…' : text}”` : `Typing ${text.length} character${text.length === 1 ? '' : 's'}`);
    },
    // show() then status() in one call, so starting an action costs one injection instead of two.
    begin(label, color, start, text, still) { this.show(label, color, start, still); this.status(text); },
    highlight(rect) {
      const u = ensureOverlay();
      if (!rect) { u.hl.style.opacity = 0; return; }
      Object.assign(u.hl.style, { left: rect.x - 3 + 'px', top: rect.y - 3 + 'px', width: rect.w + 6 + 'px', height: rect.h + 6 + 'px', opacity: 1 });
    },
    // Glide the cursor to (x,y). Duration scales with distance so short hops feel snappy; fast mode
    // keeps the glide under ~120 ms so it doesn't hold up the action.
    async move(x, y, fast) {
      aiming();
      const u = ensureOverlay();
      const d = Math.hypot(x - pos.x, y - pos.y);
      const ms = Math.round(fast ? Math.min(120, Math.max(50, d * 0.2)) : Math.min(480, Math.max(140, d * 0.6)));
      const from = `translate(${pos.x}px,${pos.y}px)`, to = `translate(${x}px,${y}px)`;
      pos.x = x; pos.y = y;
      u.cur.style.transform = to;
      if (document.hidden || d < 2 || calm()) return pos;
      await u.cur.animate([{ transform: from }, { transform: to }], { duration: ms, easing: 'cubic-bezier(.23,1,.32,1)' }).finished.catch(() => {});
      return { ...pos };
    },
    ripple(x, y) {
      aiming(0);
      if (calm()) return;
      const u = ensureOverlay();
      const r = document.createElement('div');
      r.className = 'rip'; r.style.left = x + 'px'; r.style.top = y + 'px';
      u.root.appendChild(r);
      setTimeout(() => r.remove(), 500);
    },
    pos: () => ({ ...pos }),
    // Hand control to the user. The agent can't answer it: read_page never lists overlay elements, so no
    // ref points at the card's buttons.
    ask(who, why, color) {
      const u = ensureOverlay();
      if (!u.ask.classList.contains('on')) cameUp = performance.now();       // (shown again where it is up, it does not come up anew)
      paint(color);
      u.ask.classList.remove('told');
      u.ask.dataset.who = who;
      u.ask.querySelector('.who').textContent = `${who} needs you`;
      u.ask.querySelector('.why').textContent = why;
      u.ask.classList.add('on');
      clearTimeout(idleTimer);
      u.root.classList.remove('think', 'aside');
      u.root.classList.add('on', 'waiting');
      this.status(`Waiting for you: ${why}`);
      seat();
    },
    paused(on, who) {
      const u = ensureOverlay();
      u.paused = !!on;
      clearTimeout(resumeTimer);
      if (on) { clearTimeout(idleTimer); u.root.classList.remove('think', 'aside'); u.root.classList.add('on'); }       // the pause is what the pill says now
      else resumeTimer = setTimeout(() => overlay.hide(), 3000);
      aiming(0);
      pauseLabel();
      this.status(on ? `${who} is paused` : `${who} can go on`);
    },
    clearAsk() { if (ui) { ui.ask.classList.remove('on', 'told'); ui.root.classList.remove('waiting'); this.rest(restIdle, restHere); seat(); } },
    pauseRect() {                // test hook: where the user would click to pause or resume, and whether the button is there to be clicked
      const pz = ensureOverlay().pz, b = pz.getBoundingClientRect(), c = getComputedStyle(pz);
      return { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width, h: b.height, label: pz.textContent, on: ui.root.classList.contains('on'), visibility: c.visibility, pointerEvents: c.pointerEvents };
    },
    askRect(which = 'go') {      // test hook: where the user would click
      const b = ensureOverlay().ask.querySelector(which === 'ok' ? '.ok' : '.ask-btns .' + which).getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    },
  };

  // Ref numbers keep increasing across navigations in a tab, so a ref from an old page can never
  // silently match an element on the new one, and the service worker keeps them apart from those of the session's other tabs: each read
  // and each lookup by coordinates is given the first number to use, from a range of its own (a number below the counter changes nothing).
  // `floors` says so: a script without it is seeded once by the service worker that injects it.
  const seed = n => { if (n > nextRef) nextRef = n; };
  window.__sc = { readPage, find, expects, glance, watch: watchSeen, landed, locate, setValue, choices, locked, view, pageText, overlay, seed, markFileInput, unmark, scrollAt, hit, hitSeen, aim, seek, settled, frameInfo, frameBox, wideFrames, sliderNow, focusOn, shownNow, floors: true };
})();
