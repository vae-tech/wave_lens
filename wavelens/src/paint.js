/* wavelens/src/paint.js — drawing: the canvas and SVG painters, signals, axis, edges, rows, markers, bookmarks and
   arrows, the arrow-label lanes and module bands. */

/* ---------------- painters: one drawing routine, two back-ends ---------------- */
class CanvasPainter {
  constructor(g, cs, S, dpr = 1) { this.g = g; this.cs = cs; this.S = S; this.dpr = dpr; this.cache = Object.create(null); this.fade = 1;
    this.mono = cs.getPropertyValue('--font-mono').trim() || 'monospace'; this.body = cs.getPropertyValue('--font-body').trim() || 'sans-serif'; }
  // a thin vertical segment (an axis tick, the cursor, a bus edge, a level change) on the middle of a device pixel: sharp
  snap(cmds, w) {
    if (w > 1.2) return cmds;
    const d = this.dpr, sx = x => (Math.round(x * d - 0.5) + 0.5) / d, line = c => c && (c[0] === 'M' || c[0] === 'L');
    return cmds.map((c, i) => line(c) && ((cmds[i + 1] && cmds[i + 1][0] === 'L' && Math.abs(cmds[i + 1][1] - c[1]) < 1e-6) ||
      (c[0] === 'L' && line(cmds[i - 1]) && Math.abs(cmds[i - 1][1] - c[1]) < 1e-6)) ? [c[0], sx(c[1]), c[2]] : c);
  }
  col(n) { // a token, "--x" / "var(--x)" (any custom property of the page), or a colour
    if (this.cache[n]) return this.cache[n];
    const p = (hasKey(TOK, n) && TOK[n]) || (/^--[\w-]+$/.test(n) ? n : (/^var\((--[\w-]+)\)$/.exec(n) || [])[1]);
    return (this.cache[n] = p ? this.cs.getPropertyValue(p).trim() || '#888' : n);
  }
  path(cmds, st) {
    const g = this.g; g.beginPath();
    if (st.stroke && !st.fill) cmds = this.snap(cmds, st.w ?? 1);
    for (const c of cmds) {
      if (c[0] === 'M') g.moveTo(c[1], c[2]); else if (c[0] === 'L') g.lineTo(c[1], c[2]);
      else if (c[0] === 'C') g.bezierCurveTo(c[1], c[2], c[3], c[4], c[5], c[6]); else g.closePath();
    }
    g.globalAlpha = (st.alpha ?? 1) * this.fade;
    if (st.fill) { g.fillStyle = this.col(st.fill); g.fill(); }
    // a width 0 (traceWidth: 0) is no line: the canvas would keep the width before it
    if (st.stroke && st.w !== 0) { g.strokeStyle = this.col(st.stroke); g.lineWidth = st.w || 1; g.setLineDash(st.dash || []); g.stroke(); g.setLineDash([]); }
    g.globalAlpha = 1;
  }
  rect(x, y, w, h, fill, alpha = 1) { const g = this.g; g.globalAlpha = alpha * this.fade; g.fillStyle = this.col(fill); g.fillRect(x, y, w, h);
    g.globalAlpha = 1; }
  font(st) { return `${st.weight || 400} ${st.size || 11}px ${st.body ? this.body : this.mono}`; }
  text(x, y, s, st = {}) {
    const g = this.g; g.font = this.font(st); g.fillStyle = this.col(st.fill || 'fg');
    g.textAlign = { start: 'left', middle: 'center', end: 'right' }[st.anchor || 'start']; g.textBaseline = 'middle';
    g.globalAlpha = this.fade; g.fillText(s, x, y); g.globalAlpha = 1;
  }
  measure(s, st = {}) { this.g.font = this.font(st); return this.g.measureText(s).width; }
  clip(x, y, w, h, fn) { const g = this.g; g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); fn(); g.restore(); }
}
let clipId = 0, measureCtx = null, LIST_ID = 0;
class SvgPainter {
  constructor(S) {
    this.out = []; this.S = S; this.fade = 1;
    const cs = getComputedStyle(document.documentElement);
    this.monoF = S.fontMono || cs.getPropertyValue('--font-mono').trim() || 'monospace'; this.bodyF = S.fontBody || cs.getPropertyValue('--font-body').trim() ||
      'sans-serif';
    measureCtx = measureCtx || document.createElement('canvas').getContext('2d');
  }
  col(n) { return !n ? 'none' : hasKey(TOK, n) ? `var(${TOK[n]})` : /^--[\w-]+$/.test(n) ? `var(${n})` : esc(n); }
  path(cmds, st) {
    const f = v => Math.round(v * 100) / 100;
    const d = cmds.map(c => c[0] + c.slice(1).map(f).join(' ')).join('');
    let css = `fill:${st.fill ? this.col(st.fill) : 'none'}`;
    if (st.stroke) css += `;stroke:${this.col(st.stroke)};stroke-width:${st.w ?? 1}` + (st.dash ? `;stroke-dasharray:${st.dash.join(' ')}` : '');
    const op = (st.alpha ?? 1) * this.fade;
    if (op !== 1) css += `;opacity:${op}`;
    this.out.push(`<path d="${d}" style="${css}"/>`);
  }
  rect(x, y, w, h, fill, alpha = 1) { const op = alpha * this.fade;
    this.out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" style="fill:${this.col(fill)}${op !== 1 ? ';opacity:' + op : ''}"/>`); }
  text(x, y, s, st = {}) {
    this.out.push((`<text x="${Math.round(x * 100) / 100}" y="${Math.round(y * 100) / 100}" dominant-baseline="central" ` +
        `text-anchor="${st.anchor || 'start'}" ` +
        `style="font-family:var(${st.body ? '--font-body' : '--font-mono'});font-size:${st.size || 11}px;font-weight:${st.weight || 400};` +
        `fill:${this.col(st.fill || 'fg')}${this.fade !== 1 ? ';opacity:' + this.fade : ''}">${esc(s)}</text>`));
  }
  measure(s, st = {}) { measureCtx.font = `${st.weight || 400} ${st.size || 11}px ${st.body ? this.bodyF : this.monoF}`; return measureCtx.measureText(s).width;
    }
  clip(x, y, w, h, fn) { const id = 'wvfclip' + (++clipId);
    this.out.push(`<clipPath id="${id}"><rect x="${x}" y="${y}" width="${w}" height="${h}"/></clipPath><g clip-path="url(#${id})">`); fn();
    this.out.push('</g>'); }
}

/* ---------------- shared drawing ---------------- */
function arrowHead(P, x, y, fx, fy, fill) { // filled arrow with its tip at (x, y), coming from (fx, fy)
  let dx = x - fx, dy = y - fy; const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
  P.path([['M', x, y], ['L', x - 7 * dx + 3 * dy, y - 7 * dy - 3 * dx], ['L', x - 7 * dx - 3 * dy, y - 7 * dy + 3 * dx], ['Z']], { fill });
}
// the colour of a value by its label or number: the signal's "enumColors", else the setting's ({"IDLE": "#ffe066",
// "3": "c5"}: a colour, a token or c3..c9), else null
function enumColor(s, o, S) {
  const m = s.enumColors || S.enumColors; if (!m || o.k !== '=') return null;
  const n = o.raw != null && /^[0-9a-f]+$/i.test(o.raw) ? String(parseInt(o.raw, 16)) : null, c = m[vtext(s, o, S.radix)] ?? m[o.v] ?? (n != null ? m[n] :
    undefined);   // the label drawn first (radix bin: the bits of "'b10x1")
  return c == null || c === '' ? null : /^[2-9]$/.test(String(c)) ? 'c' + c : String(c);
}
// a bus value as a number for the analog style (its radix: signed, float, fixed point; else unsigned), NaN for x / z
function analogValue(s, o, radix) {
  if (s.kind === 'real' && o.k === '=') return parseFloat(o.v);   // its number as text (inf, nan: a gap)
  if (o.k === '=' && o.raw == null) {   // a WaveDrom cell: its hex ("raw" of the converter), else its label as a number
    const h = o.hex ?? (/^0x[0-9a-f_]+$/i.test(o.v) ? o.v.slice(2).replace(/_/g, '') : null);
    if (h != null) return /^[0-9a-f]+$/i.test(h) ? Number(BigInt('0x' + h)) : NaN;
    return /^-?\d+(\.\d+)?(e[-+]?\d+)?$/i.test(o.v) ? Number(o.v) : NaN;
  }
  if (o.k !== '=' || o.raw == null || /[xz]/i.test(o.raw)) return o.k === '0' ? 0 : o.k === '1' ? 1 : NaN;
  const r = s.radix || radix || 'auto';
  if (r === 'signed' || r === 'float' || /^s?q\d+$/.test(r)) return parseFloat(decode(s, o.raw, r));
  return Number(BigInt('0x' + (o.raw || '0')));
}
// analog: a step plot between the signal's smallest and largest value (over the whole dump), the area under it shaded,
// x / z as a gap with an x mark; its range at the left. A row of a large dump held as a window of it: over the window and
// the summary of the whole dump (s.sum) together, so the scale is the dump's, not the window's (review 2026-11-28 B-18)
function paintAnalog(P, s, y, h, X, tA, tB, xL, xR, tEnd, sk) {
  const a = s.tr, S = P.S, r = s.radix || S.radix || 'auto', w = s.sum && s.sum.tr !== a ? s.sum.tr : null;
  if (!s.an || s.an.r !== r || s.an.tr !== a || s.an.w !== w) { let lo = Infinity, hi = -Infinity;
    for (const t of w ? [a, w] : [a]) for (const o of t) {
      const v = analogValue(s, o, S.radix); if (isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }
    s.an = { r, lo, hi, tr: a, w }; }
  const { lo, hi } = s.an, yh = y + 6, yl = y + h - 6, span = hi > lo ? hi - lo : 1, Y = v => (hi > lo ? yl - (v - lo) / span * (yl - yh) : (yh + yl) / 2);
  const cl = x => Math.min(Math.max(x, xL - 8), xR + 8), col = sk || 'bus', line = [], fill = [];
  let pv = null;
  const i0 = Math.max(lastLE(a, tA), 0), i1 = lastLE(a, tB);
  if (i1 - i0 > xR - xL) {   // more changes than pixels (a busy bus zoomed out): per pixel column the smallest and largest value, as a bar
    const xs = [], cols = (yv, x0, x1) => fill.push(['M', x0, yl], ['L', x0, yv], ['L', x1, yv], ['L', x1, yl], ['Z']);
    let c = null, lo1, hi1, last = NaN;   // the column, the values it takes (the one carried into it too), the one it ends with
    const put = () => {
      if (c == null) return;
      if (!(lo1 <= hi1)) { pv = null; xs.push(['M', c, (yh + yl) / 2], ['L', c + 1, (yh + yl) / 2]); return; }   // x / z all through it
      const yt = Y(hi1), yb = Y(lo1);
      line.push(pv == null ? ['M', c, yt] : ['L', c, pv], ['L', c, yt], ['L', c, yb]);
      if (isFinite(last)) { line.push(['L', c, Y(last)], ['L', c + 1, Y(last)]); pv = Y(last); } else pv = null;
      cols(yt, c, c + 1);
    };
    for (let i = i0; i <= i1; i++) {
      const x = Math.floor(cl(X(a[i].t))), v = analogValue(s, a[i], S.radix);
      if (x !== c) { put(); if (pv != null && c != null && x > c + 1) cols(pv, c + 1, x);   // the value held between the columns
        c = x; lo1 = isFinite(last) ? last : Infinity; hi1 = isFinite(last) ? last : -Infinity; }
      if (isFinite(v)) { lo1 = Math.min(lo1, v); hi1 = Math.max(hi1, v); }
      last = v;
    }
    put();
    const xe = cl(X(i1 + 1 < a.length ? a[i1 + 1].t : tEnd));   // the last value on to the next change (or the end)
    if (pv != null && xe > c + 1) { line.push(['L', xe, pv]); cols(pv, c + 1, xe); }
    if (xs.length) P.path(xs, { stroke: 'x', w: 1, dash: [3, 3] });
  } else for (let i = i0; i < a.length && a[i].t <= tB; i++) {
    const o = a[i], x0 = cl(X(o.t)), x1 = cl(X(i + 1 < a.length ? a[i + 1].t : tEnd)), v = analogValue(s, o, S.radix);
    if (!isFinite(v)) { pv = null; P.path([['M', x0, (yh + yl) / 2], ['L', x1, (yh + yl) / 2]], { stroke: 'x', w: 1, dash: [3, 3] }); continue; }
    const yv = Y(v);
    line.push(pv == null ? ['M', x0, yv] : ['L', x0, yv], ['L', x1, yv]); pv = yv;
    fill.push(['M', x0, yl], ['L', x0, yv], ['L', x1, yv], ['L', x1, yl], ['Z']);
  }
  if (fill.length) P.path(fill, { fill: col, alpha: 0.14 });
  if (line.length) P.path(line, { stroke: col, w: S.traceWidth });
  if (isFinite(lo)) { const f = v => (Math.abs(v) >= 1e6 || (v && Math.abs(v) < 1e-3) ? v.toExponential(2) : String(Number(v.toPrecision(6)))),
    lab = { size: S.labelSize - 1, fill: 'muted' };
    P.text(xL + 4, yh + 2, f(hi), lab); P.text(xL + 4, yl - 2, f(lo), lab); }
}
// A run of dense spans of a row held in part (more changes there than were read): a bar; its buckets wider than 3 px
// (zoomed in further than it was read: coarse) hatched, not read at this zoom yet
function denseBar(P, x0, x1, yh, yl, fill, bit, coarse) {
  const box = [['M', x0, yh], ['L', x1, yh], ['L', x1, yl], ['L', x0, yl], ['Z']];
  if (!coarse) { P.path(box, { fill, alpha: bit ? 0.85 : 0.55 }); return; }
  P.path(box, { fill, alpha: 0.3 });
  P.clip(x0, yh, x1 - x0, yl - yh, () => {
    const hh = yl - yh, d = []; for (let x = x0 - hh; x < x1; x += 5) d.push(['M', x, yl], ['L', x + hh, yh]);
    P.path(d, { stroke: fill, w: 0.8, alpha: 0.6 });
  });
}
// sk: its colour (a viewer's paint), bg: the row's background (the module band), tint: selected (the bus values too), lane: half
// a row (a compare's overlay): less margin, a smaller text
// A part row's changes to draw: each run of adjacent dense spans an entry { t: its start, k: 'dense', end }, then the value
// it ends with at its end (the summary keeps one change of a dense bucket, often equal to the one before it: dropped, so a
// run is never found through the changes), the changes inside a run left out; kept on the row while its changes are these
function partTr(s, a, pt) {
  const c = s.paintPart; if (c && c.tr === a && c.p === pt) return c.out;
  const runs = [], out = [];
  for (const x of pt.dense) { const L = runs[runs.length - 1]; if (L && x[0] <= L[1]) L[1] = Math.max(L[1], x[1]); else runs.push([x[0], x[1]]); }
  let k = 0;
  for (const [t0, t1] of runs) {
    while (k < a.length && a[k].t <= t0) out.push(a[k++]);
    while (k < a.length && a[k].t <= t1) k++;
    out.push({ t: t0, k: 'dense', end: t1 });
    const i = lastLE(a, t1); if (i >= 0) out.push(Object.assign({}, a[i], { t: t1, s: true }));
  }
  while (k < a.length) out.push(a[k++]);
  s.paintPart = { tr: a, p: pt, out };
  return out;
}
function paintSig(P, s, y, h, X, tA, tB, xL, xR, tEnd, sk = s.stroke, bg = 'panel', tint = false, lane = false) {
  if (!s.tr.length) return;
  // a row held in part (a large dump read by the window): its dense spans as bars (partTr, denseBar), its last value to its window's end
  const pt = partOf(s), a = pt && pt.dense.length ? partTr(s, s.tr, pt) : s.tr, sEnd = pt && pt.b < (s.end ?? tEnd) ? pt.b : (s.end ?? tEnd);
  // the analog form: not over a dense span (a summary is no curve: drawn as the bars below), to the window's end (review B-06)
  if (s.analog && s.width > 1 && !(pt && denseAt(pt, tA, tB))) return paintAnalog(P, s, y, h, X, tA, tB, xL, xR, pt ? sEnd : tEnd, sk);
  const yh = y + (lane ? 1 : 4), yl = y + h - (lane ? 1 : 5), ym = (yh + yl) / 2;
  const cl = x => Math.min(Math.max(x, xL - 8), xR + 8);
  let lv = null, lvDash = null, pk = null, py = ym, pw = Infinity, xe = 0;
  const trace = sk || 'one', S = P.S, lab = { anchor: 'middle', size: lane ? Math.min(S.labelSize, 9.5) : S.labelSize };
  const E = (hasKey(EDGES, s.style) && EDGES[s.style]) || (hasKey(EDGES, S.style) && EDGES[S.style]) || EDGES.auto, slope = E.slope ?? (s.tv ? 0 : 2.5);
  const flush = x => { if (lv) { lv.push(['L', cl(x), py]); P.path(lv, { stroke: trace, w: S.traceWidth, dash: lvDash }); lv = null; } };
  for (let i = Math.max(lastLE(a, tA), 0); i < a.length && a[i].t <= tB; i++) {
    const o = a[i], xs = X(o.t);
    if (o.k === 'dense') {   // a run of dense spans: a bar
      flush(xs); xe = X(o.end);
      denseBar(P, cl(xs), cl(xe), yh, yl, s.width === 1 ? trace : sk || 'bus', s.width === 1, X(o.t + pt.step) - xs > 3); pk = null; pw = 1; continue;
    }
    // burst: transitions less than 1 px apart (a clock or busy bus far zoomed out) -> one solid bar, not thousands of edges
    if (i + 2 < a.length && a[i + 1].k !== 'dense' && a[i + 2].k !== 'dense' && X(a[i + 1].t) - xs < 1 && X(a[i + 2].t) - X(a[i + 1].t) < 1) {
      let j = i + 2;
      while (j + 1 < a.length && a[j + 1].k !== 'dense' && a[j + 1].t <= tB && X(a[j + 1].t) - X(a[j].t) < 1) j++;
      const x0 = cl(xs), x1 = cl(X(a[j].t)), bit = s.width === 1 && o.k !== '=';
      flush(xs);
      P.path([['M', x0, yh], ['L', x1, yh], ['L', x1, yl], ['L', x0, yl], ['Z']], { fill: bit ? trace : sk || 'bus', alpha: bit ? 0.85 : 0.55 });
      pk = null; pw = 1; i = j - 1; continue;
    }
    xe = X(i + 1 < a.length ? a[i + 1].t : sEnd);
    const w = xe - xs, sl = o.s ? 0 : Math.max(0, Math.min(slope, w / 3, pw / 3));
    if (o.k === '0' || o.k === '1' || o.k === 'u' || o.k === 'd') {
      const yv = (o.k === '1' || o.k === 'u') ? yh : yl, dash = (o.k === 'u' || o.k === 'd') ? [3, 2] : null;
      if (lv && String(dash) !== String(lvDash)) flush(xs - sl);
      if (!lv) {
        lvDash = dash;
        lv = pk === 'L' ? [['M', cl(xs - sl), py], ['L', cl(xs + sl), yv]] : pk ? [['M', cl(xs), ym], ['L', cl(xs + sl), yv]] : [['M', cl(xs), yv]];
      } else if (py !== yv) lv.push(['L', cl(xs - sl), py], ['L', cl(xs + sl), yv]);
      if (o.a && pk === 'L' && py !== yv) arrowHead(P, xs, yv < py ? ym - 4 : ym + 4, xs, yv < py ? ym + 4 : ym - 4, trace);
      pk = 'L'; py = yv;
    } else {
      flush(xs);
      if (o.k === 'z') P.path([['M', cl(xs), ym], ['L', cl(xe), ym]], { stroke: sk || 'z', w: S.traceWidth });
      else if (w < 2) P.path([['M', xs, yh], ['L', xs, yl]], { stroke: o.k === 'x' || o.bad ? 'x' : sk || 'bus', w: 1 });
      else {
        const sb = Math.min(E.bevel, w / 2), x0 = cl(xs), x1 = cl(xe);
        const hex = [['M', x0, ym], ['L', x0 + sb, yh], ['L', x1 - sb, yh], ['L', x1, ym], ['L', x1 - sb, yl], ['L', x0 + sb, yl], ['Z']];
        const isx = o.k === 'x';
        P.path(hex, { fill: isx ? 'xsoft' : s.fill || enumColor(s, o, S) || (o.c >= 3 && o.c <= 9 ? 'c' + o.c : bg) });
        if (tint && !isx) P.path(hex, { fill: 'acc', alpha: SEL_ALPHA });   // the selection shows inside the value too
        if (isx && w > 4) P.clip(x0 + sb, yh, x1 - x0 - 2 * sb, yl - yh, () => {
          const hh = yl - yh, d = []; for (let x = x0 - hh; x < x1; x += 6) d.push(['M', x, yl], ['L', x + hh, yh]);
          P.path(d, { stroke: 'x', w: 0.8, alpha: 0.7 });
        });
        P.path(hex, { stroke: isx || o.bad ? 'x' : sk || 'bus', w: S.busWidth });
        if (o.k === '=' && o.v !== '') {
          const vx0 = Math.max(x0, xL), vx1 = Math.min(x1, xR);
          if (vx1 - vx0 > 14) { const t = vtext(s, o, S.radix), tw = P.measure(t, lab); if (vx1 - vx0 > tw + 8) P.text((vx0 + vx1) / 2, ym, t, lab); }
        }
      }
      pk = o.k; py = ym;
    }
    pw = w;
  }
  flush(xe);
  for (const g of s.gaps || []) { // WaveDrom '|' gap mark: a slanted break through the row
    if (g < tA || g > tB) continue;
    const x = X(g), y0 = y + 2, y1 = y + h - 2;
    P.path([['M', x - 5, y1], ['L', x - 1, y0], ['L', x + 3, y0], ['L', x - 1, y1], ['Z']], { fill: bg });
    P.path([['M', x - 5, y1], ['L', x - 1, y0], ['M', x - 1, y1], ['L', x + 3, y0]], { stroke: 'one', w: 1 });
  }
}
function paintAxis(P, o) { // o: { from, span, xL, xR, y, h, yEnd, X, timed, tick, every, cycles, mid }; mid: labels in the cycles (foot.tock)
  const W = o.xR - o.xL;
  P.rect(o.xL, o.y, W, o.h, 'panel2');
  const step = o.step || (o.timed ? niceStep(90 * o.span / W) : Math.max(niceStep(60 * o.span / W, true), o.every || 1));
  const first = Math.ceil(o.from / step) * step, d = [], lab = [];
  const off = o.mid ? step / 2 : 0;
  for (let t = first; t + off <= o.from + o.span + 1e-9; t += step) {
    const x = o.X(t + off); if (!o.mid) d.push(['M', x, o.y + o.h - 6], ['L', x, o.yEnd]);
    lab.push([x, o.timed ? fmtTime(t, step) : String(Math.round((t + (o.tick || 0)) * 100) / 100)]);
  }
  P.path(d, { stroke: 'line', w: 1, alpha: 0.6 });
  let end = -Infinity;
  for (const [x, s] of lab) { // keep edge labels inside the axis band; a label over the one before is left out (long times: B-81)
    const hw = P.measure(s, { size: 10.5 }) / 2 + 2, xm = Math.min(Math.max(x, o.xL + hw), o.xR - hw);
    if (xm - hw < end) continue;
    P.text(xm, o.y + o.h / 2, s, { anchor: 'middle', size: 10.5, fill: 'muted' }); end = xm + hw + 4;
  }
}
// the cycles of a clock in a band under the time axis: a tick at each rising edge when they are 3 px apart, every k-th
// edge numbered (k 1 2 5 10 20 50 …, the numbers 44 px apart at least); cycle 0 is the edge iz of ups
function paintCycles(P, o) { // o: { xL, xR, y, h, X, from, to, ups, iz }
  P.rect(o.xL, o.y, o.xR - o.xL, o.h, 'panel2');
  P.path([['M', o.xL, o.y + o.h - 0.5], ['L', o.xR, o.y + o.h - 0.5]], { stroke: 'line', w: 1, alpha: 0.6 });
  const m = cycMarks(o, t => P.measure(t, { size: 10 })), y1 = o.y + o.h, d = m.ticks.flatMap(x => [['M', x, y1 - 4], ['L', x, y1]]);
  for (const [x, t] of m.labels) { d.push(['M', x, o.y + 2], ['L', x, y1]); P.text(Math.max(x + 3, o.xL + 2), o.y + o.h / 2, t, { size: 10, fill: 'muted' }); }
  P.path(d, { stroke: 'line', w: 1, alpha: 0.8 });
}
function edgeGeom(e, x1, y1, x2, y2) { // WaveDrom edge shapes -> path, label point, arrow "from" points
  const dx = x2 - x1, dy = y2 - y1;
  switch (e.shape) {
    case '~': return { d: [['M', x1, y1], ['C', x1 + 0.7 * dx, y1, x1 + 0.3 * dx, y2, x2, y2]], m: [x1 + dx / 2, y1 + dy / 2], s: [x1 + 0.7 * dx, y1],
      e: [x1 + 0.3 * dx, y2] };
    case '-~': return { d: [['M', x1, y1], ['C', x1 + 0.7 * dx, y1, x2, y2, x2, y2]], m: [x1 + 0.66 * dx, y1 + 0.3 * dy], s: [x1 + 0.7 * dx, y1],
      e: [x1 + 0.7 * dx, y1] };
    case '~-': return { d: [['M', x1, y1], ['C', x1, y1, x1 + 0.3 * dx, y2, x2, y2]], m: [x1 + 0.34 * dx, y1 + 0.7 * dy], s: [x1 + 0.3 * dx, y2],
      e: [x1 + 0.3 * dx, y2] };
    case '-|': return { d: [['M', x1, y1], ['L', x2, y1], ['L', x2, y2]], m: [x1 + dx / 2, y1], s: [x2, y1], e: [x2, y1] };
    case '|-': return { d: [['M', x1, y1], ['L', x1, y2], ['L', x2, y2]], m: [x1 + dx / 2, y2], s: [x1, y2], e: [x1, y2] };
    case '-|-': return { d: [['M', x1, y1], ['L', x1 + dx / 2, y1], ['L', x1 + dx / 2, y2], ['L', x2, y2]], m: [x1 + dx / 2, y1 + dy / 2], s: [x1 + dx / 2, y1],
      e: [x1 + dx / 2, y2] };
    default: return { d: [['M', x1, y1], ['L', x2, y2]], m: [x1 + dx / 2, y1 + dy / 2], s: [x2, y2], e: [x1, y1] };
  }
}
function paintEdges(P, M, rowY, X) {
  for (const e of M.edges) {
    const A = M.nodes[e.from], B = M.nodes[e.to];
    if (!A || !B || !rowY.has(A.row) || !rowY.has(B.row)) continue;
    const x1 = X(A.t), y1 = rowY.get(A.row), x2 = X(B.t), y2 = rowY.get(B.row), g = edgeGeom(e, x1, y1, x2, y2);
    P.path(g.d, { stroke: 'acc', w: 1.2 });
    const near = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.5;
    if (e.ae) { const f = near(g.e, [x2, y2]) ? [x1, y1] : g.e; arrowHead(P, x2, y2, f[0], f[1], 'acc'); }
    if (e.as) { const f = near(g.s, [x1, y1]) ? [x2, y2] : g.s; arrowHead(P, x1, y1, f[0], f[1], 'acc'); }
    if (e.label) {
      const tw = P.measure(e.label, { size: 10.5 });
      P.rect(g.m[0] - tw / 2 - 3, g.m[1] - 7, tw + 6, 14, 'panel');
      P.text(g.m[0], g.m[1], e.label, { anchor: 'middle', size: 10.5, fill: 'acc', weight: 600 });
    }
  }
  for (const [ch, n] of Object.entries(M.nodes)) { // lowercase nodes are labelled, as in stock WaveDrom
    if (!/^[a-z]$/.test(ch) || !rowY.has(n.row)) continue;
    const x = X(n.t), y = rowY.get(n.row);
    P.rect(x - 4, y - 6, 8, 12, 'panel'); P.text(x, y, ch, { anchor: 'middle', size: 10, fill: 'muted' });
  }
}
const SEL_ALPHA = 0.12;   // the accent over a selected row, its bus values included
// rows (signals, group bands, separators), gaps, edges and markers inside [xL, xR]
// late: an array that takes the plugin overlays instead of drawing them (the viewer draws them over its cursor)
// strokeOf: row -> its colour where a viewer or a figure changes it (paint, groupColors); default row.stroke
// allLay: every row (edges may end off screen); folded(group row): no header shade
// bgOnly: the backgrounds, the selection and the separators only (the column of a gap in a figure)
function paintBody(P, M, lay, X, tA, tB, xL, xR, hl, sel, allLay, band, late, strokeOf = r => r.stroke, folded = () => false, bgOnly = false) {
  const rowY = new Map(), sep = [], edge = [], over = new Set();
  let pb;
  if (allLay) for (const o of allLay) if (o.row.type === 'sig') rowY.set(o.row, o.y + o.h / 2);
  for (const { row, y, h } of lay) {
    const c = hl ? hl.cover.get(row) : undefined;
    P.fade = 1;   // the module band does not dim with the rows: the modules stay apart while something is highlighted
    const b = band ? band.get(row) : undefined;
    if (b !== undefined) { if (pb !== undefined && b !== pb) edge.push(['M', xL, y + 0.5], ['L', xR, y + 0.5]); pb = b; }
    if (b === 1) P.rect(xL, y, xR - xL, h, 'band');
    P.fade = hl && row.type !== 'lane' && !hl.on.has(row) ? hl.dim : 1;
    if (row.type === 'lane') { P.rect(xL, y, xR - xL, h, 'panel2', 0.45); continue; }
    // a folded module: the plain background
    if (row.type === 'group' && row.cls === 'ugdiv') {   // a divider of your groups: a muted line through the waves at mid-height
      P.path([['M', xL, Math.round(y + h / 2) + 0.5], ['L', xR, Math.round(y + h / 2) + 0.5]], { stroke: 'line', w: 1 }); pb = undefined; continue; }
    if (row.type === 'group') { if (!folded(row)) { P.rect(xL, y, xR - xL, h, 'panel2'); P.rect(xL, y, xR - xL, h, 'fg', 0.08); } edge.push(['M', xL, y + 0.5],
      ['L', xR, y + 0.5]); pb = undefined; }
    // a struct: its whole value
    if (row.type === 'group' && row.sig && row.sig.tr.length && !bgOnly) {
      paintSig(P, row.sig, y, h, X, tA, tB, xL, xR, M.t1, strokeOf(row.sig) || 'bus', 'panel');
    }
    if (typeof c === 'string') P.rect(xL, y, xR - xL, h, c, 0.1);   // a plugin's highlight
    const isSel = sel instanceof Set ? sel.has(row) : row === sel;   // sel: the selected row, or a Set (shift+click: a run)
    if (isSel) P.rect(xL, y, xR - xL, h, 'acc', SEL_ALPHA);
    if (row.type !== 'space') sep.push(['M', xL, y + h - 0.5], ['L', xR, y + h - 0.5]);
    if (bgOnly) continue;
    if (row.draw) plugSafe(row.draw, null, 'a plugin\'s row', row, P, { y, h, X, tA, tB, xL, xR });
    if (row.overlay) over.add(row.overlay);
    if (row.lazy) {   // not read yet; a read that failed: why
      P.text(xL + 6, y + h / 2, row.unread ? 'not read: ' + row.unread : 'reading…', { size: 10, fill: row.unread ? 'x' : 'muted' });
      rowY.set(row, y + h / 2); continue;
    }
    if (row.type === 'sig') { if (row.tr) paintSig(P, row, y, h, X, tA, tB, xL, xR, M.t1, strokeOf(row), b === 1 ? 'band' : 'panel', isSel);
      rowY.set(row, y + h / 2); }
  }
  P.fade = 1;
  P.path(sep, { stroke: 'line', w: 1, alpha: 0.5 });
  P.path(edge, { stroke: 'line', w: 1 });   // module borders
  if (bgOnly) return rowY;
  if (allLay) {   // an overlay that also draws on other rows (f.rows: the signals it marks) runs when one of those is shown
    const on = new Set(lay.map(o => o.row));
    for (const o of allLay) { const f = o.row.overlay; if (f && f.rows && !over.has(f) && f.rows.some(r => on.has(r))) over.add(f); }
  }
  if (over.size) {
    const yA = lay.length ? lay[0].y : 0, yB = lay.length ? lay[lay.length - 1].y + lay[lay.length - 1].h : 0;   // the rows drawn: from, to
    const pos = new Map((allLay || lay).map(o => [o.row, o]));
    const fade = hl ? r => (r.type !== 'lane' && !hl.on.has(r) ? hl.dim : 1) : null;   // a row dimmed by Highlight: its overlay too (I-03)
    const go = () => { for (const f of over) plugSafe(f, null, 'a plugin\'s overlay', null, P, { pos, X, tA, tB, xL, xR, yA, yB, fade }); };
    if (late) late.push(go); else go();
  }
  paintEdges(P, M, rowY, X);
  return rowY;
}
const GAP = 8;   // px: the column of a gap in a figure
// the line of a gap at xm from y0 to y1 (setting gapLine): "dashdot" a thin straight dash-dot line (unlike a bookmark's
// dotted one), "wave" a wavy one, "waves" two thin wavy lines, "zigzag", "double" two straight dashed lines
function paintGapLine(P, xm, y0, y1, style) {
  const wavy = (x, a, h) => { const d = [['M', x, y0]]; let k = 0;
    for (let y = y0; y < y1; y += h, k++) {
      const s = k % 2 ? -a : a, ye = Math.min(y + h, y1);
      d.push(['C', x + s, y + (ye - y) / 3, x + s, y + 2 * (ye - y) / 3, x, ye]);
    }
    return d; };
  if (style === 'double') return P.path([['M', xm - 1.5, y0], ['L', xm - 1.5, y1], ['M', xm + 1.5, y0], ['L', xm + 1.5, y1]], { stroke: 'muted', w: 1,
    dash: [6, 3] });
  if (style === 'zigzag') { const d = [['M', xm, y0]]; let k = 0; for (let y = y0 + 3; y < y1; y += 3, k++) d.push(['L', xm + (k % 2 ? -1.8 : 1.8), y]);
    return P.path(d, { stroke: 'muted', w: 0.8 }); }
  if (style === 'waves') return P.path([...wavy(xm - 1.6, 1.6, 5), ...wavy(xm + 1.6, 1.6, 5)], { stroke: 'muted', w: 0.8 });
  if (style === 'wave') return P.path(wavy(xm, 2, 6), { stroke: 'muted', w: 0.9, dash: [5, 2, 1.5, 2] });
  return P.path([['M', xm, y0], ['L', xm, y1]], { stroke: 'muted', w: 0.9, dash: [6, 2, 1.5, 2] });
}
// the line the spans' labels take at the top of the rows (a span over every row, its start in the window: paintSpans): the
// time marks' labels go under it (review 2026-12-02 D-14: an expression's "wait" under the span "write" at 45 ns)
const spanLabelH = (spans, tA, tB) => ((spans || []).some(s => s.label && !(s.signals && s.signals.length) && s.from >= tA && s.from <= tB) ? 17 : 0);
// coloured stretches of time (spans): from y0 to y1 over every row, or the rows of "signals" (lay: [{row, y, h}]), their
// label at the top left over the first of them
function paintSpans(P, spans, X, tA, tB, lay, y0, y1) {
  for (const s of spans || []) {
    if (s.to < tA || s.from > tB) continue;
    const xa = X(Math.max(s.from, tA)), xb = X(Math.min(s.to, tB)), c = s.color || 'acc';
    const has = r => s.signals.includes(r.full) || s.signals.includes(r.name);
    const on = s.signals && s.signals.length ? lay.filter(o => o.row.type === 'sig' && has(o.row)) : null;
    const bands = on ? on.map(o => [o.y, o.h]) : [[y0, y1 - y0]];
    for (const [y, h] of bands) { P.rect(xa, y, Math.max(1, xb - xa), h, c, 0.2); P.rect(xa, y, Math.max(1, xb - xa), 2, c, 0.9); }   // a bar on its top
    if (s.label && bands.length && s.from >= tA) { const y = bands[0][0], w = P.measure(s.label, { size: 10, weight: 600 });   // the text: the theme's
      P.rect(xa + 1, y + 3, w + 6, 13, 'panel', 0.9); P.text(xa + 4, y + 9.5, s.label, { size: 10, weight: 600, fill: 'fg' }); }
  }
}
// the times marked by a plugin (view.extraMarks; sva.js: its expressions), each {spans: [[from, to], …] by time, color, label,
// mark, on}: a thin strip of its own under the top (they do not cover each other), and over the rows a pale band where it
// holds (mark "band") or a line where each stretch starts ("line"; "strip": the strip alone); on: the one the user is on,
// stronger; its label at the start of a stretch, where the last one left room. px: the time of a pixel: stretches nearer
// than that are drawn as one, and the ones under it jumped over, so a dump of a million of them costs a frame.
const MARK_STRIP = 3, MARK_LABEL = 13;
// yl: where the labels start (a lane of arrows at the top of the rows: under it, not over its texts; review 2026-12-02 I-04)
function paintTimeMarks(P, marks, X, tA, tB, y0, y1, px, yl = y0) {
  const named = (marks || []).filter(m => m.label);
  (marks || []).forEach((m, i) => {
    const S = m.spans, n = S.length, c = m.color || 'acc', y = y0 + i * MARK_STRIP, d = [];
    const ly = Math.max(y0 + marks.length * MARK_STRIP, yl) + named.indexOf(m) * MARK_LABEL + 2;
    // the first that ends after t
    const after = t => { let lo = 0, hi = n; while (lo < hi) { const k = (lo + hi) >> 1; if (S[k][1] <= t) lo = k + 1; else hi = k; } return lo; };
    let room = -Infinity;
    for (let k = after(tA); k < n && S[k][0] <= tB; k++) {
      const from = S[k][0];
      while (k + 1 < n && S[k + 1][0] <= S[k][1] + px) k = Math.max(k + 1, after(S[k][1] + px) - 1);
      const xa = X(Math.max(from, tA)), xb = X(Math.min(S[k][1], tB)), w = Math.max(1, xb - xa);
      if (m.mark === 'band') P.rect(xa, y0, w, y1 - y0, c, m.on ? 0.26 : 0.13);
      else if (m.mark === 'line' && from >= tA) d.push(['M', xa, y0], ['L', xa, y1]);
      P.rect(xa, y, w, MARK_STRIP - 0.5, c, 0.95);
      if (m.label && from >= tA && xa >= room) { const tw = P.measure(m.label, { size: 10, weight: 600 }) + 6; room = xa + tw + 8;
        P.rect(xa + 1, ly, tw, MARK_LABEL - 1, 'panel', 0.9); P.text(xa + 4, ly + 6, m.label, { size: 10, weight: 600, fill: c }); }
    }
    if (d.length) P.path(d, { stroke: c, w: m.on ? 1.6 : 1, dash: [2, 3] });
  });
}
// the markers: a dashed line across the rows, pale without a colour of its own; the text at the top of the rows, or in the
// lane of its signal (lanes: laneY; that row not drawn: at the top). -> [{i, x, y, w}]: where each text is, for the hit tests
function paintMarkers(P, markers, X, tA, tB, y0, y1, lanes) {
  const tags = [];
  markers.forEach((m, i) => {
    if (m.t < tA || m.t > tB || m.hidden) return;
    const x = X(m.t), c = m.color || 'muted', ly = m.signal && lanes ? lanes.get(laneId(m)) : null, y = ly ?? y0 + 8;
    const w = m.label ? P.measure(m.label, { size: 10 }) + 4 : 7;
    P.path([['M', x, y0], ['L', x, y1]], { stroke: c, w: m.color ? 1.2 : 1, dash: [3, 3] });
    if (m.label) { P.rect(x + 1, y - 6, w, 12, 'panel'); P.text(x + 3, y, m.label, { size: 10, fill: c }); }
    else if (ly != null) P.path(circle(x, y, 3), { fill: c });   // no text yet: a dot to find it by
    tags.push({ i, x, y, w });
  });
  return tags;
}

// the arrows over the rows that cross in time take lines of their own, "d:top", "d:top:1" …: the left ends in order, each on the first
// line free there (arrows that only touch at a marker share one)
const dTop = k => (k ? 'd:top:' + k : 'd:top');
function deltaLevels(ds) {
  const lo = d => Math.min(d.a.t, d.b.t), ends = [];
  return ds.slice().sort((p, q) => lo(p) - lo(q)).map(d => { if (d.a.dsignal || !(d.dt > 0)) return d;
    const k = ends.findIndex(e => e <= lo(d)), level = k < 0 ? ends.length : k; ends[level] = Math.max(d.a.t, d.b.t); return { ...d, level }; });
}
// the Δ between markers: a horizontal arrow from one to the other, the time in its middle, on a line "d:top…" over the rows or in the
// lane of a signal (an end out of the window: no head there); grip: a dot on the end that can be dragged to another marker.
// -> [{m, x0, x1, y, e}]: where each is, for the hit tests (e: x of that end)
function paintDeltas(P, ds, X, tA, tB, lanes, y0, text, grip = false) {
  const tags = [];
  for (const d of ds) {
    const lo = Math.min(d.a.t, d.b.t), hi = Math.max(d.a.t, d.b.t), c = d.bad ? '--sva-fail' : d.a.dcolor || 'acc';   // a bound left: red
    if (!(d.dt > 0) || hi < tA || lo > tB) continue;
    const head = (x, y, s) => P.path([['M', x, y], ['L', x + s * 6, y - 3], ['L', x + s * 6, y + 3], ['Z']], { fill: c });
    const sig = d.a.dsignal, ly = lanes.get(sig ? laneId({ signal: sig, lift: d.a.dlift || true }) : dTop(d.level)), y = ly ?? lanes.get('d:top') ?? y0 + 8;
    const p = X(Math.max(lo, tA)), q = X(Math.min(hi, tB)), label = text(d), w = P.measure(label, { size: 10 }) + 8, xm = (p + q) / 2;
    const e = d.b.t >= tA && d.b.t <= tB ? X(d.b.t) : null;
    P.path([['M', p, y], ['L', q, y]], { stroke: c, w: 1 });
    if (lo >= tA) head(p, y, 1);
    if (hi <= tB) head(q, y, -1);
    if (grip && e != null) P.path(circle(e, y, 3), { fill: c, stroke: 'panel', w: 1 });
    P.rect(xm - w / 2, y - 6, w, 12, 'panel'); P.text(xm, y, label, { size: 10, fill: c, anchor: 'middle' });
    tags.push({ m: d.a, x0: Math.min(p, xm - w / 2), x1: Math.max(q, xm + w / 2), y, e });
  }
  return tags;
}

const circle = (x, y, r) => { const k = 0.5523 * r; return [['M', x - r, y], ['C', x - r, y - k, x - k, y - r, x, y - r],
  ['C', x + k, y - r, x + r, y - k, x + r, y],
  ['C', x + r, y + k, x + k, y + r, x, y + r], ['C', x - k, y + r, x - r, y + k, x - r, y], ['Z']]; };
// arrow labels in lanes: a thin row inserted under the upper end of a labelled arrow (above the row when both ends share
// it; the top when an end is on the time axis), so the text never covers a signal; and the lifted bookmarks of a signal
// ("lift"), in one lane line above it ("b:" + its path), the nearest to the row; the texts of the markers (marks) on a
// signal in the same lines.
// -> Map(row index it follows -> [arrow index | "b:" + path])
function arrowLanes(rows, bms, arrows, marks = []) {
  const idx = new Map(), lanes = new Map(), has = n => bms.some(b => b.n === n);
  rows.forEach((r, i) => { if (r.type === 'sig' && r.ug && !idx.has(r.full)) idx.set(r.full, i); });   // in your group first (paintBookmarks)
  rows.forEach((r, i) => { if (r.type === 'sig' && !r.same && !idx.has(r.full)) idx.set(r.full, i); });
  rows.forEach((r, i) => { if (r.type === 'sig' && r.same && !idx.has(r.full)) idx.set(r.full, i); });   // copies: when the original is not shown
  const rowAt = o => (o && o.row ? rows.indexOf(o.row) : o && o.signal != null && idx.has(o.signal) ? idx.get(o.signal) : -1);   // (a plugin's: the row itself)
  const rowOf = n => rowAt(bms.find(x => x.n === n));
  arrows.forEach((a, i) => {
    if (!a.label || !has(a.from) || !has(a.to)) return;
    const r1 = rowOf(a.from), r2 = rowOf(a.to), at = Math.max(-1, r1 === r2 ? r1 - 1 : Math.min(r1, r2));
    if (!lanes.has(at)) lanes.set(at, []);
    lanes.get(at).push(i);
  });
  for (const b of [...bms, ...marks]) {   // "below": the lane under its row ("b:" + path + ":below"), the nearest to it
    const r = b.lift ? rowAt(b) : -1, below = b.lift === 'below', id = laneId(b), at = below ? r : r - 1;
    if (r < 0 && b.delta) {   // over the rows
      if (!lanes.has(-1)) lanes.set(-1, []);
      if (!lanes.get(-1).includes(dTop(b.level))) lanes.get(-1).push(dTop(b.level));
    }
    if (r < 0) continue;
    if (!lanes.has(at)) lanes.set(at, []);
    const l = lanes.get(at); if (!l.includes(id)) { if (below) l.unshift(id); else l.push(id); }
  }
  return lanes;
}
// the lane of a lifted bookmark, of a marker's text; a plugin's line of its own over a row: its `lane` (view.extraLanes)
const laneId = b => b.lane || 'b:' + b.signal + (b.lift === 'below' ? ':below' : '');
function withLanes(rows, lanes) { // rows with {type: 'lane', ids: [arrow index]} rows spliced in
  const out = [], lane = i => { if (lanes.has(i)) out.push({ type: 'lane', ids: lanes.get(i), name: '', depth: 0, anc: [] }); };
  lane(-1); rows.forEach((r, i) => { out.push(r); lane(i); });
  return out;
}
// module shading: signal rows alternate between two backgrounds each time their module (enclosing group) changes, so
// the border between two modules' waves shows. -> Map(row -> 0 | 1); lanes and spacers take the band of the row before.
function bands(rows) {
  const out = new Map(); let band = 0, prev;
  for (const r of rows) {
    if (r.type === 'sig') { const k = r.anc.length ? r.anc[r.anc.length - 1] : -1; if (prev !== undefined && k !== prev) band ^= 1; prev = k; }
    if (r.type !== 'group') out.set(r, band);
  }
  return out;
}
// What the viewer and the static SVG both draw from the rows in display order: the rows with the arrow-label lanes,
// the module bands and the highlight state (picks: Map(row -> colour), all: the rows the highlight covers).
function compose(M, S, rows, bms, arrows, picks, all, marks) {
  // the lifted bookmarks' lanes always; the arrows' labels in lanes only with arrowLabels "lane" (else on the arrows)
  const lanes = arrowLanes(rows, bms || [], S.arrowLabels === 'lane' ? arrows || [] : [], marks), out = withLanes(rows, lanes);
  return { rows: out, lanes, band: S.moduleShading && Object.keys(M.groups).length ? bands(out) : null, hl: hlState(M, picks, S.dim, all || out) };
}
// rows -> [{row, y, h}] from y down (rh: the height of a sig / group / space row, laneH: of one arrow label); .H: the end
// a row's height: a lane of n labels, a plugin row's own, an analog signal "analog" rows high (true: 3), else its type's
const analogRows = r => (r.analog === true ? 3 : Math.max(1, Math.min(12, +r.analog || 0)));
const rowHeight = (row, rh, laneH) => (row.type === 'lane' ? laneH * row.ids.length : row.height ||
  (row.type === 'sig' && row.analog ? rh.sig * analogRows(row) : rh[row.type]));
function layoutRows(rows, rh, laneH, y = 0) {
  const lay = rows.map(row => { const h = rowHeight(row, rh, laneH), o = { row, y, h }; y += h; return o; });
  lay.H = y; return lay;
}
// the bookmarks and arrows as far as the lanes depend on them: the lanes are worked out again only when this changes
const laneKey = (bms, arrows, marks) => JSON.stringify([(bms || []).map(b => [b.n, b.signal, b.lift || false]),
  (arrows || []).map(a => [a.from, a.to, !!a.label]),
  (marks || []).map(m => [m.signal || null, m.lift || false, m.delta ? 1 + (m.level || 0) : 0, m.lane || 0])]);
const laneY = (lay, h) => { const m = new Map(); for (const o of lay) if (o.row.type === 'lane') o.row.ids.forEach((a, k) => m.set(a, o.y + h * k + h / 2));
  return m; };
// an arrow's label with its placeholders filled at the times of its ends: {dt} the time between them (cycles, "3T", in
// a diagram without time), {cycles} the cycles of a clock-sampled view's clock, {cycles:NAME} the rising edges of row
// NAME (a full path or a name) between them; "?" where there is none. The state keeps the template: a moved end updates it.
function arrowFill(M, rows) {
  return (label, ta, tb) => (!label || !label.includes('{') ? label : label.replace(/\{(dt|cycles)(?::([^}]+))?\}/g, (all, k, name) => {
    const a = Math.min(ta, tb), b = Math.max(ta, tb);
    if (k === 'dt') return M.timed ? fmtExact(b - a) : trimNum(b - a) + 'T';
    if (!name) return M.timed && !(M.src && M.src.meta && M.src.meta.mode === 'clock') ? '?' : String(Math.round((b - a) / M.cycle));
    const r = rows.find(x => x.type === 'sig' && x.tr && x.full === name) || rows.find(x => x.type === 'sig' && x.tr && x.name === name);
    return r ? String(riseTimes(r).filter(t => t > a && t <= b).length) : '?';
  }));
}
// numbered circles on their signal rows (on the axis when the row is not shown), guide lines, arrows between bookmarks;
// rubber: {from, x, y} = an arrow being drawn; fill: arrowFill. Returns {pos: n -> [x, y], mids: [[arrow index, x, y]]}
// for hit tests.
function paintBookmarks(P, bms, arrows, X, tA, tB, rowY, y0, y1, yAxis, rubber, lanes, fill) {
  const at = new Map(), pos = new Map(), mids = [];
  for (const [r, y] of rowY) if (r.ug && !at.has(r.full)) at.set(r.full, y);   // in your group (where you look) first, then the signal
  for (const [r, y] of rowY) if (!r.same && !at.has(r.full)) at.set(r.full, y);
  for (const [r, y] of rowY) if (r.same && !at.has(r.full)) at.set(r.full, y);
  const lifted = new Map();   // n -> the y of its signal row, under the circle in the lane
  for (const b of bms) {
    const y = b.signal != null && at.has(b.signal) ? at.get(b.signal) : yAxis, ly = b.lift && lanes && y !== yAxis ? lanes.get(laneId(b)) : null;
    pos.set(b.n, [X(b.t), ly ?? y]); if (ly != null) lifted.set(b.n, y);
  }
  for (const b of bms) if (b.t >= tA && b.t <= tB) { const x = X(b.t); P.path([['M', x, y0], ['L', x, y1]],
    { stroke: b.color || 'acc', w: 1, dash: [2, 3], alpha: 0.45 }); }
  const near = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.5;
  // on the circle
  const tip = (p, f) => { const L = Math.hypot(p[0] - f[0], p[1] - f[1]) || 1; return [p[0] - 9 * (p[0] - f[0]) / L, p[1] - 9 * (p[1] - f[1]) / L]; };
  const tOf = n => (bms.find(b => b.n === n) || {}).t;
  arrows.forEach((a, i) => {
    const A = pos.get(a.from), B = pos.get(a.to); if (!A || !B) return;
    const col = a.color || 'acc', ly0 = lanes && lanes.get(i), label = fill ? fill(a.label, tOf(a.from), tOf(a.to)) : a.label;
    a = label === a.label ? a : Object.assign({}, a, { label });
    // both ends on one row: a dimension line in its lane above the row, not through the signal
    if (ly0 != null && Math.abs(A[1] - B[1]) < 0.5 && Math.abs(ly0 - A[1]) > 9) {
      const up = ly0 < A[1] ? -1 : 1;
      P.path([['M', A[0], A[1] + up * 9], ['L', A[0], ly0 - up * 4], ['M', B[0], B[1] + up * 9], ['L', B[0], ly0 - up * 4]],
        { stroke: col, w: 1, dash: [2, 2], alpha: 0.8 });
      P.path([['M', A[0], ly0], ['L', B[0], ly0]], { stroke: col, w: 1.4, dash: AR_LINES[a.line] });
      if (a.head.includes('>')) arrowHead(P, B[0], ly0, A[0], ly0, col);
      if (a.head.includes('<')) arrowHead(P, A[0], ly0, B[0], ly0, col);
      const mx = (A[0] + B[0]) / 2;
      if (a.label) { const tw = P.measure(a.label, { size: 10.5 }); P.rect(mx - tw / 2 - 3, ly0 - 7, tw + 6, 14, 'panel');
        P.text(mx, ly0, a.label, { anchor: 'middle', size: 10.5, fill: col, weight: 600 }); }
      mids.push([i, mx, ly0]); return;
    }
    const g = edgeGeom({ shape: a.shape }, A[0], A[1], B[0], B[1]);
    P.path(g.d, { stroke: col, w: 1.4, dash: AR_LINES[a.line] });
    if (a.head.includes('>')) { const f = near(g.e, B) ? A : g.e, p = tip(B, f); arrowHead(P, p[0], p[1], f[0], f[1], col); }
    if (a.head.includes('<')) { const f = near(g.s, A) ? B : g.s, p = tip(A, f); arrowHead(P, p[0], p[1], f[0], f[1], col); }
    const ly = lanes && lanes.get(i), m = ly != null ? [g.m[0], ly] : g.m;   // in its lane, else on the arrow
    if (a.label) {
      const tw = P.measure(a.label, { size: 10.5 });
      if (ly != null && Math.abs(g.m[1] - ly) > 9) P.path([['M', m[0], ly + (g.m[1] > ly ? 6 : -6)], ['L', g.m[0], g.m[1]]],
        { stroke: col, w: 1, dash: [1.5, 2.5], alpha: 0.7 });
      P.rect(m[0] - tw / 2 - 3, m[1] - 7, tw + 6, 14, 'panel'); P.text(m[0], m[1], a.label, { anchor: 'middle', size: 10.5, fill: col, weight: 600 });
    }
    mids.push([i, m[0], m[1]]);
  });
  const R = rubber && pos.get(rubber.from);
  if (R) { P.path([['M', R[0], R[1]], ['L', rubber.x, rubber.y]], { stroke: 'acc', w: 1.4, dash: [4, 3] }); arrowHead(P, rubber.x, rubber.y, R[0], R[1], 'acc');
    }
  for (const b of bms) {
    if (b.t < tA || b.t > tB) continue;
    const [x, y] = pos.get(b.n);
    if (lifted.has(b.n)) { const ry = lifted.get(b.n);   // a leader to its signal: down from the lane above, up from the one under it
      P.path([['M', x, y + (ry > y ? 8 : -8)], ['L', x, ry]], { stroke: b.color || 'acc', w: 1.2 }); }
    P.path(circle(x, y, 8), { fill: b.color || 'acc', stroke: 'panel', w: 1.5 });
    P.text(x, y + 0.5, String(b.n), { anchor: 'middle', size: b.n > 9 ? 9 : 10.5, weight: 700, fill: 'panel' });
    if (b.label) { const w = P.measure(b.label, { size: 10 });   // the short label right of the circle
      P.rect(x + 10, y - 6, w + 6, 12, 'panel'); P.text(x + 13, y, b.label, { size: 10, fill: b.color || 'acc' }); }
  }
  return { pos, mids };
}
