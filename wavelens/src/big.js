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
const bigWord = (u, p, n) => { while (p < n && u[p] > 32) p++; return p; };
const bigText = (u, a, b) => { let s = ''; for (let i = a; i < b; i++) s += String.fromCharCode(u[i]); return s; };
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
// The words of the body from a to b, by the rules of vcd.js (vcdOpens, vcdEndOf, vcdTime, vcdGlued: the whole reader's):
// a time (#t) sets st.t (dump units) and calls on(-1); a value change calls on(slot, v0, v1, c) with the slot of its
// variable (-1: a code no $var declares), its value's bytes [v0, v1) and its kind c ('b' a vector, 'r' a real, 's' a
// string, '1' a scalar: v0 its digit, 'g' a vector glued to its code); $comment and the like are skipped to their $end.
// -> the byte where the walk stopped: b, or the start of a word cut at b when more follows (last false: it waits for the next).
function bigScan(B, u, a, b, last, st, on) {
  const slot = B.slotAt;
  let p = a;
  while (p < b) {
    const c = u[p];
    if (c <= 32) { p++; continue; }
    const w0 = p; p = bigWord(u, p, b);
    if (p >= b && !last) return w0;
    if (c === 35) {   // #time (vcdTime): its digits read here; another word (#1e1, more than 15 digits) by the rule's text
      let t = 0, i = w0 + 1; for (; i < p && u[i] >= 48 && u[i] <= 57; i++) t = t * 10 + u[i] - 48;
      if (i < p || i === w0 + 1 || p - w0 > 16) {
        t = vcdTime(bigText(u, w0, p));
        if (Number.isNaN(t)) {
          if (p === w0 + 1 && last) { let e = p; while (e < b && u[e] <= 32) e++; if (e >= b) continue; }   // a "#" alone at the end: cut off
          throw new Error(`"${bigText(u, w0, p).slice(0, 40)}" is not a time`);
        }
      }
      st.t = t; on(-1); continue;
    }
    if (c === 36) {   // $dumpvars $dumpall $dumpon $dumpoff $end: words; $comment and the like: to their $end (vcdOpens, vcdEndOf)
      if (!vcdOpens(bigText(u, w0, p))) continue;
      const e = vcdEndOf(k => u[k], p, b);
      if ((e < 0 || e + 4 >= b) && !last) return w0;
      p = e < 0 ? b : e + 4;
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
    // a scalar: its digit, then its code; a vector glued to its code without its b (Questa's integers): vcdGlued
    let s = slot(u, w0 + 1, p), j = 1;
    if (s < 0) {
      const g = vcdGlued(p - w0, k => VCD_DIGIT(u[w0 + k]), q => { const k = slot(u, w0 + q, p); return k < 0 ? undefined : B.gw[k]; });
      if (g) { j = g; s = slot(u, w0 + g, p); }
    }
    on(s, w0, w0 + j, j === 1 ? '1' : 'g');
  }
  return p;
}

// The header of a VCD (its bytes up to "$enddefinitions $end") -> what a read needs of it: the slot of every id code, each
// slot's width and kind, gw: the width vcdGlued knows it by (the widest it is declared at, 0 a text or an event: vcd.js's
// codes), the scopes and $var lines to write the declarations of some of them, the time unit.
function bigHeader(text) {
  const toks = text.split(/\s+/), items = [], codes = new Map(), width = [], kind = [], gw = [];
  let ts = '1ps', unit = 1;
  for (let i = 0; i < toks.length; i++) {
    const k = toks[i];
    if (k === '$scope') { const j = toks.indexOf('$end', i); items.push({ open: toks.slice(i, j + 1).join(' ') }); i = j; }
    else if (k === '$upscope') { items.push({ close: true }); i = toks.indexOf('$end', i); }
    else if (k === '$var') {
      const j = toks.indexOf('$end', i), code = toks[i + 3];
      if (!codes.has(code)) { codes.set(code, width.length); width.push(+toks[i + 2] || 1); gw.push(0);
        kind.push(/^(real|realtime|shortreal|real_parameter)$/.test(toks[i + 1]) ? 'r' : toks[i + 1] === 'string' ? 's' : 'b'); }
      const sl = codes.get(code), n = /^(real|realtime|shortreal|real_parameter|string|event)$/.test(toks[i + 1]) ? 0 : +toks[i + 2] || 1;
      gw[sl] = Math.max(gw[sl], n);
      items.push({ line: toks.slice(i, j + 1).join(' '), slot: codes.get(code) }); i = j;
    }
    else if (k === '$timescale') {
      const j = toks.indexOf('$end', i); ts = toks.slice(i + 1, j).join(''); i = j;
      const un = vcdUnit(ts); if (un != null) unit = un;
    }
    else if (k.startsWith('$') && k !== '$end' && k !== '$enddefinitions') { const j = toks.indexOf('$end', i); if (j > i) i = j; }
  }
  return { items, codes, width, kind, gw, ts, unit };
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
// The first time and the last of a dump, guessed before the walk so that the viewer opens at once; the walk learns both
// (bigIndex) and corrects what was guessed (bigEnd: review 2026-11-28 A-05, one source of truth, not rules of their own).
// The first: the first #time of the body (0 when a value comes before it), a section ($comment … $end) and a value's
// code (b1 #5: #5 a code) not taken for one; null: none in this text.
function bigFirstTime(s) {
  const ws = s.split(/\s+/); let sec = false;
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i]; if (!w) continue;
    if (sec) { if (w === '$end') sec = false; continue; }
    if ('bBrRsS'.includes(w[0])) return 0;
    if (w[0] === '$') { if (vcdOpens(w)) sec = true; continue; }
    const t = vcdTime(w); return Number.isNaN(t) ? 0 : t;   // (a value before the first time: the dump starts at 0, as the reader has it)
  }
  return null;
}
// The last: the largest #time of the file's tail (a time cut short at the end, earlier than the one before it, is not
// it), its sections and a value's code not taken for one; the tail's first word may be cut (cut). A tail that starts inside
// a section may show a time of that section: the walk corrects it (no rule of its own for it). null: none there.
function bigLastTime(s, cut) {
  const ws = s.split(/\s+/).filter(Boolean); let t = null, sec = false;
  for (let i = cut ? 1 : 0; i < ws.length; i++) {
    const w = ws[i];
    if (sec) { if (w === '$end') sec = false; continue; }
    if ('bBrRsS'.includes(w[0])) { i++; continue; }   // a value, then its code (a code may start with # or $)
    if (w[0] === '$') { if (vcdOpens(w)) sec = true; continue; }
    const x = vcdTime(w); if (!Number.isNaN(x)) t = Math.max(t ?? 0, x);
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
  // the first time after the header and the last one of the file guessed (bigFirstTime: at most 1 MB read, bigLastTime: the
  // last 64 KB); the walk corrects them (bigEnd)
  let t0 = null;
  for (let n = 64 << 10; n <= 1 << 20; n *= 4) {
    const u = new Uint8Array(await file.slice(end, end + n).arrayBuffer()); t0 = bigFirstTime(bigText(u, 0, u.length));
    if (t0 != null || end + n >= file.size) break; }
  const a = Math.max(end, file.size - (64 << 10)), ut = new Uint8Array(await file.slice(a).arrayBuffer()), t1 = bigLastTime(bigText(ut, 0, ut.length), a > end);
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
  let pos = B.body, want = piece, prev = 0, back = null, first = null;
  // a time before the one before it: an error, as the reader says it, unless it is the last word of the file (cut short)
  const on = (s, list, k) => {
    if (back) throw new Error(`time goes back: #${back[0]} after #${back[1]} (a VCD lists its times in order)`);
    if (first == null) first = s < 0 ? st.t : 0;   // (a value before the first time: the dump starts at 0)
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
  // the first and the last time as the walk found them: what bigFirstTime / bigLastTime guessed is wrong when the tail starts
  // inside a long $comment (B-12) or the first time is past 1 MB of the body; the walk's are the dump's (t0Was, t1Was: the
  // guesses, bigEnd moves the viewer and says it)
  const tStart = first ?? 0, tEnd = Math.max(tStart, prev);
  if (tStart !== B.t0) { B.t0Was = B.t0; B.t0 = tStart; }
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

/* ---------------- a dump opened in a viewer: one object ---------------- */
// What a viewer's dump is and what reads it (review 2026-11-28 A-02), kept on the viewer (opts.dumpSrc) for its life and
// handed to the next one of the same dump (⟳, Sources…): not on its element (which outlives viewers), not on a File (whose
// own properties a postMessage drops). The lazy File (bigVcd, bigFst, the VS Code tab's host.js) still brings wlLoad /
// wlBig / wlFst / wlEval: they are read here once.
// -> { name, handle, file: the File as picked (what ⟳ and a window read again), lazy: the File the viewer reads (its
//      header) or null, load(codes, win), eval(req), big: the walk of a VCD (bigIndex's B) or null, fst: the FST reader
//      ({file, worker}) or null, notes(): what a window takes of the walk (plain data; null while it runs), release(): the
//      walk stopped and its pieces let go, the reader's Worker ended }
function dumpSource(file, handle = null, orig = null) {
  const lazy = file && file.wlLazy ? file : null, big = (lazy && lazy.wlBig) || null, fst = (lazy && lazy.wlFst) || null;
  return { name: file.name, handle, file: orig || bigOrig(file), lazy, load: (lazy && lazy.wlLoad) || null, eval: (lazy && lazy.wlEval) || null,
    big, fst,
    notes: () => (big && big.ms != null ? { pieces: big.pieces, n: big.n, ms: big.ms, t1: big.t1 } : null),
    release() { if (big) bigStop(big); if (fst) fst.worker.terminate(); } };
}
// whether two sources share what reads them (a viewer made again of the same dump: its walk goes on)
const dumpSame = (a, b) => !!a && !!b && ((!!a.big && a.big === b.big) || (!!a.fst && a.fst === b.fst));

// a read of a File the browser no longer reads (rewritten, grown or removed on disk since it was picked: Chrome's
// NotReadableError, "permission problems") -> what the user can do about it; another error: its own text
const bigChanged = e => !!e && (e.name === 'NotReadableError' || e.name === 'NotFoundError');
function dumpErr(e, file, handle) {
  if (!bigChanged(e)) return (e && e.message) || String(e);
  return `${(file && file.name) || 'the dump'} changed on disk since it was opened: ${handle ? '⟳ reads it again' : 'Open… it again'}`;
}

// the walk found the dump's first or last time other than they were guessed (bigFirstTime, bigLastTime): the viewer's time
// axis moved to them, said in the log
function bigEnd(v, B) {
  const M = v.M, t0 = B.t0 * B.unit, t1 = Math.max(B.t1 * B.unit, t0 + 1), said = [];
  if (t0 === M.t0 && t1 === M.t1) return;
  if (B.t0Was != null && t0 !== M.t0) said.push(`its first time is #${B.t0}, not #${B.t0Was}`);
  if (B.t1Was != null && t1 !== M.t1) said.push(`its last time is #${B.t1}, not #${B.t1Was} as the end of the file seemed (a $comment there?)`);
  M.t0 = t0; M.t1 = t1; if (M.src && M.src.time) Object.assign(M.src.time, { t0, t1 });
  v.span = Math.min(v.span, M.t1 - M.t0); v.t0 = v.clamp(v.t0); v.cursor = Math.min(Math.max(v.cursor, M.t0), M.t1);
  v.draw();
  if (said.length) v.log('warning', `${B.file.name}: ${said.join('; ')}: the time axis is the walk's now`);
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
  B.ready.then(() => { if (VIEWS.has(v) && (B.t0Was != null || B.t1Was != null)) bigEnd(v, B); }, () => {});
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
