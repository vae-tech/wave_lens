/* wavelens/src/big.js — a large VCD opened in the browser (Open…, dropped on a viewer: the setting lazyOpen), read as it is
   needed: what the VS Code tab gets from the sva CLI (sva vcd --header, --codes with its window) made here of the File. */

/* ---------------- a large VCD read as it is needed, in the page ---------------- */
// The viewer gets a File of the dump's header and its first and last times (every module and signal at once, each lazy) and
// wlLoad(codes, win): the VCD text of those id codes as `sva vcd --codes` writes it (a window: --from --to --lod --keep and
// its line "$comment sva window FROM TO STEP INDEX=CHANGES:BUCKET*COUNT/RISES,... $end", the same reduction: model.js
// codesWin). One walk over the file first (in the background: bigIndex) cuts it into pieces of about BIG.piece bytes at the
// boundaries of its words and notes of each the byte it starts at, the time it starts at and the variables that change in
// it; a read walks only the pieces that hold its variables (and, for a window, the last one before it of each: its value at
// the window's start). A signal that changes ten times is read from at most ten pieces, not from the whole gigabyte.
const BIG = { piece: 4 << 20,    // bytes of a piece (more for a dump of more than BIG_PIECES of them; the tests: a few KB)
  cache: 256 << 20 };             // bytes of pieces held: the walk keeps them; a read of many pieces keeps what is held, one of a few the latest
const BIG_PIECES = 1024;        // the pieces of a dump at most: their notes stay small whatever its size
const BIG_DENSE = 1 << 22;      // id codes numbered below this: a table, above: a Map
const BIG_LEN = 7;              // an id code of more characters than this: by its text (a number would lose digits)
const BIG_TS = { s: 1e12, ms: 1e9, us: 1e6, ns: 1e3, ps: 1, fs: 1e-3, as: 1e-6, zs: 1e-9 };   // (vcd.js VCD_UNIT)
const bigWord = (u, p, n) => { while (p < n && u[p] > 32) p++; return p; };
const bigText = (u, a, b) => { let s = ''; for (let i = a; i < b; i++) s += String.fromCharCode(u[i]); return s; };
const bigDigit = c => c === 48 || c === 49 || c === 120 || c === 122 || c === 88 || c === 90;   // 0 1 x z X Z
const BIG_UTF8 = new TextDecoder();
// bytes as the text they are (UTF-8: a string value, an id code of other than ASCII), as the whole reader has them
const bigUtf8 = (u, a, b) => { for (let i = a; i < b; i++) if (u[i] > 127) return BIG_UTF8.decode(u.subarray(a, b)); return bigText(u, a, b); };
// an id code's bytes -> its number as codeIndex counts (the first character the lowest digit), or -1: too long or not ASCII (by its text)
function bigKey(u, a, b) {
  if (b - a > BIG_LEN) return -1;
  let n = 0;
  for (let i = b - 1; i >= a; i--) { if (u[i] > 126) return -1; n = n * 94 + u[i] - 32; }
  return n - 1;
}
// The words of the body from a to b: a time (#t) sets st.t (dump units) and calls on(-1); a value change calls on(slot, v0,
// v1, c) with the slot of its variable (-1: a code no $var declares), its value's bytes [v0, v1) and its kind c ('b' a
// vector, 'r' a real, 's' a string, '1' a scalar: v0 its digit, 'g' a vector glued to its code); $comment and the like are
// skipped to their $end. -> the
// byte where the walk stopped: b, or the start of a word cut at b when more follows (last false: it waits for the next).
function bigScan(B, u, a, b, last, st, on) {
  const slot = B.slotAt;
  let p = a;
  while (p < b) {
    const c = u[p];
    if (c <= 32) { p++; continue; }
    const w0 = p; p = bigWord(u, p, b);
    if (p >= b && !last) return w0;
    if (c === 35) {   // #time (digits; else as the whole reader reads it, vcd.js: #1.5, #1e2 a number, no number left out)
      let t = 0, i = w0 + 1; for (; i < p && u[i] >= 48 && u[i] <= 57; i++) t = t * 10 + u[i] - 48;
      if (i < p || i === w0 + 1) { t = i === w0 + 1 && i === p ? NaN : Number(bigText(u, w0 + 1, p)); if (!Number.isFinite(t)) continue; }
      st.t = t; on(-1); continue;
    }
    if (c === 36) {   // $dumpvars $dumpall $dumpon $dumpoff $end: words; $comment and the like: to their $end
      const kw = bigText(u, w0 + 1, p);
      if (kw === 'dumpvars' || kw === 'dumpall' || kw === 'dumpon' || kw === 'dumpoff' || kw === 'end') continue;
      let e = p;
      for (;;) {
        while (e < b && u[e] !== 36) e++;
        if (e + 4 > b) { if (!last) return w0; p = b; break; }
        if (u[e - 1] <= 32 && u[e + 1] === 101 && u[e + 2] === 110 && u[e + 3] === 100 && (e + 4 === b || u[e + 4] <= 32)) { p = e + 4; break; }
        e++;
      }
      continue;
    }
    if (c === 98 || c === 66 || c === 114 || c === 82 || c === 115 || c === 83) {   // b… r… s…, then its code
      const v1 = p; let k0 = p; while (k0 < b && u[k0] <= 32) k0++;
      const k1 = bigWord(u, k0, b);
      if (k1 >= b && !last) return w0;
      p = k1;
      on(slot(u, k0, k1), w0 + 1, v1, c === 98 || c === 66 ? 'b' : c === 114 || c === 82 ? 'r' : 's');
      continue;
    }
    // a scalar: its digit, then its code; a vector glued to its code without its b (Questa's integers): as vcd.js glued, the
    // longest run of digits whose code is declared that wide, else the longest whose code is declared at all
    let s = slot(u, w0 + 1, p), j = 1;
    if (s < 0 && p - w0 >= 3) {
      let run = 0; while (run < p - w0 - 1 && bigDigit(u[w0 + run])) run++;
      for (let i = run; i >= 2 && j === 1; i--) { const k = slot(u, w0 + i, p); if (k >= 0 && B.width[k] === i) { s = k; j = i; } }
      for (let i = run; i >= 2 && j === 1; i--) { const k = slot(u, w0 + i, p); if (k >= 0) { s = k; j = i; } }
    }
    on(s, w0, w0 + j, j === 1 ? '1' : 'g');
  }
  return p;
}

// The header of a VCD (its bytes up to "$enddefinitions $end") -> what a read needs of it: the slot of every id code, each
// slot's width and kind, the scopes and $var lines to write the declarations of some of them, the time unit.
function bigHeader(text) {
  const toks = text.split(/\s+/), items = [], codes = new Map(), width = [], kind = [];
  let ts = '1ps', unit = 1;
  for (let i = 0; i < toks.length; i++) {
    const k = toks[i];
    if (k === '$scope') { const j = toks.indexOf('$end', i); items.push({ open: toks.slice(i, j + 1).join(' ') }); i = j; }
    else if (k === '$upscope') { items.push({ close: true }); i = toks.indexOf('$end', i); }
    else if (k === '$var') {
      const j = toks.indexOf('$end', i), code = toks[i + 3];
      if (!codes.has(code)) { codes.set(code, width.length); width.push(+toks[i + 2] || 1);
        kind.push(/^(real|realtime|shortreal|real_parameter)$/.test(toks[i + 1]) ? 'r' : toks[i + 1] === 'string' ? 's' : 'b'); }
      items.push({ line: toks.slice(i, j + 1).join(' '), slot: codes.get(code) }); i = j;
    }
    else if (k === '$timescale') {
      const j = toks.indexOf('$end', i); ts = toks.slice(i + 1, j).join(''); i = j;
      const m = /^(\d+)(s|ms|us|ns|ps|fs|as|zs)$/.exec(ts); if (m) unit = +m[1] * BIG_TS[m[2]];
    }
    else if (k.startsWith('$') && k !== '$end' && k !== '$enddefinitions') { const j = toks.indexOf('$end', i); if (j > i) i = j; }
  }
  return { items, codes, width, kind, ts, unit };
}

// the byte after the header's "$enddefinitions $end" (its words, a section such as $comment … $end skipped whole) in the
// first n bytes of u, or -1: not yet (st, where the search stopped, goes on from there with more bytes: the search of a
// large header is not made again from its start for every piece read)
function bigHeadEnd(u, n = u.length, st = { p: 0, sec: false, defs: false }) {
  let p = st.p;
  for (;;) {
    while (p < n && u[p] <= 32) p++;
    if (p >= n) { st.p = p; return -1; }
    const w0 = p; p = bigWord(u, p, n);
    if (p >= n) { st.p = w0; return -1; }   // a word cut at the end of what is read: the next piece first
    const w = u[w0] === 36 ? bigText(u, w0, p) : '';
    if (st.sec) { if (w === '$end') { st.sec = false; if (st.defs) return p; } continue; }
    if (w === '$enddefinitions') { st.defs = true; st.sec = true; } else if (w && w !== '$end') st.sec = true;
  }
}
const BIG_HEAD = 256 << 20;   // a header longer than this (no $enddefinitions in it): not a VCD
// a stop of the walk; the pieces it holds given back
function bigStop(B) { if (!B) return; B.stopped = true; B.cache.clear(); B.held = 0; }
// The first time of a text from its start (last false; 0 when a value comes first), or the largest of its times (last true: the end of the file; mid:
// read from a place that may be inside a section, what comes before a $end that no section opened is left out); the words
// of a section ($comment … $end) are not times. null: none.
function bigTime(s, last, mid = false) {
  const ws = s.split(/\s+/); let i = 0, t = null, sec = false;
  if (mid) { const e = ws.indexOf('$end'), o = ws.findIndex(w => /^\$./.test(w) && w !== '$end');   // ($dumpoff … $end too)
    if (e >= 0 && (o < 0 || e < o)) i = e + 1; }
  for (; i < ws.length; i++) {
    const w = ws[i];
    if (sec) { if (w === '$end') sec = false; continue; }
    if ('bBrRsS'.includes(w[0])) { if (!last) return 0; i++; continue; }   // a value, then its code (a code may start with $)
    if (w[0] === '$') { if (!/^\$(end|dumpvars|dumpall|dumpon|dumpoff)$/.test(w)) sec = true; continue; }
    if (w[0] === '#' && /^#\d+$/.test(w)) { if (!last) return +w.slice(1); t = Math.max(t ?? 0, +w.slice(1)); }
    else if (!last && w) return 0;   // a value before the first time (a $dumpvars block): the dump starts at 0, as the reader has it
  }
  return t;
}
// A File of a VCD -> the File the viewer opens lazy (its header, then "#first #last"), with wlLoad and wlBig (the index being
// made: big.ready, big.progress(fn), big.stop()). An error: the File is no VCD the walk can read (the viewer reads it whole;
// e.notVcd: it is no VCD at all, said so and not read). prior: the walk's notes of the same File made already ({pieces, n,
// ms}: a window of the waves, detach.js), not walked again; taken only from a walk that was done (ms).
async function bigVcd(file, prior = null) {
  // the header: pieces of 1 MB until its "$enddefinitions $end" outside a section ($comment … $end may name it)
  // (a file that does not start with a $keyword is no VCD: said at once, not read whole first)
  const notVcd = m => Object.assign(new Error(m), { notVcd: true });
  let head = new Uint8Array(1 << 20), got = 0, end = -1;
  const st = { p: 0, sec: false, defs: false };
  while (end < 0) {
    if (got >= file.size) throw new Error('no $enddefinitions: not a VCD');
    if (got >= BIG_HEAD) throw notVcd(`no $enddefinitions in its first ${BIG_HEAD >> 20} MB: not a VCD`);
    const more = new Uint8Array(await file.slice(got, Math.min(file.size, got + (1 << 20))).arrayBuffer());
    if (got + more.length > head.length) {
      const all = new Uint8Array(Math.max(2 * head.length, got + more.length)); all.set(head.subarray(0, got)); head = all; }
    head.set(more, got); got += more.length;
    if (got === more.length) { let i = 0; if (head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf) i = 3;   // (a UTF-8 BOM)
      while (i < got && head[i] <= 32) i++;
      if (i < got && head[i] !== 36) throw notVcd('not a VCD (a VCD starts with a $keyword such as $date, $timescale or $scope)'); }
    end = bigHeadEnd(head, got, st);
  }
  const H = bigHeader(new TextDecoder().decode(head.subarray(0, end)));
  const B = Object.assign(H, { file, size: file.size, body: end, pieces: [], cache: new Map(), held: 0, stopped: false, n: 0 });
  const keyOf = c => (c.length > BIG_LEN || /[^\x21-\x7e]/.test(c) ? -1 : codeIndex(c));   // as bigKey of its bytes (not ASCII: by its text)
  let maxKey = 0; for (const c of H.codes.keys()) maxKey = Math.max(maxKey, keyOf(c));
  const dense = maxKey < BIG_DENSE ? new Int32Array(maxKey + 1).fill(-1) : null, byKey = new Map(), byText = new Map();
  for (const [c, s] of H.codes) { const k = keyOf(c); if (k < 0) byText.set(c, s); else if (dense) dense[k] = s; else byKey.set(k, s); }
  B.slotAt = (u, a, b) => { const k = bigKey(u, a, b); if (k < 0) { const s = byText.get(bigUtf8(u, a, b)); return s === undefined ? -1 : s; }
    if (dense) return k < dense.length ? dense[k] : -1; const s = byKey.get(k); return s === undefined ? -1 : s; };
  // the first time after the header and the last one of the file (its end read backwards; bigTime)
  let t0 = null, t1 = null;
  for (let n = 64 << 10; ; n *= 4) {
    const u = new Uint8Array(await file.slice(end, end + n).arrayBuffer()); t0 = bigTime(bigText(u, 0, u.length), false);
    if (t0 != null || end + n >= file.size) break; }
  for (let n = 64 << 10; ; n *= 4) { const a = Math.max(end, file.size - n), u = new Uint8Array(await file.slice(a).arrayBuffer());
    t1 = bigTime(bigText(u, 0, u.length), true, a > end); if (t1 != null || a === end) break; }
  B.t0 = t0 ?? 0; B.t1 = Math.max(t1 ?? B.t0, B.t0);
  if (prior && prior.pieces && prior.ms != null) {
    Object.assign(B, { pieces: prior.pieces, n: prior.n, ms: prior.ms }, prior.t1 != null ? { t1: Math.max(prior.t1, B.t0) } : {});
    B.ready = Promise.resolve(B); }
  else B.ready = bigIndex(B);
  B.ready.catch(() => {});   // said by the reads that wait for it (and by the viewer's log)
  const lazy = new File([head.subarray(0, end), `\n#${B.t0}\n#${B.t1}\n`], file.name, { lastModified: file.lastModified });
  return Object.assign(lazy, { wlLazy: true, wlBig: B, wlLoad: (codes, win) => {
    const ask = { stop: false }, p = bigLoad(B, codes, win, ask); p.stop = () => { ask.stop = true; }; return p; } });
}

// The walk that cuts the body into pieces: per piece {off, end, t (the time at its start), has (its slots: a sorted list, or
// bits when that is smaller)}; B.n the value changes, B.progress(fn) called with the bytes read and the size.
async function bigIndex(B) {
  const piece = Math.max(BIG.piece, Math.ceil((B.size - B.body) / BIG_PIECES)), n = B.width.length, seen = new Int32Array(n).fill(-1);
  const st = { t: 0 }, t00 = performance.now();
  let pos = B.body, want = piece, prev = 0, back = null;
  // a time before the one before it: an error, as the reader says it, unless it is the last word of the file (cut short)
  const on = (s, list, k) => {
    if (back) throw new Error(`time goes back: #${back[0]} after #${back[1]} (a VCD lists its times in order)`);
    if (s < 0) { if (st.t < prev) back = [st.t, prev]; else prev = st.t; return; }
    B.n++; if (seen[s] !== k) { seen[s] = k; list.push(s); }
  };
  while (pos < B.size) {
    if (B.stopped) throw Object.assign(new Error('stopped'), { stopped: true });
    const u = new Uint8Array(await B.file.slice(pos, Math.min(B.size, pos + want)).arrayBuffer()), last = pos + u.length >= B.size;
    const held = B.held + u.length <= BIG.cache;
    const k = B.pieces.length, list = [], t = st.t;
    const r = bigScan(B, u, 0, u.length, last, st, s => on(s, list, k));
    if (r === 0 && !last) { want *= 2; continue; }   // one word longer than a piece (a $comment): a larger piece
    want = piece;
    list.sort((a, b) => a - b);
    const has = list.length * 4 > (n + 7) >> 3 ? bigBits(list, n) : Uint32Array.from(list);
    B.pieces.push({ off: pos, end: pos + r, t, has });
    if (held) { const c = r === u.length ? u : u.slice(0, r); B.cache.set(k, c); B.held += c.length; }
    pos += r;
    if (B.progress) B.progress(pos - B.body, B.size - B.body);
    await new Promise(ok => setTimeout(ok, 0));   // the page goes on between pieces
  }
  if (back) st.t = prev;
  // the last time as the walk found it: the guess from the file's tail (bigTime) can be wrong when the tail starts inside a
  // long $comment (review 2026-11-28 B-12); the walk's is the dump's (t1Was: the guess, said by bigWatch)
  const tEnd = Math.max(B.t0, prev);
  if (tEnd !== B.t1) { B.t1Was = B.t1; B.t1 = tEnd; }
  B.ms = Math.round(performance.now() - t00);
  return B;
}
const bigBits = (list, n) => { const b = new Uint8Array((n + 7) >> 3); for (const s of list) b[s >> 3] |= 1 << (s & 7); return b; };
function bigHas(h, s) {
  if (h instanceof Uint8Array) return ((h[s >> 3] >> (s & 7)) & 1) === 1;
  let lo = 0, hi = h.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (h[m] < s) lo = m + 1; else hi = m; }
  return lo < h.length && h[lo] === s;
}
// a piece's bytes: held, or read (and held while there is room; a read of a few pieces, a window, makes room for them: the
// pieces of the window of now stay held, a walk over the whole dump does not push them out)
async function bigPiece(B, k, few) {
  const p = B.pieces[k], c = B.cache.get(k);
  if (c) { B.cache.delete(k); B.cache.set(k, c); return c; }
  const fly = B.fly || (B.fly = new Map());   // a piece being read: the reads of it at once wait for that one (counted once)
  if (fly.has(k)) return fly.get(k);
  const r = (async () => {
    const u = new Uint8Array(await B.file.slice(p.off, p.end).arrayBuffer());
    if (B.cache.has(k)) return B.cache.get(k);
    if (few) while (B.held + u.length > BIG.cache && B.cache.size) { const [k0, u0] = B.cache.entries().next().value; B.cache.delete(k0); B.held -= u0.length; }
    if (B.held + u.length <= BIG.cache && !B.stopped) { B.cache.set(k, u); B.held += u.length; }
    return u;
  })();
  fly.set(k, r);
  try { return await r; } finally { fly.delete(k); }
}

// The VCD text of some id codes, as sva vcd --codes writes it: their declarations (the scopes they are in), then their
// changes; win {from, to, lod, keep} (ps): a window of them as --codes --from --to --lod --keep (fst_lod of sva/cli/src/vcd.rs):
// each one's value at `from` under #from as $dumpvars, its changes after `from` up to `to`, #to; one with more than keep
// changes there reduced to lod buckets (a bucket of one or two changes whole, of more its last change only), named on the
// line "$comment sva window FROM TO STEP INDEX=CHANGES:BUCKET*COUNT/RISES,... $end" (the dump's unit; INDEX: codeIndex).
async function bigLoad(B, codes, win, ask) {
  await B.ready;
  const stopped = () => Object.assign(new Error('stopped'), { stopped: true });
  const want = new Map();   // slot -> {code, w, before, n, exact, buckets}
  for (const c of codes) {
    const s = B.codes.get(c);
    if (s !== undefined && !want.has(s)) want.set(s, { code: c, w: B.width[s], before: null, n: 0, exact: [], buckets: null });
  }
  // the declarations: the scopes that hold one of them, their $var lines
  const out = [`$timescale ${B.ts} $end`], open = [];
  let shown = 0;
  for (const it of B.items) {
    if (it.open) open.push({ line: it.open, out: false });
    else if (it.close) { const o = open.pop(); if (o && o.out) out.push('$upscope $end'); }
    else if (want.has(it.slot)) {
      for (const o of open) if (!o.out) { out.push(o.line); o.out = true; }
      out.push(it.line); shown++;
    }
  }
  out.push('$enddefinitions $end');
  if (!shown) return out.join('\n') + '\n';
  const ws = win && win.lod != null;
  const U = B.unit, from = ws ? Math.max(0, Math.floor((win.from ?? B.t0 * U) / U)) : -Infinity, to = ws ? Math.ceil((win.to ?? B.t1 * U) / U) : Infinity;
  const step = ws ? Math.max(1, Math.ceil((to - from) / Math.max(1, win.lod))) : 0, keep = ws ? Math.max(1, win.keep ?? 16384) : Infinity;
  // the pieces to read: each one that holds one of them up to `to`; for a window those from the one `from` is in, and of the
  // ones before it the last that holds each (its value at `from`)
  const P = B.pieces, slots = [...want.keys()], read = new Set();
  let kf = 0; if (ws) { let lo = 0, hi = P.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (P[m].t <= from) lo = m; else hi = m - 1; } kf = lo; }
  for (let k = kf; k < P.length && P[k].t <= to; k++) if (slots.some(s => bigHas(P[k].has, s))) read.add(k);
  if (ws) for (const s of slots) for (let k = kf - 1; k >= 0; k--) if (bigHas(P[k].has, s)) { read.add(k); break; }
  // a change kept is an object {t, seq, line, rise}; its line is made of the piece's bytes when the piece is done (settle): a
  // dense bucket overwrites its last change in place many times, a text made for each would be most of the time of a read
  const all = [], ix = new Int32Array(B.width.length).fill(-1), xs = [...want.values()];   // a slot's place in xs (-1: not asked)
  slots.forEach((s, i) => { ix[s] = i; });
  let seq = 0, pend = [];
  const lineOf = o => (o.c === '1' ? String.fromCharCode(o.u[o.v0]) + o.x.code : (o.c === 'g' ? 'b' : o.c) + bigUtf8(o.u, o.v0, o.v1) + ' ' + o.x.code);
  const hold = (o, x, u, v0, v1, c) => { o.x = x; o.u = u; o.v0 = v0; o.v1 = v1; o.c = c; o.line = null; if (!o.p) { o.p = true; pend.push(o); } };
  const settle = () => { for (const o of pend) { if (o.u) o.line = lineOf(o); o.u = null; o.p = false; } pend = []; };
  const into = (bs, i, o) => {   // a change into its bucket: one or two kept, of more the last only
    let b = bs[bs.length - 1];
    if (!b || b.i !== i) { b = { i, n: 0, rises: 0, kept: [] }; bs.push(b); }
    b.n++; if (o.rise) b.rises++;
    if (b.n <= 2) b.kept.push(o); else { b.kept.length = 1; b.kept[0] = o; }
  };
  for (const k of [...read].sort((a, b) => a - b)) {
    if (ask.stop) throw stopped();
    const u = await bigPiece(B, k, read.size <= 8), st = { t: P[k].t };
    bigScan(B, u, 0, u.length, true, st, (s, v0, v1, c) => {
      if (s < 0 || ix[s] < 0 || st.t > to) return;
      const x = xs[ix[s]], t = st.t;
      if (!ws) { const o = { t, seq: ++seq }; hold(o, x, u, v0, v1, c); all.push(o); return; }
      if (t <= from) { hold(x.before || (x.before = {}), x, u, v0, v1, c); return; }
      x.n++; seq++;
      const rise = x.w === 1 && (c === '1' ? u[v0] === 49 : v1 - v0 === 1 && u[v0] === 49), i = Math.floor((t - from - 1) / step);
      if (x.buckets) {   // a dense bucket's last change overwritten in place
        const bs = x.buckets, b = bs[bs.length - 1];
        if (b && b.i === i && b.n >= 2) {
          b.n++; if (rise) b.rises++; b.kept.length = 1;
          const o = b.kept[0]; o.t = t; o.seq = seq; hold(o, x, u, v0, v1, c); return;
        }
        const o = { t, seq, rise }; hold(o, x, u, v0, v1, c); into(bs, i, o); return;
      }
      const o = { t, seq, rise }; hold(o, x, u, v0, v1, c); x.exact.push(o);
      if (x.exact.length > keep) {   // past keep: what is held into buckets, by the same rule
        const bs = []; for (const e of x.exact) into(bs, Math.floor((e.t - from - 1) / step), e);
        x.buckets = bs; x.exact = [];
      }
    });
    settle();
  }
  if (!ws) {
    all.sort((a, b) => a.t - b.t || a.seq - b.seq);
    let now = null;
    for (const o of all) { if (o.t !== now) { out.push('#' + o.t); now = o.t; } out.push(o.line); }
    return out.join('\n') + '\n';
  }
  let note = `$comment sva window ${from} ${to} ${step}`;
  for (const x of want.values()) {
    if (x.buckets) note += ` ${codeIndex(x.code)}=${x.n}:` + x.buckets.filter(b => b.n > 2).map(b => `${b.i}*${b.n}/${b.rises}`).join(',');
  }
  out.push(note + ' $end', '#' + from, '$dumpvars');
  for (const x of want.values()) if (x.before) out.push(x.before.line);
  out.push('$end');
  const kept = [];
  for (const x of want.values()) { if (x.buckets) for (const b of x.buckets) kept.push(...b.kept); else kept.push(...x.exact); }
  kept.sort((a, b) => a.t - b.t || a.seq - b.seq);
  let now = from;
  for (const o of kept) { if (o.t !== now) { out.push('#' + o.t); now = o.t; } out.push(o.line); }
  if (now < to) out.push('#' + to);
  return out.join('\n') + '\n';
}

// the File a lazy one was made of (the dump as it was picked: what ⟳ and a window read again), or the File itself
const bigOrig = f => (f && ((f.wlBig && f.wlBig.file) || (f.wlFst && f.wlFst.file))) || f;
// a read of a File the browser no longer reads (rewritten, grown or removed on disk since it was picked: Chrome's
// NotReadableError, "permission problems") -> what the user can do about it; another error: its own text
const bigChanged = e => !!e && (e.name === 'NotReadableError' || e.name === 'NotFoundError');
function dumpErr(e, file, handle) {
  if (!bigChanged(e)) return (e && e.message) || String(e);
  return `${(file && file.name) || 'the dump'} changed on disk since it was opened: ${handle ? '⟳ reads it again' : 'Open… it again'}`;
}

// the walk found the dump's last time other than its tail seemed: the viewer's end moved to it, said in the log
function bigEnd(v, B) {
  const M = v.M, t1 = Math.max(B.t1 * B.unit, M.t0 + 1);
  if (t1 === M.t1) return;
  M.t1 = t1; if (M.src && M.src.time) M.src.time.t1 = t1;
  v.span = Math.min(v.span, M.t1 - M.t0); v.t0 = v.clamp(v.t0); if (v.cursor > M.t1) v.cursor = M.t1;
  v.draw();
  v.log('warning', `${B.file.name}: its last time is #${B.t1}, not #${B.t1Was} as the end of the file seemed (a $comment there): the time axis ends there now`);
}

// the setting lazyOpen (MB): a VCD of this size or more is read as it is needed; 0: every one, false / null: none
const bigOpen = (mb, size) => mb !== false && mb != null && Number.isFinite(+mb) && size >= +mb * (1 << 20);
// the walk of a viewer's dump said as it goes (a toast at most every half second) and when it is done (the log)
function bigWatch(v, B) {
  const name = B.file.name; let said = 0;
  B.progress = (done, all) => {
    const now = performance.now(); if (now - said < 500 || !VIEWS.has(v)) return;
    said = now; v.toast(`${name}: finding where its signals change, ${Math.floor((100 * done) / Math.max(1, all))} %`);
  };
  B.ready.then(() => { if (VIEWS.has(v) && B.t1Was != null) bigEnd(v, B); }, () => {});
  B.ready.then(() => { if (VIEWS.has(v)) v.log('ok', `${name}: ${B.n.toLocaleString('en')} value changes in ${B.pieces.length} pieces of the file, ` +
    `walked in ${(B.ms / 1000).toFixed(1)} s: each signal is read from the pieces that hold it`); },
  e => { if (VIEWS.has(v) && !e.stopped) v.log('error', `${name}: cannot be read as it is needed: ` +
    dumpErr(e, B.file, v.opts.dumpSrc && v.opts.dumpSrc.handle)); });
}

/* ---------------- an FST in the page, read as it is needed (wavelens/fst.wasm.js) ---------------- */
// With wavelens/fst.wasm.js on the page (viewer.html has it), an FST opened is read the same way, by the FST reader of sva
// vcd built as WebAssembly (sva/fstwasm): its header, then the signals shown, the window of each, the answers the CLI
// gives the VS Code tab. The module runs in a Web Worker of its own (made of this text: a page from file:// too), which
// reads the File where the reader asks (FileReaderSync: a few blocks of it, never the whole file).
function bigFstWorker() {
  let ex = null, file = null, mod = null;
  const frs = new FileReaderSync(), enc = new TextEncoder(), dec = new TextDecoder();
  const unpack = async w => { const b = atob(w.deflate), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
    return new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()); };
  const read = (off, len, dst) => { const a = new Uint8Array(frs.readAsArrayBuffer(file.slice(off, off + len)));
    new Uint8Array(ex.memory.buffer, dst, a.length).set(a); return a.length; };
  self.onmessage = async e => {
    const m = e.data;
    try {
      if (m.wasm) { mod = await WebAssembly.compile(await unpack(m.wasm)); ex = (await WebAssembly.instantiate(mod, { env: { fst_read: read } })).exports;
        file = m.file; self.postMessage({ id: m.id, text: '' }); return; }
      let p;
      if (m.op === 'header') p = ex.fst_header(file.size);
      else { const b = enc.encode(m.codes.join(' ')), q = ex.fst_alloc(b.length); new Uint8Array(ex.memory.buffer, q, b.length).set(b);
        p = ex.fst_codes(file.size, q, b.length, m.from ?? -1, m.to ?? -1, m.lod || 0, m.keep || 0); ex.fst_free(q, b.length); }
      const t = dec.decode(new Uint8Array(ex.memory.buffer, p, ex.fst_result_len()));
      self.postMessage(t[0] === '\0' ? { id: m.id, error: t.slice(1) } : { id: m.id, text: t });
    } catch (err) {
      // the reader stopped by a trap (a panic: panic = "abort", "unreachable"): said as what it means; a new instance for the
      // next read (the one that trapped may hold a half-done state)
      const trap = err instanceof WebAssembly.RuntimeError;
      if (trap && mod) try { ex = (await WebAssembly.instantiate(mod, { env: { fst_read: read } })).exports; } catch (e) { /* the next read says it */ }
      self.postMessage({ id: m.id, error: trap ? 'not an FST the reader can read (damaged or cut short?)' : String((err && err.message) || err) });
    }
  };
}
// A File of an FST -> the File the viewer opens lazy (its header: every module and signal, nothing read) with wlLoad (as
// big.js's VCD); an error: no fst.wasm.js on the page, or the File is no FST the reader reads.
async function bigFst(file) {
  if (!G.WAVELENS_FST_WASM) throw new Error('an FST is read in a page that has wavelens/fst.wasm.js (wavelens/viewer.html)');
  const url = URL.createObjectURL(new Blob([`(${bigFstWorker})();`], { type: 'text/javascript' })), w = new Worker(url), wait = new Map();
  URL.revokeObjectURL(url);
  let n = 0;
  w.onmessage = e => { const k = wait.get(e.data.id); if (!k) return; wait.delete(e.data.id);
    if (e.data.error != null) k.no(new Error(e.data.error)); else k.ok(e.data.text); };
  w.onerror = e => { for (const k of wait.values()) k.no(new Error(e.message || 'the FST reader stopped')); wait.clear(); };
  const send = m => new Promise((ok, no) => { const id = ++n; wait.set(id, { ok, no }); w.postMessage(Object.assign({ id }, m)); });
  await send({ wasm: G.WAVELENS_FST_WASM, file });
  let head;
  try { head = await send({ op: 'header' }); } catch (e) { w.terminate(); throw e; }
  const lazy = new File([head], file.name, { lastModified: file.lastModified });
  return Object.assign(lazy, { wlLazy: true, wlFst: { file, worker: w }, wlLoad: (codes, win) => {
    const o = win || {}, p = send({ op: 'codes', codes, from: o.lod ? o.from : null, to: o.lod ? o.to : null, lod: o.lod || 0, keep: o.keep || 0 });
    p.stop = () => {};   // (a read of the worker runs to its end; its answer, no longer wanted, is dropped by the viewer)
    return p; } });
}
