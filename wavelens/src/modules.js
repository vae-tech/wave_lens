/* wavelens/src/modules.js — the Modules panel (t): the page's modules as a tree, without signals. A click goes to a
   module's signals; a box over the tree (ctrl / shift+click, Space, Only matches) keeps Only those modules on the waves. */

/* ---------------- Only: the modules kept on the waves ---------------- */
// Only (state "only": {modules: [paths], on}; the command only): the waves keep the signals of the modules picked and of
// their submodules; the modules on the way to them stay as headers (their own signals go), every other module goes.
// A layer of its own: Hide stays as it is under it, the highlight comes back with the rows; paused (on: false) the set
// is kept and every module shows. Your groups stay whole, every signal of them whatever its module (groups: the setting
// onlyGroups, the Modules panel's "Your groups whole"; off: their signals by the module of the signal they show), the
// rows of plugins follow the module they are under; the ones above every module (ƒ expressions) stay. In the saved
// state, Save page and undo (groups there when not the page's setting), not in this browser's storage: a page opened
// again starts without it.
Object.assign(WaveView.prototype, {
  // the page's scopes (modules, interfaces …) in the model's order: its own groups, not the value of a struct or a union
  scopes() {
    if (!this.scopeL) this.scopeL = this.M.rows.filter(r => r.type === 'group' && this.M.groups[r.id] === r && r.kind !== 'struct' && r.kind !== 'union');
    return this.scopeL;
  },
  // the key Hide keeps for a row: its path; a signal whose path is a module's too ("tb.u0" both): "=" and its path, so hiding the
  // signal leaves the module and hiding the module leaves the signal (review 2026-12-01 B-05)
  hidKey(r) {
    if (!this.gPaths) this.gPaths = new Set(Object.values(this.M.groups).map(g => g.path));
    return r.type === 'sig' && this.gPaths.has(r.full) ? '=' + r.full : r.full;
  },
  scopeOf(path) { if (!this.scopeBy) this.scopeBy = new Map(this.scopes().map(g => [g.path, g])); return this.scopeBy.get(path) || null; },
  // the scope a row is in (a copy: the one of the signal it shows), the nearest one above it; null: none
  scopeOfRow(r) {
    const s = r && (r.orig || r.of || r), ids = this.scopeIds || (this.scopeIds = new Set(this.scopes().map(g => g.id)));
    if (!s || !s.anc) return null;
    if (s.type === 'group' && ids.has(s.id)) return s;
    for (let i = s.anc.length - 1; i >= 0; i--) if (ids.has(s.anc[i])) return this.M.groups[s.anc[i]];
    return null;
  },
  // The tree of the page's modules, made once: M.rows is never changed after the model is built, so this tree, scopes(), scopeOf()
  // and scopeOfRow()'s caches hold for the viewer's life (a new dump, ⟳, types: a new viewer) -> {nodes: Map(group id -> node), roots};
  // a node {g, up, kids, own, all, sigs}: its module (the group), parent and child modules, its own signals (a packed struct or
  // union one, its row the group's) and their count with its submodules (the Modules panel, the command modules, scopeTree)
  scopeNodes() {
    if (this.scopeN) return this.scopeN;
    const sc = this.scopes(), ids = new Set(sc.map(g => g.id)), G = this.M.groups, sw = new Map();
    const nodes = new Map(sc.map(g => [g.id, { g, up: null, kids: [], own: 0, all: 0, sigs: [] }]));
    for (const n of nodes.values()) { const a = n.g.anc.filter(id => ids.has(id)); n.up = a.length ? nodes.get(a[a.length - 1]) : null;
      if (n.up) n.up.kids.push(n); }
    const struct = id => G[id] && (G[id].kind === 'struct' || G[id].kind === 'union');
    for (const r of this.M.rows) {
      const own = r.anc.length ? r.anc[r.anc.length - 1] : null;   // a struct's field: its width counted into the struct's (union: the widest)
      if (r.type === 'sig' && own != null && struct(own)) { const w = sw.get(own) || 0;
        sw.set(own, G[own].kind === 'union' ? Math.max(w, r.width || 1) : w + (r.width || 1)); }
      if (!((r.type === 'sig' && r.tr) || (r.type === 'group' && struct(r.id))) || r.anc.some(struct)) continue;   // a struct: one signal
      const up = own != null && nodes.get(own); if (up) { up.own++; up.sigs.push(r); }
    }
    const roots = [...nodes.values()].filter(n => !n.up), sum = n => (n.all = n.own + n.kids.reduce((t, k) => t + sum(k), 0));
    roots.forEach(sum);
    return (this.scopeN = { nodes, roots, sw });
  },
  // the signals above every module (a $var before the first $scope or after the last $upscope; a dump with no scope: all of them) as
  // a node of the Modules panel, "(top)": no module (not in scopeTree, Only refuses it), its signals in the pane; null: none (review
  // 2026-12-01 B-09)
  topNode() {
    if (this.topN !== undefined) return this.topN;
    const ids = new Set(this.scopes().map(g => g.id)), G = this.M.groups, struct = id => G[id] && (G[id].kind === 'struct' || G[id].kind === 'union');
    const sigs = this.M.rows.filter(r => ((r.type === 'sig' && r.tr) || (r.type === 'group' && struct(r.id))) && !r.anc.some(struct) &&
      !r.anc.some(id => ids.has(id)));
    const g = { id: -1, path: '', name: '(top)', kind: 'top', anc: [], top: true };
    return (this.topN = sigs.length ? { g, up: null, kids: [], own: sigs.length, all: sigs.length, sigs } : null);
  },
  // the width of a row of a module's signals: a signal's, a packed struct's (its own row's, else its fields' together; a union: the widest)
  scopeWidth(r) { return r.type === 'group' ? (r.sig && r.sig.width) || this.scopeNodes().sw.get(r.id) || 1 : r.width || 1; },
  // the modules as data (the API; the command modules): [{path, name, kind, parent, own, all, kids: [their paths]}] in the model's order
  scopeTree() {
    return [...this.scopeNodes().nodes.values()].map(n => ({ path: n.g.path, name: n.g.name, kind: n.g.kind || 'module', parent: n.up ? n.up.g.path : null,
      own: n.own, all: n.all, kids: n.kids.map(k => k.g.path) }));
  },
  // a module's signals as the Modules panel lists them (its signals pane): the rows (a packed struct or union: its group), its own
  // (own false: with its submodules'), the filter's matches (as the find: parts of a name, a module before a dot), in the order sort:
  // decl (the dump's), name (the name under the module, numbers by value), width (the widest first) -> rows, or null: no such module
  scopeSignals(path, o = {}) {
    const g = typeof path === 'string' ? this.scopeOf(path) : path, nd = g && (g.top ? this.topNode() : this.scopeNodes().nodes.get(g.id));
    if (!nd) return null;
    let all = nd.sigs;
    if (o.own === false) { all = []; const walk = n => { for (const r of n.sigs) all.push(r); n.kids.forEach(walk); }; walk(nd); }
    const terms = String(o.filter ?? '').trim().split(/\s+/).filter(Boolean);
    all = terms.length ? all.filter(r => findRow(r, terms, this.M)) : all.slice();
    const sort = o.sort || 'decl';
    if (!SIG_SORTS.includes(sort)) throw new Error(`sort: ${SIG_SORTS.join(', ')}, not ${JSON.stringify(sort)}`);
    if (sort === 'name') { const C = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
      const k = new Map(all.map(r => [r, scopeRel(this, nd, r)]));
      all.sort((a, b) => C.compare(k.get(a), k.get(b))); }
    else if (sort === 'width') all.sort((a, b) => this.scopeWidth(b) - this.scopeWidth(a));   // (stable: the dump's order within a width)
    return all;
  },
  // module paths as Only keeps them: the known ones, in the model's order, none under another one of them
  onlyNorm(paths) {
    const gs = [...new Set(paths)].map(p => this.scopeOf(p)).filter(Boolean), ids = new Set(gs.map(g => g.id));
    return gs.filter(g => !g.anc.some(id => ids.has(id))).sort((a, b) => a.id - b.id).map(g => g.path);
  },
  onlyOn() { return !!(this.only && this.only.on); },
  // your groups whole under Only (onlyGrp: set by the panel's box or the command, else the setting onlyGroups)
  onlyGroups() { return this.onlyGrp ?? this.S.onlyGroups !== false; },
  onlyState() {
    if (!this.only) return null;
    const g = this.onlyGroups(); return { modules: [...this.only.modules], on: this.only.on, ...(g !== (this.S.onlyGroups !== false) ? { groups: g } : {}) };
  },
  // the groups Only keeps: inn — the modules picked and every group under them; path — the modules on the way to them
  onlyIds() {
    const key = this.only ? this.only.modules.join('\n') : '';
    if (this.onlyMemo && this.onlyMemo.key === key) return this.onlyMemo;
    const sel = new Set((this.only ? this.only.modules : []).map(p => this.scopeOf(p)).filter(Boolean).map(g => g.id)), inn = new Set(), path = new Set();
    for (const r of this.M.rows) if (r.type === 'group' && (sel.has(r.id) || r.anc.some(id => sel.has(id)))) inn.add(r.id);
    for (const id of sel) for (const a of this.M.groups[id].anc) if (!inn.has(a)) path.add(a);
    return (this.onlyMemo = { key, sel, inn, path, model: new Set(this.M.rows) });
  },
  // the rows of these (allRows) that Only keeps
  onlyKeep(rows) {
    const { inn, path, model } = this.onlyIds(), G = this.M.groups;
    const test = r => {
      if (r.type === 'group' && (path.has(r.id) || inn.has(r.id))) return true;
      let up = null;   // the nearest group above it of the page's (not a plugin's)
      for (let i = r.anc.length - 1; i >= 0 && up == null; i--) if (G[r.anc[i]] && model.has(G[r.anc[i]])) up = r.anc[i];
      return up != null ? inn.has(up) : !model.has(r);   // above every module: a plugin's rows stay, the page's top signals go
    };
    const whole = this.onlyGroups();   // your groups whole: every signal of them; else by the signal each shows
    return rows.filter(r => r.user || (r.ug ? whole || test(r.orig) : test(r) && (!r.of || test(r.of))));
  },
  // whether a row is in the view: not hidden, not left out by Only (folded away it still is)
  shown(r) {
    if (this.rowsStale) this.allRows();   // Hide changed in a run (its drawing held back)
    if (this.shownOf !== this.rowsAll) { this.shownOf = this.rowsAll; this.shownS = new Set(this.rowsAll || []); }
    return !!r && this.shownS.has(r);
  },
  // where a row is (review 2026-12-01 A-05; the command rows' view): 'in' the view, 'folded' (in it, under a folded module or group),
  // 'hidden' (Hide: itself, a module above it, your group of a copy), 'out' (left out by Only, the FSM layer, the find's Mask)
  rowWhere(r) {
    if (this.shown(r)) return r.anc.some(id => this.collapsed.has(id)) ? 'folded' : 'in';
    const H = this.hiddenRows, x = r.orig || r;
    return H.size && (H.has(this.hidKey(x)) || x.anc.some(id => H.has((this.M.groups[id] || {}).path)) || (r.ug && H.has(r.ug.full))) ? 'hidden' : 'out';
  },
  // Only set: {modules: [paths]} (they replace the set and turn it on, unless on says otherwise), {on: bool} (pause /
  // resume the set there is), {groups: bool} (your groups whole or by their signals' modules; kept with no set too);
  // null: every module again. open: the modules a gesture named (a box: every one it touched, the nested ones too),
  // opened on the waves with the modules on the way to them; Clear, pause and resume fold nothing
  setOnly(o) {
    if (o && o.groups != null) this.onlyGrp = !!o.groups;
    if (o == null) this.only = null;
    else {
      const mods = o.modules !== undefined ? this.onlyNorm([].concat(o.modules || [])) : this.only && this.only.modules;
      if (!mods) { if (o.groups != null) { this.onlyShow(); this.settingsChanged(); } return this; }
      this.only = { modules: mods, on: o.on !== undefined ? !!o.on : o.modules !== undefined || this.only.on };
    }
    if (o && o.open && o.open.length) this.onlyOpen(o.open);
    this.onlyMemo = null; this.allRows(); this.onlyFix();
    if (this.only && this.only.on && this.only.modules.length && this.only.modules.every(p => this.hiddenRows.has(p))) {
      this.toast('Only: what is left is hidden (Hidden ✕ in the bar shows it)'); }
    if (this.q) this.find(this.q, false, null, false); else { this.renderNames(); this.draw(); }   // the matches outside it counted again (no refolding)
    this.onlyShow(); return this;
  },
  // these modules opened in the names column, and the ones above them (the ones under them keep their folding; Hide stays).
  // The find's Open (every module folded but the way to its matches) is switched off first: its next search would fold
  // them again; the query and its highlight stay
  onlyOpen(paths) {
    const gs = [].concat(paths).map(p => this.scopeOf(p)).filter(Boolean); if (!gs.length) return;
    const off = this.findOpenOff(); if (off) { this.onlyNote = off; this.toast('Only: the modules picked are open' + off); }
    for (const g of gs) [...g.anc, g.id].forEach(id => this.collapsed.delete(id));
    this.foldTouched = true;
  },
  // the find's Open off, as its button does (its next search would fold again the modules opened now): the folding from
  // before the search back -> ' · the find's Open is off', or '' when it was not on
  findOpenOff() {
    if (!this.findOpen || !this.q) return '';
    this.findOpen = false; if (this.foldSaved) this.collapsed = this.foldSaved; this.foldSaved = null;
    this.root.querySelector('button[data-act=fopen]')?.setAttribute('aria-pressed', false);
    return ' · the find\'s Open is off';
  },
  // the sets of rows cleaned wherever rows go out of the view (Hide, Only, the FSM layer, the find's Mask, a bus's bits folded) or
  // are gone (a group of yours deleted or changed, a copy removed): the selection, the shift+click run, the anchors, the find's
  // place and the range's signal keep only rows in the view; the highlight keeps a hidden row (it comes back with it), not a gone
  // one (every row would stay dimmed for it). Call it after allRows()
  onlyFix() {
    const ok = r => this.shown(r);
    if (this.sel && !ok(this.sel)) this.sel = null;
    if (this.selRun.size) this.selRun = new Set([...this.selRun].filter(ok));
    for (const k of ['selAnchor', 'hlAnchor', 'fiRow']) if (this[k] && !ok(this[k])) this[k] = null;
    if (this.rangeRow && !ok(this.rangeRow)) { this.rangeRow = null; this.rangeKey = null; }
    if (this.picks.size) { const live = new Set(this.allRows(true));   // every row there is, the hidden ones too
      for (const r of [...this.picks.keys()]) if (!live.has(r)) this.picks.delete(r); }
    this.rangeSaid();   // its signal gone, or a state's range: wavelens:range
  },
  // the bar's Only: N modules ‖ (a click pauses it, ▶ resumes) and its ✕; the panel's marks
  onlyShow() {
    const p = this.root.querySelector('.bar button[data-act=onlyp]'), x = this.root.querySelector('.bar button[data-act=onlyx]'), o = this.only;
    if (p) { p.hidden = x.hidden = !o; if (o) { const n = o.modules.length, m = `${n} module${n === 1 ? '' : 's'}`;
      p.textContent = o.on ? `Only: ${m} ‖` : `Only paused: ${m} ▶`; p.setAttribute('aria-pressed', o.on); } }
    if (this.mods) this.mods.render();
  },
  // the matches of a search among the rows Only leaves out (hidden ones not counted)
  onlyOut(match) { return this.onlyOn() && this.rowsHid ? this.rowsHid.filter(r => r.type !== 'space' && !this.shown(r) && match(r)).length : 0; },
  // a module (its path or row) on the waves: opened with the modules above it, shown when hidden, its first signal (its
  // own, else of a submodule) selected in the middle; outside Only: Only paused (kept) to show it
  goScope(path) {
    if (path && path.top) { const t = this.topNode(); return t ? this.goSignal(t.sigs[0]) : this; }   // "(top)": its first signal (B-09)
    const g = typeof path === 'string' ? this.scopeOf(path) : path, M = this.M;
    if (!g) { this.toast(`no module "${path}"`); return this; }
    let why = '';
    if (this.onlyOn()) { const { inn, path: way } = this.onlyIds(); if (!inn.has(g.id) && !way.has(g.id)) { this.only.on = false; this.onlyMemo = null;
      why = ` · Only paused to show it (▶ in the bar)`; this.onlyShow(); } }
    let un = false;
    for (const p of [...g.anc.map(id => M.groups[id].path), g.path]) if (this.hiddenRows.delete(p)) un = true;
    if (un) { this.rowsStale = true; this.saveRows(); }
    if (why && this.q) this.find(this.q);   // the matches Only (and the Hide taken off) left out: found now
    [...g.anc, g.id].forEach(id => this.collapsed.delete(id));
    const rows = this.allRows(), sig = r => r.type === 'sig' && r.tr && !r.ug && r.anc.includes(g.id);
    const first = rows.find(r => sig(r) && r.anc[r.anc.length - 1] === g.id) || rows.find(sig);
    if (first) first.anc.forEach(id => this.collapsed.delete(id));
    this.foldTouched = true; this.onlyFix(); this.renderNamesNow();
    if (first) this.select(first); else this.draw();
    this.centerRow(first || g);
    this.toast((first ? g.path : `${g.path}: no signal in it or below`) + why);
    return this;
  },
  // a signal on the waves (the signals pane of Modules): shown (Hide and Only taken off its way), its modules open, selected
  // and in sight
  goSignal(r) {
    if (!r) return this;
    // a struct (a group of the Modules pane's signals): opened, its first field the one gone to (B-20)
    if (r.type === 'group') { const i = this.M.rows.indexOf(r); this.collapsed.delete(r.id);
      return this.goSignal(this.M.rows.slice(i + 1).find(x => x.type === 'sig' && x.anc.includes(r.id))); }
    const M = this.M; let un = false;
    for (const p of [...r.anc.map(id => M.groups[id] && M.groups[id].path).filter(Boolean), this.hidKey(r)]) if (this.hiddenRows.delete(p)) un = true;
    if (un) { this.rowsStale = true; this.saveRows(); }
    if (this.onlyOn() && !this.shown(r)) {
      this.only.on = false; this.onlyMemo = null; this.onlyShow(); this.toast(`${r.full} · Only paused to show it (▶ in the bar)`); }
    r.anc.forEach(id => this.collapsed.delete(id));
    this.foldTouched = true; this.onlyFix(); this.renderNamesNow();
    this.select(r); this.centerRow(r);
    return this;
  },
  // the Modules panel: open (and the selected signal's module found in it), closed (false), or as it is toggled
  modules(on = !this.mods, locate = false) {
    if (!on) { if (this.mods) this.mods.close(); return this; }
    if (!this.scopes().length && !this.topNode()) { this.toast('no modules on these waves'); return this; }
    if (!this.mods) this.mods = new Mods(this);
    if (locate) this.mods.locate(); else this.mods.focusRow();
    return this;
  },
  // the panel for a viewer made again over these waves (⟳, types applied, Forget: opts.modsAgain): all of it, or {open: false}
  modsKeep() { return this.mods ? this.mods.keep(true) : { open: false }; },
  // a state's "modules" (Mods.keep) on this viewer: the panel opened as it says, or closed (null, open false); no modules here: nothing
  modsSet(k) {
    if (!k || k.open === false) { if (this.mods) this.mods.close(); return this; }
    if (!this.scopes().length && !this.topNode()) return this;
    if (!this.mods) this.mods = new Mods(this);
    this.mods.take(k); return this;
  },
});

/* ---------------- the panel ---------------- */
// the panels over the viewer (Modules, State machines): a click on their text keeps the keys in them (the panel takes
// the focus); ↑ ↓ Home End from anywhere in one but a text field go to its tree; its header moves it, its edges and
// corners size it (the narrow screen's drawer: neither); where it was and its size kept for the next time it opens
const treeKey = (e, el) => !!e.target.closest('.mtr') || e.target === el || !!e.target.closest('.fdb') ||
  (/^(ArrowUp|ArrowDown|Home|End)$/.test(e.key) && !e.target.closest('textarea, select, input:not([type=checkbox])'));
const panelNarrow = el => getComputedStyle(el).position !== 'fixed' || matchMedia('(max-width: 600px)').matches;
function panelPlace(p, kind, box = (p.v.panelBox || {})[kind]) {
  const v = p.v, el = p.el;
  if (box && box.left) { Object.assign(el.style, { left: box.left, top: box.top, width: box.width || '', height: box.height || '' });
    panelFit(el); return; }
  const w = v.wcol.getBoundingClientRect(), pw = el.offsetWidth;
  el.style.left = Math.max(6, Math.min(w.right - pw - 12, innerWidth - pw - 6)) + 'px';
  el.style.top = Math.max(6, Math.min(Math.max(w.top, 0) + v.hdrH + 6, innerHeight - el.offsetHeight - 6)) + 'px';   // all of it in sight
}
// a panel back in the window (a smaller window since it was placed, or one made smaller while it is open)
function panelFit(el) {
  if (panelNarrow(el)) return;
  const b = el.getBoundingClientRect();
  el.style.left = Math.max(0, Math.min(b.left, innerWidth - Math.min(b.width, innerWidth))) + 'px';
  el.style.top = Math.max(0, Math.min(b.top, innerHeight - Math.min(b.height, innerHeight))) + 'px';
}
function panelKeep(p, kind) {
  const s = p.el.style; (p.v.panelBox = p.v.panelBox || {})[kind] = { left: s.left, top: s.top, width: s.width, height: s.height };
}
function panelFrame(p, kind) {
  const el = p.el, head = el.querySelector('.mh'), sig = { signal: p.ac.signal };
  el.tabIndex = -1;
  window.addEventListener('resize', () => panelFit(el), sig);
  // a click in it whose button went with the panel's new rows (Only, Clear …): the focus back on the tree, not on the page
  el.addEventListener('click', () => setTimeout(() => { const f = document.activeElement;
    if (el.isConnected && (!f || f === document.body || f === document.documentElement)) p.focusRow(); }), sig);
  el.insertAdjacentHTML('beforeend', ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'].map(s => `<div class="rz rz-${s}" data-rz="${s}"></div>`).join(''));
  // a drag by the header (move) or an edge or corner (size), the pointer captured; the end: kept, the keys in the panel
  const drag = (e, at, mv) => {
    at.setPointerCapture(e.pointerId);
    const up = () => { for (const [t, f] of [['pointermove', mv], ['pointerup', up], ['pointercancel', up]]) at.removeEventListener(t, f);
      panelKeep(p, kind); if (!el.contains(document.activeElement) || document.activeElement === el) p.focusRow(); };
    at.addEventListener('pointermove', mv); at.addEventListener('pointerup', up); at.addEventListener('pointercancel', up);
  };
  head.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('button') || panelNarrow(el)) return;
    const b = el.getBoundingClientRect(), dx = e.clientX - b.left, dy = e.clientY - b.top;
    drag(e, head, ev => { el.style.left = Math.min(Math.max(ev.clientX - dx, 0), innerWidth - 60) + 'px';
      el.style.top = Math.min(Math.max(ev.clientY - dy, 0), innerHeight - 30) + 'px'; });
  }, sig);
  el.addEventListener('pointerdown', e => {
    const h = e.target.closest('[data-rz]'); if (!h || e.button !== 0 || panelNarrow(el)) return;
    e.preventDefault(); e.stopPropagation();
    const s = h.dataset.rz, b = el.getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY, cs = getComputedStyle(el);
    // the CSS's least and greatest size (96vw × 92vh: the inline size never overrides them, so a narrow window's drawer
    // and a smaller window keep their own)
    const minW = parseFloat(cs.minWidth) || 220, minH = parseFloat(cs.minHeight) || 160;
    const maxW = parseFloat(cs.maxWidth) || innerWidth, maxH = parseFloat(cs.maxHeight) || innerHeight;
    drag(e, h, ev => {
      const dx = ev.clientX - x0, dy = ev.clientY - y0; let { left, top, width, height } = b;
      if (s.includes('e')) width = Math.max(minW, Math.min(b.width + dx, innerWidth - b.left, maxW));
      if (s.includes('s')) height = Math.max(minH, Math.min(b.height + dy, innerHeight - b.top, maxH));
      if (s.includes('w')) { left = Math.min(Math.max(b.left + dx, 0, b.right - maxW), b.right - minW); width = b.right - left; }
      if (s.includes('n')) { top = Math.min(Math.max(b.top + dy, 0, b.bottom - maxH), b.bottom - minH); height = b.bottom - top; }
      Object.assign(el.style, { left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px' });
    });
  }, { capture: true, ...sig });
}

// One per viewer, over it (on a narrow screen a drawer at the side; not printed): its header moves it, its edges and
// corners size it. The tree has its own folding (the waves keep theirs), a fuzzy filter (the find's), the counts of signals (its own /
// with its submodules; a packed struct one signal), ● at the module of the selected signal. A click on a name goes there
// (goScope); a box drawn over names (4 px), ctrl+click / Space (one module in or out), shift+click (a run) set Only at
// once; the right button: a menu of the module. Keys: ↑ ↓ Home End, ← → fold / open (the parent / the first child),
// Enter go, Space, shift+↑ ↓, / the filter, t the selected signal's module, Esc closes it (a box: cancels it).
const MOD_H = 22;   // a row of the tree, px (the box and the keys count rows by it)
const SIG_SHOWN = 500;   // the signals pane draws at most this many (its filter finds the others)
const SIG_SORTS = ['decl', 'name', 'width'];   // the orders of a module's signals (scopeSignals, the pane, the command modules)
// a signal's name under a module of the tree (the pane's text): the names of the modules between, then its own (B-16: not its path
// cut by the module's length, which a page whose groups are not the dump's scopes makes wrong)
const scopeRel = (v, nd, r) => { const i = r.anc.indexOf(nd.g.id);
  return i < 0 ? r.full : r.anc.slice(i + 1).map(id => (v.M.groups[id] || {}).name).concat(r.name).join('.'); };
class Mods {
  constructor(v) {
    this.v = v; this.q = ''; this.fi = 0; this.anchor = null; this.key = ''; this.ac = new AbortController();   // a box's Esc on the document
    const T = v.scopeNodes(), top = v.topNode(); this.nodes = T.nodes; this.roots = T.roots;   // the tree: the viewer's (scopeNodes)
    if (top) { this.nodes = new Map(T.nodes).set(top.g.id, top); this.roots = T.roots.concat(top); }   // and "(top)", last (B-09)
    // the signals pane: its filter, submodules too, its order, the picked
    this.sq = ''; this.sub = false; this.sort = 'decl'; this.ssel = new Set(); this.sanchor = null;
    this.open = new Set([...this.nodes.values()].filter(n => !n.up || !n.up.up).map(n => n.g.id));   // two levels open
    const el = this.el = document.createElement('div'); el.className = 'wv-mods'; el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'modules');
    el.innerHTML = (`<div class="mh"><b>Modules</b><span class="mt">${esc(v.opts.title || v.M.title || '')}</span><button type="button" data-a="loc" ` +
        'title="The selected signal\'s module in the tree (t)">Locate</button><button type="button" data-a="x" aria-label="close" ' +
        'title="Close (Esc)">✕</button></div><div class="mf"><input type="search" class="mq" spellcheck="false" autocomplete="off" ' +
        'placeholder="Filter modules…" aria-label="filter modules" ' +
        'title="Fuzzy, as the find: Enter goes to the first, shift+Enter keeps Only the matches, ↓ into the tree"><button type="button" data-a="om" ' +
        'title="Only the modules that match (shift+Enter)">Only matches</button><label title="Under Only, your groups keep every signal of them, ' +
        'whatever module it is of (off: only the signals of the modules Only keeps); the setting onlyGroups"><input type="checkbox" class="mgw"> ' +
        'Your groups whole</label></div><div class="ms"></div>' +
        '<div class="mtr" role="tree" aria-label="modules" aria-multiselectable="true"><div class="mbox" hidden></div><div class="mrows"></div></div>' +
        '<div class="msg"><div class="msh"><b>Signals</b><span class="msm"></span><label title="The signals of its submodules too">' +
        '<input type="checkbox" class="msub"> submodules</label></div><input type="search" class="msq" spellcheck="false" autocomplete="off" ' +
        'placeholder="Filter signals…" aria-label="filter signals" title="As the find: parts of a name, a module before a dot (core1.s3); ↓ into the list">' +
        '<div class="msl" role="listbox" aria-label="signals" aria-multiselectable="true" tabindex="-1"></div><div class="msb">' +
        '<button type="button" data-a="sadd" title="The picked signals into your group Picked, at the top of the waves (Enter on the list: go there)">' +
        'Add to waves</button><button type="button" data-a="sshow" title="The picked signals in the view again, their modules opened">Show</button>' +
        '<button type="button" data-a="shide" title="The picked signals out of the view (Hidden: N ✕ in the bar brings them back)">Hide</button>' +
        '<button type="button" data-a="swin" title="A new window of these waves with the picked signals at its top, its time following this one">' +
        'Window</button>' +
        '<span class="msn"></span></div></div>');
    v.root.append(el);
    this.tree = el.querySelector('.mtr'); this.rowsEl = el.querySelector('.mrows'); this.box = el.querySelector('.mbox');
    this.qEl = el.querySelector('.mq'); this.stEl = el.querySelector('.ms'); this.gwEl = el.querySelector('.mgw');
    this.sEl = el.querySelector('.msl'); this.sqEl = el.querySelector('.msq'); this.subEl = el.querySelector('.msub');
    panelPlace(this, 'mods');   // where it was last (its size too), first at the right of the waves (the names stay in sight), under the axis
    this.events(); this.render(true);   // drawn again with the names column (Names.render): Hide, Only, the selection
  }
  close() { panelKeep(this, 'mods'); this.ac.abort(); this.el.remove(); this.v.closeMenu();
    if (this.v.mods === this) this.v.mods = null; this.v.refocus(); }
  // the panel as it is: the state's "modules" {open, module (the tree's focus), filter (the tree's), signals (the pane's filter),
  // submodules, sort (not decl only)}; full (⟳, types, Forget: the viewer made again) with the tree's opened modules and the picked too
  keep(full = false) {
    const nd = this.rows && this.rows[this.fi] && this.rows[this.fi][0];
    const k = { open: true, module: nd ? nd.g.path : null, filter: this.q, signals: this.sq, submodules: this.sub,
      ...(this.sort !== 'decl' ? { sort: this.sort } : {}) };
    if (full) Object.assign(k, { opened: [...this.open].map(id => this.v.M.groups[id] && this.v.M.groups[id].path).filter(Boolean),
      picked: [...this.ssel].map(r => r.full) });
    return k;
  }
  // a panel kept (keep) back on these waves: the filters, the box, the order, the module focused (the way to it opened; one these
  // waves lack: the first), the tree's opened modules, the picked that its list has
  take(k) {
    const v = this.v, txt = x => (x == null ? '' : String(x)), was = this.rows && this.rows[this.fi] && this.rows[this.fi][0];
    if (Array.isArray(k.opened)) { this.open = new Set(k.opened.map(p => v.scopeOf(String(p))).filter(Boolean).map(g => g.id));
      this.openGen = (this.openGen || 0) + 1; }
    if (k.filter !== undefined) this.q = this.qEl.value = txt(k.filter);
    if (k.signals !== undefined) this.sq = this.sqEl.value = txt(k.signals);
    if (k.submodules !== undefined) this.sub = this.subEl.checked = !!k.submodules;
    if (k.sort !== undefined) this.sort = SIG_SORTS.includes(k.sort) ? k.sort : 'decl';
    this.render(true);
    // the module asked, else the one the focus was on; not in the tree as its filter leaves it: the first row (viewedit.py the same)
    const g = k.module ? v.scopeOf(String(k.module)) : was ? was.g : null;
    if (!g || !this.focusOn(g, true)) { this.fi = 0; this.render(); }
    if (Array.isArray(k.picked) && k.picked.length) { const by = new Set(k.picked.map(String));
      this.ssel = new Set(this.sigList().all.filter(r => by.has(r.full)));
      this.renderSigs(); }
    return this;
  }
  // a module the tree's focus: the way to it opened, a tree filter that hides it cleared (keep: kept, the focus where it was) -> whether it is
  focusOn(g, keep = false) {
    const nd = this.nodes.get(g.id); if (!nd) return false;
    if (!keep && this.hits && !this.hits.includes(nd)) this.q = this.qEl.value = '';
    for (let u = nd.up; u; u = u.up) this.open.add(u.g.id);
    this.openGen = (this.openGen || 0) + 1; this.render();
    const i = this.rows.findIndex(([x]) => x === nd); if (i < 0) return false;
    this.fi = i; this.render(); return true;
  }
  // the rows of the tree as shown: the open ones (a filter: the matches and the way to them)
  list() {
    const out = [], terms = this.q.trim().split(/\s+/).filter(w => w.replace(/\./g, ''));
    let keep = null;
    if (terms.length) {
      keep = new Set(); this.hits = [];
      for (const nd of this.nodes.values()) if (findRow(nd.g, terms, this.v.M)) { this.hits.push(nd); for (let u = nd; u; u = u.up) keep.add(u); }
    } else this.hits = null;
    const walk = (nd, d) => { if (keep && !keep.has(nd)) return; out.push([nd, d]);
      if (keep || this.open.has(nd.g.id)) nd.kids.forEach(k => walk(k, d + 1)); };
    this.roots.forEach(nd => walk(nd, 0));
    return out;
  }
  // the panel drawn again when what it shows changed (force: anyway); a change of the signals pane alone (its filter, submodules, order,
  // picks, a lazy signal read) draws the pane only, the tree as it is (review 2026-12-01 B-15)
  render(force = false) {
    const v = this.v, o = v.only, top = this.nodes.get(-1), cur = v.scopeOfRow(v.sel) || (v.sel && top && top.sigs.includes(v.sel) ? top.g : null);
    this.gwEl.checked = v.onlyGroups();
    const key = JSON.stringify([o, [...v.hiddenRows].join('\n'), cur && cur.id, this.q, [...this.open].length, this.openGen || 0, this.fi, this.pv || null]);
    const sKey = JSON.stringify([this.sq, this.sub, this.sort, v.M.rows.filter(r => r.lazy).length]);   // (a pick marks its rows: markSigs)
    if (!force && key === this.key) { if (sKey !== this.sKeyR) { this.sKeyR = sKey; this.renderSigs(); } return; }
    this.key = key; this.sKeyR = sKey;
    const L = this.rows = this.list(), { sel, inn, path } = v.onlyIds();
    this.fi = Math.min(Math.max(this.fi, 0), Math.max(0, L.length - 1));
    this.rc = { o, cur, sel, inn, path, pv: this.pv ? new Set(L.slice(this.pv[0], this.pv[1] + 1).map(([nd]) => nd)) : null,
      hits: this.hits && new Set(this.hits) };
    this.rowsEl.style.height = L.length * MOD_H + 'px';
    this.drawRows(true);
    this.renderHead();
  }
  // the tree's rows in sight (and some around them, the focused one always) in the DOM: a tree of 100 000 modules draws a few
  // hundred (B-15); placed by their index (top: i × MOD_H), so the box and the keys count rows as before. A scroll past them: drawn again
  drawRows(force = false) {
    const L = this.rows, n = L.length, T = this.tree, h = T.clientHeight || 600, s = T.scrollTop;
    const a = Math.max(0, Math.floor(s / MOD_H)), b = Math.min(n, Math.ceil((s + h) / MOD_H) + 1);
    if (!force && this.drawn && a >= this.drawn[0] && b <= this.drawn[1]) return;
    const A = Math.max(0, a - 100), B = Math.min(n, b + 100), idx = [];
    if (this.fi < A && this.fi < n) idx.push(this.fi);   // (a filter that leaves no row: none)
    for (let i = A; i < B; i++) idx.push(i);
    if (this.fi >= B && this.fi < n) idx.push(this.fi);
    this.drawn = [A, B];
    const had = this.rowsEl.contains(document.activeElement);   // the rows made again: the focus stays on the row
    this.rowsEl.innerHTML = idx.map(i => this.rowHtml(i)).join('');
    if (had) this.rowAt(this.fi)?.focus({ preventScroll: true });
  }
  rowHtml(i) {
    const v = this.v, H = v.hiddenRows, { o, cur, sel, inn, path, pv, hits } = this.rc, [nd, d] = this.rows[i];
    const hid = g => H.size > 0 && (H.has(g.path) || g.anc.some(id => H.has((v.M.groups[id] || {}).path)));
    const g = nd.g, open = this.hits || this.open.has(g.id), on = o && sel.has(g.id), via = o && !on && inn.has(g.id), way = o && path.has(g.id);
    const cls = (on ? ' on' : via ? ' inc' : way ? ' way' : '') + (cur === g ? ' cur' : '') + (hid(g) ? ' hid' : '') + (pv && pv.has(nd) ? ' pv' : '') +
      (hits && hits.has(nd) ? ' hit' : '');
    const kd = hasKey(KIND_MARK, g.kind) ? `<span class="kd" title="${esc(g.kind)}">${KIND_MARK[g.kind]}</span>` : '', sN = `signal${nd.own === 1 ? '' : 's'}`;
    const tip = g.top ? `${nd.own} ${sN} above every module (no module: Only keeps modules)` : `${g.path}: ${nd.own} ${sN} of its own, ${nd.all} ` +
      'with its submodules' + (on ? ' · Only keeps it' : via ? ' · Only keeps it (its module is picked)' : way ?
        ' · on the way to the modules Only keeps: its header only' : '') + (hid(g) ? ' · hidden (Hidden: N ✕ in the bar shows it)' : '');
    return `<div class="mn${cls}" role="treeitem" data-i="${i}" aria-level="${d + 1}"${nd.kids.length ? ` aria-expanded="${!!open}"` : ''} ` +
      `aria-selected="${!!on}" tabindex="${i === this.fi ? 0 : -1}" style="top:${i * MOD_H}px;padding-left:${4 + d * 14}px" title="${esc(tip)}">` +
      `<span class="tw">${nd.kids.length ? (open ? '▾' : '▸') : ''}</span>${kd}<span class="nm">${esc(g.name)}</span>` +
      `<span class="ct">${nd.kids.length ? `${nd.own} / ${nd.all}` : nd.own}</span></div>`;
  }
  // the line over the tree (Only, what is left out of the page), the button of the matches, the signals pane
  renderHead() {
    const v = this.v, { o } = this.rc, L = this.rows;
    const n = o ? o.modules.length : 0, out = o && this.hits ? o.modules.filter(p => !L.some(([nd]) => nd.g.path === p)).length : 0;
    const tip = 'with their submodules; the modules on the way to them: their headers';
    this.stEl.innerHTML = o ? (`<span title="${tip}">${o.on ? 'Only' : 'Only paused'}: ${n} module${n === 1 ? '' : 's'}` +
        `${out ? ` (${out} not in the filter)` : ''}</span><button type="button" data-a="op">${o.on ? '‖ Pause' : '▶ Resume'}</button>` +
        '<button type="button" data-a="ox">Clear</button>') : '<span>Click: go there · drag over names: Only those (with submodules)</span>';
    // signals of the dump left out of the page are in no module here, and the counts are of the ones in it (B-13): by its reader's
    // dumpBudget, or by the page's config ("show": false, vcd2wavedrom.py: why "config")
    const left = v.M.src && v.M.src.meta && v.M.src.meta.omitted, nom = left && left.paths ? Object.values(left.paths).reduce((t, l) => t + l.length, 0) : 0;
    const sN = `${nom} signal${nom === 1 ? '' : 's'}`;
    if (nom) this.stEl.insertAdjacentHTML('beforeend', left.why === 'config'
      ? `<span class="mom" title="left out by the page's config (&quot;show&quot;: false): in the dump, not in the page (the find says them)">` +
        `${sN} left out by the config</span>`
      : `<span class="mom" title="past the setting dumpBudget: in the dump, not read into the page ` +
        `(the find says them; a larger dumpBudget, or the dump read as it is needed, has them)">${sN} not read (dumpBudget)</span>`);
    this.el.classList.toggle('paused', !!o && !o.on);
    const om = this.el.querySelector('button[data-a=om]'); om.disabled = !this.hits || !this.hits.length;
    om.textContent = this.hits ? `Only matches (${this.hits.length})` : 'Only matches';
    this.renderSigs();
  }
  // The signals pane: the signals of the module of the tree's focused row (its submodules' too: the box), the filter's
  // matches, at most SIG_SHOWN drawn (the filter finds the rest); a click picks one (ctrl: one more, shift: a run),
  // Enter or a double click goes to it on the waves; Add to waves puts the picked into your group Picked at the top of the
  // waves (as a signal is added in GTKWave), Show / Hide take them into the view and out of it.
  sigList() {   // kept while its module, filter, submodules and order are (a pick draws the pane again, not the list: B-15)
    const nd = this.rows[this.fi] && this.rows[this.fi][0]; if (!nd) return { nd: null, all: [] };
    const key = [nd.g.id, this.sub, this.sq, this.sort].join('\n');
    if (!this.sl || this.sl.key !== key || this.sl.nd !== nd) {
      this.sl = { key, nd, all: this.v.scopeSignals(nd.g, { own: !this.sub, filter: this.sq, sort: this.sort }) }; }
    return { nd, all: this.sl.all };
  }
  renderSigs() {
    const v = this.v, { nd, all } = this.sigList(), H = v.hiddenRows, shown = all.slice(0, SIG_SHOWN);
    this.sigs = shown;
    if (this.ssel.size) { const has = new Set(all); for (const r of [...this.ssel]) if (!has.has(r)) this.ssel.delete(r); }
    // another list (the filter, the module, submodules too): the anchor of shift and the place of ↑ ↓ start again (B-19)
    const key = `${nd ? nd.g.id : ''}\n${this.sq}\n${this.sub}`;
    if (key !== this.sKey) { this.sKey = key; this.sanchor = null; this.si = null; }
    this.el.querySelector('.msm').textContent = nd ? nd.g.path : '';
    const hid = r => H.has(v.hidKey(r)) || r.anc.some(id => H.has((v.M.groups[id] || {}).path));
    this.sEl.innerHTML = shown.map((r, i) => {
      const w = r.width > 1 ? ` [${r.width - 1}:0]` : '', rel = nd ? scopeRel(v, nd, r) : r.name;
      const st = r.lazy ? ' · not read yet' : r.sum ? ' · busy: a summary, exact when zoomed in' : '';
      return `<div class="msr${this.ssel.has(r) ? ' on' : ''}${hid(r) ? ' hid' : ''}${r.lazy ? ' lz' : ''}" role="option" data-i="${i}" ` +
        `aria-selected="${this.ssel.has(r)}" title="${esc(r.full + w + st + (hid(r) ? ' · hidden' : ''))}"><span class="nm">${esc(rel)}</span>` +
        `<span class="ct">${esc(w.trim())}</span></div>`;
    }).join('') + (all.length > shown.length ? `<div class="msx">${all.length - shown.length} more: the filter narrows them</div>` : '') +
      (nd && !all.length ? `<div class="msx">${this.sq.trim() ? 'no signal matches' : 'no signal of its own' + (nd.kids.length ? ': submodules' : '')}` +
        '</div>' : '');
    this.sayPicked(all.length);
  }
  pickSig(i, e) {   // a click on a signal of the pane: it alone, one more (ctrl), a run (shift)
    const r = this.sigs[i]; if (!r) return;
    if (e && (e.ctrlKey || e.metaKey)) { if (this.ssel.has(r)) this.ssel.delete(r); else this.ssel.add(r); this.sanchor = i; }
    else if (e && e.shiftKey && this.sanchor != null) { this.ssel = new Set(this.sigs.slice(Math.min(this.sanchor, i), Math.max(this.sanchor, i) + 1)); }
    else { this.ssel = new Set([r]); this.sanchor = i; }
    this.si = i; this.markSigs();
    this.sEl.querySelector(`.msr[data-i="${i}"]`)?.scrollIntoView({ block: 'nearest' });
  }
  // the picks marked on the rows there are, not drawn again: a row made again under the pointer between its mousedown and mouseup
  // gets no click, so no double click either (review 2026-12-01 T-02)
  markSigs() {
    for (const el of this.sEl.querySelectorAll('.msr')) { const on = this.ssel.has(this.sigs[+el.dataset.i]);
      el.classList.toggle('on', on); el.setAttribute('aria-selected', on); }
    this.sayPicked(this.sl ? this.sl.all.length : this.sigs.length);
  }
  sayPicked(all) {
    const n = this.ssel.size;
    this.el.querySelector('.msn').textContent = n ? `${n} picked` : `${all} signal${all === 1 ? '' : 's'}`;
    for (const a of ['sadd', 'sshow', 'shide', 'swin']) this.el.querySelector(`button[data-a=${a}]`).disabled = !n;
  }
  // the picked signals into your group (Picked; name: another of yours), shown, hidden: the viewer's commands (undo takes them back),
  // the signals by their exact paths (M-05: a name that is a module's too, or holds a *, is that signal: B-05, B-06) -> its answer
  async sigAct(a, name = 'Picked') {
    const v = this.v, ps = [...this.ssel].map(r => r.full); if (!ps.length) return null;
    const set = { exact: ps };
    if (a === 'sadd') {
      const g0 = v.ugroups.find(g => g.name === name);
      if (g0 && g0.divider) {   // B-11
        const t = `"${name}" is a divider of yours, no group: nothing added (rename or delete it)`; v.toast(t); return { error: t }; }
      const had = new Set(g0 ? g0.signals : []), ops = [{ op: 'group', name, add: set, move: 'top' }];
      if (v.hiddenRows.has('@' + name)) ops.push({ op: 'show', signals: '@' + name });   // the group hidden: shown (B-08)
      const [r] = await v.run(ops);
      if (r && r.error) { v.toast(r.error); return r; }
      const g = v.ugroups.find(x => x.name === name), row = v.allRows().find(x => x.user && x.name === name);
      if (row && v.collapsed.delete(row.id)) { v.foldTouched = true; v.renderNamesNow(); }   // folded: opened (B-08)
      // what was added, said in rows of these waves (B-10: not the group's names of other waves); what Only leaves out of it, said
      const here = new Set(v.sigPool().map(x => x.full)), on = g.signals.filter(f => here.has(f)).length, far = g.signals.length - on;
      const want = sigsOf(v, pickRows(v, set, { groups: true })).map(x => x.full), again = want.filter(f => had.has(f)).length;
      const shown = new Set(v.allRows().filter(x => row && x.ug === row).map(x => x.orig.full)), out = want.filter(f => !shown.has(f)).length;
      v.toast(`${name}: ${on} signal${on === 1 ? '' : 's'}${far ? ` (+${far} of other waves)` : ''} · ${want.length - again} added` +
        `${again ? `, ${again} there already` : ''}` + (out ? ` · ${out} left out by Only (Your groups whole: off)` : ' · at the top of the waves'));
      if (row) v.centerRow(row);
    } else {
      const [r] = await v.run([{ op: a === 'sshow' ? 'show' : 'hide', signals: set }]);
      if (r && r.error) { v.toast(r.error); return r; }
      if (a === 'sshow') v.goSignal([...this.ssel][0]); else v.toast(`${ps.length} hidden (Hidden ✕ in the bar: back)`);
    }
    this.render(true);
    return { picked: ps };
  }
  rowAt(i) { return this.rowsEl.querySelector(`.mn[data-i="${i}"]`); }
  focusRow(i = this.fi) {
    this.fi = Math.min(Math.max(i, 0), Math.max(0, this.rows.length - 1)); this.render();
    const el = this.rowAt(this.fi); if (el) { el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'nearest' }); } else this.qEl.focus();
  }
  // the module of a row (the selected signal's): the way to it opened in the tree, in sight, with the focus (the waves as they are)
  locate(row = this.v.sel) {
    const top = this.nodes.get(-1), g = this.v.scopeOfRow(row) || (row && top && top.sigs.includes(row) ? top.g : null);
    if (!g) { this.v.toast('select a signal: t finds its module in the tree'); this.focusRow(); return; }
    this.focusOn(g); this.focusRow();
  }
  fold(nd, on) { if (on) this.open.delete(nd.g.id); else this.open.add(nd.g.id); this.openGen = (this.openGen || 0) + 1; this.render(); }
  subtree(nd, on) { const all = n => [n, ...n.kids.flatMap(all)]; for (const k of all(nd)) if (on) this.open.add(k.g.id); else this.open.delete(k.g.id);
    this.openGen = (this.openGen || 0) + 1; this.render(); }
  // Only: these modules (replacing the set), or one in / out of it (ctrl+click, Space); the toast says what is kept
  // the modules named are opened on the waves (all of them: a box's nested ones too), the set keeps the outermost
  only(nds) {
    const mods = nds.filter(nd => !nd.g.top); if (mods.length < nds.length) this.topSaid(); if (!mods.length) return;
    const ps = mods.map(nd => nd.g.path); this.v.setOnly({ modules: ps, open: ps }); this.said(); }
  toggle(nd) {   // in: it opens; out: the folding stays; under a picked one: it opens, the set as it is
    if (nd.g.top) { this.topSaid(); return; }
    const v = this.v, o = v.only, cur = o ? [...o.modules] : [], { sel, inn } = v.onlyIds();
    if (o && !sel.has(nd.g.id) && inn.has(nd.g.id)) { const up = nd.g.anc.map(id => v.M.groups[id]).find(g => sel.has(g.id));
      v.setOnly({ on: true, open: [nd.g.path] });
      v.toast(`${nd.g.name}: opened, in Only by ${up ? up.path : 'its module'} (Only this subtree: the right button)${v.onlyNote || ''}`); v.onlyNote = '';
      return; }
    const out = sel.has(nd.g.id);
    v.setOnly({ modules: out ? cur.filter(p => p !== nd.g.path) : cur.concat(nd.g.path), on: true, open: out ? null : [nd.g.path] }); this.said();
  }
  topSaid() { this.v.toast('(top): the signals above every module, no module: Only keeps modules (Add to waves or Window takes its signals)'); }
  said() { const v = this.v, o = v.only, n = o ? o.modules.length : 0, note = v.onlyNote || ''; v.onlyNote = '';
    v.toast((n ? `Only: ${o.modules.slice(0, 3).join(', ')}${n > 3 ? ` +${n - 3}` : ''} (✕ in the bar: every module)` : 'Only: no module') + note); }
  // the rows of the tree from y0 to y1 (client px): their first and last index
  span(y0, y1) {
    const t = this.rowsEl.getBoundingClientRect().top, a = Math.floor((Math.min(y0, y1) - t) / MOD_H), b = Math.floor((Math.max(y0, y1) - t) / MOD_H);
    const n = this.rows.length; return n && b >= 0 && a < n ? [Math.max(a, 0), Math.min(b, n - 1)] : null;   // over no name: none
  }
  events() {
    const v = this.v, el = this.el, T = this.tree;
    el.addEventListener('click', e => {
      const b = e.target.closest('button[data-a]'); if (!b) return;
      const a = b.dataset.a;
      if (a === 'x') this.close();
      else if (a === 'loc') this.locate();
      else if (a === 'om') this.matches();
      else if (a === 'op') v.setOnly({ on: !v.only.on });
      else if (a === 'ox') { v.setOnly(null); v.toast('Only: every module again'); }
    });
    this.qEl.addEventListener('input', () => { this.q = this.qEl.value; this.fi = 0; this.render(); });
    el.addEventListener('click', e => {
      const b = e.target.closest('button[data-a]'); if (!b) return;
      if (/^s(add|show|hide)$/.test(b.dataset.a)) this.sigAct(b.dataset.a); else if (b.dataset.a === 'swin') v.openWindow([...this.ssel]); });
    this.sqEl.addEventListener('input', () => { this.sq = this.sqEl.value; this.ssel.clear(); this.render(); });
    this.sqEl.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); this.pickSig(0); this.sEl.focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation();
        if (this.sqEl.value) { this.sqEl.value = this.sq = ''; this.render(); } else this.close(); }
    });
    this.subEl.addEventListener('change', () => { this.sub = this.subEl.checked; this.ssel.clear(); this.render(); });
    this.sEl.addEventListener('mousedown', e => {
      const r = e.target.closest('.msr'); if (!r) return; e.preventDefault(); this.sEl.focus(); this.pickSig(+r.dataset.i, e); });
    // a double click: its first click picked the row and drew the list again, so the second may land on no row: the one picked
    // (review 2026-12-01 T-02)
    this.sEl.addEventListener('dblclick', e => { const r = e.target.closest('.msr'), i = r ? +r.dataset.i : this.si;
      if (i != null && this.sigs[i]) v.goSignal(this.sigs[i]); });
    this.sEl.addEventListener('keydown', e => {
      const n = this.sigs.length, i = this.si ?? -1;
      // ↑ ↓, Home End, PageUp PageDown (a box of rows): in the list (not the tree's: B-02), shift: a run
      const page = Math.max(1, Math.floor(this.sEl.clientHeight / ((this.sEl.querySelector('.msr') || {}).offsetHeight || 20)) - 1);
      const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: n - 1, PageDown: i + page, PageUp: i - page }[e.key];
      if (to !== undefined && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); e.stopPropagation();
        const j = Math.min(Math.max(to, 0), n - 1);
        if (j >= 0) this.pickSig(j, e.shiftKey ? { shiftKey: true } : null); }
      else if (e.key === 'Enter' && this.sigs[i]) { e.preventDefault(); e.stopPropagation(); v.goSignal(this.sigs[i]); }
      else if (e.key === 'a' && !e.ctrlKey && !e.metaKey && this.ssel.size) { e.preventDefault(); e.stopPropagation(); this.sigAct('sadd'); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation();
        if (this.ssel.size) { this.ssel.clear(); this.renderSigs(); } else this.close(); }
      else if (e.key === '/') { e.preventDefault(); e.stopPropagation(); this.sqEl.focus(); }
    });
    this.gwEl.addEventListener('change', () => { v.setOnly({ groups: this.gwEl.checked });
      v.toast(this.gwEl.checked ? 'Only: your groups whole, every signal of them' : 'Only: your groups keep the signals of the modules Only keeps'); });
    this.qEl.addEventListener('keydown', e => {
      if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); this.matches(); }
      else if (e.key === 'Enter') { e.preventDefault(); const h = this.hits && this.hits[0];
        if (h) { v.goScope(h.g); this.focusRow(this.rows.findIndex(([nd]) => nd === h)); } }
      else if (e.key === 'ArrowDown') { e.preventDefault(); this.focusRow(0); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation();   // not the viewer's reset
        if (this.qEl.value) { this.qEl.value = this.q = ''; this.render(); } else this.close(); }
    });
    panelFrame(this, 'mods');   // the header moves it, its edges and corners size it
    // the tree: a click (go, ctrl: in / out, shift: a run, ▸: fold), a box (Only), the right button (the menu)
    let d = null;
    // Esc while the box is drawn (the focus may be in the filter or on the waves): the box goes, nothing else
    const esc = e => { if (e.key !== 'Escape' || !d) return; e.preventDefault(); e.stopPropagation(); end(e, false); };
    const end = (e, apply) => {
      if (!d) return; const x = d; d = null; this.box.hidden = true; this.pv = null; document.removeEventListener('keydown', esc, true);
      try { if (T.hasPointerCapture(x.id)) T.releasePointerCapture(x.id); } catch (err) { /* gone */ }
      if (!apply) { this.render(); return; }
      if (x.on) { const s = this.span(x.y, e.clientY); if (!s) { this.render(); return; }
        this.only(this.rows.slice(s[0], s[1] + 1).map(([nd]) => nd)); this.anchor = s[0]; this.focusRow(s[1]); return; }
      const i = x.i, nd = i != null && this.rows[i] && this.rows[i][0]; if (!nd) return;
      this.fi = i;
      if (x.tw) this.fold(nd, this.open.has(nd.g.id));
      else if (x.ctrl) { this.toggle(nd); this.anchor = i; }
      else if (x.shift && this.anchor != null) this.only(this.rows.slice(Math.min(this.anchor, i), Math.max(this.anchor, i) + 1).map(r => r[0]));
      else { this.anchor = i; v.goScope(nd.g); }
      this.focusRow(i);
    };
    T.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      const row = e.target.closest('.mn'), i = row ? +row.dataset.i : null;
      d = { y: e.clientY, x: e.clientX, i, on: false, tw: !!e.target.closest('.tw'), ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, id: e.pointerId };
      if (!d.tw) e.preventDefault();   // no text selection while drawing the box; the focus is set at the end
    });
    T.addEventListener('pointermove', e => {
      if (!d || e.pointerId !== d.id) return;
      if (!(e.buttons & 1)) { end(e, false); return; }
      if (!d.on && (d.tw || d.ctrl || d.shift || Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4)) return;
      if (!d.on) { d.on = true; try { T.setPointerCapture(e.pointerId); } catch (err) { /* no capture */ }
        document.addEventListener('keydown', esc, { capture: true, signal: this.ac.signal }); }
      const tb = T.getBoundingClientRect();   // near the top or the bottom: the tree scrolls (the start of the box moves with its content)
      const dy = e.clientY < tb.top + 16 ? -MOD_H : e.clientY > tb.bottom - 16 ? MOD_H : 0;
      if (dy) { const s0 = T.scrollTop; T.scrollTop += dy; d.y -= T.scrollTop - s0; }
      const r = this.rowsEl.getBoundingClientRect(), y0 = Math.min(d.y, e.clientY), y1 = Math.max(d.y, e.clientY);
      Object.assign(this.box.style, { top: y0 - r.top + 'px', height: Math.max(2, y1 - y0) + 'px' }); this.box.hidden = false;
      const s = this.span(d.y, e.clientY); this.pv = s; this.render();
    });
    T.addEventListener('scroll', () => { if (this.rows) this.drawRows(); });   // the rows come into sight: drawn (B-15)
    T.addEventListener('pointerup', e => end(e, true));
    T.addEventListener('pointercancel', e => end(e, false));
    T.addEventListener('lostpointercapture', e => { if (d && d.on) end(e, false); });
    T.addEventListener('contextmenu', e => { const row = e.target.closest('.mn'); if (!row) return; e.preventDefault();
      this.fi = +row.dataset.i; this.menu(this.rows[this.fi][0], e.clientX, e.clientY); });
    el.addEventListener('keydown', e => {
      if (e.target === this.qEl) return;
      const k = e.key, nd = this.rows[this.fi] && this.rows[this.fi][0];
      if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); if (d) { end(e, false); return; } if (v.menuEl) { v.closeMenu(); this.focusRow(); return; }
        this.close(); return; }
      if (!treeKey(e, el) || e.ctrlKey || e.metaKey || e.altKey) return;
      let h = true;
      if (k === 'ArrowDown' || k === 'ArrowUp' || k === 'Home' || k === 'End') {
        const to = k === 'Home' ? 0 : k === 'End' ? this.rows.length - 1 : this.fi + (k === 'ArrowDown' ? 1 : -1);
        if (e.shiftKey && (k === 'ArrowDown' || k === 'ArrowUp')) {
          if (this.anchor == null) this.anchor = this.fi;
          const i = Math.min(Math.max(to, 0), this.rows.length - 1);
          this.only(this.rows.slice(Math.min(this.anchor, i), Math.max(this.anchor, i) + 1).map(r => r[0])); this.focusRow(i); }
        else { this.anchor = null; this.focusRow(to); }
      } else if (k === 'ArrowRight' && nd) {   // open it; open: its first child
        if (nd.kids.length && !this.hits && !this.open.has(nd.g.id)) this.fold(nd, false); else if (nd.kids.length) this.fi++;
        this.focusRow(); }
      else if (k === 'ArrowLeft' && nd) { if (nd.kids.length && !this.hits && this.open.has(nd.g.id)) this.fold(nd, true);
        else if (nd.up) this.fi = this.rows.findIndex(([x]) => x === nd.up); this.focusRow(); }
      else if (k === 'Enter' && nd) v.goScope(nd.g);
      else if (k === ' ' && nd) { this.toggle(nd); this.focusRow(); }
      else if (k === '/') this.qEl.focus();
      else if (k === 't') this.locate();
      else if (k === 'ContextMenu' && nd) { const b = this.rowAt(this.fi).getBoundingClientRect(); this.menu(nd, b.left + 20, b.bottom); }
      else h = false;
      if (h) e.preventDefault();
    });
  }
  matches() {
    if (!this.hits || !this.hits.length) {
      this.v.toast(this.q.trim() ? `no module matches "${this.q.trim()}"` : 'type a part of a module\'s name first'); return; }
    this.only(this.hits);
  }
  // the right button on a module: go there, Only it (or with it, or without it), fold its subtree in the tree, copy the path
  menu(nd, cx, cy) {
    const v = this.v, o = v.only, { sel, inn } = v.onlyIds(), g = nd.g, on = !!o && sel.has(g.id), via = !!o && !on && inn.has(g.id);
    v.closeMenu();
    const b = (m, label, key) => `<button type="button" role="menuitem" data-mm="${m}"><span>${esc(label)}</span>` +
      `${key ? `<span class="kk">${key}</span>` : ''}</button>`;
    const up = via && g.anc.map(id => v.M.groups[id]).find(x => sel.has(x.id));
    const el = document.createElement('div'); el.className = 'wv-menu'; el.setAttribute('role', 'menu');
    el.innerHTML = g.top ? '<div class="mh">(top): no module</div>' + b('go', 'Go to waves', 'Enter') :
      `<div class="mh">${esc(g.path)}</div>` + b('go', 'Go to waves', 'Enter') + '<hr>' + b('only', 'Only this subtree') +
      (o && !on && !via ? b('add', 'Also include this subtree', 'ctrl+click') : '') + (on ? b('rm', 'Remove this subtree from Only', 'Space') : '') +
      (via ? `<div class="mh">included by ${esc(up ? up.path : 'its module')}</div>` : '') + '<hr>' +
      (nd.kids.length ? b('open', 'Expand subtree') + b('shut', 'Collapse subtree') : '') + b('copy', 'Copy scope path');
    v.root.append(el); v.menuEl = el;
    const box = el.getBoundingClientRect();
    el.style.left = Math.max(4, Math.min(cx, innerWidth - box.width - 4)) + 'px'; el.style.top = Math.max(4, Math.min(cy, innerHeight - box.height - 4)) + 'px';
    el.addEventListener('click', e => {
      const m = e.target.closest('button[data-mm]'); if (!m) return; const a = m.dataset.mm; v.closeMenu();
      if (a === 'go') v.goScope(g);
      else if (a === 'only') this.only([nd]);
      else if (a === 'add' || a === 'rm') this.toggle(nd);
      else if (a === 'open' || a === 'shut') this.subtree(nd, a === 'open');
      else if (a === 'copy') v.copyText(g.path);
      this.focusRow();
    });
    el.addEventListener('keydown', e => {
      const bs = [...el.querySelectorAll('button')], k = bs.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); v.closeMenu(); this.focusRow(); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault();
        bs[(k + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length]?.focus(); }
    });
    el.addEventListener('contextmenu', e => e.preventDefault());
    v.menuOff(el);
    (el.querySelector('button') || el).focus({ preventScroll: true });
  }
}
