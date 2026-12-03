/* wavelens/src/edit.js — the viewer's commands (view.run: what its buttons, menus and lists do, by name), your groups and
   markers, the edits a page carries (tools/viewedit.py) and the live link to an agent (tools/wavemcp.py view_live). */

/* ---------------- commands ---------------- */
// view.run([{op: 'bookmark', t: '120ns', signal: 'PSEL', text: 'setup'}, …]) -> [{op, …result} | {op, error}]: one command
// after the other (a bad one says why and the rest still run), the names column, the lists and the waves drawn once at the
// end. tools/viewedit.py runs the same commands, by the same names and arguments, on a page's edits or a saved state
// (.view.json); tools/wavemcp.py sends them from an agent (view_edit). Times: model units (ps of timed waves, else
// cycles) or a text with a unit ("2.5us"); signals: a full path, a name, the end of a path ("u_regs.PSEL") or a *
// pattern, alone, in a list or as a text with commas. A name that matches nothing, or several signals where no pattern
// says so, is an error.
const CMDS = {};
// args: "name? other": the arguments (? optional), for the list (WaveLens.commands()) and the check of unknown ones
function command(name, args, doc, run) {
  CMDS[name] = { args, keys: args.split(/\s+/).filter(Boolean).map(k => k.replace(/\?$/, '')), doc, run };
}
const fail = msg => { throw new Error(msg); };
const READ_CMDS = new Set(['state', 'rows', 'picture', 'expr_matches', 'measures', 'bus_list']);   // they change nothing (no toast in a live page)
const LAY_CMDS = new Set(['picture', 'edge', 'rows']);   // they read the rows laid out: what the run held back is done before them
// a time of a command: a number (model units) or a text with a unit; untimed waves take cycles only
function cmdTime(v, x, what = 't') {
  if (!v.M.timed && typeof x === 'string' && /[a-zµ]/i.test(x)) fail(`${what}: these waves have no time, give cycles (a number)`);
  const t = typeof x === 'number' ? x : parseT(x);
  if (t == null || !isFinite(t)) fail(`${what}: "${x}" is not a time (a number in ${v.M.timed ? 'ps' : 'cycles'}, or "250ns")`);
  return t;
}
// a text of a command (a label, a bookmark's text): String() of it (a list "1,2"), not an object (M-08: "[object Object]"); null: none
const cmdStr = (x, what) => { if (x == null) return ''; if (typeof x === 'object' && !Array.isArray(x)) fail(`${what}: a text, not ${JSON.stringify(x)}`);
  return String(x); };
// a time something is put at (a bookmark, a marker, a span's end): inside the waves (from 0 when they start later: a test's mark at its start)
function cmdIn(v, x, what = 't') {
  const t = cmdTime(v, x, what), lo = Math.min(0, v.M.t0);
  if (t < lo || t > v.M.t1) fail(`${what}: ${v.when(t)} is outside these waves (${v.when(lo)} … ${v.when(v.M.t1)})`);
  return t;
}
// a path with no dot before a [: one spelling of an array element (mem.[1] and mem[1] -> mem[1]; tools/common.py glued)
const gluedPath = p => p.replace(/\.+\[/g, '[');
// rows by what a person or an agent writes (see above), the rule of tools/common.py pick: a full path, a name, the end of a
// path, a longer path ending with one, a bit of a bus; an array element either way; of several the one nearest the top;
// o.groups: modules and your groups too; o.scopes: the modules only (not a struct, your groups or a plugin's); o.one: one
function pickRows(v, spec, o = {}) {
  if (spec && typeof spec === 'object' && !Array.isArray(spec)) return pickSet(v, spec, o);   // {exact} or {scope, own, pattern, width}
  if (Array.isArray(spec) && spec.some(x => x && typeof x === 'object')) {   // names and sets together: each, in order, once (M-10)
    const out = [], seen = new Set();
    for (const x of spec) for (const r of pickRows(v, x, { ...o, one: false })) if (!seen.has(r)) { seen.add(r); out.push(r); }
    if (o.one && out.length !== 1) fail(`one signal, not ${out.length} (${out.slice(0, 4).map(r => r.full).join(', ')})`);
    return out;
  }
  const list = prefixes(spec), M = v.M, what = o.scopes ? 'module' : o.groups ? 'signal or module' : 'signal';
  if (!list.length) fail(`no ${o.scopes ? 'modules' : o.groups ? 'signals or modules' : 'signals'} given`);
  // your groups as they are now (one made by a command before this one in the same run is there too)
  const pool = o.scopes ? v.scopes() : v.sigPool().filter(r => r.type === 'sig' && r.tr).concat(o.groups ?
    Object.values(M.groups).filter(g => g.full && !g.user) : [], o.groups ? v.ugRows().filter(r => r.type === 'group') : []);
  // the rows by their path, made once (B-17: not a scan of the pool per name); the ones taken in a Set (not a scan of them per hit)
  let byFull = null;
  const ofFull = s => {
    if (!byFull) { byFull = new Map(); for (const r of pool) { const l = byFull.get(r.full); if (l) l.push(r); else byFull.set(r.full, [r]); } }
    return (byFull.get(s) || []).slice(); };
  const out = [], seen = new Set();
  for (const s of list) {
    let hit;
    if (s.includes('*')) { const rx = glob(s); hit = pool.filter(r => rx.test(r.full)); }
    else {
      const g = gluedPath(s), G = r => gluedPath(r.full);
      hit = ofFull(s);
      if (!hit.length && s.includes('[')) hit = pool.filter(r => G(r) === g);
      if (!hit.length) hit = pool.filter(r => r.name === s);
      if (!hit.length) hit = pool.filter(r => G(r).endsWith('.' + g));
      // the dump's path of a signal the page shows under a shorter one (wave_page: "tb.aclk" for "aclk"): the longest
      if (!hit.length) { const at = pool.filter(r => g.endsWith('.' + G(r))), n = Math.max(0, ...at.map(r => G(r).length));
        hit = at.filter(r => G(r).length === n); }
    }
    if (!hit.length && !o.scopes) { const b = v.sigByPath(s); if (b) hit = [b]; }   // a bit of a bus: "data[3]"
    if (!hit.length && !o.scopes && s.startsWith('ƒ ')) {   // an expression's row ƒ by its whole name (review 2026-12-02 M-05)
      hit = v.allRows(true).filter(r => r.plug && r.type === 'sig' && r.x && r.full === s); }
    if (!hit.length) {
      const low = s.toLowerCase().replace(/\*/g, ''), near = low ? pool.filter(r => r.name.toLowerCase().includes(low)).slice(0, 5).map(r => r.full) : [];
      fail(`no ${what} "${s}"${near.length ? '; similar: ' + near.join(', ') : ''}`);
    }
    let fulls = [...new Set(hit.map(r => r.full))];
    if (!s.includes('*') && fulls.length > 1) {   // one net at several levels: the one nearest the top, when it is one (as wavemcp.py)
      const dots = f => gluedPath(f).split('.').length, top = Math.min(...fulls.map(dots)), near = fulls.filter(f => dots(f) === top);
      if (near.length === 1) { hit = hit.filter(r => r.full === near[0]); fulls = near; }
    }
    if (!s.includes('*') && fulls.length > 1) fail(`"${s}" is ambiguous: ${fulls.slice(0, 6).join(', ')}${fulls.length > 6 ? ` (+${fulls.length - 6})` : ''}` +
      ' — give more of its path, or a * pattern for all of them');
    for (const r of hit) if (!seen.has(r)) { seen.add(r); out.push(r); }
  }
  if (o.one && out.length !== 1) fail(`one signal, not ${out.length} (${out.slice(0, 4).map(r => r.full).join(', ')})`);
  return out;
}
// A signal set as an object, wherever a command takes signals (review 2026-12-01 M-05; tools/viewedit.py Model.pick_set the same):
// {exact: [paths]}: those signals (a packed struct or union: its row, the Modules pane's one signal) by their full paths as the page
// has them — no pattern, never a module of that path (B-05, B-06; the Modules pane and a window's picked use it); {scope, own,
// pattern, width}: a module's signals as the pane lists them (scopeSignals) — with its submodules' (own true: its own only), a *
// pattern of the name under the module (the case kept), a width (8, "1", ">1", ">=32", "<8", "8..16"; a struct has none)
const SET_KEYS = ['exact', 'scope', 'own', 'pattern', 'width'];
const isStruct = r => r.type === 'group' && (r.kind === 'struct' || r.kind === 'union');
// a width filter of a signal set -> a test of a width
function widthTest(x) {
  const s = String(x).trim(), m = /^(>=|<=|>|<|=)?\s*(\d+)$/.exec(s), r = /^(\d+)\s*\.\.\s*(\d+)$/.exec(s);
  if (typeof x !== 'number' && typeof x !== 'string') fail(`width: 8, "1", ">1", ">=32", "<8" or "8..16", not ${JSON.stringify(x)}`);
  if (r) return w => w >= +r[1] && w <= +r[2];
  if (!m) fail(`width: 8, "1", ">1", ">=32", "<8" or "8..16", not ${JSON.stringify(x)}`);
  const n = +m[2];
  return { '>=': w => w >= n, '<=': w => w <= n, '>': w => w > n, '<': w => w < n }[m[1]] || (w => w === n);
}
// a listing's limit (a whole number, 1 or more; default n) and offset (0 or more) -> [offset, limit]; else an error (review
// 2026-12-02 M-10: 0, "x" and -2 were the defaults)
function pageArgs(a, op, n = 200) {
  for (const [k, lo] of [['limit', 1], ['offset', 0]]) {
    if (a[k] != null && !(Number.isInteger(a[k]) && a[k] >= lo)) fail(`${op}: ${k} is a whole number, ${lo} or more, not ${JSON.stringify(a[k])}`); }
  return [a.offset || 0, a.limit || n];
}
function pickSet(v, a, o) {
  if (o.scopes) fail('modules: names, * patterns or a list of them, not an object');
  const bad = Object.keys(a).filter(k => !SET_KEYS.includes(k));
  if (bad.length) fail(`a signal set takes ${SET_KEYS.join(', ')}, not ${bad.join(', ')}`);
  if (a.own != null && typeof a.own !== 'boolean') fail(`a signal set: own is true or false, not ${JSON.stringify(a.own)}`);   // (M-10)
  let rows;
  if (a.exact != null) {
    if (SET_KEYS.slice(1).some(k => a[k] != null)) fail('exact: the paths alone, not with scope, own, pattern or width');
    const by = new Map();
    for (const r of v.sigPool()) if (((r.type === 'sig' && r.tr) || (isStruct(r) && v.M.groups[r.id] === r)) && !by.has(r.full)) by.set(r.full, r);
    rows = prefixes(Array.isArray(a.exact) ? a.exact : [a.exact]).map(p => by.get(p) || v.sigByPath(p) ||
      fail(`no signal "${p}" (exact: its full path as the page has it)`));
  } else {
    if (a.scope == null) fail('a signal set: {exact: [paths]}, or {scope: a module, own, pattern, width}');
    const gs = pickRows(v, a.scope, { scopes: true });
    if (gs.length !== 1) fail(`scope: one module, not ${gs.length} (${gs.slice(0, 4).map(g => g.path).join(', ')})`);
    const nd = v.scopeNodes().nodes.get(gs[0].id);
    rows = v.scopeSignals(gs[0], { own: a.own === true });
    if (a.pattern != null) { const rx = glob(String(a.pattern)); rows = rows.filter(r => rx.test(scopeRel(v, nd, r))); }
    if (a.width != null) { const ok = widthTest(a.width); rows = rows.filter(r => r.type === 'sig' && ok(r.width || 1)); }
    if (!rows.length) fail(`no signal of ${gs[0].path}${a.own === true ? ' (its own)' : ''}${a.pattern != null ? ` matches "${a.pattern}"` : ''}` +
      `${a.width != null ? ` of width ${a.width}` : ''}`);
  }
  // a command that takes signals alone (not modules): a struct's fields
  if (!o.groups) rows = rows.flatMap(r => (isStruct(r) ? v.M.rows.filter(x => x.type === 'sig' && x.tr && x.anc.includes(r.id)) : [r]));
  rows = [...new Set(rows)];
  if (o.one && rows.length !== 1) fail(`one signal, not ${rows.length} (${rows.slice(0, 4).map(r => r.full).join(', ')})`);
  return rows;
}
// the signals of rows: a module's below it, your group's in it, a signal itself
const sigsOf = (v, rows) => { let by = null;   // (the signals by path, made once: B-17)
  const sig = f => (by || (by = new Map(v.sigPool().filter(x => x.type === 'sig').reverse().map(x => [x.full, x])))).get(f);
  return [...new Set(rows.flatMap(r => (r.type !== 'group' ? [r] : r.user
    ? (v.ugroups.find(g => '@' + g.name === r.full) || { signals: [] }).signals.map(sig).filter(Boolean)
    : v.M.rows.filter(x => x.type === 'sig' && x.tr && x.anc.includes(r.id)))))]; };
const nums = v => v.bms.map(b => b.n).join(', ') || 'none';
// a number as listed (1, 2 …): a positive integer (2.0 is 2) or its digits as a text; not true, not 1.5 (as viewedit.py)
const isNum = x => (typeof x === 'number' ? Number.isInteger(x) && x > 0 : typeof x === 'string' && /^\d+$/.test(x) && +x > 0);
// the id of an arrow or a marker: its number as listed (1, 2 …), not a name
const idOk = (x, what) => { if (x != null && x !== 'all' && !isNum(x)) fail(`id: the number of the ${what} as listed (1, 2 …), ` +
  `not ${JSON.stringify(x)}; a new one: no id`); };

const cmdColor = a => { if (a.color && !colorOk(a.color)) fail(`"${a.color}" is no colour`); return a.color || null; };
// the time a cursor went to, outside: true when the one asked is past the waves' ends (a marker there is refused: review 2026-11-22 B-63)
const saidOutside = (asked, got) => ({ t: got, ...(asked != null && got != null && Math.abs(asked - got) > 1e-9 * Math.max(1, Math.abs(asked)) ?
  { outside: true } : {}) });
command('cursor', 't', 'the cursor to t; the window follows -> {t, outside: true when t is past the waves (it goes to their end)}', (v, a) => {
  const t = cmdTime(v, a.t); v.setCursor(t); return saidOutside(t, v.cursor); });
command('cursor2', 't', 'the second cursor at t (null: none)', (v, a) => { const t = a.t == null ? null : cmdTime(v, a.t); v.setCursor2(t);
  return saidOutside(t, v.cursor2); });
command('view', 'from? to? at? span?', 'the window: from … to, or span around at (default the cursor)', (v, a) => {
  const full = v.M.t1 - v.M.t0;
  if (a.from != null || a.to != null) {
    if (a.from == null || a.to == null) fail('view: from and to, or span (and at)');
    const p = cmdTime(v, a.from, 'from'), q = cmdTime(v, a.to, 'to');
    if (!(q > p)) fail('view: "to" is not after "from"');
    v.zoomTo(p, q);
  } else if (a.span != null || a.at != null) {
    const s = a.span == null ? v.span : cmdTime(v, a.span, 'span'), at = a.at == null ? v.cursor : cmdTime(v, a.at, 'at');
    if (!(s > 0)) fail('view: span is not a length');
    v.markView(); v.span = Math.min(Math.max(s, v.minSpan), full); v.center(at); v.draw();
  } else fail('view: from and to, or span (and at)');
  v.warpSync();   // the gaps on the waves: the window they show (one wholly in a gap moves), not the one asked (B-77)
  return { from: v.t0, to: v.t0 + v.span };
});
command('fit', '', 'the whole time in the window', v => { v.markView(); v.fit(); return { from: v.t0, to: v.t0 + v.span }; });
command('range', 'from? to? signal?', 'the measured range (Δ, the edges or changes of the signal, then of the one selected after it); ' +
  'from null: none; from and to one time: an error', (v, a) => {
  if (a.from == null && a.to == null) { v.setRange(null); return { range: null }; }
  const p = cmdTime(v, a.from, 'from'), q = cmdTime(v, a.to, 'to'), row = a.signal ? pickRows(v, a.signal, { one: true })[0] : null;
  if (Math.max(p, q) < v.M.t0 || Math.min(p, q) > v.M.t1) fail(`range: ${v.when(Math.min(p, q))} … ${v.when(Math.max(p, q))} is outside these waves ` +
    `(${v.when(v.M.t0)} … ${v.when(v.M.t1)})`);
  const lo = Math.max(Math.min(p, q), v.M.t0), hi = Math.min(Math.max(p, q), v.M.t1);   // cut to the waves
  if (lo === hi) fail(p === q ? `range: from and to are one time (${v.when(p)}): no length (from null: no range)` :
    `range: ${v.when(Math.min(p, q))} … ${v.when(Math.max(p, q))} only touches these waves (${v.when(v.M.t0)} … ${v.when(v.M.t1)})`);
  v.setRange(lo, hi, row);
  return { range: v.range, text: v.rangeText() };
});
command('bookmark', 'n? t? signal? text? label? color? lift? top? link? go? delete?', 'a numbered circle on a signal (none: the time axis) with its text: a ' +
  'new one (n free or left out, t default the cursor) or bookmark n changed; label: a short text by the circle; lift: true (or "above") in a lane ' +
  'above its signal, "below" in one under it; link: another view of the page ("crc" or {view, bookmark}); top: the row going to it puts at the top ' +
  'of the waves (a signal\'s or module\'s path; null: none; the view\'s own bookmarks take the row at the top); go: the waves to it as 1–9 go; ' +
  'delete: bookmark n goes ' +
  '(n "all": every one, with the arrows)', (v, a) => {
  if (a.n != null && !(a.n === 'all' && a.delete) && !(isNum(a.n) && Number.isInteger(+a.n) && +a.n >= 1 && +a.n <= 1e6))
    fail(`n: a bookmark number (1, 2 …), not ${JSON.stringify(a.n)}`);
  if (a.delete) {
    if (a.n === 'all') { v.bms = []; v.arrows = []; v.changed(true); return { deleted: 'all' }; }
    const b = v.bms.find(x => x.n === +a.n); if (!b) fail(`no bookmark ${a.n} (there are: ${nums(v)})`);
    v.bms = v.bms.filter(x => x !== b); v.arrows = v.arrows.filter(x => x.from !== b.n && x.to !== b.n); v.changed(true);
    return { n: b.n, deleted: true };
  }
  const t = a.t != null ? cmdIn(v, a.t) : null, sig = a.signal ? pickRows(v, a.signal, { one: true })[0].full : null;
  let b = a.n != null ? v.bms.find(x => x.n === +a.n) : null;
  const touch = !b || ['t', 'signal', 'text', 'label', 'color', 'lift', 'top', 'link'].some(k => a[k] !== undefined);   // go alone changes nothing of it
  if (a.link != null && !linkOf(a.link)) fail(`link: a view's key ("crc") or {view, bookmark}, not ${JSON.stringify(a.link)}`);
  if (a.lift != null && ![true, false, 'above', 'below'].includes(a.lift)) fail(`lift: true, "above", "below" or false, not ${JSON.stringify(a.lift)}`);
  if (a.top != null && typeof a.top !== 'string') fail(`top: a row's path (a signal or a module), not ${JSON.stringify(a.top)}`);
  const top = a.top ? pickRows(v, a.top, { one: true, groups: true })[0].full : null;   // a row there is (a name: its path), as signal
  // top only as given: the commands give the same state in a page and on its file (viewedit.py), which has no screen;
  // the right button's Bookmark here, b and the range's bookmarks take the row at the top of the waves themselves
  if (!b) { b = { n: a.n != null ? +a.n : Math.max(0, ...v.bms.map(x => x.n)) + 1, t: v.cursor, signal: null, text: '', label: '', color: null,
    lift: false, top: null };
    v.bms.push(b); }
  if (t != null) { b.t = t; delete b.at; }   // the event its time came from (mkhtml.py) no longer says it
  if (a.signal !== undefined) b.signal = sig;
  if (a.text !== undefined) b.text = cmdStr(a.text, 'text');
  if (a.label !== undefined) b.label = cmdStr(a.label, 'label');
  if (a.color !== undefined) b.color = cmdColor(a);
  if (a.lift !== undefined) b.lift = liftOf(a.lift);
  if (a.top !== undefined) b.top = top;
  if (a.link !== undefined) { if (a.link) b.link = linkOf(a.link); else delete b.link; }
  b.lift = b.signal ? liftOf(b.lift) : false;
  if (touch) v.changed(true);
  if (a.go) { v.goBm(b); return { n: b.n, t: v.cursor, from: v.t0, top: b.top }; }
  return { n: b.n };
});
command('arrow', 'id? from? to? shape? head? line? color? label? delete?', 'an arrow from bookmark to bookmark with its label: a new one, or ' +
  'arrow id (1, 2 … as listed; or the one from → to) changed; delete', (v, a) => {
  const has = n => v.bms.some(b => b.n === n);
  if (a.id === 'all') fail('arrow: one at a time (bookmark n "all" deletes every arrow)');
  idOk(a.id, 'arrow');
  let i = a.id != null ? +a.id - 1 : a.from != null && a.to != null ? v.arrows.findIndex(x => x.from === +a.from && x.to === +a.to) : -1;
  if (a.id != null && !v.arrows[i]) fail(`no arrow ${a.id} (there are ${v.arrows.length})`);
  if (a.delete) {
    if (i < 0) fail(a.from != null && a.to != null ? `no arrow ${a.from} → ${a.to}` : 'arrow: delete takes id, or from and to');
    v.arrows.splice(i, 1); v.changed(true); return { id: i + 1, deleted: true };
  }
  for (const k of ['from', 'to']) if (a[k] != null && !isNum(a[k])) fail(`${k}: a bookmark number (1, 2 …), not ${JSON.stringify(a[k])}`);
  for (const k of ['from', 'to']) if (a[k] != null && !has(+a[k])) fail(`${k}: no bookmark ${a[k]} (there are: ${nums(v)})`);
  for (const [k, set] of [['shape', AR_SHAPES], ['head', AR_HEADS], ['line', AR_LINES]]) if (a[k] != null && !hasKey(set, a[k])) fail(`${k}: one of ` +
    Object.keys(set).map(x => JSON.stringify(x)).join(' '));
  const from = a.from != null ? +a.from : i >= 0 ? v.arrows[i].from : null, to = a.to != null ? +a.to : i >= 0 ? v.arrows[i].to : null;
  if (from == null || to == null) fail('arrow: from and to (bookmark numbers)');
  if (from === to) fail('arrow: from and to are one bookmark');
  if (i < 0) { v.arrows.push(arNorm([{ from, to }])[0]); i = v.arrows.length - 1; }
  const x = v.arrows[i]; x.from = from; x.to = to;
  for (const k of ['shape', 'head', 'line']) if (a[k] != null) x[k] = a[k];
  if (a.color !== undefined) x.color = cmdColor(a);
  if (a.label !== undefined) x.label = cmdStr(a.label, 'label');
  v.changed(true); return { id: i + 1 };
});
// dmin over dmax of one kind (two times, or two counts of cycles): a bound no Δ keeps, refused
const boundsCross = (lo, hi) => lo != null && hi != null && typeof lo === typeof hi && (typeof lo === 'object' ? lo.cycles > hi.cycles : lo > hi);
const boundsOk = (bd, a, ms) => { for (const x of ms) { const lo = a.dmin !== undefined ? bd[0] : x.dmin, hi = a.dmax !== undefined ? bd[1] : x.dmax;
  if (boundsCross(lo, hi)) fail(`dmin ${JSON.stringify(lo)} is over dmax ${JSON.stringify(hi)}: no Δ keeps it`); } };
// a bound of a Δ (dmin, dmax): null none, a time, or cycles of the clock ("3 cycles")
const cmdBound = (x, what) => (x == null ? null : boundOf(x) ?? fail(`${what}: a time ("150ns", a number in the units of t) or cycles ("3 cycles"), ` +
  `not ${JSON.stringify(x)}`));
command('marker', 'id? t? label? color? signal? lift? hidden? dmin? dmax? delete?', 'a marker: a dashed line across every row, pale unless it has a color ' +
  '(null: pale again), with its label at the top of the rows, or with signal in a lane over that row (lift "below": under it, the lanes of the bookmarks; ' +
  'signal null: at the top again; hidden: true: kept in its list, not on the waves, and the Δ goes through it; dmin, dmax: the bound of its Δ, a time or ' +
  '"3 cycles", red when the Δ leaves it, null none): a new one (t default the cursor), or marker id (1, 2 … as listed) changed; delete: id or "all"',
(v, a) => {
  idOk(a.id, 'marker');
  if (a.id === 'all' && !a.delete) fail('marker: id "all" is for delete (a new one: no id)');
  if (a.id != null && a.id !== 'all' && !v.umarks[+a.id - 1]) fail(`no marker ${a.id} (there are ${v.umarks.length})`);
  if (a.delete) {
    if (a.id == null) fail('marker: delete takes id or "all"');
    if (a.id === 'all') v.umarks = []; else { v.umarks.splice(+a.id - 1, 1); markGone(v.umarks, +a.id); }
    v.setMarks(); return { id: a.id, deleted: true };
  }
  const t = a.t != null ? cmdIn(v, a.t) : null, sig = a.signal ? pickRows(v, a.signal, { one: true })[0].full : null;
  if (a.lift != null && ![true, 'above', 'below'].includes(a.lift)) fail(`lift: true, "above" or "below", not ${JSON.stringify(a.lift)}`);
  let m = a.id != null ? v.umarks[+a.id - 1] : null;
  if (a.lift != null && !(a.signal !== undefined ? sig : m && m.signal)) fail('marker: lift is the lane of a signal: give signal');
  const bd = ['dmin', 'dmax'].map(k => a[k] !== undefined && cmdBound(a[k], k));   // checked before a new one is made
  boundsOk(bd, a, [m || {}]);
  if (!m) { m = { t: v.cursor, label: '', color: null, signal: null, lift: false }; v.umarks.push(m); }
  if (t != null) m.t = t;
  if (a.label !== undefined) m.label = cmdStr(a.label, 'label');
  if (a.color !== undefined) m.color = cmdColor(a);
  if (a.signal !== undefined) m.signal = sig;
  if (a.lift != null) m.lift = a.lift;
  if (a.hidden != null) m.hidden = !!a.hidden;
  ['dmin', 'dmax'].forEach((k, i) => { if (a[k] !== undefined) m[k] = bd[i]; });
  m.lift = markLift(m);
  v.setMarks(); return { id: v.umarks.indexOf(m) + 1 };
});
command('deltas', 'on? id? to? signal? lift? color? dmin? dmax?', 'the Δ between your markers: an arrow from each to the next in time with the time on ' +
  'it (and the cycles when their band is on), in a line over the rows; on: shown or not; id (a marker as listed: the arrow from it) with to: to that ' +
  'marker, through the ones between ("next": the next in time again; null: no arrow from it), with signal: in the lane over that row (lift "below": ' +
  'under it, the lanes of the bookmarks; signal null: over the rows again), with color (null: its own again); dmin, dmax: the bound of its Δ (without ' +
  'id: of every one), a time or "3 cycles", the arrow red when it leaves it, null none -> on, deltas [{from, to, dt}] (marker ids, dt in the units of t)',
(v, a) => {
  if (a.on != null && typeof a.on !== 'boolean') fail('on: true or false');
  idOk(a.id, 'marker');
  if (a.id === 'all') fail('deltas: id is one marker');
  if (a.lift != null && ![true, 'above', 'below'].includes(a.lift)) fail(`lift: true, "above" or "below", not ${JSON.stringify(a.lift)}`);
  if ((a.signal !== undefined || a.lift != null || a.to !== undefined || a.color !== undefined) && a.id == null) {
    fail('deltas: to, signal, lift and color go with id'); }
  const m = a.id != null ? v.umarks[+a.id - 1] : null;
  if (a.id != null && !m) fail(`no marker ${a.id} (there are ${v.umarks.length})`);
  if (a.to != null && a.to !== 'next' && !(Number.isInteger(a.to) && v.umarks[a.to - 1])) {
    fail(`to: a marker as listed (there are ${v.umarks.length}), "next" or null, not ${JSON.stringify(a.to)}`); }
  if (a.to != null && a.to === +a.id) fail('deltas: to is the marker it starts from');
  if (m && a.to === undefined && !markDeltas(v.umarks).some(d => d.a === m)) fail(`marker ${a.id}: no Δ from it (the last in time, hidden, or none set)`);
  const sig = a.signal ? pickRows(v, a.signal, { one: true })[0].full : null;
  if (a.lift != null && !(a.signal !== undefined ? sig : m && m.dsignal)) fail('deltas: lift is the lane of a signal: give signal');
  const bd = ['dmin', 'dmax'].map(k => a[k] !== undefined && cmdBound(a[k], k));
  boundsOk(bd, a, m ? [m] : v.umarks);
  if (a.on != null) { v.deltas = a.on; v.saveRows(); }
  for (const x of m ? [m] : v.umarks) ['dmin', 'dmax'].forEach((k, i) => { if (a[k] !== undefined) x[k] = bd[i]; });
  if (m) { if (a.signal !== undefined) m.dsignal = sig; if (a.lift != null) m.dlift = a.lift === 'below' ? 'below' : null; if (!m.dsignal) m.dlift = null;
    if (a.to !== undefined) m.dto = a.to === null ? 0 : a.to === 'next' ? null : a.to; if (a.color !== undefined) m.dcolor = cmdColor(a); }
  v.setMarks();
  return { on: v.deltas, deltas: markDeltas(v.umarks).map(d => ({ from: v.umarks.indexOf(d.a) + 1, to: v.umarks.indexOf(d.b) + 1, dt: d.dt })) };
});
// a moment of the page (the link of #t=…&sel=…&view=…&bm=…): the section, its bookmark, the cursor, the signal selected and in sight
command('goto', 't? sel? view? bm?', 'a moment of the page, as a link to it says (#t=…&sel=…&view=…&bm=…): view: the section (its key, the id ' +
  'of its title) scrolled to and shown, its viewer the one that goes; bm: its bookmark n, as 1–9 go; t: the cursor there in the middle of the ' +
  'window (a large dump: zoomed in where a busy row\'s value is not read there); sel: that signal selected, its modules opened, in sight (none such: ' +
  'with t the time all the same, said in note) -> {view, t, sel, note?}', (v, a) => {
  let w = v;
  if (a.view != null && String(a.view) !== v.editKey()) {
    const key = String(a.view), T = v.linkTarget({ view: key });
    if (!T) fail(`no section "${key}" on this page (${[...VIEWS].filter(x => x.root.isConnected).map(x => x.editKey()).join(', ')})`);
    const sec = T.h.closest('section[data-view]'), btn = sec && sec.hidden && document.querySelector(`.tests button[data-view="${CSS.escape(key)}"]`);
    if (btn) btn.click();   // a page of a view per test: that one shown
    T.h.scrollIntoView({ block: 'start' });
    if (!T.view) fail(`section "${key}": no viewer in it`);
    w = T.view;
  }
  // the signal first: a name that is none moves nothing — but with a time the time is gone to and the name said (a log's line names
  // a module, a word of the text, another root: the link moved nothing at all, check 2026-11-23 L-01)
  let s = null, missing = null, out = null;   // out: the bookmark's signal out of the view (B-19)
  if (a.sel != null) { try { s = pickRows(w, a.sel, { one: true })[0]; } catch (e) { if (a.t == null) throw e; missing = e.message; } }
  if (a.bm != null) { if (!isNum(a.bm)) fail(`bm: a bookmark number (1, 2 …), not ${JSON.stringify(a.bm)}`);
    const b = w.bms.find(x => x.n === +a.bm); if (!b) fail(`no bookmark ${a.bm} (there are: ${nums(w)})`); w.goBm(b);
    const bs = b.signal && w.sigByPath(b.signal); if (bs && !w.shown(bs)) out = `${bs.full} is hidden (or left out by Only): not selected`; }
  if (a.t != null) { const t = Math.min(Math.max(cmdIn(w, a.t), w.M.t0), w.M.t1); w.cursor = t; w.center(t); }   // before the waves: their start (B-74)
  if (missing) w.toast(`${missing}: the cursor at ${w.when(w.cursor)}, the selection as it was`);
  if (s) {
    if (s.bit != null && s.of && !w.bitsOpen.has(s.of.full)) { w.setBits(s.of, true, true); w.saveRows(); }   // a bit of a bus folded: shown
    if (s.anc.some(id => w.collapsed.has(id))) { s.anc.forEach(id => w.collapsed.delete(id)); w.foldTouched = true; }
    w.select(s); w.renderNamesNow(); w.draw();
    if (w.sel !== s) w.toast(`${s.full} is hidden (or left out by Only): not selected`);   // (USAGE: said: review 2026-11-22 B-22)
    if (w.vis.includes(s) && !w.inSight(s)) w.centerRow(s);
  }
  // a large dump: the rows at the cursor that the window holds only as a summary ("…") read zoomed in (L-02)
  if (a.t != null && w.lazy) w.zoomExact(w.cursor);
  w.draw();
  return { view: w.editKey(), t: w.cursor, sel: w.sel ? w.sel.full : null, ...(missing || out ? { note: missing || out } : {}) };
});
// the transfers of the buses (wavelens/bus.js, the list under the waves)
command('bus_list', 'port? kind? from? to? limit?', 'the transfers of the buses of the page (bus.js): ports [{name, proto, summary}], transactions ' +
  '[{t0, t1, port, kind (R W P), addr, data, len, lat (cycles), err, label}] by time; port: a name or a * pattern, kind: R W P or err, ' +
  'from / to: their start in it, limit (100) -> more', (v, a) => {
  if (!v.buses) fail('bus_list: no bus.js on this page');
  return v.buses.busList(a, a.from != null ? cmdTime(v, a.from, 'from') : -Infinity, a.to != null ? cmdTime(v, a.to, 'to') : Infinity);
});
// the measurements: every Δ of your markers (shown or not), as a table (view_get's "measures", viewedit.py --measure)
function measureList(v) {
  const id = m => v.umarks.indexOf(m) + 1, end = m => ({ id: id(m), label: m.label, t: m.t });
  // (two markers at one time: no Δ, as drawn)
  return v.deltaCheck(markDeltas(v.umarks)).filter(d => d.dt > 0).map(d => Object.fromEntries(Object.entries({ from: end(d.a), to: end(d.b), dt: d.dt,
    cycles: d.cyc, dmin: d.a.dmin, dmax: d.a.dmax, ok: (d.a.dmin == null && d.a.dmax == null) || d.unchecked ? null : !d.bad, signal: d.a.dsignal })
    .filter(([, x]) => x != null)));
}
command('measures', '', 'the Δ of your markers as a table (shown or not): [{from: {id, label, t}, to, dt, cycles (the rising edges of the clock of the ' +
  'cycles, when there is one), dmin, dmax, ok (the bound kept; with a bound only; none: a bound in cycles with no clock), signal}]',
v => ({ measures: measureList(v) }));
// the expressions of the page: its list is the plugin's (wavelens/sva.js), which needs the engine
const exprs = v => v.svaExprs || fail('expressions need the assertion engine in the page (sva.js and sva.wasm.js: no mkhtml.py --no-sva)');
command('expr', 'id? text? scope? label? color? on? row? mark? gap? follow? measure? count? radix? analog? delete?',
  'an expression of the signals in the list of expressions ' +
  '(SystemVerilog, as ' +
  'in an assertion; @(posedge clk) … samples it at a clock; names from scope up to the top, a full path too): a new one (text; a text that does not value ' +
  'is refused), or expression id (1, 2 … as listed) changed; label: its text on the waves, color (null: the colour of its place), on: its marks, mark: ' +
  'band (a pale band where it holds), line (where it starts) or strip (only the strip at the top), row: drawn as a signal too; gap: the waves cut to the ' +
  'matches of the expressions that have it (idle and keep of the gaps command; the gaps on, on the waves, for as long as one has it); follow: the ' +
  'gaps follow its changes as a signal\'s (gaps signals: its row ƒ, drawn; the gaps on, on the waves; gap or follow); measure: next (an arrow from ' +
  'each match to the next one\'s start) or each (over each match), null: none — in a lane over its row ƒ (drawn; row false turns it off), with ' +
  'the time; count: a signal whose edges each arrow counts in (start, end], "clk", "clk:fall" or {signal, edge: rise | fall | edge | change} (left ' +
  'out: rise of a bit, change of a bus or a value; names from scope up), null: none; the dump\'s times, the gaps cut the arrows only; radix, analog (rows, ' +
  'null: none): of its row, a bus when the value is wider than a bit ({a, b}, addr - base); delete: id or "all"; ' +
  '-> what it found (n, time, share, first, last, min, max), measures {n, min, max, mean, count {signal, edge, min, max, total}, count_error?, ' +
  'cut?} (a large dump: the counted signal read first), with gap or ' +
  'follow what the waves leave (cut)', (v, a) => {
  idOk(a.id, 'expression'); cmdColor(a);
  if (a.radix != null && !isRadix(a.radix)) fail(`radix: one of ${RADIX.join(', ')}, q8, sq15 …, not ${JSON.stringify(a.radix)}`);
  return exprs(v).set(a);
});
command('expr_go', 'id? dir? n?', 'the cursor to the next (dir 1) or previous (-1) match of an expression from the cursor, round the ends, or to match n ' +
  '(1 …); its signals highlighted, its marks stronger; id default the one picked, else the first marked -> {id, t, k, n}: the time, which match, how many ' +
  '(n 0: never true)', (v, a) => { idOk(a.id, 'expression'); return exprs(v).goTo(a); });
command('expr_matches', 'id? from? to? limit? offset?', 'what the expressions found: without id every one\'s numbers (exprs: [{id, expr, n, time, share, ' +
  'first, last, min, max, measures?} | {… error}]), with id its stretches in [from, to] too (matches: [[from, to], …], limit default 100, ' +
  'next_offset) and, measured, its arrows (measures: [[from, to, dt, count?], …], measures_total; count null: not counted, count_error says ' +
  'why)', (v, a) => {
  idOk(a.id, 'expression');
  return exprs(v).matchesOf(a, a.from != null ? cmdTime(v, a.from) : v.M.t0, a.to != null ? cmdTime(v, a.to) : v.M.t1);
});
const EXPR_MARKERS = 200;   // the markers one expression puts at most (limit)
command('expr_markers', 'id? label? color? signal? limit? deltas? delete?', 'a marker at the start of each match of an expression in the window (at most ' +
  `limit, default ${EXPR_MARKERS}; narrow the window for the others), each with its Δ to the next one of it, the Δ on (deltas: false: not turned on); ` +
  'label default the expression\'s label or ƒ and its id, a number after it; color default the expression\'s; signal: their texts in the lane over that ' +
  'row; again: its markers there were go first; delete: they go -> {id, markers, more, from, to}', async (v, a) => {
  idOk(a.id, 'expression'); cmdColor(a);
  if (a.limit != null && !isNum(a.limit)) fail(`limit: a number of markers (1, 2 …), not ${JSON.stringify(a.limit)}`);
  if (a.deltas != null && typeof a.deltas !== 'boolean') fail('deltas: true or false');
  const sig = a.signal ? pickRows(v, a.signal, { one: true })[0].full : null, x = await exprs(v).spansOf(a.id, 'expr_markers');
  const gone = v.umarks.map((m, i) => (m.expr === x.text ? i + 1 : 0)).filter(Boolean).reverse();
  for (const id of gone) { v.umarks.splice(id - 1, 1); markGone(v.umarks, id); }
  if (a.delete) { v.setMarks(); return { id: x.id, deleted: gone.length }; }
  const from = v.t0, to = v.t0 + v.span, S = x.spans.map(p => p[0]).filter(t => t >= from && t <= to), n = Math.min(S.length, +(a.limit ?? EXPR_MARKERS));
  const base = a.label != null ? cmdStr(a.label, 'label') : x.label || `ƒ${x.id}`;
  const color = a.color !== undefined ? a.color || null : x.color, k0 = v.umarks.length;
  v.umarks.push(...markNorm(S.slice(0, n).map((t, k) => ({ t, label: `${base} ${k + 1}`, color, signal: sig, dto: k + 1 < n ? k0 + k + 2 : 0,
    expr: x.text }))));
  if (n && a.deltas !== false) { v.deltas = true; v.saveRows(); }
  v.setMarks();
  if (S.length > n) v.toast(`${n} of ${S.length} matches: narrow the window for the others`);
  return { id: x.id, markers: n, more: S.length - n, from, to };
});
// the Assertions panel's search (wavelens/sva.js): its query and Mask, kept in the state as svaFilter (tools/viewedit.py writes
// the same into a page's file; what it finds is the page's)
const svaPanel = v => v.sva || fail('assertions need sva.js in the page (no mkhtml.py --no-sva)');
command('sva', 'filter? mask?', 'the Assertions panel\'s search: filter a text (name* @signal in:scope is:fail …; "" or null: none), mask: the waves ' +
  'draw only what it finds (over svaShow) -> {filter, mask, errors (terms not understood: nothing filtered by them), count, matches: [{assert, scope, ' +
  'signals: {name: full path}, state, counts}], evaluating (bindings a filter by results cannot judge yet), drawn (assertion groups on the waves)}',
(v, a) => {
  if (a.filter != null && typeof a.filter !== 'string') fail(`sva: filter is a text (name* @signal in:scope is:fail), not ${JSON.stringify(a.filter)}`);
  if (a.mask != null && typeof a.mask !== 'boolean') fail('sva: mask: true or false');
  return svaPanel(v).command(a);
});
command('compare', 'result? dump? a? map? offset? off? show? mask? from? to? go?', 'a second dump over these waves, where its values differ (red bands, ≠, ' +
  ']d [d): result (sva diff\'s, as the page\'s "compare": tools/viewedit.py and view_edit make it of dump, over from … to when given); off: compared ' +
  'no more, nothing picked; go: Compare as the bar\'s (g=) — B picked, or the compare on the waves made again, over the window in sight (from … to: ' +
  'the waves zoomed there first); show: which run the waves show, a (these waves), b (the second dump\'s values on these rows) or overlay (both over ' +
  'each other where they differ), alone or with result; mask: the red bands on (true, the setting compareMask) or off (d then flips between the two ' +
  'runs alone). It answers the window compared (from, to)',
async (v, a) => {
  if (a.mask != null && typeof a.mask !== 'boolean') fail('mask: true or false');
  if (a.off && a.mask != null) v.compareMask(a.mask, true);   // with off: the setting kept for the next compare (M-07: not ignored)
  if (a.off) { v.compareOff(); return { off: true }; }   // the bar's ✕: the picks go too (review 2026-11-18 M-03)
  const said = r => ({ name: r.name, compared: r.compared, differ: r.differ, first: r.first, missing: r.missing, from: r.from, to: r.to });
  if (a.mask != null) { v.compareMask(a.mask, true); if (a.result == null && a.show == null && a.dump == null && !a.go) return { mask: v.cmpMask }; }
  if (a.show != null && !CMP_SHOWS.includes(a.show)) fail(`compare: show is ${CMP_SHOWS.join(', ')}, not "${a.show}"`);
  if (a.go) {   // the bar's Compare (M-03): what it says when it does not compare is the error
    if (a.result != null || a.dump != null) fail('compare go: Compare of what is picked, not with result or dump');
    if ((a.from == null) !== (a.to == null)) fail('compare go: from and to, or neither (the window in sight)');
    if (a.from != null) { const p = cmdTime(v, a.from, 'from'), q = cmdTime(v, a.to, 'to');
      if (!(q > p)) fail('compare go: "to" is not after "from"'); v.zoomTo(p, q); }
    const r = await v.compareGo();
    if (!r) { const t = v.root.querySelector('.bar .toast'); fail((t && t.textContent) || 'compare go: nothing compared'); }
    return Object.assign(said(r), a.show != null ? { show: await v.compareView(a.show, true) } : {});
  }
  if (a.from != null || a.to != null) fail('compare: from and to are of go (here) or of dump (tools/viewedit.py, view_edit)');
  const shown = async () => {
    const no = v.cmpCant(a.show); if (no) fail(no);
    await v.compareView(a.show, true); return v.cmpRun;
  };
  if (a.result != null) {
    const r = v.compareResult(a.result, true);
    if (!r) fail('compare: these waves are clock-sampled (one cell per cycle): a compare is of exact waves');
    v.cmpPk = { a: null, b: null }; v.cmpShow();   // B given: nothing picked is left over it (M-03)
    return Object.assign(said(r), a.show != null ? { show: await shown() } : {});
  }
  if (a.show != null && a.dump == null) return { show: await shown(), name: v.cmp.name };
  if (a.dump != null) fail('compare dump: a page reads no file by itself: pick it with Compare… here; an agent gives result (view_edit makes it of dump ' +
    'on the page\'s file, or live)');
  fail('compare: result, go, show, mask or off');
});
command('span', 'id? from? to? label? color? signals? delete?', 'a coloured stretch of time over every row, or over the rows of signals, with its ' +
  'label: a new one (from and to), or span id (1, 2 … as listed) changed; delete: id or "all"', (v, a) => {
  idOk(a.id, 'span');
  if (a.id === 'all' && !a.delete) fail('span: id "all" is for delete (a new one: no id)');
  if (a.id != null && a.id !== 'all' && !v.spans[+a.id - 1]) fail(`no span ${a.id} (there are ${v.spans.length})`);
  if (a.delete) {
    if (a.id == null) fail('span: delete takes id or "all"');
    if (a.id === 'all') v.spans = []; else v.spans.splice(+a.id - 1, 1);
    v.changed(true); return { id: a.id, deleted: true };
  }
  const from = a.from != null ? cmdIn(v, a.from, 'from') : null, to = a.to != null ? cmdIn(v, a.to, 'to') : null;
  const sigs = a.signals == null ? undefined : (Array.isArray(a.signals) ? a.signals : [a.signals]).map(x => pickRows(v, x, { one: true })[0].full);
  let s = a.id != null ? v.spans[+a.id - 1] : null;
  // (from after to: swapped; at one time: no stretch)
  if ((from ?? (s && s.from)) === (to ?? (s && s.to)) && (from != null || to != null)) fail('span: from and to at one time: no stretch');
  if (!s) { if (from == null || to == null) fail('span: from and to'); s = { from, to, label: '', color: null, signals: null }; v.spans.push(s); }
  if (from != null) s.from = from;
  if (to != null) s.to = to;
  if (s.from > s.to) [s.from, s.to] = [s.to, s.from];
  if (a.label !== undefined) s.label = cmdStr(a.label, 'label');
  if (a.color !== undefined) s.color = cmdColor(a);
  if (sigs !== undefined) s.signals = sigs.length ? sigs : null;
  v.changed(true); return { id: v.spans.indexOf(s) + 1 };
});
command('group', 'name signals? add? remove? color? rename? delete? go? move? divider?', 'your group of signals, a folder at the top of the names (the ' +
  'signals stay where they are too): made or changed — signals: its signals in this order, add, remove, color, rename; divider: true: no signals, ' +
  'a line with its name between your groups (a page others read: "— Handshake —"); delete; go: opened, shown, ' +
  'its first signal selected (ctrl+G); move: its place among your groups, up, down, top, bottom or a number (1: the first)', (v, a) => {
  const name = String(a.name ?? '').trim(); if (!name) fail('group: a name');
  let g = v.ugroups.find(x => x.name === name);
  if (a.delete) { if (!g) fail(`no group "${name}"`); v.ugroups = v.ugroups.filter(x => x !== g); v.hiddenRows.delete('@' + name); v.rowsStale = true;
    v.setGroups(); return { name, deleted: true }; }   // hidden: a new group of that name is shown
  const fulls = spec => sigsOf(v, pickRows(v, spec, { groups: true })).map(r => r.full);
  const set = a.signals != null ? fulls(a.signals) : null, add = a.add != null ? fulls(a.add) : [], rm = a.remove != null ? fulls(a.remove) : [];
  if (a.rename != null && typeof a.rename !== 'string') fail('rename: a name (a text)');
  if (a.rename != null && !g) fail(`no group "${name}" to rename`);
  const to = a.rename != null ? String(a.rename).trim() : null;
  if (to === '' || (to && to !== name && v.ugroups.some(x => x.name === to))) fail(`rename: ${to ? `a group "${to}" is there` : 'a name'}`);
  const mv = a.move;
  if (mv != null && !['up', 'down', 'top', 'bottom'].includes(mv) && !(Number.isInteger(mv) && mv >= 1)) {
    fail('move: up, down, top, bottom or a number (1: the first)'); }
  if (a.divider != null && typeof a.divider !== 'boolean') fail('divider: true or false');
  if ((a.divider || (g && g.divider && a.divider !== false)) && ((set && set.length) || add.length)) fail('a divider has no signals');
  if (!g) { g = { name, signals: [], color: null }; v.ugroups.push(g); }
  if (a.divider != null) { if (a.divider) { g.divider = true; g.signals = []; } else delete g.divider; }
  if (mv != null) {   // its place among your groups
    const i = v.ugroups.indexOf(g), n = v.ugroups.length, j = mv === 'up' ? i - 1 : mv === 'down' ? i + 1 : mv === 'top' ? 0 : mv === 'bottom' ? n - 1 : mv - 1;
    v.ugroups.splice(i, 1); v.ugroups.splice(Math.min(Math.max(j, 0), n - 1), 0, g);
  }
  if (set) g.signals = set;
  const has = new Set(g.signals);   // (Sets: a list of thousands, B-17)
  for (const f of add) if (!has.has(f)) { has.add(f); g.signals.push(f); }
  if (rm.length) { const out = new Set(rm); g.signals = g.signals.filter(f => !out.has(f)); }
  if (a.color !== undefined) g.color = cmdColor(a);
  if (to && to !== name && v.hiddenRows.delete('@' + name)) { v.hiddenRows.add('@' + to); v.rowsStale = true; }   // hidden under its new name
  if (to) g.name = to;
  v.setGroups();
  if (a.go) { v.held.names = false; v.renderNamesNow(); v.goGroup(g.name); }
  return { name: g.name, signals: g.signals.length, at: v.ugroups.indexOf(g) + 1 };
});
command('highlight', 'add? remove? set? clear?', 'signals and modules in front, each in its colour, the rest dimmed: add, remove, set (the ' +
  'list), clear', (v, a) => {
  let list = a.clear ? [] : [...v.picks.keys()];
  if (a.set !== undefined) list = a.set == null ? [] : pickRows(v, a.set, { groups: true });
  for (const r of a.add != null ? pickRows(v, a.add, { groups: true }) : []) if (!list.includes(r)) list.push(r);
  if (a.remove != null) { const rm = pickRows(v, a.remove, { groups: true }); list = list.filter(r => !rm.includes(r)); }
  v.picks = new Map(list.map((r, i) => [r, i % HL_N])); v.renderNames(); v.draw();
  return { highlighted: list.map(r => r.full) };
});
command('paint', 'signals? color? clear?', 'signals (a module: its signals) in a colour, trace, outline and name; color null: their own again; ' +
  'clear: every one', (v, a) => {
  if (a.signals == null && !a.clear) fail('paint: signals and a color, or clear');
  cmdColor(a);   // before anything is cleared (B-48)
  const rows = a.signals != null ? sigsOf(v, pickRows(v, a.signals, { groups: true })) : [];
  if (a.clear) v.painted.clear();
  for (const r of rows) if (a.color) v.painted.set(r.full, String(a.color)); else v.painted.delete(r.full);
  v.savePaint(); v.renderNames(); v.draw(); return { painted: rows.length };
});
command('select', 'signal? signals?', 'the selected signal (edge search, new bookmarks, a measured range counted on it; null: none), or ' +
  'several (the right button and Paint take them all)', (v, a) => {
  if (a.signals != null) { const rows = pickRows(v, a.signals).filter(r => v.shown(r) || !(v.onlyOn() || v.hiddenRows.size));   // the ones in the view
    v.select(rows[rows.length - 1] || null); v.selRun = new Set(rows); v.selAnchor = rows[0] || null; }
  else { const r = a.signal ? pickRows(v, a.signal, { one: true })[0] : null;
    if (r && !v.shown(r)) {   // out of the view: none selected (as the draw does), said (B-19)
      const note = `${r.full} is hidden (or left out by Only): not selected`; v.select(null); v.toast(note); return { select: null, note }; }
    v.select(r); }
  return { select: v.sel ? v.sel.full : null };
});
command('only', 'modules? on? clear? open? groups?', 'only these modules on the waves, with their submodules (the way to them as headers; the ' +
  'Modules panel\'s box): modules replaces the set and turns it on, [] keeps none, and opens the modules named with the ones above them (open ' +
  'false: the folding as it is); on false pauses it (every module), true resumes it; clear: every module; groups: your groups whole (true, the ' +
  'setting onlyGroups) or their signals by module (false); none given: the set as it is', (v, a) => {
  if (a.groups != null) v.setOnly({ groups: !!a.groups });
  if (a.clear) v.setOnly(null);
  else if (a.modules !== undefined) {
    if (a.modules == null) fail('modules: a list of modules (clear: every module again)');
    const ms = Array.isArray(a.modules) && !a.modules.length ? [] : pickRows(v, a.modules, { scopes: true }).map(g => g.path);
    v.setOnly({ modules: ms, on: a.on == null ? true : !!a.on, open: a.open === false || a.on === false ? null : ms });
  } else if (a.on != null) { if (!v.only) fail('only: no set to pause or resume (modules: […] first)'); v.setOnly({ on: !!a.on }); }
  return { only: v.onlyState(), groups: v.onlyGroups() };
});
const MOD_SETS = ['module', 'go', 'filter', 'signals', 'submodules', 'sort', 'pick', 'add'];   // what the panel open takes
command('modules', 'open? off? module? go? filter? signals? submodules? sort? pick? add? limit? offset?', 'the Modules panel (t), its tree and its ' +
  'signals pane: open true opens it, off true (or open false) closes it; module: the tree\'s focus on that module, the way to it opened (go: the ' +
  'waves go there too, as a click does); filter: the tree\'s filter; signals: the pane\'s filter; submodules: their signals too; sort: the ' +
  'pane\'s order (decl, name, width); pick: the pane\'s picked — names under the module, a * pattern, "all" (every one the filter leaves, past ' +
  'the 500 drawn), [] none; add: the picked into your group Picked (a name: that group of yours); each of these opens the panel; none given: ' +
  'the answer only -> {open, module, kind, own, all, filter, submodules, sort, only, tree: {modules, shown}, signals: {filter, total, rows: ' +
  '[[name under the module, width | "struct" | "union", mark?]]}, picked, next_offset?}; mark: the first of picked, hidden, out (left out by ' +
  'Only), missing, ≠ (a dump compared), lazy (not read yet). The panel is in the state ("modules"); the picked are not', async (v, a) => {
  pageArgs(a, 'modules');   // (checked whether the panel is open or not)
  if (!v.scopes().length) fail('no modules on these waves');
  const sets = MOD_SETS.filter(k => a[k] !== undefined), off = a.off === true || a.open === false;
  if (a.sort !== undefined && !SIG_SORTS.includes(a.sort)) fail(`sort: ${SIG_SORTS.join(', ')}, not ${JSON.stringify(a.sort)}`);
  if (off) { if (sets.length) fail(`modules: ${sets.join(', ')} are of the panel open (off closes it)`); v.modsSet(null); }
  else if (a.open || sets.length) {
    const gs = a.module != null ? pickRows(v, a.module, { scopes: true }) : null;
    if (gs && gs.length !== 1) fail(`module: one module, not ${gs.length} (${gs.slice(0, 4).map(g => g.path).join(', ')})`);
    const k = { open: true }, txt = (x, w) => cmdStr(x, w);
    if (a.filter !== undefined) k.filter = txt(a.filter, 'filter');
    if (a.signals !== undefined) k.signals = txt(a.signals, 'signals');
    if (a.submodules !== undefined) k.submodules = !!a.submodules;
    if (a.sort !== undefined) k.sort = a.sort;
    // a command that fails leaves the panel as it was (the file's twin writes nothing then)
    const before = v.modsKeep(); v.modsSet(k);
    const m = v.mods;
    try {
      // the module: in the tree as its filter leaves it (a filter given with it that hides it: an error; one there before: cleared)
      if (gs && !m.focusOn(gs[0], a.filter !== undefined)) fail(`module ${gs[0].path}: not in the tree under the filter "${m.q}"`);
      const { nd, all } = m.sigList();
      if (!nd && (a.pick !== undefined || a.go || a.add)) fail(`modules: no module in the tree (its filter "${m.q}" leaves none)`);
      if (a.pick !== undefined) {
        let got = new Set(all);
        if (a.pick !== 'all') {
          got = new Set();
          for (const p of prefixes(a.pick)) {
            const rx = p.includes('*') ? glob(p) : null;
            const hit = all.filter(r => { const n = scopeRel(v, nd, r); return rx ? rx.test(n) || rx.test(r.full) : n === p || r.full === p; });
            if (!hit.length) fail(`pick: no signal "${p}" in the list of ${nd.g.path}${m.sq.trim() ? ` (its filter "${m.sq}")` : ''}`);
            hit.forEach(r => got.add(r));
          }
        }
        m.ssel = got; m.sanchor = null; m.renderSigs();
      }
      if (a.add && !m.ssel.size) fail('add: nothing picked (pick first)');
      if (a.go) v.goScope(nd.g);
      if (a.add) { const r = await m.sigAct('sadd', typeof a.add === 'string' ? a.add : 'Picked'); if (r && r.error) fail(r.error); }
    } catch (e) { if (v.mods) v.mods.close(); v.modsSet(before.open ? before : null); throw e; }
  }
  return modsAnswer(v, a);
});
// what the Modules panel shows, for the command modules (closed: its modules' count and Only only)
function modsAnswer(v, a) {
  const m = v.mods, only = v.onlyState(), n = v.scopes().length;
  if (!m) return { open: false, modules: n, only };
  const { nd, all } = m.sigList(), H = v.hiddenRows;
  const [off, lim] = pageArgs(a, 'modules');
  const hid = r => H.has(v.hidKey(r)) || r.anc.some(id => H.has((v.M.groups[id] || {}).path));
  const mark = r => { const c = r.type === 'sig' ? v.cmpOf(r) : null;
    const k = m.ssel.has(r) ? 'picked' : hid(r) ? 'hidden' : !v.shown(r) ? 'out' : c && (c.missing || c.omitted) ? 'missing' : c && c.spans.length ? '≠' :
      r.lazy ? 'lazy' : null;
    return k ? [k] : []; };
  const ps = [...m.ssel].map(r => r.full);
  return { open: true, module: nd ? nd.g.path : null, kind: nd ? nd.g.kind || 'module' : null, own: nd ? nd.own : 0, all: nd ? nd.all : 0,
    filter: m.q, submodules: m.sub, sort: m.sort, only, tree: { modules: n, shown: m.rows.length },
    signals: { filter: m.sq, total: all.length, rows: all.slice(off, off + lim).map(r => [nd ? scopeRel(v, nd, r) : r.name,
      r.type === 'group' ? r.kind : r.width || 1, ...mark(r)]) }, ...(off + lim < all.length ? { next_offset: off + lim } : {}),
    picked: ps.slice(0, 200), ...(ps.length > 200 ? { picked_total: ps.length } : {}) };
}
command('fsm', 'mode? signals? fields? clear?', 'the state machines (signals with enum labels; the FSM panel): mode only — the waves ' +
  'keep these FSMs (the modules on the way as headers), add — they join the view as Hide, Only and the find\'s Mask leave it; signals: ' +
  'which ones (patterns; left out: the ones it has, none yet: every FSM, with fields the fields of structs too); clear: off; none given: ' +
  'the list', (v, a) => {
  if (a.mode != null && !FSM_MODES.includes(a.mode)) fail(`fsm: mode "${a.mode}" (only or add)`);
  if (a.clear) v.setFsm(null);
  else if (a.mode != null || a.signals != null) {
    const all = v.fsms(!!a.fields), is = new Set(all);
    const sigs = a.signals != null ? pickRows(v, a.signals).filter(r => is.has(r)) : a.fields || !v.fsm ? all : null;
    if (sigs && !sigs.length) fail('fsm: none of these signals has enum labels');
    v.setFsm({ mode: a.mode, signals: sigs && sigs.map(r => r.full) });
  }
  return { fsm: v.fsmState(), fsms: v.fsms(!!a.fields).map(r => r.full) };
});
// an FSM of the viewer by its path (or the first one a pattern names)
const fsmRow = (v, spec) => { const all = v.fsms(true), p = String(spec ?? ''), r = all.find(x => x.full === p) ||
  pickRows(v, spec).find(x => all.includes(x)); if (!r) fail(`no state machine "${p}" (a signal with enum labels)`); return r; };
command('fsm_stats', 'signal', 'an FSM on these waves: each state of its table with how many times it entered it, the time it held it (share: of ' +
  'the whole time) and its first entry; the states it never reaches (never); the values not in its table (invalid: x, z, a code without a ' +
  'label); its changes from one value to another, the most frequent first, with their count and first time', async (v, a) => {
  const r = fsmRow(v, a.signal); await v.needWhole([r], 'fsm_stats');   // a large dump read as it is needed: its changes first, whole
  const st = v.fsmStatsOf(r), span = v.M.t1 - v.M.t0;
  const one = s => ({ state: st.name(s.key), value: s.key, entries: s.entries.length, first: s.entries.length ? s.entries[0] : null, time: s.time,
    share: span > 0 ? Math.round(1e4 * s.time / span) / 1e4 : 0 });
  return { signal: r.full, states: st.states.map(one), never: st.unseen.map(k => st.name(k)), invalid: st.bad.map(one),
    changes: [...st.trans.values()].map(x => ({ from: st.name(x.from), to: st.name(x.to), count: x.times.length, first: x.times[0] }))
      .sort((x, y) => y.count - x.count) };
});
command('fsm_panel', 'signal? tab? off?', 'the FSM panel (T): open, with an FSM\'s details (signal: its path or a pattern) on a tab ' +
  '(states, changes or graph: the diagram); off: closed; none given: open, as it was', (v, a) => {   // FSM_TABS: fsm.js, after this file
  if (a.tab != null && !FSM_TABS.some(t => t[0] === a.tab)) fail(`fsm_panel: tab "${a.tab}" (${FSM_TABS.map(t => t[0]).join(', ')})`);
  if (a.off) v.fsmPanel(false);
  else {
    const r = a.signal != null ? fsmRow(v, a.signal) : null;
    if (!v.fsms().length) fail('fsm_panel: no state machines on these waves (no signal has enum labels)');
    v.fsmPanel(true); const p = v.fsmP;
    if (r && !p.mine.includes(r)) { p.all = p.el.querySelector('.fa').checked = true; if (r.fsmField) p.fields = p.el.querySelector('.ff').checked = true;
      p.build(); p.render(true); }   // an FSM the panel's list leaves out (not named *state*, a struct's field): the list of all
    if (r || a.tab != null) p.detail(r || p.det || p.mine[0] || null, a.tab ?? p.tab);
  }
  const p = v.fsmP; return { open: !!p, signal: p && p.det ? p.det.full : null, tab: p && p.det ? p.tab : null };
});
command('fsm_go', 'signal state? from? to? dir? first?', 'the cursor to the next (dir 1) or previous (-1) time an FSM enters a state (its ' +
  'label or value) or makes a change (from, to: labels or values); first: the first time; past the last it rounds to the first', async (v, a) => {
  const r = fsmRow(v, a.signal); await v.needWhole([r], 'fsm_go');
  if (a.state == null && (a.from == null || a.to == null)) fail('fsm_go: a state, or from and to');
  const t = v.fsmGo(r, a.state != null ? { state: String(a.state), first: !!a.first } : { from: String(a.from), to: String(a.to), first: !!a.first },
    a.dir < 0 ? -1 : 1);
  if (t == null) fail(`fsm_go: ${r.full} is never ${a.state != null ? a.state : `${a.from} → ${a.to}`} on these waves`);
  return { signal: r.full, t };
});
command('types', 'signals?', 'where the labels or fields of signals come from (the right button\'s Type…): the types file read for these waves ' +
  'and the path in it (typed), a width that does not fit (width), no entry (none), else the page\'s own; signals: patterns (none: the selected one, ' +
  'else every signal the types file was asked about); run: why the types may be of another run', (v, a) => {
  const rows = a.signals != null ? pickRows(v, a.signals) : v.sel ? [v.sel] : v.M.rows.filter(r => r.type === 'sig' && r.tr && v.opts.svWhy &&
    v.opts.svWhy.has(String(r.path || r.full)));
  return { types: rows.filter(r => r.type === 'sig').slice(0, 500).map(r => { const o = v.typesOf(r); delete o.run; return o; }),
    run: v.opts.svRun || [] };
});
command('hide', 'signals', 'signals, modules or your groups out of the view (a divider stays)', (v, a) => {
  v.hide(pickRows(v, a.signals, { groups: true }).filter(r => r.cls !== 'ugdiv'));
  return { hidden: v.hiddenRows.size }; });
command('show', 'signals?', 'hidden ones back (none given: every one)', (v, a) => {
  v.unhide(a.signals == null ? undefined : pickRows(v, a.signals, { groups: true }).map(r => v.hidKey(r))); return { hidden: v.hiddenRows.size };
});
for (const [name, on] of [['fold', true], ['unfold', false]]) {
  command(name, 'groups? all?', `modules (and your groups) ${on ? 'folded' : 'opened'}; all: every one`, (v, a) => {
    if (a.all) v.collapsed = on ? new Set(Object.keys(v.M.groups).map(Number)) : new Set();
    else {
      const gs = pickRows(v, a.groups, { groups: true }).filter(r => r.type === 'group');
      if (!gs.length) fail(`${name}: no module in ${JSON.stringify(a.groups)}`);
      gs.forEach(g => (on ? v.collapsed.add(g.id) : v.collapsed.delete(g.id)));
    }
    v.collapsed = new Set([...v.collapsed].sort((x, y) => x - y));   // in the model's order, as a state gives it back
    if (v.sel && v.sel.anc.some(id => v.collapsed.has(id))) v.sel = null;
    v.foldTouched = true; v.renderNames(); v.draw(); return { folded: v.collapsed.size };
  });
}
command('radix', 'signals radix', `the radix of buses: ${RADIX.join(' ')}, q8 / sq15 (fixed point); null: the page's`, (v, a) => {
  if (a.radix != null && !isRadix(a.radix)) fail(`radix: one of ${RADIX.join(' ')}, q<F> or sq<F> (fixed point), or null`);
  const rows = pickRows(v, a.signals);
  rows.forEach(r => v.setRadix(r, a.radix ?? null, true)); v.saveRows(); v.renderNames(); v.draw(); return { signals: rows.length };
});
command('analog', 'signals rows', 'buses drawn as a step plot that many rows high (true: 3, false: a bus again, null: as the page has it)', (v, a) => {
  const rows = pickRows(v, a.signals), n = a.rows === true ? 3 : a.rows;
  const bad = rows.filter(r => (r.width || 1) < 2 && r.kind !== 'real'); if (bad.length && n) fail(`not a bus: ${bad.map(r => r.full).join(', ')}`);
  if (n != null && n !== false && !(Number.isInteger(n) && n >= 0)) fail('rows: a number of rows, true, false or null');
  rows.forEach(r => v.setAnalog(r, n == null ? null : n || false, true)); v.saveRows(); v.renderNames(); v.draw(); return { signals: rows.length };
});
command('duplicate', 'signals bits? radix? rows? delete?', 'a signal again in a row under it, with a radix, an analog form and a colour of its own ("data#2" ' +
  'in every command); bits: [msb, lsb] or "7:4": a slice of the bus as that row, "PADDR[7:4]"; radix, rows: of the copy, as the commands of those names; ' +
  'delete: the copies named, or the copies of the signals named, gone', (v, a) => {
  if (a.radix != null && !isRadix(a.radix)) fail(`radix: one of ${RADIX.join(' ')}, q<F> or sq<F> (fixed point), or null`);
  const n = a.rows === true ? 3 : a.rows; if (n != null && n !== false && !(Number.isInteger(n) && n >= 0)) fail('rows: a number of rows, true, false or null');
  const rows = pickRows(v, a.signals);
  if (a.delete) { const gone = rows.flatMap(r => (r.dupOf ? [r] : v.dupsBy.get(r) || []));
    if (!gone.length) fail(`no copies of ${rows.map(r => r.full).join(', ')}`);
    const fs = gone.map(r => r.full); gone.forEach(r => v.dupDrop(r)); v.dupDone(); return { deleted: fs }; }
  const bad = rows.filter(r => r.bit != null); if (bad.length) fail(`a bit has no copy: ${bad.map(r => r.full).join(', ')}`);
  if (a.bits != null) {
    const sl = sliceOf(a.bits); if (!sl) fail(`bits: [msb, lsb] or "7:4", not ${JSON.stringify(a.bits)}`);
    for (const r of rows) { const why = v.sliceWhy(r, sl[0], sl[1]); if (why) fail(`${r.full}: ${why}`); }   // every row first: a refusal makes none
    const out = rows.map(r => v.dupSlice(r, sl[0], sl[1]));
    for (const d of out) { if (a.radix != null) v.setRadix(d, a.radix, true); if (n != null) v.setAnalog(d, n || false, true); }
    v.dupDone(); return { copies: out.map(d => d.full) };
  }
  const flat = rows.filter(r => (r.width || 1) < 2 && r.kind !== 'real'); if (flat.length && n) fail(`not a bus: ${flat.map(r => r.full).join(', ')}`);
  const out = rows.map(r => v.dupAdd(r));
  for (const d of out) { if (a.radix != null) v.setRadix(d, a.radix, true); if (n != null) v.setAnalog(d, n || false, true); }
  v.dupDone(); return { copies: out.map(d => d.full) };
});
command('bits', 'signals on?', 'buses shown bit by bit, a row per bit under each (the highest first, "data[3]"); on: false folds them', (v, a) => {
  if (a.on != null && typeof a.on !== 'boolean') fail('on: true or false');
  const rows = pickRows(v, a.signals), bad = rows.filter(r => !isVec(r)); if (bad.length) fail(`not a bus: ${bad.map(r => r.full).join(', ')}`);
  v.setBits(rows, a.on ?? true); return { signals: rows.length };
});
command('sort', 'dir ignore?', 'the order of the names: none, asc, desc; ignore: prefixes left out when comparing ("i_,o_"); another sort ' +
  'drops your order (order), orderDropped: the modules it had', (v, a) => {
  if (!SORTS.includes(a.dir)) fail(`dir: one of ${SORTS.join(' ')}`);
  const n = v.setSort(a.dir, a.ignore ?? undefined, { quiet: true }).orderDropped;
  return { sort: v.sort, ignore: v.sortIgnore, ...(n ? { orderDropped: n } : {}) };
});
// the row of the dump the command order names: as pickRows; two rows of one path (a signal and a module "sub", two "valid" of a
// WaveJSON group) told apart as your order does, "top.sub#2" the second
function ownPick(v, spec) {
  const at = (full, n) => v.M.rows.filter(r => r.type !== 'space' && r.full === full)[n - 1];
  let hit; try { hit = pickRows(v, spec, { groups: true }); } catch (e) {
    const m = /^(.*)#(\d+)$/.exec(spec), r = m && at(m[1], +m[2]); if (r) return r; throw e; }
  const fulls = [...new Set(hit.map(r => r.full))];
  if (fulls.length !== 1) fail(`one signal or module, not ${fulls.length} (${fulls.slice(0, 4).join(', ')})`);
  const same = v.M.rows.filter(r => r.type !== 'space' && r.full === fulls[0]);
  const kind = r => (r.type === 'group' ? 'a module' : 'a signal');
  if (same.length > 1) fail(`two rows "${fulls[0]}" (${same.map(kind).join(', ')}): the second is "${fulls[0]}#2"`);
  return hit[0];
}
command('order', 'signal? move? module? clear?', 'your order of the dump\'s rows (alt+↑ ↓ in the names; the state\'s "order"): signal (a signal or ' +
  'a module of the dump) moved among the rows of its module shown, up, down, top, bottom or a number (1: the first); module: true moves the ' +
  'module it is in; clear: true all of your order, or with signal its module\'s', (v, a) => {
  const mv = a.move;
  if (mv != null && !['up', 'down', 'top', 'bottom'].includes(mv) && !(Number.isInteger(mv) && mv >= 1)) {
    fail('move: up, down, top, bottom or a number (1: the first)'); }
  if (a.module != null && typeof a.module !== 'boolean') fail('module: true or false');
  if (a.clear != null && typeof a.clear !== 'boolean') fail('clear: true or false');
  const place = r => { const P = v.ownPlace(r), tag = ownKeys(v.M.rows).get(r).slice(r.name.length);   // a second row of its name: "#2"
    return { signal: r.full + tag, module: P.path, at: P.i + 1, of: P.n }; };
  let r = a.signal != null ? ownPick(v, String(a.signal)) : null;
  if (r && !v.ownRow(r)) fail(`${r.full}: a row of your groups, a copy or a bit has no place of its own in the dump (group … move for yours)`);
  if (r && a.module) { const p = r.anc.length && v.M.groups[r.anc[r.anc.length - 1]]; if (!p || !v.ownRow(p)) fail(`${r.full}: at the top, no module`); r = p; }
  if (a.clear) {
    if (mv != null) fail('clear or move, not both');
    const path = r ? v.ownPlace(r).path : null, was = Object.keys(v.order).length;
    v.order = path == null ? {} : Object.fromEntries(Object.entries(v.order).filter(([p]) => p !== path)); v.orderWas = null;
    v.rowsStale = true; v.allRows(); v.saveRows(); v.renderNames(); v.draw();
    return { cleared: was - Object.keys(v.order).length };
  }
  if (!r) fail('order: a signal (with move), or clear');
  if (mv == null) return place(r);
  const moved = v.moveOwn(mv === 'up' ? -1 : mv === 'down' ? 1 : mv === 'top' ? -Infinity : mv === 'bottom' ? Infinity : 0, false, r,
    { one: true, quiet: true, ...(Number.isInteger(mv) ? { at: mv } : {}) });
  return { ...place(r), moved: !!moved };
});
command('style', 'name', `the edge style: ${Object.keys(EDGES).join(' ')} (null: the settings')`, (v, a) => {
  if (a.name != null && !hasKey(EDGES, a.name)) fail(`name: one of ${Object.keys(EDGES).join(' ')}`);
  v.setStyle(a.name); return { style: v.S.style };
});
command('layout', 'scroll? height? tools? compact? bar? stripGroups? at? strip? stripAt? scrollbar?', 'where the rows scroll: window (in the viewer, ' +
  'height: "80vh", 600) or page (with the page, the bar sticking to the top); tools: fold or open (the bar\'s tools to its title line); compact: ' +
  'the bar\'s short form, auto (a bar narrower than 900 px), true or false; bar: its groups arranged, lines of their labels ([["find", "cursor"], ' +
  '["list"]]; null: the default order); stripGroups: the groups in the strip over the time axis (["find", "cursor"]; []: no strip; null: the ' +
  'default); at: groups placed in their line or the strip, {"marks": 0.5} (0 left .. 1 right, "left", "center", "right"; null: in the flow); ' +
  'strip, stripAt: 0.53\'s, the cursor and the edges in the strip or not, their place; scrollbar: the scroll bar at the foot of the waves ' +
  '(the setting scrollbar; null: the settings\')',
  (v, a) => {
  if (a.scroll != null && !['window', 'page'].includes(a.scroll)) fail('scroll: window or page');
  if (a.tools != null && !['fold', 'open'].includes(a.tools)) fail('tools: fold or open');
  if (a.compact != null && ![true, false, 'auto'].includes(a.compact)) fail('compact: auto, true or false');
  if (a.bar != null && !toolLines(a.bar)) fail('bar: lines of group labels, [["find", "cursor"], ["list"]], or null');
  if (a.strip != null && typeof a.strip !== 'boolean') fail('strip: true or false');
  if (a.scrollbar != null && typeof a.scrollbar !== 'boolean') fail('scrollbar: true, false or null');
  const placeOk = p => (typeof p === 'number' ? p >= 0 && p <= 1 : hasKey(STRIP_AT, String(p).toLowerCase()));
  if (a.stripAt != null && !placeOk(a.stripAt)) fail('stripAt: 0 .. 1, "left", "center" or "right"');
  if (a.stripGroups != null && !Array.isArray(a.stripGroups)) fail('stripGroups: a list of group labels, ["find", "cursor"], or null');
  if (a.at != null && (typeof a.at !== 'object' || Array.isArray(a.at) || Object.values(a.at).some(p => p != null && !placeOk(p)))) {
    fail('at: {"group": 0 .. 1, "left", "center", "right" or null}'); }
  const hOk = h => (typeof h === 'number' ? h > 0 : /^\s*[\d.]+\s*(px|vh|em|rem|%)?\s*$/.test(h));
  if (a.height != null && !hOk(a.height)) fail('height: 600 (px) or "80vh"');
  if (a.scroll != null || a.height != null) v.setScroll(a.scroll || 'window', a.height ?? undefined);
  if (a.tools != null) v.setTools(a.tools === 'fold');
  if (a.compact != null) v.setToolsCompact(a.compact, { only: true });
  if ('bar' in a) v.setToolLayout(a.bar ?? null, { only: true });   // (this viewer's: the browser's arrangement stays the user's)
  if ('stripGroups' in a) v.setStripGroups(a.stripGroups ?? null, { only: true });
  if (a.at != null) { const A = toolAts(v.S.toolAt);
    for (const [k, p] of Object.entries(a.at)) { const n = stripNames([k])[0]; if (!n) continue; if (p == null) delete A[n]; else A[n] = stripAt(p); }
    v.setToolAt(A, { only: true }); }
  if (a.strip != null) v.setCursorStrip(a.strip, { only: true });
  if (a.stripAt != null) v.setStripAt(a.stripAt, { only: true });
  if ('scrollbar' in a) v.setScrollbar(a.scrollbar);
  return { scroll: v.S.maxHeight != null && v.S.maxHeight !== '' ? 'window' : 'page', height: v.S.maxHeight || null, tools: v.S.toolsFolded ? 'fold' : 'open',
    compact: compactOf(v.S.toolsCompact), bar: toolLines(v.S.toolLayout), stripGroups: stripNames(v.S.stripGroups), at: toolAts(v.S.toolAt),
    strip: v.S.cursorStrip !== false, stripAt: toolAts(v.S.toolAt).cursor ?? stripAt(v.S.cursorStripAt), scrollbar: v.S.scrollbar !== false };
});
command('find', 'query case? word? regex? highlight? open? mask?', 'the find field: rows by a fuzzy query ("" ends it); its options as the bar\'s ' +
  'buttons',
  (v, a) => {
    for (const [k, own] of [['case', 'findCase'], ['word', 'findWord'], ['regex', 'findRegex']]) if (a[k] != null) { v[own] = !!a[k];
      v.root.querySelector(`button[data-act=${FIND_OPTS.find(o => o[1] === own)[0]}]`)?.setAttribute('aria-pressed', v[own]); }
    for (const [k, act] of [['highlight', 'fhl'], ['open', 'fopen'], ['mask', 'fmask']]) if (a[k] != null) { const own = FIND_VIEW[act][0];
      v[own] = !!a[k]; v.root.querySelector(`button[data-act=${act}]`)?.setAttribute('aria-pressed', v[own]); }
    if (v.qEl) v.qEl.value = String(a.query ?? '');
    v.find(String(a.query ?? '')); return { found: [...v.found.keys()].map(r => r.full || r.name).slice(0, 50), count: v.found.size };
  });
// the gaps command's values, each checked before anything changes (B-49; tools/viewedit.py gaps_ok): idle and keep as the menu takes them
const gapLenOk = (x, zero) => (typeof x === 'number' || typeof x === 'string') && (n => isFinite(n) && (zero ? n >= 0 : n > 0))(gapLen(x, 1));
// (keep [2, 4] as the setting takes it, B-24; a time on waves with no time refused, B-19)
const keepArg = k => typeof k === 'number' || typeof k === 'string' || (Array.isArray(k) && k.length === 2 && k.every(x => typeof x === 'number' ||
  typeof x === 'string'));
function gapsOk(a, timed = true) {
  for (const k of ['on', 'only', 'view', 'reset']) if (a[k] != null && typeof a[k] !== 'boolean') fail(`gaps: ${k}: true or false`);
  if (a.idle !== undefined && !gapLenOk(a.idle, false)) fail(`gaps: idle: clock cycles (more than 0) or a time ("100ns"), not ${JSON.stringify(a.idle)}`);
  if (a.keep !== undefined && !(keepArg(a.keep) && keepOk(a.keep)))
    fail(`gaps: keep: clock cycles or a time ("100ns"), or before:after ("2:4"), not ${JSON.stringify(a.keep)}`);
  for (const k of ['idle', 'keep']) if (!timed && a[k] !== undefined && gapTimed(a[k])) fail(`gaps: ${k}: these waves have no time: cycles (a number), ` +
    `not ${JSON.stringify(a[k])}`);
  if (a.count != null && !GAP_COUNTS.includes(a.count)) fail(`gaps: count: one of ${GAP_COUNTS.join(', ')}, not ${JSON.stringify(a.count)}`);
  for (const k of ['signals', 'aux']) if (a[k] != null && typeof a[k] !== 'string' && !(Array.isArray(a[k]) && a[k].every(s => typeof s === 'string')))
    fail(`gaps: ${k}: names or * patterns (a list, or a text with commas), not ${JSON.stringify(a[k])}`);
  if (a.clock != null && (typeof a.clock !== 'string' || a.clock.includes('*'))) {
    fail(`gaps: clock: a signal's name (no * pattern), not ${JSON.stringify(a.clock)}`); }
}
command('gaps', 'on? idle? keep? signals? clock? aux? only? count? view? reset?', 'the gaps of the picture and WaveDrom (the menu\'s Gaps): on, ' +
  'idle and keep (cycles or a time; keep "2:4": two before a change, four after), the signals they follow, the clock they count, ' +
  'aux (changes counted), only, count (clock edges off), view (on the waves too); reset. Expressions with gap (expr) have them on, ' +
  'gapBy says which; on or view false, or reset, takes it off them', (v, a) => {
  gapsOk(a, v.M.timed);
  v.flushHeld();   // the rows as they are now (an expression's row ƒ the gaps follow, made in this run)
  // a clock that is no 1-bit signal of the page: refused, nothing changed; the names that find no row: said (they were taken
  // without a word, the gaps by every row, review 2026-11-21 B-27)
  const all = [...v.M.rows, ...(v.rowsAll || v.allRows())];
  if (a.clock != null) { const c = gapRefs(all, [a.clock], false)[0];   // (a row of a large dump not read yet too)
    if (!c) fail(`gaps: clock: no signal ${JSON.stringify(a.clock)}`); if (c.width !== 1) fail(`gaps: clock: ${c.full} is not a 1-bit signal`); }
  const missing = ['signals', 'aux'].flatMap(k => (a[k] != null ? prefixes(a[k]) : []).filter(n => !gapRefs(all, [n], false).length));
  if (a.reset) v.setGaps(null);
  const map = { on: 'gaps', idle: 'gapIdle', keep: 'gapKeep', signals: 'gapSignals', clock: 'gapClock', aux: 'gapAux', only: 'gapOnly', count: 'gapCount',
    view: 'gapView' };
  const o = Object.fromEntries(Object.entries(map).filter(([k]) => a[k] !== undefined).map(([k, g]) => [g, a[k]]));
  if (Array.isArray(a.keep)) o.gapKeep = `${a.keep[0]}:${a.keep[1]}`;   // [2, 4]: kept as "2:4", as a file keeps it
  if (a.view === true && a.on === undefined) o.gaps = true;   // on the waves: the gaps on (as the menu's box; nothing was cut, B-25)
  if (a.on !== undefined || a.view !== undefined) delete v.local.gapWas;   // set by hand (gapOff: nothing to go back to)
  if (Object.keys(o).length) v.setGaps(o);
  v.flushHeld();
  const cut = v.gapParts(50);   // on the waves: what they leave
  return { gaps: v.gapOpt(), ...(cut ? { cut } : {}), ...(missing.length ? { missing } : {}) };
});
command('cycles', 'on? clock? zero? reset?', 'the clock cycles in a band under the time axis (the menu\'s Cycles): on, the clock counted (a ' +
  '1-bit signal), zero: the time of cycle 0 (the rising edge at or after it), null the first edge; reset: as the page sets them', (v, a) => {
  const o = {};   // every argument checked before anything changes
  if (a.on != null) o.cycles = !!a.on;
  if (a.clock !== undefined) { const r = a.clock == null ? null : pickRows(v, a.clock, { one: true })[0];
    if (r && r.width !== 1) fail(`clock: ${r.full} is not a 1-bit signal`); o.cycleClock = r ? r.full : null; }
  if (a.zero !== undefined) o.cycleZero = a.zero == null ? null : cmdTime(v, a.zero, 'zero');
  if (a.reset) v.setCycles(null);
  if (Object.keys(o).length) v.setCycles(o);
  const d = v.cycData(true);
  return { cycles: v.cycOpt(), clock: d ? d.clk.full : null, cycle: d ? cycAt(d.ups, d.iz, v.cursor) : null };
});
command('edge', 'dir? kind? value? signal?', 'the cursor to the next (dir 1) or previous (-1) edge of the selected signal (signal: that one, ' +
  `selected), kind: ${Object.keys(EDGE_KINDS).join(' ')}; value: the value to become`, async (v, a) => {
  if (a.kind != null && !hasKey(EDGE_KINDS, a.kind)) fail(`kind: one of ${Object.keys(EDGE_KINDS).join(' ')}`);
  if (a.signal) v.select(pickRows(v, a.signal, { one: true })[0]);
  if (v.sel) await v.need([v.sel]);
  const at = v.cursor; v.edge(a.dir === -1 || a.dir === '-1' ? -1 : 1, a.kind || (a.value != null ? 'value' : v.edgeKind), a.value ?? null);
  return { t: v.cursor, moved: v.cursor !== at };
});
command('reset', '', 'what Esc does: no search, highlight, selection, range or second cursor', v => { v.reset(); return {}; });
command('state', '', 'the viewer\'s state (what Save writes)', v => ({ state: v.state() }));
command('set_state', 'state', 'a state back (what Load… does); every key it has replaces this viewer\'s; one of another kind: an error, ' +
  'nothing applied', async (v, a) =>
  ({ missing: await v.setState(a.state) }));
const ROW_KINDS = ['signal', 'module', 'group', 'struct'], ROW_SORTS = ['view', 'name', 'width'];
command('rows', 'pattern? limit? offset? scope? own? kind? sort? view?', 'the signals, modules and your groups of the page in display order: ' +
  '[full path, width | "module" | "group" | "struct" | "union"], hidden, folded and left out by Only ones too; a dump compared: "≠" (it ' +
  'differs) or "missing" (not in it) third; a bus shown bit by bit (bits): its bits under it, [path[i], 1, "bit"]; pattern: a part of the ' +
  'path (any case) or a * pattern of it (the case kept); scope: a module\'s rows (own: its own, not its submodules\'); kind: signal, module, ' +
  'group or struct; sort: view (the order of the names), name, width (the widest first); view: each row\'s state last — "hidden", "out" ' +
  '(left out by Only), "folded" (under a folded module or group), none: in the view — and in_view (their count) -> {total, rows, in_view?, ' +
  'next_offset?}', (v, a) => {
  if (a.kind != null && !ROW_KINDS.includes(a.kind)) fail(`kind: ${ROW_KINDS.join(', ')}, not ${JSON.stringify(a.kind)}`);
  if (a.own != null && typeof a.own !== 'boolean') fail(`rows: own is true or false, not ${JSON.stringify(a.own)}`);   // (as a set's: M-10)
  if (a.sort != null && !ROW_SORTS.includes(a.sort)) fail(`sort: ${ROW_SORTS.join(', ')}, not ${JSON.stringify(a.sort)}`);
  const sc = a.scope != null ? pickRows(v, a.scope, { scopes: true }) : null;
  if (sc && sc.length !== 1) fail(`scope: one module, not ${sc.length} (${sc.slice(0, 4).map(g => g.path).join(', ')})`);
  const g = sc && sc[0], under = r => (a.own ? v.scopeOfRow(r) === g && r !== g : (r.orig || r).anc.includes(g.id));   // (a bit: its bus's)
  const rx = a.pattern ? (String(a.pattern).includes('*') ? glob(String(a.pattern)) : null) : null, low = String(a.pattern || '').toLowerCase();
  // what a row is: a word of the second column (a packed struct or union is no module: B-22)
  const what = r => (r.type !== 'group' ? 'signal' : r.user ? 'group' : isStruct(r) ? 'struct' : 'module');
  let all = v.allRows(true)   // the hidden ones too (a signal under a hidden module), where they would be
    .filter(r => (r.type === 'sig' && r.tr && !r.ug && !(r.bit != null && r.orig)) || (r.type === 'group' && r.full))   // a bit of your group's copy: its bus's
    .filter(r => !r.plug)   // a plugin's rows (a bus decoder's ports and channels, the rows ƒ) are no signals or modules of the page (M-06)
    .filter(r => !a.pattern || (rx ? rx.test(r.full) : r.full.toLowerCase().includes(low)))
    .filter(r => (!g || (!r.user && under(r))) && (a.kind == null || what(r) === a.kind));
  if (a.sort === 'name') { const C = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    all = all.slice().sort((x, y) => C.compare(x.full, y.full)); }
  else if (a.sort === 'width') all = all.slice().sort((x, y) => (y.type === 'sig' ? y.width || 1 : -1) - (x.type === 'sig' ? x.width || 1 : -1));
  const [off, n] = pageArgs(a, 'rows'), page = all.slice(off, off + n);   // whole (B-50)
  const mark = r => { const c = v.cmpOf(r); return !c ? [] : c.spans.length ? ['≠'] : c.missing || c.omitted ? ['missing'] : []; };
  const state = a.view ? r => { const s = v.rowWhere(r); return s === 'in' ? [] : [s]; } : () => [];
  return { total: all.length, rows: page.map(r => (r.bit != null ? [r.full, 1, 'bit', ...state(r)] :   // a bus's bits shown (bits; review 2026-11-05 B-20)
    [r.full, r.type === 'group' ? (r.user ? 'group' : isStruct(r) ? r.kind : 'module') : r.width || 1, ...mark(r), ...state(r)])),
    ...(a.view ? { in_view: all.filter(r => v.rowWhere(r) === 'in').length } : {}), ...(off + n < all.length ? { next_offset: off + n } : {}) };
});
const PICTURE_ROWS = 5000;   // a picture of 20 000 rows is 400 MB of text and 13 s
command('picture', 'format? from? to? rows?', 'the waves as a picture: png (base64), svg or wavedrom (WaveJSON); rows: screen (default), all, ' +
  'picked (highlighted) or signals (at most 5000 rows)', async (v, a) => {
  const f = a.format || 'png', o = {};
  if (a.from != null) o.from = cmdTime(v, a.from, 'from');
  if (a.to != null) o.to = cmdTime(v, a.to, 'to');
  const [ra, rb] = f === 'wavedrom' || !v.range ? [v.t0, v.t0 + v.span] : v.range, p = o.from ?? ra, q = o.to ?? rb;   // the ends the picture takes
  if (!(q > p)) fail(`picture: "to" ${v.when(q)} is not after "from" ${v.when(p)}`);
  if (a.rows === 'all' && v.rowsL.length > PICTURE_ROWS) fail(`${v.rowsL.length} rows: at most ${PICTURE_ROWS} in a picture: give rows or a pattern`);
  if (a.rows != null) o.rows = ['screen', 'all', 'picked'].includes(a.rows) ? (a.rows === 'screen' ? undefined : a.rows) : sigsOf(v, pickRows(v, a.rows,
    { groups: true })).map(r => v.rowsL.find(x => x === r) || r).filter(r => v.shown(r));   // the ones in the view (Hide, Only)
  if (Array.isArray(o.rows) && o.rows.length > PICTURE_ROWS) fail(`${o.rows.length} rows: at most ${PICTURE_ROWS} in a picture: give fewer`);
  // the gaps keep only their signals ("only them") and Only or Hide leave every one of them out: a picture of no signal, said (B-21)
  if (o.rows === undefined) { const x = v.exportRows(); if (Array.isArray(x) && !x.length) fail('picture: the gaps keep only their signals (gaps ' +
    'only) and Only or Hide leave them out of the view: no signal to draw (rows: "all", or the gaps\' only off)'); }
  await v.need(Array.isArray(o.rows) ? o.rows : o.rows === 'all' ? v.allRows(false, true) : o.rows === 'picked' ? [...v.picks.keys()] : v.vis);   // read
  if (f === 'wavedrom') {   // a large dump: the rows exact over the time first, else refused (review 2026-11-13 B-04)
    try { await v.wdExact(p, q, Array.isArray(o.rows) ? o.rows : null); } catch (e) { v.picHold = null; fail(e.message); }
    let wavedrom; try { wavedrom = v.toWaveDrom(o.from, o.to, Array.isArray(o.rows) ? o.rows : null); } finally { v.picHold = null; }   // cut: the first cycles
    return v.wdCut ? { wavedrom, cut: { cycles: v.wdCut.cells, to: v.wdCut.to } } : { wavedrom }; }
  if (f === 'svg') return { svg: v.toSVG(o) };
  if (f !== 'png') fail('format: png, svg or wavedrom');
  const bl = await v.toPNG(o, 1), buf = new Uint8Array(await bl.arrayBuffer());
  let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return { png: btoa(bin), bytes: buf.length };
});

/* ---------------- your groups and markers, the batch ---------------- */
Object.assign(WaveView.prototype, {
  // the commands (see CMDS): one or a list -> a Promise of their results, in order
  async run(ops) {
    const list = Array.isArray(ops) ? ops : [ops], out = [], own = !this.held;
    if (own) this.held = {};
    try {
      for (const o of list) {
        const c = o && typeof o === 'object' && hasKey(CMDS, o.op) && CMDS[o.op];
        try {
          if (!c) fail(o && o.op ? `no command "${o.op}"; the commands: ${Object.keys(CMDS).join(' ')}` : 'a command is {op: name, …arguments}');
          const bad = Object.keys(o).filter(k => k !== 'op' && !c.keys.includes(k));
          if (bad.length) fail(`${o.op} takes ${c.args || 'no arguments'}, not ${bad.join(', ')}`);
          if (LAY_CMDS.has(o.op)) this.flushHeld();   // a picture after a hide in the same run: without that row
          out.push(Object.assign({ op: o.op }, await c.run(this, o)));
        } catch (e) { out.push({ op: o && o.op, error: e.message }); }
      }
    } finally {
      if (own) { const h = this.held; this.held = null; if (h.names) this.renderNames(); if (h.notes) this.renderNotes(); if (h.draw || h.names) this.draw(); }
    }
    this.root.dispatchEvent(new CustomEvent('wavelens:edit', { detail: { ops: list, results: out } }));
    if (own && !list.every(o => o && READ_CMDS.has(o.op))) this.undoTick();   // a batch that changes something (yours, a script's, an agent's) is one step
    return out;
  },
  // undo / redo: snapshots of what is edits (UNDO_KEYS, KEPT_CFG) and the highlight with its colours — not the cursor, the
  // window, the selection, the search or the plugins' parts — taken when it changed: after a batch of commands, once the
  // pointer is up (a drag is one step), a key that is not typing, a field changed (a text: when it is left), a load
  undoPart() {
    const groups = this.groupList().map((g, i) => Object.assign(g, { uid: this.ugroups[i].uid || (this.ugroups[i].uid = ++XID) }));   // a group over a rename
    return JSON.stringify({ bookmarks: this.bookmarks(), arrows: this.arrowList(), markers: this.markList(), spans: this.spanList(), groups,
      paint: Object.fromEntries(this.painted), radix: Object.fromEntries(this.radixes), analog: Object.fromEntries(this.analogs), hidden: [...this.hiddenRows],
      order: ownOrder(this.order), dups: [...this.dups.keys()], deltas: this.deltas, bits: [...this.bitsOpen], only: this.onlyState(), fsm: this.fsmState(),
      onlyGrp: this.onlyGrp ?? null,   // the panel's "Your groups whole" with no Only set too (onlyState is null then)
      config: Object.assign({ style: this.S.style, maxHeight: this.S.maxHeight ?? null, toolsFolded: !!this.S.toolsFolded,
        toolsHidden: toolNames(this.S.toolsHidden), toolsCompact: compactOf(this.S.toolsCompact), toolLayout: toolLines(this.S.toolLayout), sort: this.sort,
        sortIgnore: [...this.sortIgnore], stripGroups: stripNames(this.S.stripGroups), toolAt: toolAts(this.S.toolAt),
        cursorStrip: this.S.cursorStrip !== false, compareMask: this.cmpMask !== false, scrollbar: this.S.scrollbar !== false },
        this.gapOpt(true), this.cycOpt()),
      hl: this.hlOrder().map(r => [r.full, this.picks.get(r)]), ext: this.undoExt() });
  },
  // the plugins' parts that undo takes back: an extraState with undo (true: its state; a function: what of it, for its set)
  undoExt() {
    const out = {};
    for (const x of this.extraState) if (x.undo) { try { out[x.key] = typeof x.undo === 'function' ? x.undo() : x.get(); } catch (e) { /* not now */ } }
    return out;
  },
  undoTick(base = false) {
    if (!base && (this.undoCur == null || this.undoing || this.held || PTR.down)) return;   // no history yet, or a step not done
    const p = this.undoPart();
    if (base) { this.undoCur = p; this.undoS = []; this.redoS = []; this.undoShow(); return; }
    if (p === this.undoCur) return;
    this.undoS.push(this.undoCur); if (this.undoS.length > UNDO_N) this.undoS.shift();
    this.redoS = []; this.undoCur = p; this.undoShow();
  },
  // the history of the viewer before (⟳, a new dump over the view, the sources read again): it goes on; the base is what the kept
  // state gave (review 2026-11-22 B-14: ctrl+Z took back the Only and the highlight that ⟳ itself restored)
  undoTake(old) {
    if (old && Array.isArray(old.undoS)) { this.undoS = [...old.undoS]; this.redoS = [...(old.redoS || [])]; }
    this.undoCur = this.undoPart(); this.undoShow();
    return this;
  },
  async undo(dir = -1) {   // -1: undo, 1: redo -> what changed back ('' nothing done)
    if (this.undoCur == null || this.undoing) return '';
    this.closeMenu();   // a menu open: its items hold the numbers of before (a marker, a span: the wrong one) (M-02)
    if (this.held || PTR.down) { this.toast('a change is not done yet: undo after it'); return ''; }   // a batch waiting, a drag
    this.undoTick();
    const from = dir < 0 ? this.undoS : this.redoS, to = dir < 0 ? this.redoS : this.undoS;
    if (!from.length) { this.toast(dir < 0 ? 'nothing to undo' : 'nothing to redo'); return ''; }
    const p = from.pop(), cur = this.undoCur;
    to.push(cur); this.undoing = true;
    let what;
    try { what = await this.undoApply(JSON.parse(p), JSON.parse(cur)); } finally { this.undoing = false; }
    this.undoCur = this.undoPart(); this.undoShow();
    const text = what.join(', ') || 'the view'; this.toast(`${dir < 0 ? 'undone' : 'redone'}: ${text}`); return text;
  },
  // a snapshot A back over the current one B: only what differs (the rest is not touched); the highlight with its colours;
  // the place in the find's matches kept -> what changed
  async undoApply(A, B) {
    const diff = (a, b) => JSON.stringify(a) !== JSON.stringify(b), st = { wavelens: 'state', version: STATE_VERSION, config: {} };
    for (const k of UNDO_KEYS) if (diff(A[k], B[k])) st[k] = A[k];
    if ('bookmarks' in st || 'arrows' in st) { st.bookmarks = A.bookmarks; st.arrows = A.arrows; }   // setState takes the two together
    for (const k of Object.keys(A.config)) if (diff(A.config[k], B.config[k])) st.config[k] = A.config[k];
    const ext = Object.keys(A.ext || {}).filter(k => diff(A.ext[k], (B.ext || {})[k]));
    for (const k of ext) st[k] = A.ext[k];
    const hl = diff(A.hl, B.hl), fi = this.fi, fiRow = this.fiRow;
    if (hl) st.config.highlight = A.hl.map(([f]) => f);
    await this.setState(st);
    const grp = diff(A.onlyGrp ?? null, B.onlyGrp ?? null);
    if (grp) { this.onlyGrp = A.onlyGrp ?? undefined; if (this.only) this.setOnly({}); else { this.onlyShow(); this.settingsChanged(); } }
    if (hl) { const at = new Map(A.hl); this.picks = new Map([...this.picks.keys()].map(r => [r, at.get(r.full) ?? this.picks.get(r)]));
      this.renderNames(); this.draw(); }   // the highlight's colours worked out again
    if (fiRow && this.found.has(fiRow)) { this.fi = fi; this.fiRow = fiRow; }
    return [...new Set([...UNDO_KEYS.filter(k => k in st), ...(grp ? ['only'] : []), ...ext.map(k => ({ exprs: 'expressions', sva: 'assertions' })[k] || k),
      ...Object.keys(st.config).map(k => (GAP_KEYS.includes(k) ? 'gaps' : CYC_KEYS.includes(k) ? 'cycles' : k))])];
  },
  undoShow() { for (const [act, s] of [['undo', this.undoS], ['redo', this.redoS]]) { const b = this.root.querySelector(`button[data-act=${act}]`);
    if (b) b.disabled = !(s && s.length); } },
  // the order of your groups' rows (alt+↑ / alt+↓, a drag in the names): one batch of group commands, one step to undo, said
  // in the toast. rows: signals of your groups (a run: as one block, in the group's order) or a group's header; to: the row
  // dropped on — a signal of a group of yours (before it; after: after it), a group's header (signals: at the end of that
  // group; a header: before / after it). Onto a row that moves itself: nothing
  async moveRows(rows, to, after = false) {
    const T = to && (to.user ? to : to.ug), ug = n => this.ugroups.find(g => g.name === n);
    if (!T) { this.toast('drop onto one of your groups (the right button: Groups ▸)'); return false; }
    if (rows[0] && rows[0].type === 'group') {   // a group among your groups
      const G = rows[0]; if (!G.user || G.name === T.name) return false;
      const rest = this.ugroups.filter(g => g.name !== G.name), k = rest.findIndex(g => g.name === T.name) + (after ? 1 : 0);
      if (this.ugroups.indexOf(ug(G.name)) === k) return false;
      await this.run({ op: 'group', name: G.name, move: k + 1 });
      this.toast(`${G.name}: group ${k + 1} of ${this.ugroups.length}`); return true;
    }
    const sigs = rows.filter(r => r.type === 'sig' && r.tr && r.ug), fulls = [...new Set(sigs.map(r => r.orig.full))]; if (!fulls.length) return false;
    if (!to.user && sigs.includes(to)) return false;   // onto itself
    const list = ug(T.name).signals.filter(f => !fulls.includes(f));
    const at = to.user ? -1 : list.indexOf(to.orig.full);
    list.splice(at < 0 ? list.length : at + (after ? 1 : 0), 0, ...fulls);
    // from each other group: the rows picked in it (a signal also in a group not picked stays there)
    const from = [...new Set(sigs.filter(r => r.ug.name !== T.name).map(r => r.ug.name))];
    const ops = from.map(n => ({ op: 'group', name: n, remove: sigs.filter(r => r.ug.name === n).map(r => r.orig.full) }))
      .concat([{ op: 'group', name: T.name, signals: list }]);
    if (JSON.stringify(list) === JSON.stringify(ug(T.name).signals) && !from.length) return false;
    await this.run(ops);
    const s = this.ugRows().find(r => r.ug && r.ug.name === T.name && r.orig.full === fulls[0]); if (s) this.select(s);
    this.toast(`${fulls.length === 1 ? sigs[0].orig.name : fulls.length + ' signals'} → ${T.name}, ${list.indexOf(fulls[0]) + 1} of ${list.length}`);
    return true;
  },
  // alt+↑ / alt+↓: the selected signal (a selected run in the same group: as one block) one place up / down in its group;
  // with shift its group among yours. row: the row of the names with the focus (a group's header: that group moves).
  // dir ±Infinity (the menu's To the top / bottom): first / last
  async moveKey(dir, whole = false, row = null) {
    if (row && row.user) { const g = this.ugroups.find(x => x.name === row.name), i = this.ugroups.indexOf(g), n = this.ugroups.length;
      const j = Math.min(Math.max(i + dir, 0), n - 1); if (!g || j === i) return false;
      await this.run({ op: 'group', name: g.name, move: dir === -1 ? 'up' : dir === 1 ? 'down' : dir < 0 ? 'top' : 'bottom' });
      this.toast(`${g.name}: group ${j + 1} of ${n}`); return true; }
    const s = row && row.ug ? row : row || this.sel;
    if (!s) { this.toast('alt+↑ / alt+↓ move the selected signal (shift: its module) one place up / down'); return false; }
    if (!s.ug) return this.moveOwn(dir, whole, s);   // a row of the dump: your order of its module
    if (whole) return this.moveKey(dir, false, s.ug);
    const g = this.ugroups.find(x => x.name === s.ug.name), run = this.selRun.size > 1 && this.selRun.has(s) ? [...this.selRun].filter(r => r.ug === s.ug) :
      [s];
    const block = g.signals.filter(f => run.some(r => r.orig.full === f)), i0 = g.signals.indexOf(block[0]), rest = g.signals.filter(f => !block.includes(f));
    const pos = Math.min(Math.max(i0 + dir, 0), rest.length); rest.splice(pos, 0, ...block);
    if (JSON.stringify(rest) === JSON.stringify(g.signals)) return false;
    await this.run({ op: 'group', name: g.name, signals: rest });
    this.toast(`${block.length === 1 ? s.orig.name : block.length + ' signals'}: ${pos + 1} of ${rest.length} in ${g.name}`); return true;
  },
  // your order of the dump's rows (alt+↑ / alt+↓ on a signal or a module, alt+shift: its module; the menu's Move up / down):
  // the row (a selected run of its siblings: as one block) past the next sibling shown, in its run between spacers; the
  // state's "order" keeps its module's rows in that order (the sort drops it). -> {i, n} its place (no dir), else moved or not
  ownPlace(r, blk = [r]) {
    const M = this.M, pid = r.anc.length ? r.anc[r.anc.length - 1] : null;
    const sib = orderRows(M.rows, this.sort, this.sortIgnore, this.S.groupOrder, this.order)
      .filter(x => (x.anc.length ? x.anc[x.anc.length - 1] : null) === pid);
    let a = sib.indexOf(r), b = a; if (a < 0) return null;
    while (a > 0 && sib[a - 1].type !== 'space') a--;
    while (b < sib.length - 1 && sib[b + 1].type !== 'space') b++;
    const run = sib.slice(a, b + 1), shown = new Set(this.rowsAll || run), rest = run.filter(x => !blk.includes(x));
    const pos = rest.filter(x => run.indexOf(x) < run.indexOf(blk[0])).length;
    return { sib, a, b, run, rest, pos, shown, path: pid == null ? '' : M.groups[pid].path, i: rest.filter((x, k) => k < pos && shown.has(x)).length,
      n: rest.filter(x => shown.has(x)).length + 1 };
  },
  ownRow(r) { return r && (r.type === 'sig' || r.type === 'group') && !r.ug && !r.user && !r.dupOf && r.bit == null && this.M.rows.includes(r); },
  // o: {one: true} the row alone (not the selected run it is in), {at: n} to the n-th place of its run (1: the first; the command
  // order), {quiet: true} no toast
  moveOwn(dir, whole = false, r = this.sel, o = {}) {
    const say = m => { if (!o.quiet) this.toast(m); return false; };
    if (!this.ownRow(r)) return say('this row has no place of its own to move to (a copy, a bit, a plugin\'s row)');
    if (whole) { const p = r.anc.length && this.M.groups[r.anc[r.anc.length - 1]];
      if (!p || !this.ownRow(p)) return say('at the top: no module to move'); return this.moveOwn(dir, false, p, o); }
    const blk0 = !o.one && r.type === 'sig' && this.selRun.size > 1 && this.selRun.has(r) ? [...this.selRun] : [r];
    const P0 = this.ownPlace(r), blk = P0.run.filter(x => blk0.includes(x)), P = this.ownPlace(r, blk), rest = P.rest;
    let pos = P.pos;
    if (o.at != null) { let k = 0, j = 0; while (j < rest.length && k < o.at - 1) { if (P.shown.has(rest[j])) k++; j++; } pos = j; }
    else if (dir === -Infinity) pos = 0;
    else if (dir === Infinity) pos = rest.length;
    else if (dir < 0) { let k = pos - 1; while (k >= 0 && !P.shown.has(rest[k])) k--; if (k < 0) return false; pos = k; }
    else { let k = pos; while (k < rest.length && !P.shown.has(rest[k])) k++; if (k >= rest.length) return false; pos = k + 1; }
    if (pos === P.pos) return false;
    rest.splice(pos, 0, ...blk);
    const K = ownKeys(this.M.rows), list = P.sib.slice(0, P.a).concat(rest, P.sib.slice(P.b + 1)).filter(x => x.type !== 'space').map(x => K.get(x));
    this.order = Object.assign({}, this.order, { [P.path]: list }); this.orderWas = null;   // (a sort's dropped order: this one now)
    this.allRows(); this.saveRows(); this.renderNames(); this.draw();
    const Q = this.ownPlace(r, blk);
    if (!o.quiet) this.toast(`${blk.length === 1 ? r.name : blk.length + ' rows'}: ${Q.i + 1} of ${Q.n} in ${P.path || 'the top'}`); return true;
  },
  // a drag in the names: the rows of your groups (a signal, a run of selected ones, a group's header) to another place in
  // them or another group of yours; a line where they go; 6 px before it starts (a click stays a click); the pointer
  // captured (let go anywhere), the place found again where it is let go (the names may have scrolled)
  namesDrag() {
    const el = this.namesEl; let d = null;
    const clear = () => el.querySelectorAll('.row.drop-b, .row.drop-a').forEach(x => x.classList.remove('drop-b', 'drop-a'));
    const rowEl = r => { const i = this.vis.indexOf(r); return i < 0 ? null : el.querySelector(`.row[data-r="${i}"]`); };
    const lastOf = T => [...this.vis].reverse().find(r => r === T || r.ug === T);   // the last row of a group drawn (its header when folded)
    // where it goes at (x, y): {to, after, line: [row element, 'drop-b' | 'drop-a']} or null
    const place = (x, y, dr) => {
      const k = document.elementFromPoint(x, y)?.closest('.names .row[data-r]'), r = k && el.contains(k) && this.vis[+k.dataset.r];
      const T = r && (r.user ? r : r.ug); if (!T) return null;
      const b = k.getBoundingClientRect(), low = y > b.top + b.height / 2;
      if (dr.user) { const aft = r.user ? low : true; return { to: T, after: aft, line: aft ? [rowEl(lastOf(T)), 'drop-a'] : [rowEl(T), 'drop-b'] }; }
      if (r.user) return { to: T, after: false, line: [rowEl(lastOf(T)), 'drop-a'] };   // a signal onto a header: at the end of that group
      return { to: r, after: low, line: [k, low ? 'drop-a' : 'drop-b'] };
    };
    const end = (e, drop) => {
      if (!d) return; const x = d; d = null; clear(); el.classList.remove('wv-drag');
      try { if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId); } catch (err) { /* gone */ }
      if (!x.on || !drop) return;
      el.addEventListener('click', ev => ev.stopPropagation(), { capture: true, once: true });   // the drop is not a click on a name
      const p = place(e.clientX, e.clientY, x.r), rows = x.r.user ? [x.r] : this.selRun.size > 1 && this.selRun.has(x.r) ? [...this.selRun] : [x.r];
      if (p) this.moveRows(rows, p.to, p.after); else this.toast('drop onto one of your groups (the right button: Groups ▸)');
    };
    el.addEventListener('pointerdown', e => {
      const k = e.button === 0 && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && !e.target.closest('.mk') && e.target.closest('.row[data-r]');
      const r = k && this.vis[+k.dataset.r]; d = r && (r.user || r.ug) ? { r, y: e.clientY, on: false, id: e.pointerId } : null;   // other names: text
    });
    el.addEventListener('pointermove', e => {
      if (!d || e.pointerId !== d.id) return;
      if (!(e.buttons & 1)) { end(e, false); return; }   // the button went up where nobody heard it
      if (!d.on && Math.abs(e.clientY - d.y) < 6) return;
      if (!d.on) { d.on = true; el.classList.add('wv-drag'); try { el.setPointerCapture(e.pointerId); } catch (err) { /* no capture */ } }
      getSelection()?.removeAllRanges(); clear();
      const p = place(e.clientX, e.clientY, d.r); if (p && p.line[0]) p.line[0].classList.add(p.line[1]);
    });
    el.addEventListener('pointerup', e => end(e, true)); el.addEventListener('pointercancel', e => end(e, false));
    el.addEventListener('lostpointercapture', e => { if (d && d.on) end(e, false); });
  },
  // your markers (the marker command, the menu's Marker here, the Markers list) over the page's own: drawn, kept in this browser
  setMarks() { this.markers = this.pageMarks.concat(this.umarks); this.saveBookmarks(); this.renderNotes(); this.draw(); this.shareMarks(); return this; },
  // sharedMarkers: your markers (and the Δ shown) are the same in every viewer of the page of the same dump (a page of a view per test)
  shareMarks() {
    const w = this.M.src && this.M.src.meta && this.M.src.meta.waves; if (!this.S.sharedMarkers || SHARE.on || !w) return;
    SHARE.on = true;
    try {
      const ms = this.markList();
      for (const v of VIEWS) if (v !== this && v.root.isConnected && v.S.sharedMarkers && v.M.src && v.M.src.meta && v.M.src.meta.waves === w) {
        v.umarks = markNorm(ms); if (v.deltas !== this.deltas) { v.deltas = this.deltas; v.saveRows(); } v.setMarks(); }
    } finally { SHARE.on = false; }
  },
  // your groups: a folder per group at the top of the names, its signals (the model's rows under them, live: radix,
  // values) in your order; the same objects while the group stays (its folding, a highlight)
  // your groups changed: their rows again (a compare's marks on the new ones), kept, drawn
  setGroups() { this.ugMemo = null; this.allRows(); this.onlyFix(); this.saveRows(); if (this.cmp) this.cmpMarks(); this.renderNames(); this.draw();
    return this; },
  ugRows() {
    if (this.ugMemo) return this.ugMemo;
    const by = new Map(this.sigPool().filter(r => r.type === 'sig' && r.tr).map(r => [r.full, r])), cache = this.ugCache = this.ugCache || new Map(), out = [];
    for (const g of this.ugroups) {
      let c = cache.get(g);
      if (!c) { c = { row: { type: 'group', id: ++XID, user: true }, kids: new Map() }; cache.set(g, c); }
      const gr = c.row, kids = g.signals.map(f => by.get(f) || (/\[\d+\]$/.test(f) ? this.sigByPath(f) : null)).filter(Boolean);   // a bit of a bus too
      Object.assign(gr, { name: g.name, path: '@' + g.name, full: '@' + g.name, title: g.divider ? 'a divider of your groups' :
        `your group: ${kids.length} signal${kids.length === 1 ? '' : 's'}` });
      if (g.divider) gr.cls = 'ugdiv'; else delete gr.cls;
      if (g.color) gr.stroke = g.color; else delete gr.stroke;
      out.push(gr);
      for (const s of kids) {
        let k = c.kids.get(s);
        if (!k) { k = Object.create(s); k.orig = s; k.same = true; k.ug = gr; c.kids.set(s, k); }   // reads through to the signal
        k.anc = [gr.id]; k.depth = 1;
        if (g.color) k.stroke = g.color; else delete k.stroke;
        out.push(k);
      }
    }
    for (const g of cache.keys()) if (!this.ugroups.includes(g)) cache.delete(g);
    return (this.ugMemo = out);
  },
  // the right button's "Add to a group": a group by its name (made when missing) gets these signals
  toGroup(name, rows) { return this.run({ op: 'group', name, add: rows.map(r => (r.orig || r).full) }).then(r => {
    if (r && r[0] && r[0].error) this.toast(r[0].error); return r; }); },   // (not taken: said, M-07)
});

/* ---------------- the edits a page carries (tools/viewedit.py; wavemcp.py view_edit on a page that is not live) ---------------- */
// <script type="application/json" id="wavelens-edits">{"views": {"<key>": {"rev": "…", "state": {…}}}}</script>: per viewer
// (its key: the data-wave name under WAVES, else its id or title) a state of the keys the edits touched ("folds": the
// groups they folded or opened). What this browser keeps of a viewer (bookmarks, arrows, markers, groups, colours,
// radix, hidden rows, the edge style, the gaps) a revision replaces once: the browser keeps the revision it applied
// (wavelens.edits:<page>), so what you change here afterwards stays until a newer one (Save keeps yours in a file). The
// rest (cursor, window, highlight, selection, folding, order, search), which a page opened again starts from anyway,
// is applied every time, as the page's own settings are.
const SHARE = { on: false };   // markers being shared (shareMarks): the others do not share them back
const KEPT = ['dups', 'deltas', 'bookmarks', 'arrows', 'markers', 'spans', 'groups', 'paint', 'radix', 'analog', 'hidden', 'bits', 'order'];
const KEPT_CFG = ['style', 'maxHeight', 'toolsFolded', 'toolsHidden', 'toolsCompact', 'toolLayout', 'stripGroups', 'toolAt', 'cursorStrip',
  'cursorStripAt', 'scrollbar', ...GAP_KEYS, ...CYC_KEYS];
// what undo takes back: the above and Only (not kept in this browser: a page opened again applies a revision's Only anew)
const UNDO_KEYS = [...KEPT, 'only', 'fsm'];
const UNDO_N = 100;   // the steps undo keeps
// a click, a key or a field changed anywhere: the viewers' edits looked at once it is done (one look per burst of events);
// not while a button is down (a drag ends as one step) or a key types in a text field (it ends when the field is left).
// A button's release can go unheard (the browser's own menu, a drag that leaves the window, a tab left): a context menu,
// a native drag, the window losing the focus or hidden, a move with no button down end it too
const PTR = { down: false };
let undoT = 0;
const undoLater = e => {
  if (e.type === 'pointerdown') { PTR.down = true; return; }
  if (e.type === 'pointermove' && (!PTR.down || e.buttons)) return;
  if (e.type !== 'keyup' && e.type !== 'change') PTR.down = false;
  const typing = 'input:not([type=checkbox]):not([type=radio]), textarea, [contenteditable]';
  if (e.type === 'keyup' && e.target && e.target.closest && e.target.closest(typing)) return;
  if (!undoT) undoT = setTimeout(() => { undoT = 0; VIEWS.forEach(v => { if (v.root.isConnected) v.undoTick(); }); }, 0);
};
// ctrl+Z, ctrl+shift+Z / ctrl+Y (not cmd+Y: Chrome's history on a Mac) in the viewer of the focus, else the one used last;
// the letter by the key, or by its place when the layout's letter is not a latin one (ctrl+Я); a text field keeps its own
function undoKey(e) {
  if (e.defaultPrevented || e.altKey || !(e.ctrlKey || e.metaKey)) return;
  const k = /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : e.code === 'KeyZ' ? 'z' : e.code === 'KeyY' ? 'y' : '';
  if (!(k === 'z' || (k === 'y' && e.ctrlKey && !e.metaKey))) return;
  const t = e.target && e.target.closest ? e.target : null;
  if (t && t.closest('input:not([type=checkbox]):not([type=radio]):not([type=button]), textarea, select, [contenteditable]')) return;
  const root = t && t.closest('.wv'), v = (root && root.waveView) || ACTIVE.view; if (!v || keyLeft(v.S, e)) return;
  e.preventDefault(); v.undo(k === 'y' || e.shiftKey ? 1 : -1);
}
if (typeof document !== 'undefined') {
  for (const ev of ['pointerdown', 'pointerup', 'pointercancel', 'pointermove', 'contextmenu', 'dragstart', 'visibilitychange', 'keyup', 'change']) {
    document.addEventListener(ev, undoLater, true); }
  window.addEventListener('blur', undoLater);
  document.addEventListener('keydown', undoKey);
}
// a state with a revision's delta applied (tools/wavepage.py state_delta): {key: {"=": value} | {"+": [...], "-": [...]} |
// {"{}": {k: v}, "x": [k]}}; a list's items by their JSON (a bookmark by its number too: the delta's wins), the rest as given
function stateDelta(st, delta) {
  const J = x => (Array.isArray(x) ? `[${x.map(J).join(',')}]` : x && typeof x === 'object' ?
    `{${Object.keys(x).sort().map(k => JSON.stringify(k) + ':' + J(x[k])).join(',')}}` : JSON.stringify(x ?? null));
  const out = Object.assign({}, st);
  for (const [k, d] of Object.entries(delta || {})) {
    if (!d || typeof d !== 'object') continue;
    if ('=' in d) { out[k] = d['=']; continue; }
    if ('+' in d || '-' in d) {
      // a bookmark the delta changed (its number among the gone ones) is replaced; one of yours with the number of a new one
      // keeps it, the new one takes the next free number
      const gone = new Set((d['-'] || []).map(J)), add = d['+'] || [], bm = k === 'bookmarks';
      const goneN = new Set((d['-'] || []).map(x => x && x.n).filter(n => n != null));
      const list = (Array.isArray(out[k]) ? out[k] : []).filter(x => !gone.has(J(x)) && !(bm && x && goneN.has(x.n) && add.some(y => y && y.n === x.n)));
      for (let x of add) {
        if (list.some(y => J(y) === J(x))) continue;
        if (bm && x && list.some(y => y && y.n === x.n)) x = Object.assign({}, x, { n: Math.max(...list.map(y => +y.n || 0)) + 1 });
        list.push(x);
      }
      out[k] = k === 'bookmarks' ? list.sort((a, b) => a.n - b.n) : list;
      continue;
    }
    if ('{}' in d || 'x' in d) {
      const o = Object.assign({}, out[k] && typeof out[k] === 'object' && !Array.isArray(out[k]) ? out[k] : {}, d['{}'] || {});
      for (const x of d.x || []) delete o[x];
      out[k] = o;
    }
  }
  return out;
}
let EDITS;
function pageEdits() {
  if (EDITS !== undefined) return EDITS;
  const el = typeof document !== 'undefined' && document.getElementById('wavelens-edits');
  try { EDITS = el ? JSON.parse(el.textContent).views || {} : null; }
  catch (e) { console.error('wavelens: the page\'s edits are not JSON: ' + e.message); EDITS = null; }
  return EDITS;
}
// Save page (the bar's, WaveLens.savePage): the page as it was read (PAGE.src, boot.js) with every viewer's state in its
// edits — the block tools/viewedit.py writes, a new revision per viewer — so whoever opens the file sees what you see. Done
// on the page parsed again (its elements, not its text): the live link and its token out, the edits one block at the top
// of <head> (there before any viewer asks), <html>'s own style back. A viewer of a dump opened in the page is not in it
const PAGE = { src: null, why: '', style: null, doctype: '' };
const jsonBlock = o => JSON.stringify(o).replace(/</g, '\\u003c');   // no "<" in a script's JSON: a closing tag or a comment opener would end it
function pageText() {
  if (PAGE.src == null) fail(PAGE.why || 'this page\'s text was not kept (savePage: false)');
  const views = Object.assign({}, (pageEdits() || {})), when = new Date().toISOString(), seen = new Set();
  for (const v of [...VIEWS].filter(x => x.root.isConnected && !x.opts.dumpSrc)) {
    const key = v.editKey(); if (seen.has(key)) fail(`two viewers of the same waves (${key}): the page keeps one state for them`); seen.add(key);
    const old = String((views[key] || {}).rev || ''), m = /^r(\d+)@/.exec(old), st = v.state();
    delete st.wavelens; delete st.version; delete st.title;
    views[key] = { rev: `r${m ? +m[1] + 1 : 1}@${when}`, state: st };
  }
  if (!seen.size) fail('no viewer of this page\'s own waves (a dump opened in it is not in the page: Save keeps its view)');
  const doc = new DOMParser().parseFromString(PAGE.src, 'text/html'), h = doc.documentElement;
  doc.querySelectorAll('[id="wavelens-live"], [id="wavelens-edits"]').forEach(e => e.remove());
  const el = doc.createElement('script'); el.type = 'application/json'; el.id = 'wavelens-edits'; el.textContent = jsonBlock({ views });
  doc.head.prepend(doc.createTextNode('\n'), el, doc.createTextNode('\n'));   // on a line of its own: viewedit.py finds it there
  if (PAGE.style == null) h.removeAttribute('style'); else h.setAttribute('style', PAGE.style);
  return PAGE.doctype + h.outerHTML + '\n';
}
function savePage(name) {
  const text = pageText(), a = document.createElement('a'), base = (location.pathname.split('/').pop() || 'waves.html').replace(/\.html?$/i, '');
  a.download = name || base + '.view.html';
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/html' }));
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  return a.download;
}
Object.assign(WaveView.prototype, {
  editKey() {
    const ref = this.root.dataset.wave;
    return ref ? ref.replace(/^WAVES\[(".*")\]$/, (m, s) => JSON.parse(s)).replace(/^WAVES\./, '') : this.opts.key || this.root.id || this.M.title || '';
  },
  async applyEdits() {
    const E = pageEdits(), e = E && E[this.editKey()], key = 'wavelens.edits:' + this.storeId;
    if (!e || !e.state) return null;
    let st = e.state, seen = false, had = null;
    try { had = localStorage.getItem(key); seen = had === String(e.rev); } catch (err) { /* no storage: all of it every time */ }
    // a revision after the one this browser applied, with what each changed (viewedit.py's "deltas"): only that, over what
    // you did here since — a bookmark of an agent added to yours, not your view replaced (review 2026-11-22 B-42)
    const ds = !seen && had && Array.isArray(e.deltas) ? e.deltas : null, at = ds ? ds.findIndex(d => d && d.from === had) : -1;
    if (at >= 0) {
      let cur = this.state(); const keys = new Set();
      for (const d of ds.slice(at)) { cur = stateDelta(cur, d.delta || {}); Object.keys(d.delta || {}).forEach(k => keys.add(k)); }
      st = Object.fromEntries([...keys].filter(k => k in cur).map(k => [k, cur[k]]));
    }
    const w = this.M.src && this.M.src.meta && this.M.src.meta.waves, stamp = x => String(x.rev).split('@')[1] || '';
    if (this.S.sharedMarkers && w && st.markers !== undefined && typeof WAVES !== 'undefined') {   // shared: the newest edits of the dump's markers win
      const best = Object.entries(E).filter(([k, x]) => x && x.state && x.state.markers !== undefined && WAVES[k] && WAVES[k].meta && WAVES[k].meta.waves === w)
        .map(([, x]) => x).sort((p, q) => (stamp(q) > stamp(p) ? 1 : stamp(q) < stamp(p) ? -1 : 0))[0];
      if (best && best !== e) st = Object.assign({}, st, { markers: best.state.markers }, best.state.deltas !== undefined ? { deltas: best.state.deltas } : {});
    }
    if (seen) {   // applied before: only what this browser does not keep (the plugins' parts too: assertions, expressions)
      const plug = this.extraState.map(x => x.key);
      st = Object.fromEntries(Object.entries(st).filter(([k]) => !KEPT.includes(k) && !plug.includes(k)));
      if (st.config) st.config = Object.fromEntries(Object.entries(st.config).filter(([k]) => !KEPT_CFG.includes(k)));
      if (!Object.keys(st).length) return null;
    }
    try {
      const miss = await this.setState(Object.assign({ wavelens: 'state', version: STATE_VERSION }, st));
      const c = st.cursor;   // a cursor the edits put outside the window: the window follows (as the cursor command)
      if (c != null && st.from == null && (this.cursor < this.t0 || this.cursor > this.t0 + this.span)) {
        this.center(this.cursor); this.draw(); }
      try { localStorage.setItem(key, String(e.rev)); } catch (err) { /* private mode */ }
      const cfg = String(e.rev).startsWith('cfg-');   // its config's state: no toast unless a name of it is not here
      if (!seen && (!cfg || miss.length)) this.toast((cfg ? 'the config\'s state' : `the page's edits applied (${String(e.rev).split('@')[0]}` +
        `${at >= 0 ? `: ${Object.keys(st).join(', ')}, over yours` : ''})`) +
        (miss.length ? ` · not in these waves: ${miss.slice(0, 3).join(', ')}` : ''));
      if (!seen && miss.length) this.log('warning', `${cfg ? 'the config\'s state' : 'the page\'s edits'}: not in these waves: ${miss.join(', ')}`);
      return miss;
    } catch (err) { this.toast('the page\'s edits: ' + err.message); return null; }
  },
});

/* ---------------- live: this page's viewers driven by an agent (tools/wavemcp.py view_live) ---------------- */
// WaveLens.live('8742:<token>' or 'http://127.0.0.1:8742/?token=…'); a page that carries the link (view_live writes
// <script type="application/json" id="wavelens-live">{"port", "token"}</script>) or is opened with #wavelens-live=8742:<token>
// connects by itself. The page says which viewers it has (POST /hello), takes commands as server-sent events (GET
// /events: {rid, view, ops}), says it starts each (POST /ack: the server may have withdrawn it) and answers it with the results of
// view.run (POST /reply). Plain-text bodies (no CORS
// preflight), the token in every request; the server listens on 127.0.0.1 only. No agent there: five tries, then the
// button in the bar (○ live) tries again. WaveLens.live(null): off. The page's path is its file's, or WAVELENS_PATH (the VS Code
// extension's tab: the dump's path on the host).
const LIVE = { es: null, base: '', q: '', on: false, url: null, fails: 0 };
function liveUrl(s) {
  const m = /^(\d+):(.+)$/.exec(String(s).trim());
  const u = new URL(m ? `http://127.0.0.1:${m[1]}/?token=${encodeURIComponent(m[2])}` : String(s).trim());
  if (!/^(127\.0\.0\.1|localhost|\[::1\])$/.test(u.hostname)) fail('live: the agent\'s server is on this machine (127.0.0.1)');
  return u;
}
function livePost(path, body) {
  return fetch(`${LIVE.base}/${path}?${LIVE.q}`, { method: 'POST', body: JSON.stringify(body) }).catch(() => null);
}
function liveViews() {
  return [...VIEWS].filter(v => v.root.isConnected).map(v => ({ key: v.editKey(), title: v.opts.title || v.M.title || '', timed: v.M.timed,
    t0: v.M.t0, t1: v.M.t1 }));
}
let liveT = 0;
function liveHello() {   // the viewers again (a lazy one built, a dump opened): once per frame
  if (!LIVE.es || liveT) return;
  liveT = setTimeout(() => { liveT = 0; if (LIVE.es) livePost('hello', { path: G.WAVELENS_PATH || decodeURIComponent(location.pathname),
    url: location.href.split('#')[0], title: document.title, views: liveViews(), ack: true }); }, 0);
}
function liveShow() {
  for (const v of VIEWS) {
    const b = v.root.querySelector('button[data-act=live]'); if (!b) continue;
    b.hidden = !LIVE.url; b.classList.toggle('on', LIVE.on);
    b.textContent = LIVE.on ? '● live' : LIVE.es ? '○ live…' : '○ live';
    b.title = LIVE.on ? `Driven by an agent (${LIVE.base}); click: disconnect` : LIVE.es ? `Waiting for the agent at ${LIVE.base}; click: give up` :
      `No agent at ${LIVE.base} (tools/wavemcp.py view_live); click: try again`;
  }
}
function liveClick() { if (LIVE.es) live(null); else if (LIVE.url) live(LIVE.url); }
function live(url) {
  if (LIVE.es) { LIVE.es.close(); LIVE.es = null; LIVE.on = false; }
  LIVE.url = url || null; LIVE.fails = 0;
  if (url) {
    const u = liveUrl(url), cid = Math.random().toString(36).slice(2, 10);
    LIVE.base = u.origin; LIVE.q = `token=${encodeURIComponent(u.searchParams.get('token') || '')}&cid=${cid}`;
    const es = LIVE.es = new EventSource(`${LIVE.base}/events?${LIVE.q}`);
    es.addEventListener('open', () => { LIVE.on = true; LIVE.fails = 0; liveHello(); liveShow(); });
    es.addEventListener('error', () => { LIVE.on = false;
      if (++LIVE.fails >= 5 && LIVE.es === es) { es.close(); LIVE.es = null; }   // no agent there: the button tries again
      liveShow(); });
    if (!LIVE.bye) {   // the page leaves (closed, reloaded): the server forgets it at once
      LIVE.bye = true; G.addEventListener('pagehide', () => { if (LIVE.es && navigator.sendBeacon) navigator.sendBeacon(`${LIVE.base}/bye?${LIVE.q}`, '{}'); });
    }
    es.addEventListener('cmd', async e => {
      let m = {}, results;
      try {
        m = JSON.parse(e.data);
        // it starts: the server is told; withdrawn meanwhile (it took too long to come: the page's file has it), it is not run (B-59)
        const a = await livePost('ack', { rid: m.rid }), j = a && a.ok ? await a.json().catch(() => null) : null;
        if (j && j.go === false) return;
        const vs = [...VIEWS].filter(v => v.root.isConnected);
        const v = m.view != null && m.view !== '' ? vs.find(x => x.editKey() === m.view) : vs.length === 1 ? vs[0] : null;
        if (!v) fail(m.view ? `no viewer "${m.view}" here (${vs.map(x => x.editKey()).join(', ')})` : `${vs.length} viewers here: give view (${vs.map(x =>
          x.editKey()).join(', ')})`);
        results = await v.run(m.ops || []);
        const n = (m.ops || []).filter(o => o && !READ_CMDS.has(o.op)).length;
        if (n) v.toast(`the agent: ${n} change${n === 1 ? '' : 's'}`);
      } catch (err) { results = { error: err.message }; }
      livePost('reply', { rid: m.rid, results });
    });
  }
  liveShow();
  return url ? LIVE.base : null;
}

/* ---------------- a piece of the waves (the box's Save as WaveLens) ---------------- */
// the keys of a saved state a piece of waves (toPiece) carries: its rows' look and your marks, not the page's settings
const PIECE_KEYS = ['paint', 'radix', 'analog', 'hidden', 'dups', 'bits', 'groups', 'only', 'select', 'markers', 'bookmarks', 'arrows', 'spans',
  'range', 'cursor', 'cursor2', 'from', 'to', 'deltas'];
Object.assign(WaveView.prototype, {
  // the waves of rows (each one's signal: a bit's, a field's, a copy's its own) over [a, b] as a file this viewer opens on its
  // own (x.wavelens.json: Open…, a drop, VS Code's Open in WaveLens): every signal's value at a and its changes up to b,
  // exact, with its width, kind, enum and radix, in its modules; the view of them (paint, radix, hidden, groups, Only …) and
  // your marks inside [a, b] as its state -> that WaveJSON ({wavelens: 'waves'}); a large dump's signals read first
  async toPiece(a = this.t0, b = this.t0 + this.span, rows = null) {
    if (!this.M.timed) throw new Error('these waves are clock-sampled (one cell per cycle): Save as WaveDrom');
    const base = r => { const x = rowBase(r); return x.field && x.of ? x.of : x; };
    const pick = (rows || this.screenRows()).map(r => (r.type === 'group' && r.sig ? r.sig : r)).filter(r => r.type === 'sig').map(base);
    let sigs = [...new Set(pick)].filter(r => r.tr && r.src && !r.same);
    if (sigs.some(r => r.lazy || r.sum)) { await this.needWhole(sigs, 'Save as WaveLens'); sigs = sigs.filter(r => !r.lazy); }
    if (!sigs.length) throw new Error('no signal of the dump in it');
    const tvOf = r => {
      const text = r.src.kind === 'real' || r.src.kind === 'string';
      const val = o => (text ? (o.k === '=' ? o.v : null) : o.k === '=' ? (o.bits ? "'b" + o.bits : o.raw ?? String(o.v)) :
        '01xz'.includes(o.k) ? o.k : 'x');
      const i = lastLE(r.tr, a), out = i < 0 ? [] : [[a, val(r.tr[i])]];
      for (let j = i + 1; j < r.tr.length && r.tr[j].t <= b; j++) if (r.tr[j].t > a) out.push([r.tr[j].t, val(r.tr[j])]);
      return out;
    };
    const out = [], node = new Map([['', out]]);
    for (const r of sigs) {
      const { lazy, wave, data, node: nd, tv, ...s } = r.src, name = s.name || r.name, path = s.path || r.full || name;
      const scope = path.endsWith('.' + name) ? path.slice(0, -name.length - 1) : path.split('.').slice(0, -1).join('.');
      let key = '';
      for (const p of scope ? scope.split('.') : []) {
        const k = key ? key + '.' + p : p; if (!node.has(k)) { const g = [p]; node.get(key).push(g); node.set(k, g); }
        key = k; }
      node.get(key).push(Object.assign(s, { name, path, tv: tvOf(r) }, r.width > 1 && !s.width ? { width: r.width } : {}));
    }
    // the view: its rows', and your marks of [a, b] (arrows between the bookmarks kept) — not the page's own settings (its
    // style, tools, sort, find, gaps, cycles), not the compare, the runs, the FSM layer: who opens it keeps theirs
    const all = this.state(), inT = t => t >= a && t <= b, st = { wavelens: all.wavelens, version: all.version };
    for (const k of PIECE_KEYS) if (all[k] !== undefined) st[k] = all[k];
    st.config = { fold: all.config.fold, highlight: all.config.highlight };
    Object.assign(st, { from: a, to: b, cursor: inT(this.cursor) ? this.cursor : a, cursor2: this.cursor2 != null && inT(this.cursor2) ? this.cursor2 : null,
      markers: (st.markers || []).filter(m => inT(m.t)), bookmarks: (st.bookmarks || []).filter(m => inT(m.t)),
      spans: (st.spans || []).filter(s => s.to > a && s.from < b).map(s => Object.assign(s, { from: Math.max(s.from, a), to: Math.min(s.to, b) })) });
    // a marker's Δ (dto: a number of the list) renumbered by the markers kept; one to a marker cut out: none (0), not another's
    const ms0 = all.markers || [], at = new Map(st.markers.map((m, i) => [ms0.indexOf(m) + 1, i + 1]));
    st.markers = st.markers.map(m => (m.dto > 0 ? Object.assign({}, m, { dto: at.get(m.dto) || 0 }) : m));
    const kept = new Set(st.bookmarks.map(m => m.n));
    st.arrows = (st.arrows || []).filter(x => kept.has(x.from) && kept.has(x.to));
    if (st.range && !(inT(st.range.from) && inT(st.range.to))) st.range = null;
    const title = String(this.opts.title || this.M.title || 'waves'), f = t => this.fmt(t, (b - a) / 1000, b - a);
    const doc = { wavelens: 'waves', version: 1, signal: out, head: { text: `${title} · ${f(a)} … ${f(b)}` },
      time: Object.assign({}, this.M.src.time, { t0: a, t1: b }), config: {} };
    const scopes = this.M.src.scopes && Object.fromEntries(Object.entries(this.M.src.scopes).filter(([p]) => node.has(p)));
    if (scopes && Object.keys(scopes).length) doc.scopes = scopes;
    doc.meta = { piece: { version: 1, of: title, from: a, to: b, signals: sigs.length, saved: new Date().toISOString() } };
    doc.state = st;
    return doc;
  },
});
