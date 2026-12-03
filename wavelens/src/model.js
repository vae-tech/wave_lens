/* wavelens/src/model.js — the model: tokens, settings, highlight, sorting, plugin rows, find, time, values, the WaveJSON
   parser, edge search and the bookmark lists. Opens the one scope of wavelens.js (closed in boot.js). */
(function (G) {
'use strict';

/* ---------------- tokens & helpers ---------------- */
// Colour names used by the painters -> CSS custom properties (defined in wavelens.css, overridable by the page).
const TOK = { fg: '--fg', muted: '--muted', line: '--line', panel: '--panel', panel2: '--panel-2', acc: '--accent',
  one: '--wave-1', bus: '--wave-bus', x: '--wave-x', xsoft: '--wave-x-soft', z: '--wave-z',
  c3: '--wave-c3', c4: '--wave-c4', c5: '--wave-c5', c6: '--wave-c6', c7: '--wave-c7', c8: '--wave-c8', c9: '--wave-c9',
  band: '--wave-band', cursor2: '--wave-cursor2', runb: '--wave-run-b',
  // hl7: find, hl8: plugins
  hl1: '--wave-hl1', hl2: '--wave-hl2', hl3: '--wave-hl3', hl4: '--wave-hl4', hl5: '--wave-hl5', hl6: '--wave-hl6', hl7: '--accent', hl8: '--wave-hl8',
  paint: '--wave-paint' };   // the find group's Paint colour; plugins add their own (WaveLens.registerTokens)
// a colour name of the painters: a token, a CSS custom property ("--x", "var(--x)") or a colour as it is
const registerTokens = map => { for (const [k, v] of Object.entries(map || {})) TOK[k] = v; return Object.assign({}, TOK); };
// a key a table has of its own, not one every object inherits ("constructor", "toString"): what a command, a setting or
// this browser's storage names is looked up so
const hasKey = (o, k) => k != null && Object.prototype.hasOwnProperty.call(o, k);
const tokVar = n => hasKey(TOK, n) ? `var(${TOK[n]})` : /^--[\w-]+$/.test(n) ? `var(${n})` : n;   // a colour name as CSS
// Friendly names for colour maps (config.colors, data-colors, WaveLens.setColors) -> CSS custom properties.
const CVAR = { trace: '--wave-1', one: '--wave-1', bus: '--wave-bus', x: '--wave-x', xfill: '--wave-x-soft', z: '--wave-z',
  bg: '--panel', panel: '--panel', header: '--panel-2', grid: '--line', text: '--fg', muted: '--muted', accent: '--accent', cursor: '--accent',
  page: '--bg', c3: '--wave-c3', c4: '--wave-c4', c5: '--wave-c5', c6: '--wave-c6', c7: '--wave-c7', c8: '--wave-c8', c9: '--wave-c9',
  hl1: '--wave-hl1', hl2: '--wave-hl2', hl3: '--wave-hl3', hl4: '--wave-hl4', hl5: '--wave-hl5', hl6: '--wave-hl6',
  band: '--wave-band', cursor2: '--wave-cursor2', runb: '--wave-run-b' };
const THEMES = ['light', 'white', 'dark'];
const ENUMS = {};   // global enum registry: full path (or a signal name, for every signal of that name) -> { value: label }
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const num = v => (typeof v === 'number' ? v : parseFloat(v));
// a key as keysLeft names it: ctrl+ (cmd too) alt+ shift+ and the key, a letter by its place (ctrl+G on any layout)
const keyName = e => (e.ctrlKey || e.metaKey ? 'ctrl+' : '') + (e.altKey ? 'alt+' : '') + (e.shiftKey ? 'shift+' : '') +
  (/^Key[A-Z]$/.test(e.code || '') ? e.code.slice(3) : String(e.key || '').length === 1 ? String(e.key).toUpperCase() : String(e.key || ''));
// a key the viewer leaves to its host (keysLeft: ["ctrl+G"]; the VS Code tab: wavelens.keysToVSCode): not taken, not stopped
const keyLeft = (S, e) => { const l = S && S.keysLeft; if (!l || !l.length || !(e.ctrlKey || e.metaKey || e.altKey)) return false;
  const k = keyName(e).toLowerCase(); return [].concat(l).some(x => String(x).replace(/\s+/g, '').replace(/^cmd\+/i, 'ctrl+').toLowerCase() === k); };
// binary search over n sorted items: the index of the last one with at(i) <= t (strict: < t), -1 if none
function lastBefore(n, at, t, strict = false) {
  let lo = 0, hi = n - 1, ans = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1, a = at(m); if (strict ? a < t : a <= t) { ans = m; lo = m + 1; } else hi = m - 1; }
  return ans;
}
const lastLE = (a, t) => lastBefore(a.length, i => a[i].t, t);   // the last transition with time <= t
// the rounding step of a time t in ps: a few hundred ulps of a double (0.01 ps at 1 s), so a step from the cursor never
// jumps over an event a picosecond away on a long run (1e-9 · t was 1 ps at 1 ms)
const timeEps = t => Math.max(1e-10, 1e-14 * Math.abs(t));   // 1e-10 ps: under a zeptosecond, the finest VCD unit
// the index of the next (dir > 0) or previous item of the sorted times beyond t by more than a rounding step, round
// the ends; -1: no item. ]m [m, ]t [t, ]f [f and the ƒ expression's ◀ ▶ step by it
function stepTo(times, t, dir) {
  const n = times.length, eps = timeEps(t);
  if (!n) return -1;
  if (dir > 0) { for (let i = 0; i < n; i++) if (times[i] > t + eps) return i; return 0; }
  for (let i = n - 1; i >= 0; i--) if (times[i] < t - eps) return i;
  return n - 1;
}
// an edge as IEEE 1800-2017 9.4.2 (and the sva CLI) between two bit levels 0 1 x z: posedge 0->1 0->x 0->z x->1 z->1,
// negedge the mirror, edge either; prev null: the first value, no edge. The bus decoders and the assertions use it
function isEdge(edge, prev, b) {
  if (prev === null) return false;
  const u = v => v === 'x' || v === 'z', rise = (prev === '0' && b !== '0') || (u(prev) && b === '1'),
    fall = (prev === '1' && b !== '1') || (u(prev) && b === '0');
  return edge === 'posedge' ? rise : edge === 'negedge' ? fall : rise || fall;
}
const flatText = t => Array.isArray(t) ? t.slice(typeof t[1] === 'object' && !Array.isArray(t[1]) ? 2 : 1).map(flatText).join('') : (t == null ? '' :
  String(t));

/* ---------------- settings (config file / WaveLens.configure / config in the JSON / data-* / opts) ---------------- */
// Layers, later wins: DEFAULTS < global (window.WAVELENS_CONFIG, WaveLens.configure) < WaveJSON "config" < element / opts.
// theme and colors are not merged here: they become data-theme / CSS custom properties (see applyLook).
const DEFAULTS = { rowHeight: 26, groupHeight: 22, spaceHeight: 14, headerHeight: 24, traceWidth: 1.4, busWidth: 1.2,
  labelSize: 11, fontSize: 11.5, sort: 'none', sortIgnore: [], sortButton: true, hint: true, compareMask: true,
  scrollbar: true, style: 'auto', radix: 'auto', fold: null,
  highlight: null, dim: 0.3, groupColors: null, bookmarkLeft: 0.2, arrowLabels: 'lane', laneHeight: 16, maxHeight: null, toolsFolded: false, toolsHidden: [],
  toolsCompact: 'auto', toolLayout: null, stripGroups: ['find', 'marks', 'cursor', 'edges'], toolAt: null, cursorStrip: true, cursorStripAt: 1,
  groupOrder: 'file', onlyGroups: true, moduleShading: true, findHighlight: true, findOpen: true, findMask: false, findCase: false, findWord: false,
  findRegex: false, cursorSnap: 8, keyHints: 200, showWidth: true, exprLibrary: [], sharedMarkers: false, keys: {},
    wheel: 'scroll', contextMenu: true, enumColors: null, dumpBudget: 3000000, modulesOpen: 'large', lazyOpen: 64, lazyBuckets: 2048, lazyKeep: 16384,
    lazyWhole: 1000000, lazyHeld: 2000000, gaps: false, gapIdle: 16, gapKeep: 2,
    gapSignals: null, gapClock: null, gapAux: null, gapOnly: false, gapCount: 'clock', gapLine: 'dashdot', gapView: false, menuTipDelay: 2000, cycles: false,
    cycleClock: null, cycleZero: null, savePage: true, themeButton: 'auto', version: true, keysLeft: [], log: 'auto' };
// a plugin's settings with their defaults (bus.js: busDetect, buses; sva.js: svaOpen, svaShow, svaSignals): in every
// layer like the framework's own, listed in WaveLens.defaults, known to the warning on unknown keys
const registerDefaults = map => { Object.assign(DEFAULTS, map || {}); return Object.assign({}, DEFAULTS); };
const SVG_DEFAULTS = { groupHeight: 20, spaceHeight: 12 };   // the static figure is a little denser
const GLOBAL = {};
// settings that live in CSS (so the names column, fonts and static SVG text follow them too); numbers are px
const STYLE_VAR = { nameWidth: '--wv-names', fontSize: '--wv-font-size', fontMono: '--font-mono', fontBody: '--font-body', maxHeight: '--wv-max-h' };
// the bar's tool groups left out (toolsHidden): their labels, lower case, sorted ("cursor,go to" or a list); the names of before 0.53
// read as the groups they went into (state, dump: file; style: in ⚙ now, no group)
const TOOL_WAS = { state: 'file', dump: 'file', style: null };
const toolNames = v => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(',')).map(s => String(s).trim().toLowerCase())
  .map(s => (hasKey(TOOL_WAS, s) ? TOOL_WAS[s] : s)).filter(Boolean))].sort();
// the bar's arrangement (toolLayout): lines of group labels, in order ([["find", "cursor"], ["list"]]), lower case, the names of
// before read as toolNames reads them, each label once (the first wins), no empty line, at most TOOL_LINES_MAX lines; anything
// else (null, a text, a number): null, the default order
const TOOL_LINES_MAX = 6;
const toolLines = v => {
  if (!Array.isArray(v)) return null;
  const seen = new Set(), out = [];
  for (const ln of v) {
    if (!Array.isArray(ln)) continue;
    const l = ln.map(s => String(s ?? '').trim().toLowerCase()).map(s => (hasKey(TOOL_WAS, s) ? TOOL_WAS[s] : s)).filter(s => s && !seen.has(s) && seen.add(s));
    if (l.length) out.push(l);
  }
  return out.length ? out.slice(0, TOOL_LINES_MAX) : null;
};
// the bar's short form (toolsCompact): 'auto' (a narrow bar), true (always), false (never); "on" / "off" too
// a place of a group in its line or in the strip over the time axis (toolAt, cursorStripAt): 0 (left) .. 1 (right) of the room the
// line leaves it; "left", "center" ("centre"), "right" too; anything else: 0
const STRIP_AT = { left: 0, center: 0.5, centre: 0.5, right: 1 };
const stripAt = p => { const n = typeof p === 'string' ? (hasKey(STRIP_AT, p.trim().toLowerCase()) ? STRIP_AT[p.trim().toLowerCase()] : parseFloat(p)) : p;
  return typeof n === 'number' && isFinite(n) ? Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000 : 0; };
// the groups in the strip over the time axis (stripGroups): labels, lower case, the names of before read, each once, in order
const stripNames = v => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(',')).map(s => String(s).trim().toLowerCase())
  .map(s => (hasKey(TOOL_WAS, s) ? TOOL_WAS[s] : s)).filter(Boolean))];
// the groups placed (toolAt): {label: 0 .. 1 of the room their line or the strip leaves them}; a label of before read as now; what is
// no place (an object, a list, null) left out
const toolAts = v => {
  const o = {};
  if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k, x] of Object.entries(v)) {
    const n = String(k).trim().toLowerCase(), m = hasKey(TOOL_WAS, n) ? TOOL_WAS[n] : n;
    if (m && (typeof x === 'number' || (typeof x === 'string' && x.trim()))) o[m] = stripAt(x);
  }
  return o;
};
const compactOf = c => (c === true || c === 'on' || c === 'true' ? true : c === false || c === 'off' || c === 'false' ? false : 'auto');
// a list of names: an array, or a text of them with commas between (not inside ( ) [ ] { }: a row ƒ {PSEL, PENABLE} is one
// name, review 2026-11-21 B-23)
const splitTop = t => { const out = []; let d = 0, cur = '';
  for (const ch of t) { if ('([{'.includes(ch)) d++; else if (')]}'.includes(ch)) d = Math.max(0, d - 1);
    if (ch === ',' && !d) { out.push(cur); cur = ''; } else cur += ch; }
  out.push(cur); return out; };
const prefixes = v => (Array.isArray(v) ? v : splitTop(String(v ?? ''))).map(s => String(s).trim()).filter(Boolean);
const jsonOr = t => { try { return JSON.parse(t); } catch (e) { return null; } };
// your keys (the setting "keys": {"gx": "gm", "m": null, "ctrl+k": "ctrl+g"}): a key or a sequence typed -> the key it stands for (one of
// the viewer's: a key, a sequence of g z y [ ], ctrl+g ctrl+f; null: none) -> {map: {typed: target | null}, bad: [why]}. A sequence of your
// own starts with g z y [ or ]; g z y [ ] alone, Esc and ? stay the viewer's
const KEY_PRE = 'gzy[]', KEY_FIXED = new Set(['Escape', '?', ...KEY_PRE]);
// a key of the setting as typed ("Ctrl+Shift+Z" -> "ctrl+shift+z"); the named keys a key may be (no chord of them: ctrl+ a key only)
const ctrlKey = k => (/^ctrl\+/i.test(k) ? k.toLowerCase() : k);
const KEY_NAMED = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Tab', 'Enter', 'Backspace',
  'Delete', 'Insert', 'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12']);
function keymapOf(keys) {
  const map = {}, bad = [];
  for (const [k, t] of Object.entries(keys && typeof keys === 'object' ? keys : {})) {
    const key = ctrlKey(k);
    if (KEY_FIXED.has(key)) { bad.push(`${k}: the viewer's own`); continue; }
    if (!(key.length === 1 || (key.length === 2 && KEY_PRE.includes(key[0])) || /^ctrl\+(shift\+)?.$/.test(key) || KEY_NAMED.has(key))) {
      bad.push(`${k}: a key, a sequence of g z y [ ], ctrl+ (ctrl+shift+) a key, or a named key (${[...KEY_NAMED].slice(0, 6).join(' ')} …)`); continue; }
    if (t !== null && typeof t !== 'string') { bad.push(`${k}: a key it stands for, or null`); continue; }
    if (t === key) { bad.push(`${k}: itself`); continue; }
    map[key] = t === null ? null : ctrlKey(t);
  }
  return { map, bad };
}
// a dump whose span is a few steps of a number of its size (times far past 2^53 ps that start late, e.g. #9007199254740993 in
// ns: neighbouring times one number): no step of its axis or of a cycle moves time, the viewer hung its tab (review
// 2026-11-28 B-38) -> what to say, else ''. Times past 2^53 ps are rounded (dumpscan warns), that alone is no reason.
const timeTooFar = (t0, t1) => {
  const m = Math.max(Math.abs(t0), Math.abs(t1)), ulp = m > Number.MAX_SAFE_INTEGER ? 2 ** (Math.floor(Math.log2(m)) - 52) : 0;
  return ulp && t1 - t0 < 4096 * ulp ? `times ${t0} … ${t1} ps: so late and so close that the viewer cannot tell them apart ` +
    '(a part of the dump, its times from 0: sva vcd --from --to)' : '';
};
function settings(...layers) {
  const S = Object.assign({}, DEFAULTS);
  for (const l of layers) for (const [k, v] of Object.entries(l || {})) if (v != null && k !== 'theme' && k !== 'colors') S[k] = v;
  // your keys: key by key over the layers (a later layer's key wins, null takes a key away)
  S.keys = Object.assign({}, ...layers.map(l => l && l.keys).filter(Boolean).map(k => (typeof k === 'string' ? jsonOr(k) : k))
    .filter(k => k && typeof k === 'object'));
  // a size more than 0, a line width 0 (none) or more, dim (the opacity of the rows not highlighted) 0 … 1; else the default (B-89)
  for (const k of ['rowHeight', 'groupHeight', 'spaceHeight', 'headerHeight', 'labelSize', 'fontSize', 'laneHeight'])
    S[k] = num(S[k]) > 0 ? num(S[k]) : DEFAULTS[k];
  for (const k of ['traceWidth', 'busWidth', 'dim']) S[k] = num(S[k]) >= 0 ? Math.min(num(S[k]), k === 'dim' ? 1 : Infinity) : DEFAULTS[k];
  S.sort = sortDir(S.sort); S.sortIgnore = prefixes(S.sortIgnore).sort((a, b) => b.length - a.length);
  if (!hasKey(EDGES, S.style)) S.style = 'auto';
  if (S.groupsFirst && S.groupOrder === 'file') S.groupOrder = 'first';   // older setting
  return S;
}
// a setting the framework does not know (a typo in a config file, "rowHeigth"): a warning in the console, once per key;
// the plugins' keys and WaveDrom's own are known too (the tools refuse such a key: tools/common.py check_config)
const KNOWN_KEYS = new Set(['theme', 'colors', 'groupsFirst', 'hscale', 'skin']), WARNED = new Set();
function warnKeys(cfg, where) {
  const keys = Object.keys(cfg || {});
  const run = () => { for (const k of keys) if (!(k in DEFAULTS) && !(k in STYLE_VAR) && !KNOWN_KEYS.has(k) && !WARNED.has(k)) {
    WARNED.add(k); console.warn(`wavelens: ${where}: unknown setting "${k}" (the settings are the keys of wavelens.config.js)`);
  } };
  // while the page loads, the plugins' scripts (registerDefaults) may come after this: checked when they are all there
  if (typeof document !== 'undefined' && document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, { once: true }); else run();
}
const styleVars = cfg => Object.entries(STYLE_VAR).filter(([k]) => cfg && cfg[k] != null && cfg[k] !== '')
  .map(([k, name]) => [name, typeof cfg[k] === 'number' ? cfg[k] + 'px' : String(cfg[k])]);
// edge styles ("style" setting or per signal): slope = px of a slanted 1-bit edge (null: WaveDrom wave strings slanted,
// exact "tv" transitions vertical), bevel = px of the bus "<>" ends. questa/square = vertical edges like a simulator viewer.
const EDGES = { auto: { slope: null, bevel: 3 }, wavedrom: { slope: 2.5, bevel: 3 }, questa: { slope: 0, bevel: 1.5 }, square: { slope: 0, bevel: 0 } };
const STYLE_NAMES = { auto: 'auto', wavedrom: 'slanted', questa: 'vertical', square: 'square' };   // in the viewer's list
// fold setting: true (every group), a depth (groups at that nesting depth and deeper) or group paths ("tb.dut", "dut")
function foldSet(M, f) {
  const out = new Set(), names = Array.isArray(f) ? new Set(f.map(String)) : typeof f === 'string' ? new Set(prefixes(f)) : null;
  if (f == null || f === false) return out;
  for (const g of Object.values(M.groups))
    if (f === true || (typeof f === 'number' && g.depth >= f) || (names && (names.has(g.path) || names.has(g.name)))) out.add(g.id);
  return out;
}

/* ---------------- highlight: picked signals / groups stay in front, the other rows dim ---------------- */
const HL_N = 6;   // colours --wave-hl1…6, one per picked instance
const glob = p => new RegExp('^' + p.split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
// "highlight" setting -> Map(row -> colour index): each entry (full path, name or "*" pattern) is one instance / colour
function hlPick(M, list, rows = M.rows) {   // rows: where to look (a viewer: its own groups too)
  const picks = new Map();
  prefixes(list).forEach((p, i) => {
    const rx = p.includes('*') ? glob(p) : null;
    for (const r of rows) if (r.type !== 'space' && !picks.has(r) && (rx ? rx.test(r.full) : r.full === p || r.name === p)) picks.set(r, i % HL_N);
  });
  return picks;
}
// picks -> { cover: Map(row -> colour) for picked rows and members of picked groups, on: rows drawn in front, dim }.
// Your picks and the find's (a colour index) only bring their rows to the front; a plugin's (a token: 'hl8') also tints them
function hlState(M, picks, dim, rows = M.rows) {
  if (!picks || !picks.size) return null;
  const cover = new Map(), on = new Set();
  for (const r of rows) {
    let c = picks.get(r) ?? (r.orig && picks.get(r.orig));   // a signal highlighted: its row in your group too
    for (let i = r.anc.length - 1; c === undefined && i >= 0; i--) c = picks.get(M.groups[r.anc[i]]);
    if (c !== undefined) { cover.set(r, c); on.add(r); r.anc.forEach(id => on.add(M.groups[id])); }   // keep their group headers too
  }
  return { cover, on, dim };
}

/* ---------------- group colours: every signal of a group in one colour (AXI channels, modules …) ---------------- */
// "groupColors" setting {group: colour}: group = full path, name or "*" pattern; the nearest matching group wins. Its
// signals take the colour (trace, bus outline, name) unless they have their own "color" / "stroke"; the group's name too.
// -> Map(row -> colour); the model's rows stay as they are (a viewer and an SVG of one model may colour differently).
function groupPaint(M, map) {
  const out = new Map(), list = Object.entries(map || {}).map(([p, c]) => [p.includes('*') ? glob(p) : p, c]);
  if (!list.length) return out;
  const of = g => { for (const [p, c] of list) if (typeof p === 'string' ? g.full === p || g.name === p : p.test(g.full)) return c; };
  for (const r of M.rows) {
    if (r.type === 'space' || r.type === 'lane' || r.stroke) continue;
    let c = r.type === 'group' ? of(r) : undefined;
    for (let i = r.anc.length - 1; c === undefined && i >= 0; i--) c = of(M.groups[r.anc[i]]);
    if (c !== undefined) out.set(r, c);
  }
  return out;
}

/* ---------------- signal sorting (natural order, optional prefixes ignored: i_, o_ …) ---------------- */
const SORTS = ['none', 'asc', 'desc'];
const sortDir = v => (v === true ? 'asc' : SORTS.includes(v) ? v : 'none');
const COLL = typeof Intl !== 'undefined' ? new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }) : null;
const stripPfx = (name, pfx) => { const p = pfx.find(p => name.startsWith(p) && name.length > p.length); return p ? [p, name.slice(p.length)] : ['', name]; };
// rows in display order: siblings (one group level, between {} spacers) sorted by name; groups move as a block;
// groupOrder: 'first' / 'last' = inside every group the sub-groups (modules) come before / after the signals; 'file' = as given
// own: your order (alt+↑ ↓ in the names; the state's "order"): a module's path ('' the top) -> the keys of its rows in your order
// (ownKeys: the name; a second row of that name in the module "valid#2"). The places of the rows it names (in each run between
// spacers, after the sort) are filled again in its order; a row it does not name (a signal new in the dump) keeps its place
// a row's key in your order (A-03): its name among its siblings (one module, the file's order); the second and later of one
// name (two "valid" of a WaveJSON group, a signal and a module "sub") "valid#2", "valid#3" -> Map(row -> key)
function ownKeys(rows) {
  const n = new Map(), out = new Map();
  for (const r of rows) { if (r.type === 'space') continue;
    const k = (r.anc.length ? r.anc[r.anc.length - 1] : '') + '\u0000' + r.name, i = (n.get(k) || 0) + 1; n.set(k, i);
    out.set(r, i === 1 ? r.name : `${r.name}#${i}`); }
  return out;
}
// a list of your order as read: 0.62's plain names (one name twice: the second is "name#2") as the keys
function ownList(L) {
  const set = new Set(L), seen = new Map();
  return L.map(n => { const i = (seen.get(n) || 0) + 1; seen.set(n, i); const k = `${n}#${i}`;
    return i > 1 && !set.has(k) ? k : n; });
}
function orderRows(rows, dir, pfx, groupOrder, own = null) {
  const sorting = dir === 'asc' || dir === 'desc', gs = groupOrder === 'first' ? -1 : groupOrder === 'last' ? 1 : 0;
  const mine = own && Object.keys(own).length ? own : null;
  if (!sorting && !gs && !mine) return rows;
  const kids = new Map([[null, []]]);
  for (const r of rows) { kids.get(r.anc.length ? r.anc[r.anc.length - 1] : null).push(r); if (r.type === 'group') kids.set(r.id, []); }
  const key = r => stripPfx(r.name, pfx)[1], sgn = dir === 'desc' ? -1 : 1;
  const c = (x, y) => (COLL ? COLL.compare(x, y) : x < y ? -1 : x > y ? 1 : 0);
  const byName = (a, b) => sgn * (c(key(a), key(b)) || c(a.name, b.name));   // i_data / o_data: full name breaks the tie
  const cmp = (a, b) => gs * ((a.type === 'group') - (b.type === 'group')) || (sorting ? byName(a, b) : 0);   // stable sort
  const keys = mine ? ownKeys(rows) : null, key2 = r => keys.get(r);
  const yours = (run, path) => {
    const L = mine && Array.isArray(mine[path]) ? ownList(mine[path]) : null; if (!L) return run;
    const at = new Map(); L.forEach((n, i) => { if (!at.has(n)) at.set(n, i); });
    const k = run.map((r, i) => (at.has(key2(r)) ? i : -1)).filter(i => i >= 0), put = k.map(i => run[i]).sort((a, b) => at.get(key2(a)) - at.get(key2(b)));
    k.forEach((i, j) => { run[i] = put[j]; }); return run;
  };
  const out = [];
  const emit = (list, path) => {
    let run = [];
    const flush = () => { for (const r of yours(run.sort(cmp), path)) { out.push(r); if (r.type === 'group') emit(kids.get(r.id), r.path); } run = []; };
    for (const r of list) { if (r.type === 'space') { flush(); out.push(r); } else run.push(r); }
    flush();
  };
  emit(kids.get(null), '');
  return out;
}
// your order as the state keeps it: a module's path -> its rows' keys (strings, ownKeys), a list of none left out
const ownOrder = o => Object.fromEntries(Object.entries(o && typeof o === 'object' && !Array.isArray(o) ? o : {})
  .filter(([, l]) => Array.isArray(l) && l.length).map(([p, l]) => [p, l.map(String)]));

/* ---------------- rows of plugins (view.extraRows, WaveSVG opts.extraRows) ---------------- */
// fn(group | null) -> [row] for every group of the diagram and its top (null); the rows go after the group's own signals
// (as a block: sorting does not move them). A returned row without `anc` belongs to the group; a group row takes its
// `id` from WaveLens.rowId() and joins the model's groups (folding, Expand / Collapse); a row with draw(P, {y, h, X, tA,
// tB, xL, xR}) paints itself, a "sig" row with `tr` like a signal. Return the same objects while they stay: the viewer
// keys its state (selection, highlight, folding) by them. More, all optional: `height` (px), `cls` (classes of its name),
// `title` (of a group's name), `value(t)` (the value column), `overlay(P, {pos: Map(row -> {y, h}), X, tA, tB, xL, xR, yA, yB})`
// (drawn once after all rows: arrows between rows; yA–yB the rows drawn; `overlay.rows`: other rows it draws on, it runs
// when one of those is on screen too), `click(x, y, view)` / `tip(x, y, view)` (a click / the tooltip on
// the waves, y inside the row; click returns true when it handled it), `same: true` (a copy of a signal shown elsewhere:
// bookmarks stay on the original), `legend: [{n?, text, color?, bold?}]` (lines under the static SVG). A function with
// `head: true` puts its top rows (group null) before every other row (the viewer's own groups), not after the top's signals.
let XID = 1e6;
// a plugin's part that threw (its rows, a row's drawing, an overlay): left out, the waves drawn without it; said once per plugin
// part on the console and in the viewer's log (the assertions bound to modules that are not in these waves must never leave
// the viewer empty)
const plugSafe = (f, owner, what, self, ...args) => {
  try { return f.apply(self, args); }
  catch (e) {
    if (!f.wlErr) { f.wlErr = true; console.error(`wavelens: ${what}:`, e);
      if (owner && typeof owner.log === 'function') owner.log('error', `${what}: ${e.message} — left out, the waves drawn without it`); }
    return null;
  }
};
const XGROUPS = new WeakMap();   // owner (a viewer, an SVG host, a model) -> the ids of the groups its plugins added last time
function withExtra(rows, fns, M, owner = M) {
  if (!fns || !fns.length) return rows;
  const ids = new Set();
  const extras = (g, head = false) => {
    const out = [];
    for (const f of fns) if (!!f.head === head) for (const r of plugSafe(f, owner, 'a plugin\'s rows', null, g) || []) {
      if (!r.anc) { r.anc = g ? g.anc.concat(g.id) : []; r.depth = g ? g.depth + 1 : 0; }
      if (!head) r.plug = true;   // a plugin's (a bus decoder's, the assertions', the rows ƒ): no signal of the dump (review 2026-12-02 M-06)
      if (r.type === 'group' && r.id != null) { M.groups[r.id] = r; ids.add(r.id); }
      out.push(r);
    }
    return out;
  };
  const at = new Map([['top', -1]]);   // where each group's rows go: after its last own row (or its header)
  rows.forEach((r, i) => {
    if (r.type === 'group') at.set(r.id, i);
    else at.set(r.anc.length ? r.anc[r.anc.length - 1] : 'top', i);
  });
  const after = new Map();
  for (const [k, i] of at) { if (!after.has(i)) after.set(i, []); after.get(i).push(k); }
  const out = extras(null, true);
  const put = i => { for (const k of after.get(i) || []) out.push(...extras(k === 'top' ? null : M.groups[k])); };
  put(-1);
  rows.forEach((r, i) => { out.push(r); put(i); });
  for (const id of XGROUPS.get(owner) || []) if (!ids.has(id) && M.groups[id] && M.groups[id].id === id) delete M.groups[id];   // gone ones leave
  XGROUPS.set(owner, ids);
  return out;
}

/* ---------------- fuzzy find (fzf-like): the letters of the query in order, anywhere in the name ---------------- */
// -> null or { score, idx: matched positions }; consecutive letters and word starts (after . _ [ /) score higher
function fuzzy(q, s, cs = false) {   // cs: the case matters
  const t = cs ? s : s.toLowerCase(), idx = [];
  let j = 0, score = 0, prev = -2;
  if (!cs) q = q.toLowerCase();
  for (let i = 0; i < t.length && j < q.length; i++) {
    if (t[i] !== q[j]) continue;
    score += (i === prev + 1 ? 6 : 1) + (i === 0 || '._[/ '.includes(t[i - 1]) ? 4 : 0);
    idx.push(i); prev = i; j++;
  }
  return j === q.length ? { score: score - t.length / 100, idx } : null;
}
// a row against the query words (all must match). A word "a.b" = "a" in the path of the modules above the row and "b"
// in its name (fzf over paths): "dev.fifo_s" = a fifo_s… signal somewhere below a …dev… module.
// The scope is the path of the groups above the row (its own path without the leaf when it has no groups); the name
// matches as shown or as the dump's leaf (a signal shown under an alias is found by its own name too, without marks).
// The options o (the find group's toggles): cs the case matters (Aa); full a word is the whole name, or with "." the end
// of the full path at a dot (Full); re a RegExp instead of the words (.*), tried on the shown name, the leaf, the full path.
function findRow(r, terms, M, o = {}) {
  const name = r.name, full = r.full || name;
  const scope = r.anc.length ? r.anc.map(id => (M.groups[id] || {}).name || '').join('.') : r.scope != null ? r.scope : full.includes('.') ?
    full.slice(0, full.lastIndexOf('.')) : '';
  const leaf = r.path ? r.path.slice(r.path.lastIndexOf('.') + 1) : '';
  const span = (a, n) => Array.from({ length: n }, (_, i) => a + i);
  if (o.re) {
    const m = o.re.exec(name);
    if (m) return { score: 100 - name.length / 100, idx: span(m.index, m[0].length) };
    return (leaf && o.re.test(leaf)) || o.re.test(full) ? { score: 50 - full.length / 100, idx: [] } : null;
  }
  let score = 0; const idx = [];
  for (const w of terms) {
    if (o.full) {
      const eq = (a, b) => (o.cs ? a === b : a.toLowerCase() === b.toLowerCase());
      if (w.includes('.') ? !(eq(full, w) || (full.length > w.length && eq(full.slice(-w.length - 1), '.' + w))) : !(eq(name, w) ||
        (leaf && eq(leaf, w)))) return null;
      score += 10; if (w.includes('.') || eq(name, w)) idx.push(...span(0, name.length));   // the whole name marked
      continue;
    }
    const k = w.lastIndexOf('.'), sq = k < 0 ? '' : w.slice(0, k).replace(/\./g, ''), nq = k < 0 ? w : w.slice(k + 1);
    const ms = sq ? fuzzy(sq, scope, o.cs) : { score: 0 };
    let mn = nq ? fuzzy(nq, name, o.cs) : { score: 0, idx: [] };
    if (!mn && leaf && leaf !== name) { const ml = fuzzy(nq, leaf, o.cs); if (ml) mn = { score: ml.score - 1, idx: [] }; }
    if (!ms || !mn) return null;
    score += ms.score + mn.score; idx.push(...mn.idx);   // marks inside the shown name
  }
  return { score, idx };
}

/* ---------------- time formatting ---------------- */
const UNITS = [[1e12, 's'], [1e9, 'ms'], [1e6, 'µs'], [1e3, 'ns'], [1, 'ps'], [1e-3, 'fs']];
const UNIT_PS = { fs: 1e-3, ps: 1, ns: 1e3, us: 1e6, 'µs': 1e6, ms: 1e9, s: 1e12 };
function fmtTime(ps, ref, unitRef) { // ref = resolution (axis step, span/1000 …) -> decimals; unitRef (default ref) -> unit
  ref = Math.abs(ref || ps) || 1;
  const uref = Math.abs(unitRef || ref) || 1;
  const [f, u] = UNITS.find(([f]) => uref >= f) || UNITS[UNITS.length - 1];
  const d = Math.max(0, Math.min(3, Math.ceil(-Math.log10(ref / f) - 1e-9)));
  return (ps / f).toFixed(d) + ' ' + u;
}
// every digit down to 1 ps, trailing zeros dropped, in the unit of unitRef (default ps itself): the cursor and the
// bookmarks read the same at any zoom (1234567 ps -> "1.234567 µs")
function fmtExact(ps, unitRef) {
  const uref = Math.abs(unitRef || ps) || 1, [f, u] = UNITS.find(([f]) => uref >= f) || UNITS[UNITS.length - 1];
  // a dump finer than 1 ps: three digits more, down to the fs (two edges 400 fs apart read alike: review 2026-11-22 B-05)
  const sub = Math.abs(ps - Math.round(ps)) > 1e-4 ? Math.max(0, 3 + Math.min(0, Math.round(Math.log10(f)))) : 0;
  let s = (ps / f).toFixed(Math.max(0, Math.round(Math.log10(f))) + sub);
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s + ' ' + u;
}
const trimNum = (v, d = 3) => String(Math.round(v * 10 ** d) / 10 ** d);
// a length of an untimed diagram (a Δ, a cell, a gap): its cycles, no head.tick (that numbers places on the axis, not lengths: B-73)
const cycLen = d => `${trimNum(d)} cycle${Math.abs(d) === 1 ? '' : 's'}`;
// what a page gives that is no time (a marker, a jump, the cursor, a window's end): the line the viewer's log says
const noTime = (what, m, x) => `${what}${m && m.label ? ` "${m.label}"` : ''}: ` +
  `${typeof x === 'string' ? JSON.stringify(x) : String(x)} is not a time: left out`;
// the markers or jumps of a page's opts ({t, …}: a number in model units or "12ns"): t read, one that is no time left out and said
function optTimes(list, what, said) {
  return (Array.isArray(list) ? list : []).flatMap(m => { const t = m && (typeof m.t === 'number' ? m.t : num(parseT(m.t)));
    if (isFinite(t)) return [{ ...m, t }];
    said.push(noTime(what, m, m && m.t)); return []; });
}
// a period (ps) as its frequency, four digits: 40000 -> "25 MHz", 6400 -> "156.3 MHz"
function fmtFreq(ps) {
  const f = 1e12 / ps, [m, u] = [[1e9, 'GHz'], [1e6, 'MHz'], [1e3, 'kHz']].find(([m]) => f >= m) || [1, 'Hz'], v = f / m;
  return trimNum(v, v >= 100 ? 1 : v >= 10 ? 2 : 3) + ' ' + u;
}
function parseT(v) { // "1.5us" -> 1.5e6 (ps); plain numbers are model units
  if (v == null || v === '') return undefined;
  const m = /^\s*(-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(fs|ps|ns|us|µs|ms|s)?\s*$/i.exec(String(v));
  if (!m) return undefined;
  const t = m[2] ? decTimes(m[1], UNIT_PS[m[2].toLowerCase()]) : parseFloat(m[1]);   // (no unit: as it is, a state's number comes back the same)
  return isFinite(t) ? t : undefined;
}
// a time in ps from a decimal text times a unit, its float noise gone (15 significant digits): 1.005 × 1e6 is
// 1004999.9999999999, a hair before the edge at 1005 ns it names (review 2026-11-22 B-11)
function fsRound(t) { return isFinite(t) && t !== 0 ? Number(t.toPrecision(15)) : t; }
// a decimal text times a unit (a power of ten: UNIT_PS) as the nearest double, the point shifted in the text: "5000000000469.953" ns
// is 5000000000469953 ps exactly (fsRound kept 15 digits, 5 ps off from 1e15 ps: check 2026-11-23 L-07); NaN: no number
function decTimes(text, unit) {
  const m = /^\s*([-+]?(?:\d+\.?\d*|\.\d+))(?:e([-+]?\d+))?\s*$/i.exec(String(text)), k = Math.round(Math.log10(unit));
  return m && 10 ** k === unit ? Number(`${m[1]}e${(+(m[2] || 0)) + k}`) : m ? fsRound(parseFloat(text) * unit) : NaN;
}
function niceStep(target, cycles) { // smallest 1-2-5 step >= target
  const e = 10 ** Math.floor(Math.log10(Math.max(target, 1e-9)));
  const s = [1, 2, 5, 10].find(m => m * e >= target - 1e-12) * e;
  return cycles ? Math.max(1, Math.round(s)) : Math.max(1, s);
}

/* ---------------- value decoding (extension signals with "tv") ---------------- */
// radix (per signal "radix", else the "radix" setting): auto (≤6 bits dec, else hex) | hex | dec | signed | bin | oct | ascii
const RADIX = ['auto', 'hex', 'dec', 'signed', 'bin', 'oct', 'ascii', 'float'];
// a radix: one of RADIX, or fixed point "q<F>" / "sq<F>" (unsigned / signed, F fraction bits: q8, sq15)
const isRadix = r => RADIX.includes(r) || /^s?q\d{1,3}$/.test(String(r));
// a number as C's %.<p>g (also tools/vcd2wavedrom.py: the same text): fixed between 1e-5 and 1e<p>, else d.ddde±x
function gfmt(f, p = 7) {
  if (Number.isNaN(f)) return 'nan';
  if (!isFinite(f)) return f < 0 ? '-inf' : 'inf';
  if (f === 0) return Object.is(f, -0) ? '-0' : '0';
  const e = Math.floor(Math.log10(Math.abs(Number(f.toPrecision(p)))));
  const trim = s => (s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s);
  if (e >= -4 && e < p) return trim(f.toFixed(Math.max(0, p - 1 - e)));   // C's %g: exponential below 1e-4
  const [m, x] = f.toExponential(p - 1).split('e');
  return trim(m) + 'e' + (x[0] === '-' ? '-' : '+') + x.replace(/^[+-]/, '').padStart(2, '0');
}
// IEEE 754 of a w-bit pattern (16, 32, 64), else null
function toFloat(n, w) {
  if (w === 64) { const d = new DataView(new ArrayBuffer(8)); d.setBigUint64(0, n); return d.getFloat64(0); }
  if (w === 32) { const d = new DataView(new ArrayBuffer(4)); d.setUint32(0, Number(n)); return d.getFloat32(0); }
  if (w === 16) { const h = Number(n), s = h >> 15 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023;
    return e === 0 ? s * m * 2 ** -24 : e === 31 ? (m ? NaN : s * Infinity) : s * (1 + m / 1024) * 2 ** (e - 15); }
  return null;
}
// a value's key in an enum table (decimal, as the JSON has it): exact past 2^53 too (Verilator's 64-bit enums)
const enumKey = h => (h.length <= 13 ? String(parseInt(h, 16)) : BigInt('0x' + h).toString());
function decode(sig, v, radix) {
  if (v === undefined) return '?';
  if (/[xz]/i.test(v)) return (sig.radix || radix) === 'bin' ? [...v].map(c => (/[xz]/i.test(c) ? c.repeat(4) : parseInt(c, 16).toString(2)
    .padStart(4, '0'))).join('').slice(-(sig.width || 1)) : v;   // whole nibbles x / z: bin spells them out
  const e = sig.enum || ENUMS[sig.full] || ENUMS[sig.name];
  if (e && v) { const n = enumKey(v); if (e[n] !== undefined) return e[n]; }
  const w = sig.width || 1, big = () => BigInt('0x' + (v || '0')) & ((1n << BigInt(w)) - 1n);   // a value wider than the signal: its low bits
  const r = sig.radix || radix, q = /^(s?)q(\d+)$/.exec(r || '');
  if (q) {   // fixed point: the value / 2^F exactly (the F decimals of 1/2^F: the fraction times 5^F), trailing zeros left out
    let n = big(); const m = 1n << BigInt(w); if (q[1] && w > 1 && n >= m >> 1n) n -= m;
    const F = BigInt(q[2]), neg = n < 0n, a = neg ? -n : n, ip = a >> F, fp = a & ((1n << F) - 1n);
    const frac = fp ? '.' + (fp * 5n ** F).toString().padStart(Number(F), '0').replace(/0+$/, '') : '';
    return (neg ? '-' : '') + ip + frac;
  }
  switch ({ unsigned: 'dec', sdec: 'signed' }[r] || r) {
    case 'float': { const f = toFloat(big(), w); if (f != null) return gfmt(f, w === 64 ? 15 : w === 16 ? 4 : 7); break; }
    case 'dec': return big().toString();
    case 'signed': { const n = big(), m = 1n << BigInt(w); return String(w > 1 && n >= m >> 1n ? n - m : n); }
    case 'bin': return big().toString(2).padStart(w, '0');
    case 'oct': return '0o' + big().toString(8);
    case 'hex': return '0x' + v.toUpperCase();
    case 'ascii': if (!v) return '""'; return '"' + (v.length % 2 ? '0' + v : v).match(/../g).map(h => parseInt(h, 16)).filter((c, i, a) => c ||
      i === a.length - 1)
      .map(c => (c >= 32 && c < 127 ? String.fromCharCode(c) : '.')).join('') + '"';
  }
  if (w <= 6) return String(parseInt(v, 16));
  return '0x' + v.toUpperCase();
}
// bus label of transition o with the radix in effect (re-decoded only when the radix changes)
const vtext = (s, o, radix) => { if (o.raw == null) return o.v; const r = s.radix || radix || 'auto';
  if (s.dupOf) return o.bits && r === 'bin' ? o.bits : decode(s, o.raw, r);   // a copy shares the changes, not the memo: another radix, no enum
  if (r !== o.rk) { o.rk = r; o.vr = o.bits && r === 'bin' ? o.bits : decode(s, o.raw, r); } return o.vr; };

// the change of a row's value from one cursor to the other (a at the first, b at the second, changes of its tr): a bit ↑ ↓ =, a number of a
// bus or a counter b − a modulo 2^width with + (in its radix: hex, bin, oct, else decimal; signed: as signed), a float or a fixed point
// the difference of the values, a real the difference, ascii and an enum's names a → b; x / z or none: ?; the same: =; both: the
// other form after it too, "+0xc0 (−0x40)" (the title)
function cursorDiff(s, a, b, radix, both = false) {
  if (!a || !b) return '?';
  if (a.k !== '=' || b.k !== '=') { if (a.k === b.k && a.k !== 'x' && a.k !== 'z') return '=';
    return a.k === '0' && b.k === '1' ? '↑' : a.k === '1' && b.k === '0' ? '↓' : '?'; }
  if (a.raw == null || b.raw == null) {   // a real, a string, a WaveJSON data value ("0x40": a hex number, not 0; review 2026-12-02)
    const hx = v => /^0x[0-9a-f_]+$/i.test(String(v)), num = v => (hx(v) ? parseInt(String(v).slice(2).replace(/_/g, ''), 16) : parseFloat(v));
    const x = num(a.v), y = num(b.v), h = hx(a.v) && hx(b.v);
    const d = Math.abs(y - x);
    return a.v === b.v ? '=' : isFinite(x) && isFinite(y) ? (y - x >= 0 ? '+' : '−') + (h ? '0x' + d.toString(16) : trimNum(d, 6)) : '≠'; }
  if (/[xz]/i.test(a.raw + b.raw)) return '?';
  if (a.raw === b.raw) return '=';
  const e = s.enum || ENUMS[s.full] || ENUMS[s.name], r = s.radix || radix || 'auto';
  if (e && !s.dupOf && !s.radix) return `${vtext(s, a, radix)} → ${vtext(s, b, radix)}`;   // its names (no radix of its own)
  const real = x => { const y = parseFloat(decode(s, x, r)); return isFinite(y) ? y : NaN; };
  if (r === 'float' || /^s?q\d+$/.test(r)) { const x = real(a.raw), y = real(b.raw);   // its values' difference
    return isFinite(x) && isFinite(y) ? (y - x === 0 ? '=' : (y - x > 0 ? '+' : '−') + trimNum(Math.abs(y - x), 6)) : '≠'; }
  if (r === 'ascii') { const t = x => decode(s, x, 'ascii').replace(/^"|"$/g, ''); return `${t(a.raw)} → ${t(b.raw)}`; }
  const w = BigInt(s.width || 1), m = 1n << w, d = ((BigInt('0x' + b.raw) - BigInt('0x' + a.raw)) % m + m) % m;
  const num = n => (r === 'hex' || r === 'auto' ? '0x' + n.toString(16) : r === 'bin' ? '0b' + n.toString(2) : r === 'oct' ? '0o' + n.toString(8) : String(n));
  const up = '+' + num(d), down = '−' + num(m - d), neg = r === 'signed' && d >= m >> 1n;
  return (neg ? down : up) + (both && w > 1n ? ` (${neg ? up : down})` : '');
}
// where JSON.parse stopped in a text -> {line, col (1 the first), text: that line}, from its message (V8: "… at position 12
// (line 2 column 5)", Firefox: "… at line 2 column 5 …"; an end too soon: the end), null when it says no place (Safari)
function jsonWhere(text, e) {
  const m = String((e && e.message) || ''), lc = /line (\d+) column (\d+)/.exec(m), pos = /position (\d+)/.exec(m), lines = String(text).split('\n');
  let line, col;
  if (lc) { line = +lc[1]; col = +lc[2]; }
  else if (pos) { const b = String(text).slice(0, +pos[1]).split('\n'); line = b.length; col = b[b.length - 1].length + 1; }
  else if (/end of (JSON )?(input|data)|unexpected EOF/i.test(m)) { line = lines.length; col = lines[line - 1].length + 1; }
  else return null;
  return { line, col, text: (lines[line - 1] || '').replace(/\r$/, '') };
}
// JSON.parse with the place of an error: Error "<name>: <what> at line L, column C" whose .json is {name, msg, line, col,
// text} (the log shows the line and a caret under the column)
function jsonParse(text, name = 'JSON', what = 'not JSON') {
  if (!String(text).trim()) { const e = new Error(`${name}: ${what}: the file is empty`); e.json = { name, msg: 'the file is empty' }; throw e; }
  try { return JSON.parse(text); } catch (x) {
    const w = jsonWhere(text, x), msg = String(x.message).replace(/^JSON\.parse: /, '').replace(/ (in JSON )?at (position \d+|line \d+ column \d+).*$/, '');
    const e = new Error(`${name}: ${what}${w ? ` at line ${w.line}, column ${w.col}` : ''}: ${msg}`);
    e.json = Object.assign({ name, msg }, w); throw e;
  }
}

/* ---------------- parser: WaveJSON -> model ---------------- */
function parseText(txt) {
  try { return JSON.parse(txt); } catch (e) {
    // WaveDrom editor syntax (unquoted keys, single quotes, trailing commas) — evaluated like stock WaveDrom does
    return Function('"use strict"; return (' + txt + '\n);')();
  }
}
function cycMap(tm) { // cycle -> model time; "skip": [[k, n]] = the char at index k ('|') stands for n cycles
  if (!tm) return c => c;
  const t0 = num(tm.t0) || 0, cy = num(tm.cycle) || 1, skip = (tm.skip || []).slice().sort((a, b) => a[0] - b[0]);
  return c => {
    let extra = 0;
    for (const [k, n] of skip) { if (c >= k + 1) extra += n - 1; else if (c > k) extra += (c - k) * (n - 1); }
    return t0 + (c + extra) * cy;
  };
}
const WAVE_CHARS = new Set('01xzpnPNhlHLud=23456789.|');
function parseWave(s, C) {
  const per = num(s.period) || 1, ph = num(s.phase) || 0, wave = String(s.wave || '');
  const data = Array.isArray(s.data) ? s.data.map(flatText) : (s.data != null ? String(s.data).trim().split(/\s+/) : []);
  const tr = [], gaps = [];
  let di = 0, last = null, clk = null;
  const push = (c, o) => { o.t = C(c); tr.push(o); last = o; };
  const level = (c, k, s, a) => { if (!last || last.k !== k) push(c, { k, s, a }); };
  const clock = (c0, ch) => { // one clock period per char: p/P rise at the cell start, n/N fall
    const up = ch === 'p' || ch === 'P';
    level(c0, up ? '1' : '0', true, ch === 'P' || ch === 'N');
    level(c0 + per / 2, up ? '0' : '1', true, false);
  };
  for (let i = 0; i < wave.length; i++) {
    const ch = wave[i], c0 = i * per - ph;
    if (ch === '|') gaps.push(C(c0 + per / 2));
    if (ch === '.' || ch === '|' || !WAVE_CHARS.has(ch)) { if (clk) clock(c0, clk); continue; }
    clk = null;
    if ('pnPN'.includes(ch)) { clk = ch; clock(c0, ch); }
    else if (ch === '0' || ch === '1' || ch === 'u' || ch === 'd' || ch === 'x' || ch === 'z') level(c0, ch, false, false);
    else if ('hlHL'.includes(ch)) level(c0, 'hH'.includes(ch) ? '1' : '0', true, ch === 'H' || ch === 'L');
    else {
      const k = di++, hx = Array.isArray(s.raw) ? s.raw[k] : undefined, b = typeof hx === 'string' && hx.startsWith("'b") ? hx.slice(2) : null;
      push(c0, Object.assign({ k: '=', v: data[k] ?? '', hex: b ? hexOf(b) : hx, c: ch === '=' ? 2 : +ch, s: false }, b ? { bits: b } : {}));
    }
  }
  return { tr, gaps, end: wave.length * per - ph };
}
// a value's bits, MSB first, w long: '0' '1' 'x' 'z' (a bus's hex raw, a bit's level)
function bitsOf(o, w) {
  if (!o) return 'x'.repeat(w);
  if (o.k !== '=') return (o.k === '0' || o.k === '1' || o.k === 'z' ? o.k : 'x').repeat(w);
  if (o.bits) return o.bits.length >= w ? o.bits.slice(o.bits.length - w) : o.bits.padStart(w, '0');   // known bits among x / z
  // WaveDrom data: 0x.. or a number
  const v = String(o.v ?? ''), h = String(o.raw ?? o.hex ?? (/^0x[0-9a-f_]+$/i.test(v) ? v.slice(2).replace(/_/g,
    '') : /^\d+$/.test(v) ? BigInt(v).toString(16) : '')).toLowerCase();
  if (!/^[0-9a-fxz]+$/.test(h)) return 'x'.repeat(w);
  const b = [...h].map(c => (c === 'x' || c === 'z' ? c.repeat(4) : parseInt(c, 16).toString(2).padStart(4, '0'))).join('');
  return b.length >= w ? b.slice(b.length - w) : b.padStart(w, b[0] === 'x' || b[0] === 'z' ? b[0] : '0');
}
const hexOf = bits => { const p = bits.padStart(Math.ceil(bits.length / 4) * 4, '0'); let out = '';
  for (let i = 0; i < p.length; i += 4) { const n = p.slice(i, i + 4); out += /x/.test(n) ? 'x' : /z/.test(n) ? (n === 'zzzz' ? 'z' : 'x') : parseInt(n,
    2).toString(16); }
  return out; };
// true when hex would lose bits: a nibble with an x or z that is not all x or all z ("10x1": hex x)
const mixedBits = bits => { const p = bits.padStart(Math.ceil(bits.length / 4) * 4, '0');
  for (let i = 0; i < p.length; i += 4) { const n = p.slice(i, i + 4); if (/[xz]/.test(n) && n !== 'xxxx' && n !== 'zzzz') return true; }
  return false; };
// a vector's value from its bits: x / z when all of them are, else its hex, the bits kept too when the hex loses some
const bitsVal = bits => (/^x+$/.test(bits) ? { k: 'x' } : /^z+$/.test(bits) ? { k: 'z' } : Object.assign({ k: '=', raw: hexOf(bits) },
  mixedBits(bits) ? { bits } : {}));
// a struct's whole value: its parts' bits put together (the first part the MSB) at every change of any of them
function joinBits(g, parts) {
  const w = parts.reduce((n, p) => n + (p.width || 1), 0), ts = [...new Set(parts.flatMap(p => p.tr.map(o => o.t)))].sort((a, b) => a - b), tr = [];
  const sig = { type: 'sig', name: g.name, full: g.path, path: g.path, depth: g.depth, anc: g.anc, width: w, tr, gaps: [], struct: true, src: {} };
  for (const t of ts) {
    const bits = parts.map(p => bitsOf(p.tr[lastLE(p.tr, t)], p.width || 1)).join('');
    const o = bitsVal(bits);
    if (o.k === '=') { o.c = 2; o.v = decode(sig, o.raw); o.bad = /[xz]/.test(o.raw); }
    const L = tr[tr.length - 1]; if (L && L.k === o.k && L.raw === o.raw && L.bits === o.bits) continue;
    o.t = t; tr.push(o);
  }
  return sig;
}
// the parts of a struct group, its first field first: its signals and its structs' whole values (sub: a struct's whole)
function structParts(M, g, sub = x => x.sig) {
  return M.rows.filter(r => r.anc.length === g.anc.length + 1 && r.anc[g.anc.length] === g.id && (r.type === 'sig' ? r.tr && !r.same : r.type === 'group'))
    .map(r => (r.type === 'group' ? sub(r) : r)).filter(Boolean);
}
// a field [msb:lsb] of a packed vector as a row of its own (its name under the vector's, its radix, its labels)
function fieldRow(sig, f, depth, anc) {
  const msb = num(f && f.msb), lsb = num(f && (f.lsb ?? f.msb)); if (!f || !f.name || !isFinite(msb) || !isFinite(lsb)) return null;
  if (msb < lsb || lsb < 0 || msb >= (sig.width || 1)) {   // outside the vector: said, and left out (it would read past it: NaN)
    console.warn(`wavelens: ${sig.full}: field ${f.name} [${msb}:${lsb}] is not inside the ${sig.width || 1}-bit vector (msb first, lsb 0): left out`);
    return null;
  }
  const w = msb - lsb + 1, r = { type: 'sig', name: String(f.name), depth, anc, width: w, enum: f.enum, radix: f.radix, path: null, src: f, fromTv: !!sig.tv,
    full: sig.full + '.' + f.name, field: [msb, lsb], tr: [], gaps: [], of: sig };
  for (const o of sig.tr) {
    const b = bitsOf(o, sig.width), fb = b.slice(b.length - 1 - msb, b.length - lsb);
    const n = w === 1 ? { k: /^[01z]$/.test(fb) ? fb : 'x' } : bitsVal(fb);
    if (n.k === '=') { n.v = decode(r, n.raw); n.bad = /[xz]/.test(n.raw); const e = r.enum || ENUMS[r.full] || ENUMS[r.name], k = parseInt(n.raw, 16);
      n.c = e && !isNaN(k) ? 3 + (k % 7) : 2; }
    const L = r.tr[r.tr.length - 1]; if (L && L.k === n.k && L.raw === n.raw && L.bits === n.bits) continue;
    n.t = o.t; r.tr.push(n);
  }
  return r;
}
// a vector unfolded into its bits (the viewer's Bits): a bus with values of bits, not a real or a string
const isVec = r => !!r && r.type === 'sig' && !!r.tr && (r.width || 1) > 1 && r.kind !== 'real' && r.kind !== 'string';
// the changes of every bit of a vector at once, MSB first: one pass over its changes
function bitTrs(sig) {
  const w = sig.width || 1, trs = Array.from({ length: w }, () => []);
  for (const o of sig.tr) {
    const b = bitsOf(o, w);
    for (let j = 0; j < w; j++) { const c = b[j], k = c === '0' || c === '1' || c === 'z' ? c : 'x', a = trs[j];
      if (!a.length || a[a.length - 1].k !== k) a.push({ k, t: o.t }); }
  }
  return trs;
}
// its bits as rows (MSB first), named "[i]" under it, full "vec[i]": fields [i:i] of it, their changes read again when
// the vector's are new (a lazy dump read later)
function bitRows(sig) {
  const w = sig.width || 1; let from = null, trs = [];
  const get = j => { if (from !== sig.tr) { from = sig.tr; trs = bitTrs(sig); } return trs[j]; };
  return Array.from({ length: w }, (_, j) => {
    const i = w - 1 - j, at = i + (sig.slice ? sig.slice[1] : 0);   // (a slice's bits by the bus's numbers)
    const r = { type: 'sig', name: `[${at}]`, full: `${sig.full}[${i}]`, path: null, width: 1, depth: sig.depth + 1, anc: sig.anc,
      gaps: [], src: {}, fromTv: !!sig.tv, field: [i, i], bit: i, of: sig };
    Object.defineProperty(r, 'tr', { get: () => get(j), enumerable: true });
    return r;
  });
}
// Duplicate: a signal's row again, under it: the changes, the place and the path read through to the signal (a large dump's
// read later, a compare's swap come with them), the name, the radix, the analog form, the enum table its own; "data#2" in every list
function dupRow(s, n) {
  const e = s.enum || ENUMS[s.full] || ENUMS[s.name];
  return Object.assign(Object.create(s), { dupOf: s, dupN: n, full: `${s.full}#${n}`, name: `${s.name} #${n}`, enum: e, enum0: e, radix: s.radix,
    analog: s.analog, an: null });
}
const dupId = id => { const m = /^(.+)#([1-9]\d*)$/.exec(id); return m && +m[2] > 1 ? { of: m[1], n: +m[2] } : null; };
// Duplicate ▸ Bits…: bits [msb:lsb] of a bus as a row under it, "PADDR[7:4]" (an address decode, a nibble, a byte lane): its changes read
// through the bus's (a large dump's read later too), a radix, an analog form and a colour of its own
function sliceRow(s, msb, lsb) {
  const nm = `[${msb}:${lsb}]`; let from = null, tr = [];
  const r = Object.assign(Object.create(s), { dupOf: s, dupN: 0, slice: [msb, lsb], field: [msb, lsb], full: s.full + nm, name: s.name + nm,
    width: msb - lsb + 1, enum: undefined, enum0: undefined, radix: undefined, analog: false, an: null });
  Object.defineProperty(r, 'tr', { get: () => { if (from !== s.tr) { from = s.tr; tr = fieldRow(s, { name: nm, msb, lsb }, 0, []).tr; } return tr; },
    enumerable: true });
  return r;
}
const sliceId = id => { const m = /^(.+)\[(\d+):(\d+)\]$/.exec(id); return m ? { of: m[1], msb: +m[2], lsb: +m[3] } : null; };
// a slice of a bus: [msb, lsb] of [7, 4], "7:4" -> [msb, lsb], null: not one
const sliceOf = x => { const a = Array.isArray(x) ? x : typeof x === 'string' && /^\s*\d+\s*:\s*\d+\s*$/.test(x) ? x.split(':') : null;
  return a && a.length === 2 && a.every(n => Number.isInteger(+n) && +n >= 0) ? [+a[0], +a[1]] : null; };
// what a row stands for: the signal under its row in your group, under a copy
const rowBase = r => { const o = r.orig || r; return o.dupOf || o; };
// the width after a name: a vector's [w-1:0], a field's place in its vector [msb:lsb], a struct's whole value's; none
// for a bit, a real, a string
const widthTag = r => { const s = r && r.type === 'group' ? r.sig : r;
  if (!isVec(s) || (r.type === 'sig' && (r.bit != null || r.slice))) return '';   // (a slice's name has it)
  return s.field && r === s ? `[${s.field[0]}:${s.field[1]}]` : `[${s.width - 1}:0]`; };
function parseTV(s, sig) { // extension: exact transitions [[time, value], …]; bit values 0/1/x/z, bus values hex or "'b" + bits;
  // "kind": "real" / "string": the values are texts shown as they are (a real's number, a string), null unknown
  const tv = s.tv || [], text = s.kind === 'real' || s.kind === 'string';
  sig.width = num(s.width) || (!text && tv.every(([, v]) => /^[01xz]$/i.test(String(v))) ? 1 : 8); sig.tv = true;
  const tr = [];
  for (const [t, v0] of tv) {
    const v = String(v0).toLowerCase(); let o;
    if (text) o = v0 == null ? { k: 'x' } : { k: '=', v: String(v0), c: 2 };
    else if (sig.width === 1) o = { k: v === '1' ? '1' : v === '0' ? '0' : v === 'z' ? 'z' : 'x' };
    else if (/^x+$/.test(v)) o = { k: 'x' };
    else if (/^z+$/.test(v)) o = { k: 'z' };
    else {   // hex, or "'b" and binary digits: known bits among x / z (vcdHex)
      const b = /^'b[01xz]+$/.test(v) ? v.slice(2) : null, h = b ? hexOf(b) : v, e = sig.enum || ENUMS[sig.full] || ENUMS[sig.name], n = parseInt(h, 16);
      o = { k: '=', raw: h, v: decode(sig, h), bad: /[xz]/.test(h),
        c: /^[2-9]$/.test(String(s.color)) ? +s.color : (e && !isNaN(n) ? 3 + (n % 7) : 2) };
      if (b) o.bits = b;
    }
    const L = tr[tr.length - 1];
    if (L && L.k === o.k && L.raw === o.raw && L.v === o.v && L.bits === o.bits) continue;
    o.t = num(t); tr.push(o);
  }
  return { tr, gaps: [] };
}
function parseEdge(str) { // "a~>b label": from node, shape, to node, label
  const m = /^(\S)(\S*?)(\S)(?:\s+(.*))?$/.exec(String(str).trim());
  if (!m) return null;
  const sh = m[2], plus = sh === '+';
  return { from: m[1], to: m[3], label: m[4] || '', as: plus || sh.startsWith('<'), ae: plus || sh.endsWith('>'),
    shape: plus ? '-' : (sh.replace(/^</, '').replace(/>$/, '') || '-') };
}
function parse(src) {
  if (src && src.__wavelens) return src;
  const j = typeof src === 'string' ? parseText(src) : src;
  if (!j || !Array.isArray(j.signal)) throw new Error('WaveJSON needs a "signal" array');
  const tm = j.time || null, C = cycMap(tm);
  const M = { __wavelens: true, src: j, timed: !!tm, rows: [], groups: {}, nodes: {}, edges: [],
    title: flatText(j.head && j.head.text), foot: flatText(j.foot && j.foot.text),
    tick: j.head && j.head.tick != null ? num(j.head.tick) : null, every: (j.head && num(j.head.every)) || 1,
    tock: j.foot && j.foot.tock != null ? num(j.foot.tock) : null, hscale: (j.config && num(j.config.hscale)) || 1,
    theme: j.config && j.config.theme, colors: (j.config && j.config.colors) || null, cfg: j.config || {} };
  warnKeys(M.cfg, 'WaveJSON "config"');
  let cyc = 0, tmin = Infinity, tmax = -Infinity, gid = 0;
  // extension "same": "path" = the transitions of the signal with that "path" or "abs" (one net seen at several levels). "abs": where a row is in
  // the dump, for the names that look for it; unlike "path" it does not name the row, so a row is called the same whatever the others' waves
  const byPath = {}, key = it => it.path || it.abs;
  const collect = a => a.forEach(it => { if (Array.isArray(it)) collect(it); else if (it && key(it) && it.tv) byPath[key(it)] = it.tv; });
  collect(j.signal);
  const walk = (arr, depth, anc) => {
    for (let it of arr) {
      if (Array.isArray(it)) {
        const named = typeof it[0] === 'string', label = named ? it[0] : '';
        if (label) {
          const g = { type: 'group', name: label, depth, anc, id: gid++, path: anc.map(id => M.groups[id].name).concat(label).join('.') };
          g.full = g.path;
          M.groups[g.id] = g; M.rows.push(g);
          walk(it.slice(1), depth + 1, anc.concat(g.id)); g.last = M.rows.length - 1;
        } else walk(named ? it.slice(1) : it, depth, anc);
      } else if (it && typeof it === 'object' && (it.wave != null || it.tv || it.same)) {
        if (!it.tv && it.same && byPath[it.same]) it = Object.assign({}, it, { tv: byPath[it.same] });
        const sig = { type: 'sig', name: flatText(it.name), depth, anc, width: 1, enum: it.enum, radix: it.radix || it.fmt, style: it.style, path: it.path,
          src: it,
          stroke: it.stroke || (typeof it.color === 'string' && !/^[2-9]$/.test(it.color) ? it.color : undefined), fill: it.fill, enumColors: it.enumColors,
            analog: it.analog,
          kind: it.kind, height: num(it.height) || undefined };
        if (it.lazy) sig.lazy = true;   // a large dump read as it is needed: its changes come later (fillRows)
        sig.full = it.path || anc.map(id => M.groups[id].name).concat(sig.name).join('.');
        const r = it.tv ? parseTV(it, sig) : parseWave(it, C);
        if (!it.tv && num(it.width) > 1) sig.width = num(it.width);   // a clock-sampled bus: its width (signed search, analog, fields)
        sig.tr = r.tr; sig.gaps = r.gaps;
        // a clock-sampled row's values just before its edges where they are not the cell before ("pre" [[cell, value]]: the
        // assertions sample them; vcd2wavedrom.py, review 2026-11-22 B-33): by the edge's time
        if (!it.tv && Array.isArray(it.pre)) sig.pre = new Map(it.pre.filter(p => Array.isArray(p) && p.length === 2).map(([k, v]) => [C(num(k)), String(v)]));
        if (r.end != null) { cyc = Math.max(cyc, r.end); sig.end = C(r.end); }
        if (sig.tr.length) { if (it.tv) tmin = Math.min(tmin, sig.tr[0].t); tmax = Math.max(tmax, sig.tr[sig.tr.length - 1].t); }
        if (it.node && !it.tv) {
          const per = num(it.period) || 1, ph = num(it.phase) || 0;
          [...String(it.node)].forEach((ch, i) => { if (ch !== '.') M.nodes[ch] = { t: C(i * per - ph), row: sig }; });
        }
        if (Array.isArray(it.fields) && it.fields.length && sig.width > 1) {   // a packed struct: a group of its fields, the whole value on its row
          const g = { type: 'group', name: sig.name, depth, anc, id: gid++, path: sig.full, full: sig.full, kind: 'struct', sig };
          M.groups[g.id] = g; M.rows.push(g);
          for (const f of it.fields) { const fr = fieldRow(sig, f, depth + 1, anc.concat(g.id)); if (fr) M.rows.push(fr); }
          g.last = M.rows.length - 1;
        } else M.rows.push(sig);
      } else M.rows.push({ type: 'space', name: it && it.name ? flatText(it.name) : '', depth, anc });
    }
  };
  walk(j.signal, 0, []);
  // extension "scopes": {group path: "struct" | "union" | "interface"} (vcd2wavedrom.py from the dump's scope types): the
  // group says so; a struct's (union's) row carries its whole value, its fields put together in their order (MSB first)
  const kinds = j.scopes || {};   // a value: "struct" or {kind, width} (its width in the dump: a whole value only from every bit)
  for (const g of Object.values(M.groups)) { const k = kinds[g.path]; if (!g.kind && k) { g.kind = typeof k === 'string' ? k : k.kind;
    if (k.width) g.bits = num(k.width); } }
  const done = new Set(), whole = g => {
    if (done.has(g) || g.sig) return g.sig; done.add(g);
    if (g.kind !== 'struct' && g.kind !== 'union') return null;
    const parts = structParts(M, g, whole);
    const w = parts.reduce((n, p) => n + (p.width || 1), 0);
    if (g.kind === 'struct' && parts.length && (!g.bits || w === g.bits)) g.sig = joinBits(g, parts);
    else if (g.kind === 'struct' && parts.length) g.partial = [w, g.bits];   // some fields not shown: no whole value
    return g.sig;
  };
  Object.values(M.groups).forEach(whole);
  M.edges = (j.edge || []).map(parseEdge).filter(Boolean);
  M.t0 = Math.min(C(0), tmin); // like stock WaveDrom, a positive phase is clipped at cycle 0
  M.t1 = Math.max(C(cyc), tm && tm.t1 != null ? num(tm.t1) : -Infinity, isFinite(tmax) ? tmax : -Infinity);
  if (!(M.t1 > M.t0)) M.t1 = M.t0 + (tm ? num(tm.cycle) || 1 : 1);
  // times past 2^53 ps (about 2.5 hours, or a dump that starts late): no longer whole numbers here, so a step of the axis
  // or a cycle no longer moves time and the viewer hung its tab (review 2026-11-28 B-38): said, not drawn
  if (!(M.t1 > M.t0) || timeTooFar(M.t0, M.t1)) throw new Error(timeTooFar(M.t0, M.t1));
  M.cycle = tm ? num(tm.cycle) || (M.t1 - M.t0) / 40 : 1;
  // the markers, jumps and cursor of the document: one that is no time left out, said in M.dropped (the viewer's log, B-71, B-72)
  M.dropped = [];
  const mt = m => (m.cycle != null ? C(num(m.cycle)) : num(parseT(m.t)));
  const timed = (list, what) => (Array.isArray(list) ? list : []).filter(m => m && typeof m === 'object' && isFinite(mt(m)) ||
    void M.dropped.push(noTime(what, m, m && typeof m === 'object' ? m.cycle ?? m.t : m)));
  M.markers = timed(j.markers, 'a marker').map(m => pageMark({ t: mt(m), label: m.label || '', color: colorOk(m.color), signal: m.signal || null,
    lift: m.lift }));
  M.jumps = j.jumps ? timed(j.jumps, 'a jump').map(m => ({ t: mt(m), span: num(parseT(m.span)) || (M.t1 - M.t0) / 5, label: m.label || '' })) : null;
  M.cursor = j.cursor != null ? num(parseT(j.cursor)) : null;
  if (M.cursor != null && !isFinite(M.cursor)) { M.dropped.push(noTime('the cursor', null, j.cursor)); M.cursor = null; }
  M.bookmarks = bmNorm(j.bookmarks); M.arrows = arNorm(j.arrows, j.bookmarks); M.spans = spanNorm(j.spans);
  M.compare = cmpNorm(j.compare); M.measures = Array.isArray(j.measures) ? j.measures : [];
  return M;
}
// lazy rows (a large dump read as it is needed, "lazy": the id codes of a signal not read yet): the WaveJSON signals read
// later (their path, their tv) onto their rows, the fields of a vector and a struct's whole value made again -> the rows.
// win (codesWin): the answer was a window of the dump; a row reduced in it, or of a window that is not the whole dump,
// holds its changes in part (r.part, partOf): r.tr then has the value at part.a, the changes up to part.b, and of each
// dense span (more changes than the reader kept) only its last change; the summary over the whole dump kept as r.sum
// only: rows read again (a detail window of part rows), lazy or not; asked: the id codes read (a row with a code not among
// them is not filled: an answer holds every $var of a code asked, a bus declared bit by bit one of whose bits is an alias of
// a signal asked holds that bit only, review 2026-11-28 B-05).
// A rule of the model: a row's changes are never changed in place — whoever gives a row other changes (this, compare's B,
// a window read) gives it a new array r.tr; the caches keyed by that array (sva.js EDGE_TIMES, the measures, riseTimes)
// rely on it (review 2026-12-02 A-06)
function fillRows(M, sigs, win = null, only = null, asked = null) {
  const by = new Map(sigs.filter(s => s && s.path && s.tv).map(s => [s.path, s])), got = new Set();
  // a packed struct of the types (.sv, the config): its signal is its group's, not a row of the list (review 2026-11-13 B-03)
  const own = Object.values(M.groups).filter(g => g.kind === 'struct' && g.sig && !g.sig.struct && g.sig.src).map(g => g.sig);
  for (const r of M.rows.concat(own)) {
    if (r.type !== 'sig' || r.field || !(r.lazy || (only && only.has(r)))) continue;
    const s = by.get(r.path); if (!s || (asked && r.src.lazy && r.src.lazy.some(c => !asked.has(c)))) continue;
    const w = r.width; r.src.tv = s.tv; r.tr = parseTV(r.src, r).tr; r.width = w; r.lazy = false; r.unread = null; got.add(r);
    r.part = win ? winPart(win, r.src.lazy || [], M) : null;
    if (!r.part) r.sum = null;   // the whole dump read whole: a row as any other
    else if (r.part.whole) r.sum = { tr: r.tr, part: r.part };   // the summary, kept: a detail window falls back to it
  }
  if (!got.size) return [];
  rowsMade(M, got);
  return [...got];
}
// the changes of the rows got are others (read late, or the second dump's: diff.js): the fields of a vector and a struct's
// whole value made again
function rowsMade(M, got) {
  for (const r of M.rows) if (r.field && got.has(r.of)) { const f = fieldRow(r.of, r.src, r.depth, r.anc); if (f) { r.tr = f.tr; r.an = null; } }
  // a struct of the dump's scopes (the innermost first): its whole value once every part has its changes
  for (const g of Object.values(M.groups).sort((a, b) => b.depth - a.depth)) {
    if (!g.sig || !g.sig.struct) continue;
    const kids = M.rows.slice(M.rows.indexOf(g) + 1, g.last + 1);
    if (!kids.some(r => got.has(r)) || kids.some(r => r.lazy)) continue;
    g.sig.tr = joinBits(g, structParts(M, g)).tr; g.sig.an = null;
    // a member held in part (a large dump's window or summary): the whole value is no more exact than its parts (review B-05)
    const ps = kids.map(r => r.type === 'sig' && r.part).filter(Boolean);
    g.sig.part = !ps.length ? null : { a: Math.max(...ps.map(p => p.a)), b: Math.min(...ps.map(p => p.b)), step: Math.max(...ps.map(p => p.step || 0)),
      dense: ps.flatMap(p => p.dense).sort((x, y) => x[0] - y[0]), n: Math.max(...ps.map(p => p.n || 0)), whole: ps.every(p => p.whole),
      exact: ps.every(p => p.exact) };
  }
}
// The window of an answer of sva vcd --codes --from --to --lod (its line "$comment sva window FROM TO STEP INDEX=CHANGES:
// BUCKET*COUNT/RISES,... $end", times in the dump's unit) -> { from, to, step (ps), red: Map of the reduced variables by
// their index (an id code's number: codeIndex) -> { n: its changes in the window, dense: [[bucket, count, rises]] } };
// null: no window (a whole read: an older reader, a plain page)
function codesWin(text) {
  const m = /\$comment sva window (\d+) (\d+) (\d+)((?: \S+)*) \$end/.exec(text); if (!m) return null;
  const ts = /\$timescale\s+(\d+)\s*(fs|ps|ns|us|ms|s)\b/.exec(text);
  const u = ts ? +ts[1] * { fs: 1e-3, ps: 1, ns: 1e3, us: 1e6, ms: 1e9, s: 1e12 }[ts[2]] : 1, red = new Map();
  for (const w of m[4].split(' ').filter(Boolean)) {
    const [idx, rest = ''] = w.split('='), [n, list = ''] = rest.split(':');
    const bucket = x => { const [i, c = ''] = x.split('*'), [k, r] = c.split('/'); return [+i, +k, +r]; };
    red.set(+idx, { n: +n, dense: list.split(',').filter(Boolean).map(bucket) });
  }
  return { from: +m[1] * u, to: +m[2] * u, step: +m[3] * u, red };
}
// an id code's number (sva's index of a variable: base 94 over ! .. ~, the first character the lowest digit)
const codeIndex = c => { let n = 0; for (let i = c.length - 1; i >= 0; i--) n = n * 94 + c.charCodeAt(i) - 32; return n - 1; };
// the part of a row of these id codes in a window: null when it holds the whole dump unreduced (a row as any other);
// else { a, b: the window, step, dense: [[t0, t1, count, rises]] (changes in (t0, t1], sorted), n: its changes in the
// window, whole: the window is the whole dump (the summary), exact: no dense span }
function winPart(win, codes, M) {
  const dense = []; let n = 0, red = false;
  for (const c of codes) {
    const x = win.red.get(codeIndex(c)); if (!x) continue;
    red = true; n += x.n;
    for (const [i, k, r] of x.dense) dense.push([win.from + i * win.step, Math.min(win.from + (i + 1) * win.step, win.to), k, r]);
  }
  const whole = win.from <= M.t0 && win.to >= M.t1;
  if (!red && whole) return null;
  dense.sort((a, b) => a[0] - b[0]);
  return { a: win.from, b: win.to, step: win.step, dense, n, whole, exact: !dense.length };
}
// the part a row holds (a copy, a field, a bit, a slice: their signal's), null: the whole dump
const partOf = r => { const q = r && (r.dupOf || r.of || r); return (q && q.part) || null; };
// the first dense span of a part that [a, b] reaches into (a == b: a time inside one), else null
function denseAt(p, a, b) {
  const d = p.dense; let lo = 0, hi = d.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (d[m][1] <= a) lo = m + 1; else hi = m; }
  return lo < d.length && d[lo][0] < b && a < d[lo][1] ? d[lo] : null;
}
// a row's changes over [a, b] are all held: read, and in a part row inside its window and in no dense span
const exactIn = (r, a, b) => { if (!r || r.lazy) return false; const p = partOf(r); return !p || (p.a <= a && b <= p.b && !denseAt(p, a, b)); };
// the group of a struct's whole value put together of its signals (an expression reads it as a row), any other row itself
const wholeOf = (M, r) => (r.struct ? Object.values(M.groups).find(g => g.sig === r) || r : r);
// the rows a row on the screen needs read (lazy): itself, the vector of a field, every signal of a struct
const lazyOf = (M, r0, r = wholeOf(M, r0.dupOf || r0)) => (r.type === 'sig' ? (r.lazy ? [r] : r.field && r.of && r.of.lazy ? [r.of] : []) :
  r.type === 'group' && r.sig && r.sig.struct ? M.rows.slice(M.rows.indexOf(r) + 1, r.last + 1).filter(q => q.lazy) :
    r.type === 'group' && r.sig && r.sig.lazy ? [r.sig] : []);
// template.html's dump format ({ t0, t1, signals: [{ name, w, t: [[ps, value]] }] }) -> WaveJSON with the time extension
function fromTV(wave, extra = {}) {
  return Object.assign({ signal: wave.signals.map(s => ({ name: s.name, width: s.w, tv: s.t })),
    time: { t0: wave.t0, t1: wave.t1, cycle: (wave.t1 - wave.t0) / 40 } }, extra);
}

/* ---------------- edge search & bookmarks ---------------- */
// kind: any | rise | fall | value (the signal becomes `want`) | xz (an x or z value, a bus with x / z bits too). A bus has
// no direction: every value change counts.
const EDGE_KINDS = { any: '↕ edge', rise: '↑ rise', fall: '↓ fall', value: '= value', xz: '✕ X / Z' };
// a value to search for: 0x40 'h40 8'h40 64 -3 0b101 'b101 'o17, else a text (an enum label, an ASCII string) -> {n: BigInt
// | null, neg, text}
function parseWant(str) {
  const s = String(str ?? '').trim(); if (!s) return null;
  const q = /^(\d*)'([bh])([0-9a-fxz_]+)$/i.exec(s), d = q && q[3].replace(/_/g, '').toLowerCase();   // 'b10x1, 8'hx5: the exact bits, x and z apart
  if (q && /[xz]/.test(d) && (q[2].toLowerCase() === 'h' || /^[01xz]+$/.test(d))) {
    let b = q[2].toLowerCase() === 'b' ? d : [...d].map(c => (/[xz]/.test(c) ? c.repeat(4) : parseInt(c, 16).toString(2).padStart(4, '0'))).join('');
    const n = +q[1]; if (n) b = b.length >= n ? b.slice(b.length - n) : b.padStart(n, /[xz]/.test(b[0]) ? b[0] : '0');   // 4'bx1: xxx1, then 0s to the bus
    return { n: null, neg: false, text: s, bits: b, sized: !!n };
  }
  const m = /^(-)?(?:\d*'s?([hdbo])|0([xbo]))?([0-9a-f_]+)$/i.exec(s);
  if (m && !(m[2] || m[3] ? false : /[a-f]/i.test(m[4]))) {
    const base = { h: 16, x: 16, d: 10, b: 2, o: 8 }[(m[2] || m[3] || 'd').toLowerCase()], digits = m[4].replace(/_/g, '');
    try { const n = [...digits.toLowerCase()].reduce((acc, ch) => acc * BigInt(base) + BigInt(parseInt(ch, base)), 0n);
      if (!digits.split('').some(ch => isNaN(parseInt(ch, base)))) return { n, neg: !!m[1], text: s }; } catch (e) { /* a text */ }
  }
  return { n: null, neg: false, text: s.replace(/^"|"$/g, '') };
}
function valueIs(s, o, want, radix) {   // transition o of signal s holds the value searched for
  if (want && want.bits) { const w = s.width || 1, b = want.bits, e = !want.sized && /[xz]/.test(b[0]) ? b[0] : '0';   // a four-state literal: bit for bit
    return bitsOf(o, w) === (b.length >= w ? b.slice(b.length - w) : b.padStart(w, e)); }
  if (!want || o.k === 'x' || o.k === 'z') return false;
  if (want.n != null) {
    const w = BigInt(s.width || 1), n = want.neg ? ((1n << w) - want.n) & ((1n << w) - 1n) : want.n;   // -3: two's complement in the signal's width
    if (o.k === '0' || o.k === '1') return n === BigInt(o.k);
    if (o.raw != null && !/[xz]/i.test(o.raw)) return BigInt('0x' + (o.raw || '0')) === n;
  }
  const t = want.text.toLowerCase(), v = String(o.k === '=' ? vtext(s, o, radix) : o.k).toLowerCase();
  return v === t || v === '"' + t + '"' || (o.v != null && String(o.v).toLowerCase() === t);
}
const isXZ = o => o.k === 'x' || o.k === 'z' || o.bad || (o.raw != null && /[xz]/i.test(o.raw));
function edgeOk(s, a, i, kind, want, radix) {
  if (kind === 'value') return valueIs(s, a[i], want, radix) && (i === 0 || !valueIs(s, a[i - 1], want, radix));   // becomes it
  if (kind === 'xz') return isXZ(a[i]) && (i === 0 || !isXZ(a[i - 1]));
  if (i <= 0) return false;
  if (kind === 'any' || s.width > 1 || a[i].k === '=') return true;
  return kind === 'rise' ? a[i].k === '1' && a[i - 1].k !== '1' : a[i].k === '0' && a[i - 1].k !== '0';
}
function findEdge(s, t, dir, kind, want, radix) { // time of the next (dir 1) / previous (-1) edge of s strictly after / before t, or null
  const a = s.tr, eps = timeEps(t);
  if (dir > 0) { for (let i = lastLE(a, t + eps) + 1; i < a.length; i++) if (edgeOk(s, a, i, kind, want, radix)) return a[i].t; }
  else for (let i = lastLE(a, t - eps); i >= 0; i--) if (a[i].t < t - eps && edgeOk(s, a, i, kind, want, radix)) return a[i].t;
  return null;
}
function edgeGlyph(s, t) { // ↑ / ↓ / value of the transition of s exactly at t ('' if there is none)
  if (!s) return '';
  const a = s.tr, i = lastLE(a, t + timeEps(t)), o = a[i];
  if (!o || i === 0 || Math.abs(o.t - t) > timeEps(t)) return '';
  return o.k === '=' ? '= ' + o.v : o.k === '1' ? '↑' : o.k === '0' ? '↓' : o.k;
}
// a clock by its name: a 1-bit *clk* / *clock* that toggles; the times it rises (cached per list of changes: a row whose changes
// are others — read late, a compare's B shown — has them made again; bughunt B-18)
// (a busy one of a large dump held in part: by its summary's count over the whole dump, not the window held now — review
// 2026-11-23 B-03: a short summary made the clock a busy data row, the gaps by it none)
const clkNamed = r => r.type === 'sig' && r.width === 1 && /clk|clock/i.test(r.name);
const isClkRow = r => clkNamed(r) && (r.sum ? r.sum.part.n > 4 : !!r.tr && r.tr.length > 4);
const RISES = new WeakMap();
const riseTimes = clk => { const a = clk.tr; let u = RISES.get(a); if (!u) RISES.set(a, (u = a.filter(o => o.k === '1').map(o => o.t))); return u; };
// a clock that ticks: most of its rising edges a period apart (the middle step, 2 %), high about half of it (a fifth to four
// fifths); an enable named *clk* (clk_en) pulses at its own times or briefly and is no clock to count cycles of (review
// 2026-11-23 B-05); held in part: by its summary's period
const REGULAR = new WeakMap();
function clkRegular(r) {
  if (r.sum) return partPeriod(r) > 0;
  if (!r.tr) return false;
  let ok = REGULAR.get(r.tr);
  if (ok === undefined) {
    const u = riseTimes(r), d = u.slice(1).map((t, i) => t - u[i]), mid = a => [...a].sort((x, y) => x - y)[a.length >> 1], m = mid(d);
    const a = r.tr, hi = []; for (let i = 0; i + 1 < a.length; i++) if (a[i].k === '1') hi.push(a[i + 1].t - a[i].t);
    const h = hi.length ? mid(hi) : 0;
    ok = d.length >= 2 && m > 0 && d.filter(x => Math.abs(x - m) <= m * 0.02).length >= d.length * 0.75 && h >= m * 0.2 && h <= m * 0.8;
    REGULAR.set(r.tr, ok);
  }
  return ok;
}
// of these clocks the first that ticks, else the first
const bestClk = cs => cs.find(clkRegular) || cs[0] || null;
// a 1-bit signal that ticks as a clock though not named so (ck, phi): the regular one with the most rising edges, at least 8
function tickRow(rows) {
  let best = null, n = 7;
  for (const r of rows) {
    if (r.type === 'sig' && r.width === 1 && r.tr && !r.sum && riseTimes(r).length > n && clkRegular(r)) { best = r; n = riseTimes(r).length; }
  }
  return best;
}
// a cycle with no clock for the gaps (idle and keep in cycles): the middle step between the changes of these rows, the same on a
// page made by mkhtml and a dump read here (their model's cycle is a drawing scale: a 40th of the dump, the finest step; review
// 2026-11-23 B-04); no two changes: the model's
function gapCycle(M, rows) {
  if (!M.timed) return M.cycle;
  const ts = gapTimes(rows, M.t0, M.t1, null, true);
  const d = ts.slice(1).map((t, i) => t - ts[i]).sort((x, y) => x - y);
  return d.length ? d[d.length >> 1] : M.cycle;
}
// the cycles of a clock (its rising edges ups): the index of cycle 0, the first edge at or after zero (null: the first edge);
// the cycle at t, the last edge at or before t (negative before cycle 0); the time of cycle n, or null past the ends
// the setting cycleZero: a time ("50ns", as gapIdle and the cursor take it) or model units; null / "": the first edge
const zeroTime = z => (z == null || z === '' ? null : typeof z === 'number' ? z : num(parseT(z)));
// a zero before the waves begin (t0: a window cut out of a long dump, AU-WL-001): the edges before them counted at the clock's
// mean period over the edges there are, so the first edge is cycle (ups[0] − zero) / period, as the tools number it on the
// whole dump (a zero within 2 % of a period after an edge counts as on it: the period is measured). Waves that begin at the
// zero or before it (a whole dump, a clock that starts late): cycle 0 is the first edge at or after it (review 2026-11-05 B-04).
// The period count only for a clock running at t0 (its first edge in the window within a period of t0): one that starts later in
// the window had no edge before it, its first edge is cycle 0 (review 2026-11-05 runs B-25; vcd2wavedrom.py cycle_window)
const cycZero = (ups, zero, t0 = -Infinity) => {
  if (zero == null || !isFinite(zero)) return 0;
  if (ups.length > 1 && zero < t0 - timeEps(t0) && zero < ups[0] - timeEps(ups[0])) {
    const per = (ups[ups.length - 1] - ups[0]) / (ups.length - 1);
    if (per > 0 && ups[0] - t0 <= per * 1.02 + timeEps(ups[0])) return -Math.floor((ups[0] - zero) / per + 0.02);
  }
  return lastBefore(ups.length, j => ups[j], zero - timeEps(zero), true) + 1;
};
const cycAt = (ups, iz, t) => lastBefore(ups.length, j => ups[j], t + timeEps(t)) - iz;
// the rising edges the cycles count: a dump's first value 1 ("tv") is its level at the start, not an edge (a wave's p is one)
const cycUps = clk => ((clk.tv || clk.fromTv) && clk.tr[0] && clk.tr[0].k === '1' ? riseTimes(clk).slice(1) : riseTimes(clk));
// the clock of the cycles: a path exactly, else a name (gapRefs); none given: a 1-bit *clk* / *clock* with rising edges
const cycClock = (rows, name) => (name ? rows.find(r => r.type === 'sig' && r.tr && r.full === name) || gapRefs(rows, name)[0] || null :
  bestClk(rows.filter(r => isClkRow(r) && cycUps(r).length)) || rows.find(r => r.type === 'sig' && r.width === 1 && r.tr && /clk|clock/i.test(r.name) &&
    cycUps(r).length) || null);
// the ticks and numbers of a cycles band: the edges in [from, to] at x (X), a tick when 3 px from the last one, a number
// every k-th cycle (1 2 5 10 …) where its text (at x + 3, at least xL + 2) fits after the last one's (its width + 6 px)
// -> { ticks: [x], labels: [[x, text]] }
function cycMarks(o, measure) {
  const ups = o.ups, a = Math.max(0, lastBefore(ups.length, j => ups[j], o.from)), b = lastBefore(ups.length, j => ups[j], o.to), ticks = [], labels = [];
  if (b < 0) return { ticks, labels };
  const px = b > a ? (o.X(ups[b]) - o.X(ups[a])) / (b - a) : Infinity;
  let k = 1; for (let m = 1, j = 0; k * px < 44 && m < 1e15;) { j = (j + 1) % 3; if (!j) m *= 10; k = [1, 2, 5][j] * m; }
  if (px >= 3) { let last = -Infinity; for (let i = a; i <= b; i++) { const x = o.X(ups[i]); if (x - last >= 3) { ticks.push(x); last = x; } } }
  let end = -Infinity;
  for (let i = a + (((o.iz - a) % k) + k) % k; i <= b; i += k) {
    const x = o.X(ups[i]), t = String(i - o.iz), w = measure(t), tx = Math.max(x + 3, (o.xL || 0) + 2);
    if (tx >= end && x + 3 < o.xR) { labels.push([x, t]); end = tx + w + 6; }
  }
  return { ticks, labels };
}
const cycTime = (ups, iz, n) => (Number.isInteger(n) && iz + n >= 0 && iz + n < ups.length ? ups[iz + n] : null);
// gaps in a figure (settings gaps, gapIdle, gapKeep): where nothing changes in [p, q] for idle or longer (p, q: the changes
// and the ends a, b of the range, ts their sorted times), the stretch from keep after p to keep before q is left out, min
// long at least; its ends on the rising edges ups (sorted, if any): the cycle of p and keep more kept, keep before the cycle
// of q -> the parts kept, [[from, to], …] ([[a, b]]: no gap)
function idleCuts(ts, a, b, idle, keep, ups = [], min = 0, busy = null) {
  const out = [], [kb, ka] = Array.isArray(keep) ? keep : [keep, keep];
  let st, en;   // the starts and ends of what goes on: the changes, and the busy stretches (gapBusy) as a whole
  if (busy && busy.length) {
    const S = mergeSpans([...ts.map(t => [t, t]), ...busy]).filter(([p, q]) => q > a && p < b);
    st = [a, ...S.map(s => Math.max(Math.floor(s[0]), a)), b]; en = [a, ...S.map(s => Math.min(Math.ceil(s[1]), b)), b];   // a bucket's ends: whole
  } else st = en = [a, ...ts.filter(t => t > a && t < b), b];
  let from = a;
  for (let i = 1; i < st.length; i++) {
    const p = en[i - 1], q = st[i];
    if (!(q - p >= idle)) continue;
    let hs = p + ka, he = q - kb;   // after the change, before the next
    if (ups.length) [hs, he] = onEdges(ups, hs, he, min / 2);
    // a gap that starts where the last one ended (keep 0, no clock to round to): a part of no length between them, the change
    // at that instant (as keepCuts); one gap over both swallowed it (review 2026-11-23 B-20), none left the stretch uncut
    if (he - hs > 0 && he - hs >= min && hs >= from) { out.push([from, hs]); from = he; }
  }
  out.push([from, b]);
  return out.every(([p, q]) => q <= p) ? [[a, b]] : out;   // nothing left to show: no gap
}
// the ends of a gap [hs, he] on the rising edges ups: the first after hs (strict: at or after), the last at or before he; an
// end with no edge within a period per of it (the clock stopped there): its own time, the stretch is cut all the same (it was
// left whole, review 2026-11-23 B-06)
function onEdges(ups, hs, he, per, strict = false) {
  const n = ups.length, j = lastBefore(n, k => ups[k], hs, strict) + 1, k = lastBefore(n, k => ups[k], he), near = per * 1.5;
  const s = j < n && ups[j] - hs <= near ? ups[j] : hs, e = k >= 0 && he - ups[k] <= near ? ups[k] : he;
  return [s, e];
}
// a gap's length: clock cycles (a number, "16") or a time ("2us"; model units when the waves have no time)
const gapBare = v => /^\s*[\d.]+(e[-+]?\d+)?\s*$/i.test(String(v ?? ''));
const gapLen = (v, cyc) => (gapBare(v) ? +v * cyc : parseT(v));
// idle or keep given as a time (a unit in it, either half of "2:4"): the waves with no time take cycles only (review 2026-11-23 B-19)
const gapTimed = v => [].concat(v).join(':').split(':').some(x => x.trim() !== '' && !gapBare(x));
// keep before : after a change or a stretch ("2:4", each cycles or a time; one value: the same on both sides) -> [before, after],
// NaN where one does not read
const keepPair = (v, cyc) => { if (Array.isArray(v)) return v.length === 2 ? v.map(x => gapLen(x, cyc)) : [NaN, NaN];   // [2, 4] as "2:4"
  const m = /^([^:]*):([^:]*)$/.exec(String(v ?? ''));
  return m ? [gapLen(m[1], cyc), gapLen(m[2], cyc)] : [gapLen(v, cyc), gapLen(v, cyc)]; };
const keepOk = v => keepPair(v, 1).every(n => isFinite(n) && n >= 0);
// the signals the gaps follow (setting gapSignals: full paths, names or * patterns; none: []), one row per path (the first);
// the clock they count cycles of (gapClock): gapRefs(rows, gapClock)[0]
function gapRefs(rows, list, loaded = true) {
  // a row ƒ is its expression's text: a * there is a product, no pattern (B-21)
  const pat = p => p.includes('*') && !p.startsWith('ƒ ');
  const ps = prefixes(list), rx = ps.filter(pat).map(glob), at = new Set(ps.filter(p => !pat(p))), seen = new Set();
  const abs = r => (r.src && r.src.abs) || r.full;
  const hit = r => at.has(r.full) || at.has(r.name) || at.has(abs(r)) || rx.some(x => x.test(r.full) || x.test(abs(r)));
  return ps.length ? rows.filter(r => r.type === 'sig' && (r.tr || !loaded) && hit(r) &&
    !seen.has(r.full) && seen.add(r.full)) : [];
}
// a signal in a gap [p, q): its rising edges (kind "rise"), falling ("fall"), both ("edges"), or changes ("any"; a bus: its
// changes) -> "12↑", "3↓", "12↑ 11↓", "5↕", "4×"; '' for none
function gapText(s, p, q, kind) {
  const a = s.tr, i0 = lastBefore(a.length, j => a[j].t, p, true) + 1, i1 = lastBefore(a.length, j => a[j].t, q, true), bus = s.width > 1 ||
    (a.length > 0 && (a[0].k === '=' || a[a.length - 1].k === '='));
  if (kind === 'edges' && !bus) return [gapText(s, p, q, 'rise'), gapText(s, p, q, 'fall')].filter(Boolean).join(' ');
  let n = 0;
  if (bus || kind === 'any' || kind === 'edges') n = Math.max(0, i1 - Math.max(i0, 1) + 1);   // the first value is no change
  else for (let i = Math.max(i0, 1); i <= i1; i++) if (kind === 'rise' ? a[i].k === '1' && a[i - 1].k !== '1' : a[i].k === '0' && a[i - 1].k !== '0') n++;
  return n ? n + (bus ? '×' : kind === 'any' ? '↕' : kind === 'rise' ? '↑' : '↓') : '';
}
// the parts of [a, b] a figure of these rows keeps (S: gaps, gapIdle, gapKeep): the changes of their signals but clk's
// (and the other clocks', unless the rows were picked: picked), and the times of also (bookmarks), counted; the lengths in
// cycles of clk (the step of its rising edges in the range), else of the model's cycle; a gap at least two cycles long
// times: gapTimes of these rows, when known (the waves' own gaps keep them while idle and keep change)
function gapCuts(rows, a, b, S, clk, cycle = 1, also = [], picked = false, times = null) {
  if (!S.gaps || !(b > a)) return [[a, b]];
  const { idle, keep, ups, min } = gapLens(S, clk, a, b, cycle);
  if (!(idle > 0)) return [[a, b]];
  const ts = times || gapTimes(rows, a, b, clk, picked), more = also.filter(t => t > a && t < b);
  return idleCuts(more.length ? [...new Set([...ts, ...more])].sort((x, y) => x - y) : ts, a, b, idle, keep, ups, min, gapBusy(rows, clk, picked));
}
// a large dump's busy rows held in part (r.sum: its summary over the whole dump): the stretches where they change too often to
// be held change by change (the dense spans of the summary), busy throughout for the gaps (the changes outside them: gapTimes)
function gapBusy(rows, clk, picked = false) {
  const out = [];
  for (const r of rows) {
    const s = r.type === 'group' ? r.sig : r;
    if (!s || !s.sum || s === clk || (!picked && isClkRow(s))) continue;
    for (const d of s.sum.part.dense) out.push([d[0], d[1]]);
  }
  return out;
}
// a clock held in part (a large dump's, r.sum): its period, the middle one of its dense spans' (span / rising edges), else 0
function partPeriod(clk) {
  const p = clk && clk.sum ? clk.sum.part.dense.filter(d => d[3] > 1).map(d => (d[1] - d[0]) / d[3]).sort((x, y) => x - y) : [];
  return p.length ? p[p.length >> 1] : 0;
}
// idle and keep (S: gapIdle, gapKeep) over [a, b] in cycles of clk (the step of its rising edges there), else of the model's
// cycle; ups: its edges, min: the shortest gap (two cycles), when it has any there
function gapLens(S, clk, a, b, cycle) {
  const per = partPeriod(clk);   // a large dump's busy clock: its period from its summary, no edges to put the ends of a gap on
  const keep = c => keepPair(S.gapKeep, c).map(k => Math.max(0, k || 0));   // [before, after]
  if (per) return { idle: gapLen(S.gapIdle, per), keep: keep(per), ups: [], min: 2 * per };
  const ups = clk && clk.tr ? riseTimes(clk) : [], u = ups.filter(t => t >= a && t <= b), d = u.slice(1).map((t, i) => t - u[i]).sort((x, y) => x - y);
  const cyc = d.length ? d[d.length >> 1] : cycle, ok = d.length > 0;
  return { idle: gapLen(S.gapIdle, cyc), keep: keep(cyc), ups: ok ? ups : [], min: ok ? 2 * cyc : 0 };
}
// gaps around stretches of time (the matches of expressions; sorted, apart): between two of them for idle or longer, the
// stretch from keep after the one to keep before the next is left out, and before the first and after the last up to the
// ends a, b (a part of nothing stays there, so a gap's column says what went). Its ends on the rising edges ups (sorted, if
// any), the first at or after and the last at or before -> the parts kept, [[from, to], …]
function keepCuts(spans, a, b, idle, keep, ups = [], min = 0) {
  const out = [], S = spans.filter(([p, q]) => q >= a && p <= b), n = ups.length, edge = (t, strict) => lastBefore(n, k => ups[k], t, strict);
  const [kb, ka] = Array.isArray(keep) ? keep : [keep, keep];   // before a stretch, after it (gapKeep "2:4")
  let from = a;
  for (let i = 0; i <= S.length; i++) {
    const first = !i, last = i === S.length, p = first ? a : S[i - 1][1], q = last ? b : S[i][0];
    if (!(q - p >= idle)) continue;
    let hs = first ? a : p + ka, he = last ? b : q - kb;
    if (n) { const [s, e] = onEdges(ups, hs, he, min / 2, true); if (!first) hs = s; if (!last) he = e; }
    if (he - hs > 0 && he - hs >= min && hs >= from) { out.push([from, hs]); from = he; }
  }
  out.push([from, b]);
  return out;
}
// stretches of time together: by time, the ones that meet made one
function mergeSpans(S) {
  const out = [];
  for (const [p, q] of [...S].sort((x, y) => x[0] - y[0])) {
    const l = out[out.length - 1];
    if (l && p <= l[1]) l[1] = Math.max(l[1], q); else out.push([p, q]);
  }
  return out;
}
// the parts of [a, b] the gaps of these stretches keep (S: gapIdle, gapKeep; clk, cycle as gapCuts), the times of also
// (bookmarks) with them; no stretch, or nothing left: [[a, b]]
function gapKeeps(spans, a, b, S, clk, cycle = 1, also = []) {
  const { idle, keep, ups, min } = gapLens(S, clk, a, b, cycle);
  if (!spans.length || !(b > a) || !(idle > 0)) return [[a, b]];
  const all = mergeSpans([...spans, ...also.filter(t => t > a && t < b).map(t => [t, t])]);
  const cuts = keepCuts(all, a, b, idle, keep, ups, min);
  return cuts.some(([p, q]) => q > p) ? cuts : [[a, b]];
}
// the times in (a, b) where these rows change, sorted: all but clk's (and the other clocks', unless the rows were picked)
function gapTimes(rows, a, b, clk, picked = false) {
  const ts = new Set();
  for (const r of rows) {
    const s = r.type === 'group' ? r.sig : r;
    if (!s || !s.tr || !s.tr.length || s === clk || (!picked && isClkRow(s))) continue;
    const tr = s.sum ? s.sum.tr : s.tr;   // held in part: its summary over the whole dump (a window holds only the view), gapBusy its dense spans
    for (let i = lastLE(tr, a) + 1; i < tr.length && tr[i].t < b; i++) if (tr[i].t > a) ts.add(tr[i].t);
  }
  return [...ts].sort((x, y) => x - y);
}
// the texts of the gaps (gc: gapCount), in a figure and on the waves: under the axis over a gap [p, q) the time left out and
// the cycles of clk in it, in a part kept its cycles; each: a thin row (a tag on the waves) over a gap for each signal
// counted (aux with any texts; none marked: with "edges" every one but refs and clk), kind as gapText takes it
function gapTexts(M, gc, clk, aux, refs) {
  const kind = ['edges', 'rise', 'fall', 'any'].includes(gc) ? gc : 'edges', per = partPeriod(clk), ups = clk && clk.tr && !per ? riseTimes(clk) : [];
  // the cycles that start in [p, q); a clock held in part (a large dump's): the time over its period
  const cyc = per ? (p, q) => Math.round((q - p) / per) : (p, q) => lastBefore(ups.length, j => ups[j], q, true) - lastBefore(ups.length, j => ups[j], p, true);
  const len = d => (M.timed ? fmtTime(d, d / 100, d) : trimNum(d));
  return { kind, cyc, each: gc !== 'off' && (aux.size > 0 || kind === gc),
    counted: r => r.type === 'sig' && r.tr && r !== clk && (aux.size ? aux.has(r) : !refs.has(r)),
    hole: (p, q) => { const nc = cyc(p, q); return '+' + len(q - p) + (nc ? ` · ${nc} ${clk.name}` : ''); },
    part: (p, q) => { const nc = cyc(p, q); return nc ? `${nc} ${clk.name}` : len(q - p); } };
}
// extension "bookmarks": [{n, t, at, signal (full path), text, color, top (the row at the top of the waves when it was made:
// a signal's full path or a module's path; going to it puts that row there again)}] and "arrows": [{from, to, shape, head, line, color, label}]
// (from / to = bookmark numbers). An old bookmark with "to" / "shape" / "label" becomes an arrow.
const AR_SHAPES = { '~': 'curve', '-': 'straight', '-~': 'curve, late', '~-': 'curve, early', '-|': 'corner ┐', '|-': 'corner └', '-|-': 'step' };
const AR_HEADS = { '>': '→ end', '<>': '↔ both', '<': '← start', '': '— none' };
const AR_LINES = { solid: null, dashed: [6, 4], dotted: [1.5, 3] };
// a colour from a state, a command or a page (it goes into style="…": nothing else): a token of the painters (fg, c5, hl2, a
// plugin's), a custom property (--x), #hex or a colour the browser reads (red, rgb(…), var(--x)); a word that is none ("blu")
// is not (B-86; tools/viewedit.py color_ok the same). With no CSS to ask (no browser): a word or #hex
const colorOk = c => (typeof c === 'string' && (hasKey(TOK, c) || /^--[\w-]+$/.test(c) || /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(c) ||
  (typeof CSS !== 'undefined' && CSS.supports ? CSS.supports('color', c) : /^[\w#-]+$/.test(c))) ? c : null);
function bmNorm(list) {
  const obj = x => x && typeof x === 'object';   // an entry that is no object (a bad copy in this browser): left out
  // lift: false, true (the lane above its signal) or "below" (the lane under it); label: a short text by the circle (an
  // old bookmark with "to": the arrow's)
  return (Array.isArray(list) ? list : []).filter(obj).map((b, i) => Object.assign({ n: +b.n || i + 1, t: num(parseT(b.t)), signal: b.signal || null,
    text: b.text || '', label: (b.to == null || b.to === '') && b.label != null ? String(b.label) : '', color: colorOk(b.color),
    lift: b.signal ? liftOf(b.lift) : false, top: typeof b.top === 'string' && b.top ? b.top : null },
    b.at != null && (typeof b.at === 'string' || obj(b.at)) ? { at: b.at } : {},   // at: the event its time came from (mkhtml.py); moved, it goes
    linkOf(b.link) ? { link: linkOf(b.link) } : {}))   // link: another view of the page ({view, bookmark}) its button opens
    .filter(b => isFinite(b.t));
}
const liftOf = x => (x === 'below' ? 'below' : x === 'above' || !!x);   // "above" is true
// a bookmark's link: "crc" (the section of that view) or {view: "crc", bookmark: 3} (its viewer goes to that bookmark)
const linkOf = x => (typeof x === 'string' && x ? { view: x } : x && typeof x === 'object' && typeof x.view === 'string' && x.view ?
  Object.assign({ view: x.view }, +x.bookmark > 0 ? { bookmark: +x.bookmark } : {}) : null);
// extension "spans": [{from, to, label, color, signals}] coloured stretches of time, over every row or the rows of
// "signals" (full paths or names): the page's (mkhtml.py resolves their ends) and yours (the span command)
// extension "compare" {name, from, to, signals: {path: {spans: [[t, u]], other, b, more}}, missing: [path], ...}: a second dump
// compared with these waves (sva diff's result, made by the build from the config's "compare"); null when it is not one
function cmpNorm(c) {
  if (!c || typeof c !== 'object' || !c.signals || typeof c.signals !== 'object' || Array.isArray(c.signals)) return null;
  const signals = {};
  for (const [p, s] of Object.entries(c.signals)) {
    if (!s || typeof s !== 'object') continue;
    const spans = (Array.isArray(s.spans) ? s.spans : []).map(x => (Array.isArray(x) ? [num(x[0]), num(x[1])] : null))
      .filter(x => x && isFinite(x[0]) && isFinite(x[1]) && x[1] >= x[0]).sort((a, b) => a[0] - b[0]);
    signals[p] = { spans, other: s.other ? String(s.other) : null, b: s.b ? String(s.b) : null, more: +s.more || 0 };
  }
  return Object.assign({}, c, { name: String(c.name || 'B'), from: num(c.from), to: num(c.to), signals,
    missing: Array.isArray(c.missing) ? c.missing.map(String) : [] });
}
function spanNorm(list) {
  return (Array.isArray(list) ? list : []).filter(s => s && typeof s === 'object').map(s => {
    const a = num(parseT(s.from)), b = num(parseT(s.to));
    return { from: Math.min(a, b), to: Math.max(a, b), label: s.label != null ? String(s.label) : '', color: colorOk(s.color),
      signals: Array.isArray(s.signals) ? s.signals.map(String) : typeof s.signals === 'string' && s.signals ? [s.signals] : null };
  }).filter(s => isFinite(s.from) && isFinite(s.to));
}
function arNorm(list, bms) {
  const old = (Array.isArray(bms) ? bms : []).map((b, i) => b && b.to != null && b.to !== '' ? { from: +b.n || i + 1, to: +b.to, shape: b.shape,
    label: b.label } : null);
  // a shape, head or line of no table of its own ("constructor", a typo): the default one
  return old.filter(Boolean).concat(Array.isArray(list) ? list.filter(a => a && typeof a === 'object') : []).map(a => ({ from: +a.from, to: +a.to,
    shape: hasKey(AR_SHAPES, a.shape) ? a.shape : '~', head: hasKey(AR_HEADS, a.head) ? a.head : '>', line: hasKey(AR_LINES, a.line) ? a.line : 'solid',
    color: colorOk(a.color), label: a.label || '' }))
    .filter(a => a.from && a.to && a.from !== a.to);
}
// your markers [{t, label, color, signal, lift}] (a saved state, this browser) and groups [{name, signals: [full path], color}]:
// normalised. signal: its text in the lane over that row ("lift": "below": under it), none: at the top of the rows
const markLift = m => (!m.signal ? false : m.lift === 'below' ? 'below' : true);
const pageMark = m => ({ ...m, lift: markLift(m) });   // of a document or a page's opts: the same lanes
function markNorm(list) {
  return (Array.isArray(list) ? list : []).map(m => { const signal = m && m.signal ? String(m.signal) : null;
    return { t: num(parseT(m && m.t)), label: m && m.label != null ? String(m.label) : '', color: colorOk(m && m.color), signal,
      lift: markLift({ signal, lift: m && m.lift }), dsignal: m && m.dsignal ? String(m.dsignal) : null, dlift: m && m.dlift === 'below' ? 'below' : null,
      dto: m && Number.isInteger(m.dto) && m.dto >= 0 ? m.dto : null, dcolor: colorOk(m && m.dcolor), hidden: !!(m && m.hidden),
      dmin: boundOf(m && m.dmin), dmax: boundOf(m && m.dmax), expr: m && m.expr ? String(m.expr) : null }; })
    .filter(m => isFinite(m.t));
}
// a bound of a marker's Δ (dmin, dmax): a time (a number in model units, "150ns") or cycles of the clock ("3 cycles", {cycles: 3})
// -> a number, {cycles: n} or null (none, or not a bound: the edit commands say why)
function boundOf(x) {
  if (x == null || x === '' || typeof x === 'boolean') return null;
  if (typeof x === 'object') return Number.isFinite(x.cycles) && x.cycles >= 0 ? { cycles: x.cycles } : null;
  const c = /^\s*(\d+(?:\.\d+)?)\s*(?:cycles?|clk)\s*$/i.exec(String(x));
  if (c) return { cycles: +c[1] };
  const t = typeof x === 'number' ? x : parseT(x);
  return t != null && isFinite(t) && t >= 0 ? t : null;
}
const boundText = (b, fmt) => (b == null ? '' : typeof b === 'object' ? `${trimNum(b.cycles)} cycle${b.cycles === 1 ? '' : 's'}` : fmt(b));
// a link to a moment: "#t=1234ns&sel=u_dma.req&view=crc&bm=2" (any order; the page's other hashes left alone) -> {t, sel, view, bm} as
// texts, of what it has; null: none of t, sel, bm (a view's key alone is the page's own: #tc3 of mkhtml.py's buttons)
function parseHash(h) {
  const o = {};
  for (const part of String(h || '').replace(/^#/, '').split('&')) {
    const k = part.indexOf('='), key = k < 0 ? '' : part.slice(0, k);
    if (!['t', 'sel', 'view', 'bm'].includes(key)) continue;
    try { o[key] = decodeURIComponent(part.slice(k + 1).replace(/\+/g, ' ')); } catch (e) { o[key] = part.slice(k + 1); }
  }
  return o.t != null || o.sel != null || o.bm != null ? o : null;
}
// …and the hash of one: what is given, in that order
const hashOf = o => '#' + ['t', 'sel', 'view', 'bm'].filter(k => o[k] != null && o[k] !== '').map(k => `${k}=${encodeURIComponent(o[k])}`).join('&');
// extension "measures" [{label, from, to, dmin?, dmax?, signal?, color?}] (a cocotb test's wl.measure, tools/testmarks.py): each a
// pair of your markers, the first with its Δ to the second and the bound on the line of signal (none: the top); not ended
// (to null): one marker -> markers as markNorm gives them, the page's starting ones of yours
function measureMarks(list) {
  const out = [];
  for (const x of Array.isArray(list) ? list : []) {
    const a = num(parseT(x && x.from)), b = x && x.to != null ? num(parseT(x.to)) : NaN; if (!isFinite(a)) continue;
    const at = { color: x.color, dsignal: x.signal };   // the texts at the top, the Δ on the signal's line
    if (isFinite(b)) out.push({ ...at, t: a, label: x.label, dto: out.length + 2, dmin: x.dmin ?? x.min, dmax: x.dmax ?? x.max },
      { ...at, t: b, label: '', dto: 0 });
    else out.push({ ...at, t: a, label: x.label, dto: 0 });
  }
  return markNorm(out);
}
// a page rebuilt with other "measures" (the next run of its test): the new pairs in place of the old ones (oldList, as stored with
// your markers), yours kept, their Δ renumbered (one to an old pair's marker: none)
function remeasure(stored, oldList, newList) {
  const key = m => `${m.t}|${m.label}`, old = new Set(measureMarks(oldList).map(key)), fresh = measureMarks(newList), keep = [], at = new Map();
  stored.forEach((m, i) => { if (!old.has(key(m))) { at.set(i + 1, keep.length); keep.push(Object.assign({}, m)); } });
  for (const m of keep) if (m.dto) m.dto = at.has(m.dto) ? fresh.length + at.get(m.dto) + 1 : null;
  return fresh.concat(keep);
}
// the Δ of the markers: an arrow from each to the next in time, or to the marker its dto names (a number of the list; 0: none), its
// place (dsignal, dlift) and colour (dcolor) kept on the one it starts from; a hidden marker is left out, the next goes through it
function markDeltas(ms) {
  const s = ms.filter(m => !m.hidden).sort((a, b) => a.t - b.t);
  return s.flatMap((a, i) => { const to = ms[a.dto - 1], b = a.dto === 0 ? null : to && to !== a ? (to.hidden ? null : to) : s[i + 1];
    return b ? [{ a, b, dt: Math.abs(b.t - a.t) }] : []; });
}
// marker id deleted: the numbers after it move
const markGone = (ms, id) => { for (const m of ms) if (m.dto === id) m.dto = null; else if (m.dto > id) m.dto--; };
function groupNorm(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).filter(g => g && String(g.name ?? '').trim() && !seen.has(String(g.name).trim()) && seen.add(String(g.name).trim()))
    .map(g => Object.assign({ name: String(g.name).trim(), signals: g.divider ? [] : [...new Set(prefixes(g.signals))], color: colorOk(g.color) },
      g.uid ? { uid: g.uid } : {}, g.divider ? { divider: true } : {}));   // divider: a line with its name between your groups, no signals
}
