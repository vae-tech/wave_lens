/* wavelens/src/menu.js — the menus of a viewer: the right button's, the tools', your groups', your markers', a text asked for. */

// a colour picker's hex code beside it (#rrggbb): read, copied, typed or pasted (#abc, abc, C2255C too); a code typed is
// a pick to the picker's own listeners (its input and change events), a wrong one marked and put back when the field is left
const colorHex = s => { const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(s || '').trim());
  return m ? '#' + (m[1].length === 3 ? [...m[1]].map(c => c + c).join('') : m[1]).toLowerCase() : null; };
function hexFields(el) {
  const all = el.matches && el.matches('input[type=color]') ? [el] : el.querySelectorAll ? el.querySelectorAll('input[type=color]') : [];
  for (const c of all) {
    if (c.wlHex) continue;
    const t = c.wlHex = document.createElement('input');
    Object.assign(t, { type: 'text', className: 'wv-hex', spellcheck: false, maxLength: 7, value: c.value,
      title: 'The colour as a hex code: copy it, or type or paste one (#c2255c)' });
    t.setAttribute('aria-label', `${c.getAttribute('aria-label') || 'colour'}: hex code`);
    c.after(t);
    let own = false;   // a pick of the field's own: the text being typed stays as it is
    const back = () => { if (own) return; t.value = c.value; t.classList.remove('bad'); };
    const pick = type => { own = true; try { c.dispatchEvent(new Event(type, { bubbles: true })); } finally { own = false; } };
    c.addEventListener('input', back); c.addEventListener('change', back);
    t.addEventListener('focus', () => t.select());
    t.addEventListener('input', () => { const h = colorHex(t.value); t.classList.toggle('bad', !h);
      if (h && h !== c.value) { c.value = h; pick('input'); } });
    t.addEventListener('change', () => { const h = colorHex(t.value); if (h) { c.value = h; pick('change'); } back(); });
    // its keys are the field's (not the viewer's, not the menu's Esc); Enter and Esc leave it (Esc: the code of before)
    t.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') { back(); t.blur(); } else if (e.key === 'Enter') t.blur(); });
  }
}
// a submenu of a menu: its header (label: HTML, a class lc on it; kk: HTML before the ▸) and its box; nothing when the box has
// nothing to pick; an <hr> at either end of the box or two in a row left out
function menuSub(cls, label, html, kk = '', lc = '') {
  html = html.replace(/(<hr>)+/g, '<hr>').replace(/^<hr>|<hr>$/g, '');
  if (!/<(button|label|div class="mi)/.test(html)) return '';
  return `<div class="msub"><button type="button" role="menuitem" class="${cls}" aria-haspopup="menu" aria-expanded="false"><span` +
    `${lc ? ` class="${lc}"` : ''}>${label}</span><span class="kk">${kk}▸</span></button><div class="sub" role="menu" hidden>${html}</div></div>`;
}
// the submenus of a menu el (.msub: a header, a .sub box): one open at a time, beside the menu (on its right, else its left, else
// under its header inside the menu: a narrow window). The pointer on a header opens it at once when none is open, after a rest
// (180 ms) when another one is (on its way into the open box the pointer crosses other headers); resting on a plain item of the
// menu (300 ms) closes it. A click on a header opens it; a second click (or the first after the keys opened it) closes it.
// set(msub | null, how) opens one (closing the other) or none
function menuSubs(el) {
  let open = null, by = '', T = 0;
  const head = s => s.querySelector(':scope > button'), box = s => s.querySelector(':scope > .sub');
  // fixed on the screen by its header's place (the menu scrolls: an absolute one would be cut by it, B-83), measured at 0, 0
  // before it is placed (its width is its own, not cut by the window's edge)
  const place = s => {
    const b = box(s); b.classList.remove('in'); Object.assign(b.style, { left: '0px', top: '0px' });
    const m = el.getBoundingClientRect(), h = head(s).getBoundingClientRect(), w = b.offsetWidth, hh = b.offsetHeight;
    const left = m.right - 2 + w <= innerWidth - 4 ? m.right - 2 : m.left + 2 - w >= 4 ? m.left + 2 - w : null;
    if (left == null) { b.classList.add('in'); b.style.left = b.style.top = ''; b.scrollIntoView({ block: 'nearest' }); return; }
    Object.assign(b.style, { left: left + 'px', top: Math.max(4, Math.min(h.top - 5, innerHeight - 4 - hh)) + 'px' });
  };
  const set = (s, how = '') => {
    clearTimeout(T);
    if (open && open !== s) { box(open).hidden = true; head(open).setAttribute('aria-expanded', 'false'); }
    open = s; by = how; if (!s) return;
    if (box(s).hidden) { box(s).hidden = false; head(s).setAttribute('aria-expanded', 'true'); place(s); }
  };
  for (const s of el.querySelectorAll('.msub')) {
    const h = head(s);
    h.addEventListener('mouseenter', () => { clearTimeout(T); if (open === s) return;
      if (!open) set(s, 'hover'); else T = setTimeout(() => set(s, 'hover'), 180); });
    h.addEventListener('mouseleave', () => clearTimeout(T));
    h.addEventListener('click', () => { if (open === s && by !== 'hover') set(null); else set(s, 'click'); });
    box(s).addEventListener('mouseenter', () => clearTimeout(T));
  }
  for (const x of el.querySelectorAll(':scope > button, :scope > label.mi')) {
    x.addEventListener('mouseenter', () => { clearTimeout(T); if (open) T = setTimeout(() => set(null), 300); });
    x.addEventListener('mouseleave', () => clearTimeout(T));
  }
  el.addEventListener('scroll', () => { if (open && !box(open).classList.contains('in')) place(open); });
  return { set, head, box, get open() { return open; } };
}
// the keys of a menu el: ↑ ↓ (round), Home, End over the items of the level the focus is in (the menu, an open submenu); → Enter
// Space on a submenu's header open it, its first item focused; ← or Esc in a submenu close it, back on its header; Esc in the menu:
// done(). A field to type in keeps its keys (Esc aside); a list (Radix) is opened by Space or Enter; subs: menuSubs(el), none for a
// menu with no submenus
// where the pointer was last on this page (client px; none before it moved: the box of a key sequence in its corner)
const PTR_AT = { x: null, y: null };
if (typeof window !== 'undefined') {
  const at = e => { PTR_AT.x = e.clientX; PTR_AT.y = e.clientY; };
  for (const ev of ['pointermove', 'pointerdown']) window.addEventListener(ev, at, { capture: true, passive: true }); }
// a box (position: fixed) under the pointer, on its right; no room there: on its left, above it; in the window whatever its size
// (as near the pointer as it fits); the pointer not known yet: where its CSS puts it
function atPointer(el, gap = 8, m = 4) {
  if (PTR_AT.x == null) return el;
  const w = el.offsetWidth, h = el.offsetHeight, W = innerWidth, H = innerHeight;
  let x = PTR_AT.x + gap, y = PTR_AT.y + gap;
  if (x + w > W - m) x = PTR_AT.x - gap - w;
  if (y + h > H - m) y = PTR_AT.y - gap - h;
  const left = Math.max(m, Math.min(x, W - w - m)), top = Math.max(m, Math.min(y, H - h - m));
  Object.assign(el.style, { left: left + 'px', top: top + 'px', right: 'auto', bottom: 'auto' });
  return el;
}
function menuKeys(el, done, subs = null) {
  const items = lv => [...lv.children].flatMap(c => (c.matches('button') ? [c] : c.matches('.msub') ? [c.querySelector(':scope > button')] :
    c.matches('.mi') ? [...c.querySelectorAll('input:not(.wv-hex), select, button')] : [])).filter(x => !x.hidden && x.getClientRects().length);
  el.addEventListener('keydown', e => {
    const k = e.key, a = document.activeElement, lv = (subs && a && a.closest('.wv-menu .sub')) || el, s = lv === el ? null : lv.parentElement;
    el.classList.add('kb');   // the focused item marked from now on
    if (k !== 'Escape' && a && a.matches('textarea, input:not([type=checkbox]):not([type=color])')) return;   // a select: ↑ ↓ move on
    if (k === 'Escape' || (k === 'ArrowLeft' && s)) {
      e.preventDefault(); e.stopPropagation();
      if (s) { subs.set(null); subs.head(s).focus({ preventScroll: true }); } else done();
      return;
    }
    const hd = subs && a && a.matches('.msub > button') ? a.parentElement : null;
    if (hd && (k === 'ArrowRight' || k === 'Enter' || k === ' ')) {
      e.preventDefault(); subs.set(hd, 'key'); const f = items(subs.box(hd))[0]; if (f) f.focus({ preventScroll: true });
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(k)) return;
    const bs = items(lv), i = bs.indexOf(a), n = bs.length; if (!n) return;
    e.preventDefault();
    const j = k === 'Home' ? 0 : k === 'End' ? n - 1 : i < 0 ? (k === 'ArrowDown' ? 0 : n - 1) : (i + (k === 'ArrowDown' ? 1 : -1) + n) % n;
    bs[j].focus({ preventScroll: true }); bs[j].scrollIntoView({ block: 'nearest' });
  });
}
Object.assign(WaveView.prototype, {
  // the right button's menu at (cx, cy) on the screen: the range (zoom, bookmarks at its ends, copy Δ), the picture (copy,
  // PNG, SVG), the signal under the pointer (colour, highlight, copy its path); Esc, a click elsewhere or a choice closes it
  // mk: your marker whose text was clicked (its text, colour); on: the Δ arrow clicked (dl), the line between the rows (line)
  menu(cx, cy, row, at = this.cursor, mk = null, on = {}) {
    this.closeMenu(); this.menuAt = [cx, cy];   // where it was opened: a text asked there after (Bookmark here, Marker here)
    const r = this.range, sig = row && row.type === 'sig' && row.tr ? row : null, grp = row && row.type === 'group' &&
      this.M.groups[row.id] === row ? row : null, it = row && (sig || grp);
    // the module of a signal (a row of your group: of its signal, not your group); a group by its kind (labels)
    const ua = sig ? (sig.ug ? sig.orig.anc : sig.anc) : [], up = ua.length ? ua[ua.length - 1] : null, nh = this.hiddenRows.size;
    const ng = Object.keys(this.M.groups).length, gk = !grp ? '' : grp.cls === 'ugdiv' ? 'divider' : grp.user ? 'group' :
      grp.kind === 'struct' || grp.kind === 'union' ? grp.kind : this.scopeOf(grp.path) === grp ? 'module' : 'group';
    // a span of yours where it was opened (the time clicked, on its rows): As range
    const onSpan = sp => !sp.signals || !sp.signals.length || (row && (sp.signals.includes(row.full) || sp.signals.includes(row.name)));
    // (not after a right drag: the menu stands where it ended, the span would be the one where it began, M-17)
    const spAt = on.moved ? null : this.spans.filter(sp => at >= sp.from && at <= sp.to && onSpan(sp)).pop() || null;
    const spId = spAt ? this.spans.indexOf(spAt) + 1 : 0;
    // a row of your groups (its place there) or a header of one (its place among yours): Move up / down, to the top / bottom
    const ugh = row && row.user ? row : null, mine = sig && sig.ug ? sig : null, ugOf = n => this.ugroups.find(g => g.name === n);
    const mvAt = ugh ? [this.ugroups.indexOf(ugOf(ugh.name)), this.ugroups.length] : mine ? [ugOf(mine.ug.name).signals.indexOf(mine.orig.full),
      ugOf(mine.ug.name).signals.length] : null;
    // a signal or a module of the dump: its place among the rows of its module shown (your order, alt+↑ ↓)
    const own = !mvAt && row && this.ownRow(row) ? row : null, ownAt = own && this.ownPlace(own), mvAt2 = mvAt || (ownAt && [ownAt.i, ownAt.n]);
    const ownIn = own ? (own.anc.length ? `“${this.M.groups[own.anc[own.anc.length - 1]].name}”` : 'the list') : '';
    // a highlighted row clicked: colour, radix and hide go to every highlighted one (a highlighted module: its signals)
    // (a row of your groups stands for its signal: .orig)
    const pk = new Set([...this.picks.keys()].map(r => r.orig || r)), picked = r => pk.has(r.orig || r) || r.anc.some(id => this.picks.has(this.M.groups[id]));
    // or a row of the shift+click run: every row of the run
    const run = !!sig && this.selRun.size > 1 && this.selRun.has(sig);
    // many: the highlighted signals shown (a module highlighted: its signals) are more than the one clicked (M-06)
    const pool = it && (pk.has(it.orig || it) || (sig && picked(sig))) ?
      this.rowPool().filter(r => r.type === 'sig' && r.tr && picked(r) && this.shown(r)) : [];
    const many = run || pool.length > 1 || (!sig && pool.length > 0);
    const sigs = run ? [...this.selRun] : many ? pool : sig ? [sig] : [];
    // the pick of the row itself (a row of your group: its signal's) or of the module it is lit through (M-05)
    const hk = it && [it, it.orig].find(x => x && this.picks.has(x)), hlBy = !hk && sig && !many &&
      ua.map(id => this.M.groups[id]).find(g => g && this.picks.has(g));
    // the rows your groups take: signals of the dump and their copies (not a bit, a plugin's lane: M-07)
    const sp = sigs.length ? new Set(this.sigPool()) : null, gsigs = sigs.filter(r => sp.has(r.orig || r));
    const vecs = sigs.map(r => r.orig || r).filter(isVec);   // Bits: the buses bit by bit
    // Duplicate: every signal but a bit, a plugin's copy; a copy's own row goes
    const dupable = sigs.filter(r => rowBase(r).bit == null && !rowBase(r).same && !(r.orig || r).slice);   // (a slice: not the bus again, M-13)
    const copies = [...new Set(sigs.map(r => r.orig || r).filter(r => r.dupOf))];
    const buses = sigs.filter(r => r.width > 1 && r.tr.some(o => o.raw != null)),
      rows = run ? sigs : many ? [...this.picks.keys()].filter(r => r.full && (r.type === 'sig' || this.M.groups[r.id] === r) && this.shown(r)) : [it];
    const acc = getComputedStyle(this.root).getPropertyValue('--wave-paint').trim(), col = sig && this.painted.get(sig.full) ||
      (/^#[0-9a-f]{6}$/i.test(acc) ? acc : '#d6336c');
    const of = many ? `the ${sigs.length} ${run ? 'selected' : 'highlighted'}` : sig ? sig.name : '', rx = sig &&
      (sig.radix0 !== undefined ? sig.radix0 || this.S.radix : sig.radix || this.S.radix);
    // a fixed-point radix: its kind and fraction bits
    const q0 = /^(s?q)(\d+)$/.exec((sig && this.radixes.get(sig.full)) || ''), qk = q0 ? q0[1] : '', qf = q0 ? +q0[2] : 8;
    // the picture and WaveDrom: the selected run, the highlighted rows, else the screen's
    const ex = this.exportRows(), np = ex ? ex.length : 0, pic = ex ? { rows: ex } : {};
    // the gaps of the picture and WaveDrom (idle stretches left out): on / off, how long idle, how much kept; how many now
    const gp = this.gapOpt(), [ga, gb] = r || [this.t0, this.t0 + this.span], gaps = () => this.cutsOf(ga, gb, pic.rows || this.screenRows()).length - 1;
    const gn = () => (this.gapOpt().gaps ? `Gaps: ${gaps()}` : 'Gaps'), nref = this.gapRefSet().size;
    const gby = gp.gapBy ? gp.gapBy.length : 0;   // the expressions the waves are cut to
    const bases = sigs.map(rowBase), sig0 = sig && rowBase(sig);   // gaps and cycles go by the signal: a copy is its signal there
    const gref = sigs.length && bases.every(x => this.gapRefSet().has(x));   // the signals clicked: the gaps follow them already
    const gck = this.gapClockRow(), isGck = !!sig && sig0 === gck;   // the clock the gaps count cycles of
    const co = this.cycOpt(), cd = this.cycData(), cda = this.cycData(true);
    const isCyc = !!sig && co.cycles && (co.cycleClock === sig0.full || co.cycleClock === (sig.src && sig.src.abs));   // the cycles
    const gaux = sigs.length && bases.every(x => this.gapRows().aux.has(x)), naux = this.gapRows().aux.size;   // the signals counted in the gaps
    // one role per signal: the gaps follow it (gapSignals), count its changes (gapAux) or count its cycles (gapClock)
    const role = (key, on) => { const fs = bases.map(x => x.full).filter(Boolean), g = this.gapOpt(), o = { gaps: true };
      for (const k of ['gapSignals', 'gapAux']) o[k] = g[k].filter(x => !fs.includes(x));
      if (key === 'gapClock') o.gapClock = on ? sig0.full : null; else { if (on) o[key].push(...fs); if (fs.includes(g.gapClock)) o.gapClock = null; }
      if (key === 'gapAux' && on && g.gapCount === 'off') o.gapCount = 'clock';   // counted: its counts in the picture
      // gaps by a signal while ✂ cuts the waves to expressions: ✂ off (either), else its gaps: true was dropped (B-31)
      if (key === 'gapSignals' && on && this.extraKeep && this.extraKeep.by().length) this.extraKeep.off(false, true);   // one step (B-12)
      this.setGaps(o); };
    // an item: its keys from TIPS beside it; a tip of its own (title) when TIPS has none
    const b = (m, label, tip) => { const k = (TIPS['m:' + m] || [])[1];
      return `<button type="button" role="menuitem" data-m="${m}"${tip ? ` title="${esc(tip)}"` : ''}><span>${esc(label)}</span>` +
        `${k ? `<span class="kk">${esc(k[0])}</span>` : ''}</button>`; };
    const ugb = (m, i, label) => b(m, label).replace('data-m=', `data-g="${i}" data-m=`);   // an item of your group i
    const mvs = (where, m = mvAt2) => !m || m[1] < 2 ? '' : (m[0] > 0 ? b('mvup', 'Move up') : '') + (m[0] < m[1] - 1 ? b('mvdn', 'Move down') : '') +
      (m[0] > 0 ? b('mvtop', `To the top of ${where}`) : '') + (m[0] < m[1] - 1 ? b('mvbot', `To the bottom of ${where}`) : '');
    const el = document.createElement('div'); el.className = 'wv-menu'; el.setAttribute('role', 'menu');
    const mkId = mk ? this.umarks.indexOf(mk) + 1 : 0, pale = getComputedStyle(this.root).getPropertyValue('--muted').trim();
    const six = c => /^#[0-9a-f]{6}$/i.test(c || ''), acc6 = getComputedStyle(this.root).getPropertyValue('--accent').trim();
    const dm = on.dl ? on.dl.m : null, dlId = dm ? this.umarks.indexOf(dm) + 1 : 0, dd = dm && this.deltaList().find(d => d.a === dm);
    const ln = on.line && on.line.n > (dm || mk ? 1 : 0) ? on.line : null, pick0 = c => esc(six(c) ? c : six(acc6) ? acc6 : '#808080');
    // the blocks of the menu, each by what was clicked, an <hr> between them; the rare items of a block in a submenu of it (menuSub)
    const dlB = dm && dd ? `<div class="mh">Δ ${esc(this.deltaText(dd))}${dd.bad ? ' ' + esc(this.deltaBound(dd)) : ''} · from marker ${dlId}</div>` +
      `<label class="mi">Colour <input type="color" class="dlc" value="${pick0(dm.dcolor)}" aria-label="the colour of this Δ"></label>` +
      (dm.dcolor ? b('dlown', 'Its own colour') : '') + b('dlnone', 'No arrow from this marker') : '';
    const lnB = ln ? `<div class="mh">This line · ${ln.n} thing${ln.n === 1 ? '' : 's'}</div>` +
      `<label class="mi">Colour <input type="color" class="lnc" value="${pick0()}" aria-label="the colour of this line"></label>` +
      b('lnown', 'Their own colours') : '';
    const mkB = mk ? `<div class="mh">Marker ${mkId}${mk.label ? ' · ' + esc(mk.label) : ''}</div>` + b('mktext', 'Its text…') +
      `<label class="mi">Colour <input type="color" class="mkc" value="${esc(six(mk.color) ? mk.color : six(pale) ? pale : '#808080')}" ` +
      `aria-label="marker ${mkId} colour"></label>` + (mk.color ? b('mkpale', 'Pale again') : '') + b('mkdel', 'Delete the marker') : '';
    // the range: Zoom and Clear at once; its bookmarks, its Δ, a span of it, the range as waves of their own (a slice among the
    // runs kept, an FST file: its times from 0, its first sample is 0) in Range ▸
    const rangeB = r ? `<div class="mh">${esc(this.rangeText())}</div>` + b('zoom', 'Zoom to the range') +
      menuSub('subr', 'Range', b('marks', 'Bookmarks at its ends') + b('copyd', 'Copy Δ') +
        b('keepsp', 'Keep as span…') +
        (this.M.timed && this.runsHost() ? '<hr><div class="mh">the range alone, its times from 0</div>' + b('slkeep', 'Keep as a slice (Runs)') +
          b('slfst', 'Save as FST…') : '')) +
      b('clear', 'Clear the range') : '';
    const spanB = spAt ? `<div class="mh">Span ${spId}${spAt.label ? ' · ' + esc(spAt.label) : ''}</div>` +
      b('asrange', 'As range') + b('spdel', 'Delete the span') : '';
    // the row clicked (a signal, a module, your group): its look at once, its forms in Show as ▸, your groups in Your groups ▸
    // a row of an assertion's group on the waves (its ⚑ row, attempts, steps, its signals again): its floating editor
    const svb = this.sva && row ? this.sva.bindingOfRow(row) : null;
    const svaB = svb && !it ? `<div class="mh">⚑ ${esc(svb.assert)}</div>` + b('svaed', 'Edit the assertion…',
      `${svb.assert}: its text, Apply to see the waves change, its bindings (a box of its own)`) : '';
    const rowB = !it ? '' : `<div class="mh">${esc(ugh ? `${ugh.name} · ${gk === 'divider' ? 'a divider' : 'your group'}` : it.full || it.name)}${many ?
      `<br>+ every ${run ? 'selected' : 'highlighted'} row: ${sigs.length} signal${sigs.length === 1 ? '' : 's'}` : ''}${hlBy ?
      `<br>highlighted with ${esc(hlBy.name)}` : ''}</div>` +
      (sigs.length ?
        `<label class="mi">${many ? `Colour of ${sigs.length}` : 'Colour'} <input type="color" value="${esc(col)}"
          aria-label="colour of ${esc(of)}"></label>` +
          (sigs.some(r => this.painted.has(r.full)) ? b('unpaint', many ? 'Their own colours' : 'Its own colour') : '') : '') +
      (buses.length ?
        (`<label class="mi">${many ? `Radix of ${buses.length}` : 'Radix'} <span><select aria-label="radix of ${esc(of)}"><option value="">the ` +
          `page's${many ? '' : ` (${esc(rx)})`}</option>` +
          RADIX.map(x => `<option${buses.every(r => this.radixes.get(r.full) === x) ? ' selected' : ''}>${x}</option>`).join('')) +
        (`<option value="q"${qk === 'q' ? ' selected' : ''}>fixed q (unsigned)</option><option value="sq"${qk === 'sq' ? ' selected' : ''}>fixed sq ` +
            `(signed)</option></select>`) +
        (`<input type="number" class="qf" min="0" max="128" value="${qf}" aria-label="fraction bits" title="Fraction bits of the fixed-point ` +
            `value"${qk ? '' : ' hidden'}></span></label>`) : '') +
      (sigs.length ? menuSub('subv', 'Show as',
        (buses.length ? b('analog', buses.every(r => r.analog) ? 'As a bus' : many ? `Analog: ${buses.length}` : 'Analog (step plot)') : '') +
        (vecs.length ? b('bits', vecs.every(r => this.bitsOpen.has(r.full)) ? (many ? `Fold the bits of ${vecs.length}` : 'Fold the bits') :
          many ? `Bits of ${vecs.length}` : `Bits: ${vecs[0].width} rows`) : '') +
        (vecs.length && !vecs.some(r => r.slice) ? b('dupbits', 'Duplicate bits…') : '') +
        '<hr>' + (sig ? b('types', 'Type…') : '')) : '') +
      (gk === 'divider' ? '' : b('hl', hk ? 'Remove the highlight' : 'Highlight')) +   // a divider: neither
      (dupable.length ? b('dup', dupable.length > 1 ? `Duplicate ${dupable.length}` : 'Duplicate') : '') +
      (copies.length ? b('undup', copies.length > 1 ? `Remove the ${copies.length} copies` : 'Remove the copy') : '') +
      (gk === 'divider' ? '' : b('hide', many ? `Hide the ${rows.length} ${run ? 'selected' : 'highlighted'}` : grp ? `Hide this ${gk}` : 'Hide')) +
      b('copyname', many ? `Copy the ${sigs.length} paths` : 'Copy the path') +
      (svb ? b('svaed', 'Edit the assertion…', `${svb.assert}: its text, Apply to see the waves change, its bindings (a box of its own)`) : '') +
      (sig && !many && this.sva && this.sva.qAll().length ? b('svasig', 'Assertions on this signal', 'The Assertions panel\'s search: @ its full path') : '') +
      // your groups: its place there (or a group's among yours), into / out of a group, a new one, delete; go to any of them
      menuSub('subg', 'Your groups',
        (own && mvAt2[1] > 1 ? `<div class="mh">its place in ${esc(ownIn)} (alt+↑ ↓)</div>` + mvs(ownIn) : '') +   // the dump's rows: your order
        (sig && !mine && gsigs.length ? '<div class="mh">to move it: into a group of yours, any order there</div>' : '') +
        (own ? '' : mvs(ugh ? 'your groups' : mine ? `“${mine.ug.name}”` : '')) +   // (b() escapes it)
        (ugh && ugh.cls !== 'ugdiv' ? b('ugfold', this.collapsed.has(ugh.id) ? 'Open this group' : 'Fold this group') : '') + '<hr>' +
        (gsigs.length ? this.ugroups.map((g, i) => (g.divider ? '' : gsigs.every(r => g.signals.includes((r.orig || r).full)) ?
          ugb('ugoff', i, `Out of “${g.name}”`) :
          ugb('ugto', i, `Into “${g.name}”`))).join('') + b('ugnew', gsigs.length > 1 ? `New group of the ${gsigs.length}` : 'New group with it') : '') +
        (sig && sig.ug ? b('ugout', `Out of “${sig.ug.name}” (this row)`) : '') +
        (grp && grp.user ? b('ugren', gk === 'divider' ? 'Rename this divider…' : 'Rename this group…') +
          b('ugdel', gk === 'divider' ? 'Delete this divider' : 'Delete this group') : '') +
        (this.ugroups.length ? '<hr><div class="mh">Go to</div>' +
          this.ugroups.map((g, i) => (g.divider ? '' : ugb('ugo', i, `${g.name} · ${g.signals.length}`))).join('') : ''),
        this.ugroups.length ? this.ugroups.length + ' ' : '');
    // the time clicked: marks there, the second cursor, copies of the moment; the lists of the marks
    const atT = at != null && isFinite(at) ? this.fmtCursor(at) : '';
    const hereB = menuSub('subt', 'Here', (atT ? `<div class="mh">${at === this.cursor ? 'at the cursor · ' : 'at '}${esc(atT)}</div>` : '') +
      (sig ? b('mark', 'Bookmark here') : '') + b('umark', 'Marker here') +
      b('c2', 'Second cursor here') + (this.cursor2 != null ? b('c2x', 'Clear the second cursor') + (sig && sig.tr ? b('copyv', 'Copy A · B · Δ') : '') : '') +
      b('copylink', 'Copy link to here') + '<hr>' +
      b('mlist', 'Markers…') + (this.bms.length || this.umarks.length ? b('clearmarks', 'Clear bookmarks and markers') : ''), atT ? esc(atT) + ' ' : '');
    // the picture (the range, else the window; the selected run, the highlighted rows, else the screen's): Copy image at once,
    // the files and the other formats in Export ▸
    // in Export ▸ every row of the list (the open modules' rows, the ones scrolled out of the screen too) when the screen has not all of them
    const nAll = (this.rowsL || []).filter(x => x.type === 'sig').length, nScr = this.screenRows().filter(x => x.type === 'sig').length;
    const picB = b('copyimg', np ? `Copy image (${np} rows)` : 'Copy image') +
      menuSub('subp', 'Export', (nAll > nScr ? b('copyall', `Copy image of all rows (${nAll})`) + b('svgall', 'Save image of all rows as SVG') + '<hr>' : '') +
        (np ? `<div class="mh">${np} ${this.selRun.size > 1 ? 'selected' : 'highlighted'} rows</div>` : '') +
        b('png', 'Save image as PNG') + b('svg', 'Save image as SVG') + '<hr>' + b('wdjson', 'Save as WaveDrom') + b('wdcopy', 'Copy WaveDrom') +
        (this.M.timed ? b('wlpiece', 'Save as WaveLens (JSON)') : '') +
        (sigs.length ? '<hr>' + b('window', many ? `Open the ${sigs.length} in a new window` : 'Open in a new window',
          'A window of these waves with these signals at its top (your group Picked), its time following this one') : ''));
    // the gaps: a submenu (its settings, the role of the signals clicked, a reset)
    const kp = String(gp.gapKeep ?? '').split(':');   // keep "2:4": before and after apart (the menu's second field)
    const gapsB = menuSub('subh', gn(),
      (`<div class="mi gp"><label><input type="checkbox" class="gon"${gp.gaps ? ' checked' : ''}> <span class="gn">${gn()}</span></label>` +
        `<label><input type="checkbox" ` +
        `class="gview"${gp.gapView ? ' checked' : ''}> on the waves</label></div><div class="mi gp"><span>idle ` +
        `<input class="gi" value="${esc(gp.gapIdle)}" aria-label="idle this long: clock cycles or a time"> keep <input class="gk" ` +
        `value="${esc(kp[0])}" aria-label="kept around a change (before it, when apart): clock cycles or a time">` +
        `<span class="gk2w"${kp.length > 1 ? '' : ' hidden'}>` +
        ` after <input class="gk2" value="${esc(kp[1] ?? kp[0])}" aria-label="kept after a change: clock cycles or a time"></span></span>` +
        ` <label title="Keep one length before a change and another after it (a trigger's pre- and post-capture)">` +
        `<input type="checkbox" class="gkx"${kp.length > 1 ? ' checked' : ''}> before and after apart</label></div>`) +
      (`<div class="mi gp"><span>${gby ? `✂ ${gby} expression${gby === 1 ? '' : 's'} <button type="button" class="gx" data-m="gbyx" ` +
        `aria-label="the gaps of the expressions off">✕</button>` : nref ? `by ${nref} signal${nref === 1 ? '' : 's'} <button type="button" class="gx" ` +
        `data-m="grefx" aria-label="the gaps by the signals drawn">✕</button>` : 'by the signals drawn'}` +
        `${gck ? ` · ↑ ${esc(gck.name)} <button type="button" class="gx" ` +
        `data-m="gclkx" aria-label="the cycles of the clock found">✕</button>` : ''}${naux ? ` · + ${naux} <button type="button" class="gx" ` +
        `data-m="gauxx" aria-label="count every other signal">✕</button>` : ''}</span><span>` +
        (nref ? `<label><input type="checkbox" class="gonly"${gp.gapOnly ? ' checked' : ''}> only them</label> ` : '') +
        `<select class="gcnt" aria-label="the texts of the gaps">${[['clock', naux ? 'time, cycles, +' : 'time, cycles'],
          ['edges', '+ changes in a gap'], ['off', 'no texts']]
          .map(([v, t]) => `<option value="${v}"${gp.gapCount === v ? ' selected' : ''}>${t}</option>`).join('')}</select></span></div>`) +
      (sigs.length ? `<hr><div class="mh">${esc(many ? of : sig.name)}</div>` +
        b('gref', gref ? 'Not by this signal' : many ? `By the ${sigs.length}: their changes kept` : 'By this signal: its changes kept') +
        b('gaux', gaux ? 'Do not count it' : many ? `Count the changes of the ${sigs.length} in a gap` : 'Count its changes in a gap') +
        (sig && sig.width === 1 ? b('gclk', isGck ? 'Not by its cycles' : 'Count in cycles of this clock') : '') : '') +
      '<hr>' + b('greset', 'Reset the gaps'), '', 'gh');
    // the clock cycles under the time axis: a submenu (on / off, this clock, cycle 0 here, a reset)
    const cycB = menuSub('subc', co.cycles ? 'Cycles: ' + (cd ? esc(cd.clk.name) : 'no clock') : 'Cycles',
      (cda ? b('cycon', co.cycles ? 'Hide the cycles' : `Show the cycles of ${esc(cda.clk.name)}`) : '<div class="mh">no clock found: pick a 1-bit one</div>') +
      (sig && sig.width === 1 ? b('cyclk', isCyc ? 'Not by this clock' : `Cycles of ${esc(sig.name)}`) : '') +
      (cda ? b('cyc0', at < cda.ups[0] ? `Cycle 0 at the first edge of ${esc(cda.clk.name)}` : `Cycle 0 at this edge of ${esc(cda.clk.name)}`) : '') +
      '<hr>' + b('cycx', 'Reset the cycles'));
    // the rows as a whole: folding, the hidden, the Modules panel and Only, the state machines
    const modB = menuSub('subm', this.scopes().length ? 'Modules' : 'Rows',
      (grp && !ugh ? b('fold', `${this.collapsed.has(grp.id) ? 'Open' : 'Fold'} this ${gk}`) : up != null ? b('foldup', 'Fold its module') : '') +
      (ng ? b('zM', 'Fold every module') + b('zR', 'Open every module') : '') + (nh ? b('unhide', `Show the hidden (${nh})`) : '') + '<hr>' +
      (this.scopes().length ? b('mods', 'Modules…') + (it && this.scopeOfRow(it) ? b('locate', 'Locate module in tree') : '') +
        (this.only ? b('onlyp', this.only.on ? 'Pause Only' : 'Resume Only') + b('onlyx', 'Clear Only') : '') : '') + '<hr>' +
      (this.fsms().length ? b('fsms', 'State machines…') + (this.fsm ? b('fsmx', 'Clear the FSM layer') : '') : ''));
    el.innerHTML = [dlB, lnB, mkB, rangeB, spanB, svaB, rowB, hereB + picB + gapsB + cycB + modB].filter(Boolean).join('<hr>');
    this.root.append(el); this.menuEl = el; hexFields(el);   // each colour with its hex code
    const box = el.getBoundingClientRect();
    el.style.left = Math.max(4, Math.min(cx, innerWidth - box.width - 4)) + 'px'; el.style.top = Math.max(4, Math.min(cy, innerHeight - box.height - 4)) + 'px';
    const done = () => { this.closeMenu(); this.refocus(); };
    const subs = menuSubs(el);   // one open at a time, by the pointer, a click, the keys
    el.addEventListener('click', e => {
      const m = e.target.closest('button[data-m]'); if (!m) return;
      const act = m.dataset.m;
      if (act === 'zoom') this.zoomTo(...r);
      else if (act === 'dlown') this.run({ op: 'deltas', id: dlId, color: null });
      else if (act === 'dlnone') this.run({ op: 'deltas', id: dlId, to: null });
      else if (act === 'lnown') this.run(this.lineOps(ln, null));
      else if (act === 'clearmarks') this.clearMarks();
      else if (act === 'marks') {
        const n = Math.max(0, ...this.bms.map(x => x.n)) + 1, s = sig ? sig.full : null;
        const top = this.topNow(); this.bms.push(...bmNorm([{ n, t: r[0], signal: s, top }, { n: n + 1, t: r[1], signal: s, top }]));
        this.arrows.push(...arNorm([{ from: n, to: n + 1, shape: '-', head: '<>', label: this.rangeText(false).replace(/^Δ /, '') }])); this.changed(true);
      }
      else if (act === 'slkeep') this.keepSlice(...r);
      else if (act === 'slfst') this.saveSlice(...r);
      else if (act === 'keepsp') { const [x, y] = this.menuAt, [a, z] = r;
        this.askText(x, y, `Span · ${this.fmtCursor(a)} … ${this.fmtCursor(z)}`, 'its label (empty: none)',
          label => this.run(Object.assign({ op: 'span', from: a, to: z }, label ? { label } : {})));
        return this; }
      else if (act === 'asrange') this.setRange(spAt.from, spAt.to);
      else if (act === 'spdel') this.run({ op: 'span', id: spId, delete: true });
      else if (act === 'copyd') this.copyText(this.rangeText().replace(/^Δ /, '').split(' · ')[0].split(' / ')[0]);
      else if (['copyimg', 'copyall', 'svgall', 'png', 'svg', 'wdjson', 'wdcopy'].includes(act)) this.picAct(act, r, pic);
      else if (act === 'wlpiece') {   // the range of these signals as waves of their own (x.wavelens.json), opened by Open… or a drop
        const [ta, tb] = r || [this.t0, this.t0 + this.span], name = this.picName('wavelens.json');
        this.toPiece(ta, tb, pic.rows || null).then(doc => { this.download(new Blob([JSON.stringify(doc) + '\n'], { type: 'application/json' }), name);
          this.toast(`saved ${name}: ${doc.meta.piece.signals} signals over ${this.fmt(ta, (tb - ta) / 1000, tb - ta)} … ` +
            `${this.fmt(tb, (tb - ta) / 1000, tb - ta)} (Open… or a drop opens it)`); }, e => this.toast('not saved: ' + e.message));
      }
      else if (act === 'unpaint') { sigs.forEach(r => this.painted.delete(r.full)); this.savePaint(); this.renderNames(); this.draw(); }
      else if (act === 'hl') this.toggleHighlight(hk || it);
      else if (act === 'analog') { const on = !buses.every(r => r.analog); buses.forEach(r => this.setAnalog(r, on ? 3 : false)); }
      else if (act === 'bits') this.setBits(vecs, !vecs.every(r => this.bitsOpen.has(r.full)));
      else if (act === 'dup') { const out = dupable.map(r => this.dupAdd(r)).filter(Boolean); this.dupDone();
        if (out.length) { this.select(out[0]);
          this.toast(`${out.length > 1 ? `${out.length} copies: each` : `${out[0].name}:`} its own radix, analog, colour`); } }
      else if (act === 'dupbits') {
        const w = Math.min(...vecs.map(r => r.width)), [x, y] = this.menuAt;
        const what = vecs.length > 1 ? `the ${vecs.length} buses` : vecs[0].name;
        this.askText(x, y, `Bits of ${what} as a row`, `msb:lsb, e.g. ${w - 1}:${Math.floor(w / 2)}`, text => {
          if (!text) return;
          this.run({ op: 'duplicate', signals: vecs.map(r => (r.orig || r).full), bits: text.trim() }).then(r => {
            if (r[0].error) this.toast(r[0].error); else { const d = this.dups.get(r[0].copies[0]); if (d) this.select(d); } });
        });
        return this;   // (the box stays: the menu is not closed over it)
      }
      else if (act === 'undup') { copies.forEach(r => this.dupDrop(r)); this.dupDone(); }
      else if (act === 'hide') this.hide(rows);
      else if (act === 'window') this.openWindow(sigs);
      else if (act === 'unhide') this.unhide();
      else if (act === 'fold') { if (this.collapsed.has(grp.id)) this.collapsed.delete(grp.id); else this.collapsed.add(grp.id); this.foldTouched = true;
        this.renderNames(); this.draw(); }
      else if (act === 'foldup') { this.collapsed.add(up); if (this.sel && this.sel.anc.includes(up)) this.sel = null; this.foldTouched = true;
        this.renderNames(); this.draw(); }
      else if (act === 'zM' || act === 'zR') this.seq(act);
      else if (act === 'mods' || act === 'locate') { this.closeMenu(); this.modules(true); if (act === 'locate') this.mods.locate(it); return this; }
      else if (act === 'onlyp') this.setOnly({ on: !this.only.on });
      else if (act === 'onlyx') this.setOnly(null);
      else if (act === 'fsms') { this.closeMenu(); this.fsmPanel(true); return this; }
      else if (act === 'fsmx') this.setFsm(null);
      // a bookmark, a marker: its label asked over the waves first, then it goes into its list below them (edited there, a bookmark's text too)
      else if (act === 'mark') { const t = this.snap(sig, at), [x, y] = this.menuAt, top = this.topNow();   // the waves as they are now
        this.askText(x, y, `Bookmark · ${sig.name} · ${this.fmtCursor(t)}`, 'its label', label => {   // the text (its description): in the list
          const n = Math.max(0, ...this.bms.map(b => b.n)) + 1; this.bms.push({ n, t, signal: sig.full, text: '', label, color: null, top });
          this.changed(true); }, '', true);
        return this; }
      else if (act === 'copyname') this.copyRows(many ? sigs : [it]);
      else if (act === 'svaed') { this.closeMenu(); this.sva.floatEdit(svb.assert, [cx, cy]); return this; }
      else if (act === 'svasig') { this.closeMenu(); this.sva.onSignal((sig0.of || sig0).full); return this; }   // (a bit: its bus)
      else if (act === 'copyv') this.copyText(`${sig.name}: ${this.valueTwo(sig, true)}`);
      else if (act === 'copylink') {   // the place clicked (on a signal: snapped as Bookmark here), M-08
        const t = at == null ? this.cursor : sig ? this.snap(sig, at) : at;
        this.copyText(this.linkTo({ t, sel: it && it.type === 'sig' ? it.full : this.sel && this.sel.full })); }
      else if (act === 'types') { const x = this.menuEl.getBoundingClientRect(); this.closeMenu(); this.typesBox(sig0, x.left, x.top); return this; }
      else if (act === 'mlist') { this.closeMenu(); this.marksMenu(); return this; }
      else if (act === 'mktext') { const [x, y] = this.menuAt;
        this.askText(x, y, `Marker ${mkId} · ${this.fmtCursor(mk.t)}`, 'its label', label => this.run({ op: 'marker', id: mkId, label }), mk.label);
        return this; }
      else if (act === 'mkpale') this.run({ op: 'marker', id: mkId, color: null });
      else if (act === 'mkdel') this.run({ op: 'marker', id: mkId, delete: true });
      else if (act === 'umark') { const [x, y] = this.menuAt;
        this.askText(x, y, `Marker · ${this.fmtCursor(at)}`, 'its label',
          label => this.run(Object.assign({ op: 'marker', t: at }, label ? { label } : {})));
        return this; }
      else if (act === 'ugto') this.toGroup(this.ugroups[+m.dataset.g].name, gsigs);
      else if (act === 'ugoff') this.run({ op: 'group', name: this.ugroups[+m.dataset.g].name, remove: gsigs.map(x => (x.orig || x).full) });
      else if (act === 'ugo') { this.closeMenu(); return this.goGroup(this.ugroups[+m.dataset.g].name); }
      else if (act === 'ugnew') { let k = this.ugroups.length + 1; while (this.ugroups.some(g => g.name === `group ${k}`)) k++;
        this.toGroup(`group ${k}`, gsigs); }
      else if (act === 'ugout') this.hide([sig]);
      else if (act === 'ugdel') this.run({ op: 'group', name: (ugh || grp).name, delete: true });
      else if (act === 'ugren') { const [x, y] = this.menuAt; this.renameGroup((ugh || grp).name, x, y); return this; }
      else if (act === 'mvup' || act === 'mvdn' || act === 'mvtop' || act === 'mvbot') {
        this.moveKey({ mvup: -1, mvdn: 1, mvtop: -Infinity, mvbot: Infinity }[act], false, ugh || mine || own); }
      else if (act === 'ugfold') { if (this.collapsed.has(ugh.id)) this.collapsed.delete(ugh.id); else this.collapsed.add(ugh.id);
        this.renderNames(); this.draw(); }
      else if (act === 'c2') this.setCursor2(sig ? this.snap(sig, at) : at);
      else if (act === 'gref') role('gapSignals', !gref);
      else if (act === 'gaux') role('gapAux', !gaux);
      else if (act === 'grefx') this.setGaps({ gapSignals: null });
      else if (act === 'gbyx') this.extraKeep.off(true);
      else if (act === 'gauxx') this.setGaps({ gapAux: null });
      else if (act === 'gclk') role('gapClock', !isGck);
      else if (act === 'cycon') this.setCycles({ cycles: !co.cycles });
      else if (act === 'cyclk') this.setCycles(isCyc ? { cycleClock: null } : { cycles: true, cycleClock: sig0.full, cycleZero: null });
      else if (act === 'cyc0') { const u = cda.ups, i = Math.max(0, lastBefore(u.length, j => u[j], at + timeEps(at)));   // the edge at or before
        this.setCycles({ cycles: true, cycleZero: u[i] }); }
      else if (act === 'cycx') this.setCycles(null);
      else if (act === 'greset') { this.setGaps(null); this.toast('the gaps: the settings again'); }
      else if (act === 'gclkx') this.setGaps({ gapClock: null });
      else if (act === 'c2x') this.setCursor2(null);
      else if (act === 'clear') this.setRange(null);
      done();
    });
    const qfEl = el.querySelector('input.qf'), fixed = k => buses.forEach(r => this.setRadix(r, k + Math.max(0, Math.min(128, Math.round(+qfEl.value || 0)))));
    el.addEventListener('change', e => {
      if (e.target.tagName !== 'SELECT' || !buses.length || e.target.closest('.gp')) return;
      // stays open for the fraction bits
      if (e.target.value === 'q' || e.target.value === 'sq') { qfEl.hidden = false; fixed(e.target.value); qfEl.focus(); return; }
      buses.forEach(r => this.setRadix(r, e.target.value || null)); done();
    });
    if (qfEl) qfEl.addEventListener('input', () => { const k = el.querySelector('select:not(.gcnt)').value; if (k === 'q' || k === 'sq') fixed(k); });
    el.addEventListener('input', e => { if (e.target.type === 'color' && sigs.length) { sigs.forEach(r => this.painted.set(r.full, e.target.value));
      this.savePaint(); this.renderNames(); this.draw(); } });
    const gk2 = () => { const w = el.querySelector('.gk2w'); return w && !w.hidden ? el.querySelector('.gk2') : null; };   // keep after, when apart
    el.addEventListener('change', e => {   // the gaps: kept for this viewer, the menu stays open
      if (!e.target.closest('.gp')) return;
      const gon = el.querySelector('.gon'), gv = el.querySelector('.gview'), only = el.querySelector('.gonly');
      if (e.target === gv && gv.checked) gon.checked = true;   // on the waves: the gaps on
      if (e.target.matches('.gkx')) { el.querySelector('.gk2w').hidden = !e.target.checked;   // keep before and after apart, or one again
        const k = el.querySelector('.gk'), kp2 = k.value.split(':');   // a pair typed in the first: its two halves (review B-14)
        if (e.target.checked) { k.value = kp2[0]; el.querySelector('.gk2').value = kp2[1] ?? kp2[0]; } }
      clearTimeout(this.gapTypeT);
      if (e.target === gon || e.target === gv) delete this.local.gapWas;   // set by hand: no going back to before gv
      this.setGaps({ gaps: gon.checked, gapView: gv.checked, ...this.gapFields(el.querySelector('.gi'), el.querySelector('.gk'), false, gk2()),
        ...(only ? { gapOnly: only.checked } : {}), gapCount: el.querySelector('.gcnt').value });
      for (const x of el.querySelectorAll('.gn, .gh')) x.textContent = gn();
    });
    if (dm && dd) {   // as a marker's below
      el.querySelector('.dlc').addEventListener('input', e => { dm.dcolor = e.target.value; this.draw(); });
      el.querySelector('.dlc').addEventListener('change', e => this.run({ op: 'deltas', id: dlId, color: e.target.value }));
    }
    if (ln) {
      el.querySelector('.lnc').addEventListener('input', e => { const c = e.target.value; ln.ds.forEach(m => { m.dcolor = c; });
        [...ln.ms, ...ln.bs, ...ln.as].forEach(x => { x.color = c; }); this.draw(); });
      el.querySelector('.lnc').addEventListener('change', e => this.run(this.lineOps(ln, e.target.value)));
    }
    if (mk) {   // its colour: seen as it is picked, one step of undo when the picker closes
      el.querySelector('.mkc').addEventListener('input', e => { mk.color = e.target.value; this.draw(); });
      el.querySelector('.mkc').addEventListener('change', e => this.run({ op: 'marker', id: mkId, color: e.target.value }));
    }
    el.addEventListener('input', e => {   // idle, keep: as they are typed, on the waves at once
      if (!e.target.matches('.gi, .gk, .gk2') || !this.gapLive()) return;
      this.gapType(() => this.gapFields(el.querySelector('.gi'), el.querySelector('.gk'), true, gk2()));
    });
    menuKeys(el, done, subs);
    // Windows sends contextmenu on the release of the button: by then this menu is under the pointer (no browser menu over it)
    el.addEventListener('contextmenu', e => e.preventDefault());
    this.menuOff(el);
    (el.querySelector(':scope > button, :scope > .msub > button') || el).focus({ preventScroll: true });
    return el;
  },
  // ctrl+G: your groups in a list over the names (as the right button's menu); a click or Enter goes there; its ✎ or F2 renames
  // it (the list again after, on it). at: the name of the group to focus
  groupsMenu(at = null) {
    this.closeMenu();
    const el = document.createElement('div'); el.className = 'wv-menu wv-groups'; el.setAttribute('role', 'menu');
    const item = (g, i) => `<button type="button" role="menuitem" data-m="ugo" data-g="${i}"><span><i class="sw" style="background:${
      esc(g.color || 'var(--accent)')}"></i>${esc(g.name)}</span><span class="kk">${g.signals.length}</span><span class="ren" ` +
      `title="Rename the group (F2)" aria-hidden="true">✎</span></button>`;
    el.innerHTML = '<div class="mh">Your groups · F2 renames</div>' + (this.ugroups.some(g => !g.divider) ?   // a divider is no group to go to
      this.ugroups.map((g, i) => (g.divider ? '' : item(g, i))).join('') :
      '<div class="mh">none yet: the right button on a signal, Groups ▸ New group</div>');
    this.root.append(el); this.menuEl = el;
    const n = this.namesEl.getBoundingClientRect(), box = el.getBoundingClientRect();
    el.style.left = Math.max(4, Math.min(n.left + 12, innerWidth - box.width - 4)) + 'px';
    el.style.top = Math.max(4, Math.min(Math.max(n.top, 0) + this.hdrH + 8, innerHeight - box.height - 4)) + 'px';
    const ren = m => { const g = this.ugroups[+m.dataset.g], q = m.getBoundingClientRect(); if (!g) return;
      this.renameGroup(g.name, q.left, q.bottom + 2, name => this.groupsMenu(name)); };
    el.addEventListener('click', e => { const m = e.target.closest('button[data-g]'); if (!m) return;
      if (e.target.closest('.ren')) { ren(m); return; }
      this.closeMenu(); this.goGroup(this.ugroups[+m.dataset.g].name); });
    el.addEventListener('keydown', e => { const m = e.key === 'F2' && e.target.closest('button[data-g]');
      if (m) { e.preventDefault(); e.stopPropagation(); ren(m); } });
    const f = this.menuFilter(el, (b, take) => { if (take) b.click(); else b.focus(); });
    menuKeys(el, () => { this.closeMenu(); this.refocus(); });   // ↑ ↓ Home End, Esc
    this.menuOff(el);
    const on = at != null && [...el.querySelectorAll('button[data-g]')].find(b => this.ugroups[+b.dataset.g].name === at);
    (on || f || el.querySelector('button') || el).focus({ preventScroll: true });
    return el;
  },
  // gm (the right button's Markers…): the markers (the page's and yours) and the bookmarks in a list over the waves, by
  // time; ↓ the first (↑ the last), then ↑ ↓ Home End step through them and a click picks one: the cursor on it, the
  // waves at its time with the span they have — a marker in the middle; a bookmark bookmarkLeft from the left, its signal
  // selected and the rows scrolled as they were when it was made (goBm); Enter or Esc closes it there. Nothing below the
  // waves takes the focus
  marksMenu() {
    this.closeMenu();
    const items = [...this.markers.map((m, i) => ({ t: m.t, label: m.label || '', color: m.color, kind: i < this.pageMarks.length ? 'page' : 'mine' }))
      .sort((a, b) => a.t - b.t), ...this.bms.map(b => ({ t: b.t, label: b.text || '', color: b.color, kind: 'bm', n: b.n, signal: b.signal, b }))
      .sort((a, b) => a.t - b.t)];
    const el = document.createElement('div'); el.className = 'wv-menu wv-marks'; el.setAttribute('role', 'listbox'); el.setAttribute('aria-label', 'markers');
    el.tabIndex = -1;
    const nm = items.filter(x => x.kind !== 'bm').length;
    const item = (x, i) => `<button type="button" role="option" data-i="${i}" aria-selected="false" title="${esc(x.label || this.fmtCursor(x.t))}">` +
      `<span><i class="sw" style="background:${esc(x.color || (x.kind === 'bm' ? 'var(--accent)' : 'var(--muted)'))}"></i>` +
      `<b>${esc(this.fmtCursor(x.t))}</b> ${esc(x.label)}</span><span class="kk">${x.kind === 'bm' ? `${x.n}${x.signal ? ' · ' +
        esc(x.signal.split('.').pop()) : ''}` : x.kind === 'page' ? 'page' : ''}</span></button>`;
    el.innerHTML = '<div class="mh">Markers · ↑ ↓ the waves follow · Enter, Esc close</div>' + (items.length ? (nm ? '' :
      '<div class="mh">no markers: the right button, Marker here</div>') + items.map((x, i) => (i === nm && nm < items.length ?
        '<hr><div class="mh">Bookmarks</div>' : '') + item(x, i)).join('') : '<div class="mh">none yet: the right button, Marker here or Bookmark here</div>');
    this.root.append(el); this.menuEl = el;
    const w = this.wcol.getBoundingClientRect(), box = el.getBoundingClientRect();   // at the right of the waves, under the axis
    el.style.left = Math.max(4, Math.min(w.right - box.width - 12, innerWidth - box.width - 4)) + 'px';
    el.style.top = Math.max(4, Math.min(Math.max(w.top, 0) + this.hdrH + 6, innerHeight - box.height - 4)) + 'px';
    const bs = [...el.querySelectorAll('button[data-i]')];
    let at = -1;
    const pick = i => {
      if (!items.length) return; at = Math.min(Math.max(i, 0), items.length - 1); const x = items[at];
      bs.forEach((b, j) => { b.setAttribute('aria-selected', j === at); b.classList.toggle('on', j === at); });
      bs[at].focus({ preventScroll: true }); bs[at].scrollIntoView({ block: 'nearest' });
      if (x.b) { this.goBm(x.b); return; }   // a bookmark: where it was made (goBm); a marker: in the middle
      this.cursor = x.t; this.center(x.t);
      this.renderNames(); this.draw();
    };
    el.addEventListener('click', e => { const b = e.target.closest('button[data-i]'); if (b) pick(+b.dataset.i); });
    const shown = () => [...el.querySelectorAll('button[data-i]')].filter(b => !b.hidden).map(b => +b.dataset.i);   // in the order shown
    const f = this.menuFilter(el, (b, take) => { pick(+b.dataset.i); if (take) { this.closeMenu(); this.refocus(); } });
    el.addEventListener('keydown', e => {
      const k = e.key, s = shown(), p = s.indexOf(at), d = k === 'ArrowDown' ? 1 : -1;
      if (k === 'Escape' || k === 'Enter') { e.preventDefault(); e.stopPropagation(); this.closeMenu(); this.refocus(); }
      else if ((k === 'ArrowDown' || k === 'ArrowUp') && s.length) {
        e.preventDefault(); pick(s[p < 0 ? (d > 0 ? 0 : s.length - 1) : Math.min(Math.max(p + d, 0), s.length - 1)]); }
      else if ((k === 'Home' || k === 'End') && s.length) { e.preventDefault(); pick(s[k === 'Home' ? 0 : s.length - 1]); }
    });
    el.addEventListener('contextmenu', e => e.preventDefault());
    this.menuOff(el, false);
    (f || el).focus({ preventScroll: true });
    return el;
  },
  // a line to type in at the top of a list menu (Markers…, your groups): its items as you type (fuzzy, as the find: the best first, the
  // letters marked, in place), ↓ to the first, Enter takes the best match (go; nothing typed: closes), Esc closes; nothing matches: said
  menuFilter(el, go) {
    const bs = [...el.querySelectorAll('button[data-i], button[data-g]')]; if (bs.length < 2) return null;
    const f = document.createElement('input'); f.className = 'mf'; f.type = 'search'; f.placeholder = 'filter…';
    f.setAttribute('aria-label', 'filter the list');
    f.title = 'Type a part of its name: the list keeps what matches';
    const none = document.createElement('div'); none.className = 'mh mfn'; none.textContent = 'no match'; none.hidden = true;
    const base = new Map(bs.map(b => [b, b.querySelector('span').innerHTML])), first = el.querySelector('.mh');
    (first || el.firstChild).after(f, none);
    const mark = (s, idx) => { const at = new Set(idx); return [...s].map((c, i) => (at.has(i) ? `<u>${esc(c)}</u>` : esc(c))).join(''); };
    let best = null;   // the best match: Enter takes it (the list keeps its order, the others hidden in place)
    f.addEventListener('input', () => {
      const q = f.value.trim(); let n = 0; best = null;
      for (const b of bs) { const m = q ? fuzzy(q, b.textContent) : { score: 0, idx: [] }; b.hidden = !m; b.querySelector('span').innerHTML = base.get(b);
        if (!m) continue; n++; if (q && (!best || m.score > best.m.score)) best = { b, m };
        const sp = b.querySelector('span'), sw = sp.querySelector('i'), lab = sp.textContent, mm = q && fuzzy(q, lab);   // its letters marked
        if (mm) sp.innerHTML = (sw ? sw.outerHTML : '') + mark(lab, mm.idx); }
      for (const h of el.querySelectorAll('hr, .mh')) h.hidden = h === none || (!!q && h !== first);
      none.hidden = !!n;
    });
    f.addEventListener('keydown', e => {
      const shown = bs.filter(b => !b.hidden);
      if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); if (shown[0]) go(shown[0], false); }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation();   // nothing typed: closes, as the header says; else the best match
        if (!f.value.trim()) { this.closeMenu(); this.refocus(); } else if (best) go(best.b, true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.closeMenu(); this.refocus(); }
      else e.stopPropagation();   // typed: not a key of the menu
    });
    return f;
  },
  // your group by its name: opened (and shown when hidden), in the middle of the waves, its first signal selected
  goGroup(name) {
    const g = this.ugRows().find(r => r.type === 'group' && r.name === name); if (!g) { this.toast(`no group "${name}"`); return this; }
    this.collapsed.delete(g.id); if (this.hiddenRows.delete(g.path)) this.saveRows(); this.foldTouched = true; this.renderNamesNow();
    const first = this.vis.find(r => r.ug === g); if (first) this.select(first); else this.draw();
    this.centerRow(g); this.toast(name); return this;
  },
  // a text asked over the waves where the menu was (a bookmark's or a marker's label): Enter gives it (empty too), Esc
  // or a click elsewhere gives nothing; the waves stay where they are (no field below them takes the focus)
  // away: a click elsewhere gives what was typed too (none typed: nothing); verb: the button's word (Rename: the value given selected)
  askText(x, y, title, hint, give, value = '', away = false, verb = null) {
    this.closeMenu();
    const el = document.createElement('div'); el.className = 'wv-menu wv-ask'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', title);
    el.innerHTML = `<div class="mh">${esc(title)}</div><input type="text" spellcheck="false" autocomplete="off" placeholder="${esc(hint)}" ` +
      `aria-label="${esc(hint)}"><div class="ak"><span>Enter: ${esc((verb || 'add').toLowerCase())} · Esc: cancel</span><button type="button" data-m="ok">` +
      `${esc(verb || 'Add')}</button></div>`;
    this.root.append(el); this.menuEl = el;
    const b = el.getBoundingClientRect(), inp = el.querySelector('input'); inp.value = value;
    el.style.left = Math.max(4, Math.min(x, innerWidth - b.width - 4)) + 'px'; el.style.top = Math.max(4, Math.min(y, innerHeight - b.height - 4)) + 'px';
    const done = ok => { const v = inp.value.trim(); this.closeMenu(); this.refocus(); if (ok) give(v); };
    if (away) el.wlAway = () => { const v = inp.value.trim(); if (v) give(v); };
    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(e.key === 'Enter'); } });
    el.querySelector('button[data-m=ok]').addEventListener('click', () => done(true));
    el.addEventListener('contextmenu', e => e.preventDefault());
    this.menuOff(el, false);
    inp.focus({ preventScroll: true }); if (verb) inp.select();
    return el;
  },
  // your group (a divider too) renamed: its new name asked in a box at (x, y) (under its row in the names, its line of the ctrl+G
  // list, where the menu was), its name there selected; then(name): after it (the ctrl+G list opened again on it)
  renameGroup(name, x, y, then = null) {
    const g = this.ugroups.find(u => u.name === name); if (!g) return this;
    this.askText(x, y, `Rename ${g.divider ? 'the divider' : 'the group'} “${name}”`, 'its new name', to => {
      if (!to || to === name) { if (then) then(name); return; }
      this.run({ op: 'group', name, rename: to }).then(r => { if (r[0].error) this.toast(r[0].error); if (then) then(r[0].error ? name : to); });
    }, name, false, 'Rename');
    return this;
  },
  // a yes or no asked where the menu was (Forget the kept view): the button, Enter on it, gives it; Esc, Cancel (in focus at first) or a
  // click elsewhere: nothing
  askYes(x, y, title, text, yes, label = 'OK') {
    this.closeMenu();
    const el = document.createElement('div'); el.className = 'wv-menu wv-ask'; el.setAttribute('role', 'alertdialog'); el.setAttribute('aria-label', title);
    el.innerHTML = `<div class="mh">${esc(title)}</div><p class="aq">${esc(text)}</p><div class="ak"><span>Esc: cancel</span><span><button type="button" ` +
      `data-m="no">Cancel</button> <button type="button" data-m="ok">${esc(label)}</button></span></div>`;
    this.root.append(el); this.menuEl = el;
    const b = el.getBoundingClientRect();
    el.style.left = Math.max(4, Math.min(x, innerWidth - b.width - 4)) + 'px'; el.style.top = Math.max(4, Math.min(y, innerHeight - b.height - 4)) + 'px';
    const done = ok => { this.closeMenu(); if (ok) yes(); else this.refocus(); };
    el.addEventListener('click', e => { const m = e.target.closest('button[data-m]'); if (m) done(m.dataset.m === 'ok'); });
    el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); } });
    el.addEventListener('contextmenu', e => e.preventDefault());
    this.menuOff(el, false);
    el.querySelector('button[data-m=no]').focus({ preventScroll: true });
    return el;
  },
  // a menu el opened: a press outside it or the window's blur closes it, the keys back on the waves when nothing took them. After
  // the click that opened it; not for a menu closed meanwhile (its listener would close the next one). blur false: a box to type in stays
  // the picture of the range r (else the window) and its rows (pic.rows: else the screen's): as PNG to the clipboard (copyimg), saved as
  // PNG or SVG, as WaveDrom saved or copied — the right button's Copy image, Export ▸ and the bar's Copy image ▾. copyall: the
  // picture of every row of the list top to bottom (the rows of the open modules, folded ones as their line; scrolled out of the
  // screen too; the selection aside), its rows of a large dump read first
  picAct(act, r, pic = {}) {
    if (act === 'copyall' || act === 'svgall') return this.picAll(act === 'svgall');
    if (act === 'copyimg') {
      const png = this.toPNG(pic);
      try { navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]).then(() => this.toast('image copied'), err =>
        this.toast('not copied: ' + err.message)); }
      catch (err) { this.toast('this browser cannot copy an image: Save image as PNG'); }
    }
    else if (act === 'png') this.toPNG(pic).then(bl => { this.download(bl, this.picName('png')); this.toast('saved ' + this.picName('png')); }, err =>
      this.toast(err.message));
    else if (act === 'svg') { this.download(new Blob([this.toSVG(pic)], { type: 'image/svg+xml' }), this.picName('svg'));
      this.toast('saved ' + this.picName('svg')); }
    else if (act === 'wdjson' || act === 'wdcopy') {   // a large dump: its rows read exact over the time first, else refused (review B-04)
      const [ta, tb] = r || [this.t0, this.t0 + this.span];
      this.wdExact(ta, tb).then(() => this.wdOut(act, ta, tb), e => this.toast(`no WaveDrom: ${e.message}`)).finally(() => { this.picHold = null; });
    }
    return this;
  },
  // the WaveDrom of [ta, tb] copied (wdcopy) or saved (wdjson)
  wdOut(act, ta, tb) {
    const text = wdText(this.toWaveDrom(ta, tb)), cut = this.wdCut ? ` — the first ${WD_CELLS} ` +
      `cycles only, to ${this.fmt(this.wdCut.to, (this.wdCut.to - ta) / 1000, this.wdCut.to - ta)}` : '';
    if (act === 'wdcopy') { try { navigator.clipboard.writeText(text).then(() => this.toast('WaveDrom copied' + cut), () => this.toast('not copied'));
    } catch (e) { this.toast('not copied'); } }
    else { this.download(new Blob([text + '\n'], { type: 'application/json' }), this.picName('wavedrom.json'));
      this.toast('saved ' + this.picName('wavedrom.json') + cut); }
    return this;
  },
  // the picture of every row of the list (Copy image of all rows: a PNG to the clipboard; svg: Save image of all rows as SVG, no
  // height limit): the rows of a large dump read first, its busy ones as exact as the picture's time needs (picRead) and held
  // for it; a PNG taller than PNG_MAX refused (by the SVG's own height: names, axis, bookmarks' texts, gaps' rows)
  picAll(svg) {
    const rows = this.rowsL || [], nSig = rows.filter(x => x.type === 'sig').length, est = (this.lay || []).reduce((n, o) => n + o.h, 0) + (this.hdrH || 0);
    const tall = h => `${nSig} rows, ${Math.round(h)} px high: a PNG stops at ${PNG_MAX} px: Export ▸ Save image of all rows as SVG, ` +
      'or fold some modules';
    if (!svg && est > PNG_MAX) { this.toast(tall(est)); return this; }   // at least that tall: refused before reading anything
    const [a, b] = this.range || [this.t0, this.t0 + this.span], n = rows.filter(x => x.lazy || x.sum).length;
    if (this.lazy && n) this.toast(`reading ${n} rows for the picture…`);
    const ready = (this.lazy ? this.need(rows).then(() => this.picRead(rows, a, b)) : Promise.resolve()).then(() => {
      let text; try { text = this.toSVG({ rows: 'all' }); } finally { this.picHold = null; }   // held for it only (review B-27)
      const left = rows.filter(x => x.unread).length;
      this.invalidate();
      return { text, h: +text.match(/height="(\d+)"/)[1], left: left ? ` (${left} rows not read: “not read” on them)` : '' };
    }, e => { this.picHold = null; throw e; });
    if (svg) { ready.then(({ text, left }) => { const name = this.picName('svg'); this.download(new Blob([text], { type: 'image/svg+xml' }), name);
      this.toast(`saved ${name}: ${nSig} rows${left}`); }, e => this.toast('not saved: ' + e.message)); return this; }
    let said = '', left = '';
    const png = ready.then(x => { left = x.left; if (x.h > PNG_MAX) throw new Error(said = tall(x.h)); return this.toPNG({ svg: x.text }); })
      .catch(e => { said = said || e.message; throw e; });
    try { navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]).then(() => this.toast(`image of all ${nSig} rows copied${left}`),
      err => this.toast('not copied: ' + (said || err.message))); }
    catch (err) { this.toast('this browser cannot copy an image: Export ▸ Save image of all rows as SVG'); }
    return this;
  },
  menuOff(el, blur = true) {
    const off = this.offMenu = e => {
      if (e.target instanceof Node && el.contains(e.target)) return;   // the window's blur: its target is the window, no node
      const away = el.wlAway; this.closeMenu(); if (away) away();   // a box that keeps what was typed (a bookmark's text)
      if (e.type === 'pointerdown') setTimeout(() => { const a = document.activeElement;
        if (VIEWS.has(this) && (a === document.body || (this.root.contains(a) && !a.matches('input, select, textarea')))) this.refocus(); }, 0);
    };
    setTimeout(() => { if (this.menuEl !== el) return; document.addEventListener('pointerdown', off, { capture: true, signal: this.ac.signal });
      if (blur) window.addEventListener('blur', off, { signal: this.ac.signal }); }, 0);
  },
  refocus() { this.canvas.focus({ preventScroll: true }); return this; },
  // the first key of a sequence: a moment after it (keyHints ms, false: never) a box under the pointer says what can follow; a key or a click on it goes on,
  // as long as it is open (the keys stay on the waves), Esc or a click elsewhere closes it
  keyHintOn(k) {
    this.kpre = { k, t: Date.now() };
    if (this.S.keyHints !== false) this.keysT = setTimeout(() => this.keyHintShow(k), +this.S.keyHints || 0);
  },
  keyHintOff() {
    clearTimeout(this.keysT); this.kpre = null;
    if (!this.keysEl) return;
    this.keysEl.remove(); this.keysEl = null; document.removeEventListener('pointerdown', this.keysOff, true);
  },
  keyRows(pre) {
    const rows = KEY_MENUS[pre][1].filter(r => r.length === 1 || !r[2] || r[2](this))
      .map(r => (typeof r[1] === 'function' ? [r[0], r[1](this)] : r.slice(0, 2)));
    const km = Object.entries(this.keymap()).filter(([s]) => s.length === 2 && s[0] === pre);
    const gone = new Set(km.map(([s]) => s[1]));   // a key of the setting keys: the viewer's or a plugin's row of it is not there
    const own = new Set(KEY_MENUS[pre][1].map(r => r[0]));
    const more = Object.keys(this.keys).filter(s => s.length === 2 && s[0] === pre && !own.has(s[1]) && !gone.has(s[1])).map(s => [s[1],
      (this.keyHelp || []).find(h => h.split(' ').includes(s))]).filter(r => r[1]);
    more.forEach(r => { r[1] = r[1].replace(/^(\S\S )+/, '').replace('next / previous ', ''); });   // ']f [f next / previous …'
    const mine = km.filter(([, t]) => t != null).map(([s, t]) => [s[1], this.keyCaption(t) || `as ${t}`]);   // the setting keys: what they do
    return rows.filter(r => r.length === 1 || !gone.has(r[0])).concat(more.length && pre === 'g' ? [['Plugins']] : [], more,
      mine.length ? [['Your keys']] : [], mine).filter((r, i, l) => r.length > 1 || (l[i + 1] && l[i + 1].length > 1));
  },
  keyHintShow(k) {
    if (!this.kpre || this.kpre.k !== k || this.keysEl) return;
    this.kpre.t = Infinity;   // it waits for you
    const el = document.createElement('div'); el.className = 'wv-keys'; el.setAttribute('role', 'menu'); el.setAttribute('aria-label', `after ${k}`);
    const line = r => (r.length === 1 ? `<div class="ks">${esc(r[0])}</div>` :
      `<button type="button" role="menuitem" data-k="${esc(r[0])}"><kbd>${esc(r[0])}</kbd><span>${esc(r[1])}</span></button>`);
    el.innerHTML = `<div class="kh"><kbd>${esc(k)}</kbd><b>${esc(KEY_MENUS[k][0])}</b><span class="muted">Esc</span></div>` +
      `<div class="kg">${this.keyRows(k).map(line).join('')}</div>`;
    el.addEventListener('pointerdown', e => e.preventDefault());
    el.addEventListener('click', e => { const b = e.target.closest('button[data-k]'); if (!b) return; this.keyHintOff(); this.seq(k + b.dataset.k); });
    this.keysOff = e => { if (!el.contains(e.target)) this.keyHintOff(); };
    document.addEventListener('pointerdown', this.keysOff, true);
    this.root.append(el); this.keysEl = el; atPointer(el);
  },
  closeMenu() {
    if (this.askAc) { this.askAc.abort(); this.askAc = null; } this.askPlace = null;   // a box that follows its row (bookmarkKey)
    if (!this.menuEl) return;
    // (null before it goes: the change its own removal fires comes back here, review 2026-11-22 B-21)
    const el = this.menuEl; this.menuEl = null; el.remove();
    document.removeEventListener('pointerdown', this.offMenu, true); window.removeEventListener('blur', this.offMenu);
  },
});
