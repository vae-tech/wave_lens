/* wavelens/src/look.js — what a viewer keeps in this browser (rows, paint, look) and its gaps and cycles. */

// the bar as this browser keeps it (localStorage wavelens.bar, one for every viewer of every page here; VS Code: one for every tab):
// {v: 1, layout, compact, mine, sg (the strip's groups), at (the groups placed), strip, stripAt (0.53's cursor in the strip, its
// place)}. barKept: what of it is good ({} for nothing, or nothing good); barKeep(v, part): a part changed (undefined: taken out), the
// rest kept, the other viewers of this page follow at once (other pages: the storage event)
const BARKEY = 'wavelens.bar';
const barRaw = () => { try { const o = JSON.parse(localStorage.getItem(BARKEY) || 'null'); return o && typeof o === 'object' && o.v === 1 ? o : null; }
  catch (e) { return null; } };
const barKept = () => { const o = barRaw(), out = {}; if (!o) return out;
  if ('layout' in o) out.layout = toolLines(o.layout);
  if ('compact' in o) out.compact = compactOf(o.compact);
  if ('sg' in o) out.sg = stripNames(o.sg);
  if ('at' in o) out.at = toolAts(o.at);
  if (typeof o.strip === 'boolean') out.strip = o.strip;
  if ('stripAt' in o) out.stripAt = stripAt(o.stripAt);
  out.mine = toolLines(o.mine); if ('msg' in o) out.msg = stripNames(o.msg); if ('mat' in o) out.mat = toolAts(o.mat); return out; };
const barKeep = (v, part) => {
  const o = Object.assign({}, barRaw() || {}, { v: 1 });
  for (const [k, x] of Object.entries(part)) { if (x === undefined) delete o[k]; else o[k] = x; }
  try { if (Object.keys(o).length > 1) localStorage.setItem(BARKEY, JSON.stringify(o)); else localStorage.removeItem(BARKEY); } catch (e) { /* not kept */ }
  for (const w of VIEWS) if (w !== v && w.root.isConnected) w.barReload();
};
G.addEventListener('storage', e => { if (e.key === BARKEY || e.key === null) for (const w of VIEWS) if (w.root.isConnected) w.barReload(); });
// another tab of the page wrote this viewer's copy (its bookmarks and markers; its groups, hidden rows, radix …; its paint): taken,
// so the work of one tab is not overwritten by the other's whole copy (review 2026-11-22 B-16)
G.addEventListener('storage', e => {
  for (const w of VIEWS) if (w.root.isConnected && e.key && [w.bmKey, w.rowsKey, w.paintKey].includes(e.key)) w.storeReload(e.key); });
// the horizontal scroll bar at the foot of the waves in sight (the setting scrollbar): its track all of the waves (the gaps on
// the waves: the cut-out axis, as the window shows it), its thumb the window. A drag moves the window, a click on the track (its
// lowest 4 px: the rest of the strip lets the clicks through to the last row, B-20) brings the window's middle there; while it is
// held, the window's ends, rounded to its scale, over the thumb
const HSB_H = 10;
Object.assign(WaveView.prototype, {
  hsbGeom() {
    const F = this.warpSync(), M = this.M;
    if (F) { const end = warpV(F.w, M.t1, F.k, F.g); return { T: Math.max(end, F.W), a: F.v0, b: F.v0 + F.W, F }; }
    return { T: M.t1 - M.t0, a: this.t0 - M.t0, b: this.t0 - M.t0 + this.span, F: null };
  },
  hsbTo(a) { const g = this.hsbGeom(); if (g.F) this.warpPlace(g.F, a); else this.t0 = this.clamp(this.M.t0 + a); this.draw(); },
  // the thumb on a track W px wide: w its width (at least 18 px), x its left; the window's start 0 … T − (b − a) on 0 … W − w (B-19:
  // flush right only with the window at the end), k the time of a pixel of the thumb's way
  hsbThumb(g, W) {
    const span = g.b - g.a, w = Math.min(W, Math.max(span / g.T * W, 18)), room = Math.max(g.T - span, 0), way = W - w;
    return { w, x: way > 0 && room > 0 ? Math.max(0, Math.min(g.a / room, 1)) * way : 0, k: way > 0 ? room / way : 0 };
  },
  // after a frame (draw): the bar on the last line of the canvas in sight, its thumb where the window is; none when all is in it
  hsbPlace(f) {
    const el = this.hsbEl; if (!el) return;
    const g = this.hsbGeom(), on = this.S.scrollbar !== false && g.T > 0 && g.b - g.a < g.T * 0.9999;
    if (el.hidden === on) el.hidden = !on;
    if (!on) return;
    this.hsbF = f;
    const { w, x } = this.hsbThumb(g, f.W), t = el.firstChild;
    // on the canvas's last line, or the screen's (the box's, the screen's when the box goes on under it: B-18) when the canvas
    // goes on under it: in sight
    const own = this.root.classList.contains('wv-scroll'), top = this.wcol.getBoundingClientRect().top;
    const low = Math.min(own ? this.bodyEl.getBoundingClientRect().bottom : Infinity, window.innerHeight) - top;
    el.style.top = Math.max(f.oy, Math.min(f.oy + f.Hc, low) - HSB_H) + 'px'; t.style.left = x + 'px'; t.style.width = w + 'px';
    if (this.hsbHeld) this.hsbTip();
  },
  // the setting scrollbar of this viewer (the command layout scrollbar, a state's config; M-07): null, the settings' own
  setScrollbar(on, o = {}) {
    const base = settings(GLOBAL, this.M.cfg, this.opts).scrollbar !== false, want = on == null ? base : !!on;
    if (want === base) delete this.local.scrollbar; else this.local.scrollbar = want;
    this.S.scrollbar = want; if (!o.quiet) this.draw(); return this;
  },
  hsbTip() {
    const tip = this.hsbEl.querySelector('.hsbtip'), t = this.hsbEl.firstChild, f = x => this.fmt(x, this.span / 100, this.span);
    tip.hidden = false; tip.textContent = `${f(this.t0)} … ${f(this.t0 + this.span)}`;
    const tw = tip.offsetWidth, W = this.hsbEl.clientWidth, c = t.offsetLeft + t.offsetWidth / 2;
    tip.style.left = Math.max(0, Math.min(W - tw, c - tw / 2)) + 'px';
  },
  hsbInput() {
    const el = this.hsbEl; if (!el) return; let d = null;
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0) return; e.preventDefault(); e.stopPropagation();
      const r = el.getBoundingClientRect(), g = this.hsbGeom(), { w, k } = this.hsbThumb(g, r.width);
      this.markView();   // l: the window before
      if (e.target !== el.firstChild) this.hsbTo((e.clientX - r.left - w / 2) * k);   // the track: the thumb's (the window's) middle there
      d = { x: e.clientX, a: this.hsbGeom().a, k, id: e.pointerId };
      try { el.setPointerCapture(e.pointerId); } catch (x) { /* gone */ }
      el.classList.add('on'); this.hsbHeld = true; this.hsbTip();
    });
    el.addEventListener('pointermove', e => { if (d && e.pointerId === d.id) this.hsbTo(d.a + (e.clientX - d.x) * d.k); });
    const end = e => { if (!d || e.pointerId !== d.id) return; d = null; this.hsbHeld = false; el.classList.remove('on');
      el.querySelector('.hsbtip').hidden = true; try { el.releasePointerCapture(e.pointerId); } catch (x) { /* gone */ } };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  },
});
Object.assign(WaveView.prototype, {
  loadRows() {
    let o = {};
    try { o = JSON.parse(localStorage.getItem(this.rowsKey) || '{}') || {}; } catch (e) { /* no storage */ }
    this.hiddenRows = new Set(Array.isArray(o.hidden) ? o.hidden : []); this.ugroups = groupNorm(o.groups); this.order = ownOrder(o.order);
    this.bitsOpen = new Set(Array.isArray(o.bits) ? o.bits.map(String) : []);
    if (Array.isArray(o.dups)) this.setDups(o.dups);
    this.deltas = o.deltas !== undefined ? !!o.deltas : (this.M.measures || []).length > 0;   // a page with measurements: their Δ shown
    const at = p => this.sigPool().find(x => x.type === 'sig' && x.full === p) || (/\[\d+\]$/.test(p) && this.sigByPath(p)) || null;   // a bit of a bus too
    for (const [p, n] of Object.entries(o.analog || {})) { const r = at(p);
      if (r) { if (!('analog0' in r)) r.analog0 = r.analog; r.analog = n || false; this.analogs.set(p, n); }
      else if (p.startsWith('ƒ ')) this.analogs.set(p, n); }
    for (const [p, rx] of Object.entries(o.radix || {})) { const r = at(p);
      if (r && isRadix(rx)) { r.radix0 = r.radix; r.radix = rx; if (r.dupOf) r.enum = undefined; this.radixes.set(p, rx); }
      else if (!r && p.startsWith('ƒ ') && isRadix(rx)) this.radixes.set(p, rx); }   // an expression's row (sva.js): it takes it when it is made
    // a colour of a copy not here (a copy's bits removed before B-31 left theirs: the next copy of that name took them): out, quietly
    const stale = [...this.painted.keys()].filter(k => { const c = this.copyOfKey(k); return c && !this.dups.has(c); });
    if (stale.length) { stale.forEach(k => this.painted.delete(k)); this.savePaint(); }
  },
  // Duplicate: the rows of the model and the copies: where a name, a highlight or a run of selected rows is looked for
  sigPool() { return this.dups.size ? [...this.M.rows, ...this.dups.values()] : this.M.rows; },
  // and the bits of the buses shown bit by bit: where a highlight, Paint and the menu's rows are looked for (a bit highlighted is one)
  rowPool() {
    const p = this.sigPool();
    return this.bitsOpen.size ? p.flatMap(r => (r.type === 'sig' && this.bitsOpen.has(r.full) && isVec(r) ? [r, ...this.bitsOf(r)] : [r])) : p;
  },
  // the copy a key of the colours names ("PADDR#2", "PADDR[7:4]", a bit of one: "PADDR#2[3]"), or null: none (a signal, a bit of one)
  copyOfKey(k) {
    for (const c of [k, typeof k === 'string' && /\[\d+\]$/.test(k) ? k.replace(/\[\d+\]$/, '') : null]) {
      const id = c && (dupId(c) || sliceId(c));
      if (id && this.M.rows.some(r => r.type === 'sig' && r.full === id.of) && !this.M.rows.some(r => r.full === c)) return c; }
    return null;
  },
  withDups(rows) { return this.dups.size ? rows.flatMap(r => (this.dupsBy.has(r) ? [r, ...this.dupsBy.get(r)] : [r])) : rows; },
  dupPut(base, n) {
    const d = dupRow(base, n), list = this.dupsBy.get(base) || [];
    this.dupsBy.set(base, [...list, d].sort((a, b) => a.dupN - b.dupN)); this.dups.set(d.full, d); this.rowsStale = true; this.ugMemo = null; return d;
  },
  // a copy of a row (a signal, its row in your group, a copy), as that row looks now; made from a row of your group it stays beside it
  // -> the copy, null: not a signal
  dupAdd(r) {
    const from = r.orig || r, base = rowBase(r); if (base.type !== 'sig' || !base.tr || base.bit != null || base.same) return null;
    const d = this.dupPut(base, Math.max(1, ...(this.dupsBy.get(base) || []).map(x => x.dupN)) + 1);
    if (this.radixes.has(from.full)) this.setRadix(d, this.radixes.get(from.full), true);
    if (this.analogs.has(from.full)) this.setAnalog(d, this.analogs.get(from.full), true);
    if (this.painted.has(from.full)) { this.painted.set(d.full, this.painted.get(from.full)); this.savePaint(); }
    const g = r.ug && this.ugroups.find(x => x.name === r.ug.name);
    if (g) g.signals.splice(g.signals.indexOf(from.full) + 1, 0, d.full);
    return d;
  },
  // a slice [msb:lsb] of a bus (a signal, a copy's, its row in your group) as a row of its own under it; the one there is again -> the row,
  // or why not
  // why bits [msb:lsb] of row r make no slice (a text), or null: they do
  sliceWhy(r, msb, lsb) {
    const o = r.orig || r, base = rowBase(r);
    if (o.slice) return 'slice the bus, not a slice';
    if (!isVec(base) || base.bit != null || base.same) return 'not a bus';
    if (!(msb >= lsb && msb < base.width)) return `[${msb}:${lsb}] is not in its ${base.width} bits (msb first, lsb 0)`;
    return null;
  },
  dupSlice(r, msb, lsb) {
    const why = this.sliceWhy(r, msb, lsb); if (why) return why;
    const base = rowBase(r), id = `${base.full}[${msb}:${lsb}]`; if (this.dups.has(id)) return this.dups.get(id);
    const d = sliceRow(base, msb, lsb), list = this.dupsBy.get(base) || [];
    this.dupsBy.set(base, [...list, d].sort((a, b) => a.dupN - b.dupN || (b.slice ? b.slice[0] : 0) - (a.slice ? a.slice[0] : 0)));
    this.dups.set(d.full, d); this.rowsStale = true; this.ugMemo = null; return d;
  },
  // a copy gone, and what was its (its bits' too): its colour, its radix; a bookmark on it goes to its signal, on its bit i to the bus's
  // bit i (a slice's: lsb + i). What still names its rows (the highlight, the run …): onlyFix in dupDone
  dupDrop(d) {
    const base = d.dupOf, f = d.full, list = this.dupsBy.get(base).filter(x => x !== d);
    const mine = p => typeof p === 'string' && (p === f || p.startsWith(f + '['));
    const bit = p => { const i = /^\[(\d+)\]$/.exec(p.slice(f.length)); return i && d.slice ? `[${d.slice[1] + +i[1]}]` : p.slice(f.length); };
    const to = p => (p === f ? base.full : mine(p) ? base.full + bit(p) : p);
    if (list.length) this.dupsBy.set(base, list); else this.dupsBy.delete(base);
    this.dups.delete(f); this.bitsOpen.delete(f);
    for (const m of [this.radixes, this.analogs, this.painted]) for (const p of [...m.keys()]) if (mine(p)) m.delete(p);
    for (const p of [...this.hiddenRows]) if (mine(p)) this.hiddenRows.delete(p);   // its bits hidden too
    for (const g of this.ugroups) g.signals = g.signals.filter(p => p !== f);
    for (const b of this.bms) b.signal = to(b.signal);
    for (const m of this.umarks) { m.signal = to(m.signal); m.dsignal = to(m.dsignal); }
    for (const s of this.spans) if (s.signals) s.signals = s.signals.map(to);
    this.picks.delete(d); this.selRun.delete(d);
    if (this.sel && (this.sel === d || this.sel.of === d || (this.sel.orig && this.sel.orig === d))) this.sel = base;
    if (this.rangeRow === d) this.rangeRow = base;
    this.rowsStale = true; this.ugMemo = null;
  },
  dupDone() { this.allRows(); this.onlyFix(); this.savePaint(); this.saveBookmarks(); this.saveRows(); if (this.cmp) this.cmpMarks(); this.renderNames();
    this.renderNotes(); this.draw(); },
  // the copies a state names, none other -> the ones of signals these waves have not got
  setDups(ids) {
    const want = (Array.isArray(ids) ? ids : []).map(String), bad = [];
    for (const d of [...this.dups.values()]) if (!want.includes(d.full)) this.dupDrop(d);
    for (const id of want) {
      const sl = !this.dups.has(id) && sliceId(id), sb = sl && this.M.rows.find(r => r.type === 'sig' && r.tr && r.full === sl.of);
      if (sl) { if (!(sb && typeof this.dupSlice(sb, sl.msb, sl.lsb) === 'object')) bad.push(id); continue; }
      const p = dupId(id), base = p && !this.dups.has(id) && this.M.rows.find(r => r.type === 'sig' && r.tr && r.full === p.of);
      if (base) this.dupPut(base, p.n); else if (!this.dups.has(id)) bad.push(id); }
    return bad;
  },
  // this browser's copy as another tab wrote it now (storage event): its part here, nothing written back
  async storeReload(key) {
    if (this.undoing || PTR.down || this.held) { setTimeout(() => this.root.isConnected && this.storeReload(key), 300); return; }   // a drag, a batch: after it
    this.noSave = true;
    try {
      if (key === this.bmKey) { const x = this.loadBookmarks(); Object.assign(this, { bms: x.bms, arrows: x.arrows, umarks: x.umarks, spans: x.spans });
        this.markers = this.pageMarks.concat(this.umarks); this.renderNotes(); this.draw(); }
      else if (key === this.paintKey) { this.painted.clear(); this.loadPaint(); this.renderNames(); this.draw(); }
      else {
        let o = {}; try { o = JSON.parse(localStorage.getItem(this.rowsKey) || '{}') || {}; } catch (e) { o = {}; }
        await this.setState({ wavelens: 'state', version: STATE_VERSION, dups: o.dups || [], bits: o.bits || [], radix: o.radix || {}, analog: o.analog || {},
          groups: o.groups || [], hidden: o.hidden || [], deltas: !!o.deltas, order: o.order || {} });
      }
    } catch (err) { this.logError(err, `what another tab kept was not read: ${err.message}`); } finally { this.noSave = false; }
    if (this.undoCur != null) this.undoCur = this.undoPart();   // not a step of this tab's history
    this.log('info', 'this view changed in another tab of the page: taken here', { quiet: true });
  },
  saveRows() {
    if (this.noSave) return;
    try {
      const order = Object.keys(this.order).length ? this.order : (this.orderWas && this.orderWas.order) || {};   // a sort's drop: kept aside (B-21)
      if (this.radixes.size || this.hiddenRows.size || Object.keys(order).length || this.analogs.size ||
        this.ugroups.length || this.bitsOpen.size || this.dups.size || this.deltas ||
        (this.M.measures || []).length) {   // (the Δ off on a page with measurements: kept off)
        localStorage.setItem(this.rowsKey,
        JSON.stringify({ radix: Object.fromEntries(this.radixes), hidden: [...this.hiddenRows], analog: Object.fromEntries(this.analogs),
          groups: this.groupList(), bits: [...this.bitsOpen], dups: [...this.dups.keys()], deltas: this.deltas,
          ...(Object.keys(order).length ? { order: ownOrder(order) } : {}) }));
      } else localStorage.removeItem(this.rowsKey);
    } catch (e) { /* private mode */ }
  },
  loadPaint() {
    try { for (const [k, c] of Object.entries(JSON.parse(localStorage.getItem(this.paintKey) || '{}'))) if (colorOk(c)) this.painted.set(k, c); }
    catch (e) { /* no storage */ }
  },
  // the edge style of the waves ("auto" | "wavedrom" | "questa" | "square"; null: the settings' again), from the bar's list;
  // kept in this browser. Signals with a style of their own keep it
  setStyle(name) {   // the bar's own layer: kept only when it differs from the settings (their style comes back with them)
    const base = settings(GLOBAL, this.M.cfg, this.opts).style;
    if (hasKey(EDGES, name) && name !== base) this.local.style = name; else delete this.local.style;
    this.saveLook();
    this.S.style = this.local.style || settings(GLOBAL, this.M.cfg, this.opts).style;
    if (this.wsEl) this.wsEl.value = this.S.style;
    this.draw(); this.settingsChanged(); return this;
  },
  loadLook() { try { const o = JSON.parse(localStorage.getItem(this.lookKey) || '{}'), L = {}; if (o && hasKey(EDGES, o.style)) L.style = o.style;
      if (o && o.gap && typeof o.gap === 'object') L.gap = o.gap;
      if (o && o.cyc && typeof o.cyc === 'object') L.cyc = o.cyc;
      if (o && (typeof o.maxHeight === 'string' || typeof o.maxHeight === 'number')) L.maxHeight = o.maxHeight;
      if (o && typeof o.toolsFolded === 'boolean') L.toolsFolded = o.toolsFolded;
      if (o && typeof o.cursorSnap === 'number' && o.cursorSnap >= 0) L.cursorSnap = o.cursorSnap;
      if (o && Array.isArray(o.toolsHidden)) L.toolsHidden = toolNames(o.toolsHidden);
      const B = barKept();   // the bar's arrangement and its short form: this browser's, one for every viewer of it
      if (B.layout !== undefined) L.toolLayout = B.layout;
      if (B.compact !== undefined) L.toolsCompact = B.compact;
      for (const [k, b] of [['stripGroups', 'sg'], ['toolAt', 'at'], ['cursorStrip', 'strip'], ['cursorStripAt', 'stripAt']]) {
        if (B[b] !== undefined) L[k] = B[b]; }
      return L; } catch (e) { return {}; } },
  // where the rows scroll: 'window' (in the viewer, maxHeight high: height, else the settings', else 80vh; the bar above
  // them) or 'page' (with the page; the bar sticks to the top while the rows go by); null: the settings' again. Kept in
  // this browser (the bar's own layer), as the edge style
  setScroll(mode, height) {
    const base = settings(GLOBAL, this.M.cfg, this.opts).maxHeight, win = base != null && base !== '';
    if (mode === 'page') { if (win) this.local.maxHeight = ''; else delete this.local.maxHeight; }
    else if (mode === 'window') { const h = height ?? (win ? base : '80vh');
      if (win && h === base) delete this.local.maxHeight; else this.local.maxHeight = h; }
    else delete this.local.maxHeight;
    this.saveLook(); this.S.maxHeight = 'maxHeight' in this.local ? this.local.maxHeight : base;   // this setting only (restyle: the sort too)
    this.layoutShow(); this.draw(); this.settingsChanged(); return this;
  },
  // the bar's tools folded to its title line (true) or open; null: the settings' again
  setTools(fold) {
    const base = !!settings(GLOBAL, this.M.cfg, this.opts).toolsFolded;
    if (fold == null || !!fold === base) delete this.local.toolsFolded; else this.local.toolsFolded = !!fold;
    this.toolsPeek = false;   // (/ had opened them for the find)
    this.saveLook(); this.S.toolsFolded = 'toolsFolded' in this.local ? this.local.toolsFolded : base;
    this.layoutShow(); this.draw(); return this;
  },
  // the bar's short form (toolsCompact): 'auto' (when the bar is narrower than BAR_SHORT px), true (always), false (never); null: the
  // settings' again. Kept in this browser for every viewer of it (wavelens.bar), as the arrangement; o.only: this viewer only (a
  // state loaded, a command)
  setToolsCompact(c, o = {}) {
    const base = compactOf(settings(GLOBAL, this.M.cfg, this.opts).toolsCompact), want = c == null ? base : compactOf(c);
    if (want === base) delete this.local.toolsCompact; else this.local.toolsCompact = want;
    if (!o.only) barKeep(this, { compact: want === base ? undefined : want });
    this.S.toolsCompact = want; this.layoutShow(); this.draw(); this.settingsChanged(); return this;
  },
  // the bar's arrangement (toolLayout, toolLines: lines of group labels; null: the default order) put on the bar. Kept in this
  // browser for every viewer of it (wavelens.bar; o.mine: as Mine, the user's own); o.only: this viewer only (a state loaded, a
  // command, a page's edits: the browser's stays as it is)
  setToolLayout(L, o = {}) {
    const base = toolLines(settings(GLOBAL, this.M.cfg, this.opts).toolLayout), want = L === undefined ? base : toolLines(L);
    if (JSON.stringify(want) === JSON.stringify(base)) delete this.local.toolLayout; else this.local.toolLayout = want;
    if (!o.only) barKeep(this, Object.assign({ layout: 'toolLayout' in this.local ? want : undefined }, o.mine && want ? { mine: want } : {}));
    this.S.toolLayout = 'toolLayout' in this.local ? this.local.toolLayout : base;
    this.arrangeTools(); this.layoutShow(); this.draw(); this.settingsChanged(); return this;
  },
  // the groups in the strip over the time axis now (stripGroups; cursorStrip false: without the cursor and the edges)
  stripGroups() { const g = stripNames(this.S.stripGroups); return this.S.cursorStrip === false ? g.filter(n => n !== 'cursor' && n !== 'edges') : g; },
  // where a group is placed (toolAt: 0 .. 1 of the room its line or the strip leaves it), null: none (in the flow of its line); in the
  // strip one always is: STRIP_AT0 (the cursor and the edges: cursorStripAt, 0.53's)
  toolAtOf(n) {
    const A = toolAts(this.S.toolAt); if (hasKey(A, n)) return A[n];
    if (!this.stripGroups().includes(n)) return null;
    return n === 'cursor' || n === 'edges' ? stripAt(this.S.cursorStripAt) : STRIP_AT0[n] ?? 0;
  },
  // the groups in the strip (a list; null: the settings' again) and the groups placed ({label: 0 .. 1}; null: the settings'). Kept in
  // this browser for every viewer of it (wavelens.bar), as the arrangement; o.only: this viewer only
  setStripGroups(list, o = {}) {
    const base = stripNames(settings(GLOBAL, this.M.cfg, this.opts).stripGroups), want = list == null ? base : stripNames(list);
    const same = want.join() === base.join(); if (same) delete this.local.stripGroups; else this.local.stripGroups = want;
    if (!o.only) barKeep(this, Object.assign({ sg: same ? undefined : want }, o.mine ? { msg: want } : {}));
    this.S.stripGroups = want; if (!this.stripGroups().length) this.stripLock(true);
    this.arrangeTools(); this.layoutShow(); this.draw(); this.settingsChanged(); return this;
  },
  setToolAt(map, o = {}) {
    const base = toolAts(settings(GLOBAL, this.M.cfg, this.opts).toolAt), want = map == null ? base : toolAts(map);
    const same = JSON.stringify(want) === JSON.stringify(base); if (same) delete this.local.toolAt; else this.local.toolAt = want;
    if (!o.only) barKeep(this, Object.assign({ at: same ? undefined : want }, o.mine ? { mat: want } : {}));
    this.S.toolAt = want; this.barFit(); this.settingsChanged(); return this;
  },
  // one group placed (at 0 .. 1, "center" …) or back in the flow (null)
  placeTool(n, at, o = {}) {
    const A = toolAts(this.S.toolAt); if (at == null) delete A[n]; else A[n] = stripAt(at);
    return this.setToolAt(A, o);
  },
  // 0.53's: the cursor and the edges in the strip or not (cursorStrip), their place (both placed there: toolAt)
  setCursorStrip(on, o = {}) {
    const base = settings(GLOBAL, this.M.cfg, this.opts).cursorStrip !== false, want = on == null ? base : !!on;
    if (want === base) delete this.local.cursorStrip; else this.local.cursorStrip = want;
    if (!o.only) barKeep(this, { strip: want === base ? undefined : want });
    this.S.cursorStrip = want; if (!this.stripGroups().length) this.stripLock(true);
    this.arrangeTools(); this.layoutShow(); this.draw(); this.settingsChanged(); return this;
  },
  setStripAt(p, o = {}) {
    const A = toolAts(this.S.toolAt);
    if (p == null) { delete A.cursor; delete A.edges; } else A.cursor = A.edges = stripAt(p);
    return this.setToolAt(A, o);
  },
  // the strip's 🔒: locked (true: the ⠿ gone, nothing moves a box) or not; not kept (a page opened again: locked)
  stripLock(lock) {
    this.stripOpen = !lock; const a = this.root.querySelector('.bar .axs'); if (!a) return this;
    a.classList.toggle('open', !lock); const b = a.querySelector('[data-act=axlock]');
    if (b) { b.setAttribute('aria-pressed', !lock); b.setAttribute('aria-label', lock ? 'unlock the strip: ⠿ moves a box' : 'lock the strip as it is'); }
    for (const g of a.querySelectorAll('.axg')) { if (lock && document.activeElement === g && b) b.focus(); g.hidden = lock; }   // (⠿ in focus: to 🔒)
    return this.stripFit();   // (the boxes wider by their ⠿)
  },
  stripShow() { return this.stripFit(); },
  // the strip laid out: a box per group of it (shown: its group shown), each at its place in the room (at: 0 .. 1 of the room left by
  // it; a drag's place meanwhile), in the order of their middles, none over another (STRIP_GAP px between them: the later one pushed
  // right, then back left at the right end); too narrow for them all: the find's rarer controls behind its ⋯ (tight), then rows of
  // as many as fit, each at its place. The room as high as they are, in whole pixels (the sticky canvas lies right under the bar).
  // Arranging: there even with no box (a line to drop a group on)
  stripFit() {
    const a = this.root.querySelector('.bar .axs'); if (!a) return this;
    const room = a.querySelector('.axr'), drag = this.stripDrag, SG = this.stripGroups();
    const boxes = [...room.querySelectorAll(':scope > .axb')].map(el => ({ el, n: el.dataset.tg, g: el.querySelector(':scope > .tg') }));
    // (a group floating over the waves, the find on / or ctrl+F: its box no box, out of the strip's layout)
    for (const x of boxes) { const fl = !!x.g && x.g.classList.contains('float'); x.el.classList.toggle('fl', fl);
      x.el.hidden = !fl && (!x.g || x.g.hidden || x.g.classList.contains('off')); }
    const on = boxes.filter(x => !x.el.hidden && !x.el.classList.contains('fl'));
    const fl = boxes.some(x => x.el.classList.contains('fl'));   // (a floating group only: the strip no band, its group over the waves)
    a.hidden = !on.length && !fl && !this.arranging; a.classList.toggle('empty', !on.length); a.classList.toggle('flonly', !on.length && fl && !this.arranging);
    room.style.height = ''; if (!on.length || !room.clientWidth) return this;
    const W = room.clientWidth, at = x => stripAt(drag && drag.at[x.n] != null ? drag.at[x.n] : this.toolAtOf(x.n) ?? 0);
    a.classList.remove('tight');
    const sum = () => on.reduce((t, x) => t + x.el.offsetWidth, 0) + STRIP_GAP * (on.length - 1);
    if (sum() > W) a.classList.add('tight');
    for (const x of on) { x.w = x.el.offsetWidth; x.h = x.el.offsetHeight; x.left = at(x) * Math.max(0, W - x.w); }
    on.sort((p, q) => p.left - q.left || SG.indexOf(p.n) - SG.indexOf(q.n));   // (two at one place: in the strip's order)
    const rows = []; let used = Infinity;   // as many a row as fit, in that order
    for (const x of on) { if (used + STRIP_GAP + x.w > W) { rows.push([]); used = -STRIP_GAP; } rows[rows.length - 1].push(x); used += STRIP_GAP + x.w; }
    let top = 0;
    for (const r of rows) {
      for (let i = 1; i < r.length; i++) r[i].left = Math.max(r[i].left, r[i - 1].left + r[i - 1].w + STRIP_GAP);
      for (let i = r.length - 1; i >= 0; i--) r[i].left = Math.max(0, Math.min(r[i].left, (i < r.length - 1 ? r[i + 1].left - STRIP_GAP : W) - r[i].w));
      for (const x of r) x.top = top;
      top += Math.max(...r.map(x => Math.ceil(x.h))) + STRIP_GAP / 2;
    }
    for (const x of on) { x.el.style.left = Math.round(x.left) + 'px'; x.el.style.top = x.top + 'px'; }
    room.style.height = (top - STRIP_GAP / 2) + 'px';
    this.stripOrder = on.map(x => x.n);   // (left to right, row by row: the drag sees a swap by it)
    return this;
  },
  // the bar's lines: a group placed (toolAt) pushed to its place by a margin, the rest in the flow; a line that would wrap with the
  // margins (a narrow bar) is in the flow alone
  lineFit() {
    if (this.arrDrag) return this;
    const A = toolAts(this.S.toolAt);
    for (const ln of this.root.querySelectorAll('.bar .tools > .tln:not(.newln)')) {
      const gs = [...ln.children].filter(g => g.classList.contains('tg') && g.offsetParent && !g.classList.contains('float'));
      for (const g of gs) g.style.marginLeft = '';
      if (!gs.some(g => hasKey(A, g.dataset.tg)) || !ln.clientWidth) continue;
      const top0 = gs[0].offsetTop; if (gs.some(g => g.offsetTop > top0 + 2)) continue;   // wrapped already: as it is
      const L = ln.getBoundingClientRect().left, W = ln.clientWidth;
      for (const g of gs) { if (!hasKey(A, g.dataset.tg)) continue;
        const r = g.getBoundingClientRect(), want = A[g.dataset.tg] * Math.max(0, W - r.width), now = r.left - L;
        if (want > now + 0.5) g.style.marginLeft = Math.round(want - now) + 'px'; }
      if (gs.some(g => g.offsetTop > top0 + 2)) for (const g of gs) g.style.marginLeft = '';
    }
    return this;
  },
  // wavelens.bar changed (another viewer of this page, another page of this browser, another tab of VS Code): its arrangement,
  // short form and the tools' folding and groups again, nothing written; undo starts from it (no step of its own)
  barReload() {
    const L = this.loadLook(), base = settings(GLOBAL, this.M.cfg, this.opts);
    for (const k of ['toolLayout', 'toolsCompact', 'toolsHidden', 'toolsFolded', 'stripGroups', 'toolAt', 'cursorStrip', 'cursorStripAt']) {
      if (k in L) this.local[k] = L[k]; else delete this.local[k]; }
    this.S.stripGroups = 'stripGroups' in this.local ? this.local.stripGroups : stripNames(base.stripGroups);
    this.S.toolAt = 'toolAt' in this.local ? this.local.toolAt : toolAts(base.toolAt);
    this.S.cursorStrip = 'cursorStrip' in this.local ? this.local.cursorStrip : base.cursorStrip !== false;
    this.S.cursorStripAt = 'cursorStripAt' in this.local ? this.local.cursorStripAt : stripAt(base.cursorStripAt);
    this.S.toolLayout = 'toolLayout' in this.local ? this.local.toolLayout : toolLines(base.toolLayout);
    this.S.toolsCompact = 'toolsCompact' in this.local ? this.local.toolsCompact : compactOf(base.toolsCompact);
    this.S.toolsHidden = 'toolsHidden' in this.local ? this.local.toolsHidden : toolNames(base.toolsHidden);
    this.S.toolsFolded = 'toolsFolded' in this.local ? this.local.toolsFolded : !!base.toolsFolded;
    this.arrangeTools(); this.layoutShow(); this.draw();
    if (this.undoCur != null && !this.undoing) this.undoCur = this.undoPart();
    return this;
  },
  // where a group goes (its line element, the group to go before; null: the end of it): the line of the arrangement that names it
  // (made when missing), before the next one it names there; a group it does not name (or no arrangement): its line of TOOL_LINES
  // (else "more"), after the last of the groups before it there
  toolSlot(group) {
    const tools = this.root.querySelector('.bar .tools'), L = toolLines(this.S.toolLayout), K = Object.keys(TOOL_LINES);
    const lnOf = i => ['time', 'find', 'rows'][i] || 'l' + i;
    const line = name => { let ln = tools.querySelector(`:scope > .tln[data-ln="${name}"]`);
      if (!ln) { const order = ['time', 'find', 'rows', 'l3', 'l4', 'l5', 'more'], i = order.indexOf(name), at = [...tools.querySelectorAll(':scope > .tln')]
        .find(x => order.indexOf(x.dataset.ln) > i || order.indexOf(x.dataset.ln) < 0);
        tools.insertAdjacentHTML('beforeend', toolLine(name, '')); ln = tools.lastElementChild; if (at) tools.insertBefore(ln, at); }
      return ln; };
    const li = L ? L.findIndex(l => l.includes(group)) : -1;
    const here = g => [...this.root.querySelectorAll('.bar .tools .tg')].find(x => x.dataset.tg === g);
    if (li >= 0) { const after = L[li].slice(L[li].indexOf(group) + 1).map(here).find(x => x && x.parentElement === line(lnOf(li))) || null;
      return [line(lnOf(li)), after]; }
    const ln = line(TOOL_LINES[group] || 'more'), i = K.indexOf(group);
    const kids = [...ln.children].filter(x => x.classList.contains('tg') && x.dataset.tg !== group);
    if (i < 0) return [ln, null];
    const prev = kids.filter(x => { const j = K.indexOf(x.dataset.tg); return j >= 0 && j < i && TOOL_LINES[x.dataset.tg] === TOOL_LINES[group]; }).pop();
    return [ln, prev ? prev.nextElementSibling : kids.find(x => K.indexOf(x.dataset.tg) > i) || null];
  },
  // every group to its place of the arrangement (none: the default order); a group moves only when it is not there already (the
  // focus in it stays), the floating find stays where it floats; the lines the arrangement added and left empty go
  arrangeTools() {
    const tools = this.root.querySelector('.bar .tools'); if (!tools) return this;
    // the strip over the time axis: a box for each of its groups (its ⠿ and the group), out of the lines; a group no more of it back
    // in them below, its box gone (the find floating stays where it floats)
    const room = this.root.querySelector('.bar .axs .axr'), SG = this.stripGroups();
    if (room) {
      for (const box of [...room.querySelectorAll(':scope > .axb')]) {
        const g = box.querySelector(':scope > .tg'); if (SG.includes(box.dataset.tg) || (g && g.classList.contains('float'))) continue;
        if (g) tools.querySelector(':scope > .tln').appendChild(g);
        box.remove();
      }
      for (const n of SG) {
        const g = [...tools.querySelectorAll(':scope > .tln > .tg')].find(x => x.dataset.tg === n); if (!g || g.classList.contains('float')) continue;
        let box = [...room.querySelectorAll(':scope > .axb')].find(b => b.dataset.tg === n);
        if (!box) { room.insertAdjacentHTML('beforeend', `<div class="axb" data-tg="${esc(n)}"><button type="button" class="axg" data-act="axgrip" ` +
          `aria-label="move ${esc(n)}: drag, or ← → Home End"${this.stripOpen ? '' : ' hidden'}>⠿</button></div>`); box = room.lastElementChild;
          // a box's width changes by itself (the edges' value field, the find's Unpaint, its ⠿): the strip laid out again, a frame later
          if (!this.stripRO && G.ResizeObserver) this.stripRO = new ResizeObserver(() => { cancelAnimationFrame(this.stripRaf);
            this.stripRaf = requestAnimationFrame(() => { if (this.root.isConnected) this.stripFit(); }); });
          if (this.stripRO) this.stripRO.observe(box); }
        g.classList.remove('rs', 're', 'end'); g.style.marginLeft = ''; box.appendChild(g);
      }
    }
    const gs = [...tools.querySelectorAll(':scope > .tln > .tg')].filter(g => !g.classList.contains('float')), L = toolLines(this.S.toolLayout) || [];
    const named = L.flat(), by = new Map(gs.map(g => [g.dataset.tg, g]));
    for (const l of L) { let prev = null;   // the lines of the arrangement, each in its order
      for (const n of l) { const g = by.get(n); if (!g) continue;
        const ln = this.toolSlot(n)[0], before = prev ? prev.nextElementSibling : ln.firstElementChild;
        if (before !== g) ln.insertBefore(g, before);
        prev = g; } }
    const rest = [...Object.keys(TOOL_LINES).filter(n => by.has(n) && !named.includes(n)),   // the others where TOOL_LINES has them
      ...gs.map(g => g.dataset.tg).filter(n => !named.includes(n) && !hasKey(TOOL_LINES, n))];
    for (const n of rest) { const g = by.get(n), [ln, before] = this.toolSlot(n);
      if (before !== g && !(g.parentElement === ln && g.nextElementSibling === before)) ln.insertBefore(g, before); }
    for (const ln of tools.querySelectorAll(':scope > .tln')) if (/^l\d$/.test(ln.dataset.ln) && !ln.children.length) ln.remove();
    return this.stripShow();
  },
  // ⚙ Snap to edges: a click puts the cursor on a near edge (cursorSnap px: the settings', else 8) or never (0). Kept in this browser
  setSnap(on) {
    const base = settings(GLOBAL, this.M.cfg, this.opts).cursorSnap, want = on ? (base > 0 ? base : 8) : 0;
    if (want === base) delete this.local.cursorSnap; else this.local.cursorSnap = want;
    this.saveLook(); this.S.cursorSnap = want; this.barSync(true); return this;
  },
  // the bar's tool groups left out (their labels: "cursor", "find", "go to" …; ⚙ Tools in the bar, the right button on the bar); null:
  // the settings' again. Kept in this browser, as the folding of the tools; / and ctrl+F still float the find over the waves
  setToolsHidden(list) {
    const base = toolNames(settings(GLOBAL, this.M.cfg, this.opts).toolsHidden), want = list == null ? base : toolNames(list);
    if (list == null || want.join() === base.join()) delete this.local.toolsHidden; else this.local.toolsHidden = want;
    this.saveLook(); this.S.toolsHidden = want; this.layoutShow(); this.draw(); return this;
  },
  // the bar's tool groups there now (a group made only while it has something: compare), in their order
  toolGroups() {
    return [...new Set([...this.root.querySelectorAll('.bar .tools .tg, .bar .axs .tg')].filter(g => !g.hidden).map(g => g.dataset.tg).filter(Boolean))];
  },
  // the classes and the buttons of the two: the rows' scroll box, the sticky bar's height (the canvas and the names' header under it)
  layoutShow() {
    const S = this.S, r = this.root, win = S.maxHeight != null && S.maxHeight !== '', fold = !!S.toolsFolded && !this.toolsPeek;
    r.classList.toggle('wv-scroll', win); r.classList.toggle('wv-tools-folded', fold);
    const sp = r.querySelector('.bar [data-act=spage]');   // a page that is not all in itself, a dump opened in it: Save keeps the view
    if (sp) sp.hidden = S.savePage === false || !!this.opts.dumpSrc || !!PAGE.why;
    const sv = r.querySelector('.bar [data-act=svload]'); if (sv) sv.hidden = !r.querySelector('.bar button[data-sv=load]');
    if (win) r.style.setProperty('--wv-max-h', typeof S.maxHeight === 'number' ? S.maxHeight + 'px' : String(S.maxHeight));
    const t = r.querySelector('.bar button[data-act=tools]');
    if (t) { t.textContent = fold ? '▾ tools' : '▴'; t.setAttribute('aria-expanded', !fold);
      t.setAttribute('aria-label', fold ? 'open the tools' : 'fold the tools'); }
    // the tool groups left out (toolsHidden); a line with none left gone; one whose only group floats (the find) out of the flow (T-19)
    const H = new Set(toolNames(S.toolsHidden));
    for (const ln of r.querySelectorAll('.bar .tools .tln')) {
      const gs = [...ln.children].filter(g => g.classList.contains('tg') && !g.hidden);
      const on = gs.filter(g => !g.classList.toggle('off', H.has(g.dataset.tg)));
      const fl = gs.some(g => g.classList.contains('float')), still = on.filter(g => !g.classList.contains('float'));
      ln.hidden = !still.length && !fl; ln.classList.toggle('fl', !still.length && fl);
    }
    for (const g of r.querySelectorAll('.bar .axs .tg')) g.classList.toggle('off', H.has(g.dataset.tg));
    this.stripShow();
    // a group's ⋯ (a plugin's group with a .more gets one) and the menus' headers: data-own, the controls they hold (the tests open them)
    for (const g of r.querySelectorAll('.bar .tg')) { const m = g.querySelector(':scope > .more');
      if (m && !g.querySelector(':scope > .mx')) g.insertAdjacentHTML('beforeend', '<button type="button" class="mx" data-act="more" aria-haspopup="true" ' +
        `aria-expanded="false" aria-label="more of ${esc(g.dataset.tg || '')}">⋯</button>`); }
    const owns = box => [...new Set([...box.querySelectorAll('[data-act], [data-svj], input:not([type=file]), select')].map(x => x.dataset.act ||
      (x.dataset.svj != null ? 'svj' : x.classList[0])).filter(Boolean))].join(' ');
    for (const h of r.querySelectorAll('.bar [data-pop]:not(.bpop)')) { const box = r.querySelector(`.bar .bpop[data-pop="${h.dataset.pop}"]`);
      if (box) h.dataset.own = owns(box); }
    for (const x of r.querySelectorAll('.bar .tg > .mx')) x.dataset.own = owns(x.parentElement.querySelector(':scope > .more'));
    this.barSync(true); this.barFit();
  },
  // the short form (toolsCompact; 'auto': a bar narrower than BAR_SHORT px), the rows of the tools marked (rs: the first group of a
  // visual row, re: the last; T-15) and the filters of the head folded into one when the readout would be cut short; on a
  // resize of the bar too (the observer, a frame later: its own changes are not a loop)
  barFit() {
    const bar = this.root.querySelector('.bar'); if (!bar || !bar.clientWidth) return;   // not laid out (a closed card): when it is
    const c = compactOf(this.S.toolsCompact), short = c === true || (c === 'auto' && bar.clientWidth < BAR_SHORT);
    if (bar.classList.contains('short') !== short) { this.popClose(); bar.classList.toggle('short', short); }
    for (let pass = 0; pass < 3; pass++) {   // the marks change the groups' widths: again until the rows stand
      let moved = false;
      for (const ln of bar.querySelectorAll('.tools .tln')) {
        const gs = [...ln.children].filter(g => g.classList.contains('tg') && g.offsetParent && !g.classList.contains('float'));
        gs.forEach((g, i) => {
          const rs = i === 0 || g.offsetTop > gs[i - 1].offsetTop + 2, re = i === gs.length - 1 || gs[i + 1].offsetTop > g.offsetTop + 2;
          if (g.classList.contains('rs') !== rs || g.classList.contains('re') !== re) moved = true;
          g.classList.toggle('rs', rs); g.classList.toggle('re', re); g.classList.toggle('end', re); });
      }
      if (!moved) break;
    }
    // the chips: folded into "N filters ▾" when, beside them, the readout would have less than 260 px and be cut (or not fit at all:
    // the head would wrap); the room worked out from the widths of the rest of the head, so folding does not undo itself; a narrow
    // head (the readout on a row of its own) always folds them
    const chips = bar.querySelector('.chips'), cn = bar.querySelector('.chipn'), rd = bar.querySelector('.rd'), cur = bar.querySelector('.cur');
    if (chips && cn && rd && cur) {
      const head = rd.parentElement, hs = getComputedStyle(head), n = [...chips.children].filter(x => !x.hidden).length;
      const folded = chips.classList.contains('fold');
      const wide = getComputedStyle(rd).flexBasis !== '100%', gap = parseFloat(hs.columnGap) || 0, ext = e => { const c = getComputedStyle(e);
        return e.getBoundingClientRect().width + parseFloat(c.marginLeft) + parseFloat(c.marginRight) + gap; };
      const rest = [...head.children].filter(e => e !== rd && e !== chips && e !== cn && e.getClientRects().length).reduce((t, e) => t + ext(e), 0);
      const room = head.clientWidth - parseFloat(hs.paddingLeft) - parseFloat(hs.paddingRight) - rest - (n ? chips.offsetWidth + gap : 0);
      // (a narrow head: always folded, so the head keeps its rows with or without filters)
      const fold = wide ? n > 1 && room < 260 && (cur.scrollWidth > room || room < parseFloat(getComputedStyle(rd).flexBasis)) : n > 0;
      if (fold !== folded) { if (!fold) this.popClose(chips); chips.classList.toggle('fold', fold); }
      cn.hidden = !fold; if (fold) cn.textContent = `${n} filter${n === 1 ? '' : 's'} ▾`;
    }
    this.lineFit(); this.stripFit();   // (their room changed with the bar)
    if (this.arrDlg) this.arrPlace();
  },
  // the bar's buttons by the viewer's state (disabled, pressed, the radix of the selection), when it changed (force: anyway)
  barSync(force) {
    if (!this.bar) return;
    const st = barState(this), key = JSON.stringify(st); if (!force && key === this.barKey) return; this.barKey = key;
    const q = s => this.root.querySelector('.bar ' + s), set = (s, k, val) => { const b = q(s); if (b) { if (k === 'disabled') b.disabled = val;
      else b.setAttribute(k, val); } };
    set('[data-act=zlast]', 'disabled', st.zlast); set('[data-act=zrange]', 'disabled', st.zrange);
    for (const a of ['mprev', 'mnext', 'mlist']) set(`[data-act=${a}]`, 'disabled', st.marks);
    set('[data-act=cycles]', 'aria-pressed', st.cyc); set('[data-act=cycles]', 'disabled', st.cycOff && !st.cyc);
    set('[data-act=gaps]', 'aria-pressed', st.gaps);
    const rx = q('select.rx'); if (rx && document.activeElement !== rx) { rx.disabled = st.rxOff; rx.value = st.rx; }
    const m = q('.bpop.wv-gear'); if (!m) return;   // ⚙: its ticks
    const tick = (b, on) => { b.setAttribute('aria-checked', on); const c = b.querySelector('.ck'); if (c) c.textContent = on ? '✓' : ''; };
    const h = document.documentElement, th = THEMES.includes(h.dataset.theme) ? h.dataset.theme : 'auto', cp = compactOf(this.S.toolsCompact);
    for (const b of m.querySelectorAll('[data-act=theme]')) tick(b, b.dataset.v === th);
    for (const b of m.querySelectorAll('[data-act=compact]')) tick(b, b.dataset.v === (cp === true ? 'on' : cp === false ? 'off' : 'auto'));
    tick(m.querySelector('[data-act=scroll]'), this.S.maxHeight != null && this.S.maxHeight !== '');
    tick(m.querySelector('[data-act=snap]'), this.S.cursorSnap > 0); tick(m.querySelector('[data-act=strip]'), this.stripGroups().length > 0);
    const H = new Set(toolNames(this.S.toolsHidden)), tl = m.querySelector('.subtg').nextElementSibling, gs = this.toolGroups();   // Tools in the bar ▸
    if (tl.dataset.g !== gs.join()) { tl.dataset.g = gs.join(); tl.innerHTML = mItem('tgall', 'Show all') + mItem('tgnone', 'Hide all') + '<hr>' +
      gs.map(g => mTick('tg', esc(g.charAt(0).toUpperCase() + g.slice(1)), ` data-tg="${esc(g)}"`)).join(''); }
    for (const b of tl.querySelectorAll('[data-act=tg]')) tick(b, !H.has(b.dataset.tg));
  },
  // a menu of the bar (its header: a button with data-pop; ⋯: the group's .more; the filters' chips) opened under its header (at, [x, y]:
  // there, the right button on the bar) or closed; one at a time but a menu inside the ⋯ of a group; Esc, a click elsewhere close them
  popToggle(head, box) {
    box = box || this.root.querySelector(`.bar .bpop[data-pop="${head.dataset.pop}"]`); if (!box) return this;
    return (this.pops || []).some(p => p.box === box) ? this.popClose(box) : this.popOpen(head, box);
  },
  popOpen(head, box, at = null) {
    box = box || this.root.querySelector(`.bar .bpop[data-pop="${head.dataset.pop}"]`); if (!box) return this;
    this.closeMenu();
    const keep = (this.pops || []).findIndex(q => !q.box.contains(head));   // the ones it is opened from stay
    if (keep >= 0) this.popClose(this.pops[keep].box);
    const p = { head, box }; this.pops = [...(this.pops || []), p];
    this.barSync(true);
    if (box.classList.contains('more')) box.parentElement.classList.add('open'); else if (box.classList.contains('chips')) box.classList.add('open');
    else { box.hidden = false; box.classList.add('wv-menu'); }
    head.setAttribute('aria-expanded', 'true');
    // fixed under its header (or at the pointer), inside the bar's width and the window
    p.place = () => {
      const bar = this.root.querySelector('.bar').getBoundingClientRect(), h = at ? { left: at[0], right: at[0], bottom: at[1] } : head.getBoundingClientRect();
      box.style.maxWidth = Math.max(160, Math.min(bar.width, innerWidth) - 8) + 'px'; box.style.left = box.style.top = '0px';
      const w = box.offsetWidth, hh = box.offsetHeight, lo = Math.max(4, bar.left + 4), hi = Math.min(innerWidth, bar.right) - 4;
      box.style.left = Math.max(lo, Math.min(at ? h.left : h.right - w, hi - w)) + 'px';
      box.style.top = Math.max(4, Math.min(h.bottom + 3, innerHeight - hh - 4)) + 'px';
    };
    p.place();
    const back = () => { const q = (this.pops || []).find(x => x.box === box); this.popClose(box); if (q) q.head.focus({ preventScroll: true }); };
    if (box.classList.contains('bpop')) {   // ↑ ↓ Home End, its submenus, Esc: closed, back on its header
      if (!box.wlSubs) { box.wlSubs = menuSubs(box); menuKeys(box, back, box.wlSubs); }
      const f = [...box.querySelectorAll(':scope > button, :scope > .msub > button, :scope > label.mi input, :scope > label.mi select')]
        .find(x => !x.hidden && x.getClientRects().length);
      if (f) f.focus({ preventScroll: true });
    } else if (!box.wlEsc) {   // ⋯, the chips: Esc closes them (not a menu of theirs: its own Esc)
      box.wlEsc = true;
      box.addEventListener('keydown', e => { if (e.key === 'Escape' && (this.pops || []).some(q => q.box === box) && !e.target.closest('.bpop')) {
        e.preventDefault(); e.stopPropagation(); back(); } });
    }
    if (!this.popOff) {   // a click outside every one closes them; the page scrolled: they follow their headers
      this.popOff = e => { if (!(this.pops || []).length || (e.target instanceof Node && this.pops.some(q => q.box.contains(e.target) ||
        q.head.contains(e.target)))) return; this.popClose(); };
      document.addEventListener('pointerdown', this.popOff, { capture: true, signal: this.ac.signal });
      window.addEventListener('scroll', () => (this.pops || []).forEach(q => q.place()), { capture: true, passive: true, signal: this.ac.signal });
    }
    return this;
  },
  // a menu of the bar closed, and the ones opened from it; none named: every one
  popClose(box) {
    const all = this.pops || [], i = box ? all.findIndex(p => p.box === box) : 0; if (i < 0 || !all.length) return this;
    for (const p of all.slice(i).reverse()) {
      const x = p.box; if (x.wlSubs) x.wlSubs.set(null);
      if (x.classList.contains('more')) x.parentElement.classList.remove('open'); else if (x.classList.contains('chips')) x.classList.remove('open');
      else { x.hidden = true; x.classList.remove('wv-menu', 'kb'); }
      x.style.left = x.style.top = x.style.maxWidth = ''; p.head.setAttribute('aria-expanded', 'false');
    }
    this.pops = all.slice(0, i); return this;
  },
  // the right button on the bar: the ⚙ menu at the pointer
  toolsMenu(cx, cy) { const h = this.root.querySelector('.bar .pgear'); this.popClose(); return this.popOpen(h, null, [cx, cy]); },
  saveLook() {
    const own = Object.fromEntries(Object.entries(this.local).filter(([k]) => k !== 'toolLayout' && k !== 'toolsCompact'));   // (those: wavelens.bar)
    try { if (Object.keys(own).length) localStorage.setItem(this.lookKey, JSON.stringify(own)); else localStorage.removeItem(this.lookKey);
      } catch (e) { /* private mode */ }
  },
  // the gaps of the pictures and WaveDrom saved from this viewer (settings gaps, gapIdle, gapKeep; the menu's own over them,
  // kept in this browser where they differ from the settings; null: the settings' again). A plugin keeping stretches
  // (view.extraKeep: expressions with ✂) has them on, on the waves, for as long as it does; gapBy: which ones say so; own: as
  // the settings and the menu have them, without that
  gapOpt(own) {
    const S = this.S, L = this.local.gap || {}, o = {}, by = !own && this.extraKeep ? this.extraKeep.by() : [];
    for (const k of GAP_KEYS) o[k] = L[k] !== undefined ? L[k] : S[k];
    o.gaps = !!o.gaps; o.gapOnly = !!o.gapOnly; o.gapView = !!o.gapView; o.gapSignals = prefixes(o.gapSignals); o.gapAux = prefixes(o.gapAux);
    o.gapClock = o.gapClock || null;
    if (!['off', 'clock', 'edges', 'rise', 'fall', 'any'].includes(o.gapCount)) o.gapCount = 'clock';
    if (by.length) { o.gaps = o.gapView = true; o.gapBy = by; }
    return o;
  },
  // kept: a state's own values (its plugins' parts, which came first, stay); else the gaps said off, or reset, end extraKeep's
  setGaps(o, kept) {
    const K = this.extraKeep;
    if (!o) delete this.local.gapWas;   // reset: nothing to go back to
    this.gapNo = null;   // a refused read of the gaps asked again (B-15)
    if (!kept && K && K.by().length) {
      if (!o || o.gaps === false || o.gapView === false) K.off(false, true);   // one step of undo with this change (B-12)
      if (o) o = Object.fromEntries(Object.entries(o).filter(([k, v]) => !(v === true && (k === 'gaps' || k === 'gapView'))));
    }
    const list = k => k === 'gapSignals' || k === 'gapAux', same = (k, v) => JSON.stringify(list(k) ? prefixes(v) : v) ===
      JSON.stringify(list(k) ? prefixes(this.S[k]) : this.S[k]);
    const own = Object.entries(Object.assign({}, this.local.gap, o)).filter(([k, v]) => o && GAP_KEYS.includes(k) && !same(k, v));
    if (own.length) this.local.gap = Object.fromEntries(own); else delete this.local.gap;
    this.saveLook(); return this.gapsChanged();
  },
  gapsChanged() { this.gapMemo = null; this.hdrH = this.headH(); this.syncGapBar(); this.renderNames(); this.draw(); this.settingsChanged(); return this; },
  // the gaps' rows, worked out again when the settings, the rows or the menu's gaps change (the names column asks per row)
  gapRows() {
    const m = this.gapMemo;
    if (m && m.S === this.S && m.rows === this.rowsAll) return m;
    const g = this.gapOpt(), all = [...this.M.rows, ...(this.rowsAll || this.allRows())];   // the model's rows first (a plugin may draw one again)
    const clk = g.gapClock ? gapRefs(all, g.gapClock)[0] || null : null;
    return (this.gapMemo = { S: this.S, rows: this.rowsAll, ref: new Set(gapRefs(all, g.gapSignals)), aux: new Set(gapRefs(all, g.gapAux)), clk });
  },
  // the signals the gaps follow (gapSignals: the menu's Gaps by this signal; none: the signals of the picture), a Set
  gapRefSet() { return this.gapRows().ref; },
  // the clock the gaps count cycles of: gapClock (the menu's "Gaps: cycles of this clock"), else clockFor(rows)
  gapClockRow() { return this.gapRows().clk; },
  // (then a 1-bit signal that ticks though not named a clock: ck; then a clock by its name not read yet, a large dump's: it is
  // read for the gaps, they counted in a fortieth of the dump meanwhile and for good, review 2026-11-23 B-02, B-04)
  gapClockFor(rows) {
    const sigs = rows.filter(r => r.type === 'sig'), unread = r => clkNamed(r) && r.lazy && !r.unread;
    return this.gapClockRow() || this.clockFor(sigs) || tickRow(sigs) || sigs.find(unread) || this.M.rows.find(unread) || null;
  },
  // the gaps on the waves turned on (gv, the bar's Gaps, an expression's "gaps": by), with o; what they were is kept to go back
  // to when the same turns them off (gapOff): off left the gaps of the pictures on, cut from then on and after a reload; the
  // last expression followed off left the waves cut by the rows drawn (review 2026-11-23 B-09)
  gapOn(o = {}, by = 'gv') {
    const g = this.gapOpt(true);
    if (!(g.gaps && g.gapView) && !this.local.gapWas) this.local.gapWas = { gaps: g.gaps, by };
    return this.setGaps({ ...o, gaps: true, gapView: true });
  },
  // off (by 'follow': the last expression followed off, the gaps turned on by it): as before gapOn; nothing kept: off
  gapOff(o = {}, by = 'gv') {
    const was = this.local.gapWas;
    if (by === 'follow' && !(was && was.by === 'follow' && !prefixes(o.gapSignals).length)) return this.setGaps(o);
    delete this.local.gapWas;
    return this.setGaps({ ...o, gaps: !!(was && was.gaps), gapView: false });
  },
  // the clock cycles (settings cycles, cycleClock, cycleZero; the menu's Cycles over them, kept in this browser where they
  // differ from the settings; null: the settings' again)
  cycOpt() {
    const L = this.local.cyc || {}, o = {};
    for (const k of CYC_KEYS) o[k] = L[k] !== undefined ? L[k] : this.S[k];
    o.cycles = !!o.cycles; o.cycleClock = o.cycleClock || null; o.cycleZero = zeroTime(o.cycleZero);
    if (o.cycleZero != null && !isFinite(o.cycleZero)) o.cycleZero = null;
    return o;
  },
  setCycles(o) {
    const own = Object.entries(Object.assign({}, this.local.cyc, o)).filter(([k, v]) => o && CYC_KEYS.includes(k) && JSON.stringify(v ?? null) !==
      JSON.stringify(this.S[k] ?? null));
    if (own.length) this.local.cyc = Object.fromEntries(own); else delete this.local.cyc;
    this.saveLook(); this.cycMemo = null; this.hdrH = this.headH();
    this.renderNames(); if (this.umarks.length) this.renderNotes(); this.draw(); this.settingsChanged(); return this;   // the Δ of the markers in cycles
  },
  // the clock the cycles count (cycleClock, else the clock found) and its rising edges, cycle 0 at iz; null: no band (off,
  // or no clock); any: the clock even with the band off (the cursor field's c147)
  cycData(any = false) {
    const o = this.cycOpt(); if (!o.cycles && !any) return null;
    const key = JSON.stringify(o);
    if (!this.cycMemo || this.cycMemo.key !== key) {
      const clk = cycClock(this.M.rows, o.cycleClock), ups = clk ? cycUps(clk) : [];
      // a large dump: the clock read whole, the band drawn when it is there (need resets the memo); one too busy to read whole: none
      const once = e => { if (this.cycNo !== clk) { this.cycNo = clk; this.toast(e.message); } };
      if (clk && (clk.lazy || clk.sum)) this.needWhole([clk], 'the cycles').catch(once);
      this.cycMemo = { key, d: clk && ups.length && !clk.sum ? { clk, ups, iz: cycZero(ups, o.cycleZero, this.M.t0) } : null };
    }
    return this.cycMemo.d;
  },
  // the rows a picture takes with gapOnly ("only them"): the signals the gaps follow, as laid out; null: not so
  // (and the clock they count, the signals counted in them)
  gapMask() {
    const g = this.gapOpt(), G = this.gapRows();
    if (!g.gaps || !g.gapOnly || !G.ref.size) return null;
    const L = this.rowsL || [], on = r => G.ref.has(r) || G.aux.has(r) || r === G.clk;
    return L.filter((r, i) => on(r) || (r.type === 'lane' && L[i + 1] && on(L[i + 1])));   // an arrows' lane over a row kept: kept
  },
  // the parts of [a, b] a picture or WaveDrom of these rows keeps (gapCuts): the idle stretches of the signals the gaps
  // follow (else of these rows) left out, in cycles of their clock (clockFor), the bookmarks' times kept; [[a, b]]: no gap
  cutsOf(a, b, rows) {
    const live = this.liveCuts(); if (live) return clipCuts(live.w.cuts, a, b);   // the gaps on the waves: what you see is what you save
    const ref = [...this.gapRefSet()], sigs = ref.length ? ref : rows.filter(r => r.type === 'sig' || (r.type === 'group' && r.sig));
    return gapCuts(sigs, a, b, this.gapOpt(), this.gapClockFor(ref.length ? rows : sigs), this.M.cycle, this.bms.map(x => x.t), ref.length > 0);
  },
});
