/* wavelens/src/view.js — the interactive viewer (WaveView). */

// The short names used here and in paint.js:
//   M      the model (parse): rows, groups, t0 / t1, markers …        S   the settings of all layers (settings())
//   P      a painter (CanvasPainter / SvgPainter)                       X   time -> x on the waves; k: px per time unit
//   t0     the time at the left edge of the view, span: its width       tA / tB: the window drawn, xL / xR: its x range
//   vis    the rows not folded away, in display order                   rowsL: vis with the arrow-label lanes spliced in
//   lay    [{row, y, h}] of rowsL (layoutRows), lay.H: all rows' height  oy: the canvas's offset in that layout; hc: its height
//   hl     the highlight state {cover, on, dim} (hlState)               picks: Map(row -> colour) of what you highlighted
//   bms    the bookmarks [{n, t, signal, text, color}], arrows: [{from, to, shape, head, line, color, label}]
//   sel    the selected signal row; fi / fiRow: the match stepped to   lv / pk / py / pw (paintSig): the open level path, the
//          previous kind, y and width

/* ---------------- the viewer's parts: Bar (bar.js: tools), Names, Notes (names.js) ---------------- */
// Each part takes the viewer v and keeps its state there (v.qEl, v.vis, v.rowEls, v.bms …): a part is where the code of
// a piece of the page lives; the viewer is the one object that plugins and tests talk to.
/* ---------------- interactive viewer ---------------- */
const PNG_MAX = 16384;   // px, a side of a canvas that every browser draws
const CODES_PORTION = 32;   // a large dump's rows read at once (need): a portion, one read at a time
// a key of another layout (Russian: ш where i is, х where [ is): the key at that place on a US keyboard, so every key and
// sequence works whatever the layout (review 2026-11-13 K-01); a Latin letter, a digit, a sign as it is. The Russian '.' on
// the US '/' too (find)
const US_KEY = { BracketLeft: '[{', BracketRight: ']}', Slash: '/?', Backslash: '\\|', Semicolon: ';:', Quote: '\'"', Comma: ',<', Period: '.>',
  Backquote: '`~', Minus: '-_', Equal: '=+' }, US_DIGIT = ')!@#$%^&*(';
function usKey(e) {
  const k = e.key, c = e.code || '';
  if (typeof k !== 'string' || k.length !== 1 || (k.charCodeAt(0) < 128 && !(c === 'Slash' && (k === '.' || k === ',')))) return k;
  let m = /^Key([A-Z])$/.exec(c);
  if (m) return e.shiftKey ? m[1] : m[1].toLowerCase();
  m = /^Digit(\d)$/.exec(c);
  if (m) return e.shiftKey ? US_DIGIT[+m[1]] : m[1];
  return US_KEY[c] ? US_KEY[c][e.shiftKey ? 1 : 0] : k;
}
const WIN_DEBOUNCE = 150;   // ms after a zoom or a scroll before the busy rows' window is read again (a wheel burst: one read)
const LEFT_OUT = 'not in the dump read';   // a lazy row an answer did not bring (need asks it again, a draw does not)
const VIEWS = new Set(), ACTIVE = { view: null };   // ACTIVE.view: the viewer used last (Esc while the focus is on the page)
const PLUGINS = [];   // WaveLens.plugin(fn): fn(viewer) for every viewer, now and later (wavelens/sva.js: the assertions panel)
const STATE_VERSION = 3;   // a saved viewer state (state()): 2 has range and edge, 3 your markers and groups
// the settings of the gaps (the menu's Gaps rows)
const GAP_KEYS = ['gaps', 'gapIdle', 'gapKeep', 'gapSignals', 'gapClock', 'gapAux', 'gapOnly', 'gapCount', 'gapLine', 'gapView'];
const GAP_COUNTS = ['off', 'clock', 'edges', 'rise', 'fall', 'any'];   // gapCount: what the gaps' column counts (look.js gapOpt the same)
// the kinds of a state's keys (null: each may be): a state with a key of another kind is applied in nothing (set_state, Load…;
// tools/viewedit.py state_kinds) -> the first such key said, or null
const STATE_LISTS = ['bookmarks', 'arrows', 'markers', 'groups', 'spans', 'hidden', 'dups', 'bits', 'exprs'];
const STATE_MAPS = ['config', 'paint', 'radix', 'analog', 'folds', 'order', 'only', 'fsm', 'modules'], STATE_TIMES = ['from', 'to', 'cursor', 'cursor2'];
function stateKinds(st) {
  for (const [k, v] of Object.entries(st)) {
    const what = v == null ? null : STATE_LISTS.includes(k) && !Array.isArray(v) ? 'a list'
      : STATE_MAPS.includes(k) && (typeof v !== 'object' || Array.isArray(v)) ? 'an object'
      : STATE_TIMES.includes(k) && !(typeof v === 'number' && isFinite(v)) ? 'a time (a number)' : null;
    if (what) return `"${k}" is not ${what}: nothing of the state applied`;
  }
  return null;
}
const CYC_KEYS = ['cycles', 'cycleClock', 'cycleZero'], CYC_H = 16;
// a state taken by itself (VS Code's last state on a new dump): at least this share of what it names is here
const STATE_FIT = 0.5;   // the band of clock cycles under the time axis, its height
// the browser's database of this origin: fn(store) in a transaction -> what its request gave
const stateDb = (mode, fn) => new Promise((ok, no) => {
  const q = indexedDB.open('wavelens', 1);
  q.onupgradeneeded = () => q.result.createObjectStore('states');
  q.onerror = () => no(q.error);
  q.onsuccess = () => { const db = q.result, t = db.transaction('states', mode), r = fn(t.objectStore('states'));
    t.oncomplete = () => { db.close(); ok(r.result); }; t.onerror = t.onabort = () => { db.close(); no(t.error); }; };
});

class WaveView {
  constructor(root, model, opts = {}) {
    this.root = root; this.M = parse(model); this.opts = opts; this.doc = model;   // (doc: the waves as they came, Forget builds them again)
    const M = this.M;
    applyLook(root, opts.theme ?? M.theme, Object.assign({}, M.colors, opts.colors));
    this.storeId = this.storeName();
    this.lookKey = 'wavelens.look:' + this.storeId; this.local = this.loadLook();   // the bar's own layer of the settings (the edge style)
    // a large dump read as it is needed (its rows "lazy", opts.loadCodes reads them): the top level open, its modules folded
    this.lazy = M.rows.some(r => r.lazy); this.lazyWait = new Map();
    if (this.lazy && !opts.loadCodes) { M.rows.forEach(r => { r.lazy = false; }); this.lazy = false; }   // nothing to read them with: as they are
    this.restyle(false); this.collapsed = foldSet(M, this.S.fold ?? (this.lazy ? 1 : null));
    this.picks = hlPick(M, this.S.highlight); this.hlFrom = JSON.stringify(this.S.highlight ?? null);
    this.selRun = new Set(); this.selAnchor = null;   // shift+click: a run of selected signals (selectRun)
    this.found = new Map(); this.findPicks = new Map(); this.findHl = this.S.findHighlight; this.findOpen = this.S.findOpen;   // fuzzy find
    this.findMask = this.S.findMask;
    this.only = null;   // Only: {modules: [paths], on} (modules.js); onlyGrp: your groups whole under it (undefined: the setting)
    for (const [, k] of FIND_OPTS) this[k] = !!this.S[k];   // its options: the case, the whole name, a regular expression
    this.paintKey = 'wavelens.paint:' + this.storeId;
    this.painted = new Map(); this.loadPaint();
    // the menu's radix per signal, hidden rows, the buses shown bit by bit (their bit rows: bitsOf)
    this.rowsKey = 'wavelens.rows:' + this.storeId; this.radixes = new Map(); this.analogs = new Map(); this.hiddenRows = new Set(); this.order = {};
    this.bitsOpen = new Set(); this.bitMemo = new WeakMap(); this.dups = new Map(); this.dupsBy = new Map(); this.deltas = false; this.loadRows();
    this.orderWas = null; this.ordBasis = this.orderBasis();   // your order's sort (orderCheck)
    this.t0 = M.t0; this.span = M.t1 - M.t0;
    // the narrowest view: a millionth of the dump, at most 1 ns (a 200 ms dump: one clock edge, not 20 periods), at least 10 ps
    this.minSpan = opts.minSpan ?? (M.timed ? Math.max(Math.min(this.span / 1e6, 1000), 10) : 0.5);
    // what the page gives that is no time is left out, a cursor outside the waves put at their end: said in the log (B-71, B-72, B-80)
    const said = M.dropped.slice(), tOf = x => (typeof x === 'number' ? x : num(parseT(x)));
    if (opts.cursor != null && !isFinite(tOf(opts.cursor))) said.push(noTime('the cursor of the page', null, opts.cursor));
    const cur = [opts.cursor, M.cursor].map(x => (x == null ? NaN : tOf(x))).find(x => isFinite(x)) ?? M.t0;
    this.cursor = Math.min(Math.max(cur, M.t0), M.t1);
    if (this.cursor !== cur) said.push(`the cursor ${this.when(cur)} is outside these waves: at ${this.when(this.cursor)}`);
    // the page's markers; yours (umarks, the marker command) after them
    this.pageMarks = optTimes(opts.markers, 'a marker of the page', said).map(pageMark).concat(M.markers);
    this.jumps = opts.jumps ? optTimes(opts.jumps, 'a jump of the page', said) : M.jumps || (this.pageMarks.length && this.pageMarks.length <= 6
      ? this.pageMarks.map(m => ({ label: '→ ' + m.label, t: m.t, span: this.span / 5 })) : []);
    this.sel = null; this.edgeKind = 'any';   // selected signal row (edge search, bookmarks), edge kind
    this.extraJSON = [];   // plugins: () -> '"key": …' lines for the bookmarks JSON (or null)
    // plugins: {key, get() -> a JSON value, set(value) (may be async), undo?}: their part of the saved state (undo: undo takes it back too)
    this.extraState = [];
    // plugins: {key, has() -> whether it has files to read again, run() -> what it says (may be async)}: ⟳ (reloadAll) reads them
    this.extraReload = [];
    this.extraRows = [Object.assign(g => (g ? [] : this.ugRows()), { head: true })];   // plugins: rows under a group (withExtra); yours at the top
    // a plugin: what the gaps on the waves keep in place of the signals, {by() -> who says so ([]: nobody), spans() -> [[from, to], …], off()}
    this.extraKeep = null;
    this.extraMarks = [];   // plugins: functions -> the times they mark on the waves ([{spans, color, label, mark, on}]: paintTimeMarks)
    this.extraLanes = [];   // plugins: functions -> [{row (or signal: its full name), lane: an id}]: a line of a lane over that row (arrowLanes)
    this.extraPicks = new Map();   // plugins: rows highlighted, row -> a token ('hl8': --wave-hl8) or a colour index; Esc clears (then wavelens:reset)
    this.keys = {};   // plugins: key -> fn(event) on the waves (addKey)
    this.rowMarks = new Map(); this.rowTitles = new Map();   // plugins: classes and tooltips of name rows (rowClass, rowTitle)
    const hints = this.hints = [];   // plugins: lines of the hint under the waves; hints.push() shows them
    hints.push = (...a) => { const n = Array.prototype.push.apply(hints, a); this.renderHint(); return n; };
    this.bmKey = 'wavelens.bookmarks:' + this.storeId;
    // every listener outside the viewer's own child elements (its root, the window, the document) is registered with
    // this signal: destroy() removes them all (a dump opened again on the same element left the old ones running)
    this.ac = new AbortController();
    Object.assign(this, this.loadBookmarks()); root.waveView = this;   // this.bms, this.arrows, this.umarks
    this.markers = this.pageMarks.concat(this.umarks);
    this.build(); this.fit();
    if (this.bmMerged) { this.log('info', this.bmMerged); this.saveBookmarks(); }   // a page built again: said, the copy of now kept
    if (opts.from != null || opts.to != null) { // initial view window (Fit still shows everything); an end that is no time: as not given
      const end = (k, d) => { const t = opts[k] == null ? d : tOf(opts[k]); if (isFinite(t)) return t; said.push(noTime(k, null, opts[k])); return d; };
      const a = end('from', M.t0), b = end('to', M.t1);
      if (b > a) { this.span = Math.min(Math.max(b - a, this.minSpan), M.t1 - M.t0); this.t0 = this.clamp(a); this.draw(); }
      else said.push(`from ${this.when(a)} … to ${this.when(b)}: "to" is not after "from": the whole waves shown`);
    }
    // the bar's short form, its rows and its chips worked out a frame after it changed size (its own change is no loop then)
    this.ro = new ResizeObserver(() => { this.draw(); cancelAnimationFrame(this.fitT);
      this.fitT = requestAnimationFrame(() => { if (VIEWS.has(this)) this.barFit(); }); });
    this.ro.observe(this.wcol); this.ro.observe(this.root.querySelector('.bar')); this.ro.observe(this.root.querySelector('.bar .chips'));
    // every colour picker with its hex code beside it (menu.js hexFields): the bar's here; the menu's and the lists' where they
    // are made (menu, the lists' render), none other makes one
    hexFields(this.root);
    // the canvas is only as tall as the visible part of the rows (sticky in its column): redraw when that part moves
    this.onScroll = () => { if (this.hsbF && !this.hsbEl.hidden) this.hsbPlace(this.hsbF);   // the scroll bar stays in sight
      if (!this.raf && this.lay && this.lay.H > this.hc + 1) this.raf = requestAnimationFrame(() =>
      { this.raf = 0; if (this.root.isConnected) this.draw(); }); };
    const own = { signal: this.ac.signal };
    window.addEventListener('scroll', this.onScroll, { passive: true, ...own }); window.addEventListener('resize', this.onScroll, own);
    this.bodyEl.addEventListener('scroll', this.onScroll, { passive: true, ...own });
    // the rows in the viewer's own box, the page scrolled past the viewer's top: the wheel over the rows brings the bar and
    // the time axis back in sight first (the box is no taller than the window under the bar)
    this.bodyEl.addEventListener('wheel', e => {
      // not a pan (shift+wheel, a sideways swipe: the canvas's) nor a zoom (ctrl, wheel: "zoom")
      if (!this.root.classList.contains('wv-scroll') || e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY) ||
        this.S.wheel === 'zoom') return;
      const bar = this.root.querySelector('.bar'); if (bar.getBoundingClientRect().top < 0) bar.scrollIntoView({ block: 'start' });
    }, { passive: true, ...own });
    VIEWS.add(this);
    for (const p of PLUGINS) try { p(this); } catch (e) { console.error('wavelens plugin:', e); }
    // the page's edits (tools/viewedit.py), then undo starts from the page as it opens; a live page: the agent hears of this viewer
    this.ready = this.applyEdits().finally(() => this.undoTick(true)); liveHello(); liveShow();   // (a link to a moment goes after it)
    // the Modules panel open at once: a dump read as it is needed (its modules folded, nothing read: where to start), or always
    // (⟳ of these waves, types applied, Forget: opts.modsAgain, the panel as it was — open or closed, its module, filters, opened
    // modules and picked: B-21 of 2026-11-28, B-03 and B-14 of 2026-12-01)
    const mo = this.S.modulesOpen, ma = this.opts.modsAgain; if (ma) this.opts.modsAgain = null;   // (once: not the next viewer's)
    if (ma ? ma.open : mo === true || (mo === 'large' && this.lazy)) this.ready.then(() => {
      if (!VIEWS.has(this) || this.mods || !this.scopes().length) return;
      this.modules(true);
      if (ma && this.mods) this.mods.take(ma);
    });
    const ds = M.src && M.src.meta && M.src.meta.stats;   // the dump's statistics (mkhtml.py): a line of the log, the busiest under it
    if (ds) this.log('info', `the dump: ${ds.signals} signals, ${ds.changing} change, ${ds.dead} never change` + (ds.busiest && ds.busiest[0] ?
      ` · the busiest ${ds.busiest[0][0]} (${ds.busiest[0][1]})` : ''), { items: (ds.busiest || []).map(([p, n]) => `${n} changes  ${p}`)
      .concat((ds.never || []).map(p => `never changes  ${p}`)), what: 'the busiest, the ones that never change', quiet: true });
    if (said.length) this.log('warning', `the page: ${said[0]}${said.length > 1 ? ` (and ${said.length - 1} more)` : ''}`, { items: said });
  }
  // what this viewer's bookmarks, paint and bindings are stored under in this browser: the page, then opts.key, the id,
  // the data-wave reference or the title; several viewers of one data-wave (a bench and its lazy cards) are told apart by
  // their place among them in the page (the first keeps the plain name). Two live viewers with one name: a warning.
  storeName() {
    const r = this.root, o = this.opts, ref = r.dataset.wave;
    let id = location.pathname + ':' + (o.key || r.id || ref || this.M.title);
    if (!o.key && !r.id && ref) { const k = [...document.querySelectorAll('[data-wave]')].filter(e => e.dataset.wave === ref).indexOf(r);
      if (k > 0) id += '#' + (k + 1); }
    for (const v of VIEWS) if (v.storeId === id &&
      v.root.isConnected) console.warn(`wavelens: two viewers store their bookmarks as "${id}": give one an id or opts.key`);
    return id;
  }
  // settings from all layers; a global WaveLens.configure() calls this again on every viewer
  restyle(redraw = true) {
    const S = this.S = settings(GLOBAL, this.M.cfg, this.opts, this.local);
    this.groupStroke = groupPaint(this.M, S.groupColors);
    for (const [name, v] of styleVars(Object.assign({}, this.M.cfg, this.opts))) this.root.style.setProperty(name, v);
    this.rowH = { sig: S.rowHeight, group: S.groupHeight, space: S.spaceHeight }; this.cycMemo = null;
    this.hdrH = this.headH(); this.syncGapBar();
    this.sort = S.sort; this.sortIgnore = S.sortIgnore; if (this.order) this.orderCheck();   // (configure: another sort, groupOrder)
    this.root.style.setProperty('--wv-dim', S.dim);
    this.arrangeTools(); this.layoutShow();   // (cursorStrip: the cursor and the edges over the axis or in the lines)
    const hlFrom = JSON.stringify(S.highlight ?? null);   // a new "highlight" setting (configure) replaces the picks
    if (redraw && hlFrom !== this.hlFrom) { this.hlFrom = hlFrom; this.picks = hlPick(this.M, S.highlight); }
    if (redraw && this.qEl && this.q) this.find(this.q);
    if (this.wsEl) this.wsEl.value = S.style;
    if (redraw) { for (const i of this.root.querySelectorAll('input.pfx')) i.value = S.sortIgnore.join(','); this.fitPfx(); this.renderNames(); this.draw();
      this.logRender();   // "log": shown or not
      this.settingsChanged(); }
    this.keymap();   // the setting keys read now: what is wrong in them said in the log at once
  }
  build() {
    const r = this.root; r.classList.add('wv');
    r.innerHTML = Bar.html(this);
    this.bar = new Bar(this); this.arrangeTools(); this.layoutShow();   // (the plugins' groups: addTool puts them in their places)
    this.names = new Names(this);
    this.wheelInput(this.canvas); this.pointerInput(this.canvas); this.keyInput(this.canvas); this.hsbInput();
    // Esc anywhere in the viewer (waves, find field, names) except the bookmark fields: back to no search, no highlight,
    // no selected signal; the view (opened modules, scroll, time) stays
    this.onActive = () => { ACTIVE.view = this; };
    r.addEventListener('pointerdown', this.onActive, { capture: true, signal: this.ac.signal });
    r.addEventListener('keydown', e => {
      if (e.key !== 'Escape' || e.target.closest('.notes')) return;
      e.preventDefault(); this.reset(); this.floatFind(false);
      if (e.target === this.qEl) this.refocus();
    }, { signal: this.ac.signal });
    this.notes = new Notes(this); this.logMount();   // the log under it (log.js)
    this.renderNames(); this.renderNotes();
  }
  wheelInput(c) {
    // wheel by its size: a mouse notch (100 px) zooms ×1.22, a trackpad's small steps zoom smoothly, ctrl+wheel (a pinch)
    // zooms faster; a horizontal swipe or shift+wheel pans by the pixels moved. deltaMode: lines (16 px) or pages.
    // the wheel as in Questa: it scrolls the rows (the page, or the viewer's own scroll bar), ctrl+wheel (a pinch) zooms
    // at the pointer by how far it turned, shift+wheel (a sideways swipe) pans; the setting wheel: "zoom" zooms without ctrl
    c.addEventListener('wheel', e => {
      const u = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? c.clientHeight || 400 : 1;
      let dx = e.deltaX * u, dy = e.deltaY * u;
      if (e.shiftKey && !dx) { dx = dy; dy = 0; }
      if (Math.abs(dx) > Math.abs(dy)) { e.preventDefault(); this.panFrom(this.t0, dx); this.invalidate(); }
      else if (dy && (e.ctrlKey || this.S.wheel === 'zoom')) {
        e.preventDefault(); this.markView(true);
        const pinch = e.ctrlKey && e.deltaMode === 0 && Math.abs(dy) < 50;   // a trackpad pinch: small steps, many of them
        this.zoom(Math.exp(dy * (pinch ? 0.01 : 0.002)), this.frac(e), true);
      }
    }, { passive: false });
  }
  // the pointer on the waves: the cursor, a pan, a zoom range, a measured range, a box, a bookmark moved or an arrow drawn
  pointerInput(c) {
    // the middle button (Questa): drag over a time range to zoom into it
    c.addEventListener('mousedown', e => { if (e.button === 1) e.preventDefault(); });   // no autoscroll, no paste
    let drag = null;
    const local = e => { const b = c.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top + (this.oy || 0)]; };   // layout y
    // on a bookmark: drag moves it (time + signal row), shift+drag draws an arrow to another bookmark; elsewhere drag pans
    // the viewer's menu instead of the browser's; a contextmenu with no right press before it (the Menu key, shift+F10): the menu at
    // the cursor, on the selected row (M-15)
    let rdown = 0;
    c.addEventListener('contextmenu', e => {
      if (!this.S.contextMenu) return;
      e.preventDefault(); if (rdown) return;
      const b = c.getBoundingClientRect(), o = this.sel && (this.lay || []).find(o => o.row === this.sel), x = (this.cursor - this.t0) * this.pxPerT();
      this.menu(b.left + Math.min(Math.max(x, 0), b.width), o ? b.top + o.y + o.h / 2 - (this.oy || 0) : b.top + this.hdrH + 8, this.sel, this.cursor);
    });
    c.addEventListener('pointerdown', e => { if (e.button === 2) { clearTimeout(rdown); rdown = setTimeout(() => { rdown = 0; }, 60000); } }, true);
    c.addEventListener('pointerup', e => { if (e.button === 2 && rdown) { clearTimeout(rdown); rdown = setTimeout(() => { rdown = 0; }, 400); } }, true);
    c.addEventListener('pointerdown', e => {
      if (e.button === 1) { const [x] = local(e); drag = { zoom: x, x: e.clientX, y: e.clientY }; c.setPointerCapture(e.pointerId); return; }
      const [x, y] = local(e), bm = e.button === 0 && this.bmAt(x, y), mk = !bm && !this.onDot(x, y) && this.markAt(x, y);
      const dl = !bm && !mk && e.button === 0 && !e.shiftKey &&
        !e.altKey && !e.ctrlKey && !e.metaKey && this.deltaAt(x, y);
      // shift+drag (not from a bookmark: that draws an arrow): zoom into the range dragged over, as the middle button
      if (e.button === 0 && e.shiftKey && !bm && !e.ctrlKey && !e.metaKey) { drag = { zoom: x, x: e.clientX, y: e.clientY, c2: [x, y, e.altKey] };
        c.setPointerCapture(e.pointerId); return; }
      // a measured range: ctrl+drag or the right button (then the menu), its ends on the edges of the signal under the
      // pointer (alt: not), its Δ counted on that signal
      if ((e.button === 2 && this.S.contextMenu) || (e.button === 0 && (e.ctrlKey || e.metaKey) && !bm)) {
        drag = { range: this.pickTime(x, y, e.altKey), menu: e.button === 2, x: e.clientX, y: e.clientY, moved: false, free: e.altKey, row: this.rowOfY(y),
          mk: e.button === 2 && mk, dl: e.button === 2 && !mk && this.deltaAt(x, y), line: e.button === 2 && this.lineAt(y) };
        c.setPointerCapture(e.pointerId); return;
      }
      if (e.button !== 0) return;
      // alt+drag: a box over time and rows — its time is the range, its signals the selection; then the menu (the picture,
      // WaveDrom, colour … of those signals); alt+click: the cursor without the snap
      if (e.altKey && !bm && !mk && !e.shiftKey && !e.ctrlKey && !e.metaKey) { drag = { box: [x, y], x: e.clientX, y: e.clientY, moved: false };
        c.setPointerCapture(e.pointerId); return; }
      // lay: the rows as they were (a lane coming or going does not move them under the pointer)
      drag = { x: e.clientX, y: e.clientY, t0: this.t0, moved: false, bm, arrow: bm && e.shiftKey, free: e.altKey, lay: this.lay,
        mk: mk && { ...mk, x0: x, t: mk.m.t }, dl };
      c.setPointerCapture(e.pointerId);
    });
    c.addEventListener('pointermove', e => {
      const [x, y] = local(e);
      if (!drag) {
        const bm = this.bmAt(x, y), mk = !bm && !this.onDot(x, y) && this.markAt(x, y), dl = !bm && !mk && this.deltaAt(x, y);
        const o = !bm && !mk && !dl && (this.lay || []).find(o => y >= o.y && y < o.y + o.h);
        const tip = o && o.row.tip ? o.row.tip(x, y - o.y, this) : '';
        // the value under the pointer (a struct's row: its whole value)
        const vr = o && (o.row.sig || o.row), val = !bm && !tip && vr && vr.type === 'sig' && vr.tr ? this.valueTip(vr, this.tOfX(x)) : '';
        c.style.cursor = bm || mk ? 'grab' : dl ? (dl.end ? 'ew-resize' : 'ns-resize') : tip ? 'pointer' : '';
        const sp = !bm && !mk && !tip ? this.spanTip(this.tOfX(x), vr) : '';   // a span under the pointer: its label and length
        c.title = mk ? `Marker ${this.umarks.indexOf(mk.m) + 1}${mk.m.label ? ': ' + mk.m.label : ''} — drag it to a line over or under a signal, along the ` +
          'time (alt: the time stays), a click edits it, the right button: its colour' : bm ?
          `Bookmark ${bm.n}${bm.text ? ': ' + bm.text : ''} — drag to move it, shift+drag to another bookmark for an arrow` : dl ?
          (dl.end ? 'Drag this end along to another marker, up and down to another line' : 'Drag it up and down to a line over or under a signal; its dot: ' +
            'along to another marker; the right button: its colour') : tip ||
          [this.gapTip(x), sp, val].filter(Boolean).join('\n'); return;
      }
      if (drag.zoom != null) { this.zband = [drag.zoom, x].map(px => this.tOfX(px)); this.draw(); return; }
      if (drag.box) {
        if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 3) drag.moved = true;
        if (drag.moved) this.boxSelect(drag.box[0], drag.box[1], x, y);
        return;
      }
      if (drag.range != null) {
        // the left button pressed while the right one draws the range (a chord: a move whose button is the left): a marker
        // there, no question asked; the menu does not open at the end of this range
        if (drag.menu && e.button === 0 && e.buttons & 1) { drag.placed = (drag.placed || 0) + 1; this.markerAt(x, y, e.altKey); return; }
        if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 3) drag.moved = true;
        if (drag.moved) { this.setRange(drag.range, this.pickTime(x, y, drag.free), drag.row); }
        return;
      }
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (Math.hypot(dx, dy) > 3) drag.moved = true;
      if (!drag.moved) return;
      if (drag.arrow) { this.rubber = { from: drag.bm.n, x, y }; this.draw(); }
      else if (drag.bm) { c.style.cursor = 'grabbing'; this.moveBookmark(drag.bm, x, y, drag.lay); }
      else if (drag.mk) { c.style.cursor = 'grabbing'; this.moveMarker(drag.mk, x, y, drag.lay, drag.free); }
      else if (drag.dl) { c.style.cursor = 'grabbing'; if (drag.along == null) drag.along = !!drag.dl.end && Math.abs(dx) >= Math.abs(dy);
        if (drag.along) this.moveDeltaEnd(drag.dl, x); else this.moveDelta(drag.dl, y, drag.lay); }
      else { this.panFrom(drag.t0, -dx); this.invalidate(); }   // a pan: one draw per frame, not per move event
    });
    c.addEventListener('pointerup', e => {
      const [x, y] = local(e);
      if (drag && drag.range != null) {   // a range ends; the right button opens the menu (on it, or on the signal under it)
        const d = drag; drag = null;
        if (!d.moved && !d.menu) this.setRange(null);   // ctrl+click: no range
        if (d.placed) { this.toast(`${d.placed} marker${d.placed > 1 ? 's' : ''} placed: their labels and Δ bounds in the Markers list`); return; }
        if (d.menu) this.menu(e.clientX, e.clientY, d.mk && !d.moved ? null : d.row, d.range, d.mk && !d.moved ? d.mk.m : null, d.moved ? { moved: true } : d);
        return;
      }
      if (drag && drag.box) {   // the box: the menu on its signals; a click: the cursor here, not snapped
        const d = drag; drag = null; this.box = null;
        if (d.moved) { this.draw(); if (this.S.contextMenu) this.menu(e.clientX, e.clientY, this.sel, this.cursor); return; }   // (M-14)
        const row = (this.lay || []).find(o => y >= o.y && y < o.y + o.h);
        this.cursor = this.pickTime(x, y, true); this.rangeOff(); this.selRun = new Set();
        if (row && row.row.type === 'sig' && row.row.tr) this.sel = this.selAnchor = row.row;
        this.renderNames(); this.draw(); return;
      }
      if (drag && drag.zoom != null) {   // the middle button released: the range dragged over (4 px at least) fills the view
        const b = this.zband, c2 = drag.c2; this.zband = null; drag = null;
        if (b && Math.abs(b[1] - b[0]) * this.pxPerT() >= 4) this.zoomTo(Math.min(...b), Math.max(...b));
        else if (c2) this.setCursor2(this.pickTime(...c2));   // shift+click: the second cursor (on an edge, alt: not)
        else this.draw();
        return;
      }
      if (drag && drag.moved && drag.arrow) {
        const to = this.bmAt(x, y); this.rubber = null;
        if (to && to.n !== drag.bm.n) { this.arrows.push(arNorm([{ from: drag.bm.n, to: to.n }])[0]); this.saveBookmarks(); this.renderNotes(); }
        this.draw();
      } else if (drag && drag.moved && (drag.bm || drag.mk || drag.dl)) { c.style.cursor = 'grab';   // a marker or a Δ: shared (sharedMarkers)
        if (drag.bm) { this.saveBookmarks(); this.renderNotes(); } else this.setMarks(); }
      else if (drag && !drag.moved && drag.mk) {   // a click on a marker's text: the cursor on it, its label in the list
        this.cursor = drag.mk.m.t; this.draw(); this.notesEl.querySelector(`li[data-k="${this.umarks.indexOf(drag.mk.m)}"] input.ml`)?.focus(); }
      else if (drag && !drag.moved) {
        const hit = this.bmAt(x, y), mid = !hit && this.bmGeo && this.bmGeo.mids.find(([, mx, my]) => Math.hypot(mx - x, my - y) <= 10);
        if (hit) { this.cursor = hit.t; this.draw(); this.notesEl.querySelector(`li[data-n="${hit.n}"] input.txt`)?.focus(); }
        else if (mid) this.notesEl.querySelector(`li[data-a="${mid[0]}"] input.lab`)?.focus();
        else {   // cursor here (on an edge of the signal under the pointer within cursorSnap px, alt: not), the signal row
          // under the pointer becomes the selected one (a row of a plugin may take the click)
          const row = (this.lay || []).find(o => y >= o.y && y < o.y + o.h);
          if (!(row && row.row.click && row.row.click(x, y - row.y, this))) {
            this.cursor = this.pickTime(x, y, drag.free); this.rangeOff(); this.selRun = new Set();
            if (row && row.row.type === 'sig' && row.row.tr) this.sel = this.selAnchor = row.row;
            this.renderNames(); this.draw();
          }
        }
      }
      drag = null;
    });
    c.addEventListener('pointercancel', () => { drag = null; if (this.rubber || this.zband || this.box) { this.rubber = this.zband = this.box = null;
      this.draw(); } });
  }
  keyInput(c) {
    // The keys on the waves: navigation as in Questa's wave window, the lists and the text as in vim. Two-key sequences
    // (gg, zR, yy, ]f …) start with g z y [ ]: the second key within a second, or as long as the box of what can follow is open (keyHintOn)
    c.addEventListener('blur', () => this.keyHintOff());
    c.addEventListener('keydown', e => {
      const k = usKey(e), ctl = e.ctrlKey || e.metaKey; let h = true;
      if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(k)) return;   // a modifier alone: a sequence goes on (z, shift+M)
      if (keyLeft(this.S, e)) return;   // the host's (keysLeft: VS Code's ctrl+G)
      if (!e.wlKey && this.keyMine(e, k, ctl)) return;   // your keys (the setting keys)
      if (e.altKey && !ctl && (k === 'ArrowUp' || k === 'ArrowDown')) { e.preventDefault(); this.moveKey(k === 'ArrowUp' ? -1 : 1, e.shiftKey); return; }
      if (e.altKey || (ctl && !['c', 'C', 'f', 'F', 'g', 'G'].includes(k))) return;   // ctrl+S, ctrl+M … stay the browser's
      // ctrl+F: find (Questa), ctrl+C: copy (nothing to copy: the browser's), ctrl+G: the list of your groups
      if (ctl && (k === 'g' || k === 'G')) { e.preventDefault(); this.groupsMenu(); return; }
      if (ctl) { if (k === 'f' || k === 'F' ? (this.focusFind(), true) : this.copyKey()) e.preventDefault(); return; }
      const pre = this.kpre && Date.now() - this.kpre.t < 1000 ? this.kpre.k : '', open = !!this.keysEl; this.keyHintOff();
      if (pre && k === 'Escape') { e.preventDefault(); e.stopPropagation(); return; }   // the sequence ends, not the search or the highlight
      if (pre && this.seq(pre + k)) { e.preventDefault(); return; }
      if ('gzy[]'.includes(k) && k.length === 1) { this.keyHintOn(k); e.preventDefault(); return; }   // (after another first key: this one starts)
      if (open) { e.preventDefault(); this.toast(`${pre}${k}: no such sequence`); return; }   // the box was open: the key was meant for it
      const sigStep = d => { const sigs = this.vis.filter(r => r.type === 'sig' && r.tr), i = sigs.indexOf(this.sel);
        this.select(sigs[Math.min(Math.max(i < 0 ? 0 : i + d, 0), sigs.length - 1)] || null); };
      if (k === 'i' || k === 'I' || k === '+' || k === '=') { this.markView(); this.zoom(0.5, 0.5); }
      else if (k === 'o' || k === 'O' || k === '-') { this.markView(); this.zoom(2, 0.5); }
      else if (k === 'f' || k === 'F') { this.markView(); this.fit(); }
      else if (k === 'l' || k === 'L') this.zoomLast();
      else if (k === 'c' || k === 'C') { this.markView(); this.showCursor(Math.max(this.span / 2, this.minSpan)); }   // zoom in on the cursor (Questa)
      // the next / previous transition of the selected signal (Questa); none selected (Esc): the focus moves on
      else if (k === 'Tab' && this.sel) this.edge(e.shiftKey ? -1 : 1);
      else if (k === 'e') { const ks = Object.keys(EDGE_KINDS); this.setEdgeKind(ks[(ks.indexOf(this.edgeKind) + 1) % ks.length]); }
      else if (k === 'Home' || k === 'End') { this.markView(); this.center(k === 'Home' ? this.M.t0 : this.M.t1, k === 'Home' ? 0 : 1); this.draw(); }
      else if (k === 'PageDown' || k === 'PageUp') this.pageRows(k === 'PageDown' ? 1 : -1);
      else if (k === 'ArrowDown' || k === 'j') sigStep(1);
      else if (k === 'ArrowUp' || k === 'k') sigStep(-1);
      else if (k === 'G') { const sigs = this.vis.filter(r => r.type === 'sig' && r.tr); this.select(sigs[sigs.length - 1] || null); }
      else if ((k === 'ArrowLeft' || k === 'ArrowRight') && e.shiftKey) this.nudge(k === 'ArrowRight' ? 1 : -1);   // the cursor, a 100th of the view
      else if (k === 'ArrowLeft' || k === 'ArrowRight') { this.panPart(k === 'ArrowRight' ? 0.2 : -0.2); this.invalidate(); }
      else if (k === '/') this.focusFind();
      else if ((k === 'n' || k === 'N') && this.found.size) this.findStep(k === 'n' ? 1 : -1);   // like vim
      // the selected name (vim: the word under the cursor)
      else if (k === '*' || k === '#') { if (this.sel) { this.qEl.value = this.sel.name; this.find(this.sel.name); this.findStep(k === '*' ? 1 : -1); } }
      else if (k === 'm') this.markerKey();
      else if (k === 'b') this.bookmarkKey();
      // the selected bus bit by bit, again: folded (a bit selected: its bus folded)
      else if (k === 'B') { const s = this.sel && (this.sel.bit != null ? this.sel.of : this.sel);
        if (isVec(s)) this.setBits(s, this.sel.bit != null ? false : undefined); else this.toast('B: select a bus to show it bit by bit'); }
      else if (/^[1-9]$/.test(k)) this.goMark(+k);   // the bookmark of that number
      else if (k === 'x' && this.cursor2 != null) { [this.cursor, this.cursor2] = [this.cursor2, this.cursor]; this.draw(); }   // swap the cursors
      else if (k === '?') this.help();
      else if (k === 's' && this.S.sortButton) this.setSort(SORTS[(SORTS.indexOf(this.sort) + 1) % SORTS.length]);
      else if (k === 't') this.modules(true, !!this.mods || !!this.sel);   // the Modules panel; open: the selected signal's module in it
      else if (k === 'T') this.fsmPanel(true);   // the state machines
      else if (k === 'r') this.reloadState();
      else if (k === 'R') this.reloadAll();
      else if (k === 'Escape') h = false;   // handled by the viewer (reset)
      else if (this.keys[k]) this.keys[k](e);
      else h = false;
      if (h) e.preventDefault();
    });
  }
  // your keys: the typed key or sequence that the setting keys names -> what it stands for done (a key of the viewer's, sent again as
  // that key; a sequence run), or nothing (null) -> handled
  keyMine(e, k, ctl) {
    if (e.altKey) return false;   // alt+key: the viewer's own (alt+↑ moves a row), never one of yours
    const km = this.keymap(), pre = this.kpre && Date.now() - this.kpre.t < 1000 ? this.kpre.k : '';
    const typed = ctl ? 'ctrl+' + (e.shiftKey ? 'shift+' : '') + k.toLowerCase() : pre ? pre + k : k;
    if (!hasKey(km, typed)) return false;
    e.preventDefault(); this.keyHintOff();
    const t = km[typed];
    if (t == null) { this.toast(`${typed}: not a key here (the setting keys)`); return true; }
    if (t.length === 2 && KEY_PRE.includes(t[0])) { if (!this.seq(t)) this.toast(`${typed} → ${t}: no such sequence`); return true; }
    const c = /^ctrl\+(shift\+)?(.)$/.exec(t);
    const ev = new KeyboardEvent('keydown', { key: c ? c[2] : t, ctrlKey: !!c, shiftKey: c ? !!c[1] : t.length === 1 && t !== t.toLowerCase(), bubbles: true,
      cancelable: true });
    ev.wlKey = true; this.canvas.dispatchEvent(ev);   // the viewer's key it stands for (not yours again)
    if (!ev.defaultPrevented) {   // the viewer took nothing: no key of it
      this.toast(`${typed} → ${t}: no such key (see ?)`); this.log('warning', `the setting keys: ${typed} → ${t}: no such key of the viewer`); }
    return true;
  }
  // what a key of the viewer does, as Help or the box after a prefix says it ("gm": the list of them…); null: none known
  keyCaption(t) {
    if (t.length === 2 && KEY_MENUS[t[0]]) { const r = KEY_MENUS[t[0]][1].find(x => x.length > 1 && x[0] === t[1]);
      if (r) return typeof r[1] === 'function' ? r[1](this) : r[1]; }
    const low = s => (/^ctrl\+/i.test(s) ? s.toLowerCase() : s);
    for (const [, rows] of HELP) for (const [ks, text] of rows) if (ks.some(x => low(x) === low(t))) return text;
    return null;
  }
  // the keys of the setting keys, read once per settings -> {typed: target | null}; what is wrong in it said in the log once
  keymap() {
    if (this.kmOf !== this.S.keys) {
      const { map, bad } = keymapOf(this.S.keys); this.kmOf = this.S.keys; this.km = map;
      if (bad.length) this.log('warning', `the setting keys: ${bad.length} not taken`, { items: bad });
    }
    return this.km;
  }
  fitPfx() { for (const i of this.root.querySelectorAll('input.pfx')) i.style.width = Math.max(7, i.value.length + 2) + 'ch'; }
  // every row in display order (the model's and the plugins'), and the ones not folded away
  // the ones Hide leaves (rowsHid), then the ones Only keeps (modules.js), then the find's Mask: rowsAll. The FSM layer
  // (fsm.js): "only" — the FSMs of its set after Hide (Only and the Mask not applied under it); "add" — its FSMs and the
  // modules on the way to them kept through Hide, Only and the Mask
  allRows(hidden = false, unmasked = false) {   // hidden: the hidden rows too, where they would be (the command rows); unmasked: no Mask
    const own = orderRows(this.M.rows, this.sort, this.sortIgnore, this.S.groupOrder, this.order);
    const rows = this.withBits(this.withDups(withExtra(own, this.extraRows, this.M, this)));
    if (hidden) return rows;
    const H = this.hiddenRows, ids = H.size && new Set(Object.values(this.M.groups).filter(g => H.has(g.path)).map(g => g.id));   // a hidden module: all of it
    const F = this.fsm ? this.fsmTest() : null, add = !!F && this.fsm.mode === 'add';
    const also = (from, kept) => (add && kept !== from ? (s => from.filter(r => s.has(r) || F(r)))(new Set(kept)) : kept);   // kept, and the FSMs
    // a bus's bits go with it through Hide, Only, the FSM layer and the Mask: under every bus kept (a bit hidden by its path stays out)
    const bits = list => (this.bitsOpen.size ? this.withBits(list.filter(r => r.bit == null), H) : list);
    this.rowsStale = false;
    this.rowsHid = H.size ? rows.filter(r => (add && F(r)) || (!(r.type !== 'space' && r.type !== 'lane' && r.full && !r.ug && H.has(this.hidKey(r))) &&
      !r.anc.some(id => ids.has(id)))) : rows;
    if (F && !add) { const kept = bits(this.rowsHid.filter(this.fsmKeep())); return unmasked ? kept : (this.rowsAll = kept); }
    const rows2 = also(this.rowsHid, this.onlyOn() ? this.onlyKeep(this.rowsHid) : this.rowsHid);
    if (unmasked) return bits(rows2);
    return (this.rowsAll = bits(also(rows2, this.findMask && this.found.size ? this.maskKeep(rows2) : rows2)));
  }
  // the find's Mask: the found rows, the modules on the way to them, what is inside a found module
  maskKeep(rows) {
    const way = new Set(), inn = new Set();
    for (const r of this.found.keys()) { r.anc.forEach(id => way.add(id)); if (r.type === 'group') inn.add(r.id); }
    return rows.filter(r => this.found.has(r) || (r.type === 'group' && way.has(r.id)) || r.anc.some(id => inn.has(id)));
  }
  visible() { return this.allRows().filter(r => !r.anc.some(id => this.collapsed.has(id))); }
  // Bits: a bus shown bit by bit, its bits as rows under it (MSB first, "[3]", full "data[3]"), kept like the hidden rows;
  // a copy of it in your groups unfolds too (its bits copies of the bus's), a plugin's copy (an assertion's signals) not
  withBits(rows, hid = null) {   // hid: the hidden paths (a bit hidden by its own)
    if (!this.bitsOpen.size) return rows;
    return rows.flatMap(r => (r.type === 'sig' && (!r.same || r.ug) && this.bitsOpen.has((r.orig || r).full) && isVec(r) ?
      [r, ...(hid && hid.size ? this.bitsOf(r).filter(k => !hid.has(k.full)) : this.bitsOf(r))] : [r]));
  }
  bitsOf(r) {   // the same objects while the bus stays (selection, highlight, bookmarks)
    let b = this.bitMemo.get(r);
    if (!b) { const o = r.orig; b = o ? this.bitsOf(o).map(k => Object.assign(Object.create(k), { orig: k, same: true })) : bitRows(r);
      this.bitMemo.set(r, b); }
    for (const k of b) { k.depth = r.depth + 1; k.anc = r.anc; }
    return b;
  }
  // a signal by its full path: a row of the model, else a bit of a bus ("data[3]", shown or not)
  sigByPath(p) {
    const s = this.M.rows.find(r => r.type === 'sig' && (r.full === p || (r.src && r.src.abs === p))) || this.dups.get(p);
    if (s || typeof p !== 'string') return s || null;
    const m = /^(.+)\[(0|[1-9]\d*)\]$/.exec(p), v = m && [...this.M.rows, ...this.dups.values()].find(r => r.full === m[1] && isVec(r));
    return v && +m[2] < v.width ? this.bitsOf(v)[v.width - 1 - m[2]] : null;
  }
  // the row of signal s to select: s in the view and not folded away, else its row in one of your groups that is, else s
  rowInView(s) {
    const open = r => this.shown(r) && !r.anc.some(id => this.collapsed.has(id));
    return !s || open(s) ? s : this.allRows().find(r => r.orig === s && open(r)) || s;
  }
  // rows: rows or paths of buses; on: true / false, none: each the other way -> the buses changed
  setBits(rows, on, quiet = false) {
    const vs = [].concat(rows).map(r => (typeof r === 'string' ? this.sigByPath(r) : r && (r.orig || r))).filter(isVec);
    for (const r of vs) { if (on ?? !this.bitsOpen.has(r.full)) this.bitsOpen.add(r.full); else this.bitsOpen.delete(r.full); }
    const up = r => (r && r.bit != null && !this.bitsOpen.has((r.orig || r).of.full) ? r.of : r);   // a bit folded away: its bus
    this.sel = up(this.sel); this.rangeRow = up(this.rangeRow);   // the range counted on the bus (its event: onlyFix below)
    this.rowsStale = true; if (vs.length && on !== true) { this.allRows(); this.onlyFix(); }   // bits folded away: out of the run, the highlight …
    if (this.cmp) this.cmpMarks();
    if (!quiet) { this.saveRows(); this.renderNames(); this.draw(); }
    return vs;
  }
  settingsChanged() { this.root.dispatchEvent(new CustomEvent('wavelens:settings')); }   // sort, prefixes, settings
  // dir: none | asc | desc; ignore: prefixes skipped when comparing names ("i_,o_" or an array)
  // -> the viewer; its orderDropped: the modules of your order another sort dropped (0: none). o.quiet: no toast (the command says it)
  setSort(dir, ignore, o = {}) {   // another order of the names: your order (alt+↑ ↓ on the dump's rows) dropped, said (undo brings it back)
    this.sort = sortDir(dir);
    if (ignore !== undefined) this.sortIgnore = prefixes(ignore).sort((a, b) => b.length - a.length);
    this.orderDropped = this.orderCheck(o.quiet);
    this.renderNames(); this.draw(); this.settingsChanged(); return this;
  }
  // your order (alt+↑ ↓ on the dump's rows) is of the sort it was made under: the sort, its prefixes, groupOrder (B-22). Another one
  // drops it, said, and keeps it aside (orderWas; this browser keeps it, as the sort is not kept: B-21); that one again, with no
  // order made meanwhile, brings it back. -> the modules dropped
  orderBasis() { return `${this.sort}|${this.sortIgnore.join(',')}|${this.S.groupOrder || 'file'}`; }
  orderCheck(quiet = false) {
    const now = this.orderBasis(), was = this.ordBasis ?? now, n = Object.keys(this.order).length; this.ordBasis = now;
    if (was === now) return 0;
    const mods = k => (k === 1 ? 'one module' : k + ' modules');
    if (n) { this.orderWas = { order: this.order, basis: was }; this.order = {}; this.rowsStale = true; this.saveRows();
      if (!quiet) this.toast(`your order of ${mods(n)} dropped for the sort (ctrl+Z, or the sort as it was: back)`); return n; }
    if (this.orderWas && this.orderWas.basis === now) { this.order = this.orderWas.order; this.orderWas = null; this.rowsStale = true; this.saveRows();
      if (!quiet) this.toast(`your order of ${mods(Object.keys(this.order).length)} back with the sort it was made under`); }
    return 0;
  }
  // highlight: list of full paths / names / "*" patterns (one colour each), or null to clear; returns the viewer
  highlight(list) { this.picks = hlPick(this.M, list, this.rowPool()); this.renderNames(); this.draw(); return this; }
  toggleHighlight(row) { // row: a model row, a full path or a name
    if (typeof row === 'string') row = this.M.rows.find(r => r.full === row) || this.M.rows.find(r => r.name === row);
    if (!row || row.type === 'space') return this;
    if (this.picks.has(row)) this.picks.delete(row);
    else { const used = new Set(this.picks.values()); let c = 0; while (used.has(c) && c < HL_N) c++; this.picks.set(row, c % HL_N); }
    this.renderNames(); this.draw(); return this;
  }
  highlighted() { return [...this.picks.keys()].map(r => r.full); }
  // the highlight in an order that gives each row its colour back (hlPick: the i-th takes i % HL_N); when no order can, as picked
  hlOrder() {
    const all = [...this.picks], q = Array.from({ length: HL_N }, () => []), out = [];
    for (const [r, c] of all) q[(typeof c === 'number' ? c : 0) % HL_N].push(r);
    for (let i = 0; i < all.length; i++) { const r = q[i % HL_N].shift(); if (!r) return all.map(([x]) => x); out.push(r); }
    return out;
  }
  // every signal and module shown from row a to row b (either way round) highlighted too (ctrl+shift+click a name)
  // shift+click a name: the signals from a (the last one clicked) to b in display order are selected (no dimming, as one
  // selected signal); b is the selected one for the keys; the right button's colour, radix, hide and Paint take them all
  selectRun(a, b) {
    const i = this.vis.indexOf(a), j = this.vis.indexOf(b); if (i < 0 || j < 0) return this.select(b);
    this.selRun = new Set(this.vis.slice(Math.min(i, j), Math.max(i, j) + 1).filter(r => r.type === 'sig' && r.tr));
    this.sel = b && b.type === 'sig' && b.tr ? b : this.sel; this.rangeFollow(this.sel); this.renderNames(); this.draw(); return this;
  }
  // alt+drag from (x0, y0) to (x1, y1), layout px: the box drawn; its time the range (not snapped), the signal rows it
  // touches the selection (as shift+click), the last one the selected signal
  boxSelect(x0, y0, x1, y1) {
    const T = px => this.tOfX(px), ya = Math.min(y0, y1), yb = Math.max(y0, y1);
    this.box = [Math.min(x0, x1), ya, Math.max(x0, x1), yb];
    const rows = (this.lay || []).filter(o => o.y + o.h > ya && o.y < yb && o.row.type === 'sig' && o.row.tr).map(o => o.row);
    this.selRun = new Set(rows); this.sel = rows[rows.length - 1] || this.sel; if (rows.length) this.selAnchor = rows[0];
    this.setRange(T(Math.min(x0, x1)), T(Math.max(x0, x1)), rows[0] || null);   // draws
    this.renderNames(); return this;
  }
  // the find's Select: the found signals in the view selected (as shift+click), in display order, for the right button
  // (a new group, colour, radix, hide …); add (ctrl+click): to the ones selected already
  selectFound(add = false) {
    const rows = this.allRows().filter(r => this.found.has(r) && r.type === 'sig' && r.tr);
    if (!rows.length) { this.toast(this.found.size ? 'no signal found' : 'nothing found'); return this; }
    this.selRun = new Set([...(add ? [...this.selRun, this.sel].filter(Boolean) : []), ...rows]);
    this.sel = rows[rows.length - 1]; this.selAnchor = rows[0]; this.rangeFollow(this.sel);
    this.renderNames(); this.draw(); this.toast(`${this.selRun.size} selected`); return this;
  }
  isSel(r) { return r === this.sel || (!!this.selRun && this.selRun.has(r)); }
  highlightRun(a, b) {
    if (typeof a === 'string') a = this.vis.find(r => r.full === a); if (typeof b === 'string') b = this.vis.find(r => r.full === b);
    const i = this.vis.indexOf(a), j = this.vis.indexOf(b); if (i < 0 || j < 0) return this;
    for (const r of this.vis.slice(Math.min(i, j), Math.max(i, j) + 1)) if ((r.type === 'sig' || r.type === 'group') && !this.picks.has(r)) this.picks.set(r,
      this.picks.size % HL_N);
    this.renderNames(); this.draw(); return this;
  }
  // fuzzy find: rows matching every word; options: found rows in front (findHl), only their modules open (findOpen)
  // restore: give back the folding from before the search (the Open option switched off); clearing the search keeps the
  // modules it opened, so the view stays where it is
  find(q, restore = false, keep = null, refold = true) {   // refold false: the matches only, the folding as it is (Only changed)
    this.q = q;
    const s = String(q || '').trim(), re = this.findRegex && s ? this.findRe(s) : null, badRe = this.findRegex && !!s && !re;
    const terms = this.findRegex ? (re ? [s] : []) : s.split(/\s+/).filter(w => w.replace(/\./g, ''));   // "." alone is no query
    const o = { cs: this.findCase, full: this.findWord, re };
    this.found = new Map();
    if (terms.length) for (const r of this.allRows(false, true)) {   // what Mask leaves out is searched too
      if (r.type !== 'space') { const m = findRow(r, terms, this.M, o); if (m) this.found.set(r, m); } }
    let moved = null;
    if (terms.length && this.findOpen && refold) {   // fold everything but the way to the matches
      if (!this.foldSaved) { this.foldSaved = new Set(this.collapsed); this.foldTouched = false; }
      const keep = new Set(); for (const r of this.found.keys()) r.anc.forEach(id => keep.add(id));
      this.collapsed = new Set(Object.keys(this.M.groups).map(Number).filter(id => !keep.has(id)));
    } else if (this.foldSaved && refold) {
      // the search ends: the folding from before it is back (unless you folded or opened a module meanwhile), with the
      // way to the row you stepped to kept open, and that row stays where it is on the screen
      if (restore) this.collapsed = this.foldSaved;
      else if (!this.foldTouched) {
        const at = keep && keep.anc ? this.rowTop(keep) : null;
        this.collapsed = new Set([...this.foldSaved].filter(id => !(keep && keep.anc && keep.anc.includes(id))));
        if (at != null) moved = [keep, at];
      }
      this.foldSaved = null;
    }
    this.findPicks = terms.length && this.findHl ? new Map([...this.found.keys()].map(r => [r, 6])) : new Map();
    if (this.findMask) { this.allRows(); this.onlyFix(); }   // the Mask leaves rows out: the selection, the run … among the rest
    this.fi = -1; this.fiRow = null;
    if (this.cntEl) { const n = this.found.size, miss = terms.length ? this.omitRows().filter(r => findRow(r, terms, this.M, o)) : [];
      const out = terms.length ? this.onlyOut(r => !!findRow(r, terms, this.M, o)) : 0;   // in the modules Only leaves out
      this.cntEl.textContent = badRe ? 'bad regex' : terms.length ? (n ? `${n} found` : 'no match') + (out ? ` · ${out} outside Only` : '') +
        (miss.length ? ` · ${miss.length} not in the page` : '') : '';
      this.cntEl.classList.toggle('none', badRe || (!!terms.length && !n));
      if (this.qEl) this.qEl.classList.toggle('bad', badRe);   // the field of a pattern that is none (review 2026-11-22 B-22)
      if (miss.length) { const why = this.M.src.meta.omitted.why === 'dumpBudget' ? `past the dumpBudget (${this.S.dumpBudget} changes) of the page's ` +
          'reader: open the dump with a larger budget' : '"show": false in the config: set it true and make html again';
        this.cntEl.dataset.tip = ''; this.cntEl.dataset.ttl = `In the dump, not in this page (${why}):\n` + miss.slice(0, 12).map(r => r.full).join('\n') +
          (miss.length > 12 ? `\n… ${miss.length - 12} more` : ''); }
      else { delete this.cntEl.dataset.tip; delete this.cntEl.dataset.ttl; } }
    this.renderNames(); this.draw();
    if (moved) { const d = this.rowTop(moved[0]) - moved[1]; if (d) { if (this.root.classList.contains('wv-scroll')) this.bodyEl.scrollTop += d;
      else window.scrollBy(0, d); this.draw(); } }
    return this;
  }
  // the .* option: the query as a JavaScript RegExp, vim's \< \> as \b, anchored with Full, the case as Aa; bad: null
  findRe(s) {
    let src = s.replace(/\\([<>])/g, '\\b'); if (this.findWord) src = `^(?:${src})$`;
    try { return new RegExp(src, this.findCase ? '' : 'i'); } catch (e) { return null; }
  }
  setFindOpt(k, on) {   // findCase, findWord, findRegex: the button and the search again
    if (!FIND_OPTS.some(o => o[1] === k)) return this;
    this[k] = !!on; this.root.querySelector(`button[data-act=${FIND_OPTS.find(o => o[1] === k)[0]}]`)?.setAttribute('aria-pressed', this[k]);
    return this.find(this.q || '');
  }
  // where row r is on the screen, in the column or not (a large one holds the rows near the view: Names)
  rowBox(r) {
    const k = this.vis ? this.vis.indexOf(r) : -1, el = k >= 0 && this.namesEl.querySelector(`.row[data-r="${k}"]`);
    if (el) return el.getBoundingClientRect();
    const i = k >= 0 && this.rowY ? this.rowsL.indexOf(r) : -1; if (i < 0) return null;
    const top = this.namesEl.getBoundingClientRect().top + this.hdrH + this.rowY[i], height = this.rowY[i + 1] - this.rowY[i];
    return { top, height, bottom: top + height };
  }
  rowTop(r) { const q = this.rowBox(r); return q ? q.top : null; }
  reset() { // Esc: search, highlight and the selected signal go; scroll and time stay, the folding from before the search is back
    const keep = this.fiRow || this.sel;
    if (this.qEl) this.qEl.value = '';
    this.picks = new Map(); this.sel = null; this.selRun = new Set(); this.extraPicks = new Map(); this.rangeOff(); this.cursor2 = null; this.closeMenu();
    this.root.dispatchEvent(new CustomEvent('wavelens:reset'));
    return this.find('', false, keep);
  }
  unit() { // the unit the cursor fields start in: the one of a tenth of the whole span
    const ref = (this.M.t1 - this.M.t0) / 10, u = UNITS.find(([f]) => ref >= f) || UNITS[UNITS.length - 1];
    return u[1];
  }
  // "250" in the unit chosen (cycles for an untimed diagram), or "85.12us" with its own unit -> model time
  parseIn(v, sel, at = false) {   // at: a time on the waves (the cursor), where c147 is cycle 147's edge
    v = String(v ?? '').trim().replace(/^(?:@|at\s)\s*/i, '');   // a log's "@ 1234 ns" pasted (L-08)
    if (!v) return undefined;
    if (/^-?[\d.]+(e[+-]?\d+)?$/i.test(v)) return decTimes(v, this.M.timed && sel ? UNIT_PS[sel.value] || 1 : 1) - (at ? this.tickOff() : 0);
    const c = /^(?:c|cycle\s*)(-?\d+)$/i.exec(v);   // c147: the rising edge of cycle 147 of the cycles' clock (the band off: the clock found)
    if (c) { const d = at && this.cycData(true); return d ? cycTime(d.ups, d.iz, +c[1]) ?? undefined : undefined; }
    return this.M.timed ? parseT(v) : undefined;
  }
  bad(inp, why) { inp.classList.add('bad'); setTimeout(() => inp.classList.remove('bad'), 900); if (why) this.toast(why); }   // and why (T-07)
  setCursor(v) { // cursor at a typed time; the view follows when it is outside
    const same = typeof v === 'string' && this.ctSaid === `${v}|${this.cuEl && this.cuEl.value}`;   // the field as it showed the cursor: rounded
    const t = same ? this.cursor : typeof v === 'number' ? v : this.parseIn(v, this.cuEl, true);
    if (t == null || !isFinite(t)) { this.bad(this.ctEl, typeof v === 'string' ? `cursor: “${v.trim()}” is no time (85.12us, 250, c147)` : '');
      return this; }
    this.cursor = Math.min(Math.max(t, this.M.t0), this.M.t1);
    // a typed time past the waves: said, with the unit a bare number was read in (10372.296 typed in ms went to the end without a
    // word: check 2026-11-23 L-08)
    if (t !== this.cursor && typeof v === 'string') { const bare = /^-?[\d.]+(e[+-]?\d+)?$/i.test(v.trim()) && this.M.timed && this.cuEl;
      this.toast(`cursor: ${v.trim()}${bare ? ` ${this.cuEl.value}` : ''} is ${t > this.cursor ? 'after' : 'before'} the waves: at their ` +
        `${t > this.cursor ? 'end' : 'start'} (${this.when(this.cursor)})`); }
    if (this.cursor < this.t0 || this.cursor > this.t0 + this.span) this.center(this.cursor);
    this.draw(); this.syncCursorFields(true); return this;
  }
  showCursor(v) { // window of a span (typed, else the current one) centred on the cursor
    const sp = v == null || v === '' ? this.span : typeof v === 'number' ? v : this.parseIn(v, this.cuEl);   // a number: in the cursor's unit
    if (sp == null || !isFinite(sp) || sp <= 0) { this.bad(this.csEl, typeof v === 'string' ? `span: “${v.trim()}” is no span (200ns, 1.5us, 40)` : '');
      return this; }
    this.span = Math.min(Math.max(sp, this.minSpan), this.M.t1 - this.M.t0);
    this.center(this.cursor); this.draw(); this.syncCursorFields(true); return this;
  }
  syncCursorFields(force) { // the fields show the cursor and the span, except while one is being typed in
    if (!this.ctEl) return;
    // every digit down to the waves' resolution (7 digits put the cursor at 123456789 ns as 123456800: review 2026-11-22 B-17)
    const show = (inp, sel, t) => { if (force || document.activeElement !== inp) inp.value = String(fsRound(t / (this.M.timed &&
      sel ? UNIT_PS[sel.value] || 1 : 1))); };
    show(this.ctEl, this.cuEl, this.cursor + this.tickOff()); show(this.csEl, this.cuEl, this.span);
    this.ctSaid = `${this.ctEl.value}|${this.cuEl && this.cuEl.value}`;
  }
  clearFind() { // the search ends; the selection and time stay, the folding from before it (the way to the selection open)
    if (this.qEl) this.qEl.value = '';
    return this.find('', false, this.fiRow || this.sel);
  }
  findStep(dir) { // Enter / shift+Enter: the next / previous match in display order (its modules are opened)
    const order = this.allRows().filter(r => this.found.has(r));
    if (!order.length) return this;
    const fi = this.fi ?? -1;   // -1: before the first (a new search): n the first, N the last (B-84)
    this.fi = fi < 0 ? (dir > 0 ? 0 : order.length - 1) : (fi + dir + order.length) % order.length;
    const r = this.fiRow = order[this.fi];
    r.anc.forEach(id => this.collapsed.delete(id));
    if (r.type === 'sig') this.select(r); else { this.renderNames(); this.draw(); }
    this.centerRow(r);
    if (this.cntEl) this.cntEl.textContent = `${this.fi + 1} / ${order.length}`;
    return this;
  }
  // a row in the middle of the waves under the axis (the viewer's own scroll box, else the page), as far as the scroll goes
  centerRow(r) {
    const q = this.rowBox(r); if (!q) return this;
    const own = this.root.classList.contains('wv-scroll'), box = own ? this.bodyEl.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
    const d = q.top + q.height / 2 - (box.top + this.hdrH + box.bottom) / 2;
    if (own) this.bodyEl.scrollTop += d; else window.scrollBy(0, d);
    this.invalidate();
    return this;
  }
  copyRows(rows) { // full paths, one per line, to the clipboard
    const text = rows.map(r => r.full || r.name).join('\n'), done = () => this.toast(`copied ${rows.length}`);
    if (!rows.length) return this.toast('nothing to copy');
    const fallback = () => { const ta = document.createElement('textarea'); ta.value = text; ta.style.cssText = 'position:fixed;opacity:0;top:0';
      document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); done(); } catch (e) { /* no clipboard */ } ta.remove();
        this.refocus(); };
    try { navigator.clipboard.writeText(text).then(done, fallback); } catch (e) { fallback(); }
    this.copied = text; return this;
  }
  toast(msg) { const t = this.root.querySelector('.bar .toast'); if (!t) return; t.textContent = msg; clearTimeout(this.toastT);
    this.toastT = setTimeout(() => { t.textContent = ''; }, 1600); }
  // the found and the highlighted signals (a highlighted module: its signals; neither: the selected one) take this colour
  // (trace, outline, name); kept in this browser
  paint(color) {
    this.paintRows().forEach(r => this.painted.set(r.full, color));
    this.savePaint(); this.renderNames(); this.draw(); return this;
  }
  paintRows() {   // a row of your groups selected (shift+click) or highlighted (ctrl+click) stands for its signal (.orig)
    const base = r => (r && r.orig) || r, run = new Set([...this.selRun].map(base)), pk = new Set([...this.picks.keys()].map(base));
    const rows = this.rowPool().filter(r => r.type === 'sig' && (this.found.has(r) || pk.has(r) || run.has(r) ||
      r.anc.some(id => this.picks.has(this.M.groups[id]))) && this.shown(r));   // not what you do not see (Hide, Only)
    return rows.length ? rows : this.sel && this.sel.type === 'sig' ? [base(this.sel)] : [];
  }
  unpaint() { this.painted.clear(); this.savePaint(); this.renderNames(); this.draw(); return this; }
  // the radix of a signal (a row or its path; one of RADIX, null: the page's) and hidden rows (signals, modules: all of
  // them), from the right button's menu; kept in this browser and in the saved state
  setRadix(row, radix, quiet = false) {   // quiet: no save / render / draw (a loop that does them once after)
    if (typeof row === 'string') row = this.sigByPath(row); else if (row && row.orig) row = row.orig;
    if (!row || row.type !== 'sig') return this;
    if (!('radix0' in row)) row.radix0 = row.radix;
    if (row.dupOf) row.enum = isRadix(radix) ? undefined : row.enum0;   // a copy of an enum in a radix: the numbers under the names
    if (isRadix(radix)) { row.radix = radix; this.radixes.set(row.full, radix); } else { row.radix = row.radix0; this.radixes.delete(row.full); }
    this.valsAt = null; if (!quiet) { this.saveRows(); this.renderNames(); this.draw(); } return this;
  }
  // a bus drawn analog (a step plot, n rows high; true: 3, 0 / false: as a bus; null: the page's own), kept like the radix
  setAnalog(row, n, quiet = false) {   // a bus only: a 1-bit signal has no values to plot (null: back to its own)
    if (typeof row === 'string') row = this.sigByPath(row); else if (row && row.orig) row = row.orig;
    if (!row || row.type !== 'sig' || (n && (row.width || 1) < 2 && row.kind !== 'real')) return this;
    if (!('analog0' in row)) row.analog0 = row.analog;
    if (n == null) { row.analog = row.analog0; this.analogs.delete(row.full); } else { row.analog = n || false; this.analogs.set(row.full, n || false); }
    if (!quiet) { this.saveRows(); this.renderNames(); this.draw(); } return this;
  }
  hide(rows) {   // rows or paths (a signal of your group: out of the group)
    const out = [].concat(rows).filter(r => r && r.ug);
    for (const g of this.ugroups) { const rm = out.filter(r => r.ug.name === g.name).map(r => r.full);
      if (rm.length) g.signals = g.signals.filter(f => !rm.includes(f)); }
    if (out.length) this.ugMemo = null;
    for (const r of [].concat(rows)) { const p = typeof r === 'string' ? r : r && !r.ug && (r.full ? this.hidKey(r) : r.path); if (p) this.hiddenRows.add(p); }
    this.allRows(); this.onlyFix();   // the selection, the run, the anchors, the range's signal: what is shown (a row out of your group: gone)
    this.saveRows(); this.renderNames(); this.draw(); return this;
  }
  unhide(paths) {   // these paths (none: every hidden row) back
    if (paths) [].concat(paths).forEach(p => this.hiddenRows.delete(p)); else this.hiddenRows.clear();
    this.allRows(); this.onlyFix(); this.saveRows(); this.renderNames(); this.draw(); return this;
  }
  // what you did in this viewer as one JSON object (Save / Load… in the bar): the window, the cursor, the order and its
  // prefixes, the folding, the highlight (in its colours' order), the paint, the selected signal, the search, the
  // bookmarks and arrows, and the plugins' parts (extraState). The keys of "config" are settings: they paste into a
  // config file as they are. Paths are full paths; times are model units.
  state() {
    const M = this.M, folded = this.foldSaved || this.collapsed;   // during a search: the folding from before it
    const st = { wavelens: 'state', version: STATE_VERSION, title: this.opts.title || M.title || '', from: this.t0, to: this.t0 + this.span,
      cursor: this.cursor, config: { style: this.S.style, maxHeight: this.S.maxHeight ?? null, toolsFolded: !!this.S.toolsFolded,
        toolsHidden: toolNames(this.S.toolsHidden), toolsCompact: compactOf(this.S.toolsCompact), toolLayout: toolLines(this.S.toolLayout), sort: this.sort,
        sortIgnore: [...this.sortIgnore], stripGroups: stripNames(this.S.stripGroups), toolAt: toolAts(this.S.toolAt),
        cursorStrip: this.S.cursorStrip !== false, compareMask: this.cmpMask !== false, scrollbar: this.S.scrollbar !== false,
        fold: [...folded].map(id => M.groups[id] && M.groups[id].path).filter(Boolean),
        highlight: this.hlOrder().map(r => r.full).filter(Boolean), findHighlight: !!this.findHl, findOpen: !!this.findOpen,
        findMask: !!this.findMask,
          ...Object.fromEntries(FIND_OPTS.map(o => [o[1], !!this[o[1]]])), ...this.gapOpt(true), ...this.cycOpt() },
      paint: Object.fromEntries(this.painted), radix: Object.fromEntries(this.radixes), analog: Object.fromEntries(this.analogs),
        hidden: [...this.hiddenRows], order: ownOrder(this.order),
        dups: [...this.dups.keys()], deltas: this.deltas, bits: [...this.bitsOpen], select: (this.sel && this.sel.full) || null,
        find: this.q || '',
        bookmarks: this.bookmarks(), arrows: this.arrowList(),
        markers: this.markList(), spans: this.spanList(),
        groups: this.groupList(), only: this.onlyState(), fsm: this.fsmState(), compare: this.cmpState(), compareShow: this.cmp ? this.cmpRun : null,
        modules: this.mods ? this.mods.keep() : null,   // the Modules panel (null: closed)
        runsOver: this.runsWin ? Object.assign({}, this.runsWin) : null, runsMode: this.runsMode === 'open' ? 'open' : 'compare' };
    // none is said (null, the kind "any"): a state loaded later clears what is there then (a key left out keeps it)
    st.cursor2 = this.cursor2 ?? null;
    st.range = this.range ? { from: this.range[0], to: this.range[1], signal: (this.rangeRow && this.rangeRow.full) || null } : null;
    st.edge = { kind: this.edgeKind, value: (this.evEl && this.evEl.value) || '' };
    for (const x of this.extraState) { try { const val = x.get(); if (val !== undefined) st[x.key] = val; } catch (e) { console.error('wavelens state:', e); } }
    return st;
  }
  // a state (state()) back: every key it has replaces this viewer's; the plugins' parts first (their rows may come).
  // -> the paths it names that these waves do not have (left out)
  async setState(st) {
    if (!st || typeof st !== 'object' || Array.isArray(st) || st.wavelens !== 'state') throw new Error(st &&
      st.signal ? 'WaveDrom waves, not a saved viewer state (open them as a page)' : 'not a saved viewer state');
    const bad = stateKinds(st); if (bad) throw new Error(bad);   // before anything is applied: never half of it (B-45)
    if (st.version != null && !(st.version <= STATE_VERSION)) {
      this.log('warning', `a state of version ${st.version} (this viewer reads ${STATE_VERSION}): what it does not know is left out`);
    }
    // a colour this browser does not read ("blu", B-86) is left out, the rest of its entry kept: said once, no error
    const noCol = Object.entries(st.paint && typeof st.paint === 'object' ? st.paint : {}).filter(([, c]) => !colorOk(c)).map(([p, c]) => `paint ${p}: ${c}`);
    for (const k of ['bookmarks', 'arrows', 'markers', 'spans', 'groups']) for (const x of Array.isArray(st[k]) ? st[k] : [])
      for (const c of ['color', 'dcolor']) if (x && typeof x === 'object' && x[c] != null && x[c] !== '' && !colorOk(x[c])) noCol.push(`${k}: ${x[c]}`);
    if (noCol.length) this.log('warning', `the state: ${noCol.length} colour${noCol.length === 1 ? '' : 's'} not read, left out`, { items: noCol });
    const M = this.M, C = st.config || {}, miss = new Set();
    // (a plugin's part: what of it is not in these waves comes back as a list, said with the rest)
    for (const x of this.extraState) if (st[x.key] !== undefined) {
      try { const r = await x.set(st[x.key]); if (Array.isArray(r)) r.forEach(p => miss.add(String(p))); } catch (e) { this.toast(`${x.key}: ${e.message}`); } }
    if (st.dups !== undefined) { this.setDups(st.dups).forEach(p => miss.add(p)); this.saveRows(); }   // first: all that follows may name a copy
    // then the buses shown bit by bit: a group, a colour, a radix names their bits (review 2026-11-22 B-13: a bit in your group went)
    if (st.bits !== undefined) {
      this.bitsOpen = new Set((Array.isArray(st.bits) ? st.bits : []).map(String).filter(p => isVec(this.sigByPath(p)) || (miss.add(p), false)));
      this.ugMemo = null; this.rowsStale = true; this.saveRows(); }
    const pool = new Set(this.sigPool().map(r => r.full)), sigs = { has: p => pool.has(p) || !!this.sigByPath(p) };   // (a bit: "data[3]")
    if (st.groups !== undefined) {   // a group of the same name stays the same object: its rows, folding and selection stay
      // a group found by its uid (undo's, over a rename), else by its name
      const old = new Map(this.ugroups.map(g => [g.name, g])), byUid = new Map(this.ugroups.filter(g => g.uid).map(g => [g.uid, g]));
      this.ugroups = groupNorm(st.groups).map(g => { const o = (g.uid && byUid.get(g.uid)) || old.get(g.name) || g;
        if (o !== g) { if (o.uid && !g.uid) g.uid = o.uid; for (const k of Object.keys(o)) if (!(k in g)) delete o[k]; Object.assign(o, g); }
        o.signals = o.signals.filter(p => sigs.has(p) || (miss.add(p), false)); return o; });
      this.setGroups();
    }
    this.allRows();   // the plugins' groups and yours are there now (their folding)
    const paths = new Set([...M.rows.map(r => r.full), ...Object.values(M.groups).map(g => g.path)]);
    const seen = p => paths.has(p) || !!this.sigByPath(p) || (miss.add(p), false);   // a bit of a bus too ("data[3]")
    if (C.style !== undefined) this.setStyle(C.style);
    if (C.scrollbar !== undefined) this.setScrollbar(C.scrollbar, { quiet: true });
    if (C.compareMask !== undefined) this.compareMask(C.compareMask ?? this.S.compareMask, true);
    if (C.maxHeight !== undefined) this.setScroll(C.maxHeight == null || C.maxHeight === '' ? 'page' : 'window', C.maxHeight || undefined);
    if (C.toolsFolded !== undefined) this.setTools(!!C.toolsFolded);
    if (C.toolsHidden !== undefined) this.setToolsHidden(C.toolsHidden ?? []);
    // the bar's arrangement and short form of a state: this viewer's only (undo: the user's own, kept in this browser again)
    if (C.toolsCompact !== undefined) this.setToolsCompact(C.toolsCompact, { only: !this.undoing });
    if (C.toolLayout !== undefined) this.setToolLayout(C.toolLayout ?? null, { only: !this.undoing });
    if (C.stripGroups !== undefined) this.setStripGroups(C.stripGroups ?? null, { only: !this.undoing });
    if (C.toolAt !== undefined) this.setToolAt(C.toolAt ?? null, { only: !this.undoing });
    if (C.cursorStrip !== undefined) this.setCursorStrip(C.cursorStrip, { only: !this.undoing });
    if (C.cursorStripAt !== undefined) this.setStripAt(C.cursorStripAt, { only: !this.undoing });   // (0.53's states)
    // a keep that does not read (a state's "2:x", a list not of two) left out and said, not 0 on a side (review 2026-11-21 B-15);
    // [2, 4] as "2:4"
    const keepIn = v => (Array.isArray(v) && v.length === 2 ? `${v[0]}:${v[1]}` : v);
    if (C.gapKeep != null && !keepOk(C.gapKeep)) {
      this.log('warning', `the setting gapKeep: ${JSON.stringify(C.gapKeep)} not taken (cycles or a time, "2:4" before:after)`);
    }
    const gk = GAP_KEYS.filter(k => C[k] !== undefined && !(k === 'gapKeep' && C[k] !== null && !keepOk(C[k])));
    if (gk.length) this.setGaps(Object.fromEntries(gk.map(k => [k, k === 'gapKeep' ? keepIn(C[k]) : C[k]])), true);   // null: the clock found (not the page's)
    const ck = CYC_KEYS.filter(k => C[k] !== undefined);
    if (ck.length) this.setCycles(Object.fromEntries(ck.map(k => [k, C[k]])));   // null: the clock found, the first edge (not the page's)
    if (C.sort !== undefined || C.sortIgnore !== undefined) {
      this.sort = sortDir(C.sort ?? this.sort); if (C.sortIgnore !== undefined) this.sortIgnore = prefixes(C.sortIgnore).sort((a, b) => b.length - a.length);
      for (const pfx of this.root.querySelectorAll('input.pfx')) pfx.value = this.sortIgnore.join(','); this.fitPfx();
      if (st.order === undefined) this.orderCheck(); else this.ordBasis = this.orderBasis();   // another sort and no order: yours dropped, said (B-22)
    }
    for (const [act, [own, k]] of Object.entries(FIND_VIEW)) if (C[k] !== undefined) {
      this[own] = !!C[k]; this.root.querySelector(`button[data-act=${act}]`)?.setAttribute('aria-pressed', this[own]);
    }
    for (const [act, k] of FIND_OPTS) if (C[k] !== undefined) { this[k] = !!C[k];
      this.root.querySelector(`button[data-act=${act}]`)?.setAttribute('aria-pressed', this[k]); }
    // (a list of modules none of which is here: the folding left as it is)
    if (C.fold !== undefined && !(Array.isArray(C.fold) && C.fold.length && !C.fold.filter(p => seen(p)).length)) {
      this.foldSaved = null; this.collapsed = foldSet(M, C.fold); this.foldTouched = true; }
    // "folds": {path: true | false, "*": every group}: the groups the page's edits folded or opened (tools/viewedit.py), the rest as they are
    if (st.folds && typeof st.folds === 'object') { this.foldSaved = null; this.foldTouched = true;
      for (const [p, on] of Object.entries(st.folds)) {
        if (p === '*') { this.collapsed = on ? new Set(Object.keys(M.groups).map(Number)) : new Set(); continue; }
        const g = seen(p) && Object.values(M.groups).find(x => x.path === p); if (g) { if (on) this.collapsed.add(g.id); else this.collapsed.delete(g.id); } }
      this.collapsed = new Set([...this.collapsed].sort((x, y) => x - y)); }
    if (st.paint !== undefined) { this.painted = new Map(Object.entries(st.paint || {}).filter(([p, c]) => colorOk(c) && seen(p))); this.savePaint();
      }
    if (st.radix !== undefined) {
      for (const p of [...this.radixes.keys()]) this.setRadix(p, null, true);
      for (const [p, rx] of Object.entries(st.radix || {})) if (seen(p)) this.setRadix(p, rx, true);
    }
    if (st.analog !== undefined) {
      for (const p of [...this.analogs.keys()]) this.setAnalog(p, null, true);
      for (const [p, n] of Object.entries(st.analog || {})) if (seen(p)) this.setAnalog(p, n, true);
    }
    if (st.radix !== undefined || st.analog !== undefined) this.saveRows();   // once (renderNames and draw: find() below)
    if (st.order !== undefined) { this.order = ownOrder(st.order); this.orderWas = null; this.rowsStale = true; this.saveRows(); }
    if (st.hidden !== undefined) {   // ("=path": the signal of a module's path, B-05)
      this.hiddenRows = new Set((st.hidden || []).filter(p => seen(typeof p === 'string' && p[0] === '=' ? p.slice(1) : p)));
      this.rowsStale = true; this.saveRows(); }
    // the highlight after the bits (a bit of a bus shown bit by bit: its row); a path not found (a bit of a bus folded) left out, said
    if (C.highlight !== undefined) { const pk = this.picks = hlPick(M, C.highlight, this.rowPool().concat(this.ugRows().filter(r => r.type === 'group')));
      const got = new Set([...pk.keys()].flatMap(r => [r.full, r.name]));
      prefixes(C.highlight).filter(p => !p.includes('*')).forEach(p => { if (seen(p) && !got.has(p)) miss.add(p); }); }
    // "only": {modules: [paths], on} (on left out: on), null: every module; a path not of a module here: left out (said)
    // (modules as a text, as the command takes them: "tb.u1, tb.u2" — B-18: not an Only of no module)
    if (st.only !== undefined) { const o = st.only && typeof st.only === 'object' ? st.only : null, ms = o ? prefixes(o.modules) : [];
      ms.forEach(p => { if (!this.scopeOf(p)) miss.add(String(p)); });
      const mods = this.onlyNorm(ms);   // (modules named, none here: no Only, not one that leaves no row)
      this.only = o && (mods.length || !ms.length) ? { modules: mods, on: o.on !== false } : null; this.onlyMemo = null;
      if (o) this.onlyGrp = typeof o.groups === 'boolean' ? o.groups : undefined;   // left out: the setting onlyGroups
      this.onlyShow(); }
    // "fsm": {mode: only | add, signals: [paths]}, null: off; a path that is no FSM here: left out (said)
    if (st.fsm !== undefined) { const o = st.fsm && typeof st.fsm === 'object' ? st.fsm : null, ps = o && Array.isArray(o.signals) ? o.signals.map(String) : [];
      const have = new Set(this.fsms().map(r => r.full)); ps.forEach(p => { if (!have.has(p)) miss.add(p); });
      const sigs = ps.filter(p => have.has(p));
      this.fsm = o && sigs.length ? { mode: FSM_MODES.includes(o.mode) ? o.mode : 'only', signals: sigs } : null; this.fsmMemo = null; this.fsmShow(); }
    // "modules": the Modules panel {open, module, filter, signals, submodules, sort}; null (or open false): closed
    if (st.modules !== undefined) { const k = st.modules; if (k && k.module && !this.scopeOf(String(k.module))) miss.add(String(k.module)); this.modsSet(k); }
    if (st.bookmarks !== undefined || st.arrows !== undefined) {
      const bms = (Array.isArray(st.bookmarks) ? st.bookmarks : []).filter(b => b && typeof b === 'object')
        .filter(b => !b.signal || seen(b.signal) || (b.signal = null, true));   // on the time axis when its signal is not here
      this.bms = bmNorm(bms); this.arrows = arNorm(st.arrows || [], bms); this.saveBookmarks(); this.renderNotes();
    }
    if (st.deltas !== undefined) { this.deltas = !!st.deltas; this.saveRows(); }
    if (st.markers !== undefined) {   // a signal not in these waves: at the top, and said
      const ms = (Array.isArray(st.markers) ? st.markers : []).filter(m => m && typeof m === 'object').map(m => Object.assign({}, m,
        { signal: m.signal && !seen(m.signal) ? null : m.signal, dsignal: m.dsignal && !seen(m.dsignal) ? null : m.dsignal }));
      this.umarks = markNorm(ms); this.setMarks(); } else if (st.deltas !== undefined) this.setMarks();
    if (st.spans !== undefined) { this.spans = spanNorm(st.spans); this.saveBookmarks(); this.draw(); }
    // a second dump compared (diff.js); one made of another A (a run's waves, its "a") is of other waves: not drawn here, said (B-02)
    const cmpA = st.compare && typeof st.compare === 'object' && st.compare.a != null ? +st.compare.a || 0 : null;
    if (cmpA != null && cmpA !== this.runsA()) {
      const s = `the saved compare with ${st.compare.name || 'B'} is of A ${this.runName(cmpA)}, not of these waves (A ${this.runName(this.runsA())}): not ` +
        'drawn — Compare again';
      this.toast(s); this.log('info', s);
      if (this.cmp) this.compareResult(null, true);
    } else if (st.compare !== undefined && (st.compare || this.cmp)) this.compareResult(st.compare, true);
    if (st.runsOver !== undefined) { const w = st.runsOver;   // the window the runs are compared over (runs.js): one of the spans
      this.runsWin = w && typeof w === 'object' && isFinite(w.from) && isFinite(w.to) ? { label: String(w.label || ''), from: +w.from, to: +w.to } : null;
      if (this.runsP) this.runsP.windows(); }
    // the Runs panel's mode: open (a row chosen opens its waves: no B, a run compared is dropped) or compare (it is B)
    if (st.runsMode !== undefined) this.runsModeSet(st.runsMode, true);
    if (st.compareShow && this.cmp && cmpA == null && !this.cmpCant(st.compareShow) && st.compareShow !== this.cmpRun) {
      await this.compareView(st.compareShow, true); }

    if (st.select !== undefined) {   // a new selection: no run of the one before, its row the anchor; the row of it in view (a copy in your group
      const s = (st.select && seen(st.select) && this.sigByPath(st.select)) || null;   // under a folded module) before one folded away
      this.sel = this.selAnchor = s && this.rowInView(s); this.selRun = new Set(); }
    if (st.from != null && st.to != null && isFinite(st.from) && isFinite(st.to)) { this.span = Math.min(Math.max(st.to - st.from, this.minSpan), M.t1 - M.t0);
      this.t0 = this.clamp(st.from); }
    if (st.cursor != null && isFinite(st.cursor)) this.cursor = Math.min(Math.max(st.cursor, M.t0), M.t1);
    if (st.cursor2 !== undefined) this.cursor2 = st.cursor2 != null && isFinite(st.cursor2) ? Math.min(Math.max(st.cursor2, M.t0), M.t1) : null;
    if (st.range !== undefined) {
      const g = st.range, row = g && g.signal ? (seen(g.signal) && this.sigByPath(g.signal)) || null : null;
      const cl = x => Math.min(Math.max(x, M.t0), M.t1), a = g && cl(Math.min(g.from, g.to)), b = g && cl(Math.max(g.from, g.to));
      if (g && isFinite(g.from) && isFinite(g.to) && b > a) { this.range = [a, b]; this.rangeRow = row; this.rangeKey = null; }
      else this.range = this.rangeRow = null;   // none, or outside these waves: never one the wrong way round
    }
    if (st.edge !== undefined) { this.setEdgeKind((st.edge && st.edge.kind) || 'any'); if (this.evEl) this.evEl.value = (st.edge && st.edge.value) || ''; }
    if (st.find !== undefined && this.qEl) this.qEl.value = st.find || '';
    this.allRows(); this.onlyFix();   // a selection the layers left out goes (Hide, Only, the FSMs, bits, a gone group or copy)
    this.find(st.find !== undefined ? st.find || '' : this.q || '');   // draws; with Open the folding above is the one from before the search
    this.settingsChanged();
    return [...miss];
  }
  // Save: the state as <title>.view.json (a download); Load…: a file of it (a File, or its text), picked where the browser gives a
  // handle (its folder comes back by the picker's id, the file for Reload), else through the file input (the VS Code tab: on the host)
  saveState(name) {
    const st = this.state(), a = document.createElement('a');
    a.download = name || (String(st.title || 'waves').replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '') || 'waves') + '.view.json';
    a.href = URL.createObjectURL(new Blob([JSON.stringify(st, null, 1)], { type: 'application/json' }));
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    this.toast(`saved ${a.download}`); this.log('ok', `saved the view: ${a.download}`); return st;
  }
  async pickState() {
    if (!G.showOpenFilePicker) { this.sfile.click(); return; }
    try { const [h] = await G.showOpenFilePicker({ id: 'wavelens-state', types: [{ description: 'Saved state', accept: { 'application/json': ['.json'] } }] });
      await this.loadState(await h.getFile(), h); }
    catch (e) { if (e.name !== 'AbortError') { this.toast(e.message); this.logError(e, `cannot load: ${e.message}`); } }
  }
  // handle: what Reload reads again (a Promise of it: a dropped file's); none: the file as picked, while the browser still reads it.
  // o.fit: applied only when it fits these waves (stateFit; a state taken by itself, VS Code's last state on a new dump), else
  // kept for Reload and said
  async loadState(file, handle = null, o = {}) {
    try {
      const name = file.name || 'state', text = typeof file === 'string' ? file : await file.text(), j = jsonParse(text, name);
      if (j && j.wavelens === 'waves' && typeof file !== 'string') {   // a piece of waves: waves of its own, not a view of these
        // a host (VS Code): the tab's waves are its dump's — the piece opens in a tab of its own (its path known), else said
        if (this.runsHost()) { const h = handle && handle.then ? await handle.catch(() => null) : handle, p = h && h.path;
          if (p && G.WAVELENS_OPEN) { G.WAVELENS_OPEN(p); this.toast(`${name}: a piece of waves, opened in a tab of its own`); }
          else this.toast(`${name}: a piece of waves — Open in WaveLens opens it in a tab of its own`);
          return null; }
        if (handle && handle.then) handle = await handle.catch(() => null);
        const v = await this.openDump(file, handle);   // r: the piece read again (its view with it)
        if (v) v.keepState(handle || { name, getFile: async () => file });
        return v;
      }
      const fit = o.fit && j && j.wavelens === 'state' && this.stateFit(j);
      if (fit && !fit.ok) {
        if (handle && handle.then) handle = await handle.catch(() => null);
        if (typeof file !== 'string') this.keepState(handle || { name, getFile: async () => file });
        const m = `${name}: of other waves (${fit.found} of the ${fit.named} signals and modules it names are here): not applied · r applies it`;
        this.toast(m); this.log('warning', m, { items: fit.miss.slice(0, 50) }); return null;
      }
      const miss = await this.setState(j), out = this.marksOutside();
      this.undoTick();   // the load is one step to undo
      if (handle && handle.then) handle = await handle.catch(() => null);
      if (typeof file !== 'string') this.keepState(handle || { name, getFile: async () => file });
      this.toast((`${name} ` +
          `loaded${miss.length ? ` · not in these waves: ${miss.length} (${miss.slice(0, 3).join(', ')}${miss.length > 3 ? ', …' : ''})` : ''}` +
          `${out ? ` · ${out}` : ''}`));
      this.log(miss.length || out ? 'warning' : 'ok', `${name} loaded${miss.length ? `: ${miss.length} not in these waves, left out` : ''}` +
        `${out ? `; ${out}` : ''}`, { items: miss });
      return miss;
    } catch (e) { const m = e.json ? e.message : `${file.name || 'state'}: ${e.message}`;
      this.toast(m); this.logError(e, `cannot load: ${m}`); return null; }
  }
  // the marks past these waves' ends: kept (other waves may have them), not drawn, said by what brought them (a state of a longer
  // run loaded on a shorter one, review 2026-11-22 B-15) -> '' none
  marksOutside() {
    const { t0, t1 } = this.M, off = t => isFinite(t) && (t < t0 || t > t1), n = (k, c) => (c ? [`${c} ${k}${c === 1 ? '' : 's'}`] : []);
    const bm = this.bms.filter(b => off(b.t)).length, mk = this.umarks.filter(m => off(m.t)).length;
    const sp = this.spans.filter(s => (s.from > t1 || s.to < t0)).length, parts = [...n('bookmark', bm), ...n('marker', mk), ...n('span', sp)];
    return parts.length ? `${parts.join(', ')} outside these waves (${this.when(t0)} … ${this.when(t1)}): kept, not shown` : '';
  }
  // the last state loaded, for Reload (r): on the viewer's element, so a dump read after it keeps it; a browser's handle in its
  // database too, for the next page (no more than a button until a click lets it read)
  keepState(h) {
    this.root.wlState = h; this.stateShow();
    if (G.FileSystemHandle && h instanceof G.FileSystemHandle) stateDb('readwrite', s => s.put(h, 'last')).catch(() => { /* not kept */ });
  }
  stateShow() { const h = this.root.wlState, b = this.stateBtn; if (!b) return; b.hidden = !h; if (h) b.title = `Read ${h.path || h.name} again (r)`; }
  async reloadState(o = {}) {
    const h = this.root.wlState; if (!h) { this.toast('r: no state loaded yet: Load… first'); return null; }
    try {
      const can = { mode: 'read' };   // (a handle of an earlier page asks, on the click that came here)
      if (h.queryPermission && await h.queryPermission(can) !== 'granted' && await h.requestPermission(can) !== 'granted') throw new Error('not allowed');
      return await this.loadState(await h.getFile(), h, o);
    } catch (e) { const m = `cannot read ${h.name} again (pick it with Load…): ${e.message}`; this.toast(m); this.logError(e, m); return null; }
  }
  // whether a state fits these waves: the signals, modules and groups it names (its selection, rows hidden, paint, radix, bits, your
  // groups, copies, folding, highlight, marks, Only, FSMs) found here -> {named, found, miss, ok}: ok when it names none, or at least
  // STATE_FIT of them are here and, with an Only, one of its modules (an Only of none: no row left)
  stateFit(st) {
    const C = (st && st.config) || {}, named = new Set(), list = x => (Array.isArray(x) ? x : []), keys = x => Object.keys(x && typeof x === 'object' ? x : {});
    const add = p => { if (typeof p === 'string' && p && !p.includes('*')) named.add(p.replace(/#\d+$/, '')); };
    add(st.select); list(st.hidden).forEach(add); list(st.bits).forEach(add); list(st.dups).forEach(add);
    for (const k of ['paint', 'radix', 'analog']) keys(st[k]).forEach(add);
    list(st.groups).forEach(g => list(g && g.signals).forEach(add));
    for (const k of ['bookmarks', 'markers']) list(st[k]).forEach(b => { if (b && typeof b === 'object') { add(b.signal); add(b.dsignal); } });
    if (Array.isArray(C.fold)) C.fold.forEach(add);
    if (C.highlight != null) prefixes(C.highlight).forEach(add);
    list(st.fsm && st.fsm.signals).forEach(add);
    const M = this.M, paths = new Set([...M.rows.map(r => r.full), ...Object.values(M.groups).map(g => g.path)]);
    const miss = [...named].filter(p => !paths.has(p) && !this.sigByPath(p));
    const mods = list(st.only && st.only.modules).map(String), gone = mods.filter(p => !this.scopeOf(p));
    // the plugins' parts (sva.js: the assertions bound, by their modules): {named, miss}
    const plug = this.extraState.filter(x => x.fit && st[x.key] !== undefined).map(x => plugSafe(x.fit, this, `the state's ${x.key}`, null, st[x.key]))
      .filter(r => r && r.named >= 0 && Array.isArray(r.miss));
    const n = named.size + mods.length + plug.reduce((t, r) => t + r.named, 0), out = [...miss, ...gone, ...plug.flatMap(r => r.miss)];
    return { named: n, found: n - out.length, miss: out, ok: !n || (n - out.length >= n * STATE_FIT && !(mods.length && gone.length === mods.length)) };
  }
  // ⚙ File ▾ Forget the kept view…: what this browser (VS Code: the workspace) keeps of this viewer's view goes — the rows, the
  // paint, the bookmarks and markers, the look, the page's edits applied, the assertions and expressions bound (the keys
  // wavelens.<part>:<storeId>; the bar's tools shown and folded stay, a bar setting) — and the last state (Reload's); the waves
  // are built again as they came. The page hears it (wavelens:forget: VS Code forgets the last state of the workspace)
  async forgetView() {
    const id = this.storeId, own = k => k && k.startsWith('wavelens.') && k.slice(k.indexOf(':') + 1) === id, gone = [];
    const bar = Object.fromEntries(['toolsHidden', 'toolsFolded'].filter(k => k in this.local).map(k => [k, this.local[k]]));
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) { const k = localStorage.key(i); if (own(k)) gone.push(k); }
      for (const k of gone) localStorage.removeItem(k);
      if (Object.keys(bar).length) localStorage.setItem(this.lookKey, JSON.stringify(bar));
    } catch (e) { /* no storage */ }
    this.root.wlState = null;
    if (G.indexedDB) await stateDb('readwrite', s => s.delete('last')).catch(() => { /* none kept */ });
    this.root.dispatchEvent(new CustomEvent('wavelens:forget', { bubbles: true, detail: { keys: gone } }));
    const root = this.root, opts = this.opts, doc = this.doc, panelBox = this.panelBox;
    opts.modsAgain = this.modsKeep();   // the Modules panel as it was (B-14; taken once by the new viewer)
    if (this.runsP) this.runsP.close(true);
    this.destroy(); root.innerHTML = '';
    const v = new WaveView(root, doc, opts); v.panelBox = panelBox;
    const m = `the kept view forgotten (${gone.length} part${gone.length === 1 ? '' : 's'}) and the last state: the waves as they came`;
    v.toast(m); v.log('ok', m, { items: gone }); return v;
  }
  // the colour a row is drawn in here: your paint, its own colour, its group's (groupColors); the model is not changed
  strokeOf(r) { return (r.type === 'sig' && this.painted.get(r.full)) || r.stroke || (this.groupStroke && this.groupStroke.get(r.orig || r)) || undefined; }

  /* ---------------- the plugin API (wavelens/sva.js uses only this, the rows of view.extraRows and the events) ---------------- */
  // Open… a dump: picked (with a handle where the browser keeps one: ⟳ reads the file again), a File, or a dropped one
  // (handle: a Promise of its handle) -> this viewer's waves replaced (a new viewer on the same element: the plugins
  // take it as any other); keep: the view of these waves stays (⟳; {runs: id}: a run's waves, A that run — runsShow)
  async openDump(file, handle = null, keep = false) {
    // a dump made lazy here (its walk, its FST reader): given back on every way out but the one that shows it (made.taken);
    // the one this element shows now goes on until the new view replaces it (a refused Open… leaves it as it was)
    let made = null;
    if (!VIEWS.has(this) && this.root.waveView && this.root.waveView !== this) return this.root.waveView.openDump(file, handle, keep);   // replaced meanwhile
    try {
      if (!file && G.showOpenFilePicker) { const [h] = await G.showOpenFilePicker({ id: 'wavelens-dump',
        types: [{ description: 'VCD or FST dump, WaveLens waves', accept: { 'text/plain': ['.vcd'], 'application/octet-stream': ['.fst'],
          'application/json': ['.json'] } }] });
        handle = h; file = await h.getFile(); }
      else if (!file) { this.dfile.click(); return this; }
      const gen = this.root.wlOpen = (this.root.wlOpen || 0) + 1;   // the latest Open… on this element wins, whichever reads first
      if (handle && handle.then) handle = await handle.catch(() => null);
      this.toast(`reading ${file.name}…`);
      // a File is read in pieces (a big dump is never all in memory: only the signals within dumpBudget are); something else
      // that has a text() (a plugin's, a test's) as its text
      const pieces = typeof file.stream === 'function' && typeof file.slice === 'function', text = pieces ? null : await file.text();
      const head = pieces ? await file.slice(0, 64).text() : text.slice(0, 64);   // an FST named so but given as VCD text (VS Code converts it): read
      if (gen !== this.root.wlOpen) { this.log('info', `${file.name}: replaced by a later Open…`, { quiet: true }); return this; }
      if (!VIEWS.has(this)) return this.root.waveView && this.root.waveView !== this ? this.root.waveView.openDump(file, handle, keep) : this;   // Sources…
      let r, piece = null, orig = null; const t0 = performance.now();
      // an FST: read as it is needed by the FST reader of sva vcd as WebAssembly (big.js, wavelens/fst.wasm.js on the page)
      if (/\.fst$/i.test(file.name) && !/^\s*\$/.test(head) && !file.wlLazy) {
        if (!G.WAVELENS_FST_WASM || !pieces) { const m = 'an FST is binary: open it in wavelens/viewer.html (it reads FST), or sva vcd x.fst --out ' +
          'x.vcd (or fst2vcd), or make html WAVES=x.fst';
          this.toast(m); this.log('warning', `${file.name}: not read: ${m}`); return this; }
        try { orig = file; file = await bigFst(file); made = dumpSource(file, handle, orig); }
        catch (e) { this.toast(`${orig.name}: ${e.message}`); this.log('error', `${orig.name}: not read: ${e.message}`); return this; }
        if (gen !== this.root.wlOpen) return this;
      }
      // a piece of waves saved here (Save as WaveLens: x.wavelens.json): its WaveJSON as it is, its view (state) after
      if (/^\s*\{/.test(head)) {
        let doc; try { doc = JSON.parse(pieces ? await file.text() : text); } catch (e) { doc = null; }
        if (!doc || doc.wavelens !== 'waves' || !Array.isArray(doc.signal)) {
          const m = `${file.name}: not waves of WaveLens (Save as WaveLens: x.wavelens.json); a saved view: Load…`;
          this.toast(m); this.log('warning', m); return this; }
        piece = doc.state && typeof doc.state === 'object' ? doc.state : null; delete doc.state;
        const n = vcdSignals(doc.signal).length;
        r = { doc, shown: n, total: n, log: [], info: { t0: doc.time && doc.time.t0, t1: doc.time && doc.time.t1, date: null, timescale: '',
          scopes: new Set(vcdSignals(doc.signal).map(x => String(x.path || x.name).split('.').slice(0, -1).join('.'))).size } };
      } else {
        // a large VCD opened here (lazyOpen MB or more): read as it is needed, by the page itself (big.js), as the VS Code tab
        // reads one through the sva CLI; the one before on this element stops its walk when these waves replace it
        if (pieces && !file.wlLazy && bigOpen(this.S.lazyOpen, file.size)) {
          try { orig = file; file = await bigVcd(file); made = dumpSource(file, handle, orig); }
          catch (e) {
            if (e.notVcd) { const m = `${file.name}: ${e.message}`; this.toast(m); this.log('error', m); return this; }
            this.log('warning', `${file.name}: read whole, not as it is needed: ${e.message}`); }
          if (gen !== this.root.wlOpen) return this;
        }
        // a large dump given lazy (the VS Code tab, big.js): its header, every signal read later through file.wlLoad (need, lazyAsk)
        try { const o = { name: file.name, budget: this.S.dumpBudget, lazy: !!file.wlLazy }; r = pieces ? await vcdToWaveFile(file, o) : vcdToWave(text, o); }
        catch (e) { this.dumpSaid(file.name, { error: e.message, line: e.line }); throw e; }
      }
      if (gen !== this.root.wlOpen || !VIEWS.has(this)) return this;
      const far = timeTooFar(r.info.t0 ?? 0, r.info.t1 ?? 0);   // (before these waves go: the view stays as it was)
      if (far) { this.toast(`${file.name}: ${far}`); this.log('error', `${file.name}: not shown: ${far}`); return this; }
      const said = [], why = new Map(), nsv = svApply(r.doc, this.opts.sv, said, why);   // the sources' labels (Sources…, the VS Code tab's wavelens.sources)
      const run = this.opts.sv && this.opts.sv.paths ? svFingerprint(this.opts.sv, r.info.date, svScopes(r.doc)).concat(svMissSaid(this.opts.sv, r.doc)) :
        [];   // the types of this run? what of them the dump has not got
      const from = this.opts.sv && this.opts.sv.paths ? 'the types file' : 'the SystemVerilog sources';
      if (nsv) r.log.push({ level: 'info', text: `labels or fields from ${from} for ${nsv} signal${nsv === 1 ? '' : 's'}` });
      const ni = [...why.values()].filter(x => x.int).length; if (ni) r.log.push({ level: 'info', text: svIntSaid(ni) });
      for (const n of ((this.opts.sv && this.opts.sv.notes) || []).concat(said, run)) r.log.push({ level: 'warning', text: 'types: ' + n });
      if (!r.shown) { this.toast(`${file.name}: no signals`); this.dumpSaid(file.name, { error: 'no signals', log: r.log, info: r.info });
        this.log('error', `${file.name}: no signals`, { items: r.log.map(logLine) }); return this; }
      // a second dump compared (read here, not a saved result) is read again too, and shown as it was
      const cmpAgain = keep && this.cmp && !this.cmp.result && this.cmpSrc ? { ...this.cmpSrc, run: this.cmpRun } : null;
      // a compare that is not picked again over the new waves (a result given whole: a saved view's, a tool's): its going said (B-02)
      const cmpGone = keep && this.cmp && !cmpAgain && this.runCur == null && !this.cmpRedo() ? this.cmp.name : null;
      this.runsTo = keep && typeof keep === 'object' ? keep.runs : undefined;   // a run shown (runsShow): the A asked, with this open
      const src = made || dumpSource(file, handle, orig);   // (a lazy File given made elsewhere: the VS Code tab, a window)
      const st = keep ? this.runsKeep() : null, root = this.root, opts = Object.assign({}, this.opts,
        { title: file.name, dumpSrc: src, dumpDate: r.info.date, svWhy: why, svRun: run,
          loadCodes: src.load,
          modsAgain: keep && !this.modsAsSet ? this.modsKeep() : null,
          evalSva: src.eval }),
        panel = keep && this.fsmPanelOf(), runs = keep && this.runsOf();
      this.runsTo = undefined;
      if (this.runsP) this.runsP.close(true);   // its listeners go with it (the root is emptied)
      if (keep) this.undoTick();   // what was done last, on the history that goes on
      // the walk and the FST reader of the waves before go (unless these waves are theirs: dumpSame), these waves' go with
      // the viewer (opts.dumpSrc; a window of them takes the File and the walk's notes: detach.js)
      if (made) made.taken = true;
      if (this.opts.dumpSrc && this.opts.dumpSrc.release && !dumpSame(this.opts.dumpSrc, src)) this.opts.dumpSrc.release();
      this.destroy(); root.innerHTML = '';
      const v = new WaveView(root, r.doc, opts); v.panelBox = this.panelBox;   // the panels open where they were
      if (st) { await v.ready;   // its own undo base first (the page's edits), then the state kept, then the history of before: ctrl+Z
        delete st.title; delete st.modules;   // (the panel: modsAgain, with its opened modules and picked; or as now set: modsAsSet)
        if (cmpAgain) { delete st.compare; delete st.compareShow; } v.runsMiss = await v.setState(st); v.undoTake(this); }
      else if (piece) {
        try { await v.setState(Object.assign({}, piece, { wavelens: 'state' })); } catch (e) { v.logError(e, `${file.name}: its view: ${e.message}`); } }
      if (cmpAgain) v.comparePick({ file: cmpAgain.file, name: cmpAgain.name, show: cmpAgain.run });   // B picked again: Compare compares it (as shown)
      v.fsmPanelAgain(panel);   // the FSM panel stays open (⟳)
      await v.runsAgain(runs);   // the Runs panel too, and the run compared is picked again over the new waves
      if (cmpGone) v.runsNote = `${v.runsNote ? v.runsNote + ' · ' : ''}the compare with ${cmpGone} dropped: it was of the waves before (Compare… again)`;
      const bad = r.log.filter(x => x.level !== 'info').length;
      v.toast((file.wlLazy ? `${file.name}: ${r.total} signals in ${r.info.scopes} modules, read as you open them` : `${file.name}: ${r.shown} of ${r.total} ` +
          `signals${r.shown < r.total ? ` (dumpBudget ${this.S.dumpBudget} changes: the levels nearest the top)` : ''}`) +
          (bad ? ` · ${bad} warning${bad === 1 ? '' : 's'} (the browser's console)` : '') + (v.runsNote ? ` · ${v.runsNote}` : ''));
      v.dumpLog = r.log;
      if (src.big) bigWatch(v, src.big);
      const ms = Math.round(performance.now() - t0), notes = r.log.filter(x => x.level !== 'info');
      v.log('ok', (file.wlLazy ? `${file.name}: ${r.total} signals in ${r.info.scopes} modules (read as you open them)` : `${file.name}: ${r.shown} of ` +
        `${r.total} signals`) + `${r.info.timescale ? ', ' + r.info.timescale : ''} · ${ms} ms`,
        { items: r.log.filter(x => x.level === 'info').map(logLine) });
      if (notes.length) v.log(notes.some(x => x.level === 'error') ? 'error' : 'warning',
        `${file.name}: ${notes.length} warning${notes.length === 1 ? '' : 's'}`, { items: notes.map(logLine), what: 'what the reader noticed' });
      for (const x of r.log) (x.level === 'info' ? console.info : console.warn)(`${file.name}${x.line ? ':' + x.line : ''}: ${x.level}: ${x.text}`);
      root.dispatchEvent(new CustomEvent('wavelens:dump', { detail: { name: file.name, shown: r.shown, total: r.total, log: r.log, info: r.info } }));
      return v;
    } catch (e) { if (e && e.name !== 'AbortError') { const m = dumpErr(e, file); this.toast('cannot open: ' + m);
      this.logError(e, `cannot open ${(file && file.name) || 'the dump'}${e.line ? ` (line ${e.line})` : ''}: ${m}`); } return this; }
    finally { if (made && !made.taken) made.release(); }
  }
  // SystemVerilog sources (Files or texts: Sources… in the bar, the VS Code tab's wavelens.sources): the names of their enums
  // and the fields of their packed structs onto the signals that have none (by name, svApply), kept in opts.sv for the next
  // read; the waves built again from their WaveJSON with the view kept -> the viewer (a new one when anything changed)
  // Two sets: the ones picked here ('manual') and the VS Code workspace's ('workspace', useSources before each read); the
  // picked win a name. Labels a set put there and no longer has go away; the dump's own tables stay.
  useSources(sv, from = 'manual') {
    const any = sv && (Object.keys(sv.enums).length || Object.keys(sv.fields).length || sv.notes.length || sv.paths);   // notes alone go to the log too
    this.opts.svFrom = Object.assign({}, this.opts.svFrom, { [from]: any ? sv : null });
    this.opts.sv = svMerge(this.opts.svFrom.workspace, this.opts.svFrom.manual) || null;
    return this;
  }
  // A types file among them (x.types.json of tools/questa/wavelens_types.tcl or svtypes.py verilator: a File named .json, or a
  // text that is JSON) gives the signals their types by path instead (svTypes): the names of the sources are not used then.
  async setSources(files, quiet = false) {
    files = [...(files || [])];
    const texts = await Promise.all(files.map(f => (typeof f === 'string' ? f : f.text())));
    const isTypes = (f, t) => (typeof f === 'string' ? /^\s*\{/.test(t) : /\.json$/i.test(f.name));
    let ty = null;
    try { for (let i = 0; i < files.length; i++) if (isTypes(files[i], texts[i])) ty = svMerge(ty, svTypes(texts[i], files[i].name || 'types file')); }
    catch (e) { this.toast(e.message); this.logError(e); return this; }
    const rest = texts.filter((t, i) => !isTypes(files[i], t)), np = ty ? Object.keys(ty.paths).length : 0;
    if (ty && rest.length) ty.notes.push(`${rest.length} SystemVerilog source${rest.length === 1 ? '' : 's'} not read: the types file names ` +
      'the signals by path');
    const sv = ty || svTables(rest);
    const ne = Object.keys(sv.enums).length, nf = Object.keys(sv.fields).length;
    this.useSources(sv, 'manual');
    for (const x of sv.notes) console.warn('wavelens: sources: ' + x);
    const names = files.map(f => f.name || (typeof f === 'string' ? 'a text' : '?')).join(', ');
    this.log('ok', ty ? `${names}: ${np} typed paths (${(ty.producer || {}).tool || 'types file'})` :
      `${names}: ${ne} enum and ${nf} struct types (typedef) in ${sv.files} file${sv.files === 1 ? '' : 's'}`);
    if (sv.notes.length) this.log('warning', `${sv.notes.length} note${sv.notes.length === 1 ? '' : 's'} of the ${ty ? 'types' : 'sources'}: not used`,
      { items: sv.notes, what: 'the list' });
    let said = sv.notes.length ? ` · ${sv.notes.length} not used (the console): ${sv.notes[0]}` : '';
    if (!ne && !nf && !np && !quiet) this.toast((sv.notes.length ? 'no labels from these files' : 'no "typedef enum" or "typedef struct packed" in ' +
      `${texts.length} file${texts.length === 1 ? '' : 's'}`) + said);
    const log = [], why = new Map(), before = JSON.stringify(this.M.src.signal), doc = structuredClone(this.M.src), n = svApply(doc, this.opts.sv, log, why);
    const run = ty ? svFingerprint(this.opts.sv, this.opts.dumpDate, svScopes(doc)).concat(this.opts.dumpSrc ? svMissSaid(this.opts.sv, doc) : []) :
      [];   // the types of the run of the dump? what of them a dump opened here has not got
    Object.assign(this.opts, { svWhy: why, svRun: run });
    for (const x of log.concat(run)) console.warn('wavelens: types: ' + x);
    const left = log.filter(x => x.endsWith('left as it is')), ni = [...why.values()].filter(x => x.int).length;
    if (left.length) this.log('warning', `${left.length} signal${left.length === 1 ? '' : 's'} left as ${left.length === 1 ? 'it is' : 'they are'}: ` +
      'another width in the dump', { items: left, what: 'the list' });
    if (ni) this.log('info', svIntSaid(ni));
    for (const x of log.filter(x => !x.endsWith('left as it is'))) this.log('warning', 'types: ' + x);
    for (const x of run) this.log('warning', 'types: ' + x);
    if (run.length && !quiet) said += ` · ${run[0]}`;
    const what = ty ? `${np} typed paths (${(ty.producer || {}).tool || 'types file'})` : `${ne} enum-typed and ${nf} struct-typed names in ${sv.files} files`;
    if (JSON.stringify(doc.signal) === before) { this.log('info', `${what}: no signal of these ${np ? 'paths' : 'names'} without labels`);
      if (!quiet && (ne || nf || np)) this.toast(`${what}: no signal of these ${np ? 'paths' : 'names'} without labels${log.length ? ' · ' + log[0] : said}`);
      return this; }
    const st = this.state(), root = this.root, opts = this.opts, panel = this.fsmPanelOf();
    opts.modsAgain = this.modsKeep();   // (taken once by the new viewer)
    this.destroy(); root.innerHTML = '';
    delete st.modules;   // (the panel: modsAgain, with its opened modules and picked)
    const v = new WaveView(root, doc, opts); v.panelBox = this.panelBox; delete st.title; await v.ready; await v.setState(st); v.undoTake(this);
    v.fsmPanelAgain(panel);   // the FSM panel: its new FSMs
    v.toast(`${what}: labels or fields for ${n} signal${n === 1 ? '' : 's'}${said}`); v.log('ok', `labels or fields for ${n} signal${n === 1 ? '' : 's'}`);
    return v;
  }
  // a dump that could not be read: the page hears why (wavelens:dumperror {name, error, line, log}: the VS Code tab's log)
  dumpSaid(name, d) {
    this.root.dispatchEvent(new CustomEvent('wavelens:dumperror', { detail: Object.assign({ name }, d) })); }
  // ⟳: the dump again from the disk (its handle; else the file as picked, if the browser still reads it), the view kept
  async reloadDump() {
    const d = this.opts.dumpSrc; if (!d) { this.toast('R: no dump read here: Open… first'); return this; }
    try { const f = d.handle ? await d.handle.getFile() : d.file; return this.openDump(f, d.handle, true); }
    catch (e) { const gone = /NotReadable|NotFound|NotAllowed/.test(e.name || '');   // the browser's own text says nothing of what to do
      this.toast('cannot read it again: ' + (gone ? 'the file changed since it was picked, or was moved: pick it again with Open…' : e.message)); return this; }
  }
  // ⟳ (R): everything read from a file again, from where it was last read, whether it changed or not: the dump (the view kept)
  // and then the plugins' files (sva.js: every assertion file with a source here, edits of the page replaced) -> the viewer
  reloadShow() { if (this.reloadBtn) this.reloadBtn.hidden = !this.opts.dumpSrc && !this.extraReload.some(x => plugSafe(x.has, this, 'a reload', null)); }
  async reloadAll() {
    const dump = this.opts.dumpSrc, more = () => v.extraReload.filter(x => plugSafe(x.has, v, `the reload of ${x.key}`, null));
    let v = this;
    if (!dump && !more().length) { this.toast('R: no dump or assertion file read here: Open… a dump, or Load assertions…'); return this; }
    const said = [];
    if (dump) {
      const name = this.M.title || 'the dump';
      await this.reloadDump();
      v = this.root.waveView || this;
      if (v !== this || !VIEWS.has(this)) said.push(`${name} read again`);
      else { const t = this.root.querySelector('.bar .toast'); said.push(t ? t.textContent : `${name} not read`); }   // why it was not
    }
    const files = more(); if (!files.length) return v;   // the dump alone: its own toast (its signals, what it noticed) stays
    for (const x of files) {
      try { const s = await x.run(); if (s) said.push(s); }
      catch (e) { said.push(`${x.key}: ${e.message}`); v.logError(e, `⟳ ${x.key}: ${e.message}`); }
    }
    v.toast(said.join(' · ')); v.log('ok', `⟳ ${said.join(' · ')}`);
    return v;
  }
  // a tool group of the bar by its label ("go to", "assertions" …), made at the end of its line when missing (TOOL_LINES;
  // another label: a line of its own at the end); content: HTML or an element, appended to the group; -> the group's element
  addTool(group, content) {
    const tools = this.root.querySelector('.bar .tools');
    let g = [...tools.querySelectorAll('.tg')].find(t => t.dataset.tg === group);
    if (!g) {
      // its place: the line and the place of the arrangement (toolLayout), else of TOOL_LINES (the expression after the find, the
      // assertions after it, whichever plugin came first; a group of its own kind: a line at the end) — T-04
      const [line, before] = this.toolSlot(group);
      g = document.createElement('span'); g.className = 'tg'; g.dataset.tg = group; g.innerHTML = `<span class="tl">${esc(group)}</span>`;
      line.insertBefore(g, before);
      this.layoutShow();   // left out when toolsHidden names it
    }
    const mx = g.querySelector(':scope > .mx');   // (its ⋯ stays last)
    if (typeof content === 'string') (mx ? mx.insertAdjacentHTML('beforebegin', content) : g.insertAdjacentHTML('beforeend', content));
    else if (content) g.insertBefore(content, mx);
    if (content) this.layoutShow();   // its ⋯, the headers of its menus
    return g;
  }
  addPanel(el) { this.root.querySelector('.bar').after(el); return el; }   // a panel under the bar (sva.js: the assertions)
  // the row of an element of the names column (an event's target) or at a y of the layout (the waves), else null
  rowAt(x) {
    if (typeof x === 'number') { const o = (this.lay || []).find(o => x >= o.y && x < o.y + o.h); return o ? o.row : null; }
    const el = x && x.closest && x.closest('.row[data-r]'); return el && el.closest('.names') === this.namesEl ? this.vis[+el.dataset.r] || null : null;
  }
  rowEl(r) { return (this.rowElOf && this.rowElOf.get(r)) || null; }   // its name row (as the names column was built last)
  // a class of a row's name (kept while the names column is built again: folding, sorting); on false: removed
  rowClass(r, cls, on = true) {
    const set = this.rowMarks.get(r) || new Set(); if (on) set.add(cls); else set.delete(cls);
    if (set.size) this.rowMarks.set(r, set); else this.rowMarks.delete(r);
    const el = this.rowEl(r); if (el) el.classList.toggle(cls, on);
    return this;
  }
  // the tooltip of a row's name instead of its own (null: its own again)
  rowTitle(r, title) {
    if (title == null) this.rowTitles.delete(r); else this.rowTitles.set(r, title);
    const el = this.rowEl(r); if (el) el.title = title ?? (r.type === 'group' ? r.title || r.path : '');
    return this;
  }
  // an event listener on a part of the viewer: 'names' (the names column), 'waves' (the canvas), 'bar', 'lists'
  listen(part, type, fn, o) { ({ names: this.namesEl, waves: this.canvas, bar: this.root.querySelector('.bar'),
    lists: this.notesEl })[part].addEventListener(type, fn, o); return this; }
  // a key on the waves (without ctrl / alt / meta) and its line in the hint ("f F next / previous failure")
  // the cursor to time t and the window to show it: `left` puts the window's start there, `center` the time in the
  // middle, else the window moves only when t is outside it; "l" goes back to the window before (plugins: ]t ]f …)
  moveTo(t, { left = null, center = false, cursor = true } = {}) {
    this.markView();
    if (left != null) { this.t0 = this.clamp(left); if (this.warpSync() && (t < this.t0 || t > this.t0 + this.span)) this.center(t); }   // t in sight
    else if (center || t < this.t0 || t > this.t0 + this.span) this.center(t);
    if (cursor) this.cursor = Math.min(Math.max(t, this.M.t0), this.M.t1);
    this.draw(); return this;
  }
  // fold (on) or open a group by its id; quiet: no render (a plugin building its rows). A plugin's group folded while a search
  // holds the folding from before it (foldSaved) is folded there too: the search's end (and state()) keep it folded, as on a page
  // whose plugin came before the search (a page's edits with a find, opened: review 2026-11-05 B-19)
  fold(id, on, quiet = false) {
    if (on) this.collapsed.add(id); else this.collapsed.delete(id);
    if (on && quiet && this.foldSaved) this.foldSaved.add(id);
    if (!quiet) { this.foldTouched = true; this.renderNames(); this.draw(); }
    return this;
  }
  addKey(key, fn, help) { this.keys[key] = fn; if (help) { this.hints.push(help); this.keyHelp = (this.keyHelp || []).concat([help]); } return this; }
  // ? : the keys and the mouse in a box over the viewer (Esc, ? or a click outside closes it)
  help(on = !this.helpEl) {
    const inside = this.helpEl && this.helpEl.contains(document.activeElement);   // its ✕: the keys back on the waves
    if (this.helpEl) { this.helpEl.remove(); this.helpEl = null; document.removeEventListener('pointerdown', this.offHelp, true); }
    if (!on) { if (inside) this.refocus(); return this; }
    const kb = ks => ks.map(x => `<kbd>${esc(x)}</kbd>`).join(' ');
    const plug = (this.keyHelp || []).map(h => { const m = h.match(/^((?:\S{1,3}\s+)+?)([a-z(].*)$/); return m ? [m[1].trim().split(/\s+/), m[2]] : [[], h]; });
    const km = this.keymap(), gone = new Set(Object.keys(km));   // your keys: the viewer's rows of them left out, yours with what they do
    const mine = Object.entries(km).map(([k, t]) => [[k], t == null ? 'none (taken away)' : `${this.keyCaption(t) || 'as ' + t} (${t})`]);
    const sec = ([title, rows]) =>
      `<section><h4>${esc(title)}</h4><table>${rows.map(([k, t]) => `<tr><td>${kb(k)}</td><td>${esc(t)}</td></tr>`).join('')}</table></section>`;
    const el = this.helpEl = document.createElement('div'); el.className = 'wv-help'; el.setAttribute('role', 'dialog');
      el.setAttribute('aria-label', 'keys and mouse');
    el.innerHTML =
      (`<div class="hh"><b>Keys and mouse</b><span class="muted">on the waves (a click there gives them the keys); hover a button for what it ` +
        `does</span><button type="button" class="ic" aria-label="close">✕</button></div>`) +
      `<div class="hg">${HELP.map(([h, rows]) => [h, rows.map(([ks, t]) => [ks.filter(x => !gone.has(ctrlKey(x))), t]).filter(([ks]) => ks.length)])
        .concat(plug.length ? [['Plugins', plug]] : [], mine.length ? [['Your keys', mine]] : []).map(sec).join('')}</div>`;
    this.root.append(el);
    el.querySelector('button').addEventListener('click', () => this.help(false));
    el.addEventListener('keydown', e => { if (e.key === 'Escape' || e.key === '?') { e.preventDefault(); e.stopPropagation(); this.help(false);
      this.refocus(); } });
    this.offHelp = e => { if (!el.contains(e.target) && !e.target.closest('[data-act=help]')) this.help(false); };
    document.addEventListener('pointerdown', this.offHelp, { capture: true, signal: this.ac.signal });   // the click that opened it is on the ? button: ignored
    el.tabIndex = -1; el.focus({ preventScroll: true });
    return this;
  }
  renderHint() { const h = this.root.querySelector('.hint'); if (h) h.textContent = [this.hintBase, ...this.hints].join(' · '); }
  savePaint() {
    if (this.noSave) return;
    try { if (this.painted.size) localStorage.setItem(this.paintKey, JSON.stringify(Object.fromEntries(this.painted)));
      else localStorage.removeItem(this.paintKey); } catch (e) { /* private mode */ }
    if (this.unpaintBtn) this.unpaintBtn.hidden = !this.painted.size;
  }
  expandAll() { this.collapsed = new Set(); this.foldTouched = true; this.renderNames(); this.draw(); return this; }
  collapseAll() { this.collapsed = new Set(Object.keys(this.M.groups).map(Number)); this.foldTouched = true; this.renderNames(); this.draw(); return this; }
  select(row) { // the signal for edge search and bookmarks: a row, a full path / name, or null
    if (typeof row === 'string') row = this.M.rows.find(r => r.type === 'sig' && r.full === row) || this.M.rows.find(r => r.type === 'sig' && r.name === row);
    // hidden, left out by Only or folded away (draw would unselect it): not selected, the range not counted on it
    const out = row && (((this.onlyOn() || this.hiddenRows.size) && !this.shown(row)) || (row.anc || []).some(id => this.collapsed.has(id)));
    this.sel = this.selAnchor = row && row.type === 'sig' && row.tr && !out ? row : null; this.selRun = new Set(); this.rangeFollow(this.sel);
    this.renderNames(); this.draw();
    const el = this.namesEl.querySelector('.row.sel');
    if (el) el.scrollIntoView({ block: 'nearest' }); else if (this.sel) this.centerRow(this.sel);   // a large column: not among its rows yet
    return this;
  }
  // cursor to the next (dir 1) / previous (-1) edge of the selected signal, or of any shown signal; the view follows
  // the edge kind of ◀ ▶ / Tab (EDGE_KINDS); "value" shows the value field (focus: the field gets the keys)
  setEdgeKind(kind, focus = false) {
    if (!hasKey(EDGE_KINDS, kind)) return this;
    this.edgeKind = kind; if (this.edgeSel) this.edgeSel.value = kind;
    if (this.evEl) { this.evEl.hidden = kind !== 'value'; if (focus && kind === 'value') this.evEl.focus(); }
    return this;
  }
  // the cursor to the next (dir 1) / previous (-1) edge of the kind (a value: becomes it, X / Z: one appears) of the
  // selected signal, or of any shown signal (want: the value, else the field's); the view follows
  edge(dir, kind = this.edgeKind, want = null) {
    let best = null, at = null;
    const w = kind === 'value' ? (want != null ? parseWant(want) : parseWant(this.evEl && this.evEl.value)) : null;
    if (kind === 'value' && !w) { if (this.evEl) { this.evEl.hidden = false; this.bad(this.evEl); this.evEl.focus(); } return this; }
    let partly = null;   // a row of a large dump held in part: an edge only where it is held exactly (else: zoom in)
    for (const s of this.sel ? [this.sel] : this.vis.filter(r => r.type === 'sig' && r.tr)) {
      const t = findEdge(s, this.cursor, dir, kind, w, this.S.radix);
      if (t != null && partOf(s) && !exactIn(s, Math.min(t, this.cursor), Math.max(t, this.cursor))) { partly = partly || s; continue; }
      const p = partOf(s);   // none found in what is held: a detail window, or dense spans of the summary on that side
      if (t == null && p && (!p.whole || denseAt(p, dir > 0 ? this.cursor : -Infinity, dir > 0 ? Infinity : this.cursor))) { partly = partly || s; continue; }
      if (t != null && (best == null || (dir > 0 ? t < best : t > best))) { best = t; at = s; }
    }
    if (best == null && partly) { this.toast(`${partly.name} is read in part here (a large dump): zoom in to step through its edges`); return this; }
    if (best == null) { if (kind === 'value' ||
      kind === 'xz') this.toast(`no ${kind === 'xz' ? 'X / Z' : w.text} ${dir > 0 ? 'after' : 'before'} the cursor${this.sel ? ' on ' + this.sel.name : ''}`);
      return this; }
    if ((kind === 'value' || kind === 'xz') && !this.sel && at) this.toast(`${at.name} ${kind === 'xz' ? 'goes X / Z' : '= ' + w.text}`);
    this.cursor = best;
    if (best < this.t0 || best > this.t0 + this.span) this.center(best);
    this.draw(); return this;
  }
  // nearest edge of signal s within px pixels of t (the initial value is not an edge), else t
  snap(s, t, px = 6) {
    if (!s || !s.tr) return t;
    const tol = px / this.pxPerT(), i = lastLE(s.tr, t);
    const near = [i, i + 1].filter(k => k > 0 && k < s.tr.length && Math.abs(s.tr[k].t - t) <= tol).sort((a, b) =>
      Math.abs(s.tr[a].t - t) - Math.abs(s.tr[b].t - t))[0];
    return near != null ? s.tr[near].t : t;
  }
  bmAt(x, y) { const pos = this.bmGeo && this.bmGeo.pos; return pos && this.bms.find(b =>
    { const p = pos.get(b.n); return p && Math.hypot(p[0] - x, p[1] - y) <= 9; }); }
  // your marker whose text is at (x, y), the last drawn on top -> { m, x, y, w }; the page's own stay where the page puts them
  markAt(x, y) {
    const n = this.pageMarks.length, tags = (this.bmGeo && this.bmGeo.tags) || [];
    const o = tags.filter(g => g.i >= n && x >= g.x - 4 && x <= g.x + g.w + 2 && Math.abs(y - g.y) <= 7).pop();
    return o ? { ...o, m: this.umarks[o.i - n] } : null;
  }
  // the line a marker's text dragged to y goes on -> [signal, lift]: over a row its upper half, under it the lower, a lane
  // as it is, over the axis at the top of the rows; null: no line there (a module's row), it stays
  markPlace(y, lay) {
    if (y < (this.oy || 0) + this.hdrH) return [null, false];
    const k = lay.findIndex(o => y >= o.y && y < o.y + o.h), o = lay[k];
    if (o && o.row.type === 'sig') return [o.row.full, y < o.y + o.h / 2 ? true : 'below'];
    if (!o || o.row.type !== 'lane') return null;
    const id = o.row.ids[Math.floor((y - o.y) / this.S.laneHeight)], r = lay.slice(k + 1).find(q => q.row.type !== 'lane');
    if (String(id).startsWith('d:top')) return [null, false];
    if (typeof id !== 'string') return r && r.row.type === 'sig' ? [r.row.full, true] : null;   // an arrow's line: over the row after it
    return id.endsWith(':below') ? [id.slice(2, -6), 'below'] : [id.slice(2), true];
  }
  // the Δ between markers: its place is the line of a marker's text, up and down; along, its far end (the dot, end: true) goes to another marker
  deltaAt(x, y) {
    const on = ((this.bmGeo && this.bmGeo.dtags) || []).filter(g => x >= g.x0 - 8 && x <= g.x1 + 8 && Math.abs(y - g.y) <= 7);
    const dot = g => g.e != null && Math.abs(x - g.e) <= 8;
    const g = on.filter(dot).pop() || on.pop();   // at a marker two arrows meet: the one whose dot is there
    return g ? { ...g, end: dot(g) } : null;
  }
  onDot(x, y) { const g = this.deltaAt(x, y); return !!g && g.end && Math.abs(x - g.e) <= 5; }   // the dot sits on the marker's line: over its text
  moveDeltaEnd(d, x) {   // the marker nearest the pointer: the arrow snaps to it as you go
    const t = this.tOfX(x), o = this.umarks.filter(m => m !== d.m && !m.hidden).sort((p, q) => Math.abs(p.t - t) - Math.abs(q.t - t))[0];
    const at = this.deltaList().find(z => z.a === d.m);
    if (o && (!at || at.b !== o)) { d.m.dto = this.umarks.indexOf(o) + 1; this.draw(); }
  }
  moveDelta(d, y, lay) { const p = this.markPlace(y, lay); if (p) { d.m.dsignal = p[0]; d.m.dlift = p[1] === 'below' ? 'below' : null; } this.draw(); }
  deltaList() { return this.deltas ? deltaLevels(this.deltaCheck(markDeltas(this.umarks))) : []; }
  // each Δ with its cycles (cyc: rising edges of the cycles' clock, the band's or the one found; null: none) and its bound kept or
  // not (bad: below dmin or over dmax of the marker it starts from, which may be in cycles)
  deltaCheck(ds) {
    const cy = this.M.timed ? this.cycData(true) : null;
    return ds.map(d => { const cyc = cy ? this.cycles(cy.clk, d.a.t, d.b.t) : null, of = b => (typeof b === 'object' ? (this.M.timed ? cyc : d.dt) : d.dt);
      const lo = d.a.dmin, hi = d.a.dmax, bad = (lo != null && of(lo) != null && of(lo) < (typeof lo === 'object' ? lo.cycles : lo)) ||
        (hi != null && of(hi) != null && of(hi) > (typeof hi === 'object' ? hi.cycles : hi));
      const unchecked = this.M.timed && cyc == null && [lo, hi].some(b => b != null && typeof b === 'object');   // cycles with no clock
      return { ...d, cyc, bad: !!bad, unchecked }; });
  }
  // "120 ns · 12 cycles" (the cycles when their band is on); d: a Δ of deltaList, or a time alone
  deltaText(d) {
    const dt = typeof d === 'number' ? d : d.dt;
    if (!this.M.timed) return cycLen(dt);
    return fmtExact(dt) + (typeof d === 'object' && d.cyc != null && this.cycData() ? ` · ${d.cyc} cycle${d.cyc === 1 ? '' : 's'}` : '') +
      (typeof d === 'object' && d.unchecked ? ' · ? no clock' : '');   // a bound in cycles not checked: the page has no clock
  }
  // the bound a Δ leaves: "✗ > 150 ns", or ''
  deltaBound(d) {
    if (!d.bad) return '';
    const f = b => boundText(b, x => (this.M.timed ? fmtExact(x) : cycLen(x))), lo = d.a.dmin, hi = d.a.dmax;
    const val = b => (typeof b === 'object' ? (this.M.timed ? d.cyc : d.dt) : d.dt);
    return hi != null && val(hi) > (typeof hi === 'object' ? hi.cycles : hi) ? `✗ > ${f(hi)}` : `✗ < ${f(lo)}`;
  }
  // what takes a lane: the markers' texts, and the Δ between them
  laneMarks() { const ms = this.markers.filter(m => !m.hidden).concat(this.extraLanes.flatMap(f => plugSafe(f, this, 'a plugin\'s lanes', null) || [])
      .map(x => ({ signal: x.signal, row: x.row, lane: x.lane, lift: true })));
    return this.deltas ? ms.concat(this.deltaList().map(d => ({ delta: true, level: d.level, signal: d.a.dsignal,
      lift: d.a.dsignal ? d.a.dlift || true : false }))) : ms; }
  // what is on the line between the rows at y: Δ arrows (their markers), markers' texts, bookmarks, an arrow's label -> {id, ds, ms, bs, as, n} or null
  lineAt(y) {
    const o = (this.lay || []).find(o => y >= o.y && y < o.y + o.h); if (!o || o.row.type !== 'lane') return null;
    const id = o.row.ids[Math.floor((y - o.y) / this.S.laneHeight)], on = x => x.signal && x.lift && laneId(x) === id;
    const onTop = m => (m.signal ? on(m) : id === 'd:top');   // the markers with no signal: their texts on the first line of the Δ (M-18)
    const ds = this.deltaList().filter(d => (d.a.dsignal ? laneId({ signal: d.a.dsignal, lift: d.a.dlift || true }) : dTop(d.level)) === id).map(d => d.a);
    const ms = this.umarks.filter(m => !m.hidden && onTop(m)), bs = this.bms.filter(on);
    const as = typeof id === 'number' && this.arrows[id] ? [this.arrows[id]] : [];
    return { id, ds, ms, bs, as, n: ds.length + ms.length + bs.length + as.length };
  }
  // the commands that give all on a line a colour (null: their own again)
  lineOps(l, color) { const id = m => this.umarks.indexOf(m) + 1;
    return [...l.ds.map(m => ({ op: 'deltas', id: id(m), color })), ...l.ms.map(m => ({ op: 'marker', id: id(m), color })),
    ...l.bs.map(b => ({ op: 'bookmark', n: b.n, color })), ...l.as.map(a => ({ op: 'arrow', id: this.arrows.indexOf(a) + 1, color }))]; }
  // Clear all: yours go; the page's own bookmarks come back on the next load (as the Bookmarks list's Clear); undo brings all back
  async clearMarks() { const r = await this.run([{ op: 'bookmark', n: 'all', delete: true }, { op: 'marker', id: 'all', delete: true }]);
    this.saveBookmarks(false); return r; }
  // m: a marker at the cursor, on an edge of the selected signal as a bookmark; its label asked over it
  markerKey() {
    const t = this.cursor = this.snap(this.sel, this.cursor), r = this.canvas.getBoundingClientRect();
    this.askText(r.left + Math.min(Math.max(this.xOfT(t), 0), r.width), r.top + this.hdrH + 8, `Marker · ${this.fmtCursor(t)}`, 'its label',   // (B-23)
      label => this.run(Object.assign({ op: 'marker', t }, label ? { label } : {})));
    return this;
  }
  // b, gB, the bar's + Bookmark: a bookmark at the cursor, on an edge of the selected signal; its label (by the circle)
  // asked over the waves there first (as m a marker's), then it goes into the list below them (its text there); Esc: none, a click elsewhere: what was typed.
  // The row out of sight is brought into it; the box follows the row as the waves scroll (hidden while the row is away)
  bookmarkKey() {
    const s = this.sel, t = this.cursor = this.snap(s, this.cursor);
    if (s && !this.inSight(s)) this.centerRow(s);
    const top = this.topNow(); this.draw();
    const at = () => { const r = this.canvas.getBoundingClientRect(), o = s && (this.lay || []).find(o => o.row === s), y0 = r.top + this.hdrH;
      const x = r.left + Math.min(Math.max(this.xOfT(t), 0), r.width), y = o ? r.top + o.y + o.h - (this.oy || 0) : y0 + 8;   // with gaps: where drawn
      return [x, y, !!o && (y - o.h < y0 - 1 || y > Math.min(r.bottom, innerHeight) + 1)]; };
    const [x, y] = at();
    const box = this.askText(x, y, `Bookmark · ${s ? s.name + ' · ' : ''}${this.fmtCursor(t)}`, 'its label',   // the text: in the list
      label => this.mark('', { t, top, signal: s ? s.full : null, label }), '', true);
    this.askPlace = () => { if (this.menuEl !== box) return; const [px, py, away] = at(), w = box.offsetWidth, h = box.offsetHeight;
      // back in sight: its field has the keys again (a hidden field loses the focus: review B-17)
      const back = box.style.visibility === 'hidden' && !away; box.style.visibility = away ? 'hidden' : '';
      if (back) { const i = box.querySelector('input'); if (i) i.focus({ preventScroll: true }); }
      box.style.left = Math.max(4, Math.min(px, innerWidth - w - 4)) + 'px';
      box.style.top = Math.max(4, Math.min(py, innerHeight - h - 4)) + 'px'; };
    this.askAc = new AbortController();
    window.addEventListener('scroll', () => this.askPlace && this.askPlace(), { capture: true, passive: true, signal: this.askAc.signal });
    return this;
  }
  // a marker at (x, y) at once (the left button while the right one draws a range): the time as the cursor's, on an edge of
  // the signal there (free: not); its label the next of M1, M2 …; its text on a signal's row in the line over it, or under it
  // when over it something is there already (both taken: over it), on a line or the axis there (markPlace)
  markerAt(x, y, free) {
    const lay = this.lay || [], o = lay.find(q => y >= q.y && y < q.y + q.h), p = this.markPlace(y, lay) || [null, false];
    const s = p[0] != null ? this.sigByPath(p[0]) : null;
    const raw = this.tOfX(x), at = free ? raw : this.gapSide(x) ?? (s && this.S.cursorSnap > 0 ? this.snap(s, raw, this.S.cursorSnap) : raw);
    const t = Math.min(Math.max(at !== raw ? at : this.timeAt(x), this.M.t0), this.M.t1);
    const n = Math.max(0, ...this.umarks.map(m => +(/^M(\d+)$/.exec(m.label || '') || [])[1] || 0)) + 1, label = `M${n}`;
    if (o && o.row.type === 'sig' && s) p[1] = [true, 'below'].find(lift => !this.laneTaken(laneId({ signal: p[0], lift }), x, label)) || true;
    return this.run(Object.assign({ op: 'marker', t, label }, p[0] != null ? { signal: p[0], lift: p[1] } : {}));
  }
  // something drawn on the line id (a marker's text, a bookmark and its label, a Δ) where a text from x would be; a line not drawn: free
  laneTaken(id, x, text) {
    const h = this.S.laneHeight, yc = laneY(this.lay || [], h).get(id), G = this.bmGeo || {}; if (yc == null) return false;
    const x1 = x + text.length * 7 + 8, on = y => Math.abs(y - yc) < h / 2, over = (a, b) => a < x1 + 4 && b > x - 4;
    const ws = new Map(this.bms.map(b => [b.n, 10 + (b.label ? b.label.length * 7 + 8 : 0)]));
    return (G.tags || []).some(g => on(g.y) && over(g.x, g.x + g.w + 2)) || (G.dtags || []).some(g => on(g.y) && over(g.x0, g.x1)) ||
      [...(G.pos || new Map())].some(([k, [px, py]]) => on(py) && over(px - 9, px + (ws.get(k) || 10)));
  }
  // dragged (d: markAt with where it started): the line from y, the time from x as a bookmark's, edges of its signal; a drag
  // straight up or down and free (alt) leave the time
  moveMarker(d, x, y, lay, free) {
    const m = d.m, p = this.markPlace(y, lay), at = x + d.x - d.x0; if (p) [m.signal, m.lift] = p;
    const s = m.signal != null ? this.sigByPath(m.signal) : null;
    m.t = free || Math.abs(x - d.x0) <= 3 ? d.t : Math.min(Math.max(this.gapSide(at) ?? this.snap(s, this.tOfX(at)), this.M.t0), this.M.t1);
    this.draw();
  }
  // drag on the waves: time from x (snapped to an edge of the row), signal from the row under y (the time axis: no signal)
  // dragged: the time (snapped to an edge of its row), the row under the pointer, or the axis; on the top quarter of a
  // signal row, or in the lane above it, lifted into that lane (a leader down to the signal), lower down on the row again
  moveBookmark(b, x, y, lay = this.lay || []) {
    const k = lay.findIndex(o => y >= o.y && y < o.y + o.h), o = lay[k];
    if (y < (this.oy || 0) + this.hdrH) { b.signal = null; b.lift = false; }
    else if (o && o.row.type === 'sig') { b.signal = o.row.full; b.lift = y < o.y + o.h / 4 ? true : y > o.y + o.h * 3 / 4 ? 'below' : false; }
    else if (o && o.row.type === 'lane' && o.row.ids.includes('b:' + b.signal)) b.lift = true;
    else if (o && o.row.type === 'lane' && o.row.ids.includes('b:' + b.signal + ':below')) b.lift = 'below';
    else if (o && o.row.type === 'lane') { const r = lay.slice(k + 1).find(q => q.row.type !== 'lane');
      if (r && r.row.type === 'sig') { b.signal = r.row.full; b.lift = true; } }
    const s = b.signal != null ? this.sigByPath(b.signal) : null;
    b.t = Math.min(Math.max(this.snap(s, this.tOfX(x)), this.M.t0), this.M.t1); delete b.at;   // moved: no longer at its event
    this.draw();
  }
  // a bookmark (a numbered circle, described below the waves) at the cursor (on an edge of the selected signal) -> its number;
  // at: {t, top, signal, label} of one asked first (bookmarkKey: its label given there, the list below the waves not focused); none,
  // no text: its text field focused
  mark(text = '', at = null) {
    const s = this.sel, t = at ? at.t : (this.cursor = this.snap(s, this.cursor));
    const n = Math.max(0, ...this.bms.map(b => b.n)) + 1;
    this.bms.push({ n, t, signal: at ? at.signal : s ? s.full : null, text, label: (at && at.label) || '', color: null, top: at ? at.top : this.topNow() });
    this.saveBookmarks(); this.renderNotes(); this.draw();
    if (!text && !at) this.notesEl.querySelector(`li[data-n="${n}"] input.txt`)?.focus();
    return n;
  }
  arrow(from, to, opts = {}) { this.arrows.push(...arNorm([Object.assign({ from, to }, opts)])); this.saveBookmarks(); this.renderNotes(); this.draw();
    return this; }
  // JSON for a config file / WaveJSON (t in model units: ps for timed waves, else cycles); defaults are left out
  bookmarks(list = this.bms) { return list.map(b => Object.fromEntries(Object.entries({ n: b.n, t: b.t, at: b.at, signal: b.signal, label: b.label,
    text: b.text, color: b.color, lift: b.lift || null, top: b.top, link: b.link }).filter(([, v]) => v != null && v !== ''))); }
  // a bookmark's link: the section of its view on this page (mkhtml.py: <h2 id=view>) and that view's viewer -> {h, view}
  linkTarget(l) {
    const h = l && document.getElementById(l.view), w = h && [...VIEWS].find(x => x !== this && x.root.dataset.wave &&
      x.root.dataset.wave.replace(/^WAVES\.?/, '').replace(/^\["|"\]$/g, '') === l.view);
    return h ? { h, view: w || null } : null;
  }
  followLink(b) {
    const T = this.linkTarget(b.link); if (!T) { this.toast(`no section "${b.link.view}" on this page`); return null; }
    T.h.scrollIntoView({ block: 'start' });
    const x = T.view && b.link.bookmark && T.view.bms.find(q => q.n === b.link.bookmark);
    if (x) T.view.goBm(x); else if (T.view && b.link.bookmark) T.view.toast(`no bookmark ${b.link.bookmark} here`);
    return T;
  }
  arrowList(list = this.arrows) {
    return list.map(a => Object.fromEntries(Object.entries({ from: a.from, to: a.to, shape: a.shape, head: a.head === '>' ? null : a.head,
      line: a.line === 'solid' ? null : a.line,
      color: a.color, label: a.label }).filter(([k, v]) => v != null && (v !== '' || k === 'head'))));   // head "" = no head
  }
  // your markers and groups as a state has them (empty and null left out)
  markList() { return this.umarks.map(m => Object.fromEntries(Object.entries({ t: m.t, label: m.label, color: m.color, signal: m.signal,
    lift: m.lift === 'below' ? m.lift : null, dsignal: m.dsignal, dlift: m.dsignal ? m.dlift : null, dto: m.dto, dcolor: m.dcolor,
    hidden: m.hidden || null, dmin: m.dmin, dmax: m.dmax, expr: m.expr }).filter(([, x]) => x != null && x !== ''))); }
  spanTip(t, row) {
    const on = s => !s.signals || !s.signals.length || (row && (s.signals.includes(row.full) || s.signals.includes(row.name)));
    const line = (name, a, b) => `${name}: ${this.when(a)} … ${this.when(b)} (Δ ${this.M.timed ? fmtExact(b - a) : cycLen(b - a)})`;
    const marks = this.timeMarks().map(m => { const s = m.spans[lastBefore(m.spans.length, k => m.spans[k][0], t)];
      return s && t <= s[1] ? line(m.tip || m.label, s[0], s[1]) : ''; });
    return this.spans.filter(s => t >= s.from && t <= s.to && on(s)).map(s => line(s.label || 'span', s.from, s.to)).concat(marks).filter(Boolean).join('\n');
  }
  timeMarks() { return this.extraMarks.flatMap(f => plugSafe(f, this, 'a plugin\'s marks', null) || []); }   // what the plugins mark on the waves now
  spanList(list = this.spans) { return list.map(s => Object.fromEntries(Object.entries({ from: s.from, to: s.to, label: s.label, color: s.color,
    signals: s.signals && s.signals.length ? [...s.signals] : null }).filter(([, x]) => x != null && x !== ''))); }
  groupList() { return this.ugroups.map(g => Object.fromEntries(Object.entries({ name: g.name, signals: [...g.signals], color: g.color,
    divider: g.divider || null })
    .filter(([, x]) => x != null))); }
  setBookmarks(list, arrows = []) { this.bms = bmNorm(list); this.arrows = arNorm(arrows, list); this.saveBookmarks(); this.renderNotes(); this.draw();
    return this; }
  loadBookmarks() { // this browser's copy (localStorage) wins over the page's "bookmarks" / "arrows"; a copy of the markers only (Clear): the page's
    const page = { bms: this.M.bookmarks.map(b => Object.assign({}, b)), arrows: this.M.arrows.map(a => Object.assign({}, a)),
      umarks: measureMarks(this.M.measures),
      spans: this.M.spans.map(s => Object.assign({}, s)) };
    try {   // the spans: this browser's when it has them (the span command), else the page's
      const v = localStorage.getItem(this.bmKey), o = v == null ? null : JSON.parse(v);
      if (Array.isArray(o)) return { bms: bmNorm(o), arrows: arNorm([], o), umarks: page.umarks, spans: page.spans };
      if (o && typeof o === 'object') {   // stored with the page's measures of then: the page rebuilt with others, its new pairs (yours kept)
        const now = JSON.stringify(this.M.measures || []), um = typeof o.meas === 'string' && o.meas !== now ?
          remeasure(markNorm(o.markers), jsonOr(o.meas) || [], this.M.measures) : markNorm(o.markers);
        // stored with the page's bookmarks, arrows and spans of then (o.page): the page built again with others (a new run, an
        // "at" event elsewhere) gives its new ones in place of the ones of then you did not change; yours stay (B-12 of the
        // review of 2026-11-22: the browser's copy kept a bookmark at the old run's time)
        const then = o.page && typeof o.page === 'object' ? o.page : null, cur = then && this.pageNotes(), merged = [];
        const mix = (mine, old, nw, key, what) => {
          const J = JSON.stringify, was = new Map((old || []).map(x => [key(x), J(x)])), out = [], kept = new Set(), took = [];
          for (const x of mine || []) { if (was.has(key(x)) && was.get(key(x)) === J(x)) continue; out.push(x); kept.add(key(x)); }
          for (const x of nw) if (!kept.has(key(x))) { out.push(x); if (!was.has(key(x)) || was.get(key(x)) !== J(x)) took.push(key(x)); }
          for (const [k] of was) if (!nw.some(x => key(x) === k) && !kept.has(k)) took.push(k);
          if (took.length) merged.push(`${what} ${took.join(', ')}`);
          return out;
        };
        let bl = o.bookmarks, al = o.arrows, sl = o.spans;
        if (then && JSON.stringify(then) !== JSON.stringify(cur)) {
          if (o.bookmarks !== undefined) bl = mix(o.bookmarks, then.bookmarks, cur.bookmarks, b => b.n, 'bookmarks').sort((a, b) => a.n - b.n);
          if (o.bookmarks !== undefined) al = mix(o.arrows, then.arrows, cur.arrows, a => `${a.from}→${a.to}`, 'arrows');
          if (o.spans) sl = mix(o.spans, then.spans, cur.spans, s => `${s.from}…${s.to}`, 'spans');
          if (merged.length) this.bmMerged = `the page was built again: its ${merged.join('; ')} taken from it, yours kept`;
        }
        return Object.assign(o.bookmarks === undefined ? Object.assign(page, { umarks: um }) :
          { bms: bmNorm(bl), arrows: arNorm(al, bl), umarks: um }, { spans: sl ? spanNorm(sl) : page.spans });
      }
    } catch (e) { /* no storage: page bookmarks */ }
    return page;
  }
  // the page's own bookmarks, arrows and spans as this browser's copy writes them (what a rebuilt page is compared with)
  pageNotes() { const bms = bmNorm(this.M.bookmarks || []);
    return { bookmarks: this.bookmarks(bms), arrows: this.arrowList(arNorm(this.M.arrows || [], bms)), spans: this.spanList(spanNorm(this.M.spans || [])) }; }
  // this browser's copy; bms false (Clear): the markers only, so the page's bookmarks come back on reload
  saveBookmarks(bms = true) {
    if (this.noSave) return;   // (what another tab wrote, taken here)
    // after a Clear nothing of the bookmarks is kept (the page's come back on reload) till one is added again; the spans and the
    // markers are the copy's as before (review 2026-11-22 B-19: the spans left it, any marker put an empty list in it)
    if (!bms) this.bmCleared = true;
    if (this.bms.length || this.arrows.length) this.bmCleared = false;
    bms = !this.bmCleared;
    try {
      const o = bms ? { bookmarks: this.bookmarks(), arrows: this.arrowList(), markers: this.markList(), spans: this.spanList() } :
        { markers: this.markList(), spans: this.spanList() };
      o.meas = JSON.stringify(this.M.measures || []);   // the page's measures these markers began from (loadBookmarks)
      if (bms) o.page = this.pageNotes();   // and its bookmarks, arrows, spans: a page built again is merged with them (B-12)
      if (!bms && !o.markers.length && !o.spans.length) localStorage.removeItem(this.bmKey); else localStorage.setItem(this.bmKey, JSON.stringify(o));
    } catch (e) { /* private mode */ }
    if (this.runsP) this.runsP.windows();   // the Runs panel's spans as they are now
  }
  when(t) { return this.M.timed ? fmtExact(t) : trimNum(t); }
  // typed time: "250ns", "85.12us"; a plain number is in the unit shown (µs for "85.120 µs"), or cycles
  parseWhen(str, ref) {
    const v = String(str).trim().replace(/^cycle\s*/i, '');
    const u = (UNITS.find(([f]) => (Math.abs(ref) || 1) >= f) || UNITS[UNITS.length - 1])[0];   // fmtExact's unit: 0 is "0 ps", not fs (B-85)
    if (this.M.timed && /^-?[\d.]+(e[+-]?\d+)?$/i.test(v)) return decTimes(v, u);
    return parseT(v);
  }
  // the bookmark, arrow, marker and group lists under the waves (Notes), the names column (Names); while view.run
  // works (held), once at its end
  renderNotes() { if (this.held) this.held.notes = true; else this.notes.render(); }
  renderNames() { if (this.held) this.held.names = true; else this.names.render(); }
  renderNamesNow() { this.names.render(); }   // in a run too (going to a row needs the rows laid out)
  // in a run: what it has held back done now (the names, the lists, the layout), the rest of it still held (one step to undo)
  flushHeld() {
    const h = this.held; if (!h || !(h.names || h.notes || h.draw)) return;
    this.held = null;
    try { if (h.names) this.names.render(); if (h.notes) this.notes.render(); this.draw(); } finally { h.names = h.notes = h.draw = false; this.held = h; }
  }
  rowState(el, r) { this.names.state(el, r); }
  changed(list) { this.saveBookmarks(); if (list) this.renderNotes(); this.draw(); }
  layout() { return layoutRows(this.rowsL, this.rowH, this.S.laneHeight, this.hdrH); }
  frac(e) { const r = this.canvas.getBoundingClientRect(); return (e.clientX - r.left) / r.width; }
  pxPerT() { const F = this.warpSync(); return F ? F.k : this.canvas.getBoundingClientRect().width / this.span; }   // with gaps on the waves: in a part
  tOfX(x) { const F = this.warpSync(); return F ? F.T(x) : this.t0 + x / this.pxPerT(); }   // the time at x on the waves
  xOfT(t) { const F = this.warpSync(); return F ? F.X(t) : (t - this.t0) * this.pxPerT(); }   // the x of time t on the waves (gaps too)
  clamp(t) { return Math.min(Math.max(t, this.M.t0), this.M.t1 - this.span); }
  // the window puts time t at this fraction of its width (the gaps on the waves: on the screen, not in time); a new span set: as it is
  center(t, f = 0.5) {
    const F = this.warpSync();
    if (F && F.span === this.span) this.warpPlace(F, F.X(t) + F.v0 - f * F.W); else this.t0 = this.clamp(t - this.span * f);
  }
  // the window dx px on from where time t is at its left, the scale kept: a pan
  panFrom(t, dx) { const F = this.warpSync(); if (F) this.warpPlace(F, F.X(t) + F.v0 + dx); else this.t0 = this.clamp(t + dx / this.pxPerT()); }
  panPart(f) { const F = this.warpSync(); if (F) this.warpPlace(F, F.v0 + f * F.W); else this.t0 = this.clamp(this.t0 + this.span * f); }   // by a part of it
  zoom(f, at, lazy = false) { // lazy: in the next frame (the wheel: many events per frame)
    const F = this.warpSync();
    if (F) this.warpZoom(F, f, at);
    else { const tAt = this.t0 + at * this.span;
      this.span = Math.min(Math.max(this.span * f, this.minSpan), this.M.t1 - this.M.t0);
      this.t0 = this.clamp(tAt - at * this.span); }
    if (lazy) this.invalidate(); else this.draw();
  }
  fit() { this.t0 = this.M.t0; this.span = this.M.t1 - this.M.t0; this.draw(); }
  // the window to go back to with l (Questa's zoom last): the one before a zoom, fit, a jump; a run of wheel steps is one
  markView(burst = false) {
    const now = Date.now();
    if (!burst || now - (this.viewT || 0) > 500) this.lastView = { t0: this.t0, span: this.span };
    this.viewT = burst ? now : 0;
  }
  zoomLast() { const b = this.lastView; if (!b) return this; this.lastView = { t0: this.t0, span: this.span }; this.span = b.span; this.t0 = this.clamp(b.t0);
    this.draw(); return this; }
  // the window [a, b]
  zoomTo(a, b) { this.markView(); this.span = Math.min(Math.max(b - a, this.minSpan), this.M.t1 - this.M.t0); this.t0 = this.clamp(a); this.draw(); return this;
    }
  // a two-key sequence (vim): gg first signal, zR / zM open / fold every module, zc fold / zo open the selected signal's
  // module, yy copy, ]b [b next / previous bookmark, ]m [m marker, ]e [e next / previous edge; g: a menu of the rest (KEY_MENUS says
  // what the box shows); plugins add theirs (addKey(']f', …)). -> whether it was one
  seq(s) {
    const sigs = () => this.vis.filter(r => r.type === 'sig' && r.tr), up = this.sel && this.sel.anc[this.sel.anc.length - 1];
    const bar = a => { const b = barBtn(this, a); if (b) b.click(); else this.toast('that tool is not on this bar'); };
    if (s === 'gg') this.select(sigs()[0] || null);
    else if (s === 'gt') this.modules(true, !!this.mods || !!this.sel);
    else if (s === 'gT') this.fsmPanel(true);
    else if (s === 'gM') this.markerKey();
    else if (s === 'gB') this.bookmarkKey();
    else if (s === 'gd') this.run({ op: 'deltas', on: !this.deltas });
    else if (s === 'g=') this.compareGo();
    else if (s === 'gb') { if (this.cmp) this.run({ op: 'compare', mask: this.cmpMask === false }); else this.toast(this.cmpNone('gb')); }
    else if (s === 'gc') this.clearMarks();
    else if (s === 'gs') bar('ssave');
    else if (s === 'gL') bar('sload');
    else if (s === 'gr') this.reloadState();
    else if (s === 'gp') bar('spage');
    else if (s === 'gO') bar('dopen');
    else if (s === 'gR') this.reloadAll();
    else if (s === 'gC') bar('dcmp');
    else if (s === 'gu') this.runsPanel(true);
    else if (s === 'yn') { if (this.sel) this.copyText(this.sel.name); }
    else if (s === 'yt') this.copyText(this.when(this.cursor));
    else if (s === 'yl') this.copyText(this.linkTo({ t: this.cursor, sel: this.sel && this.sel.full }));
    else if (s === 'gv') { const on = !this.gapLive();   // what came of it said: the gaps, or why none (review 2026-11-23 B-01)
      if (on) { this.gapOn(); this.gapSay('the gaps on the waves'); } else { this.gapOff(); this.toast('the waves in continuous time'); } }
    else if (s === 'zR') this.expandAll();
    else if (s === 'zM') this.collapseAll();
    else if (s === 'zc' || s === 'zo' || s === 'za') {
      if (up == null) return true;
      const shut = s === 'zc' || (s === 'za' && !this.collapsed.has(up));
      if (shut) { this.collapsed.add(up); this.sel = null; } else this.collapsed.delete(up);
      this.foldTouched = true; this.renderNames(); this.draw();
    }
    else if (s === 'yy') this.copyKey();
    // an image of the range (else the window): its rows on the screen, or every row of the list (review 2026-11-13 K-04)
    else if (s === 'yi' || s === 'yI') this.picAct(s === 'yi' ? 'copyimg' : 'copyall', this.range || null);
    else if (s === 'zz') {   // zoom to the range, else to the two cursors (the bar's ⇔)
      const z = this.range || (this.cursor2 != null ? [Math.min(this.cursor, this.cursor2), Math.max(this.cursor, this.cursor2)] : null);
      if (z) { this.markView(); this.zoomTo(...z); } else this.toast('zz: no range (a right-button drag) and no second cursor (shift+click)');
    }
    else if (s === 'gl') this.groupsMenu();   // your groups (ctrl+G; this one where ctrl+G is the host's)
    else if (s === 'gm') this.marksMenu();   // the markers and the bookmarks: a list to step through
    else if (s === ']b' || s === '[b') this.stepMark(s[0] === ']' ? 1 : -1);
    else if (s === ']m' || s === '[m') this.stepMarker(s[0] === ']' ? 1 : -1);
    else if (s === ']e' || s === '[e') this.edge(s[0] === ']' ? 1 : -1);
    else if (this.keys[s]) this.keys[s]();
    else return false;
    return true;
  }
  goMark(n) {   // the cursor to bookmark n (keys 1–9), the view follows, its signal selected
    const b = this.bms.find(x => x.n === n); if (!b) { this.toast(`no bookmark ${n}`); return this; }
    return this.goBm(b);
  }
  // going to a bookmark (1–9, ]b [b, Markers…, its list): the cursor on it, its time bookmarkLeft of the waves from the
  // left (the span kept), its signal selected, and the waves scrolled as they were when it was made: the row that was at
  // their top under the axis there again (the way to it opened); an older bookmark, or that row gone: its signal in sight
  // the bookmark's signal selected, the way to it opened (folded since: open again); then the row of then at the top,
  // else (no top, or that row is gone) the signal in sight; bookmarkLeft not a number (null, '', 'abc'): 0.2, as viewedit.py
  goBm(b) {
    const raw = this.S.bookmarkLeft, n = raw == null || raw === '' ? NaN : Number(raw), f = isFinite(n) ? Math.min(Math.max(n, 0), 0.9) : 0.2;
    this.cursor = Math.min(Math.max(b.t, this.M.t0), this.M.t1); this.center(this.cursor, f);   // one made for other waves: their end
    const s = b.signal ? this.sigByPath(b.signal) : null;
    if (s) { if (s.bit != null && !this.bitsOpen.has(s.of.full)) { this.setBits(s.of, true, true); this.saveRows(); }   // a bit of a bus folded: shown
      if (s.anc.some(id => this.collapsed.has(id))) { s.anc.forEach(id => this.collapsed.delete(id)); this.foldTouched = true; }
      // a signal out of the view (Hide, Only): not selected, said; the selection as it was (B-19: answered as selected, then dropped)
      if (this.shown(s)) this.sel = s; else this.toast(`${s.full} is hidden (or left out by Only): not selected`); }
    this.renderNamesNow(); if (s && this.shown(s)) this.rangeFollow(s);   // the range counted on it as on a select
    this.draw();
    if (!this.topTo(b.top) && s && this.vis.includes(s) && !this.inSight(s)) this.centerRow(s);
    this.draw(); return this;
  }
  // the row at the top of the waves now, under the axis (the first whose middle is in sight; a lane or a group of yours
  // has no path: the next one) -> its full path or module path, null when nothing is drawn yet
  topNow() {
    if (!this.lay || this.oy == null) return null;
    const top = this.oy + this.hdrH;
    for (const o of this.lay) { if (o.y + o.h / 2 < top) continue; const k = o.row.full || o.row.path; if (k && o.row.type !== 'lane') return k; }
    return null;
  }
  // the row of path p at the top of the waves under the axis, the way to it opened, as far as the scroll goes -> whether
  // it is in the view
  topTo(p) {
    if (!p) return false;
    const key = r => r.full || r.path, r = this.vis.find(q => key(q) === p) || this.M.rows.find(q => key(q) === p);
    if (!r) return false;
    if (!this.vis.includes(r)) { if (!r.anc.some(id => this.collapsed.has(id))) return false;   // hidden, or out of Only: not ours to bring back
      r.anc.forEach(id => this.collapsed.delete(id)); this.foldTouched = true; this.renderNamesNow(); this.draw(); if (!this.vis.includes(r)) return false; }
    const own = this.root.classList.contains('wv-scroll');
    for (let i = 0; i < 2; i++) {   // twice: with the page, the canvas sticks under the bar only once the rows reach it
      const y = this.rowTop(r); if (y == null) return false;
      const d = y - (this.canvas.getBoundingClientRect().top + this.hdrH); if (Math.abs(d) < 1) break;
      if (own) this.bodyEl.scrollTop += d; else window.scrollBy(0, d);
    }
    this.invalidate(); return true;
  }
  // a row between the axis and the bottom of the waves on the screen
  inSight(r) {
    const q = this.rowBox(r); if (!q) return false;
    const c = this.canvas.getBoundingClientRect(), bot = this.root.classList.contains('wv-scroll') ?
      this.bodyEl.getBoundingClientRect().bottom : Math.min(window.innerHeight, c.bottom);
    return q.top >= c.top + this.hdrH - 1 && q.bottom <= bot + 1;
  }
  // the second cursor (shift+click; null: none): Δ to the cursor in time and in cycles of a clock (clockFor)
  setCursor2(t) { this.cursor2 = t == null || !isFinite(t) ? null : Math.min(Math.max(t, this.M.t0), this.M.t1); this.draw(); return this; }
  // a clock for counting cycles: the selected signal when it is one, else a 1-bit *clk* / *clock* nearest to the rows
  clockFor(rows = this.sel ? [this.sel] : []) {
    const key = rows.length === 1 ? rows[0] : rows.length ? null : 'none';   // one row or none: remembered (a draw asks twice)
    if (key && this.clkMemo && this.clkMemo[0] === key) return this.clkMemo[1];
    const near = r => rows.length ? Math.max(...rows.map(s => { let k = 0; while (k < r.anc.length && r.anc[k] === s.anc[k]) k++; return k - (r.anc.length - k);
      })) : 0;
    // among the rows the first that ticks (an enable named *clk* is none, review 2026-11-23 B-05), else the nearest that ticks
    const c = bestClk(rows.filter(isClkRow)) || bestClk(this.M.rows.filter(isClkRow).sort((x, y) => near(y) - near(x))) || null;
    if (key) this.clkMemo = [key, c];
    return c;
  }
  // the rising edges of clk in (a, b]: two searches in its (cached) list of rise times, not a pass over all its changes
  cycles(clk, a, b) {
    if (!clk || (partOf(clk) && !exactIn(clk, Math.min(a, b), Math.max(a, b)))) return null;   // a busy clock held in part: not known
    const ups = riseTimes(clk);
    const le = t => { let lo = 0, hi = ups.length; while (lo < hi) { const m = (lo + hi) >> 1; if (ups[m] <= t) lo = m + 1; else hi = m; } return lo; };
    return le(Math.max(a, b)) - le(Math.min(a, b));
  }
  cycText() {   // " · cycle 147 ↑clk": the cursor's cycle when the cycles are shown, or ''
    const d = this.cycData(); return d ? ` · cycle ${cycAt(d.ups, d.iz, this.cursor)} ↑${d.clk.name}` : '';
  }
  delta2() {   // "Δ 40 ns / 25 MHz · 4 clk" between the cursors, or ''
    if (this.cursor2 == null) return '';
    const cy = this.cycData(), d = this.cursor2 - this.cursor, clk = cy ? cy.clk : this.clockFor(), n = this.cycles(clk, this.cursor, this.cursor2);
    return `Δ ${d < 0 ? '−' : ''}${this.fmtLen(Math.abs(d), Math.abs(d) / 1000 || 1, Math.abs(d) || 1)}` +
      (this.M.timed && d ? ' / ' + fmtFreq(Math.abs(d)) : '') + (clk && n != null ? ` · ${n} ${clk.name}` : '');
  }
  stepMark(dir) {   // the cursor to the next / previous bookmark in time (round the ends)
    const bs = [...this.bms].sort((a, b) => a.t - b.t); if (!bs.length) return this;
    return this.goBm(bs[stepTo(bs.map(x => x.t), this.cursor, dir)]);
  }
  // the bar's ◀ ▶ of the marks: the next / previous bookmark or marker in time, one walk over both (a bookmark: as ]b, a marker: as ]m)
  stepMarks(dir) {
    const all = [...this.bms.map(b => ({ t: b.t, b })), ...this.markers.filter(m => !m.hidden).map(m => ({ t: m.t }))].sort((a, b) => a.t - b.t);
    if (!all.length) return this;
    const ts = [...new Set(all.map(x => x.t))], t = ts[stepTo(ts, this.cursor, dir)], bm = all.find(x => x.t === t && x.b);
    return bm ? this.goBm(bm.b) : this.moveTo(t);
  }
  stepMarker(dir) {   // the cursor to the next / previous marker in time (round the ends), the page's and yours
    const ts = [...new Set(this.markers.filter(m => !m.hidden).map(m => m.t))].sort((a, b) => a - b); if (!ts.length) return this;
    return this.moveTo(ts[stepTo(ts, this.cursor, dir)]);
  }
  pageRows(dir) {   // PgUp / PgDn: the rows a page (the viewer's own scroll bar, else the page)
    if (this.root.classList.contains('wv-scroll')) this.bodyEl.scrollTop += dir * this.bodyEl.clientHeight * 0.9;
    else window.scrollBy(0, dir * window.innerHeight * 0.9);
  }
  // ctrl+F, /: the find field; with the bar off the screen (a long page scrolled down) the find group floats over the
  // waves where you are, at the top right of what you see of them, until ✕ or Esc puts it back
  focusFind() {
    // the field in the tools (not in the strip): they open, not kept (T-06)
    if (this.S.toolsFolded && !this.toolsPeek && !this.qEl.closest('.axs')) { this.toolsPeek = true; this.layoutShow(); }
    const g = this.qEl.closest('.find'), b = g.getBoundingClientRect();
    // off the screen, or left out of the bar (toolsHidden): it floats
    if (!g.classList.contains('float') && (g.classList.contains('off') || b.top < 0 || b.bottom > innerHeight)) this.floatFind(true);
    this.qEl.focus({ preventScroll: true }); this.qEl.select();
  }
  floatFind(on) {
    const g = this.qEl && this.qEl.closest('.find'); if (!g || g.classList.contains('float') === !!on) return this;
    g.classList.toggle('float', !!on); this.layoutShow();   // its line, when the find is left out of the bar
    if (!on) { g.style.top = g.style.right = ''; this.arrangeTools(); return this; }   // (back at its place: the arrangement changed meanwhile)
    const w = this.wcol.getBoundingClientRect(), gb = g.getBoundingClientRect();   // right-anchored: the count grows it leftwards
    const bb = this.root.querySelector('.bar').getBoundingClientRect();
    const under = bb.bottom > 0 && bb.top < innerHeight ? bb.bottom + 4 : 0;   // the bar in sight: under it, not over its controls (T-10)
    g.style.top = Math.min(Math.max(Math.max(w.top, 0) + 30, under), innerHeight - gb.height - 6) + 'px';
    g.style.right = Math.max(6, document.documentElement.clientWidth - Math.min(w.right, innerWidth) + 10) + 'px';
    return this;
  }
  rowOfY(y) { const o = (this.lay || []).find(o => y >= o.y && y < o.y + o.h); return o ? o.row : null; }
  // the time at x on the waves (layout y): on an edge of the signal at y within cursorSnap px (free: not), else a round
  // time at the zoom — for the cursor and the ends of a range. In a gap's column (free: not) the side of the gap nearer: a
  // place in the column is no time of the waves, so a Δ neither moves with a pixel there nor shows a time made up
  pickTime(x, y, free = false) {
    const side = free ? null : this.gapSide(x); if (side != null) return side;
    const r = this.rowOfY(y), sig = r && r.type === 'sig' && r.tr ? r : null, raw = this.tOfX(x);
    const at = sig && this.S.cursorSnap > 0 && !free ? this.snap(sig, raw, this.S.cursorSnap) : raw;
    return at !== raw ? at : this.timeAt(x);
  }
  // the measured range [a, b] (ctrl+drag, the right button; null: none): drawn over the waves with its Δ, in the readout
  // (none: no signal either, a range made later is not counted on a signal of before)
  setRange(a, b, row) {
    this.range = a == null || b == null || a === b ? null : [Math.min(a, b), Math.max(a, b)];
    if (!this.range) this.rangeRow = null; else if (row !== undefined) this.rangeRow = row && row.type === 'sig' && row.tr ? row : null;
    this.rangeKey = null; this.draw(); this.rangeSaid(); return this;
  }
  rangeOff() { this.range = this.rangeRow = this.rangeKey = null; this.rangeSaid(); }   // no range (a click, Esc), no draw: the caller's
  // the range counted on the signal selected after it was measured (a click on a name, ↑ ↓): the range stays, its text is
  // this signal's; no draw (its callers draw after it)
  rangeFollow(row) {
    if (!this.range || !row || row.type !== 'sig' || !row.tr || row === this.rangeRow) return;
    this.rangeRow = row; this.rangeKey = null; this.rangeSaid();
  }
  // wavelens:range once per change of the range or of the signal it is counted on, wherever it changed (setRange, a select,
  // a click, Esc, a state, rows gone): compared by the times and the signal's path, so a row of your group standing for
  // the same signal is no change
  rangeSaid() {
    const signal = this.range && this.rangeRow ? this.rangeRow.full : null, key = this.range ? `${this.range[0]}|${this.range[1]}|${signal}` : '';
    if (key === (this.rangeEv || '')) return;
    this.rangeEv = key; this.root.dispatchEvent(new CustomEvent('wavelens:range', { detail: { range: this.range, signal } }));
  }
  // "Δ 20 ns / 50 MHz · 2 ↑ PCLK" / "Δ 80 ns / 12.5 MHz · 7 changes of PADDR (4 values)": the range's length (and its
  // frequency, a period that long) and, on the signal it was measured on, then on each one selected while it stays (else
  // the selected one), its rising edges (a bit) or its changes and the values it took (a bus), none too ("0 ↑ PSEL"). All of the
  // range counts, what gaps on the waves hide too; with them the clock they count is said on any row, " · 11 ↑ PCLK": it is
  // what the band under the axis counts, and the cycles of a gap cannot be seen
  // (zero false: a count of none left out, the label of the bookmarks' arrow)
  rangeText(zero = true) {
    if (!this.range) return '';
    const [a, b] = this.range, s = this.rangeRow && this.rangeRow.tr ? this.rangeRow : this.sel, clk = this.gapLive() ? this.liveCuts().clk : null;
    const key = `${a}|${b}|${s ? s.full : ''}|${clk ? clk.full : ''}|${zero}`;
    if (this.rangeKey === key) return this.rangeTxt;
    let more = '';
    if (s && s.tr && s.tr.length && partOf(s) && !exactIn(s, a, b)) more = ` · ${s.name} read in part here: zoom in for its changes`;
    else if (s && s.tr && s.tr.length) {
      const tr = s.tr, i0 = lastLE(tr, a) + 1, i1 = lastLE(tr, b), bus = s.width > 1 || tr.some(o => o.k === '=');
      const nm = s.bit != null && s.of ? s.of.name + s.name : s.name;   // a bus's bit with its bus: "PADDR[0]", not "[0]"
      if (!bus) { let n = 0; for (let i = Math.max(i0, 1); i <= i1; i++) if (tr[i].k === '1' && tr[i - 1].k === '0') n++;
        if (n || zero) more = ` · ${n} ↑ ${nm}`; }
      else {   // the value held at a counts: none changed is "0 changes of X (1 value)"
        const vals = new Set(); for (let i = Math.max(i0 - 1, 0); i <= Math.max(i1, i0 - 1); i++) vals.add(tr[i].bits ?? tr[i].raw ?? tr[i].v ?? tr[i].k);
        const n = Math.max(i1 - i0 + 1, 0), pl = k => k === 1 ? '' : 's';
        if (n || zero) more = ` · ${n} change${pl(n)} of ${nm} (${vals.size} value${pl(vals.size)})`; }
    }
    if (clk && !(s && s.full === clk.full)) { const n = this.cycles(clk, a, b); if (n) more = ` · ${n} ↑ ${clk.name}${more}`; }
    this.rangeKey = key;
    this.rangeTxt = 'Δ ' + (this.M.timed ? fmtExact(b - a) + (b > a ? ' / ' + fmtFreq(b - a) : '') : cycLen(b - a)) + more;
    return this.rangeTxt;
  }
  // the rows shown on the screen now (for a picture of what you see)
  // the highlighted rows as laid out (a highlighted module: it and its rows shown), for the picture and WaveDrom
  // the rows the picture and WaveDrom take: a run of selected signals (shift+click, alt+drag), else the highlighted rows
  // (gaps "only them": the signals the gaps follow)
  // the dump's signals the page left out (meta.omitted: the config's "show": false, the page reader's dumpBudget), as rows find() matches
  omitRows() { if (this.omitL) return this.omitL; const o = ((this.M.src && this.M.src.meta) || {}).omitted, out = [];
    if (o && o.paths) for (const [sc, names] of Object.entries(o.paths)) for (const n of names) out.push({ type: 'sig', name: n, full: sc ? sc + '.' + n : n,
      path: sc ? sc + '.' + n : n, scope: sc, anc: [] });
    return (this.omitL = out); }
  // null: no rows given (the screen's); [] with the gaps' "only them" and none of their signals in the view: none
  exportRows() { const m = this.gapMask(); if (m && m.length) return m;
    if (m && [...this.gapRefSet()].every(r => !this.shown(r))) return [];
    const p = this.selRun.size > 1 ? (this.rowsL || []).filter(r => this.selRun.has(r)) : this.picks.size ? this.pickedRows() : [];
    return p.length ? p : null; }
  pickedRows() { return (this.rowsL || []).filter(r => this.picks.has(r) || (r.anc || []).some(id => this.picks.has(this.M.groups[id]))); }
  // the signals of a WaveDrom and its clock: the highlighted ones, else the rows on the screen
  wdRows(rows = null) {
    const mask = this.gapMask() && [...this.gapRefSet(), ...this.gapRows().aux].filter(r => this.shown(r));   // what is in the view (Hide, Only)
    const picked = mask || (this.selRun.size > 1 ? this.sigPool().filter(r => this.selRun.has(r) && this.shown(r)) : this.picks.size ?
      this.sigPool().filter(r => (this.picks.has(r) || r.anc.some(id => this.picks.has(this.M.groups[id]))) && this.shown(r)) : this.screenRows());
    const sigs = (rows || picked).filter(r => r.type === 'sig' && r.tr && r.tr.length);
    return { sigs, clk: (this.gapOpt().gaps && this.gapClockRow()) || this.clockFor(sigs) };
  }
  // A large dump: the rows given exact over [a, b] — read for that time as the view would be (picRead), held until the caller
  // is done (picHold = null) — else an error naming one still held in part there (a busy row over a long time) (review B-04)
  async exactRows(rows, a, b, what) {
    if (!this.lazy) return this;
    await this.need(rows);
    await this.picRead(rows, a, b);
    const base = r => { const q = r.orig || r; return q.dupOf || q.of || q; };
    const no = [...new Set(rows.map(base))].filter(r => r.type === 'sig' && (r.lazy || (partOf(r) && !exactIn(r, a, b))));
    if (no.length) { this.picHold = null; throw new Error(`${no[0].full}${no.length > 1 ? ` (and ${no.length - 1} more)` : ''} ` +
      `${no[0].lazy ? 'not read' : 'read in part over this time (a large dump)'}: ${what} needs every change of it: a shorter time`); }
    return this;
  }
  // the rows of a WaveDrom over [a, b] exact first (a large dump) -> a promise; picHold to clear after
  async wdExact(a, b, rows = null) {
    if (!this.lazy) return this;
    await this.need(rows || this.wdRows().sigs.concat(this.screenRows()));
    const { sigs, clk } = this.wdRows(rows);
    return this.exactRows(clk ? sigs.concat([clk]) : sigs, a, b, 'WaveDrom');
  }
  // WaveDrom (WaveJSON) of signals over [a, b]: the highlighted ones (else the rows on the screen); one cell per period of
  // a clock — a 1-bit *clk* / *clock* among them, else in their modules —, else of the shortest time between changes;
  // the values at the start of each cell (as vcd2wavedrom.py samples), buses as "=" with their text in the radix shown
  toWaveDrom(a = this.t0, b = this.t0 + this.span, rows = null) {
    const { sigs, clk } = this.wdRows(rows);
    this.wdCut = null; this.wdLost = 0;
    let cuts = this.cutsOf(a, b, sigs), ng = cuts.length - 1;
    const kept = cuts.reduce((n, [p, q]) => n + q - p, 0);
    let cells = clk ? clk.tr.filter(o => o.k === '1' && o.t >= a && o.t < b).map(o => o.t) : [], cellT = 0;
    if (cells.length < 2) {   // no clock here: a grid of the shortest step between changes, at most 512 cells (a gap: one null)
      const ts = [...new Set(sigs.flatMap(r => r.tr.filter(o => o.t > a && o.t < b).map(o => o.t)))].sort((x, y) => x - y);
      let step = Infinity; for (let i = 1; i < ts.length; i++) step = Math.min(step, ts[i] - ts[i - 1]);
      cellT = step = isFinite(step) ? Math.max(step, kept / 512) : kept / 64;
      cells = []; for (const [p, q] of cuts) { if (cells.length) cells.push(null); for (let t = p; t < q && cells.length < 512; t += step) cells.push(t); }
      while (cells.length && cells[cells.length - 1] === null) cells.pop();   // (a gap up to the end: no '|' after the last cell)
      // what a cell longer than a pulse does not show: the changes of each signal between two cells' starts, but the one its value
      // is of at the next (review 2026-11-22 B-03: a pulse narrower than a cell went with no word)
      const on = cells.filter(t => t !== null);
      const at = r => t => { const i = lastLE(r.tr, t); return i < 0 ? 'x' : r.tr[i].k + (r.tr[i].raw ?? r.tr[i].v ?? ''); };
      for (const r of sigs) { const val = at(r); for (let k = 0; k < on.length; k++) {
        const t1 = k + 1 < on.length ? on[k + 1] : b, n = r.tr.filter(o => o.t > on[k] && o.t < t1).length;
        if (n > 1) this.wdLost += n - (val(on[k]) === val(t1) ? 0 : 1); } }
    } else {   // the cells in a stretch left out (gaps): one null, a '|'
      let j = 0; cells = cells.reduce((out, t) => { while (j < ng && t >= cuts[j + 1][0]) j++;
        if (j < ng && t >= cuts[j][1]) { if (out[out.length - 1] !== null) out.push(null); } else out.push(t); return out; }, []);
      // no '|' at the ends: a cut that starts or ends with a gap (✂ nearly always) lost the clock's p (review 2026-11-23 B-17)
      while (cells[0] === null) cells.shift();
      while (cells.length && cells[cells.length - 1] === null) cells.pop();
      let i = 0; for (let k = 0; i < cells.length && k < WD_CELLS; i++) if (cells[i] !== null) k++;
      const more = cells.slice(i).some(t => t !== null), last = cells[i - 1];
      // the end: the next cycle when it follows at once, else where the stretch of the last cycle ends (a gap after it is not taken in)
      const end = !more ? null : cells[i] != null ? cells[i] : (cuts.find(([p, q]) => last >= p && last < q) || [0, cells.slice(i).find(t => t !== null)])[1];
      if (end != null) {   // the first WD_CELLS cycles: the range ends where the next one starts (its gaps only), said in the foot and this.wdCut
        cells = cells.slice(0, i); this.wdCut = { cells: WD_CELLS, to: end, asked: b }; b = end;
        cuts = cuts.filter(([p]) => p < end).map(([p, q]) => [p, Math.min(q, end)]); ng = cuts.length - 1;
      }
    }
    const one = r => {
      if (r === clk && cells.length > 1 && clk.tr.some(o => o.t === cells[0])) {
        return { name: r.name, wave: 'p' + cells.slice(1).map(t => (t === null ? '|' : '.')).join('') };
      }
      let wave = '', prev = null; const data = [];
      for (const t of cells) {
        if (t === null) { wave += '|'; continue; }   // a gap: the value goes on
        const i = lastLE(r.tr, t), o = i < 0 ? { k: 'x' } : r.tr[i], key = o.k === '=' ? '=' + (o.bits ?? o.raw ?? o.v) : o.k;
        if (key === prev) { wave += '.'; continue; }
        prev = key;
        if (o.k === '=') { wave += '='; data.push(vtext(r, o, this.S.radix)); } else wave += 'udhlHL'.includes(o.k) ? o.k : o.k === '1' || o.k === '0' ||
          o.k === 'z' ? o.k : 'x';
      }
      return data.length ? { name: r.name, wave, data } : { name: r.name, wave };
    };
    const scopes = [...new Set(sigs.map(r => (r.anc.length ? r.anc[r.anc.length - 1] : -1)))], label = id =>
      (id < 0 ? '' : this.M.groups[id].path || this.M.groups[id].name);
    const signal = scopes.length > 1 ? scopes.map(id => [label(id), ...sigs.filter(r =>
      (r.anc.length ? r.anc[r.anc.length - 1] : -1) === id).map(one)]) : sigs.map(one);
    if (clk && !sigs.includes(clk) && cells.length > 1 && this.shown(clk)) signal.unshift(one(clk));   // a clock left out of the view: its cells only
    const title = String(this.opts.title || this.M.title || 'waves');
    return { signal, head: { text: `${title}: ${this.fmt(a, (b - a) / 1000, b - a)} … ${this.fmt(b, (b - a) / 1000, b - a)}` },
      foot: { text: (clk && !cellT ? `one cell per ${clk.full || clk.name} cycle` : `one cell per ${this.fmtLen(cellT, 1, cellT || 1)}`) +
        (ng ? `, | : ${ng} idle stretch${ng === 1 ? '' : 'es'} left out (` + cuts.slice(1).map(([q], i) => this.fmtLen(q - cuts[i][1], (q - cuts[i][1]) / 100,
          q - cuts[i][1])).join(', ') + ')' : '') + (this.wdCut ? `; the first ${WD_CELLS} cycles of a range to ${this.fmt(this.wdCut.asked,
          (this.wdCut.asked - a) / 1000, this.wdCut.asked - a)}` : '') + (this.wdLost ? `; ${this.wdLost} change${this.wdLost === 1 ? '' : 's'} ` +
        'shorter than a cell left out' : '') + (clk && !cellT && cells.length && cells[0] > a ? `; from the first rising edge, ${this.fmt(cells[0],
          (b - a) / 1000, b - a)}` : '') }, config: { hscale: 1 } };
  }
  screenRows() {
    const top = this.oy || 0, h = this.hc || 0, hdr = this.hdrH;
    const on = (this.lay || []).filter(o => o.y + o.h > top + hdr && o.y < top + h);
    return (on.length ? on : this.lay || []).map(o => o.row);
  }
  // the waves as a picture: the rows on the screen (rows: "all": every row shown) from the range (else the window), with
  // the names, the axis, the cursor and the bookmarks, as this viewer draws them; the page's colours put in: a standalone SVG
  toSVG(o = {}) {
    const [a, b] = this.range || [this.t0, this.t0 + this.span], cs = getComputedStyle(this.root);
    const part = Array.isArray(o.rows) ? this.picLanes(o.rows) : o.rows === 'picked' ? this.picLanes(this.pickedRows()) : null;
    const rows = part ? part.rows : o.rows === 'all' ? this.rowsL : this.screenRows(), band = part ? part.band : undefined;
    const from = o.from ?? a, to = o.to ?? b, cuts = o.cuts || this.cutsOf(from, to, rows);
    const svg = WaveSVG.toString(null, { view: this, from, to, rows, band, cuts, width: o.width || Math.max(640, this.root.clientWidth) });
    return svg.replace(/var\((--[\w-]+)\)/g, (m, n) => cs.getPropertyValue(n).trim().replace(/"/g, "'") || m);
  }
  // the rows of a picture of some of them (the selected, the highlighted, the ones given): their lanes worked out again for them,
  // as rowsL's for the view: a lifted bookmark, a marker's text, a Δ on a signal's line stay over (under) it, not on the line over
  // the rows (the view's lanes are not in such a list); a lane on its neighbours' module band
  picLanes(rows) {
    const sig = rows.filter(r => r.type !== 'lane');
    const out = withLanes(sig, arrowLanes(sig, this.bms, this.S.arrowLabels === 'lane' ? this.arrows : [], this.laneMarks()));
    const band = this.band && new Map(this.band);
    if (band) out.forEach((r, i) => { const b = r.type === 'lane' ? band.get(out[i - 1]) ?? band.get(out[i + 1]) : undefined;
      if (b !== undefined) band.set(r, b); });
    return { rows: out, band };
  }
  // -> a Promise of a PNG Blob of toSVG at scale × (2: sharp on a high-density screen and in a document; a tall picture, all
  // rows: less, down to 1, to stay within PNG_MAX)
  toPNG(o = {}, scale = 2) {   // o.svg: the picture made already
    const svg = o.svg || this.toSVG(o), w = +svg.match(/width="(\d+)"/)[1], h = +svg.match(/height="(\d+)"/)[1];
    if (scale > 1) scale = Math.max(1, Math.min(scale, PNG_MAX / Math.max(w, h)));
    if (Math.max(w, h) * scale > PNG_MAX) return Promise.reject(new Error(`${w * scale} × ${h * scale} px: a PNG stops at ${PNG_MAX}: fewer rows, or SVG`));
    return new Promise((ok, no) => {
      const img = new Image(), url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
      img.onload = () => {
        const cv = document.createElement('canvas'); cv.width = w * scale; cv.height = h * scale;
        const g = cv.getContext('2d'); g.scale(scale, scale); g.drawImage(img, 0, 0); URL.revokeObjectURL(url);
        cv.toBlob(bl => (bl ? ok(bl) : no(new Error('no PNG'))), 'image/png');
      };
      img.onerror = () => { URL.revokeObjectURL(url); no(new Error('the picture did not render')); };
      img.src = url;
    });
  }
  download(blob, name) {
    const a = document.createElement('a'); a.download = name; a.href = URL.createObjectURL(blob);
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  picName(ext) { return (String(this.opts.title || this.M.title || 'waves').replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '') || 'waves') + '.' + ext; }
  // a link to a moment of this page (t, sel, bm; the section when the page has several viewers): the address without its hash and this one;
  // in the VS Code tab the dump's name and the hash (its logs' links read it)
  linkTo(o) {
    const many = [...VIEWS].filter(x => x.root.isConnected).length > 1, h = hashOf({ t: o.t == null ? null : this.M.timed ? `${trimNum(o.t / 1000)}ns` : o.t,
      sel: o.sel, view: many ? this.editKey() : null, bm: o.bm });
    const tab = /^vscode-webview:/.test(location.protocol) && this.opts.dumpSrc;
    // (a name with spaces or other letters in quotes, as the link's reader takes it: vscode/links.js, review 2026-11-22 B-73)
    const L = tab && G.WAVELENS_LINK, n = tab ? (L && L.name === this.opts.dumpSrc.name ? L.link : this.opts.dumpSrc.name) : '';
    return (tab ? (/^[\w./\\~+@%=,-]+$/.test(n) ? n : `"${n}"`) : location.href.replace(/#.*$/, '')) + h;
  }
  copyText(t) { try { navigator.clipboard.writeText(t).then(() => this.toast('copied: ' + t), () => this.toast(t)); } catch (e) { this.toast(t); } }
  copyKey() {   // ctrl+C / yy: while searching it ends the search; else the selected signal (or the highlighted ones) to the clipboard
    if (this.q) { this.clearFind(); return true; }
    const rows = this.sel ? [this.sel] : [...this.picks.keys()]; if (rows.length) this.copyRows(rows);
    return rows.length > 0;
  }
  goto(t, span) { this.markView(); this.span = Math.min(Math.max(span, this.minSpan), this.M.t1 - this.M.t0);   // a jump: the cursor in the waves
    this.cursor = Math.min(Math.max(t, this.M.t0), this.M.t1); this.center(this.cursor, 0.1); this.draw(); }
  // a place on the waves: a time, or the cycle of an untimed diagram in the axis's numbering (head.tick)
  fmt(t, ref, unitRef) { return this.M.timed ? fmtTime(t, ref, unitRef) : 'cycle ' + (t + (this.M.tick || 0)).toFixed(Math.max(0,
    Math.min(2, Math.ceil(-Math.log10(ref))))); }
  // a length (a Δ, a bookmark's distance, a cell, a gap): a time, or cycles of an untimed diagram, never with the tick (B-73)
  fmtLen(d, ref, unitRef) { return this.M.timed ? fmtTime(d, ref, unitRef) : cycLen(d); }
  // where the cursor field's numbers start: head.tick of an untimed diagram (its axis's numbering, B-79), else 0
  tickOff() { return this.M.timed ? 0 : this.M.tick || 0; }
  // the cursor as typed or clicked: exact (fmtExact), in the unit of the view span
  fmtCursor(t) { return this.M.timed ? fmtExact(t, this.span) : 'cycle ' + trimNum(t + (this.M.tick || 0)); }
  // a time from a click at x: rounded to a 1-2-5 step of about a pixel, so the cursor reads as a short exact number
  timeAt(x) {
    const t = this.tOfX(x), tpp = 1 / this.pxPerT(), e = 10 ** Math.floor(Math.log10(tpp));
    let q = [1, 2, 5, 10].find(m => m * e >= tpp) * e; if (this.M.timed) q = Math.max(1, q);
    const r = Math.round(t / q) * q;   // a step under 1 (cycles): its float error rounded away; 1 and over: whole already (B-82)
    return Math.min(Math.max(q < 1 ? Math.round(r * 1e6) / 1e6 : r, this.M.t0), this.M.t1);
  }
  nudge(dir) { // shift+← / →: the cursor a hundredth of the view, the view follows; into a gap's column: its far side (review B-16)
    const F = this.warpSync(), x = F && F.X(this.cursor) + dir * F.W / 100, h = F && this.gapAt(x);
    const t = F ? (h ? (dir > 0 ? h.q : h.p) : F.T(x)) : this.cursor + dir * this.span / 100;
    this.cursor = Math.min(Math.max(t, this.M.t0), this.M.t1);
    if (this.cursor < this.t0 || this.cursor > this.t0 + this.span) this.center(this.cursor);
    this.draw(); return this;
  }
  // A large dump read as it is needed (the VS Code tab: sva vcd --codes of its FST): the rows on the screen whose changes
  // are not read yet, asked for at once after a frame; their waves drawn when they come
  lazyAsk(lay, oy, h) {
    if (!this.lazy || !this.opts.loadCodes) return;
    const want = new Set();
    for (const o of lay) if (o.y + o.h >= oy && o.y <= oy + h) for (const r of lazyOf(this.M, o.row.orig || o.row)) if (!this.lazyWait.has(r)) want.add(r);
    if (want.size) this.need([...want]);
  }
  // The whole history of some rows for a feature that needs all of it (the FSM panel, the cycles, the gaps, assertions and
  // expressions, Save as WaveLens): read as needed (need), then a row held in part (a busy signal of a large dump) read whole
  // when it changes at most lazyWhole times over the dump (a row as any other from then on, its summary dropped); one that
  // changes more: refused, an error naming it and `what` (once said, not read again) -> this
  // inPart: the ones too busy are left held in part, no error (the gaps: by their summary)
  async needWhole(rows, what, inPart = false) {
    await this.need(rows);
    const M = this.M, S = this.S, sigs = new Set();
    for (const r0 of rows) { const q = r0.orig || r0, r = wholeOf(M, q.dupOf || q.of || q);
      if (r.type === 'sig') sigs.add(r);
      else if (r.type === 'group' && r.sig && !r.sig.struct) sigs.add(r.sig);   // a packed struct of the types: its own signal
      else if (r.type === 'group' && r.sig) M.rows.slice(M.rows.indexOf(r) + 1, r.last + 1).filter(k => k.type === 'sig').forEach(k => sigs.add(k)); }
    // a row whose read failed (an answer that left it out, an error): nothing to compute over, said (review 2026-11-13 B-07)
    const unread = [...sigs].filter(r => r.lazy || r.unread);
    if (unread.length && !inPart) throw new Error(`${unread[0].full}${unread.length > 1 ? ` (and ${unread.length - 1} more)` : ''} not read` +
      `${unread[0].unread ? ': ' + unread[0].unread : ''}: ${what} needs it`);
    const part = [...sigs].filter(r => r.sum), no = part.filter(r => r.sum.part.n > S.lazyWhole), read = part.filter(r => !no.includes(r));
    if (read.length && this.opts.loadCodes) {
      // a row being read whole already (the cycles, the gaps asked again on every change of the data): that read waited for,
      // not another (review B-08)
      const Q = this.wholeQ || (this.wholeQ = new Map()), mine = read.filter(r => !Q.has(r));
      const theirs = [...new Set(read.filter(r => Q.has(r)).map(r => Q.get(r)))];
      const win = { from: Math.max(0, Math.floor(M.t0)), to: Math.ceil(M.t1), lod: 1, keep: S.lazyWhole };
      const job = (async () => {
        for (let i = 0; i < mine.length; i += 4) {   // a few at a time: each up to lazyWhole changes
          const some = mine.slice(i, i + 4), codes = new Set(some.flatMap(r => r.src.lazy || [])), text = await this.opts.loadCodes([...codes], win);
          if (!VIEWS.has(this) || this.root.waveView !== this) return;
          const got = fillRows(M, vcdSignals(vcdToWave(text, { name: this.opts.title, budget: Infinity }).doc.signal), codesWin(text), new Set(some), codes);
          for (const r of got) { r.an = null; if (this.partRows) this.partRows.delete(r); }
          if (got.length) { this.cmpTake(got); this.dataChanged(); this.invalidate(); }
        }
      })();
      mine.forEach(r => Q.set(r, job));
      try { await Promise.all([job, ...theirs]); } finally { mine.forEach(r => { if (Q.get(r) === job) Q.delete(r); }); }
      if (!VIEWS.has(this) || this.root.waveView !== this) return this;
      no.push(...read.filter(r => r.sum));
    }
    if (no.length && !inPart) throw new Error(this.partWhy(no, what));
    return this;
  }
  // why a feature cannot have every change of these rows (a large dump's busy signals)
  partWhy(rows, what) {
    const r = rows[0], n = r.sum ? r.sum.part.n : 0, more = rows.length > 1 ? ` (and ${rows.length - 1} more)` : '';
    return `${r.full}${more} changes ${n.toLocaleString('en')} times, more than lazyWhole (${this.S.lazyWhole.toLocaleString('en')}): ${what} ` +
      'needs every change of it, and this large dump is read by the window';
  }
  // A large dump's busy rows (held in part: r.part) on the screen, zoomed in past what they hold or scrolled out of it: their
  // window read again after WIN_DEBOUNCE ms (one read for the view and half a span each side: sva vcd --codes --from --to
  // --lod --keep), the read in flight that no longer covers the view stopped; meanwhile, and for the rows that left the
  // screen, their summary (r.sum): a draw never waits. The windows held: at most lazyHeld changes, the oldest dropped first
  winWant(lay, oy, h) {
    if (!this.opts.loadCodes || !this.M.rows.some(r => r.sum)) return;
    const S = this.S, span = this.span, t0 = this.t0, t1 = t0 + span, on = new Set();
    for (const o of lay) if (o.y + o.h >= oy && o.y <= oy + h) { const q = o.row.orig || o.row, s = q.dupOf || q.of || q; if (s.sum && !s.lazy) on.add(s); }
    const fresh = p => p.a <= t0 && p.b >= t1 && (p.exact || p.step <= 4 * span / S.lazyBuckets);
    let back = false;
    this.partRows = this.partRows || new Map();   // the rows holding a detail window -> when it came
    for (const [r] of this.partRows) {
      if (this.picHold && this.picHold.has(r)) continue;   // read for a picture being made (picRead)
      if (!on.has(r) || !(r.part && r.part.a <= t0 && r.part.b >= t1)) { this.toSum(r); back = true; } }
    if (back) this.dataChanged();
    const want = [...on].filter(r => !fresh(r.part));
    const ask = this.winAsk;
    if (ask && (!want.length || !(ask.a <= t0 && ask.b >= t1 && ask.step <= 4 * span / S.lazyBuckets))) { this.winAsk = null; if (ask.p.stop) ask.p.stop(); }
    clearTimeout(this.winT);
    const no = this.winNo;   // a read of this window failed: asked again once the view leaves it (or the dump is read again)
    if (no && no.a <= t0 && no.b >= t1 && no.step <= 4 * span / S.lazyBuckets) return;
    if (want.length && !this.winAsk) this.winT = setTimeout(() => this.winRead(), WIN_DEBOUNCE);
  }
  // before a frame: the busy rows whose window no longer covers the view back to their summary
  winBack() {
    if (!this.partRows || !this.partRows.size) return;
    const t0 = this.t0, t1 = t0 + this.span; let back = false;
    for (const [r] of this.partRows) {
      if (!(r.part && r.part.a <= t0 && r.part.b >= t1) && !(this.picHold && this.picHold.has(r))) { this.toSum(r); back = true; } }
    if (back) this.dataChanged();
  }
  // the busy rows of a large dump in a picture (all rows: the ones off the screen too) read for its time [a, b] as a window is
  // for the view (winRead), CODES_PORTION a read, and held for it (picHold: no frame takes them back to their summary until
  // the picture is made) -> a promise
  async picRead(rows, a, b) {
    const M = this.M, S = this.S, span = b - a, base = r => { const q = r.orig || r; return q.dupOf || q.of || q; };
    const fresh = p => p.a <= a && p.b >= b && (p.exact || p.step <= 4 * span / S.lazyBuckets);
    const list = [...new Set(rows.map(base))].filter(r => r.type === 'sig' && r.sum && !r.lazy && !fresh(r.part));
    this.picHold = new Set(list); this.partRows = this.partRows || new Map();
    if (!list.length || !this.opts.loadCodes) return;
    const win = { from: Math.max(0, Math.floor(a)), to: Math.ceil(b), lod: S.lazyBuckets, keep: S.lazyKeep };
    for (let i = 0; i < list.length; i += CODES_PORTION) {
      const some = list.slice(i, i + CODES_PORTION), codes = new Set(some.flatMap(r => r.src.lazy || [])), text = await this.opts.loadCodes([...codes], win);
      if (!VIEWS.has(this) || this.root.waveView !== this) return;
      // a row read whole meanwhile (needWhole: no summary left) is not made a window again
      const got = fillRows(M, vcdSignals(vcdToWave(text, { name: this.opts.title, budget: Infinity }).doc.signal), codesWin(text),
        new Set(some.filter(r => r.sum)), codes);
      const now = performance.now();
      for (const r of got) { r.an = null; if (r.part && !r.part.whole) this.partRows.set(r, now); else this.partRows.delete(r); }
      if (got.length) { this.cmpTake(got); this.dataChanged(); }
    }
  }
  // a row back to its summary (its window dropped)
  toSum(r) {
    if (r.sum) { r.tr = r.sum.tr; r.part = r.sum.part; r.an = null; rowsMade(this.M, new Set([r])); }   // its fields, a struct of it: again
    this.partRows.delete(r);
  }
  // the window of the view read for the busy rows on the screen (winWant), in one read; its answer taken while it is the
  // read wanted (not stopped, the viewer the same)
  winRead() {
    if (!VIEWS.has(this) || this.root.waveView !== this) return;
    const M = this.M, S = this.S, span = this.span, t0 = this.t0, lay = this.lay || [], oy = this.oy || 0, h = this.hc || 0, rows = new Set();
    for (const o of lay) if (o.y + o.h >= oy && o.y <= oy + h) { const q = o.row.orig || o.row, s = q.dupOf || q.of || q; if (s.sum && !s.lazy) rows.add(s); }
    const fresh = p => p.a <= t0 && p.b >= t0 + span && (p.exact || p.step <= 4 * span / S.lazyBuckets);
    const list = [...rows].filter(r => !fresh(r.part)).slice(0, CODES_PORTION);
    if (!list.length) return;
    const a = Math.max(Math.floor(M.t0), Math.floor(t0 - span / 2)), b = Math.min(Math.ceil(M.t1), Math.ceil(t0 + span * 3 / 2));   // whole ps
    const win = { from: Math.max(0, a), to: b, lod: S.lazyBuckets, keep: S.lazyKeep };
    const codes = new Set(list.flatMap(r => r.src.lazy || [])), p = this.opts.loadCodes([...codes], win);
    const ask = this.winAsk = { a, b, step: (b - a) / S.lazyBuckets, p };
    p.then(text => {
      if (this.winAsk !== ask || !VIEWS.has(this) || this.root.waveView !== this) return;
      this.winAsk = null; this.winNo = null;
      // a row read whole meanwhile (needWhole: its summary dropped) stays whole, not a window again (a race of 0.58)
      const only = new Set(list.filter(r => r.sum));
      const got = fillRows(M, vcdSignals(vcdToWave(text, { name: this.opts.title, budget: Infinity }).doc.signal), codesWin(text), only, codes);
      const now = performance.now();
      for (const r of got) { r.an = null; if (r.part && !r.part.whole) this.partRows.set(r, now); else this.partRows.delete(r); }
      // the windows held at most lazyHeld changes: the oldest back to their summary
      let held = 0; const old = [...this.partRows].sort((x, y) => y[1] - x[1]);
      for (const [r] of old) { held += r.tr.length; if (held > S.lazyHeld && !(this.picHold && this.picHold.has(r))) this.toSum(r); }   // (B-27)
      if (got.length) { this.cmpTake(got); this.dataChanged(); }
      this.invalidate();
    }, e => {
      if (this.winAsk === ask) this.winAsk = null;
      if (e && e.stopped || !VIEWS.has(this)) return;
      this.winNo = { a, b, step: ask.step };
      this.readSaid(e, 'reading a window of the signals: ', false);
    });
  }
  // a read of the dump that failed said (the toast too unless toast false) -> its text; the dump changed on disk: what to
  // do about it, said once (every read after it fails the same way)
  readSaid(e, what, toast = true) {
    const src = this.opts.dumpSrc, m = dumpErr(e, src || { name: this.opts.title }, src && src.handle);
    if (bigChanged(e)) { if (this.changedSaid) return m; this.changedSaid = true; toast = true; }
    if (toast) this.toast(what + m);
    this.logError(e, what + m);
    return m;
  }
  // the changes of these rows read (the ones not read yet; a row asked for already: that read) -> a promise, when they are
  // there; the assertions, the FSM panel and the commands ask for theirs this way. A read that failed is not run again on
  // every draw: its rows wait for the dump read again (⟳, R; bughunt B-20); an answer for a viewer gone (destroyed, another
  // on its element) is dropped (B-21)
  need(rows) {
    // a row an answer left out is asked again when a feature or a command needs it (here), never by a draw (lazyAsk: it is
    // still in lazyWait); a row whose read failed waits for the dump read again
    const M = this.M, all = new Set(rows.flatMap(r => lazyOf(M, r.orig || r)));
    for (const r of all) if (r.unread === LEFT_OUT) { r.unread = null; this.lazyWait.delete(r); }
    const ask = [...all].filter(r => !this.lazyWait.has(r) && !r.unread);
    if (ask.length && this.opts.loadCodes) {
      // in portions, one read at a time: a dense clock's read does not hold back the rows after it (stage 2 R4)
      for (let i = 0; i < ask.length; i += CODES_PORTION) {
        const part = ask.slice(i, i + CODES_PORTION);
        const p = this.lazyQ = (this.lazyQ || Promise.resolve()).then(() => this.readRows(part));
        for (const r of part) this.lazyWait.set(r, p);
      }
    }
    return Promise.all([...all].map(r => this.lazyWait.get(r)).filter(Boolean)).then(() => this);
  }
  // One read of some lazy rows: the whole dump as a summary (sva vcd --codes --from --to --lod --keep: a signal that changes
  // more than lazyKeep times is reduced to lazyBuckets buckets and its row holds it in part: fillRows). A row the answer
  // leaves out, or a read that failed: r.unread, said on the row and not asked again until the dump is read again (no read
  // on every draw); a stopped read: nothing said
  async readRows(rows) {
    const M = this.M, S = this.S, gone = () => !VIEWS.has(this) || this.root.waveView !== this;
    if (gone()) return [];
    const win = { from: Math.max(0, Math.floor(M.t0)), to: Math.ceil(M.t1), lod: S.lazyBuckets, keep: S.lazyKeep };
    try {
      const codes = new Set(rows.flatMap(r => r.src.lazy || [])), text = await this.opts.loadCodes([...codes], win);
      if (gone()) return [];
      const got = fillRows(M, vcdSignals(vcdToWave(text, { name: this.opts.title, budget: Infinity }).doc.signal), codesWin(text), null, codes);
      for (const r of rows) if (r.lazy) r.unread = LEFT_OUT;
      if (got.length) { this.cmpTake(got); this.dataChanged(); }
      this.warpMemo = null; this.invalidate();   // (the gaps waiting for them: no more, B-13)
      return got;
    } catch (e) {
      if (gone() || e.stopped) return [];
      const m = this.readSaid(e, 'reading the signals: ');
      for (const r of rows) if (r.lazy) r.unread = m;
      this.warpMemo = null; this.invalidate();
      return [];
    }
  }
  // the changes of some rows are others (read late, a compare's B shown or not): what the viewer made of them made again —
  // the clock and its cycles, the FSMs, the gaps' warp, the range, the value column (bughunt B-18, B-19)
  dataChanged() {
    this.clkMemo = null; this.cycMemo = null; this.fsmSt = null; this.warpMemo = null; this.rangeKey = null; this.valsAt = null; this.gapNo = null;
    if (this.fsmP) this.fsmP.render(true);
  }
  invalidate() { // one redraw in the next frame, however many changes ask for it
    if (!this.inv) this.inv = requestAnimationFrame(() => { this.inv = 0; if (this.root.isConnected && VIEWS.has(this)) this.draw(); });
  }
  // the tooltip of a signal at t: its value there, the change into it and the next change ("prev → value @ t")
  valueTip(r, t) {
    const pt = partOf(r), d = pt && denseAt(pt, t, t);
    if (pt && (d || t < pt.a || t > pt.b)) {
      return `${r.name}: ${d ? d[2].toLocaleString('en') + ' changes in this stretch' : 'not read here'} (a large dump read by the window): zoom in` +
        this.cmpTip(r, t);
    }
    const a = r.tr, i = lastLE(a, t), txt = o => o.k === '=' ? vtext(r, o, this.S.radix) : o.k;
    if (i < 0) return `${r.name}: no value yet${this.cmpTip(r, t)}`;
    const o = a[i], p = a[i - 1], n = a[i + 1];
    return `${r.name} = ${txt(o)}` + (p ? `\n${txt(p)} → ${txt(o)} @ ${this.when(o.t)}` : '') + (n ? `\nnext ${txt(n)} @ ${this.when(n.t)}` : '') +
      this.cmpTip(r, t);
  }
  // a row's value at the cursor, at the second cursor, and the change between them: "0x04 · 0x40 · +0x3c"
  valueTwo(sig, both = false) {   // both: the change in both forms, modulo and signed (the title)
    const a = String(this.valueAt(sig, this.cursor)), b = String(this.valueAt(sig, this.cursor2));
    if (sig.value || !sig.tr || a === '…' || b === '…') return `${a} · ${b}`;
    const o = t => { const i = lastLE(sig.tr, t); return i < 0 ? null : sig.tr[i]; };
    const d = cursorDiff(sig, o(this.cursor), o(this.cursor2), this.S.radix, both);
    return d.includes(' → ') ? d : `${a} · ${b} · ${d}`;   // an enum's names: the change says both
  }
  // after a jump to t on a large dump: the row selected (else the rows drawn) whose value there is a busy stretch's summary ("…")
  // need a narrower window: zoomed to one the reader holds change by change (lazyKeep), said; the link kept the window wide and
  // most rows showed "…" (check 2026-11-23 L-02) -> whether it zoomed
  zoomExact(t) {
    let want = Infinity;
    for (const r of this.sel ? [this.sel] : this.vis || []) {
      const p = partOf(r), d = p && denseAt(p, t, t);
      if (d && d[2] > 0) want = Math.min(want, ((d[1] - d[0]) * (this.S.lazyKeep || 16384)) / d[2] / 4);
    }
    if (!(want < this.span)) return false;
    this.span = Math.max(want, this.minSpan); this.center(t);
    this.toast(`zoomed in to ${this.fmtLen(this.span, this.span / 10, this.span)}: the values at the cursor read change by change here`);
    return true;
  }
  // the value a row had just before t when it changes exactly at t ('' none): what a $display at that clock edge printed (it runs
  // before the edge's updates; the dump and the column hold the value after: check 2026-11-23 L-03)
  valueBefore(sig, t) {
    if (!sig.tr || sig.value) return '';
    const p = partOf(sig); if (p && (t < p.a || t > p.b || denseAt(p, t, t))) return '';
    const i = lastLE(sig.tr, t), o = sig.tr[i], q = sig.tr[i - 1];
    if (!o || !q || Math.abs(o.t - t) > timeEps(t)) return '';
    return q.k === '=' ? vtext(sig, q, this.S.radix) : q.k;
  }
  valueAt(sig, t) {
    if (sig.value) return plugSafe(sig.value, this, 'a plugin\'s value', sig, t) ?? '';
    if (!sig.tr) return '';
    // a row held in part (a large dump read by the window): outside what it holds, or in a dense span, not known here
    const p = partOf(sig); if (p && (t < p.a || t > p.b || denseAt(p, t, t))) return '…';
    const i = lastLE(sig.tr, t); if (i < 0) return '';
    const o = sig.tr[i]; return o.k === '=' ? vtext(sig, o, this.S.radix) : o.k;
  }
  // The canvas covers only the rows in view (any number of rows; a browser canvas is at most ~32k px tall): it is sticky
  // in a column as tall as all rows, and draws the layout shifted by oy = its offset in that column. The axis stays on top.
  // draw = size (the canvas and its offset) + paintFrame (the pixels) + syncReadouts (the cursor line, fields, values).
  draw() {
    if (this.held) { this.held.draw = true; return; }
    this.barSync();   // the bar's buttons by the state (Last, ⇔, the marks' walk, the radix …): when it changed
    if (this.laneKey !== laneKey(this.bms, this.arrows, this.laneMarks())) {   // a bookmark, a marker or an arrow label changed: its lane?
      this.laneKey = laneKey(this.bms, this.arrows, this.laneMarks());
      const lanes = arrowLanes(this.vis, this.bms, this.S.arrowLabels === 'lane' ? this.arrows : [], this.laneMarks());
      if (this.laneSig !== JSON.stringify([...lanes])) this.renderNames();
    }
    this.warpSync();
    const lay = this.lay = this.layout();
    if (this.wcol.style.height !== lay.H + 'px') this.wcol.style.height = lay.H + 'px';
    if (this.sel && !this.vis.includes(this.sel)) { this.sel = null; if (this.mods) this.mods.render(); }   // folded away (the panel's ● goes)
    this.winBack();   // a busy row whose window no longer covers the view: drawn from its summary in this frame
    if (this.printing) this.paintPrint(lay);
    else { const f = this.size(lay); this.names.slide(f.oy, f.Hc); this.bmGeo = this.paintFrame(this.canvas, f.W, f.Hc, f.oy, lay, true, f.dpr);
      this.lazyAsk(lay, f.oy, f.Hc); this.winWant(lay, f.oy, f.Hc); this.hsbPlace(f); }
    if (this.askPlace) this.askPlace();   // a bookmark's box follows its row
    this.syncReadouts();
    if (this.cmp || this.cmpPick) this.cmpStaleShow();   // Compare lit once the window moved from the one compared
  }
  size(lay) { // the canvas: as wide as its column, as tall as the rows in view (at least the axis and a little more)
    const c = this.canvas, dpr = window.devicePixelRatio || 1, H = lay.H, hdr = this.hdrH;
    // the bar's height: with the page it sticks over the rows; in the viewer's own scroll box the box leaves room for it in the window
    const own = this.root.classList.contains('wv-scroll'), bar = this.root.querySelector('.bar').offsetHeight, bh = own ? 0 : bar;
    if (this.barH !== bar) { this.barH = bar; this.root.style.setProperty('--wv-bar-h', bar + 'px'); }
    // with the page: no taller than the rows left under the bar, so at their end the canvas gets shorter and its axis
    // stays under the bar while a row is in sight (the bar sticks on over the notes below)
    const W = c.getBoundingClientRect().width || 600, w = !own && this.wcol.getBoundingClientRect();
    const view = own ? this.bodyEl.clientHeight : Math.min(window.innerHeight - bh, w.bottom - Math.max(bh, w.top));
    const Hc = this.hc = Math.max(Math.min(H, hdr + 40), Math.min(H, own ? view || H : view > 0 ? view : window.innerHeight - bh));   // gone above: as before
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(Hc * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(Hc * dpr);
      c.style.height = Hc + 'px'; }
    const oy = this.oy = Math.max(0, Math.min(H - Hc, c.getBoundingClientRect().top - this.wcol.getBoundingClientRect().top));
    return { W, Hc, oy, dpr };
  }
  // one frame on canvas c (W × Hc px) showing the layout from oy down; top: with the time axis (a print page below the
  // first has none). Returns the bookmark geometry for the hit tests.
  paintFrame(c, W, Hc, oy, lay, top, dpr) {
    const hdr = top ? this.hdrH : 0, M = this.M;
    const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const P = new CanvasPainter(g, getComputedStyle(this.root), this.S, dpr);
    P.rect(0, 0, W, Hc, 'panel');
    const F = this.wf, k = W / this.span, X = F ? F.X : t => (t - this.t0) * k, tB = this.t0 + this.span;
    const ah = this.S.headerHeight, cy = top && this.cycData();   // the time axis, the cycles' band under it
    const WP = F && warpParts(F);   // the gaps on the waves: what of them is in the window
    if (WP) { if (top) this.paintWarpHead(P, F, WP, Hc, ah, cy); }
    else {
      if (top) paintAxis(P, { from: this.t0, span: this.span, xL: 0, xR: W, y: 0, h: ah, yEnd: Hc, X, timed: M.timed, tick: M.tick, every: 1 });
      if (cy) paintCycles(P, { xL: 0, xR: W, y: ah, h: CYC_H, X, from: this.t0, to: tB, ups: cy.ups, iz: cy.iz });
      if (top && this.gapLive() && this.gapBand()) this.paintGapBand(P, null, null, ah + (cy ? CYC_H : 0));
    }
    const shown = lay.filter(o => o.y + o.h > oy + hdr && o.y < oy + Hc);
    g.save(); g.beginPath(); g.rect(0, hdr, W, Hc - hdr); g.clip(); g.translate(0, -oy);   // rows: layout coordinates, under the axis
    const late = [], sel = this.selRun && this.selRun.size ? new Set([...this.selRun, this.sel]) : this.sel;
    const body = (p, q, xa, xb, to, bg = false) => paintBody(P, M, shown, X, p, q, xa, xb, this.hl, sel, lay, this.band, to, r => this.strokeOf(r),
      r => this.collapsed.has(r.id), bg);
    const rowY = WP ? this.paintWarpBody(P, F, WP, body, late, shown, oy, Hc, hdr) : body(this.t0, tB, 0, W, late);
    const top1 = shown.find(o => o.y + o.h > oy + hdr), yl = top1 && top1.row.type === 'lane' && top1.y <= oy + hdr + 1 ? top1.y + top1.h : oy + hdr;
    paintTimeMarks(P, this.timeMarks(), X, this.t0, tB, oy + hdr, oy + Hc, this.span / W, Math.max(yl, oy + hdr + spanLabelH(this.spans, this.t0, tB)));
    paintSpans(P, this.spans, X, this.t0, tB, shown, oy + hdr, oy + Hc);
    const tags = paintMarkers(P, this.markers, X, this.t0, tB, oy + hdr, oy + Hc, laneY(lay, this.S.laneHeight));
    const dtags = paintDeltas(P, this.deltaList(), X, this.t0, tB, laneY(lay, this.S.laneHeight), oy + hdr, d => this.deltaText(d), true);
    if (!WP) this.paintDiff(P, shown, X, this.t0, tB);   // a second dump compared (diff.js): where it differs
    g.restore();
    if (this.cursor >= this.t0 && this.cursor <= tB) P.path([['M', X(this.cursor), 0], ['L', X(this.cursor), Hc]], { stroke: 'acc', w: 1.2 });
    this.paintMeasures(P, X, this.t0, tB, 0, W, 0, Hc, top ? [0, ah] : null);
    if (top) this.paintRunTag(P, W, 0, ah);   // which run of a compare the waves show
    // alt+drag
    if (this.box) { const [a, ya, b, yb] = this.box; P.path([['M', a, ya - oy], ['L', b, ya - oy], ['L', b, yb - oy], ['L', a, yb - oy], ['Z']],
      { stroke: 'acc', w: 1.2, dash: [4, 3] }); }
    // middle-button drag
    if (this.zband) { const [a, b] = this.zband.map(X).sort((p, q) => p - q); P.rect(a, 0, b - a, Hc, 'acc', 0.15);
      P.path([['M', a, 0], ['L', a, Hc], ['M', b, 0], ['L', b, Hc]], { stroke: 'acc', w: 1 }); }
    // plugin overlays over the cursor
    if (late.length) { g.save(); g.beginPath(); g.rect(0, hdr, W, Hc - hdr); g.clip(); g.translate(0, -oy); late.forEach(f => f()); g.restore(); }
    g.save(); g.translate(0, -oy);
    const geo = paintBookmarks(P, this.bms, this.arrows, X, this.t0, tB, rowY, oy + hdr, oy + Hc, oy + this.S.headerHeight / 2, this.rubber,
      laneY(lay, this.S.laneHeight), arrowFill(M, M.rows));
    g.restore();
    geo.tags = tags; geo.dtags = dtags;
    return geo;
  }
  // the second cursor (dashed, its Δ on a tag) and the measured range (shaded, its ends dashed, its Δ on a tag): on the
  // screen and in the picture (toSVG); X: time -> x, the waves from xL to xR and yA to yB, tag: [y, h] of the axis band
  paintMeasures(P, X, t0, t1, xL, xR, yA, yB, tag, picture = false) {   // picture: a range that is the whole picture is not shaded
    const box = (lx, tw, t, col, size) => { const [ty, th] = tag; P.rect(lx, ty + 3, tw, th - 6, 'panel');
      P.path([['M', lx, ty + 3], ['L', lx + tw, ty + 3], ['L', lx + tw, ty + th - 3], ['L', lx, ty + th - 3], ['Z']], { stroke: col, w: 1 });
        P.text(lx + tw / 2, ty + th / 2, t, { anchor: 'middle', size, fill: col }); };
    if (this.cursor2 != null && this.cursor2 >= t0 && this.cursor2 <= t1) {
      const x2 = X(this.cursor2), t = this.delta2(), tw = P.measure(t, { size: 10.5 }) + 10;
      P.path([['M', x2, yA], ['L', x2, yB]], { stroke: 'cursor2', w: 1.2, dash: [5, 3] });
      if (tag && !this.range) box(Math.min(Math.max(x2 + 4, xL + 2), xR - tw - 2), tw, t, 'cursor2', 10.5);
    }
    if (this.range && this.range[1] >= t0 && this.range[0] <= t1) {
      const [a, b] = this.range.map(t => Math.min(Math.max(X(t), xL - 1), xR + 1)), t = this.rangeText(), tw = P.measure(t, { size: 11 }) + 10;
      if (!(picture && this.range[0] <= t0 && this.range[1] >= t1)) { P.rect(a, yA, b - a, yB - yA, 'acc', 0.1);
        P.path([['M', a, yA], ['L', a, yB], ['M', b, yA], ['L', b, yB]], { stroke: 'acc', w: 1, dash: [4, 3] }); }
      if (tag) box(Math.min(Math.max((a + b) / 2, xL + tw / 2 + 2), xR - tw / 2 - 2) - tw / 2, tw, t, 'acc', 11);
    }
  }
  // print: every row, not only the ones in view — the layout in pages of canvases (at most 8000 px each) over the
  // column, at twice the screen's resolution; afterprint gives the screen canvas back
  paintPrint(lay) {
    const PAGE = 8000, W = this.canvas.getBoundingClientRect().width || this.wcol.clientWidth || 600, dpr = Math.max(2, window.devicePixelRatio || 1);
    this.wcol.querySelectorAll('canvas.wv-print').forEach(c => c.remove());
    for (let y = 0; y < lay.H; y += PAGE) {
      const h = Math.min(PAGE, lay.H - y), c = document.createElement('canvas');
      c.className = 'wv-print'; c.width = Math.round(W * dpr); c.height = Math.round(h * dpr); c.style.cssText = `top:${y}px;height:${h}px`;
      this.wcol.appendChild(c);
      this.paintFrame(c, W, h, y, lay, y === 0, dpr);
    }
  }
  print(on) { this.printing = on; if (!on) this.wcol.querySelectorAll('canvas.wv-print').forEach(c => c.remove()); this.draw(); }
  // the bar's readout in its pieces (each '' or " · …" after the first): one line cut with … (the whole in its title), so a
  // longer text (another signal the range follows) never wraps the head and moves the waves; a narrow bar gives each piece a
  // line of its own (wavelens.css), its " · " hidden: the lines come and go with the pieces, never with the length of a text
  readout(parts) {
    const el = this.curEl; let ps = this.curPs;
    if (!ps || ps[0].parentNode !== el) { el.textContent = ''; ps = this.curPs = parts.map(() => { const s = document.createElement('span'); s.className = 'cp';
      const sep = document.createElement('span'); sep.className = 'cs'; s.append(sep, document.createTextNode('')); el.append(s); return s; }); }
    parts.forEach((t, i) => { const s = ps[i], sep = t.startsWith(' · '); s.hidden = !t;
      s.firstChild.textContent = sep ? ' · ' : ''; s.lastChild.data = sep ? t.slice(3) : t; });
    el.title = parts.join('');
  }
  syncReadouts() { // the cursor fields, the cursor and span readout, the value column; the events of what changed
    const M = this.M, fire = (name, detail) => this.root.dispatchEvent(new CustomEvent('wavelens:' + name, { detail }));
    if (this.evCursor !== this.cursor) { this.evCursor = this.cursor; fire('cursor', { t: this.cursor }); }
    if (this.evT0 !== this.t0 || this.evSpan !== this.span) { this.evT0 = this.t0; this.evSpan = this.span; fire('view', { t0: this.t0, span: this.span }); }
    if (this.evSel !== this.sel) { this.evSel = this.sel; fire('select', { row: this.sel }); }
    this.syncCursorFields();
    const view = M.timed ? fmtTime(this.span, this.span / 10, this.span) : this.span.toFixed(1) + ' cycles';
    this.readout(['cursor ' + this.fmtCursor(this.cursor) + ' · view ' + view,
      this.cursor2 != null ? ' · cursor 2 ' + this.fmtCursor(this.cursor2) + ' · ' + this.delta2() : '', this.range ? ' · ' + this.rangeText() : '',
      this.cycText(), this.gapReadout()]);
    // the bookmarks' Δ to the cursor; the bookmarks and markers at the cursor marked in their lists, as an assertion's attempt is
    if ((this.bms.length || this.umarks.length) && (this.dtAt !== this.cursor || this.dtGen !== this.notesGen)) {
      this.dtAt = this.cursor; this.dtGen = this.notesGen;
      for (const li of this.notesEl.querySelectorAll('li[data-n]')) { const b = this.bms.find(x => x.n === +li.dataset.n); if (!b) continue;
        const d = b.t - this.cursor, el = li.querySelector('.dt'); li.classList.toggle('here', d === 0);
        el.textContent = d === 0 ? '' : `${d < 0 ? '−' : '+'}${this.fmtLen(Math.abs(d), Math.abs(d) / 1000 || 1, Math.abs(d) || 1)}`; }
      for (const li of this.notesEl.querySelectorAll('li[data-k]')) {
        const m = this.umarks[+li.dataset.k]; li.classList.toggle('here', !!m && m.t === this.cursor); }
    }
    if (this.fsmP) this.fsmP.values();   // the FSM panel's states at the cursor
    const at = this.cursor2 == null ? this.cursor : `${this.cursor}|${this.cursor2}`;
    if (this.valsAt !== at || this.valsGen !== this.namesGen || this.valsRadix !== this.S.radix) {   // value column: only when it changes
      this.valsAt = at; this.valsGen = this.namesGen; this.valsRadix = this.S.radix;
      let vi = 0;
      for (const r of this.valRows) {   // a struct's row: its whole value; two cursors: the value at each and the change, A · B · Δ
        const el = this.vals[vi++], s = r.sig || r, v = this.cursor2 == null ? this.valueBoth(s, this.cursor) : this.valueTwo(s);
        const w = v.length > 14 && v.includes(' ≠ ') ? v.split(' ≠ ')[0] : v;
        const was = this.cursor2 == null ? this.valueBefore(s, this.cursor) : '';   // the cursor on its change: the value before, in the title
        const tip = this.cursor2 == null ? (was ? `${v}\nchanged here: ${was} → ${v} (a $display at this edge printed ${was})` : v) : this.valueTwo(s, true);
        if (el.textContent !== w || el.title !== (tip.length > 6 ? tip : '')) { el.textContent = w; el.title = tip.length > 6 ? tip : ''; }
        el.classList.toggle('two', this.cursor2 != null); el.classList.toggle('edge', !!was);
      }
    }
  }
  setTheme(name) { applyLook(this.root, name || 'auto', null); this.draw(); return this; }
  // the bar's ◐: the page's next theme (auto, light, white, dark), kept in this browser; a host takes it instead
  // (wavelens:theme, cancelled: the VS Code tab opens its list of themes)
  themeNext(to) {   // to: that theme (⚙ Theme ▸), else the next one
    if (!this.root.dispatchEvent(new CustomEvent('wavelens:theme', { bubbles: true, cancelable: true, detail: { view: this, theme: to } }))) return this;
    const h = document.documentElement, now = THEMES.includes(h.dataset.theme) ? h.dataset.theme : 'auto';
    const next = THEME_CYCLE.includes(to) ? to : THEME_CYCLE[(THEME_CYCLE.indexOf(now) + 1) % THEME_CYCLE.length];
    setTheme(next); try { localStorage.setItem('wavelens-theme', next); } catch (e) { /* not kept */ }
    this.toast(`theme: ${next}${next === 'auto' ? ' (the system\'s light or dark)' : ''}`); return this;
  }
  setColors(map) { applyLook(this.root, undefined, map); this.draw(); return this; }
  // the viewer leaves: observers, window listeners and pending frames go; plugins hear wavelens:destroy and take their part
  destroy() {
    if (!VIEWS.has(this)) return;
    this.ro.disconnect(); this.ac.abort();   // every listener on the root, the window and the document
    if (this.stripRO) this.stripRO.disconnect(); cancelAnimationFrame(this.stripRaf);
    this.help(false);
    cancelAnimationFrame(this.raf); cancelAnimationFrame(this.inv); clearTimeout(this.toastT); clearTimeout(this.gapTypeT);
    clearTimeout(this.winT); if (this.winAsk && this.winAsk.p.stop) this.winAsk.p.stop();   // a window of a large dump being read: stopped
    if (ACTIVE.view === this) ACTIVE.view = null;
    this.closeMenu(); if (this.mods) { this.mods.ac.abort(); this.mods.el.remove(); } if (this.fsmP) { this.fsmP.ac.abort(); this.fsmP.el.remove(); }
    VIEWS.delete(this);
    this.root.dispatchEvent(new CustomEvent('wavelens:destroy'));
    if (this.root.waveView === this) delete this.root.waveView;
  }
}
