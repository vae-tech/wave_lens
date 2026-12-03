/* sva.js — SystemVerilog assertions in a wavelens page (docs/USAGE.md "Assertions", docs/sva/ENGINE.md). Loaded after wavelens.js.

   The engine: sva_wasm.wasm over its plain C ABI, JSON in and out (no fetch: the module comes inlined, from
   wavelens/sva.wasm.js = window.WAVELENS_SVA_WASM, deflate-raw + base64).
     const sva = await SVA.load(bytes)                  // or await SVA.engine() for the inlined module
     sva.parse(source) | sva.parse([src1, src2])         // the parsed file(s) (docs/sva/ast.schema.json)
     sva.evaluate(parsed, sampler, options)              // the results document of docs/sva/ENGINE.md
     SVA.tvSampler({name: {tv, width}}), SVA.rowSampler({name: model row})   samplers over WaveJSON "tv" / a viewer's rows
   sampler: { edges(name, edge) -> [time, …] | null, before(name, time) -> value | null, width(name) -> bits }.

   The assertions panel of every viewer (WaveLens.plugin): the loaded assertions, one line each (label, kind, property,
   signals, binding state), binding to an instance of the waveform (drag a line onto a module row, Bind…, the config's
   "bind"), evaluation on demand; each binding keeps its results document in binding.results (view.sva.bindings).
   Page data: window.SVA = { files: [{name, path, source, parsed?}], notes: [...] } (mkhtml.py) and per WaveJSON
   "sva": { files?: [...], bind: [{assert, scope, results?}] } (pre-bound, results from sva eval). Files loaded with
   "Load file…" and the bindings are kept in this browser (localStorage). */
(function (G) {
'use strict';
const SVA = G.SVA = G.SVA || {};
const DATA = { files: Array.isArray(SVA.files) ? SVA.files : [], notes: Array.isArray(SVA.notes) ? SVA.notes : [] };   // mkhtml.py's

/* ---------------- engine ---------------- */
// These four are also the source of the Web Worker (made from their text): they use nothing outside themselves.
function b64bytes(s) {
  const bin = atob(s), u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}
async function inflate(u8) {
  const r = new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw')));
  return new Uint8Array(await r.arrayBuffer());
}
async function instantiate(bytes) { // -> call(request) -> response, both plain objects
  if (bytes && !(bytes instanceof ArrayBuffer) && !ArrayBuffer.isView(bytes)) bytes = bytes.deflate ? await inflate(b64bytes(bytes.deflate)) :
    b64bytes(bytes.base64);
  const x = (await WebAssembly.instantiate(bytes, {})).instance.exports, enc = new TextEncoder(), dec = new TextDecoder();
  return req => {
    const b = enc.encode(JSON.stringify(req)), p = x.sva_alloc(b.length);
    new Uint8Array(x.memory.buffer, p, b.length).set(b);
    const r = x.sva_run(p, b.length), out = dec.decode(new Uint8Array(x.memory.buffer, r, x.sva_result_len()));
    x.sva_free(p, b.length);
    return JSON.parse(out);
  };
}
function workerMain() {
  let call = null;
  self.onmessage = async e => {
    const m = e.data;
    try {
      if (m.wasm) { call = await instantiate(m.wasm); self.postMessage({ id: m.id }); }
      else self.postMessage({ id: m.id, out: call(m.req) });
    } catch (err) { self.postMessage({ id: m.id, error: String((err && err.message) || err) }); }
  };
}

// An evaluation is one request per clock: the assertions on that clock and the trace sampled at its edges (`plan`);
// `assemble` makes the results document of their answers. The page's panel runs the same requests, some in a worker.
function plan(files, asserts, sampler, unit, opt = {}, params = null) {
  const groups = new Map();
  for (const a of asserts) {
    const k = a.clock.edge + ' ' + a.clock.signal;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(a);
  }
  return [...groups.values()].map(as => {
    const clk = as[0].clock, edges = sampler.edges(clk.signal, clk.edge);
    const tr = trace(sampler, edges || [], as.flatMap(a => a.signals.slice(1).map(s => s.name)), unit);
    const req = { files, trace: tr, options: opt, assert: as.map(a => a.label) }; if (params && Object.keys(params).length) req.params = params;
    return { clock: clk.signal, edges, n: as.length, req };
  });
}
function assemble(steps, outs, unit) {
  const doc = { clock: '', unit, cycles: [], assertions: [] }, errors = [];
  steps.forEach((p, i) => {
    const r = outs[i];
    if (r.errors) { errors.push(...r.errors); return; }
    const first = !doc.clock;
    if (first) { doc.clock = p.clock; doc.cycles = p.edges || []; }
    for (const o of r.assertions) {
      if (!first) { o.clock = p.clock; o.cycles = p.edges || []; }
      if (!p.edges) o.missing = [p.clock, ...(o.missing || [])];
    }
    doc.assertions.push(...r.assertions);
  });
  if (errors.length) doc.errors = errors;
  return doc;
}

// bytes: an ArrayBuffer / Uint8Array of sva_wasm.wasm, or {deflate: base64} / {base64} (wavelens/sva.wasm.js)
async function load(bytes) {
  const raw = await instantiate(bytes);
  // a trap leaves the instance unusable: the next SVA.engine() makes a new one
  const call = req => { try { return raw(req); } catch (err) { ENGINE = null; throw err; } };
  const parse = src => Array.isArray(src) ? Object.assign(call({ files: src }), { sources: src }) : Object.assign(call({ source: src }), { source: src });
  // every assertion of the parsed file(s) (or the ones in options.assert) over a sampler, one call per clock
  function evaluate(parsed, sampler, options = {}) {
    const { assert: names, unit = 'ps', ...opt } = options, files = parsed.sources || [parsed.source];
    const all = parsed.files ? parsed.files.flatMap(f => f.assertions || []) : parsed.assertions || [];
    const steps = plan(files, all.filter(a => !names || names.includes(a.label)), sampler, unit, opt);
    return assemble(steps, steps.map(p => call(p.req)), unit);
  }
  return { parse, evaluate, call };
}
let ENGINE = null;
SVA.engine = () => ENGINE || (ENGINE = G.WAVELENS_SVA_WASM ? load(G.WAVELENS_SVA_WASM) :
  Promise.reject(new Error('no SVA engine in this page (wavelens/sva.wasm.js)')));
// A request that would take more than ~300 ms in the page goes to a Web Worker: its work is cycles × assertions, the rate
// (work per ms) is measured on the requests run in the page. SVA.syncLimit (work units), when set, decides instead.
SVA.rate = 450;
SVA.syncLimit = null;
const useWorker = work => typeof Worker !== 'undefined' && !!G.WAVELENS_SVA_WASM && (SVA.syncLimit != null ? work > SVA.syncLimit : work / SVA.rate > 300);
const calibrate = (work, ms) => { if (ms > 20) SVA.rate = Math.max(50, (SVA.rate + work / ms) / 2); };
let WORKER = null;
function worker() {
  if (WORKER) return WORKER;
  const src = [b64bytes, inflate, instantiate, workerMain].map(String).join('\n') + '\nworkerMain();\n';
  const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' })), w = new Worker(url), wait = new Map();
  let n = 0;
  const fail = err => { for (const [, p] of wait) p[1](err); wait.clear(); w.terminate(); URL.revokeObjectURL(url); if (WORKER && WORKER.w === w) WORKER = null;
    };
  w.onmessage = e => { const p = wait.get(e.data.id); if (!p) return; wait.delete(e.data.id); if (e.data.error) p[1](new Error(e.data.error));
    else p[0](e.data.out); };
  w.onerror = e => { e.preventDefault(); fail(new Error(e.message || 'the worker failed')); };
  const send = m => new Promise((ok, no) => { m.id = ++n; wait.set(m.id, [ok, no]); w.postMessage(m); });
  const ready = send({ wasm: G.WAVELENS_SVA_WASM });
  ready.catch(fail);
  WORKER = { w, call: req => ready.then(() => send({ req })) };
  return WORKER;
}

// the trace JSON of ENGINE.md: the value of every signal just before each clock edge
function trace(sampler, times, names, unit) {
  const signals = {}, widths = {}, ranges = {};
  for (const n of names) {
    if (n in signals) continue;
    const col = sampler.column ? sampler.column(n, times) : times.map(t => sampler.before(n, t));
    if (!col || (times.length && col[0] == null && sampler.before(n, times[0]) == null)) continue;   // not there: the engine says "missing"
    signals[n] = col;
    const w = sampler.width && sampler.width(n), g = sampler.range && sampler.range(n);
    if (w) widths[n] = w;
    if (g) ranges[n] = g;
  }
  return { cycles: times.length, times, unit, signals, widths, ranges };
}

// today as yyyy-mm-dd in the viewer's time zone (toISOString is UTC: after 21:00 in UTC+3 it says yesterday)
const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// the helpers of wavelens.js (WaveLens.util: model.js); the spike page loads sva.js alone and gets copies of the ones it
// uses here (its tvSampler: isEdge)
const U = (G.WaveLens && G.WaveLens.util) || {
  esc: s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])),
  glob: p => new RegExp('^' + p.split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$'),
  lastBefore(n, at, t, strict) { let lo = 0, hi = n - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1, a = at(m);
    if (strict ? a < t : a <= t) { ans = m; lo = m + 1; } else hi = m - 1; } return ans; },
  isEdge(edge, prev, b) { if (prev === null) return false; const u = v => v === 'x' || v === 'z';
    const rise = (prev === '0' && b !== '0') || (u(prev) && b === '1'), fall = (prev === '1' && b !== '1') || (u(prev) && b === '0');
    return edge === 'posedge' ? rise : edge === 'negedge' ? fall : rise || fall; },
};
// the index of the last item with time < t (-1: none); at(i) gives the time of item i
const lastBefore = (n, at, t) => U.lastBefore(n, at, t, true);
const isEdge = U.isEdge;

// sampler over WaveJSON "tv" transitions: {name: {tv: [[t, v], …], width}} (bit values 0 1 x z, bus values hex)
function tvSampler(sigs) {
  const bit = v => String(v).toLowerCase();
  return {
    edges(name, edge) {
      const s = sigs[name];
      if (!s) return null;
      const out = [];
      let prev = null;
      for (const [t, v0] of s.tv || []) { const v = bit(v0).slice(-1); if (isEdge(edge, prev, v)) out.push(+t); prev = v; }
      return out;
    },
    before(name, t) {
      const s = sigs[name];
      if (!s) return null;
      const tv = s.tv || [], k = lastBefore(tv.length, i => +tv[i][0], t);
      if (k < 0) return 'x';
      const v = bit(tv[k][1]);
      return (s.width || 1) === 1 ? v : v.startsWith("'b") ? v.slice(2) : 'h' + v;   // "'b10x1": its bits (known ones among x / z)
    },
    width: name => sigs[name] && sigs[name].width,
    range: name => sigs[name] && sigs[name].range,
  };
}

// the value of a viewer's transition o of row r for the engine: a bit, 'h' + hex, a number, binary digits
function rowValue(r, o) {
  if (!o) return 'x';
  if (o.k === '0' || o.k === '1') return o.k;
  if (o.k !== '=') return rowWidth(r) > 1 ? 'hx' : 'x';
  if (o.bits) return o.bits;   // known bits among x / z: binary digits (its hex would make them x)
  if (o.raw != null) return 'h' + o.raw;   // "tv": hex
  if (o.hex != null) return 'h' + o.hex;   // a clock-sampled view with its values next to the labels ("raw")
  const v = String(o.v).trim(), e = r.enum || (G.WaveLens && (G.WaveLens.enums[r.full] || G.WaveLens.enums[r.name]));
  if (e) for (const [n, l] of Object.entries(e)) if (l === v) return Number(n);
  return fromLabel(v, r.radix, rowWidth(r));
}
// a bus label as vcd2wavedrom.py writes it (label()), back to a value: 0x.. hex, 0o.. octal, binary digits, signed and
// unsigned decimal, "ascii"; anything else is unknown
function fromLabel(v, radix, w) {
  const big = n => n < 2n ** 53n ? Number(n) : 'h' + n.toString(16);
  if (/^0x[0-9a-f_]+$/i.test(v)) return 'h' + v.slice(2).replace(/_/g, '');
  if (/^0x[0-9a-fxz_]+$/i.test(v)) return 'h' + v.slice(2).replace(/_/g, '');
  if (/^0o[0-7]+$/i.test(v)) return big(BigInt(v));
  if ((radix === 'bin' || /^'b/i.test(v)) && /^('b)?[01xz_]+$/i.test(v)) return v.replace(/^'b/i, '').replace(/_/g, '');
  if (/^-\d+$/.test(v) && w) return big((1n << BigInt(w)) + BigInt(v));
  if (/^\d+$/.test(v)) return big(BigInt(v));
  if (radix === 'ascii' && /^".*"$/.test(v)) return 'h' + ([...v.slice(1, -1)].map(c => c.charCodeAt(0).toString(16).padStart(2, '0')).join('') || '0');
  if (/^'?[01xz]+$/i.test(v)) return v.replace("'", '');
  return 'x';
}
// the width of a row: "tv" rows know it, a wave-string row only from "width" (vcd2wavedrom.py writes it for buses)
const rowWidth = r => (r.src && r.src.tv ? r.width : r.src && r.src.width ? +r.src.width : null);
// its declared range [msb, lsb] when not [w-1:0] (the readers' "range": [0:7], [8:1]): the engine's selects go by it
const rowRange = r => (r && !r.of && !r.field && r.src && Array.isArray(r.src.range) && r.src.range.length === 2 ? r.src.range.map(Number) : null);
// sampler over the parsed rows of a viewer (WaveLens model rows: tr = [{t, k, raw | hex | v}]): {name: row}; a label is read
// back with the row's own radix (vcd2wavedrom.py makes the labels with it)
function rowSampler(rows) {
  return {
    edges(name, edge) {
      const r = rows[name];
      if (!r) return null;
      const out = [];
      let prev = null;
      for (const o of r.tr) { const b = o.k === '1' || o.k === '0' ? o.k : 'x'; if (isEdge(edge, prev, b)) out.push(o.t); prev = b; }
      return out;
    },
    before(name, t) {
      const r = rows[name];
      if (!r) return null;
      if (r.pre && r.pre.has(t)) return r.pre.get(t);   // a clock-sampled row: what the edge samples, where it is not the cell before
      return rowValue(r, r.tr[lastBefore(r.tr.length, i => r.tr[i].t, t)]);
    },
    column(name, times) { // before() at every time, in one pass
      const r = rows[name];
      if (!r) return null;
      const out = new Array(times.length), a = r.tr, pre = r.pre;
      let k = -1;
      for (let i = 0; i < times.length; i++) { while (k + 1 < a.length && a[k + 1].t < times[i]) k++;
        out[i] = pre && pre.has(times[i]) ? pre.get(times[i]) : rowValue(r, a[k]); }
      return out;
    },
    width: name => rows[name] ? rowWidth(rows[name]) : null,
    range: name => rowRange(rows[name]),
  };
}
Object.assign(SVA, { load, plan, assemble, tvSampler, rowSampler, fromLabel, backCalls: l => backCalls(l) });

// the tooltips of the panel's and the bar's controls (WaveLens.tips): what each does, its keys
if (G.WaveLens && G.WaveLens.tips) G.WaveLens.tips.add({
  'sv:load': ['Load .sv / .sva files (kept in this browser)'], 'sv:tw': ['Fold / open the assertions'],
  'sv:fprev': ['The previous assertion failure in the view', ['[f']], 'sv:fnext': ['The next assertion failure in the view', [']f']],
  '.svf': ['The failures by name and time: a click goes there'],
  'sv:watch': ['Read the files again when they change on the disk'], 'sv:json': ['The bindings (and files) as JSON for a config'],
  'sv:clear': ['Forget this browser\'s files and bindings'], 'sv:table': ['One row per binding: counts, failures, latency'],
  'sv:fails': ['Every failed attempt by time'], 'sv:xmd': ['Download the report as Markdown'], 'sv:xjson': ['Download the results as JSON'],
  'sv:bind': ['Bind to an instance', ['drag the line onto a module']], 'sv:edit': ['Edit it here', ['ctrl+Enter', 'Esc']],
  'sv:reload': ['Read its file again from where it was loaded'], 'sv:float': ['Edit it in a box of its own over the waves'],
  'sv:fllist': ['Its line in the Assertions panel'], 'sv:flclose': ['Close the box', ['Esc']], 'sv:del': ['Remove it from the list'],
  'sv:eval': ['Evaluate again'],
  'sv:fail': ['Go to the first failure', [']f']], 'sv:unbind': ['Remove this binding'], 'sv:apply': ['Parse and evaluate', ['ctrl+Enter']],
  'sv:noedit': ['Cancel', ['Esc']], 'sv:revert': ['Back to the page\'s file'], 'sv:nopick': ['Close'], 'sv:to': ['Bind to this instance'],
  'sv:go': ['Go to this attempt'], 'sv:only': ['Only these attempts (again: all)'], 'sv:wt': ['The cursor to this cycle'], 'sv:nowhy': ['Close Why', ['Esc']],
  'x:open': ['The list of expressions', ['gx']], 'x:prev': ['The previous match of the expression you are on', ['[x']],
  'x:next': ['The next match of the expression you are on', [']x']], 'x:new': ['Write a new expression'], 'x:all': ['Every expression\'s marks on or off'],
  'x:json': ['The list for a config'], 'x:tw': ['Fold / open the expressions'], 'x:forth': ['Its next match', ['→']], 'x:back': ['Its previous match', ['←']],
  'x:gap': ['Cut the waves to its matches, with the others that have ✂', ['c']], 'x:nogap': ['The waves whole again'],
  'x:row': ['Draw it as a signal in ƒ expressions'], 'x:list': ['List its matches'], 'x:edit': ['Edit it here'], 'x:del': ['Remove it'],
  'x:apply': ['Value it and keep it', ['ctrl+Enter']], 'x:noedit': ['Cancel', ['Esc']], 'x:auto': ['The colour of its place in the list'],
  'x:match': ['Go to this match'],
});

/* ---------------- the assertion files of the page ---------------- */
// files: the page's (window.SVA.files, WaveJSON "sva".files) and this browser's (Load file…), parsed as one compilation
// unit in that order; byLabel: label -> {a: assertion, file}
const LIB = { files: [], byLabel: new Map(), notes: [], panels: new Set(), parsing: null, svgs: new Set() };
const FILES_KEY = 'wavelens.sva.files:' + (G.location ? G.location.pathname : '');
const esc = U.esc;
const hash = s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0'); };
// the waves' fingerprint: every signal's name, width and transitions (time, kind, exact four-state value) and the time
// range, each field ended by a separator (no two waves serialise alike). Results kept in this browser are of these waves
// only: a new simulation under the same name (⟳, a dump dropped again) is evaluated again
const waveId = M => {
  let h = 0x811c9dc5; const mix = s => { s = String(s); for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
    h = Math.imul(h ^ 0x1f, 0x01000193); };   // the separator: a code no field holds
  mix(M.t0); mix(M.t1);
  for (const r of M.rows) if (r.type === 'sig' && r.tr) { mix(r.full); mix(r.width || 1);
    for (const o of r.tr) { mix(o.t); mix(o.k); mix(o.bits ?? ''); mix(o.raw ?? ''); mix(o.hex ?? ''); mix(o.v ?? ''); } }   // what valOf reads
  return (h >>> 0).toString(16).padStart(8, '0'); };
SVA.waveId = waveId;   // (the tests)
// set() says whether it was kept (false: private mode or the storage is full)
const store = {
  get(k) { try { const v = localStorage.getItem(k); return v == null ? null : JSON.parse(v); } catch (e) { return null; } },
  set(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
};
// a file of this browser replaces the one of the same name; the page's are told apart by their content. The page's files
// come first in the compilation unit (a loaded file may use their packages and macros).
function addFile(f, origin, owner) {
  const file = { name: f.name, path: f.path || f.name, source: f.source || '', parsed: f.parsed || null, hash: f.hash || hash(f.source || ''), origin,
    owners: null };
  if (owner) file.owners = new Set([owner]);   // a diagram's own file ("sva" in its WaveJSON): listed in its viewer only
  const i = LIB.files.findIndex(x => x.name === f.name && x.origin === origin && (origin === 'local' || x.hash === file.hash));
  if (i >= 0) LIB.files[i] = file; else LIB.files.push(file);
  LIB.files.sort((a, b) => (a.origin === 'local') - (b.origin === 'local'));
  return file;
}
function pageFiles(models) {
  for (const f of DATA.files) if (!LIB.files.some(x => x.origin === 'page' && x.name === f.name && x.source === f.source)) addFile(f, 'page');
  for (const M of models) for (const f of (M.src.sva && M.src.sva.files) || []) {
    const same = LIB.files.find(x => x.origin === 'page' && x.name === f.name && x.source === f.source);
    if (!same) addFile(f, 'page', M.src); else if (same.owners) same.owners.add(M.src);
  }
}
function localFiles() { for (const f of store.get(FILES_KEY) || []) addFile(f, 'local'); }
// the files of the compilation unit: a page file is out while this browser has a file of its name (an edit in the page,
// a reload from the disk: ✎ / ⟳ replace it; Revert or Clear bring it back)
const shadowed = f => f.origin === 'page' && LIB.files.some(l => l.origin === 'local' && l.name === f.name);
const active = () => LIB.files.filter(f => !shadowed(f));
SVA.revertFile = async name => { LIB.files = LIB.files.filter(f => !(f.origin === 'local' && f.name === name)); saveLocal();
  LIB.files.forEach(f => { f.parsed = null; }); await reparse(); };
function saveLocal() { const l = LIB.files.filter(f => f.origin === 'local').map(({ name, hash, source }) => ({ name, hash, source }));
  store.set(FILES_KEY, l.length ? l : null); }
// parse the files that need it (every file as one unit with the engine, when one is not parsed yet), then index them
// When the engine stops on the unit (a trap), this browser's files are left out (and not kept) and the page's parse
// alone: the page's assertions still work, the panel says why and keeps its Clear button.
function reparse() {
  const need = active().some(f => !f.parsed);
  LIB.parsing = (!need ? Promise.resolve() : (async () => {
    let out, act = active();
    try { out = (await SVA.engine()).call({ files: act.map(f => f.source) }); }
    catch (err) {
      if (/no SVA engine/.test(err.message)) throw err;
      const gone = LIB.files.filter(f => f.origin === 'local');
      LIB.loadError =
        (`${gone.map(f => f.name).join(', ') || 'the files'}: the assertion engine stopped (${err.message}); ` +
          `${gone.length ? 'left out, not kept' : 'not parsed'}`);
      LIB.files = LIB.files.filter(f => f.origin !== 'local'); saveLocal(); act = active();
      try { out = (await SVA.engine()).call({ files: act.map(f => f.source) }); } catch (err2) { out = { files: [] }; }
    }
    (out.files || []).forEach((p, i) => { if (act[i]) act[i].parsed = p; });
  })().catch(err => { LIB.engineError = err.message; })).then(index);
  return LIB.parsing;
}
function index() {
  LIB.byLabel = new Map(); LIB.notes = DATA.notes.map(t => ({ text: t, err: true })); LIB.src = hash(SOURCES().join('\u0000'));
  if (LIB.engineError && LIB.files.some(f => !f.parsed)) LIB.notes.push({ text: 'assertions not parsed: ' + LIB.engineError, err: true });
  if (LIB.loadError) LIB.notes.push({ text: LIB.loadError, err: true });
  for (const f of active()) {
    const p = f.parsed;
    if (!p) continue;
    const pg = f.origin === 'local' && LIB.files.find(x => x.origin === 'page' && x.name === f.name);
    f.shadows = !!pg; if (pg && pg.owners) f.owners = pg.owners;   // in the viewers of the file it replaces
    for (const e of p.errors || []) LIB.notes.push({ text: `${f.name}:${e.line}:${e.col}: ${e.msg}`, err: true });
    for (const e of p.warnings || []) LIB.notes.push({ text: `${f.name}:${e.line}:${e.col}: ${e.msg}` });
    for (const a of p.assertions || []) {
      if (LIB.byLabel.has(a.label)) { LIB.notes.push({ text:
        `${f.name}:${a.line}: '${a.label}' is also in ${LIB.byLabel.get(a.label).file.name} (that one is used)` }); continue; }
      LIB.byLabel.set(a.label, { a, file: f });
    }
  }
  for (const p of [...LIB.panels]) {
    if (p.v.root.isConnected) p.sync(); else LIB.panels.delete(p);   // a viewer that is gone
    const x = p.v.svaExprs; if (x && x.list.length) x.again();   // package constants may have come
    if (x) x.wordsOf = null;
  }
}
SVA.fileList = () => LIB.files.map(({ name, path, origin, hash }) => ({ name, path, origin, hash }));
SVA.assertions = () => [...LIB.byLabel.values()].map(x => x.a);
// Load file…: File objects (or {name, text}) -> parsed and kept in this browser (by name; new content replaces the old)
SVA.loadFiles = async list => {
  for (const f of list) { const source = typeof f.text === 'function' ? await f.text() : f.text; addFile({ name: f.name, source, hash: hash(source) }, 'local');
    }
  LIB.files.filter(f => f.origin === 'local').forEach(f => { f.parsed = null; });
  if (LIB.files.some(f => f.origin === 'page')) LIB.files.forEach(f => { f.parsed = null; });   // one unit: the page's files first
  LIB.loadError = null;
  await reparse();
  saveLocal();   // after parsing: a file the engine stopped on was left out and is not kept
};

/* ---------------- editing an assertion in the page, reading a file from the disk again ---------------- */
// An assertion's statement in its file: from the start of the line of its label to the ';' that ends it (its action
// block too: else $error(…);). The engine gives UTF-8 byte offsets (at.start / at.end): -> string indexes.
function charAt(src, byte) {
  if (!/[^\x00-\x7f]/.test(src)) return byte;
  let b = 0, i = 0;
  while (i < src.length && b < byte) { const c = src.codePointAt(i); b += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4; i += c > 0xffff ? 2 : 1; }
  return i;
}
function stmtRange(src, a) {
  const at = charAt(src, a.at.start), e = charAt(src, a.at.end);
  let s = at;
  while (s > 0 && src[s - 1] !== '\n') s--;
  // a macro's use (`CHK(a_name, …), no ; after it): its own extent, whichever of the line's uses the assertion is of (review 2026-11-22 B-38)
  const L = s, uses = [...src.slice(L, at + 256).matchAll(/`[A-Za-z_]\w*\s*\(/g)].map(m => L + m.index).filter(u => u <= at);
  if (src[at] === '`' && uses.length) {
    const k = uses[uses.length - 1];
    let d = 0, q = k;
    for (; q < src.length; q++) {
      const c = src[q];
      if (c === '"') { for (q++; q < src.length && src[q] !== '"'; q++) if (src[q] === '\\') q++; }
      else if (c === '(') d++;
      else if (c === ')' && --d === 0) { q++; break; }
    }
    const m = /^[ \t]*;/.exec(src.slice(q)); return { s: uses[0] === k ? L : k, e: q + (m ? m[0].length : 0) };
  }
  // another statement before it on the line: from after its ;
  const semi = src.slice(L, at).lastIndexOf(';'); if (semi >= 0) { s = L + semi + 1; while (/\s/.test(src[s]) && src[s] !== '\n') s++; }
  let depth = 0, blk = 0;
  const skip = i => {   // past white space and comments -> the next place of code
    for (;;) {
      while (i < src.length && /\s/.test(src[i])) i++;
      if (src[i] === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; }
      else if (src[i] === '/' && src[i + 1] === '*') { const k = src.indexOf('*/', i + 2); if (k < 0) return src.length; i = k + 2; }
      else return i; }
  };
  const word = i => (/[A-Za-z_]/.test(src[i] || '') ? /^\w+/.exec(src.slice(i, i + 64))[0] : '');
  for (let i = e; i < src.length; i++) {   // the action block too: begin … end, else …, up to its ;
    const c = src[i];
    if (c === '"') { for (i++; i < src.length && src[i] !== '"'; i++) if (src[i] === '\\') i++; }
    else if (c === '/' && (src[i + 1] === '/' || src[i + 1] === '*')) i = skip(i) - 1;
    else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (/[A-Za-z_]/.test(c) && !/\w/.test(src[i - 1] || '')) {
      const w = word(i);
      if (w === 'begin') blk++; else if (w === 'end' && blk > 0 && --blk === 0) {
        let q = i + w.length; const c1 = skip(q); if (src[c1] === ':') { q = skip(c1 + 1); q += word(q).length; }   // end : name
        const nx = skip(q); if (word(nx) === 'else') { i = nx - 1; continue; } return { s, e: q };
      }
      i += w.length - 1;
    } else if (c === ';' && depth <= 0 && blk === 0) { const nx = skip(i + 1); if (word(nx) === 'else') { i = nx - 1; continue; } return { s, e: i + 1 }; }
  }
  return { s, e };
}
// an assertion whose statement is not in the page's file that its file replaces: edited here or changed on the disk
const changedHere = (a, file) => { if (!file.shadows || !a.at) return false; const pg = LIB.files.find(x => x.origin === 'page' && x.name === file.name),
  r = stmtRange(file.source, a); return !!pg && !pg.source.includes(file.source.slice(r.s, r.e)); };
SVA.statement = label => { const x = LIB.byLabel.get(label); if (!x || !x.a.at) return null; const r = stmtRange(x.file.source, x.a);
  return { file: x.file.name, text: x.file.source.slice(r.s, r.e), line: x.a.line }; };
// What an evaluation of an assertion depends on (not where it is in its file): a binding evaluated for another one is
// evaluated again (Panel.sync)
const asig = a => JSON.stringify(a, (k, v) => (k === 'at' || k === 'line' ? undefined : v));
// ✎ Apply: the statement of `label` replaced by `text` in its file, which becomes this browser's copy (it replaces the
// page's file of that name); parsed as one unit. A text that does not parse leaves everything as it was: -> {ok, errors}
SVA.edit = async (label, text) => {
  const x = LIB.byLabel.get(label); if (!x || !x.a.at) return { ok: false, errors: [`no assertion '${label}'`] };
  const f = x.file, r = stmtRange(f.source, x.a), was = LIB.files.find(l => l.origin === 'local' && l.name === f.name);
  const src = f.source.slice(0, r.s) + text.replace(/\s+$/, '') + f.source.slice(r.e);
  const errs = () => LIB.notes.filter(n => n.err && n.text.startsWith(f.name + ':')).map(n => n.text), before = new Set(errs());
  await SVA.loadFiles([{ name: f.name, text: src }]);
  const errors = errs().filter(t => !before.has(t));
  if (errors.length || !LIB.byLabel.has(label)) {   // back to the file as it was
    if (was) await SVA.loadFiles([{ name: f.name, text: was.source }]); else await SVA.revertFile(f.name);
    return { ok: false, errors: errors.length ? errors : [`'${label}' is not in ${f.name} any more`] };
  }
  return { ok: true, errors: [] };
};
// ⟳ and Watch: a file read from the disk again, from where it was loaded. With the File System Access API (Chromium)
// Load file… keeps each file's handle (here and in IndexedDB, so a reload of the page asks only for the permission) and ⟳
// reads it with no dialog; elsewhere the File loaded is read again while the page lives (a browser that cannot: picked
// again). A file of the page itself (mkhtml), or one never loaded here, is picked the first time. The text replaces the
// file of that name (the page's or this browser's).
const HANDLES = new Map(), MTIME = new Map(), FILES = new Map();   // FILES: name -> the File of a file input (no handles)
const idb = (mode, fn) => new Promise((ok, no) => {
  if (!G.indexedDB) return no(new Error('no IndexedDB'));
  const rq = G.indexedDB.open('wavelens-sva', 1);
  rq.onupgradeneeded = () => rq.result.createObjectStore('handles');
  rq.onerror = () => no(rq.error);
  rq.onsuccess = () => { try { const t = rq.result.transaction('handles', mode), q = fn(t.objectStore('handles')); t.oncomplete = () => ok(q && q.result);
    t.onerror = () => no(t.error); } catch (e) { no(e); } };
});
const hkey = name => (G.location ? G.location.pathname : '') + ':' + name;   // per page: another project's checks.sv is another file
const SV_TYPES = [{ description: 'SystemVerilog', accept: { 'text/plain': ['.sv', '.sva', '.svh', '.v', '.vh'] } }];
const inputFiles = (multiple) => new Promise((ok, no) => {   // no handles in this browser: a file input
  const inp = Object.assign(document.createElement('input'), { type: 'file', multiple, accept: '.sv,.sva,.svh,.v,.vh,.txt' });
  inp.addEventListener('change', () => (inp.files.length ? ok([...inp.files]) : no(new Error('no file chosen'))));
  inp.click();
});
async function keepHandle(name, h) {
  HANDLES.set(name, h); FILES.delete(name);
  try { await idb('readwrite', st => st.put(h, hkey(name))); } catch (e) { /* not kept: picked again after a reload of the page */ }
}
// Load file…: the files picked -> [File]; each kept by its name to be read again by ⟳ and Watch ([] when cancelled)
SVA.pickFiles = async () => {
  if (G.showOpenFilePicker && !SVA.noHandles) {
    let hs = null;
    try { hs = await G.showOpenFilePicker({ multiple: true, id: 'wavelens-sva', types: SV_TYPES }); } catch (e) { if (e.name === 'AbortError') return []; }
    if (hs) {   // (a picker refused in a frame or a webview: the file input below)
      const out = [];
      for (const h of hs) { const f = await h.getFile(); await keepHandle(f.name, h); MTIME.set(f.name, f.lastModified); out.push(f); }
      return out;
    }
  }
  let fs; try { fs = await inputFiles(true); } catch (e) { return []; }
  for (const f of fs) FILES.set(f.name, f);
  return fs;
};
// a host that reads a file it picked again by its path (VS Code: host.js) -> its handle-like {name, path, getFile}, or null: the
// File its dialog gave is a copy in memory, never newer
const hostHandle = name => (typeof G.WAVELENS_REREAD === 'function' && G.WAVELENS_REREAD(name)) || null;
// where ⟳ reads `name` from: 'handle', 'host' (VS Code's file by its path), 'file' (the File loaded in this page), or null (it asks)
SVA.source = name => (HANDLES.has(name) ? 'handle' : hostHandle(name) ? 'host' : FILES.has(name) ? 'file' : null);
const pickFile = name => (G.showOpenFilePicker && !SVA.noHandles
  ? G.showOpenFilePicker({ multiple: false, id: 'wavelens-sva', types: SV_TYPES }).then(([h]) => h)
  : inputFiles(false).then(([f]) => { FILES.set(name, f); return { name: f.name, getFile: async () => f, once: true }; }));
async function handleOf(name, pick) {
  let h = HANDLES.get(name) || hostHandle(name);
  if (!h) { try { h = await idb('readonly', st => st.get(hkey(name))); } catch (e) { h = null; } }
  if (!h && FILES.has(name)) {   // the File loaded: read again (a browser that keeps it a snapshot refuses: picked again)
    const f = FILES.get(name);
    try { await f.slice(0, 1).text(); return { name: f.name, getFile: async () => f, once: true }; } catch (e) { FILES.delete(name); }
  }
  if (!h && pick) { h = await pickFile(name); if (!h.once) await keepHandle(name, h); }
  if (h && h.queryPermission && (await h.queryPermission({ mode: 'read' })) !== 'granted' &&
    (await h.requestPermission({ mode: 'read' })) !== 'granted') throw new Error(`no permission to read ${name}`);
  if (h && !h.once) HANDLES.set(name, h);
  return h;
}
// -> {changed, name}: the text of the file of `name` from the disk (picked when there is no handle yet), loaded when new
SVA.reload = async (name, opt = {}) => {
  const h = await handleOf(name, opt.pick !== false); if (!h) return { changed: false, name };
  const f = await h.getFile(), text = await f.text(), cur = active().find(x => x.name === name);
  MTIME.set(name, f.lastModified);
  const same = !!cur && cur.source === text;   // force: loaded all the same (⟳ of the bar), changed says whether it did
  if (same && !opt.force) return { changed: false, name, picked: h.name };
  await SVA.loadFiles([{ name, text }]);
  return { changed: !same, name, picked: h.name };
};
// ⟳ of the bar (R): every assertion file with a source here (a handle, VS Code's path, the File loaded) read again, no dialog,
// loaded whether it changed or not (the page's edits of it replaced) -> {read: [names], changed: [names], none: [names without a
// source: the page's own, one never loaded here], failed: ['name: why']}
SVA.reloadAll = async () => {
  const out = { read: [], changed: [], none: [], failed: [] }, texts = [];
  for (const name of [...new Set(active().map(f => f.name))]) {
    try {
      const h = await handleOf(name, false); if (!h) { out.none.push(name); continue; }
      const f = await h.getFile(), text = await f.text(), cur = active().find(x => x.name === name);
      MTIME.set(name, f.lastModified); texts.push({ name, text }); out.read.push(name);
      if (!cur || cur.source !== text) out.changed.push(name);
    } catch (e) { out.failed.push(`${name}: ${e.message}`); }
  }
  if (texts.length) await SVA.loadFiles(texts);   // parsed once, as one unit
  for (const f of active()) if (out.read.includes(f.name)) f.edited = false;
  return out;
};
// whether ⟳ of the bar has an assertion file to read (a source known in this page; the browser's database is not asked)
SVA.reloadable = () => active().some(f => SVA.source(f.name));
// Watch: every second the files with a handle; a newer one is read, parsed and its bindings evaluated again
SVA.watch = on => {
  clearInterval(LIB.watchT); LIB.watching = !!on;
  if (on) LIB.watchT = setInterval(async () => {
    if (LIB.watchBusy) return; LIB.watchBusy = true;
    try {
      for (const [name, h] of HANDLES) {
        const f = await h.getFile();
        if (MTIME.has(name) && f.lastModified !== MTIME.get(name)) {
          const r = await SVA.reload(name, { pick: false });
          if (r.changed) for (const p of LIB.panels) p.toast(`${name} changed on the disk: parsed and evaluated again`);
        }
        MTIME.set(name, f.lastModified);
      }
    } catch (e) { for (const p of LIB.panels) p.toast('watch: ' + e.message); }
    LIB.watchBusy = false;
  }, SVA.watchMs || 1000);
  for (const p of LIB.panels) p.render();
};
SVA.handles = () => [...HANDLES.keys()];

/* ---------------- scopes of a model and name resolution ---------------- */
// the parts of a hierarchical name: split at the dots, not inside a select (a[1.2]) nor in an escaped identifier
// (\esc.x, to the end: a dump drops the space that ends it); the same in svabuild.py and the CLI
function parts(p) {
  const out = []; let from = 0, depth = 0;
  for (let i = 0; i < (p || '').length; i++) {
    const c = p[i];
    if (c === '\\' && i === from) break;
    if (c === '[') depth++; else if (c === ']') depth--; else if (c === '.' && !depth) { out.push(p.slice(from, i)); from = i + 1; }
  }
  if (p) out.push(p.slice(from));
  return out.filter(Boolean);
}
const join = (a, b) => (a && b ? a + '.' + b : a || b);
const parent = p => parts(p).slice(0, -1).join('.');
// modules = groups that hold dump paths (vcd2wavedrom --hierarchy); every other group is transparent. root: the view's
// scope (WaveJSON meta.scope) or what is above the top modules. -> {root, abs: Map(group -> path), of: Map(row -> scope),
// sigs: Map(scope -> [rows]), scopes: [path] in display order, group(path) -> its group (null: the root or none)}
function scopeInfo(M) {
  if (M.svaScopes) return M.svaScopes;
  const abs = new Map(), of = new Map(), sigs = new Map(), dump = new Map();
  let root = (M.src.meta && M.src.meta.scope) || null;
  for (const r of M.rows) if (r.type === 'sig' && r.src && r.src.abs && !dump.has(r.src.abs)) dump.set(r.src.abs, r);   // by its path in the dump
  for (const r of M.rows) {
    if (r.type !== 'sig' || !(r.src && r.src.path)) continue;
    let p = r.src.path;
    for (let i = r.anc.length - 1; i >= 0; i--) { p = parent(p); const g = M.groups[r.anc[i]]; if (!abs.has(g)) abs.set(g, p); }
    if (root == null && !r.anc.length) root = parent(r.src.path);
  }
  if (root == null) { const tops = Object.values(M.groups).filter(g => abs.has(g) && !g.anc.length); root = tops.length ? parent(abs.get(tops[0])) : ''; }
  for (const r of M.rows) {
    if (r.type !== 'sig') continue;
    let s = root;
    for (let i = r.anc.length - 1; i >= 0; i--) { const g = M.groups[r.anc[i]]; if (abs.has(g)) { s = abs.get(g); break; } }
    of.set(r, s);
    if (!sigs.has(s)) sigs.set(s, []);
    sigs.get(s).push(r);
  }
  const scopes = [...(sigs.has(root) ? [root] : []), ...M.rows.filter(r => abs.has(r)).map(g => abs.get(g))];
  // a packed struct (review 2026-11-22 B-81): its whole value (pkt) under the scope it stands in, its fields by their paths
  // (pkt.crc, pkt.hdr.len), as in the source; the fields of a vector that is an array (two[1]) only by those: two[1] is an element
  for (const g of Object.values(M.groups)) {
    if (g.kind !== 'struct' && g.kind !== 'union' || !g.sig) continue;
    let s = root;
    for (let i = g.anc.length - 1; i >= 0; i--) { const u = M.groups[g.anc[i]]; if (abs.has(u)) { s = abs.get(u); break; } }
    if (g.sig.struct && abs.has(g)) s = parent(abs.get(g));
    const x = g.sig, name = leaf(x), at = [...new Set([join(s, name), x.src && x.src.path, x.src && x.src.abs])].filter(Boolean);
    const fs = M.rows.filter(r => r.field && r.of === x && r.bit == null && !r.dupOf);
    for (const r of fs) for (const p of at) if (!dump.has(p + '.' + r.name)) dump.set(p + '.' + r.name, r);
    if (fs.some(r => r.name.startsWith(name + '['))) continue;
    for (const p of at) if (!dump.has(p)) dump.set(p, x);
    of.set(x, s);
    if (!sigs.has(s)) sigs.set(s, []);
    sigs.get(s).push(x);
  }
  const byPath = new Map();
  for (const [g, p] of abs) if (!byPath.has(p)) byPath.set(p, g);
  return (M.svaScopes = { root, abs, of, sigs, dump, scopes: [...new Set(scopes)], group: p => (p === root ? null : byPath.get(p) || null) });
}
const leaf = r => (r.src && r.src.path ? parts(r.src.path).pop() : r.name);
const strip = (n, pfx) => { const p = pfx.find(p => n.startsWith(p) && n.length > p.length); return p ? n.slice(p.length) : n; };
// a name of the assertion in scope S: exact name, then the shown name (alias), then without the ignored prefixes;
// a hierarchical name (u_fifo.full) below S -> {row, how?} | null
function lookup(I, S, name, pfx) {
  const ps = parts(name), base = ps.pop(), rows = I.sigs.get(join(S, ps.join('.'))) || [];
  let r = I.dump.get(join(S, name)) || rows.find(r => leaf(r) === base);
  if (r) return { row: r };
  r = rows.find(r => r.name === base);
  if (r) return { row: r, how: `${name} → ${r.full} (shown as ${r.name})` };
  if (pfx.length) {   // several equal without the prefixes (i_valid, o_valid for valid): ambiguous, no guess
    const b = strip(base, pfx), hits = [...new Map(rows.filter(r => strip(leaf(r), pfx) === b || strip(r.name, pfx) === b).map(r => [r.full, r])).values()];
    if (hits.length > 1) return { many: hits };
    if (hits.length) return { row: hits[0], how: `${name} → ${hits[0].full} (prefixes ${pfx.join(' ')} ignored)` };
  }
  return null;
}
// every signal of assertion a in scope S of viewer v -> {ok, map: {name: row}, notes, missing, errors}
function resolve(v, a, S) {
  const I = scopeInfo(v.M), pfx = v.sortIgnore || [], map = {}, notes = [], missing = [], errors = [];
  a.signals.forEach((s, i) => {
    let hit = lookup(I, S, s.name, pfx);
    for (let up = S; !hit && i === 0 && up && up !== I.root; ) {   // the clock: also the nearest one of that name above
      up = parent(up);
      hit = lookup(I, up, s.name, pfx);
      if (hit) hit.how = `${s.name} → ${hit.row.full} (the clock, above the scope)`;
    }
    if (!hit) { missing.push(s.name); return; }
    if (hit.many) { errors.push(`${s.name} (ambiguous: ${hit.many.map(r => r.full).join(' or ')})`); return; }
    map[s.name] = hit.row;
    if (hit.how) notes.push(hit.how);
    const w = rowWidth(hit.row);
    if (hit.row.kind === 'real' || hit.row.kind === 'string') errors.push(`${s.name}: ${hit.row.full} is a ${hit.row.kind}: an assertion reads bits`);
    if (s.width && w && s.width > w && !rowRange(hit.row)) errors.push(`${s.name}: a select needs ${s.width} bits, ${hit.row.full} has ${w}`);
  });
  return { ok: !missing.length && !errors.length, map, notes, missing, errors };
}
// the scopes of viewer v in which every signal of a resolves
const candidates = (v, a) => scopeInfo(v.M).scopes.filter(S => resolve(v, a, S).ok);
Object.assign(SVA, { scopeInfo, resolve, candidates });

/* ---------------- bindings: assertion + scope of a viewer, their results ---------------- */
const SOURCES = () => active().map(f => f.source);
const bkey = b => b.assert + '@' + b.scope;
// The page's bindings of a WaveJSON (its "sva.bind"), each "results.cycles" an array: mkhtml.py keeps the sampled times once
// per clock in "sva.cycles" and names them in "results.cycles" (tools/svabuild.py intern_cycles); an array there is read as
// it is (older pages). A name that is not in the table: the binding's error, not empty times. Once per WaveJSON.
const PAGEB = new WeakMap();
function pageBinds(M) {
  const x = M.src.sva;
  if (!x || !Array.isArray(x.bind)) return [];
  if (PAGEB.has(x)) return PAGEB.get(x);
  const T = (x.cycles && typeof x.cycles === 'object') ? x.cycles : {};
  const out = x.bind.map(b => {
    const r = b.results;
    if (!r || typeof r.cycles !== 'string') return b;
    if (!Array.isArray(T[r.cycles])) return { ...b, results: null, error: `no cycles table "${r.cycles}" in the page` };
    return { ...b, results: { ...r, cycles: T[r.cycles] } };
  });
  PAGEB.set(x, out);
  return out;
}
SVA.pageBinds = pageBinds;
// the values a checker's parameters take in the instance at scope (review 2026-11-22 B-34, as sva eval reads the dump's):
// the rows right under it that hold one known value of 32 bits or fewer, by their names; the engine gives them to a
// `parameter` of that name only (a localparam, a signal: no)
function scopeParams(v, scope) {
  const out = {}; if (!scope || !v.M) return out;
  for (const r of v.M.rows) {
    const p = r.type === 'sig' && !r.of && !r.field && r.path;
    if (!p || p.slice(0, p.lastIndexOf('.')) !== scope || !r.tr || r.tr.length !== 1 || r.kind || (rowWidth(r) || 1) > 32) continue;
    const x = rowValue(r, r.tr[0]);
    const n = typeof x === 'number' ? x : /^h[0-9a-f]+$/i.test(x) ? parseInt(x.slice(1), 16) : /^[01]+$/.test(x) ? parseInt(x, 2) : NaN;
    if (Number.isFinite(n)) out[p.slice(p.lastIndexOf('.') + 1)] = n;
  }
  return out;
}
// The bindings of one scope in one evaluation: one request per clock with all their assertions (the files are parsed
// once: the engine keeps the last unit). Each binding gets the results document of its assertion; progress(i, n) after
// each request. -> 'page' | 'worker'
async function evaluateScope(v, bs, progress) {
  const asserts = bs.map(b => LIB.byLabel.get(b.assert).a), rows = Object.assign({}, ...bs.map(b => b.res.map));
  // a large dump read as it is needed: the signals they read first, whole; one too busy for that (held in part, over
  // lazyWhole): by the CLI over the dump (VS Code: sva eval on its FST), else refused, the error says it
  const why = 'an assertion (sva eval --waves DUMP gives the same verdicts)';
  if (v.lazy && v.opts.evalSva && v.need) { await v.need(Object.values(rows)); if (tooBusy(v, Object.values(rows))) return evaluateCli(v, bs, progress); }
  if (v.lazy) await (v.needWhole ? v.needWhole(Object.values(rows), why) : v.need(Object.values(rows)));
  const unit = v.M.timed ? 'ps' : 'cycles';
  // a view of a window: nothing before it is here, so an attempt whose $past / $rose / $stable look back over its first cycles would
  // compare with x (the build, sva eval over the dump, read the values before: review 2026-11-22 B-36): it starts after that
  const meta = v.M.src && v.M.src.meta, back = meta && meta.from_ps > 0 ?
    Math.max(0, ...asserts.flatMap(a => (a.elements || []).flatMap(e => backCalls(e.label || '').map(c => c.back)))) : 0;
  const steps = plan(SOURCES(), asserts, rowSampler(rows), unit, back ? { from: back } : {}, scopeParams(v, bs[0] && bs[0].scope));
  const eng = await SVA.engine(), outs = [];
  let via = 'page';
  for (const [i, p] of steps.entries()) {
    progress(i, steps.length, p);
    const work = (p.edges ? p.edges.length : 0) * p.n;
    let out = null;
    if (useWorker(work)) {
      try { out = await worker().call(p.req); via = 'worker'; } catch (err) { bs.forEach(b => { b.workerError = err.message; }); }
    }
    if (!out) {
      const t = performance.now();
      out = eng.call(p.req);
      calibrate(work, performance.now() - t);
    }
    outs.push(out);
  }
  const doc = assemble(steps, outs, unit);
  const err = (doc.errors || []).map(e => `${e.line}:${e.col}: ${e.msg}`).join('; ');
  for (const b of bs) {
    const o = doc.assertions.find(o => o.name === b.assert);
    if (!o) { b.error = err || 'not evaluated'; continue; }
    const cycles = o.cycles || doc.cycles, clock = o.clock || doc.clock;
    delete o.cycles; delete o.clock;
    o.scope = b.scope; o.signals = Object.fromEntries(Object.entries(b.res.map).map(([n, r]) => [n, r.full]));
    if (back) (o.notes = o.notes || []).push(`the attempts start at cycle ${back} of this view's window: it has no values before it, ` +
      'which $past, $rose, $fell, $stable look back at');
    b.results = { clock: b.res.map[clock] ? b.res.map[clock].full : clock, unit: doc.unit, cycles, assertions: [o] };
    b.error = null; b.via = via; b.cli = null;
  }
  return via;
}
// A large dump's assertions by the CLI (sva eval over the whole dump, opts.evalSva): a row they read changes more than
// lazyWhole times (a 1 GB dump's clock), too many to hold in the page. Its answer: the counts of the whole dump, its
// failures and attempts without verdict listed (at most SVA.cli.failures), not its passes; the cycles' times as runs. The passes of
// the time shown come when it is narrow enough (Panel.winWant: an evaluation of that window)
// SVA.cli: failures, the most failures listed; cycles, the most cycles shown for the passes of a window; passes, the most
// listed of one window (the window asked is narrowed to as many cycles: an attempt starts on each); pause (ms) before a
// window is asked; retry (ms): a window whose evaluation failed is asked again after it (review 2026-11-18 B-16)
SVA.cli = { failures: 20000, cycles: 20000, passes: 50000, pause: 300, retry: 10000 };
// a window of a CLI binding (c.win, c.ask) holds the view tA … tB: inside its time (a cut one: up to its last listed start),
// or the very view it was asked for (a list cut whatever the window: not asked again and again); a failed one a while
const winHas = (w, tA, tB) => !!w && !(w.error && Date.now() - w.at >= SVA.cli.retry) && ((w.a <= tA && w.b >= tB) ||
  (!!w.view && Math.abs(w.view[0] - tA) + Math.abs(w.view[1] - tB) <= 1e-6 * (tB - tA)));
const tooBusy = (v, rows) => rows.some(r0 => { const q = r0.orig || r0, r = q.dupOf || q.of || q;
  return !!(r.sum && r.sum.part && r.sum.part.n > v.S.lazyWhole); });
const cliReq = (v, scope, asserts, more) => Object.assign({ files: active().map(f => ({ name: f.name, source: f.source })), scope: scope || '', asserts,
  ignore: v.sortIgnore || [] }, more);
// the cycles' times of a results JSON written with --cycle-runs ([first, step, count] each) as one array per clock, the
// last few kept (a window's are the same clock's)
const RUNS = new Map(), RUNS_OF = new WeakMap();   // RUNS_OF: such an array -> its runs (the report takes those: summary.rs)
SVA.cliRuns = RUNS;   // (the tests: a window's answer is read without expanding its runs, review 2026-11-13 B-21)
function fromRuns(runs) {
  const k = JSON.stringify(runs);
  if (RUNS.has(k)) return RUNS.get(k);
  const T = [];
  for (const [t, d, n] of runs) for (let j = 0; j < n; j++) T.push(t + j * d);
  if (RUNS.size > 3) RUNS.delete(RUNS.keys().next().value);
  RUNS.set(k, T); RUNS_OF.set(T, runs);
  return T;
}
// a results document for the report: a large dump's cycles as their runs (millions of times: a second to pass to the engine)
const forReport = r => {
  const runs = RUNS_OF.get(r.cycles); if (!runs) return r;
  const out = Object.assign({}, r, { cycle_runs: runs, assertions: r.assertions.map(o => { const x = Object.assign({}, o); delete x.laneList; return x; }) });
  delete out.cycles;
  return out;
};
function cliDoc(text) {
  const doc = JSON.parse(text);
  if (doc.cycle_runs) { doc.cycles = fromRuns(doc.cycle_runs); delete doc.cycle_runs; }
  for (const o of doc.assertions || []) if (o.cycle_runs) { o.cycles = fromRuns(o.cycle_runs); delete o.cycle_runs; }
  return doc;
}
// the per-cycle strip of the attempts listed (the engine's lane, of those only): [cycle, mark] by cycle, the strongest
// mark of a cycle (S start, P pass, C capped, D disabled, F fail)
function laneOf(o) {
  const L = new Map(), cover = o.kind === 'cover', put = (k, ch) => { if (STRIP[ch] > (STRIP[L.get(k)] || 0)) L.set(k, ch); };
  for (const a of o.attempts || []) {
    if (a.result === 'vacuous' || (cover && a.result === 'fail')) continue;
    put(a.start, 'S');
    const e = { pass: 'P', fail: 'F', disabled: 'D', capped: 'C' }[a.result];
    if (e) put(a.end, e);
  }
  return [...L].sort((x, y) => x[0] - y[0]);
}
async function evaluateCli(v, bs, progress) {
  progress(0, 1, { cli: true });
  const doc = cliDoc(await v.opts.evalSva(cliReq(v, bs[0].scope, [...new Set(bs.map(b => b.assert))], { passes: false, max: SVA.cli.failures })));
  for (const b of bs) {
    const o = doc.assertions.find(o => o.name === b.assert);
    if (!o) { b.error = 'not evaluated by sva eval'; continue; }
    if (o.missing && o.missing.length) { b.error = `sva eval: not in the dump: ${o.missing.join(', ')}`; continue; }
    const cycles = o.cycles || doc.cycles, clock = o.clock || doc.clock;
    delete o.cycles; delete o.clock;
    // the CLI resolved the names itself (--resolve scope, the prefixes): another variable than the page's is said
    const other = Object.entries(b.res.map).filter(([n, r]) => o.signals && o.signals[n] && o.signals[n] !== r.full);
    o.notes = (o.notes || []).concat(other.map(([n, r]) => `sva eval read ${n} as ${o.signals[n]}, not ${r.full}`));
    o.scope = b.scope; o.signals = Object.fromEntries(Object.entries(b.res.map).map(([n, r]) => [n, r.full]));
    if (o.file) o.file = o.file.replace(/^.*[\\/]/, '');   // its name, as the page's evaluation says it (the CLI's: a copy in a temporary directory)
    o.laneList = laneOf(o);
    b.results = { clock, unit: doc.unit, cycles, assertions: [o] };
    b.error = null; b.via = 'cli'; b.cli = { o, win: null, ask: null, t: 0 };
  }
  return 'cli';
}
const outcome = b => b.results && b.results.assertions && b.results.assertions[0];
const RID = new WeakMap(); let ridN = 0;
const resultsId = r => RID.get(r) || (RID.set(r, ++ridN), ridN);
// the counts of a results outcome; with `only` (a binding's filter, null for none) the listed kinds are buttons: a click
// shows only those attempts in the lane and lists them under the line
function counts(o, only) {
  const s = o.stats, btn = only !== undefined;
  const c = (k, text, cls = '') => btn && s[k] && k !== 'vacuous'
    ? (`<button type="button" class="cnum c-${k}${cls}${only === k ? ' on' : ''}" data-sv="only" data-k="${k}" aria-pressed="${only === k}" ` +
        `title="${only === k ? 'Show every attempt again' : `Only the ${k} attempts: in the lane and listed here`}">${text}</button>`)
    : `<span class="c-${k}${cls}">${text}</span>`;
  const n = k => s[k] ? [c(k, `${s[k]} ${k}`)] : [];
  if (o.kind === 'cover') { const m = s.matches ?? s.pass; return `${c('pass', `${m} match${m === 1 ? '' : 'es'}`)} in ${s.attempts} attempts`; }
  return [c('pass', `${s.pass} pass`), c('fail', `${s.fail} fail`, s.fail ? '' : ' zero'), `${s.vacuous} vacuous`, ...n('active'), ...n('disabled'),
    ...n('capped')].join(' · ');
}
const plainCounts = o => counts(o).replace(/<[^>]+>/g, '');

/* ---------------- on the waves: one group of rows per binding (stage 7) ---------------- */
// Under the module of its scope (view.extraRows; the top of the diagram for the view's own scope): "⚑ label · counts",
// the attempts lane (a bar from start to end per attempt, three sub-lanes, the per-cycle strip of `lane` on top), one
// row per step with a numbered circle at every trace point (✕ where an attempt failed), arrows along the trace of the
// selected attempt (of all of them when fewer than 20 are on screen; every one in the static SVG), and the bound signals
// again (svaSignals). `attempts` is the source; times come from the results' own `cycles`, so a build-time result over a
// clock-sampled view draws where the dump has it (a bar that starts before the window is clipped, not dropped).
const COL = { pass: 'sva-pass', fail: 'sva-fail', disabled: 'sva-disabled', active: 'sva-active', capped: 'sva-capped', vacuous: 'muted' };
const RANK = { vacuous: 0, pass: 1, active: 2, capped: 3, disabled: 4, fail: 5 };
const STRIP = { S: 1, P: 2, C: 3, D: 4, F: 5 }, STRIP_COL = [null, 'muted', 'sva-pass', 'sva-capped', 'sva-disabled', 'sva-fail'];
const MANY = 20;   // arrows of every attempt on screen below this many
const globRx = U.glob;
/* ---------------- finding assertions: the panel's ⌕, svaShow, the command sva ---------------- */
// A query: terms apart by blanks, every one holds; a term's alternatives apart by commas, one of them holds; ! before a
// term: it does not. @x a signal of it (its name as its source writes it, or the full path it was bound to), in:x the
// instance it is bound to, is:x its state, any other term its label (or label@instance). * and ? mask the whole text, a
// term without them is a part of it; any case. A term not understood (is:what, a bare @) is said and filters nothing
const QUERY_IS = ['fail', 'pass', 'vacuous', 'cover', 'assert', 'assume', 'unbound', 'error', 'capped', 'running'];
const QUERY_RES = new Set(['fail', 'pass', 'vacuous', 'capped']);   // what only results say ("still evaluating" until they are there)
const QUERY_WHAT = { name: 'a name after !', sig: 'a signal after @', in: 'an instance after in:', is: `one of ${QUERY_IS.join(' ')} after is:` };
const qPat = s => {
  const low = s.toLowerCase(); if (!/[*?]/.test(s)) return x => String(x).toLowerCase().includes(low);
  const rx = new RegExp('^' + [...low].map(c => (c === '*' ? '.*' : c === '?' ? '.' : c.replace(/[.+^${}()|[\]\\]/g, '\\$&'))).join('') + '$', 'i');
  return x => rx.test(String(x));
};
function svaQuery(text) {   // -> {text, terms: [{neg, kind: name | sig | in | is, alts, text}], errors, needs: whether a term needs results}
  const q = String(text == null ? '' : text).trim(), terms = [], errors = [];
  for (const raw of q ? q.split(/\s+/) : []) {
    const neg = raw[0] === '!', m = /^(@|in:|is:)?([\s\S]*)$/i.exec(neg ? raw.slice(1) : raw);
    const kind = { '@': 'sig', 'in:': 'in', 'is:': 'is' }[(m[1] || '').toLowerCase()] || 'name', alts = m[2].split(',').filter(Boolean);
    if (!alts.length) { errors.push(`"${raw}": ${QUERY_WHAT[kind]}`); continue; }
    if (kind !== 'is') { terms.push({ neg, kind, alts: alts.map(qPat), text: raw }); continue; }
    const w = alts.map(x => x.toLowerCase()), bad = w.filter(x => !QUERY_IS.includes(x));
    if (bad.length) errors.push(`"${raw}": ${bad.join(', ')} is no state (${QUERY_IS.join(' ')})`); else terms.push({ neg, kind, alts: w, text: raw });
  }
  return { text: q, terms, errors, needs: terms.some(t => t.kind === 'is' && t.alts.some(w => QUERY_RES.has(w))) };
}
// the states of a binding b of assertion a (b null: a bound nowhere): its kind, unbound, running, error, and once its
// results are there fail (an assertion that failed), pass (no failure and a pass; a cover: a match), vacuous (neither), capped
function queryIs(a, b) {
  const s = new Set([(a && a.kind) || 'assert']); if (!b) { s.add('unbound'); return s; }
  if (b.running) s.add('running');
  if (b.error || b.state === 'cannot' || b.state === 'unknown') s.add('error');
  const o = outcome(b), st = (o && o.stats) || {}, cover = o && o.kind === 'cover', hit = cover ? st.matches ?? st.pass : st.pass;
  if (o && cover) s.add('cover');
  if (o) s.add(!cover && st.fail > 0 ? 'fail' : hit > 0 ? 'pass' : 'vacuous');
  if (st.capped > 0) s.add('capped');
  return s;
}
// what a query reads of a binding (or of an assertion bound nowhere): its label, instance, the signals by their names in its
// source and in its results, their full paths (the rows they were bound to, map: name -> row; the results' paths)
function queryItem(a, b, map) {
  const o = b && outcome(b), rs = Object.values(map || (b && b.res && b.res.map) || {}), os = (o && o.signals) || {};
  return { label: a ? a.label : b.assert, scope: b ? b.scope || '' : null, sigs: [...(a ? a.signals.map(s => s.name) : []), ...Object.keys(os)],
    fulls: [...rs.flatMap(r => [r.full, ...(r.src ? [r.src.path, r.src.abs] : [])].filter(Boolean)), ...Object.values(os)], is: queryIs(a, b) };
}
function queryMatch(Q, it) {
  return Q.terms.every(t => t.neg !== (t.kind === 'is' ? t.alts.some(w => it.is.has(w)) : t.alts.some(p => (t.kind === 'name' ?
    [it.label, ...(it.scope ? [`${it.label}@${it.scope}`] : [])] : t.kind === 'sig' ? [...it.sigs, ...it.fulls] : it.scope == null ? [] :
      [it.scope || '(top)']).some(p))));
}
// svaShow: labels and * patterns (a list, or a text with commas) as before; a text with a query's terms (@, in:, is:, !, two
// words) a query -> null (every one drawn) | item -> drawn
const QUERY_LIKE = /(^|[\s,])(!|@|in:|is:)|[^\s,]\s+[^\s,]/i;
function showOf(S) {
  const x = S.svaShow; if (x == null) return null;
  if (!Array.isArray(x) && QUERY_LIKE.test(String(x))) { const Q = svaQuery(x); return Q.terms.length ? it => queryMatch(Q, it) : null; }
  const l = (Array.isArray(x) ? x : String(x).split(',')).map(s => String(s).trim()).filter(Boolean).map(globRx);
  return it => l.some(rx => rx.test(it.label));
}
// the live search's {query, mask} of a setting or a state: a text alone is a query; else null
const filterOf = x => (typeof x === 'string' ? { query: x.trim(), mask: false } : x && typeof x === 'object' && !Array.isArray(x) ?
  { query: String(x.query == null ? '' : x.query).trim(), mask: !!x.mask } : null);
// which bindings are drawn: the search's matches while its Mask is on (and it says something), else svaShow -> null (all) | item -> drawn
const drawnOf = (S, f) => { const Q = f && f.mask && svaQuery(f.query); return Q && Q.terms.length ? it => queryMatch(Q, it) : showOf(S); };
SVA.query = { parse: svaQuery, item: queryItem, match: queryMatch, is: queryIs, show: showOf, like: s => QUERY_LIKE.test(String(s)) };   // (the tests)
// the index of the first item with time >= t (lastBefore + 1)
const firstFrom = (n, at, t) => lastBefore(n, at, t) + 1;
// the hit under (x, y) of a lane's bars [a, b, y0, y1, x] / of a step row's circles [x, p]
const barAt = (hits, x, y) => hits.find(([a, b, y0, y1]) => x >= a - 2 && x <= b + 2 && y >= y0 - 1 && y <= y1 + 1);
const dotAt = (hits, x) => hits.filter(([hx]) => Math.abs(hx - x) <= 8).sort((a, b) => Math.abs(a[0] - x) - Math.abs(b[0] - x))[0];
// the failure arrow's label from reason.kind (the note is the tooltip)
function why(a) {
  const k = a.reason && a.reason.kind, n = String(a.note || '').replace(/ at cycle \d+/, '');
  const t = { unknown: n.replace(/ is unknown \(x\)/, ' is x'), strong_end: 'not before the end', not_held: "'not' held", capped: 'thread limit' }[k] || n ||
    k || 'fail';
  return t.length > 42 ? t.slice(0, 40) + '…' : t;
}
const cut = (t, n) => (t.length > n ? t.slice(0, n - 1) + '…' : t);
// a property in parts that wrap as a whole: a part starts at a sequence or property operator (|-> |=> ## #-# #=#
// intersect throughout within and or iff implies until …); an operator alone joins the part after it
const PROP_OP =
  ('\\|->|\\|=>|#-#|#=#|##\\S*|(?:intersect|throughout|within|and|or|iff|implies|s_until_with|until_with|s_until|until|s_eventually|eventually|s_nexttime|nex' +
    'ttime|s_always|always|not|if|else)\\b');
const PROP_AT = new RegExp(` (?=(?:${PROP_OP}))`), PROP_ONLY = new RegExp(`^(?:${PROP_OP})$`);
function propParts(text) {
  const out = [];
  for (const p of String(text).split(PROP_AT)) {
    const L = out[out.length - 1];
    if (L != null && PROP_ONLY.test(L)) out[out.length - 1] = L + ' ' + p; else out.push(p);
  }
  return out;
}
SVA.propParts = propParts;
// the names of the assertion (a Set) that a step's label reads, in the order they come: strings, based literals and
// system functions are no names; `a.b` is a.b or else a
// The sampled-value functions of a step's boolean that read an earlier cycle (LANGUAGE.md): $past(e[, n]) reads e n
// cycles back, $stable $changed $rose $fell compare e with the cycle before. -> [{fn, arg, back, text}] in source order;
// back: how far its signals are read, the calls inside it added ($rose($past(a)): a 2 back for $rose, 1 for $past). A
// $past with a gating expression or its own clock (its cycles are not this clock's), a count that is no number: left out
const PAST_LANE = 'sva-past:', PAST_IDS = new WeakMap();   // the id of a row's line of its own (a copy has the full name of its signal)
const pastLane = r => { if (!PAST_IDS.has(r)) PAST_IDS.set(r, PAST_LANE + G.WaveLens.rowId()); return PAST_IDS.get(r); };
const BACK_FNS = /\$(past|stable|changed|rose|fell)\s*\(/g;
const constInt = t => { const m = /^(?:(\d+)|\d*'[sS]?([dDhHbBoO])\s*([0-9a-fA-F_]+))$/.exec(String(t).trim()); if (!m) return null;
  if (m[1] != null) return +m[1]; const v = parseInt(m[3].replace(/_/g, ''), { d: 10, h: 16, b: 2, o: 8 }[m[2].toLowerCase()]);
  return Number.isFinite(v) ? v : null; };
function backCalls(label) {
  const src = String(label || ''), calls = [];
  for (const m of src.matchAll(BACK_FNS)) {
    const args = []; let d = 0, i = m.index + m[0].length, from = i;
    for (; i < src.length; i++) {
      const c = src[i];
      if ('([{'.includes(c)) d++; else if (')]}'.includes(c)) { if (!d) break; d--; } else if (c === ',' && !d) { args.push(src.slice(from, i)); from = i + 1; }
    }
    args.push(src.slice(from, i));
    const fn = m[1].toLowerCase(), n = fn === 'past' && args[1] != null && args[1].trim() ? constInt(args[1]) : 1;
    calls.push({ fn, arg: args[0].trim(), s: m.index, e: i, n, ok: n != null && n > 0 && (fn !== 'past' || args.length <= 2) });
  }
  for (const c of [...calls].sort((a, b) => (a.e - a.s) - (b.e - b.s))) {   // the inner ones first
    const inner = calls.filter(o => o !== c && o.s > c.s && o.e < c.e);
    c.back = inner.some(o => !o.ok) ? null : (c.n || 0) + Math.max(0, ...inner.map(o => o.back));
  }
  return calls.filter(c => c.ok && c.back != null).map(c => ({ fn: c.fn, arg: c.arg, back: c.back,
    text: c.fn === 'past' ? `$past${c.back > 1 ? ' ' + c.back : ''}` : '$' + c.fn + (c.back > 1 ? ' ' + c.back : '') }));
}
function stepSignals(label, names) {
  const out = [], src = label.replace(/"(?:[^"\\]|\\.)*"/g, ' ').replace(/\d*'[sS]?[bodhBODH]\s*[\w?]+/g, ' ');
  for (const w of src.matchAll(/\$?[A-Za-z_][\w$]*(?:\.[A-Za-z_][\w$]*)*/g)) {
    let t = w[0]; if (t[0] === '$') continue;
    while (t && !names.has(t)) { const i = t.lastIndexOf('.'); t = i < 0 ? '' : t.slice(0, i); }
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}
SVA.stepSignals = stepSignals;
// the attempt a figure without a selection (the static SVG) shows on the signals: the first failure, else the first one
const focusOf = o => { const as = o.attempts || [], f = o.kind !== 'cover' ? as.findIndex(a => a.result === 'fail') : -1;
  return f >= 0 ? f : as.length ? 0 : -1; };
// the end flag of an attempt: did it end, and how
const END = { pass: '✓ pass', fail: '✕ fail', active: '… not ended', disabled: '⊘ disabled', capped: '… capped' };
// one results document -> what the rows draw: attempts with their times and sub-lane, trace points per step
function shape(res, only) {
  const o = res.assertions[0], T = o.cycles || res.cycles || [], at = c => T[Math.min(Math.max(c, 0), T.length - 1)];
  const steps = o.steps || [], num = new Map(steps.map((s, k) => [s.id, k]));
  let lastCons = steps.length - 1;
  while (lastCons > 0 && steps[lastCons].role !== 'cons' && steps[lastCons].role !== 'seq') lastCons--;
  const atts = (o.attempts || []).map((a, i) => ({ a, i, r: a.result, t0: at(a.start), t1: at(Math.max(a.end, a.failed_at ?? a.end)), pts: [] })).filter(x =>
    !only || x.r === only);
  const lanes = [[], []], rest = [], ends = [-1, -1];
  const pts = steps.map(() => []);
  for (const x of atts) {
    const k = x.a.start > ends[0] ? 0 : x.a.start > ends[1] ? 1 : 2;
    if (k < 2) { ends[k] = Math.max(x.a.end, x.a.failed_at ?? x.a.end); lanes[k].push(x); } else rest.push(x);
    (x.a.trace || []).forEach(([id, c, v], j) => {   // a truncated trace keeps steps 0–15 and the last 47: the cut is before 16
      const s = num.get(id); if (s == null) return;
      const p = { t: at(c), c, s, x, v, cut: x.a.truncated && j === 16 }; pts[s].push(p); x.pts.push(p);
    });
    if (x.r === 'fail') {
      const s = num.has(x.a.reason && x.a.reason.step) ? num.get(x.a.reason.step) : Math.max(lastCons, 0), c = x.a.failed_at ?? x.a.end;
      if (steps.length) { x.fail = { t: at(c), c, s, x, fail: true }; pts[s].push(x.fail); }
      x.tf = at(c); x.tok = Math.min(x.pts.length ? x.pts[x.pts.length - 1].t : x.t0, x.tf);   // the last good step: red from there
    }
  }
  // the third sub-lane: the rest, merged where they overlap (a count on the bar)
  const third = [];
  for (const x of rest) {
    const L = third[third.length - 1];
    if (L && x.t0 <= L.t1) { L.t1 = Math.max(L.t1, x.t1); L.n++; if (RANK[x.r] > RANK[L.r]) { L.r = x.r; L.x = x; } }
    else third.push({ t0: x.t0, t1: x.t1, n: 1, r: x.r, x });
  }
  pts.forEach(p => p.sort((a, b) => a.t - b.t));
  let mt1 = -Infinity;
  for (const x of atts) x.mt1 = mt1 = Math.max(mt1, x.t1);   // the latest end so far: how far back an attempt can still cover t
  const one = x => ({ t0: x.t0, t1: x.t1, n: 1, r: x.r, x });
  return { o, T, steps, atts, lanes: [lanes[0].map(one), lanes[1].map(one), third], pts };
}
function hatch(P, x0, y0, w, h, col) {
  P.clip(x0, y0, w, h, () => { const d = []; for (let x = x0 - h; x < x0 + w; x += 4) d.push(['M', x, y0 + h], ['L', x + h, y0]);
    P.path(d, { stroke: col, w: 1, alpha: 0.9 }); });
}
// one attempt with room: a bracket from its start to its end (ticks at both ends; an active or capped one stays open),
// over a light band; a failure green up to its last matched step, red from there to where it failed -> the split x
function bracket(P, x, a, b, y, h, X, cell) {
  const r = x.r, c = COL[r], th = Math.max(2, Math.min(3, Math.round(h / 3))), open = r === 'active' || r === 'capped';
  let split = null;
  if (r === 'fail') {
    split = x.tok < x.tf ? X(x.tok) : X(x.tf) - cell / 2;   // the failing cycle at least: half a cycle before its edge
    split = Math.min(Math.max(split, a), b);
  }
  const seg = (u, v, col) => { if (v - u > 0) { P.rect(u, y, v - u, h, col, 0.14); P.rect(u, y, v - u, th, col, open ? 0.6 : 0.95); } };
  if (split == null) seg(a, b, c); else { seg(a, split, 'sva-pass'); seg(split, b, 'sva-fail'); }
  if (open && b - a >= 6) hatch(P, a, y + th, b - a, h - th, c);
  P.rect(a, y, 2, h, split != null && split <= a ? 'sva-fail' : split != null ? 'sva-pass' : c, 0.95);   // where it starts
  if (!open) P.rect(b - 2, y, 2, h, c, 0.95);   // where it ends: an open one has no end
  return split;
}
function bar(P, r, a, b, y, h) {
  const w = b - a, c = COL[r];
  if (r === 'active' || r === 'capped') { P.rect(a, y, w, h, c, 0.25); if (w >= 6) hatch(P, a, y, w, h, c); else P.rect(a, y, w, h, c, 0.6); }
  else P.rect(a, y, w, h, c, r === 'disabled' ? 0.7 : 0.9);
}
const circlePath = (x, y, r) => G.WaveLens.util.circle(x, y, r);
function dot(P, x, y, p, small, sel) {
  const c = p.fail ? 'sva-fail' : COL[p.x.r];
  if (small) { P.path(circlePath(x, y, p.fail ? 4 : 3), { fill: c }); return; }
  P.path(circlePath(x, y, 7), { fill: c, stroke: sel ? 'hl8' : 'panel', w: sel ? 2 : 1.2 });
  if (p.fail) P.path([['M', x - 3, y - 3], ['L', x + 3, y + 3], ['M', x + 3, y - 3], ['L', x - 3, y + 3]], { stroke: 'panel', w: 1.8 });
  else P.text(x, y + 0.5, String(p.s + 1), { anchor: 'middle', size: 9, weight: 700, fill: 'panel' });
}
// the rows of one binding. st: kept between calls (same row objects while the results stay); opt: {S, label, scope,
// copies: [rows], map: {name: row} of the bound signals, sel() -> attempt index | -1, pick(i), focus: the attempt the
// static SVG shows on the signals, view (null: static SVG), base: {anc, depth} of the place}
function assertionRows(st, res, opt) {
  const S = opt.S, rh = S.rowHeight || 26, svg = !opt.view;
  if (st.res !== res || st.only !== opt.only) { st.res = res; st.only = opt.only; st.m = shape(res, opt.only); st.rows = null; }
  const m = st.m, o = m.o, { anc, depth } = opt.base;
  if (!st.gid) st.gid = G.WaveLens.rowId();
  const s = o.stats || {}, cover = o.kind === 'cover';
  const sc = opt.scope || '(top)', fails = !cover && s.fail > 0, full = opt.scope ? `${opt.label}@${opt.scope}` : opt.label;
  const g = st.g || (st.g = { type: 'group', id: st.gid });
  Object.assign(g, { name: `⚑ ${opt.label} · ${plainCounts(o).replace(/ in \d+ attempts$/, '').replace(/ · \d+ vacuous/, '')}`, full, path: full, anc, depth,
    title: `${opt.label} bound to ${sc}: ${o.text || ''}`, stroke: fails ? 'var(--sva-fail)' : 'var(--accent)', cls: 'sva-g' + (fails ? ' fails' : ''),
      sva: opt.label,
    legend: [{ text: cut(`⚑ ${opt.label} @ ${sc}: ${o.text || ''}`, 110), bold: true },
      ...m.steps.map((x, k) => ({ n: k + 1, text: `${x.label}  (${x.role})`, color: 'muted' }))] });
  const kid = { anc: anc.concat(st.gid), depth: depth + 1 };
  const isSel = x => !svg && opt.sel() === x.i;
  const tip = (x, view, note = true) => {
    const a = x.a, fa = a.failed_at != null && a.failed_at !== a.end ? `, failed at ${view.when(m.T[Math.min(a.failed_at, m.T.length - 1)])}` : '';
    return (`attempt ${x.i + 1}: ${x.r}, ${view.when(x.t0)}${a.start === a.end ? '' : ` → ${view.when(m.T[Math.min(a.end, m.T.length - 1)])}`}${fa} ` +
        `(cycle${a.start === a.end ? ' ' + a.start : `s ${a.start}–${a.end}`})${a.truncated ? ', trace cut' : ''}${a.note && note ? ' — ' + a.note : ''}`);
  };
  // attempts lane
  const lane = st.lane || (st.lane = { type: 'sig' });
  Object.assign(lane, kid, { name: opt.only ? `attempts: ${opt.only}` : 'attempts', full: `${g.full}/attempts`, cls: 'sva-lane', height: Math.max(44, rh + 18),
    hits: [], drawn: 0,
    draw(P, { y, h, X, tA, tB, xL, xR }) {
      const hits = this.hits = [], W = Math.ceil(xR - xL) + 2, cx = x => Math.min(Math.max(x, xL - 4), xR + 4);
      if (opt.want) opt.want(tA, tB);   // evaluated by the CLI (a large dump): the passes of this window asked
      if (o.lane || o.laneList) {   // the per-cycle strip: the strongest event per pixel, failures at least 2 px wide
        const col = new Uint8Array(W), lane = o.lane, T = m.T, L = o.laneList;
        // one cycle wide, centred on its edge; the CLI's: the cycles it marks only (a large dump: millions of cycles)
        const one = (k, ch) => {
          const r = STRIP[ch]; if (!r) return;
          const xe = X(T[k]) - xL, half = (k + 1 < T.length ? X(T[k + 1]) - xL - xe : k > 0 ? xe - X(T[k - 1]) + xL : 2) / 2, x0 = xe - half, x1 = xe + half;
          const c0 = Math.max(0, Math.floor(x0)), c1 = Math.min(W, Math.max(c0 + (r === 5 ? 2 : 1), Math.ceil(x1)));
          for (let c = c0; c < c1; c++) if (col[c] < r) col[c] = r;
        };
        if (L) { for (let i = Math.max(0, firstFrom(L.length, j => T[L[j][0]], tA) - 1); i < L.length && (i === 0 || T[L[i - 1][0]] <= tB); i++)
          one(L[i][0], L[i][1]); }
        else for (let k = Math.max(0, firstFrom(T.length, i => T[i], tA) - 1); k < T.length && (k === 0 || T[k - 1] <= tB); k++) one(k, lane[k]);
        for (let c = 0; c < W;) { const r = col[c]; let e = c + 1; while (e < W && col[e] === r) e++;
          if (r) P.rect(xL + c, y + 2, e - c, 3, STRIP_COL[r], r === 1 ? 0.5 : 0.95); c = e; }
      }
      const lh = Math.floor((h - 9) / 3), cell = m.T.length > 1 ? (X(m.T[m.T.length - 1]) - X(m.T[0])) / (m.T.length - 1) : 8;
      const pad = Math.min(Math.max(cell / 2 - 2, 2), 16);   // a bar covers its first and last cycle (a gap to the next one)
      const marks = this.marks = [];   // what was drawn: [result, a, b, split | null, bracket] (tests)
      let drawn = 0;
      m.lanes.forEach((items, k) => {
        const by = y + 7 + k * lh, bh = lh - 1;
        let run = null;
        const flush = () => {
          if (!run) return;
          const one = run.n === 1 && run.b - run.a >= 6;   // one attempt with room: a bracket; crowded ones: a bar
          marks.push([run.r, run.a, run.b, one ? bracket(P, run.x, run.a, run.b, by, bh, X, cell) : (bar(P, run.r, run.a, run.b, by, bh), null), one]);
          if (run.sel) P.path([['M', run.a - 1, by - 1], ['L', run.b + 1, by - 1], ['L', run.b + 1, by + bh + 1], ['L', run.a - 1, by + bh + 1], ['Z']],
            { stroke: 'hl8', w: 1.5 });
          if (run.n > 1 && k === 2 && run.b - run.a > 16) P.text((run.a + run.b) / 2, by + bh / 2, '×' + run.n,
            { anchor: 'middle', size: 8.5, weight: 700, fill: 'panel' });
          hits.push([run.a, run.b, by - y, by - y + bh, run.x]); drawn += run.n; run = null;
        };
        for (let i = firstFrom(items.length, j => items[j].t1, tA); i < items.length && items[i].t0 <= tB; i++) {
          const it = items[i];
          const a = cx(X(it.t0) - pad), b = cx(X(it.t1) + pad);
          if (run && a <= run.b + 0.5) { run.b = Math.max(run.b, b); run.n += it.n;
            if (RANK[it.r] > RANK[run.r]) { run.r = it.r; run.x = it.x; } run.sel = run.sel || isSel(it.x); continue; }
          flush(); run = { a, b, n: it.n, r: it.r, x: it.x, sel: isSel(it.x) };
        }
        flush();
      });
      this.drawn = drawn;
    },
    click(x, y) { const h = barAt(this.hits, x, y); if (!h) return false; opt.pick(h[4].i); return true; },
    tip(x, y, view) { const h = barAt(this.hits, x, y); return h ? tip(h[4], view) : ''; },
    value(t) {   // the attempts at the cursor: the strongest result (and how many more)
      let best = null, n = 0;
      for (let i = lastBefore(m.atts.length, j => m.atts[j].t0, t + G.WaveLens.util.timeEps(t)); i >= 0 && m.atts[i].mt1 >= t; i--) { const x = m.atts[i];
        if (x.t1 >= t) { n++; if (!best || RANK[x.r] > RANK[best.r]) best = x; } }
      return best ? best.r + (n > 1 ? ` +${n - 1}` : '') : '';
    } });
  // step rows
  st.steps = st.steps || [];
  const steps = m.steps.map((stp, k) => {
    const r = st.steps[k] || (st.steps[k] = { type: 'sig' });
    return Object.assign(r, kid, { name: `${k + 1}. ${cut(stp.label, 40)}`, full: `${g.full}/${stp.id}`, cls: 'sva-step', hits: [], role: stp.role,
      draw(P, { y, h, X, tA, tB, xL }) {
        const ps = m.pts[k], ym = y + h / 2, hits = this.hits = [];
        let i = Math.max(0, firstFrom(ps.length, j => ps[j].t, tA) - 1), last = -1e9;
        for (; i < ps.length && ps[i].t <= tB; i++) {
          const p = ps[i], x = X(p.t);
          p.sm = true;   // small unless drawn with room: the overlay draws it the same way
          if (x < xL - 8) continue;
          if (!p.fail && x - last < 2) continue;
          const room = x - last >= 14 && (i + 1 >= ps.length || X(ps[i + 1].t) - x >= 14);   // dense here: a dot without its number
          p.sm = !room; last = x; dot(P, x, ym, p, !room, isSel(p.x)); hits.push([x, p]);
        }
      },
      click(x) { const h = dotAt(this.hits, x); if (!h) return false; opt.pick(h[1].x.i); return true; },
      tip(px, y, view) {
        const h = dotAt(this.hits, px); if (!h) return '';
        const p = h[1], v = p.v != null ? ` = ${typeof p.v === 'number' ? '0x' + p.v.toString(16) : p.v}` : '';
        return p.fail ? `${stp.label}: ${p.x.a.note || why(p.x.a)} — ${tip(p.x, view, false)}` :
          `step ${k + 1} ${stp.label} at cycle ${p.c}${v}${backs[k].map(c => ` · ${c.text}(${c.arg}): cycle ${p.c - c.back}`).join('')}` +
            ` — ${tip(p.x, view)}`;
      },
      value: () => '' });
  });
  // the bound signals again, under the steps (they show the same transitions)
  st.cp = st.cp || new Map();
  const copies = opt.copies.map(src => {
    const r = st.cp.get(src) || { type: 'sig', same: true };
    st.cp.set(src, r);
    return Object.assign(r, kid, { name: src.name, full: src.full, tr: src.tr, gaps: src.gaps, width: src.width, enum: src.enum, radix: src.radix,
      style: src.style,
      stroke: src.stroke, fill: src.fill, tv: src.tv, end: src.end, src: src.src, cls: 'sva-copy', of: src });
  });
  // the rows each step reads, by name in its label: the bound signals (src) and their copies in the group (cp)
  const map = opt.map || {}, names = new Set(Object.keys(map)), cpOf = new Map(copies.map(c => [c.of, c]));
  const reads = m.steps.map(stp => { const rs = stepSignals(stp.label, names).map(n => map[n]);
    return { src: rs, cp: rs.map(r => cpOf.get(r)).filter(Boolean) }; });
  const marked = [...new Set(reads.flatMap(x => x.src))];
  // what each step reads from earlier cycles ($past, $stable …), with the rows of their signals: marked on the focused attempt
  const backs = m.steps.map(stp => backCalls(stp.label).map(c => { const rs = stepSignals(c.arg, names).map(n => map[n]);
    return Object.assign(c, { src: rs, cp: rs.map(r => cpOf.get(r)).filter(Boolean) }); }));
  // the rows over which attempt i names what it reads from earlier cycles: a line of a lane of their own (view.extraLanes)
  st.lanesOf = i => {
    const x = i >= 0 ? m.atts.find(a => a.i === i) : null, out = new Set(); if (!x) return [];
    for (const p of x.fail ? x.pts.concat(x.fail) : x.pts) {
      for (const c of backs[p.s] || []) { out.add(steps[p.s]); for (const r of c.src.concat(c.cp)) if (r) out.add(r); }
    }
    return [...out].map(r => ({ row: r, lane: pastLane(r) }));
  };
  // arrows along the traces: every attempt on screen when there are few (the static SVG: all), the selected one in front;
  // the selected attempt (the static SVG: focusOf) also on the signals its steps read, its start and end as dashed lines
  // across the rows with flags in the group's band: ▶ start, and how it ended (✓ pass, ✕ fail, … not ended)
  st.overlay = g.overlay = (P, { pos, X, tA, tB, xL, xR, yA, yB }) => {
    const ym = r => { const q = pos.get(r); return q ? q.y + q.h / 2 : null; };
    const seen = r => { const q = pos.get(r); return !!q && q.y + q.h > yA && q.y < yB; };
    if (ym(steps[0] || lane) == null) return;
    const sel = svg ? -1 : opt.sel(), fi = svg ? opt.focus ?? -1 : sel, fx = fi >= 0 ? m.atts.find(x => x.i === fi) : null;
    const near = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.5, labels = [], drawn = g.arrows = [], flow = g.flow = [];   // what was drawn (tests)
    if (fx) {   // start and end: under everything else
      const xs = X(fx.t0), xe = X(fx.t1), vl = (x, c) => { if (x >= xL - 2 && x <= xR + 2) P.path([['M', x, yA], ['L', x, yB]],
        { stroke: c, w: 1, dash: [4, 3] }); };
      vl(xs, 'hl8'); if (xe - xs >= 1) vl(xe, COL[fx.r]);
      const q = pos.get(g);
      if (q) {
        const yf = q.y + q.h / 2, flag = (x, text, col, anchor) => {
          const tw = P.measure(text, { size: 10 }), bx = anchor === 'end' ? x - tw - 6 : x;
          P.rect(bx, yf - 6.5, tw + 6, 13, 'panel'); P.path([['M', bx, yf - 6.5], ['L', bx + tw + 6, yf - 6.5], ['L', bx + tw + 6, yf + 6.5],
            ['L', bx, yf + 6.5], ['Z']], { stroke: col, w: 1 });
          P.text(anchor === 'end' ? x - 3 : x + 3, yf + 0.5, text, { anchor, size: 10, weight: 600, fill: col });
          flow.push({ flag: text });
        };
        const end = END[fx.r] || fx.r, ws = P.measure('▶ start', { size: 10 }) + 6, we = P.measure(end, { size: 10 }) + 6;
        if (xe - xs < 2) flag(xs + 2, `▶ ${end}`, COL[fx.r], 'start');
        else if (xe - xs >= ws + we + 8) { flag(xs + 2, '▶ start', 'hl8', 'start'); flag(xe - 2, end, COL[fx.r], 'end'); }
        else { flag(xs - 2, '▶ start', 'hl8', 'end'); flag(xe + 2, end, COL[fx.r], 'start'); }
      }
    }
    const stepsOn = [lane, ...steps].some(seen), on = [];
    if (stepsOn) for (const x of m.atts) { if (x.t0 > tB) break; if (x.t1 >= tA && x.pts.length + (x.fail ? 1 : 0) > 1) on.push(x); }
    const list = svg || on.length < MANY ? on.filter(x => x.i !== sel) : [];
    const s = stepsOn && m.atts.find(x => x.i === sel); if (s && s.pts.length + (s.fail ? 1 : 0) > 1) list.push(s);
    const arrow = (A, B, col, w, dash, label, front) => {
      const g = G.WaveLens.paint.edgeGeom({ shape: A[1] === B[1] ? '-' : '-|-' }, A[0], A[1], B[0], B[1]);
      P.path(g.d, { stroke: col, w, dash }); drawn.push({ col, label, front: !!front });
      const f = near(g.e, B) ? A : g.e, L = Math.hypot(B[0] - f[0], B[1] - f[1]) || 1, tipP = [B[0] - 8 * (B[0] - f[0]) / L, B[1] - 8 * (B[1] - f[1]) / L];
      if (L > 9) G.WaveLens.paint.arrowHead(P, tipP[0], tipP[1], f[0], f[1], col);
      if (label) labels.push({ m: g.m, label, col, front });
    };
    for (const x of list) {
      const front = x.i === sel, col = front ? 'hl8' : svg ? 'acc' : 'muted', w = front ? 1.6 : 1;
      const at = p => { const y = ym(steps[p.s]); return y == null ? null : [X(p.t), y]; };
      for (let k = 1; k < x.pts.length; k++) {
        const A = at(x.pts[k - 1]), B = at(x.pts[k]); if (!A || !B || near(A, B)) continue;
        const dc = x.pts[k].c - x.pts[k - 1].c;
        if (x.pts[k].cut) arrow(A, B, 'muted', 1, [2, 3], `… ${dc}T (trace cut)`, front);   // the steps between were not kept
        else arrow(A, B, col, w, null, dc ? dc + 'T' : '', front);
      }
      if (x.fail) {
        const A = x.pts.length ? at(x.pts[x.pts.length - 1]) : null, B = at(x.fail);
        if (A && B && !near(A, B)) arrow(A, B, 'sva-fail', front ? 1.6 : 1.2, [4, 3], why(x.a), front);
      }
      // in front of the lines, as the row drew them
      for (const p of x.fail ? x.pts.concat(x.fail) : x.pts) { const q = at(p); if (q && q[0] >= xL - 8 && q[0] <= xR + 8) dot(P, q[0], q[1], p, !front &&
        p.sm !== false, front); }
    }
    // the focused attempt on the signals: a numbered circle on every row its step reads, arrows from the first of one
    // step to the first of the next (the bound signals and their copies in the group, each set on its own)
    if (fx) for (const set of ['src', 'cp']) {
      const pts = fx.fail ? fx.pts.concat(fx.fail) : fx.pts, dots = [];
      let A = null;
      for (const p of pts) {
        const rs = reads[p.s][set].filter(r => pos.has(r)); if (!rs.length) continue;
        const B = [X(p.t), ym(rs[0])];
        if (A && !near(A, B)) {
          if (p.fail) arrow(A, B, 'sva-fail', 1.6, [4, 3], why(fx.a), true);
          else arrow(A, B, 'hl8', 1.6, p.cut ? [2, 3] : null, '', true);
        }
        A = B;
        for (const r of rs) dots.push([B[0], ym(r), p]);
      }
      for (const [x, y, p] of dots) if (x >= xL - 8 && x <= xR + 8) { dot(P, x, y, p, false, true); flow.push({ on: set, s: p.s + 1, fail: !!p.fail, x, y }); }
    }
    // what the focused attempt's steps read from earlier cycles: on the step's row and on the rows of the signals read, a
    // ring at the cycle read and a dashed arc from it to the step's point, named by the function ($past 2, $stable …)
    if (fx) {
      const pts = fx.fail ? fx.pts.concat(fx.fail) : fx.pts, back = g.back = [], done = new Set(), LH = S.laneHeight || 16;
      // the line of its own lane over a row (st.lanesOf): the arc goes up to it and its name stands there, over no wave
      const laneOver = row => { const q = pos.get(row); if (!q) return null;
        for (const o of pos.values()) if (o.row.type === 'lane' && Math.abs(o.y + o.h - q.y) < 1) {
          const k = o.row.ids.indexOf(pastLane(row)); if (k >= 0) return o.y + LH * k + LH / 2; }
        return null; };
      const mark = (row, xa, xb, text, onRow) => {
        const y = ym(row), k = `${Math.round(y)}:${Math.round(xa)}:${Math.round(xb)}:${text}`;   // ($stable(a) && $stable(b): one mark on the step's row)
        if (xb < xL - 8 || xa > xR + 8 || done.has(k)) return;
        done.add(k);
        const yl = laneOver(row), r = 4.5, tw = P.measure(text, { size: 9 });
        if (yl != null) {   // up into the lane: the arc's top on its line, the name over it
          const c = (8 * yl - 2 * y + r + 8) / 6;   // (the control points that put the curve's middle on yl)
          if (xb - xa >= 4) { P.path([['M', xa, y - r], ['C', xa, c, xb, c, xb, y - 8]], { stroke: 'acc', w: 1.2, dash: [3, 2] });
            G.WaveLens.paint.arrowHead(P, xb, y - 7, xb, y - 14, 'acc'); }
          P.path(circlePath(xa, y, r), { stroke: 'acc', w: 1.5, fill: 'panel' });
          // the name on the lane's line, left of the cycle read (the middle is the trace's: its arrow's 1T)
          P.rect(xa - tw - 8, yl - 6, tw + 6, 12, 'panel'); P.text(xa - 5, yl + 0.5, text, { anchor: 'end', size: 9, weight: 600, fill: 'acc' });
        } else {   // no lane over it (a copy of a signal): inside the row, the name left of the ring
          const up = Math.min(9, Math.max(6, (xb - xa) / 4));
          if (xb - xa >= 10) {
            P.path([['M', xa, y - r], ['C', xa, y - up - 3, xb, y - up - 3, xb, y - 8]], { stroke: 'acc', w: 1.2, dash: [3, 2] });
            G.WaveLens.paint.arrowHead(P, xb, y - 7, xb - 1, y - up, 'acc');
          }
          P.path(circlePath(xa, y, r), { stroke: 'acc', w: 1.5, fill: 'panel' });
          const bx = xa - r - 3 - tw - 4;
          P.rect(bx, y - 6, tw + 4, 12, 'panel', 0.85); P.text(bx + 2, y + 0.5, text, { size: 9, weight: 600, fill: 'acc' });
        }
        back.push({ on: onRow, text, xa, xb, y, lane: yl != null });
      };
      for (const p of pts) for (const c of backs[p.s] || []) {
        const c0 = p.c - c.back, before = c0 < 0, ta = m.T[Math.max(c0, 0)];
        if (ta == null) continue;
        const xa = X(ta) - (before ? 6 : 0), xb = X(p.t), text = before ? `${c.text} (before cycle 0)` : c.text;
        if (ym(steps[p.s]) != null && seen(steps[p.s])) mark(steps[p.s], xa, xb, text, 'step');
        for (const set of ['src', 'cp']) for (const rr of c[set]) if (rr && pos.has(rr) && seen(rr)) mark(rr, xa, xb, text, set);
      }
    }
    // labels last: the selected attempt's first, the others where no label is yet
    const boxes = [];
    for (const l of labels.sort((a, b) => b.front - a.front)) {
      const tw = P.measure(l.label, { size: 10 }), bx = [l.m[0] - tw / 2 - 3, l.m[0] + tw / 2 + 3, l.m[1] - 6.5, l.m[1] + 6.5];
      if (!l.front && boxes.some(q => bx[0] < q[1] && q[0] < bx[1] && bx[2] < q[3] && q[2] < bx[3])) continue;
      boxes.push(bx); P.rect(bx[0], bx[2], tw + 6, 13, 'panel'); P.text(l.m[0], l.m[1], l.label, { anchor: 'middle', size: 10, fill: l.col, weight: 600 });
    }
  };
  for (const r of [lane, ...steps, ...copies]) r.overlay = st.overlay;   // drawn when any of its rows is on screen
  st.overlay.rows = marked;   // or one of the signals it marks
  st.rows = [g, lane, ...steps, ...copies];
  return st.rows;
}

/* ---------------- the panel ---------------- */
class Panel {
  constructor(v) {
    this.v = v; v.sva = this; this.bindings = []; this.pick = null; this.open = !!v.S.svaOpen; this.jsonOpen = false;   // the list folded unless svaOpen
    this.key = 'wavelens.sva:' + (v.storeId || G.location.pathname + ':' + (v.opts.key || v.root.id || v.root.dataset.wave || v.M.title));
    this.el = document.createElement('div'); this.el.className = 'sva'; this.el.hidden = true;
    v.addPanel(this.el);
    // the bar's SVA group: ◀ ✕ N ▶ through the failures in the view, ▾ them by name (once there are bindings), else Load file…
    // (File ▾ of the bar has Load assertions… too)
    if (G.WAVELENS_SVA_WASM) {
      const g = v.addTool('assertions',
        ('<span class="seg svwalk" hidden><button type="button" data-sv="fprev" aria-label="previous failure" disabled>◀</button><span class="svn">✕ 0</span>' +
          '<button type="button" data-sv="fnext" aria-label="next failure" disabled>▶</button><button type="button" class="pop svf" data-pop="svaf" ' +
          'aria-haspopup="menu" aria-expanded="false" aria-label="the failures by name">▾</button></span>' +
          '<div class="bpop svj" data-pop="svaf" role="menu" hidden></div>') +
        '<button type="button" data-sv="load">Load file…</button>');
      g.classList.add('sv'); g.querySelector('.tl').textContent = 'SVA';
      g.querySelector('button[data-sv=load]').addEventListener('click', async () => { const fs = await SVA.pickFiles(); if (fs.length) this.load(fs); });
      g.addEventListener('click', e => { const b = e.target.closest('button[data-sv=fprev], button[data-sv=fnext]');
        if (b) this.step(b.dataset.sv === 'fnext' ? 1 : -1); });
      this.walkG = g; this.jumpEl = g.querySelector('.svj');
      this.jumpEl.addEventListener('click', e => { const btn = e.target.closest('button[data-svj]'); if (!btn) return;
        const f = this.failures()[+btn.dataset.svj]; if (f) this.select(f.b, f.i); });
    }
    this.el.addEventListener('click', e => this.click(e));
    this.el.addEventListener('keydown', e => {   // in the editor: ctrl+Enter applies, Esc cancels
      const ta = e.target.closest && e.target.closest('textarea.src'); if (!ta) return;
      const li = ta.closest('li[data-a]');
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); this.applyEdit(li.dataset.a); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.editing = null; this.editText = this.editErr = null; this.render(); }
    });
    this.el.addEventListener('dragstart', e => this.dragStart(e));
    this.el.addEventListener('mousedown', e => {   // on a property or an instance path the mouse selects text: the line does not drag meanwhile
      const li = e.target.closest && e.target.closest('b.sp, code.at') && e.target.closest('li[data-a]'); if (!li) return;
      li.draggable = false; G.addEventListener('mouseup', () => { li.draggable = true; }, { once: true });
    });
    this.el.addEventListener('dragend', () => this.dragEnd());
    // every module row takes the drop (one without the signals answers "cannot bind: …"), so the user always hears why
    v.listen('names', 'dragover', e => { const t = this.dropTarget(e); if (t) { e.preventDefault(); e.dataTransfer.dropEffect = 'link'; this.hover(t); } });
    v.listen('names', 'dragleave', e => { if (!v.rowAt(e.relatedTarget)) this.hover(null); });
    v.listen('names', 'drop', e => { const t = this.dropTarget(e); if (!t) return; e.preventDefault(); this.dragEnd(); this.drop(t); });
    v.root.addEventListener('wavelens:settings', () => this.sync(), { signal: v.ac.signal });   // sortIgnore prefixes: the names resolve again
    if (v.extraJSON) v.extraJSON.push(() => this.bindings.length ? `"bind": [\n${this.bindJSON().map(x => '  ' + JSON.stringify(x)).join(',\n')}\n]` : null);
    // undo: the bindings and the hidden ones (not the files read: a load is no step of its own)
    if (v.extraState) v.extraState.push({ key: 'sva', get: () => this.snapshot(), set: s => this.restore(s), fit: s => this.fit(s),
      undo: () => ({ bind: this.bindJSON(), hidden: [...this.hidden] }) });
    // ⟳ of the bar (R): every assertion file read again from where it was loaded (LIB is the page's: one viewer's panel reads them)
    if (v.extraReload) v.extraReload.push({ key: 'assertions', has: () => SVA.reloadable(), run: () => this.reloadAll() });
    // on the waves: the rows of the bindings, f / F through the failures, Esc unselects
    this.selA = null; this.dirty = true; this.at = new Map(); this.sumN = 0;
    this.el.addEventListener('change', e => { if (e.target.matches('select[data-sv=ffilter]')) { this.failFilter = e.target.value;
      this.fillSummary(this.el.querySelector('.svr'), 'fails'); } });
    if (v.extraRows) v.extraRows.push(g => this.rowsFor(g));
    // the selected attempt's $past, $stable …: a line of a lane over the rows they are named on
    if (v.extraLanes) v.extraLanes.push(() => { const s = this.selA, d = s && s.b.draw;
      return d && d.lanesOf && this.drawn().includes(s.b) ? d.lanesOf(s.i) : []; });
    v.addKey(']f', () => this.step(1), ']f [f next / previous assertion failure').addKey('[f', () => this.step(-1));
    v.addKey(']a', () => this.stepAssert(1), ']a [a next / previous assertion').addKey('[a', () => this.stepAssert(-1));
    v.root.addEventListener('wavelens:reset', () => this.unselect(false), { signal: v.ac.signal });
    v.root.addEventListener('wavelens:destroy', () => { this.bindings.forEach(b => this.winStop(b)); LIB.panels.delete(this); this.el.remove();
      this.floatClose();
      v.sva = null; },
      { once: true });
    // this browser's bindings, with the page's that are new since (the ones the user unbound stay away)
    this.saved = store.get(this.key) || {};
    this.hidden = new Set(this.saved.hidden || []);
    this.removed = new Set(this.saved.removed || []);
    const page = pageBinds(v.M);
    const list = (this.saved.bind || []).slice();
    for (const p of page) if (!this.removed.has(bkey(p)) && !list.some(b => bkey(b) === bkey(p))) list.push(p);
    for (const b of list) {
      const pb = page.find(p => bkey(p) === bkey(b));
      this.bindings.push({ assert: b.assert, scope: b.scope, results: pb && pb.results ? pb.results : null, page: !!pb, fromPage: !!(pb && pb.results),
        ...(pb && pb.error ? { error: pb.error } : {}) });
    }
    this.qInit();
    LIB.panels.add(this);
  }
  // bindings, removed ones, hidden assertions, and the results evaluated here when they are small (with the files they
  // came from: other files, no results)
  save() {
    const results = {};
    for (const b of this.bindings) if (b.results && !b.page && !b.cli) results[bkey(b)] = b.results;   // the CLI's: evaluated again
    const rec = { bind: this.bindJSON(), removed: [...this.removed], hidden: [...this.hidden], src: LIB.src, results };
    if (Object.keys(results).length) rec.wave = this.wave();
    if (JSON.stringify(results).length > 200000) delete rec.results;
    if (!store.set(this.key, rec)) this.toast('not kept in this browser: its storage is full or off');
    if (this.v.undoTick) this.v.undoTick();   // a binding changed: a step of undo
    this.saved = rec;
  }
  bindJSON() { return this.bindings.map(b => ({ assert: b.assert, scope: b.scope })); }
  // the viewer's saved state (Save / Load…): this browser's files (loaded, edited, read from the disk: their text), the
  // bindings and the assertions taken off the list. Loading replaces the bindings; the page's come back with their results
  snapshot() {
    const s = { files: LIB.files.filter(f => f.origin === 'local').map(({ name, source }) => ({ name, source })), bind: this.bindJSON(),
      hidden: [...this.hidden] };
    // what the panel shows: its table and failure list, the selected attempt (its binding and number)
    s.view = { table: !!this.showTable, fails: !!this.showFails, ...(this.selA ? { sel: { assert: this.selA.b.assert, scope: this.selA.b.scope || '',
      i: this.selA.i, ...(outcome(this.selA.b) && outcome(this.selA.b).attempts[this.selA.i] ? { start: outcome(this.selA.b).attempts[this.selA.i].start,
        end: outcome(this.selA.b).attempts[this.selA.i].end } : {}) } } : {}) };   // the attempt by its cycles: a list evaluated again may differ
    return s;
  }
  // a binding of a state that would attach here: its assertion loaded and its signals found in its module of these waves
  attaches(x) { const y = LIB.byLabel.get(x.assert); try { return !!(y && resolve(this.v, y.a, x.scope || '').ok); } catch (e) { return false; } }
  // the viewer's stateFit: the bindings of a state, the ones that would not attach here (an assertion not loaded and not in the
  // state's files, or its signals not in these waves; one in its files, not loaded yet: not judged)
  fit(s) {
    const list = (s && Array.isArray(s.bind) ? s.bind : []).filter(b => b && b.assert), files = s && Array.isArray(s.files) ? s.files : [];
    const judged = list.filter(x => LIB.byLabel.has(x.assert) || !files.some(f => f && typeof f.source === 'string' && f.source.includes(x.assert)));
    return { named: judged.length, miss: judged.filter(x => !this.attaches(x)).map(x => `${x.assert}@${x.scope || '(top)'}`) };
  }
  // -> the bindings of the state that do not attach here (said by Load…). None of them attaching (a state of other waves): the
  // bindings here stay as they are, not replaced by ones that cannot be drawn
  async restore(s) {
    const files = (s.files || []).filter(f => f && f.name && typeof f.source === 'string' && !active().some(x => x.name === f.name && x.source === f.source));
    if (files.length) await SVA.loadFiles(files.map(f => ({ name: f.name, text: f.source }))); else await LIB.parsing;
    const named = (s.bind || []).filter(b => b && b.assert).map(b => ({ assert: b.assert, scope: b.scope || '' }));
    const out = named.filter(x => !this.attaches(x)).map(x => `${x.assert}@${x.scope || '(top)'}`);
    if (named.length && out.length === named.length && !this.v.undoing) return out;   // (undo: as it was, whatever it was)
    if (s.bind !== undefined || s.hidden !== undefined) {
      const list = named, want = new Set(list.map(bkey));
      const old = this.bindings, page = pageBinds(this.v.M);
      for (const b of old) if (!want.has(bkey(b))) { this.dropSel(b); if (b.page) this.removed.add(bkey(b)); }
      this.bindings = list.map(x => {
        const b = old.find(o => bkey(o) === bkey(x)); if (b) return b;
        const pb = page.find(p => bkey(p) === bkey(x)); this.removed.delete(bkey(x));
        return { assert: x.assert, scope: x.scope, results: pb && pb.results ? pb.results : null, page: !!pb, fromPage: !!(pb && pb.results),
          ...(pb && pb.error ? { error: pb.error } : {}) };
      });
      if (s.hidden !== undefined) this.hidden = new Set(s.hidden || []);
      old.filter(b => !this.bindings.includes(b)).forEach(b => this.changed(b, false));
      this.save(); this.sync(); await this.queue;
    }
    if (s.view) {
      this.showTable = !!s.view.table; this.showFails = !!s.view.fails; this.render();
      const w = s.view.sel, b = w && this.bindings.find(x => x.assert === w.assert && (x.scope || '') === w.scope);
      const as = b && outcome(b) ? outcome(b).attempts : [];
      const i = w && w.start != null ? as.findIndex(x => x.start === w.start && x.end === w.end) : w ? w.i : -1;
      if (b && i >= 0 && i < as.length) this.select(b, i);
    }
    return out;
  }
  toast(m) { this.v.toast(m); }
  // after the files or the settings changed: resolve the bindings again, take kept results, evaluate the others
  wave() { return this.waveMemo || (this.waveMemo = waveId(this.v.M)); }   // the model of a viewer does not change: once
  sync() {
    for (const b of this.bindings) {
      // results of another text of the assertion (an edit, a reload; the page's results of a file this browser replaced): gone
      const x = LIB.byLabel.get(b.assert), sig = x ? asig(x.a) : null;
      if (b.results && ((b.asig !== undefined && b.asig !== sig) || (b.fromPage && x && changedHere(x.a, x.file)))) { b.results = null; b.fromPage = false;
        this.dropSel(b); this.winStop(b); b.cli = null; }
      b.asig = sig;
      this.check(b);
      const kept = this.saved.results && this.saved.src === LIB.src && this.saved.wave === this.wave() && this.saved.results[bkey(b)];
      // the build did not find a name the page does: evaluated here
      if (b.state === 'bound' && ((outcome(b) || {}).missing || []).length) { b.results = null; this.winStop(b); b.cli = null; }
      if (!b.results && b.state === 'bound' && kept && !(outcome({ results: kept }).missing || []).length) b.results = kept;
    }
    this.render(); this.redraw();
    this.evaluateMany(this.bindings.filter(b => b.state === 'bound' && !b.results && !b.error && !b.running));
  }
  check(b) {
    const x = LIB.byLabel.get(b.assert);
    b.res = x ? resolve(this.v, x.a, b.scope) : null;
    const o = outcome(b);
    b.state = !x ? 'unknown' : b.res.ok ? 'bound' : o && !(o.missing || []).length ? 'dump' : 'cannot';
    b.group = scopeInfo(this.v.M).group(b.scope);   // where its rows go (null: the top of the diagram)
  }
  bind(label, scope) {
    if (this.bindings.some(b => b.assert === label && b.scope === scope)) { this.toast(`${label} is already bound to ${scope || '(top)'}`); return null; }
    const b = { assert: label, scope, results: null };
    this.removed.delete(bkey(b));
    this.bindings.push(b); this.check(b); this.save(); this.render();
    if (b.state === 'bound') this.evaluate(b);
    return b;
  }
  unbind(b) {
    this.winStop(b);
    this.bindings = this.bindings.filter(x => x !== b);
    this.dropSel(b);
    if (b.page) this.removed.add(bkey(b));
    this.save(); this.render(); this.changed(b);
  }
  evaluate(b) { return this.evaluateMany([b]); }
  // A binding evaluated by the CLI (a large dump: evaluateCli): the time shown narrow enough (SVA.cli.cycles at most),
  // after a pause, the attempts of that time and a span either side: sva eval of that window (attempts start in it, the
  // values before it read), one for every CLI binding of its scope; listed with the whole dump's failures. A window there
  // already, asked, or one that failed (asked again once the view leaves it or after SVA.cli.retry): nothing asked
  winWant(b, tA, tB) {
    const c = b.cli;
    if (!c || this.v.sva !== this || !this.bindings.includes(b) || !b.results || !this.v.opts.evalSva) return;
    const T = b.results.cycles, n = firstFrom(T.length, i => T[i], tB) - firstFrom(T.length, i => T[i], tA);
    const wide = n > SVA.cli.cycles;
    if (wide !== !!c.wide) { c.wide = wide; this.renderB(b); }
    if (wide || winHas(c.win, tA, tB) || winHas(c.ask, tA, tB)) return;
    clearTimeout(c.t);
    c.t = setTimeout(() => this.winRead(b, tA, tB), SVA.cli.pause);
  }
  async winRead(b, tA, tB) {
    const span = tB - tA, has = w => winHas(w, tA, tB);
    let a = Math.max(0, Math.floor(tA - span)), z = Math.ceil(tB + span);
    if (!b.cli || this.v.sva !== this || !b.results) return;   // (a viewer gone meanwhile)
    // at most SVA.cli.passes cycles: one attempt starts on each, so its list is not cut (one cut lists the passes from its
    // left only: review 2026-11-18 B-07); the view in the middle
    const T = b.results.cycles, at = t => firstFrom(T.length, i => T[i], t), cap = SVA.cli.passes - 2;
    if (T.length && at(z) - at(a) > cap) {
      const v0 = at(tA), v1 = at(tB), side = Math.max(0, Math.floor((cap - (v1 - v0)) / 2));
      a = Math.max(a, Math.min(Math.floor(tA), Math.floor(T[Math.max(0, v0 - side)])));
      z = Math.min(z, Math.max(Math.ceil(tB), Math.ceil(T[Math.min(T.length - 1, v1 + side)])));
    }
    const bs = this.bindings.filter(x => x.cli && x.scope === b.scope && x.results && !has(x.cli.win) && !has(x.cli.ask));
    if (!bs.includes(b)) return;
    bs.forEach(x => { clearTimeout(x.cli.t); this.winStop(x); });
    const p = this.v.opts.evalSva(cliReq(this.v, b.scope, bs.map(x => x.assert), { passes: true, max: SVA.cli.passes, from: a, to: z }));
    const ask = { a, b: z, p };
    bs.forEach(x => { x.cli.ask = ask; });
    const mine = () => bs.filter(x => x.cli && x.cli.ask === ask && this.bindings.includes(x));
    let doc;
    try { doc = JSON.parse(await p); } catch (e) {
      const got = mine();
      got.forEach(x => { x.cli.ask = null; });
      if (e.stopped || !got.length || this.v.sva !== this) return;
      // not asked again here a while (SVA.cli.retry)
      got.forEach(x => { x.cli.win = { a, b: z, n: 0, fails: 0, error: e.message, at: Date.now() }; this.renderB(x); });
      this.toast(`${got.map(x => x.assert).join(', ')}: the attempts of this window: ${e.message}`);
      return;
    }
    if (this.v.sva !== this) return;
    const got = mine();
    for (const x of got) {
      x.cli.ask = null;
      const w = doc.assertions.find(o => o.name === x.assert);
      if (w) this.winTake(x, w, (w.cycle_runs || doc.cycle_runs || []).reduce((n, r) => n + r[2], 0), a, z, [tA, tB]);
    }
    if (got.length) { this.redraw(); this.explain(); }   // its rows again (the names column too: their layout)
  }
  // a window's attempts with a verdict in it (one running at its end, or failed by a strong operator there, has none): its
  // passes, and its failures past the whole dump's list (cut at SVA.cli.failures), merged with that list; n: its cycles.
  // A list cut all the same (another clock's binding, SVA.cli.passes under the view's cycles): it holds its window's
  // attempts up to its last listed start, the window ends there (and the view it was asked for: winHas)
  winTake(b, w, n, a, z, view = null) {
    const c = b.cli; if (!c || !b.results) return;   // (results sync() dropped meanwhile: review 2026-11-18 B-15)
    const key = x => x.start + ':' + x.end, have = new Set(c.o.attempts.map(key));
    const done = x => x.result !== 'vacuous' && x.result !== 'active' && !(x.reason && x.reason.kind === 'strong_end') && x.end < n - 1;
    const add = (w.attempts || []).filter(x => done(x) && !have.has(key(x)));
    const all = c.o.attempts.concat(add).sort((x, y) => x.start - y.start || x.end - y.end);
    const was = this.selA && this.selA.b === b ? outcome(b).attempts[this.selA.i] : null;
    const o = Object.assign({}, c.o, { attempts: all });
    o.laneList = laneOf(o);
    b.results = Object.assign({}, b.results, { assertions: [o] });
    const cut = !!(w.listed && w.listed.of), T = b.results.cycles, rest = (w.attempts || []).filter(x => x.result !== 'fail');
    const upto = !cut ? z : rest.length ? Math.min(z, T[rest.reduce((m, x) => Math.max(m, x.start), 0)]) : a;
    c.win = { a, b: upto, view, n: add.filter(x => x.result === 'pass').length, fails: add.filter(x => x.result === 'fail').length, cut };
    if (was) { this.selA.i = all.findIndex(x => x.start === was.start && x.end === was.end); if (this.selA.i < 0) this.selA = null; }
    this.renderB(b);
  }
  winStop(b) { const c = b.cli; if (!c) return; clearTimeout(c.t); if (c.ask && c.ask.p.stop) c.ask.p.stop(); c.ask = null; }
  // the bindings of each scope in one evaluation; the lines show the progress; queued after the running ones
  evaluateMany(bs) {
    if (!bs.length) return this.queue || Promise.resolve();
    for (const b of bs) { b.error = null; b.workerError = null; b.running = true; b.msg = 'evaluating…'; this.winStop(b); b.cli = null; }
    bs.forEach(b => this.renderB(b));
    const byScope = new Map();
    for (const b of bs) { if (!byScope.has(b.scope)) byScope.set(b.scope, []); byScope.get(b.scope).push(b); }
    const go = async () => {
      for (const group of byScope.values()) {
        const live = group.filter(b => this.bindings.includes(b));
        live.forEach(b => this.check(b));
        const ok = live.filter(b => b.state === 'bound');
        live.filter(b => b.state !== 'bound').forEach(b => { b.running = false; b.msg = null; this.renderB(b); });
        if (!ok.length) continue;
        const sigOf = b => { const x = LIB.byLabel.get(b.assert); return x ? asig(x.a) : null; }, sig0 = new Map(ok.map(b => [b, sigOf(b)]));
        try {
          await evaluateScope(this.v, ok, (i, n, p) => {
            const w = p.edges ? p.edges.length * p.n : 0;
            for (const b of ok) { b.msg = p.cli ? 'evaluating over the whole dump (sva eval)…' : (n > 1 ? `evaluating ${i + 1} / ${n}` : 'evaluating') +
              (useWorker(w) ? ` (${p.edges.length} cycles, in a worker)…` : '…'); this.renderB(b); }
          });
        } catch (err) { ok.forEach(b => { b.error = err.message; }); }
        // the assertion's text changed while it was evaluated (an edit, a reload: sync left it running): its results are the
        // old text's, evaluated again
        const stale = ok.filter(b => sigOf(b) !== sig0.get(b));
        stale.forEach(b => { b.results = null; b.cli = null; b.error = null; });
        ok.filter(b => !stale.includes(b)).forEach(b => { b.asig = sig0.get(b); });   // the text they are of: an edit drops them (sync)
        for (const b of ok) { b.running = false; b.msg = null; b.fromPage = false; this.dropSel(b); this.renderB(b); this.changed(b, false); }
        if (stale.length) this.evaluateMany(stale.filter(b => this.bindings.includes(b)));
        this.redraw();
        if (ok.length === 1 && outcome(ok[0])) this.toast(`${ok[0].assert}: ${plainCounts(outcome(ok[0]))}`);
      }
      this.save();
    };
    this.queue = (this.queue || Promise.resolve()).then(go);
    return this.queue;
  }
  // a binding came, went or has new results: wavelens:sva, and the rows on the waves again (redraw: false = the caller does)
  changed(b, redraw = true) {
    if (this.selA && !this.bindings.includes(this.selA.b)) this.dropSel();
    this.v.root.dispatchEvent(new CustomEvent('wavelens:sva', { detail: b }));
    if (redraw) this.redraw();
  }
  redraw() { this.dirty = true; this.v.renderNames(); this.v.draw(); this.jumps(); this.summary(); }
  // the rows under group g (null: the top) for view.extraRows; built again after a change
  rowsFor(g) {
    if (this.dirty) this.place();
    return this.at.get(g ? g.id : -1) || [];
  }
  drawn() { const Q = this.qMask(), ok = Q ? it => queryMatch(Q, it) : showOf(this.v.S);   // the search's Mask over svaShow
    return this.bindings.filter(b => outcome(b) && (b.state === 'bound' || b.state === 'dump') && (!ok || ok(this.itemOf(b)))); }
  place() {
    this.dirty = false; this.at = new Map();
    const v = this.v, S = v.S, list = this.drawn(), n = new Map();
    for (const b of list) { const k = b.group ? b.group.id : -1; n.set(k, (n.get(k) || 0) + 1); }
    for (const b of list) {
      const g = b.group, k = g ? g.id : -1, st = b.draw || (b.draw = {}), first = !st.gid;
      const copies = S.svaSignals === false || !b.res ? [] : [...new Set(Object.values(b.res.map))];
      const rows = assertionRows(st, b.results, { S, label: b.assert, scope: b.scope, copies, map: b.res ? b.res.map : rowsOf(v.M, outcome(b)), view: v,
        base: { anc: g ? g.anc.concat(g.id) : [], depth: g ? g.depth + 1 : 0 },
        sel: () => (this.selA && this.selA.b === b ? this.selA.i : -1), pick: i => this.select(b, i), only: b.only || null,
        want: b.cli ? (tA, tB) => this.winWant(b, tA, tB) : null });
      // many at one place: the passing ones folded
      if (first && n.get(k) > 3 && !(outcome(b).stats.fail > 0 && outcome(b).kind !== 'cover')) v.fold(st.gid, true, true);
      if (!this.at.has(k)) this.at.set(k, []);
      this.at.get(k).push(...rows);
    }
  }
  // every failing attempt of the drawn bindings, by time: [{b, i, t}]
  failures() {
    const out = [];
    for (const b of this.drawn()) {
      const o = outcome(b); if (o.kind === 'cover') continue;
      const T = o.cycles || b.results.cycles;
      o.attempts.forEach((a, i) => { if (a.result === 'fail') out.push({ b, i, t: T[a.start], a }); });
    }
    return out.sort((x, y) => x.t - y.t || this.bindings.indexOf(x.b) - this.bindings.indexOf(y.b));
  }
  // f / F: the next / previous failure from the selected one (or from the cursor), round the end
  // the attempt of b to go to from attempt `from` on (round the end): a failure when it has failures, else one that is
  // not vacuous (a cover: a match) -> index | -1
  attemptOf(b, from = 0, dir = 1) {
    const o = outcome(b); if (!o || !o.attempts.length) return -1;
    const fails = o.kind !== 'cover' && o.stats.fail > 0, want = a => (fails ? a.result === 'fail' : a.result !== 'vacuous'), n = o.attempts.length;
    for (let k = 0; k < n; k++) { const i = ((from + dir * k) % n + n) % n; if (want(o.attempts[i])) return i; }
    return -1;
  }
  // a click on an assertion's line (or one of its bindings): its group on the waves with an attempt in the middle of the
  // window; clicked again, the next such attempt
  reveal(b) {
    const v = this.v;
    if (!outcome(b) || !this.drawn().includes(b)) {
      this.toast(`${b.assert}: ${b.state === 'cannot' ? 'cannot bind here' : b.running ? 'evaluating…' : 'not drawn in this view'}`); return; }
    if (!this.inView(b)) { this.outOfView(b); return; }
    const i = this.attemptOf(b, this.selA && this.selA.b === b ? this.selA.i + 1 : 0);
    if (i >= 0) { this.select(b, i); return; }
    // nothing but vacuous attempts: the group, the time as it is
    const st = b.draw; if (st && st.g) [...st.g.anc, st.g.id].forEach(id => v.fold(id, false, true));
    this.dropSel(); this.dirty = true; v.renderNames(); v.draw(); this.mark(b);
    if (st && st.g) v.centerRow(st.g);
    this.toast(`${b.assert}: only vacuous attempts`);
  }
  // a A: the next / previous drawn binding, in the panel's order
  stepAssert(dir) {   // (a search: its matches only)
    const all = this.drawn(), bs = this.qOn() ? all.filter(b => this.qOk(b)) : all;
    if (!bs.length) { this.toast(all.length ? `no assertion on the waves matches ${this.Q.text}` : 'no assertion on the waves'); return; }
    const k = this.selA ? bs.indexOf(this.selA.b) : this.cur ? bs.indexOf(this.cur) : -1;
    const b = bs[k < 0 ? (dir > 0 ? 0 : bs.length - 1) : (k + dir + bs.length) % bs.length];
    if (this.selA && this.selA.b === b) this.selA = null;
    this.reveal(b);
  }
  // the panel's line of the binding the waves show (and kept in sight in the list)
  mark(b) {
    this.cur = b;
    for (const e of this.el.querySelectorAll('.here')) e.classList.remove('here');
    const el = this.el.querySelector(`ol.asv [data-b="${this.bindings.indexOf(b)}"]`), li = el && (el.closest('ul.bnd') ? el : el.closest('li[data-a]'));
    if (!li) return;
    li.classList.add('here');
    const ol = li.closest('ol.asv'), r = li.getBoundingClientRect(), q = ol.getBoundingClientRect();
    if (r.top < q.top || r.bottom > q.bottom) ol.scrollTop += r.top - q.top - ol.clientHeight / 3;
  }
  // whether the group of b is in the view: its module not hidden, not left out by Only (folded away it is)
  inView(b) { const g = b.draw && b.draw.g, v = this.v; return !g || !v.shown || v.shown(g); }
  outOfView(b) { const v = this.v;
    this.toast(`${b.assert}: its module is out of the view (${v.onlyOn && v.onlyOn() ? 'Only ‖ in the bar pauses it' : 'Hidden ✕ in the bar'})`); }
  step(dir) {   // the failures of the assertions in the view
    const all = this.failures(), fs = all.filter(f => this.inView(f.b)), v = this.v;
    if (!fs.length) { this.toast(all.length ? `no assertion failure in the view (${all.length} out of it)` : 'no assertion failure'); return; }
    let k = this.selA ? fs.findIndex(f => f.b === this.selA.b && f.i === this.selA.i) : -1;
    if (k >= 0) k = (k + dir + fs.length) % fs.length;
    else k = U.stepTo(fs.map(f => f.t), v.cursor, dir);
    this.select(fs[k].b, fs[k].i);
  }
  // select attempt i of binding b: the cursor at its start, the view around it, its rows open and in front, the bound
  // signals highlighted; the panel's line says which one
  select(b, i) {
    const o = outcome(b), a = o && o.attempts[i], v = this.v; if (!a) return;
    if (!this.inView(b)) { this.outOfView(b); return; }   // the list's attempts too
    const prev = this.selA && this.selA.b; this.selA = { b, i };
    const T = o.cycles || b.results.cycles, ts = T[a.start], te = T[Math.max(a.end, a.failed_at ?? a.end)] ?? ts;
    const per = T.length > 1 ? (T[T.length - 1] - T[0]) / (T.length - 1) : (v.M.t1 - v.M.t0) / 20;
    // the zoom stays: the attempt (its bar reaches half a cycle past its edges) in the middle of the window, or its start
    // near the left edge when it is longer than the window
    const w = te - ts + per;
    const st = b.draw;
    if (st && st.g) [...st.g.anc, st.g.id].forEach(id => v.fold(id, false, true));
    v.moveTo(ts, { left: w <= v.span ? ts - per / 2 - (v.span - w) / 2 : ts - per / 2 - v.span * 0.1 });
    v.extraPicks = new Map([...Object.values((b.res && b.res.map) || {}), ...(st && st.g ? [st.g] : [])].map(r => [r, 'hl8']));   // the group covers its rows
    this.dirty = true; v.renderNames(); v.draw();
    if (st && st.lane) v.centerRow(st.lane);   // the attempts lane in the middle of the waves
    if (prev && prev !== b) this.renderB(prev);
    this.renderB(b);
    this.mark(b);
    this.toast(`${b.assert}: ${a.result} at ${v.fmt(ts, v.span / 1000, v.span)}${a.note ? ' — ' + a.note : ''}`);
    this.explain();
    v.root.dispatchEvent(new CustomEvent('wavelens:sva-select', { detail: { binding: b, attempt: a } }));
  }
  // Why: the selected attempt's booleans taken apart (the engine's explain), one column per cycle of the attempt; a
  // cell where a step matched is ringed, the one where it failed red; a cycle's header puts the cursor there
  async explain() {
    const sel = this.selA, key = sel ? `${resultsId(sel.b.results)}:${bkey(sel.b)}:${sel.i}` : '';
    if (key === this.whyKey) return;
    this.whyKey = key;
    if (!sel) { this.why = ''; this.fillWhy(); return; }
    const { b, i } = sel, o = outcome(b), a = o.attempts[i], x = LIB.byLabel.get(b.assert), v = this.v;
    const head =
      (`<div class="wh"><b>Why</b> · ${esc(b.assert)} · attempt ${i + 1}: <span ` +
        `class="c-${a.result}">${esc(a.result)}</span>${a.note ? ' — ' + esc(a.note) : ''}<button type="button" class="ic" data-sv="nowhy" ` +
        `aria-label="close" title="Close (Esc on the waves)">✕</button></div>`);
    const say = m => { if (this.whyKey === key) { this.why = head + `<p class="muted">${esc(m)}</p>`; this.fillWhy(); } };
    if (!x || !b.res || !b.res.ok) { say('the signals of this binding are not in this view: nothing to take apart'); return; }
    if (b.cli && v.picRead) {   // a large dump: the signals over the attempt read exact first (a summary has no edges to take apart)
      const T = o.cycles || b.results.cycles, last = Math.max(a.end, a.failed_at ?? a.end), at = k => T[Math.min(Math.max(k, 0), T.length - 1)];
      say('reading the signals over this attempt…');
      const held = v.picHold;
      try { await v.picRead(Object.values(b.res.map), at(a.start - 64), at(last + 2)); } catch (e) { say(e.message); return; } finally { v.picHold = held; }
      if (this.whyKey !== key) return;
    }
    try {
      const p = plan(SOURCES(), [x.a], rowSampler(b.res.map), v.M.timed ? 'ps' : 'cycles')[0], E = p.edges || [], T = o.cycles || b.results.cycles;
      const last = Math.max(a.end, a.failed_at ?? a.end), t0 = T[a.start], from = E.indexOf(t0);
      if (from < 0) { say('this attempt is outside the waves of this view'); return; }
      // the cycles before the start that a $past, $stable … of it reads: columns of their own, before the attempt's
      const pre = Math.min(from, a.start, Math.max(0, ...(o.steps || []).flatMap(st => backCalls(st.label).map(c => c.back))));
      const n = Math.min(last - a.start + 1, Panel.WHY_CYCLES), to = from + n - 1;
      const req = { files: p.req.files, trace: p.req.trace, explain: { assert: x.a.label, from: from - pre, to } };
      const out = (await SVA.engine()).call(req);
      if (this.whyKey !== key) return;
      if (out.errors) { say(out.errors.map(e => e.msg).join('; ')); return; }
      const num = new Map((o.steps || []).map((s, k) => [s.id, [k + 1, s.role]])), hit = new Set((a.trace || []).map(([id, c]) => `${id}@${c}`));
      const miss = a.result === 'fail' && a.reason ? `${a.reason.step}@${a.failed_at ?? a.end}` : '';
      const cell = (val, w, id, c) => {
        const t = w === 1 ? (val === 1 ? 't' : val === 0 ? 'f' : 'x') : (typeof val === 'number' || /^h/.test(val) ? 'n' : 'x');
        const txt = w === 1 ? String(val) : typeof val === 'number' ? (val < 10 ? String(val) : '0x' + val.toString(16)) : /^h/.test(val) ? '0x' +
          val.slice(1) : val;
        const k = id ? `${id}@${c}` : '';
        return `<td class="${t}${c < a.start ? ' pre' : ''}${k && hit.has(k) ? ' hit' : ''}${k && k === miss ? ' miss' : ''}"
          title="${esc(String(txt))}">${esc(cut(String(txt), 10))}</td>`;
      };
      const rows = [];
      const walk = (nd, depth, top) => {
        const lab = top ? `${top.id && num.has(top.id) ? num.get(top.id)[0] + '. ' : ''}${nd.text}` : nd.text;
        const role = top ? (top.id && num.has(top.id) ? num.get(top.id)[1] : top.what) : '';
        rows.push((`<tr class="${top ? 'top' : ''}"><th scope="row" style="padding-left:${0.4 + depth * 1.1}em" ` +
            `title="${esc(nd.text)}">${esc(cut(lab, 60))}${role ? ` <span
              class="muted">${esc(role)}</span>` : ''}</th>${nd.values.map((val, k) => cell(val, nd.w, top && top.id, a.start - pre + k)).join('')}</tr>`));
        for (const kid of nd.kids || []) walk(kid, depth + 1, null);
      };
      for (const bl of out.explain) walk(bl.tree, 0, bl);
      const cols = Array.from({ length: n + pre }, (_, k) =>
        (`<th scope="col"${k < pre ? ' class="pre"' : ''}><button type="button" data-sv="wt" data-t="${E[from - pre + k]}" ` +
          `title="${esc(v.when(E[from - pre + k]))}: the cursor there${k < pre ? ' (before the attempt: what its $past, $stable … read)' : ''}` +
          `">${a.start - pre + k}</button></th>`)).join('');
      this.why = head +
        (`<div class="ww"><table class="svw-t"><thead><tr><th scope="col" ` +
          `class="muted">cycle</th>${cols}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`) +
        (last - a.start + 1 > n ? `<p class="muted">the first ${n} of ${last - a.start + 1} cycles</p>` : '');
      this.fillWhy();
    } catch (err) { say(err.message); }
  }
  fillWhy() { const el = this.el.querySelector('.svw'); if (el) { el.innerHTML = this.why || ''; el.hidden = !this.why; } }
  // the selection is gone with its binding (b: only if it is b's): no attempt, no highlighted rows; the caller redraws
  dropSel(b) {
    if (!this.selA || (b && this.selA.b !== b)) return;
    this.selA = null; this.v.extraPicks = new Map(); this.explain();
  }
  unselect(redraw = true) {
    const b = this.selA && this.selA.b; if (!b) return;
    this.selA = null; this.renderB(b); this.explain();
    if (redraw) { this.v.extraPicks = new Map(); this.v.renderNames(); this.v.draw(); }
  }
  firstFail(b) {
    const o = outcome(b), i = o ? o.attempts.findIndex(x => x.result === 'fail') : -1;
    if (i < 0) { this.toast('no failure'); return; }
    this.select(b, i);
  }
  // the bar's SVA group: the failures of the drawn bindings in the view counted, ◀ ▶ through them, ▾ each by name (any number of them,
  // the box scrolls); no binding: Load file… instead
  jumps() {
    const g = this.walkG; if (!g) return;
    const fs = this.failures(), inv = fs.filter(f => this.inView(f.b)).length, w = g.querySelector('.svwalk'), ld = g.querySelector('button[data-sv=load]');
    const has = this.bindings.length > 0;
    if (w.hidden === has || ld.hidden !== has) { w.hidden = !has; ld.hidden = has; this.v.layoutShow(); }
    g.querySelector('.svn').textContent = `✕ ${inv}${inv < fs.length ? ` / ${fs.length}` : ''}`;
    for (const b of g.querySelectorAll('button[data-sv=fprev], button[data-sv=fnext], .svf')) b.disabled = !fs.length;
    this.jumpEl.innerHTML = '<div class="mh">The failures, by time</div>' + fs.map((f, k) =>
      (`<button type="button" role="menuitem" class="fail" data-svj="${k}" title="${esc(`${f.b.assert}: ${f.a.note || 'fail'} (cycle ${f.a.start})`)}">` +
        `<span>✕ ${esc(f.b.assert)}</span><span class="kk">${esc(this.v.fmt(f.t, (this.v.M.t1 - this.v.M.t0) / 1000, this.v.M.t1 - this.v.M.t0))}</span>` +
        '</button>')).join('');
  }
  async load(files) {
    this.toast('parsing…');
    try { await SVA.loadFiles(files); } catch (err) { this.toast('cannot load: ' + err.message); return; }
    if (LIB.loadError) { this.open = true; this.render(); this.toast(LIB.loadError); return; }
    if (!store.get(FILES_KEY) && LIB.files.some(f => f.origin === 'local')) this.toast('loaded, but not kept in this browser: its storage is full or off');
    const n = files.map(f => { const lf = LIB.files.find(x => x.origin === 'local' && x.name === f.name); return lf &&
      lf.parsed ? (lf.parsed.assertions || []).length : 0; }).reduce((a, b) => a + b, 0);
    this.open = true; this.render(); this.toast(`${files.map(f => f.name).join(', ')}: ${n} assertion${n === 1 ? '' : 's'}`);
  }
  label(S) { return S || '(top)'; }
  // a binding's two cells: where (the instance path, on the assertion's first line) and how it went (status, counts, the
  // selected attempt; on the second line)
  state(b) {
    const sc = esc(this.label(b.scope)), path = sc.replace(/\./g, '.<wbr>'), o = outcome(b);
    const how = [...((b.res && b.res.notes) || []), ...((b.res && b.res.errors) || [])];
    if (b.workerError) how.push(`the worker failed (${b.workerError}): evaluated in the page`);
    if (b.cli) how.push('evaluated over the whole dump by sva eval: a signal it reads changes too often to read whole here', ...(b.cli.o.notes || []));
    const info = how.length ?
      ` <button type="button" class="how" data-sv="how" aria-label="how ${esc(b.assert)} was bound" title="${esc(how.join('\n'))}">ℹ</button>` : '';
    const two = (cls, tip, msg, cn) => `<span class="st bp ${cls}" title="${esc(tip)}"><b class="sp">${path}</b>${info}</span>` +
      (`<span ` +
          `class="bs">${msg ? `<span class="st ${cls}">${msg}</span>` : ''}${cn && o ? `<span
            class="cn">${counts(o, b.only || null)}</span>` : ''}${cn ? this.selHTML(b) : ''}</span>`);
    if (b.running) return two('run', 'bound to ' + this.label(b.scope), esc(b.msg || 'evaluating…'));
    if (b.error) return two('no', 'bound to ' + this.label(b.scope), esc(b.error));
    if (b.state === 'cannot') return two('no', 'cannot bind to ' + this.label(b.scope),
      `cannot bind: ${esc([...(b.res.missing.length ? ['missing ' + b.res.missing.join(', ')] : []), ...b.res.errors].join('; '))}`);
    if (b.state === 'dump') {
      const not = [...b.res.missing, ...b.res.errors].join(', ');
      return two('dump', 'bound to ' + this.label(b.scope) + '; results of sva eval at build time; this view does not show ' + not,
        `from the dump, not in this view: ${esc(not)}`, true);
    }
    if (b.cli) {   // a large dump, by the CLI: what is listed
      const c = b.cli, w = c.win, of = c.o.listed && c.o.listed.of, cut = of ? [null, c.o.attempts.length, of] : null;   // listed: what the list lacks
      const whole = cut ? `the first ${cut[1]} of ${cut[2]} failures and attempts without verdict listed (the failures first), the ` +
        'others of the time shown when it is narrow enough' : 'every failure listed';
      const now = c.wide || !w ? `the passes listed zoomed in (≤ ${SVA.cli.cycles} cycles)` : w.error ? `this window not evaluated: ${w.error}` :
        `${w.n} passes${w.fails ? ` and ${w.fails} more failures` : ''} of this window${w.cut ? ' (cut)' : ''}`;
      return two('ok', 'bound to ' + this.label(b.scope) + ': evaluated over the whole dump by sva eval (a signal too busy to read whole here); ' +
        whole + '; the passes of the time shown once it is ' + SVA.cli.cycles + ' cycles at most',
        `sva eval: ${cut ? `the first ${cut[1]} of ${cut[2]} listed · ` : ''}${now}`, true);
    }
    return two('ok', 'bound to ' + this.label(b.scope), '', true);
  }
  selHTML(b) {
    const a = this.selA && this.selA.b === b && outcome(b) && outcome(b).attempts[this.selA.i];
    const T = a && (outcome(b).cycles || b.results.cycles);
    return a ?
      (`<span class="sel">attempt ${this.selA.i + 1}: ${esc(a.result)}, ${esc(this.v.when(T[a.start]))} ` +
        `(cycle${a.start === a.end ? ' ' + a.start : `s ${a.start}–${a.end}`})</span>`) : '';
  }
  // the attempts of a count the user clicked (b.only), each a link to it on the waves
  onlyHTML(b) {
    const o = outcome(b); if (!o || !b.only) return '';
    const T = o.cycles || b.results.cycles, v = this.v, list = o.attempts.map((a, i) => [a, i]).filter(([a]) => a.result === b.only), max = 200;
    return (`<ol ` +
        `class="atl">${list.slice(0, max).map(([a, i]) => `<li><button type="button" data-sv="go"
          data-i="${i}">#${i + 1}` +
            `</button> cycle${a.start === a.end ? ' ' + a.start : `s ${a.start}–${a.end}`}` +
            ` · ${esc(v.when(T[a.start]))}${a.note ? ' — ' + esc(a.note) : ''}</li>`).join('')}` +
            `${list.length > max ? `<li class="muted">… ${list.length - max} more</li>` : ''}</ol>`);
  }
  bindHTML(b) {
    const o = outcome(b);
    return (`${this.state(b)}<span class="bb"><button type="button" data-sv="eval"${b.state === 'bound' && !b.running ? '' : ' disabled'} title="Run the ` +
        `assertion again over the waves of this view">Evaluate</button><button type="button" ` +
        `data-sv="fail"${o && o.stats.fail && o.kind !== 'cover' ? '' : ' disabled'} title="Show the first failing attempt">Go to first ` +
        `failure</button><button type="button" data-sv="unbind" title="Remove this binding">Unbind</button></span>${this.onlyHTML(b)}`);
  }
  // ✎: the editor of an assertion under its line: its statement, Apply / Cancel / Revert, what went wrong
  editHTML(a, file) {
    const st = this.editText != null ? this.editText : (SVA.statement(a.label) || {}).text || '';
    return `<div class="sve"><textarea class="src" spellcheck="false" rows="${Math.min(14, st.split('\n').length + 1)}"
      aria-label="the statement of ${esc(a.label)}">${esc(st)}</textarea>
      <span class="eb"><button type="button" data-sv="apply"
        title="Parse it and evaluate its bindings again (ctrl+Enter); kept in this browser">Apply</button><button type="button"
          data-sv="noedit">Cancel</button><button type="button" data-sv="float"
            title="In a box of its own over the waves: moved where you look, Apply keeps it open">⧉ Float</button>${file.shadows ?
              `<button type="button" data-sv="revert"
            title="Forget this browser's ${esc(file.name)}: the page's file comes back">Revert to the page's</button>` : ''}
      <span class="muted">${esc(file.name)}:${a.line}</span><span class="em" role="alert">${esc(this.editErr || '')}</span></span></div>`;
  }
  // fl: from the floating editor (it stays open, its text the one applied)
  async applyEdit(label, fl = false) {
    const ta = fl ? this.flEl && this.flEl.querySelector('textarea.src') : this.el.querySelector(`li[data-a="${CSS.escape(label)}"] textarea.src`);
    if (!ta) return;
    const text = ta.value; this.toast('parsing…');
    if (fl) this.flBusy = true;   // (the box not drawn meanwhile: a text that does not parse leaves the list without it for a moment)
    let r; try { r = await SVA.edit(label, text); } finally { if (fl) this.flBusy = false; }
    const x = LIB.byLabel.get(label);
    if (!r.ok) {
      if (fl) { if (this.fl && this.fl.label === label) { this.fl.text = text; this.fl.err = r.errors.join(' · '); } this.flRender(); }
      else { this.editText = text; this.editErr = r.errors.join(' · '); this.editing = label; this.render(); }
      this.toast(`not applied: ${r.errors[0]}`);
      return; }
    if (x) x.file.edited = true;
    if (fl) { if (this.fl && this.fl.label === label) this.fl.text = this.fl.err = null; } else { this.editing = null; this.editText = this.editErr = null; }
    this.render();
    const bs = this.bindings.filter(b => b.assert === label);
    await this.queue;
    this.toast(bs.length ? `${label}: ${bs.map(b => outcome(b) ? plainCounts(outcome(b)) : b.state).join(' · ')}` : `${label}: applied (not bound)`);
  }
  // ⟳ of the bar: the files read again, the editors on them closed; -> what it says
  async reloadAll() {
    const r = await SVA.reloadAll(), n = r.read.length, few = l => l.slice(0, 3).join(', ') + (l.length > 3 ? ', …' : '');
    if (this.fl) { const fx = LIB.byLabel.get(this.fl.label); if (fx && r.read.includes(fx.file.name)) { this.fl.text = this.fl.err = null; this.flRender(); } }
    await this.queue;
    for (const x of r.failed) this.v.log('error', `⟳ ${x}`);
    if (r.none.length) this.v.log('info', `⟳: ${r.none.length} assertion file${r.none.length === 1 ? '' : 's'} not loaded from a file here (the page's own, ` +
      'or loaded before this page: ⟳ on its line picks it once)', { items: r.none });
    return (n ? `${n} assertion file${n === 1 ? '' : 's'} read again (${r.changed.length ? 'changed: ' + few(r.changed) : 'no change'}), evaluated` :
      'no assertion file read again') + (r.failed.length ? ` · not read: ${few(r.failed)}` : '');
  }
  async reloadFile(name) {
    try {
      const r = await SVA.reload(name);
      if (!r.changed) { this.toast(`${name}: no change on the disk`); return; }
      const f = active().find(x => x.name === name); if (f) f.edited = false;
      const fx = this.fl && LIB.byLabel.get(this.fl.label);
      if (fx && fx.file.name === name) { this.fl.text = this.fl.err = null; this.flRender(); }
      await this.queue; this.toast(`${name}: read again${r.picked && r.picked !== name ? ` (from ${r.picked})` : ''}, parsed and evaluated`);
    } catch (e) { if (e.name !== 'AbortError') this.toast(`${name}: ${e.message}`); }
  }
  // the binding whose rows on the waves `row` is one of (its ⚑ group, attempts, steps, its signals again), or null
  bindingOfRow(row) {
    if (!row) return null;
    return this.bindings.find(b => { const d = b.draw; return d && (d.g === row || d.lane === row || (d.steps || []).includes(row) ||
      (d.cp && [...d.cp.values()].includes(row))); }) || null;
  }
  // the floating editor of one assertion (the right button on its rows on the waves: Edit the assertion…; ⧉ in the list's
  // editor): its statement, Apply (ctrl+Enter) with the box kept open to try again, Revert, ⟳ its file; its bindings with
  // their results, Evaluate, Bind…; dragged by its head, Esc or ✕ closes it. The list shows the same at once
  floatEdit(label, at) {
    if (!LIB.byLabel.has(label)) { this.toast(`no assertion '${label}' is loaded`); return null; }
    let el = this.flEl;
    if (!el || !el.isConnected) {
      el = this.flEl = document.createElement('div'); el.className = 'sva svfl'; el.setAttribute('role', 'dialog');
      this.v.root.appendChild(el);
      el.addEventListener('click', e => {
        const b = e.target.closest('button[data-sv]'), a = b && b.dataset.sv;
        if (a === 'flclose' || a === 'noedit') { this.floatClose(); return; }
        if (a === 'fllist') { this.open = true; this.render(); const li = this.el.querySelector(`li[data-a="${CSS.escape(this.fl.label)}"]`);
          if (li) { li.scrollIntoView({ block: 'nearest' }); li.classList.add('flash'); setTimeout(() => li.classList.remove('flash'), 900); } return; }
        if (a === 'apply') { this.applyEdit(this.fl.label, true); return; }
        if (a === 'revert' || a === 'del') this.fl.text = this.fl.err = null;
        this.click(e);
        if (a === 'del') this.floatClose();
      });
      el.addEventListener('input', e => { if (e.target.matches && e.target.matches('textarea.src') && this.fl) this.fl.text = e.target.value; });
      el.addEventListener('keydown', e => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.target.closest('textarea.src')) { e.preventDefault(); this.applyEdit(this.fl.label, true); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.floatClose(); }
        e.stopPropagation();   // (the viewer's keys stay out of the box)
      });
      el.addEventListener('pointerdown', e => {   // its head drags it
        if (!e.target.closest('.flh') || e.target.closest('button')) return;
        e.preventDefault(); const r = el.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
        const mv = ev => this.floatAt(ev.clientX - dx, ev.clientY - dy);
        const up = () => { G.removeEventListener('pointermove', mv); G.removeEventListener('pointerup', up); };
        G.addEventListener('pointermove', mv); G.addEventListener('pointerup', up);
      });
    }
    const same = this.fl && this.fl.label === label;
    if (!same) this.fl = { label, text: null, err: null };
    this.flRender();
    if (at) this.floatAt(at[0] + 12, at[1] - 20);
    else if (!same || !el.style.left) { const r = this.v.root.getBoundingClientRect();
      this.floatAt(Math.max(r.left, r.right - el.offsetWidth - 24), Math.max(8, r.top + 60)); }
    const ta = el.querySelector('textarea.src'); if (ta) ta.focus({ preventScroll: true });
    return el;
  }
  floatAt(x, y) {   // kept on the screen, its head at least
    const el = this.flEl; if (!el) return;
    const w = el.offsetWidth || 400, W = G.innerWidth || 1000, H = G.innerHeight || 800;
    el.style.left = Math.round(Math.min(Math.max(4, x), Math.max(4, W - w - 4))) + 'px';
    el.style.top = Math.round(Math.min(Math.max(4, y), Math.max(4, H - 40))) + 'px';
  }
  floatClose() { if (this.flEl) this.flEl.remove(); this.flEl = null; this.fl = null; if (this.pick && this.pickFl) this.pick = null; this.pickFl = false; }
  flRender() {
    const el = this.flEl, fl = this.fl; if (!el || !fl || this.flBusy) return;
    const x = LIB.byLabel.get(fl.label);
    if (!x) { el.innerHTML = `<div class="flh"><b>⚑ ${esc(fl.label)}</b><button type="button" class="ic" data-sv="flclose" ` +
      'aria-label="close">✕</button></div>' +
      `<p class="muted">${esc(fl.label)} is not loaded any more</p>`; return; }
    const { a, file } = x, ta = el.querySelector('textarea.src'), sel = ta && G.document.activeElement === ta ? [ta.selectionStart, ta.selectionEnd] : null;
    const inside = el.contains(G.document.activeElement);   // the focus stays in the box (Esc, ctrl+Enter) when what had it is drawn again
    const st = fl.text != null ? fl.text : (SVA.statement(a.label) || {}).text || '', bs = this.bindings.filter(b => b.assert === a.label);
    el.setAttribute('aria-label', `edit ${a.label}`);
    el.innerHTML = `<div class="flh" title="drag to move it"><span class="grip" aria-hidden="true">⠿</span><b>⚑ ${esc(a.label)}</b><span
      class="ak k-${a.kind}">${a.kind}</span><span class="muted">${esc(file.name)}:${a.line}</span><button type="button" data-sv="fllist"
        title="Its line in the Assertions panel">In the list</button><button type="button" class="ic" data-sv="flclose" aria-label="close"
          title="Close (Esc)">✕</button></div>
      <div class="flb" data-a="${esc(a.label)}"><div class="sve"><textarea class="src" spellcheck="false"
        rows="${Math.min(16, Math.max(3, st.split('\n').length + 1))}" aria-label="the statement of ${esc(a.label)}">${esc(st)}</textarea>
      <span class="eb"><button type="button" data-sv="apply"
        title="Parse it and evaluate its bindings again (ctrl+Enter); the box stays open; kept in this browser">Apply</button>${file.shadows ?
          `<button type="button" data-sv="revert" title="Forget this browser's ${esc(file.name)}: the page's file comes back">Revert to the page's</button>` :
          ''}<button type="button" class="ic" data-sv="reload" aria-label="read ${esc(file.name)} again"
            title="Read ${esc(file.name)} again from where it was loaded">⟳</button><span class="em" role="alert">${esc(fl.err || '')}</span></span></div>
      <div class="flbs">${bs.map(b => `<div class="fb1" data-b="${this.bindings.indexOf(b)}" aria-live="polite">${this.bindHTML(b)}</div>`).join('') ||
        '<span class="muted">not bound</span>'}<span class="ab"><button type="button" data-sv="bind"
          title="Bind to an instance: the modules where all its signals are">Bind…</button></span></div>
      ${this.pick === a.label && this.pickFl ? this.pickHTML(a) : ''}</div>`;
    const nt = el.querySelector('textarea.src');
    if (sel && nt) { nt.focus({ preventScroll: true }); nt.setSelectionRange(sel[0], sel[1]); }
    else if (inside && nt && !el.contains(G.document.activeElement)) nt.focus({ preventScroll: true });
  }
  // one binding's line in place (status, counts); the whole list only when it changes
  renderB(b) {
    if (this.qOn() && this.Q.needs) { this.qLater(); return; }   // a search by states: what it lists may change with them
    const k = this.bindings.indexOf(b), el = this.el.querySelector(`ol.asv [data-b="${k}"]`), fb = this.flEl && this.flEl.querySelector(`[data-b="${k}"]`);
    if (fb) fb.innerHTML = this.bindHTML(b);
    if (el) el.innerHTML = this.bindHTML(b); else this.render();
  }
  render() {
    if (this.v.reloadShow) this.v.reloadShow();   // ⟳ of the bar: shown while a file has a source to read again
    const all = this.qAll(), el = this.el;
    const orphans = this.bindings.filter(b => !LIB.byLabel.has(b.assert) && this.qOk(b));
    el.hidden = !all.length && !LIB.notes.length && !this.bindings.some(b => !LIB.byLabel.has(b.assert));
    this.flRender();
    if (el.hidden) { el.innerHTML = ''; return; }
    const ol = el.querySelector('ol.asv'), keep = ol ? { top: ol.scrollTop, h: ol.style.height } : null, qf = this.qFocus();
    const list = this.qOn() ? all.filter(x => this.qShown(x.a)) : all, num = new Map(all.map((x, k) => [x, k + 1]));   // (numbered as in the whole list)
    // a table, two lines per assertion: #, its name, the instance it is bound to, its buttons; under them its kind and
    // property, the results, the binding's buttons. Several bindings: one line each under it (instance, results, buttons);
    // a search lists the bindings it matches
    const line = (x) => {
      const { a, file } = x, k = num.get(x) - 1, sigs = a.signals.map(s => s.name);
      const bs = this.bindings.filter(b => b.assert === a.label && this.qOk(b));
      const pick = this.pick === a.label && !this.pickFl ? this.pickHTML(a) : '';
      return `<li data-a="${esc(a.label)}" draggable="true"
        title="click: go to it on the waves (again: its next attempt) · drag onto a module in the names column to bind it">
        <span class="an"><span class="grip" aria-hidden="true">⠿</span>${k + 1}</span>
        <span class="nm"><b class="al">${esc(a.label)}</b>${changedHere(a, file) ? `<span class="ed"
          title="its text differs from the page's ${esc(file.name)}: this browser's copy (${file.edited ? 'edited here' : 'read from the disk'})` +
            ` replaces the page's file; Revert in the editor (✎) brings the page's back` +
            `">${file.edited ? 'edited' : 'changed'}</span>` : ''}</span>
        <span class="pr"><span class="ak k-${a.kind}">${a.kind}</span><code class="at"
          title="${esc(a.text || '')}\n— ${esc(file.name)}:${a.line}` +
            `\nsignals (the clock first): ${esc(sigs.join(' '))}` +
            `">${propParts(a.text || '').map(t => `<span class="pp">${esc(t)}</span>`).join(' ')}</code></span>
        ${bs.length === 1 ? `<span class="b1" data-b="${this.bindings.indexOf(bs[0])}" aria-live="polite">${this.bindHTML(bs[0])}</span>` : `<span
          class="b1"><span class="st bp">${bs.length ? `${bs.length}${bs.length < this.bindings.filter(b => b.assert === a.label).length ?
            ` of ${this.bindings.filter(b => b.assert === a.label).length}` : ''} bindings ↓` : 'unbound'}</span></span>`}
        <span class="ab"><button type="button" data-sv="bind" title="Bind to an instance: the modules where all its signals are">Bind…</button><button
          type="button" class="ic" data-sv="edit" aria-label="edit ${esc(a.label)}"
            title="Edit this assertion here: Apply parses it and evaluates its bindings again (ctrl+Enter)"${a.at ? '' : ' disabled'}>✎</button><button
              type="button" class="ic" data-sv="reload" aria-label="read ${esc(file.name)} again"
                title="Read ${esc(file.name)}` +
                  ` again from where it was loaded (Load file…): its assertions are parsed and evaluated again` +
                  `${SVA.source(file.name) ? '' : ' (not loaded from a file in this page yet: pick it once)'}` +
                  `">⟳</button><button type="button" class="ic" data-sv="del"` +
                  ` aria-label="remove ${esc(a.label)}"` +
                  ` title="Remove this assertion from the list (and its bindings)">✕</button></span>
        ${pick}${this.editing === a.label ? this.editHTML(a, file) : ''}${bs.length > 1 ? `<ul class="bnd">${bs.map(b => `<li
          data-b="${this.bindings.indexOf(b)}" aria-live="polite">${this.bindHTML(b)}</li>`).join('')}</ul>` : ''}</li>`;
    };
    el.innerHTML = `<div class="nh"><button type="button" class="tw" data-sv="tw" aria-expanded="${this.open}"
      aria-label="${this.open ? 'fold' : 'open'} the assertions">${this.open ? '▾' : '▸'} <b>Assertions</b></button><span
        class="muted">${all.length} loaded${this.v.S.svaShow != null || this.qMask() ? ` · ${this.drawn().length} shown on the waves` : ''}` +
          ` · click a line to go to it on the waves` +
          ` · drag a line onto a module in the names to bind it, or Bind…` +
          ` · kept in this browser</span><span class="svqh"></span>
      <button type="button" data-sv="watch" aria-pressed="${!!LIB.watching}"
        title="Watch the files read with ⟳: when one changes on the disk it is read, parsed and evaluated again` +
          ` (every second)${G.showOpenFilePicker ? '' : '; this browser cannot keep a file to watch'}` +
          `"${G.showOpenFilePicker ? '' : ' disabled'}` +
          `>Watch${LIB.watching && HANDLES.size ? ` (${HANDLES.size})` : ''}</button>
      <button type="button" data-sv="json" title="The bindings (and files) for the config file">JSON</button><button type="button" data-sv="clear"
        title="Forget this browser's files and bindings for this page (every viewer of it); the page's own come back">Clear</button>
      <span class="svx"><button type="button" data-sv="table" aria-pressed="${!!this.showTable}"
        title="One row per binding: counts, first and last failure, longest attempt, antecedent → consequent latency">Table</button><button type="button"
          data-sv="fails" aria-pressed="${!!this.showFails}" title="Every failed attempt by time; a row selects it on the waves">Failures</button><button
            type="button" data-sv="xmd" title="Download the report of this view's bindings as Markdown (the tables; every binding, whatever the search ` +
              `lists)">report.md</button><button type="button"
              data-sv="xjson" title="Download the results of this view's bindings with the page's meta` +
                ` (sva report reads it; every binding, whatever the search lists)">report.json</button></span></div>` +
      (this.open ? `<div class="svr" aria-live="polite"></div><div class="svw"${this.why ? '' : ' hidden'}>${this.why || ''}</div>` + (LIB.notes.length ?
        `<ul class="svn">${LIB.notes.map(n => `<li class="${n.err ? 'err' : 'warn'}">${esc(n.text)}</li>`).join('')}</ul>` : '') +
      (`<ol class="asv"><li class="hd" aria-hidden="true"><span>#</span><span>Assertion · property</span><span>Bound to · ` +
          `results</span><span></span></li>${list.map(line).join('')}${this.qOn() && !list.length ? `<li class="svq0 muted">${esc(this.qNone())}</li>` :
            ''}</ol>`) +
      (orphans.length ?
        (`<ul ` +
          `class="svn">${orphans.map(b => `<li
            class="warn">bind: no assertion '${esc(b.assert)}' is loaded (${esc(this.label(b.scope))})</li>`).join('')}</ul>`) : '') +
      `<textarea class="json" readonly${this.jsonOpen ? '' : ' hidden'} aria-label="assertion bindings as JSON"></textarea>` : '');
    this.qPut(qf);
    const nol = el.querySelector('ol.asv');
    if (nol && keep) { nol.style.height = keep.h; nol.scrollTop = keep.top; }
    if (this.jsonOpen) this.fillJSON();
    if (this.cur && this.bindings.includes(this.cur)) this.mark(this.cur);
    this.fillSummary(el.querySelector('.svr'));   // the last numbers until the new ones come
    this.summary();
  }
  // the report of this view's bindings (summary.rs through the engine): {meta, results} and the bindings in that order
  reportInput() {
    const bs = this.bindings.filter(b => outcome(b)), M = this.v.M;
    const meta = { title: `Assertions · ${this.v.opts.title || M.title || document.title || 'waveform'}`, dump: (M.src.meta && M.src.meta.waves) || '',
      page: G.location ? G.location.pathname.split('/').pop() : '',
      tool: `wavelens sva.js ${(G.WaveLens && G.WaveLens.version) || ''}`, date: localDate() };
    return { bs, input: { meta, results: bs.map(b => forReport(b.results)) } };
  }
  async report(format) {
    const { bs, input } = this.reportInput(), e = await SVA.engine();
    return Object.assign(e.call({ report: input, format }), { bs, input });
  }
  // totals, the table and the failure list (in place, after the list or the results changed)
  // once per task however many changes asked for it, and only when the results changed (resultsKey)
  summary() {
    if (this.sumQ) return;
    this.sumQ = true;
    queueMicrotask(() => {
      this.sumQ = false;
      const el = this.el.querySelector('.svr'); if (!el) return;
      const key = this.resultsKey();
      if (this.sum && key === this.sumKey) return;   // render() has filled it from this.sum already
      const n = ++this.sumN;
      this.report().then(r => {
        if (n !== this.sumN || !r.summary) return;
        this.sum = r; this.sumKey = key; this.fillSummary(this.el.querySelector('.svr'));
      }, () => {});
    });
  }
  // what the report depends on: the bindings with results, in order (a results document's identity is its version)
  resultsKey() { return this.bindings.length + ':' + this.bindings.filter(b => outcome(b)).map(b => resultsId(b.results)).join(','); }
  // totals always; the table and the failure list each in a box of its own (which: 'table' | 'fails' refills that one)
  fillSummary(el, which) {
    if (!el) return;
    if (!el.querySelector(':scope > .tot')) { el.innerHTML = '<p class="tot"></p><div class="svx-t"></div><div class="svx-f"></div>'; which = undefined; }
    const r = this.sum, v = this.v, bs = this.bindings;
    const loaded = [...LIB.byLabel.values()].filter(x => !this.hidden.has(x.a.label) && (!x.file.owners || x.file.owners.has(v.M.src))).length;
    const ev = bs.filter(b => outcome(b) && (b.state === 'bound' || b.state === 'dump')).length, cannot = bs.filter(b => b.state === 'cannot').length,
      bad = bs.filter(b => b.error).length;
    const not = [cannot && `${cannot} cannot bind`, bad && `${bad} error${bad === 1 ? '' : 's'}`].filter(Boolean).join(', ');
    let tot = `${loaded} loaded · ${ev} bound${not ? ` (${not})` : ''}`;
    if (this.qMask()) tot += ` · ${this.drawn().length} shown on the waves (Mask)`;
    else if (v.S.svaShow != null) tot += ` · ${this.drawn().length} shown on the waves (svaShow)`;   // the totals stay over every binding
    if (this.qOn()) tot = `<b class="svqt">${esc(this.qCount())}</b> · ` + tot;   // the search: how many it lists (the table and failures: its)
    const t = r && r.summary.assertions.length ? r.summary.totals : null;
    if (t) tot += (` · <b class="${t.with_failures ? 'c-fail' : ''}">${t.with_failures} with failures</b> · ${t.attempts} attempts: ${t.pass} pass, <span ` +
        `class="c-fail${t.fail ? '' : ' zero'}">${t.fail} fail</span>, ${t.vacuous} ` +
        `vacuous${t.disabled ? `, ${t.disabled} disabled` : ''}` +
          `${t.active ? `, ${t.active} active` : ''}${t.capped ? `, ${t.capped} capped (no verdict)` : ''}` +
          `${t.covers ? ` · ${t.covered} of ${t.covers} covers hit` : ''}`);
    el.querySelector(':scope > .tot').innerHTML = tot;
    const rows = t ? r.summary.assertions : [], hit = k => this.qOk(r.bs[k]);
    const bi = k => bs.indexOf(r.bs[k]);
    // the attempt of a failure by its start: one map per binding, made when asked
    const at = new Map(), att = (k, start) => {
      if (!at.has(k)) { const m = new Map(); outcome(r.bs[k]).attempts.forEach((a, i) => { if (a.result === 'fail' && !m.has(a.start)) m.set(a.start, i); });
        at.set(k, m); }
      return at.get(k).get(start) ?? -1;
    };
    if (which !== 'fails') {
      const box = el.querySelector(':scope > .svx-t');
      if (!this.showTable || !rows.length) box.innerHTML = '';
      else {
        const go = (k, e) => e ?
          (`<button type="button" class="lnk" data-sv="go" data-b="${bi(k)}" data-i="${att(k, e.start)}" ` +
            `title="${esc(e.note)}">${esc(e.time_fail || '')}</button>`) : '—';
        const notes = rows.flatMap((a, k) => (hit(k) ? a.notes || [] : []).map(n =>
          `<li class="warn"><code>${esc(a.name)}</code> ${esc(this.label(a.scope))}: ${esc(n)}</li>`));
        box.innerHTML =
          (`<div class="twr"><table ` +
            `class="svt"><thead><tr><th>Assertion</th><th>Scope</th><th>Attempts</th><th>Pass</th><th>Fail</th>` +
              `<th>Vacuous</th><th>Disabled</th><th>Active</th><th>Capped</th>` +
              `<th>First failure</th><th>Last failure</th><th>Longest</th>` +
              `<th title="antecedent → consequent, cycles, passing attempts">Latency min / avg / max</th></tr></thead><tbody>`) +
          rows.map((a, k) => {
            if (!hit(k)) return '';
            const s = a.stats, b = r.bs[k], cover = a.kind === 'cover', num = key => s[key] &&
              key !== 'vacuous' ? `<button type="button" class="cnum${b.only === key ? ' on' : ''}" data-sv="only" data-k="${key}">${s[key]}</button>` :
              String(s[key] ?? 0);
            return (`<tr data-b="${bi(k)}" class="${!cover && s.fail ? 'bad' : ''}"><td><code ` +
                `title="${esc(a.text)}">${esc(a.name)}</code>${cover ? ` <span
                  class="ak k-cover">cover: ${a.covered}</span>` : ''}</td><td>${esc(this.label(a.scope))}</td>` +
                    `<td>${s.attempts}</td><td>${num('pass')}</td><td>${cover ? '—' : num('fail')}</td>` +
                    `<td>${s.vacuous}</td><td>${num('disabled')}</td><td>${num('active')}</td><td>${num('capped')}</td>` +
                    `<td>${go(k, a.first_fail)}</td><td>${go(k, a.last_fail)}</td>` +
                    `<td>${a.longest ? a.longest.cycles : '—'}</td><td>${a.latency ? esc(a.latency.text) : '—'}</td></tr>`);
          }).join('') + `</tbody></table></div>${notes.length ? `<ul class="svn">${notes.join('')}</ul>` : ''}`;
      }
    }
    if (which !== 'table') {
      const box = el.querySelector(':scope > .svx-f');
      if (!this.showFails || !t) { box.innerHTML = ''; return; }
      const fs = r.summary.failures.filter(f => hit(f.row)), names = [...new Set(fs.map(f => f.name))], keep = this.failFilter || '';
      const shown = keep ? fs.filter(f => f.name === keep) : fs, max = Panel.MAX_FAILS, list = shown.slice(0, max);
      box.innerHTML = `<div class="svf"><b>Failures</b> <span
        class="muted">${shown.length}${keep ? ` of ${fs.length}` : ''}, by the time they were found · a row selects the attempt</span>
        <select data-sv="ffilter" aria-label="failures of"><option
          value="">every assertion</option>${names.map(n => `<option${n === keep ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select><button
            type="button" data-sv="fcopy" title="The rows as text, one per line (tab-separated)">Copy</button>` +
        (list.length ? `<div class="twr"><table
          class="svt"><thead><tr><th>#</th><th>Assertion</th>` +
            `<th>Scope</th><th>Failed at</th><th>Start</th>` +
            `<th>Reason</th><th>Note</th></tr></thead><tbody>` +
            `${list.map((f, j) =>
          `<tr data-b="${bi(f.row)}"><td>${j + 1}</td><td><button type="button" class="lnk" data-sv="go"
            data-i="${att(f.row, f.start)}">${esc(f.name)}</button></td><td>${esc(this.label(f.scope))}</td><td>${esc(f.time_fail || '')} <span
              class="muted">(cycle ${f.failed_at})</span></td><td>${esc(f.time || '')} <span
                class="muted">(cycle ${f.start})</span></td>` +
                  `<td>${esc(f.kind)}</td><td>${esc(f.note)}</td></tr>`).join('')}` +
                  `</tbody></table></div>` : '<p class="muted">none</p>') +
        (shown.length > max ? `<p class="muted more">… ${shown.length - max} more · narrow the list with the filter, or download report.md / report.json</p>` :
          '') + '</div>';
    }
  }
  failText() {
    const fs = (this.sum ? this.sum.summary.failures : []).filter(f => (!this.failFilter || f.name === this.failFilter) && this.qOk(this.sum.bs[f.row]));
    return ['assertion\tscope\tfailed at\tstart\treason\tnote', ...fs.map(f => [f.name, f.scope || '(top)', `${f.time_fail} (cycle ${f.failed_at})`,
      `${f.time} (cycle ${f.start})`, f.kind, f.note].join('\t'))].join('\n');
  }
  async download(kind) {
    try {
      const r = await this.report(kind === 'md' ? 'md' : undefined);
      const text = kind === 'md' ? r.text : JSON.stringify(r.input, null, 1);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: kind === 'md' ? 'text/markdown' : 'application/json' }));
      a.download = kind === 'md' ? 'report.md' : 'report.json';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      this.toast(`${a.download}: ${r.bs.length} binding${r.bs.length === 1 ? '' : 's'}`);
    } catch (err) { this.toast('no report: ' + err.message); }
  }
  jsonText() {
    const rows = l => l.map(x => '  ' + JSON.stringify(x)).join(',\n'), files = [...new Set(LIB.files.map(f => f.path))];
    return `"sva": ${JSON.stringify(files)},\n"bind": [\n${rows(this.bindJSON())}\n]`;
  }
  fillJSON() { const ta = this.el.querySelector('textarea.json'); if (ta) { ta.value = this.jsonText(); ta.rows = this.bindings.length + 4; } }
  pickHTML(a) {
    const cs = candidates(this.v, a);
    return `<div class="pick">${cs.length ? '<span class="muted">bind to</span>' + cs.map(S => `<button type="button" data-sv="to"
      data-scope="${esc(S)}">${esc(this.label(S))}</button>`).join('')
      : `<span class="no">no instance has ${esc(a.signals.map(s => s.name).join(', '))}</span>`}<button type="button" class="ic" data-sv="nopick"
        aria-label="close" title="Close">✕</button></div>`;
  }
  click(e) {
    const btn = e.target.closest('button[data-sv]');
    if (!btn) {   // a click on an assertion's line, not on its controls: go to it on the waves
      if (e.target.closest('button, input, select, textarea, a, .pick')) return;
      if (e.target.closest('b.sp, code.at') && String(G.getSelection && G.getSelection()).length) return;   // text selected to copy
      const li = e.target.closest('ol.asv li[data-a]'), one = e.target.closest('ul.bnd li[data-b]');
      if (!li) return;
      const b = one ? this.bindings[+one.dataset.b] : this.bindings.find(x => x.assert === li.dataset.a && this.qOk(x) && outcome(x) &&
        this.drawn().includes(x)) ||
        this.bindings.find(x => x.assert === li.dataset.a);
      if (b) this.reveal(b); else this.toast(`${li.dataset.a} is not bound: drag it onto a module, or Bind…`);
      return;
    }
    const act = btn.dataset.sv, li = btn.closest('[data-a]'), label = li && li.dataset.a, bl = btn.closest('[data-b]'), b = bl &&
      this.bindings[+bl.dataset.b];
    if (act === 'tw') { this.open = !this.open; this.render(); }
    else if (act === 'bind') { this.pick = this.pick === label ? null : label; this.pickFl = !!btn.closest('.svfl'); this.render(); }
    else if (act === 'nopick') { this.pick = null; this.render(); }
    else if (act === 'nowhy') this.unselect();
    else if (act === 'wt') this.v.setCursor(+btn.dataset.t);
    else if (act === 'to') { this.pick = null; this.bind(label, btn.dataset.scope); }
    else if (act === 'del') {
      const gone = this.bindings.filter(x => x.assert === label);
      this.hidden.add(label); this.bindings = this.bindings.filter(x => x.assert !== label);
      gone.filter(x => x.page).forEach(x => this.removed.add(bkey(x)));
      this.save(); this.render(); gone.forEach(x => this.changed(x, false)); this.redraw();
    }
    else if (act === 'edit') { this.editing = this.editing === label ? null : label; this.editText = this.editErr = null; this.render();
      if (this.editing) this.el.querySelector(`li[data-a="${CSS.escape(label)}"] textarea.src`)?.focus(); }
    else if (act === 'float') { const t = this.el.querySelector(`li[data-a="${CSS.escape(label)}"] textarea.src`), text = t ? t.value : null;
      this.editing = null; this.editText = this.editErr = null; this.render(); this.floatEdit(label); if (this.fl && text != null) { this.fl.text = text;
        this.flRender(); } }
    else if (act === 'noedit') { this.editing = null; this.editText = this.editErr = null; this.render(); }
    else if (act === 'apply') this.applyEdit(label);
    else if (act === 'revert') { const x = LIB.byLabel.get(label); this.editing = null; this.editText = this.editErr = null;
      if (x) SVA.revertFile(x.file.name).then(() => this.toast(`${x.file.name}: the page's file again`)); }
    else if (act === 'reload') { const x = LIB.byLabel.get(label); if (x) this.reloadFile(x.file.name); }
    else if (act === 'watch') { SVA.watch(!LIB.watching); this.toast(LIB.watching ?
      `watching ${HANDLES.size ? [...HANDLES.keys()].join(', ') : 'the files you read with ⟳'}` : 'not watching'); }
    else if (act === 'unbind' && b) this.unbind(b);
    else if (act === 'eval' && b) this.evaluate(b);
    else if (act === 'fail' && b) this.firstFail(b);
    else if (act === 'how' && b) this.toast(btn.title.replace(/\n/g, ' · '));
    else if (act === 'clear') clearAll();
    else if (act === 'table' || act === 'fails') { const k = act === 'table' ? 'showTable' : 'showFails'; this[k] = !this[k];
      btn.setAttribute('aria-pressed', this[k]); this.fillSummary(this.el.querySelector('.svr'), act); if (!this.sum) this.summary(); }
    else if (act === 'only' && b) { b.only = b.only === btn.dataset.k ? null : btn.dataset.k; this.renderB(b); this.redraw();
      this.fillSummary(this.el.querySelector('.svr'), 'table'); }
    else if (act === 'go' && b) this.select(b, +btn.dataset.i);
    else if (act === 'fcopy') { const t = this.failText(); try { navigator.clipboard.writeText(t).then(() => this.toast('failures copied'), () => {});
      } catch (err) { /* no clipboard */ } this.copied = t; }
    else if (act === 'xmd' || act === 'xjson') this.download(act === 'xmd' ? 'md' : 'json');
    else if (act === 'json') {
      this.jsonOpen = !this.jsonOpen;
      const ta = this.el.querySelector('textarea.json');
      ta.hidden = !this.jsonOpen; this.fillJSON();
      if (this.jsonOpen) { ta.select(); try { navigator.clipboard.writeText(ta.value).then(() => this.toast('JSON copied'), () => {});
        } catch (err) { /* select only */ } }
    }
  }
  // drag and drop: an assertion line onto a module row (or a signal row: its module) of the names column
  dragStart(e) {
    if (e.target.closest && e.target.closest('.sve')) return;   // text dragged in the editor
    const li = e.target.closest && e.target.closest('li[data-a]'); if (!li) return;
    const x = LIB.byLabel.get(li.dataset.a); if (!x) return;
    this.drag = { a: x.a, ok: new Map() };
    e.dataTransfer.setData('text/plain', x.a.label); e.dataTransfer.effectAllowed = 'link';
    const I = scopeInfo(this.v.M);
    for (const S of I.scopes) this.drag.ok.set(S, resolve(this.v, x.a, S));
    this.marked = [];
    for (const g of this.v.vis) {
      if (g.type !== 'group') continue;
      const S = I.abs.get(g); if (S == null) continue;
      const r = this.drag.ok.get(S) || resolve(this.v, x.a, S);
      this.v.rowClass(g, r.ok ? 'sva-ok' : 'sva-no').rowTitle(g, r.ok ? `drop: bind ${x.a.label} to ${S}` :
        `cannot bind: ${[...r.missing, ...r.errors].join(', ')}`);
      this.marked.push(g);
    }
    this.v.root.classList.add('sva-drag');
  }
  dragEnd() {
    if (!this.drag) return;
    for (const g of this.marked || []) this.v.rowClass(g, 'sva-ok', false).rowClass(g, 'sva-no', false).rowClass(g, 'sva-over', false).rowTitle(g, null);
    this.marked = null; this.v.root.classList.remove('sva-drag'); this.hoverRow = null;
    setTimeout(() => { this.drag = null; }, 0);
  }
  dropTarget(e) {
    if (!this.drag) return null;
    const r = this.v.rowAt(e.target); if (!r || r.type === 'space') return null;
    const I = scopeInfo(this.v.M);
    const S = r.type === 'group' ? I.abs.get(r) : I.of.get(r);
    if (S == null) return null;
    const res = this.drag.ok.get(S) || resolve(this.v, this.drag.a, S);
    return { row: r, scope: S, ok: res.ok, res };
  }
  hover(t) { if (this.hoverRow) this.v.rowClass(this.hoverRow, 'sva-over', false); this.hoverRow = t && t.row; if (t) this.v.rowClass(t.row, 'sva-over'); }
  drop(t) {
    const a = this.drag ? this.drag.a : null; if (!a) return;
    if (!t.ok) { this.toast(`cannot bind ${a.label} to ${this.label(t.scope)}: ${[...t.res.missing, ...t.res.errors].join(', ')}`); return; }
    if (this.bind(a.label, t.scope)) this.toast(`${a.label} bound to ${this.label(t.scope)}`);
  }
}
// Clear: this browser forgets its files and the bindings of every viewer of the page; the page's own come back
function clearAll() {
  store.set(FILES_KEY, null);
  LIB.files = LIB.files.filter(f => f.origin !== 'local');
  LIB.files.forEach(f => { if (!DATA.files.some(p => p.name === f.name && p.parsed) && !f.owners) f.parsed = null; });
  for (const p of LIB.panels) {
    store.set(p.key, null);
    p.saved = {}; p.hidden.clear(); p.removed.clear();
    const old = p.bindings, page = pageBinds(p.v.M);
    p.bindings = page.map(x => ({ assert: x.assert, scope: x.scope, results: x.results || null, page: true, ...(x.error ? { error: x.error } : {}) }));
    old.forEach(b => p.changed(b, false)); p.redraw();
  }
  reparse();
}
Panel.WHY_CYCLES = 64;   // columns of Why at most (a longer attempt: its first cycles)
Panel.MAX_FAILS = 500;   // rows of the Failures list (the rest: the filter, report.md, report.json)
SVA.panels = () => [...LIB.panels];

/* ---------------- the panel's search: its field ⌕ and Mask (svaQuery), kept in this browser and in the state ---------------- */
const QUERY_TIP = 'Find assertions: every word holds, a,b one of them, !word not; * ? mask the whole (else a part of it), any case · ' +
  'apb_*: the label · @PREADY, @*.u_apb.p*: a signal, by its name in the source or its full path · in:*.u_dma*: the instance · ' +
  'is:fail pass vacuous cover assert assume unbound error capped running · the list, Table and Failures show what it finds, Mask the waves too; ' +
  'Enter, ]a [a walk them; / in the panel: here, Esc: empty';
Object.assign(Panel.prototype, {
  // the field, Mask and what they say: one element over every render (typing keeps its place); the query this browser
  // keeps, else the setting svaFilter ({query, mask} or a query)
  qInit() {
    const v = this.v;
    this.q = filterOf(store.get(this.key + ':filter')) || filterOf(v.S.svaFilter) || { query: '', mask: false }; this.Q = svaQuery(this.q.query);
    const box = this.qBox = document.createElement('span'); box.className = 'svq';
    box.innerHTML = (`<input type="search" class="svqf" spellcheck="false" autocomplete="off" placeholder="name* @signal in:scope is:fail" ` +
      `aria-label="find assertions" title="${esc(QUERY_TIP)}"><button type="button" data-sv="qmask" aria-pressed="false" ` +
      'title="Mask: on the waves only the assertions found (over svaShow); ]a [a walk them either way">Mask</button>' +
      '<span class="svqn" aria-live="polite"></span><span class="svqe" role="alert"></span>');
    this.qEl = box.querySelector('input'); this.qEl.value = this.q.query;
    this.qEl.addEventListener('input', () => this.setFilter({ query: this.qEl.value }, { typed: true }));
    this.qEl.addEventListener('keydown', e => {   // Esc: empty (empty: out of it); Enter: the next match on the waves (]a), shift: the previous
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (this.qEl.value) this.setFilter({ query: '' }); else this.qEl.blur(); }
      else if (e.key === 'Enter') { e.preventDefault(); this.stepAssert(e.shiftKey ? -1 : 1); }
    });
    box.addEventListener('click', e => { if (e.target.closest('[data-sv=qmask]')) this.setFilter({ mask: !this.q.mask }); });
    this.el.addEventListener('keydown', e => {   // "/" in the panel (not in a field): the search
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.target.closest('input, textarea, select')) return;
      e.preventDefault(); this.qEl.focus(); this.qEl.select();
    });
    if (v.extraState) v.extraState.push({ key: 'svaFilter', get: () => this.qState(), set: x => this.setFilter(filterOf(x) || { query: '', mask: false }) });
  },
  qState() { return this.q.query || this.q.mask ? { query: this.q.query, mask: this.q.mask } : null; },
  // o: {query?, mask?}; typed: from the field (its text as typed, the waves after a pause)
  setFilter(o, opt = {}) {
    const was = this.qMask(), q = { query: o.query !== undefined ? String(o.query == null ? '' : o.query).trim() : this.q.query,
      mask: o.mask !== undefined ? !!o.mask : this.q.mask };
    this.q = q; this.Q = svaQuery(q.query);
    if (!opt.typed && this.qEl.value.trim() !== q.query) this.qEl.value = q.query;
    store.set(this.key + ':filter', this.qState());
    this.render();
    if (!was && !this.qMask()) { this.jumps(); return; }   // the waves as they were
    clearTimeout(this.qT);
    const go = () => { if (this.selA && !this.drawn().includes(this.selA.b)) this.dropSel(); this.redraw(); };
    if (opt.typed) this.qT = setTimeout(go, 150); else go();
  },
  qOn() { return !!this.Q && this.Q.terms.length > 0; },   // (none before qInit)
  qMask() { return this.qOn() && this.q.mask ? this.Q : null; },
  itemOf(b) { const x = LIB.byLabel.get(b.assert); return queryItem(x && x.a, b); },
  qOk(b) { return !b || !this.qOn() || queryMatch(this.Q, this.itemOf(b)); },
  // an assertion of the list is listed: one of its bindings matches; bound nowhere: it does
  qShown(a) {
    const bs = this.bindings.filter(b => b.assert === a.label); return bs.length ? bs.some(b => this.qOk(b)) : queryMatch(this.Q, queryItem(a, null)); },
  qAll() { return [...LIB.byLabel.values()].filter(x => !this.hidden.has(x.a.label) && (!x.file.owners || x.file.owners.has(this.v.M.src))); },
  // bindings a search by results cannot judge yet (being evaluated, or not yet)
  qPending() {
    return this.qOn() && this.Q.needs ? this.bindings.filter(b => b.running || ((!b.state || b.state === 'bound') && !outcome(b) && !b.error)).length : 0;
  },
  qCount() {
    const all = this.qAll(), n = all.filter(x => this.qShown(x.a)).length, p = this.qPending(), nb = this.bindings.filter(b => this.qOk(b)).length;
    if (!n && p) return `still evaluating (${p} binding${p === 1 ? '' : 's'} without results yet)`;
    return `${n} of ${all.length} match${nb && nb !== n ? ` (${nb} binding${nb === 1 ? '' : 's'})` : ''}${p ? ` · still evaluating ${p}` : ''}`;
  },
  qNone() { const p = this.qPending();
    return p ? `still evaluating: ${p} binding${p === 1 ? '' : 's'} without results yet` : `no assertion matches ${this.Q.text}`; },
  qShow() {
    const b = this.qBox; if (!b) return;
    b.querySelector('[data-sv=qmask]').setAttribute('aria-pressed', !!this.q.mask);
    b.querySelector('.svqn').textContent = this.qOn() ? this.qCount() : '';
    const n = this.Q.errors.length;
    b.querySelector('.svqe').textContent = n ? `${this.Q.errors.join(' · ')} — not filtered by ${n === 1 ? 'it' : 'them'}` : '';
  },
  // render: the field's focus and selection before, the field in its place after
  qFocus() { const f = this.qEl; return f && f.isConnected && document.activeElement === f ? [f.selectionStart, f.selectionEnd] : null; },
  qPut(f) {
    const h = this.el.querySelector('.svqh'); if (h && this.qBox) h.replaceWith(this.qBox);
    if (f) { this.qEl.focus({ preventScroll: true }); try { this.qEl.setSelectionRange(f[0], f[1]); } catch (e) { /* a search field may not */ } }
    this.qShow();
  },
  qLater() { if (this.qQ) return; this.qQ = true; queueMicrotask(() => { this.qQ = false; this.render(); }); },
  // the names' menu: Assertions on this signal
  onSignal(full) {
    this.open = true; this.setFilter({ query: '@' + full });
    this.el.scrollIntoView({ block: 'nearest' }); this.qEl.focus({ preventScroll: true });
    this.toast(`@${full}: ${this.qCount()}`);
  },
  // a binding's (or an assertion's, bound nowhere) line of the command sva
  qEntry(a, b) {
    const o = b && outcome(b), is = queryIs(a, b), sig = b ? Object.assign({}, (o && o.signals) || {},
      Object.fromEntries(Object.entries((b.res && b.res.map) || {}).map(([n, r]) => [n, r.full]))) :
      Object.fromEntries((a ? a.signals : []).map(s => [s.name, null]));
    const state = !b ? 'unbound' : b.running ? 'running' : is.has('error') ? 'error' : o ? ['fail', 'pass', 'vacuous'].find(w => is.has(w)) : 'pending';
    return { assert: a ? a.label : b.assert, scope: b ? b.scope || '' : null, signals: sig, state, counts: o ? Object.assign({}, o.stats) : null };
  },
  // the command sva: {filter?, mask?} set (checked by the command), -> what it finds now
  command(a) {
    if (a.filter !== undefined || a.mask !== undefined) this.setFilter({ ...(a.filter !== undefined ? { query: a.filter } : {}), ...(a.mask !== undefined ?
      { mask: a.mask } : {}) });
    const out = [];
    for (const { a: x } of this.qAll()) {
      const bs = this.bindings.filter(b => b.assert === x.label);
      if (!bs.length) { if (!this.qOn() || queryMatch(this.Q, queryItem(x, null))) out.push(this.qEntry(x, null)); }
      else for (const b of bs) if (this.qOk(b)) out.push(this.qEntry(x, b));
    }
    for (const b of this.bindings) if (!LIB.byLabel.has(b.assert) && this.qOk(b)) out.push(this.qEntry(null, b));
    const p = this.qPending();
    return { filter: this.q.query, mask: this.q.mask, errors: this.Q.errors.slice(), count: out.length, matches: out, ...(p ? { evaluating: p } : {}),
      drawn: this.drawn().length };
  },
});

/* ---------------- expressions: virtual signals and search (stage 10) ---------------- */
// An expression of the waves ("PSEL && !PREADY", "@(posedge PCLK) $rose(req)") is parsed and valued by the engine
// (`exprs` request): names from the scope it was written in up to the top (a full path too); with a clock it is
// sampled at the clock's edges like an assertion, without one it is valued after every change of its signals.
const CLOCKED = /^\s*@\s*\(\s*(posedge|negedge|edge)?\s*([A-Za-z_][\w$.]*)\s*\)\s*([\s\S]+)$/;
function splitClock(text) {
  const m = CLOCKED.exec(text);
  return m ? { clock: { edge: m[1] || 'posedge', signal: m[2] }, body: m[3].trim() } : { clock: null, body: String(text).trim() };
}
// the one module at the top of a dump (a testbench): its signals need no path; null: none, or several
const soleTop = I => { const t = I.scopes.filter(s => s && parts(s).length === 1 && s !== I.root); return t.length === 1 ? t[0] : null; };
// names in scope S of model M, each from S up to the root, else as a path from the top -> {map: {name: row}, missing, errors}
function resolveUp(M, pfx, names, S) {
  const I = scopeInfo(M), map = {}, missing = [], errors = [];
  for (const n of names) {
    let hit = null;
    for (let s = S; ; s = parent(s)) { hit = lookup(I, s, n, pfx); if (hit || !s || s === I.root) break; }
    hit = hit || lookup(I, I.root, n, pfx) || lookup(I, '', n, pfx) || (soleTop(I) != null && lookup(I, soleTop(I), n, pfx));
    if (!hit) missing.push(n);
    else if (hit.many) errors.push(`${n} (ambiguous: ${hit.many.map(r => r.full).join(' or ')})`);
    else map[n] = hit.row;
  }
  return { map, missing, errors };
}
// the value of row r after the changes at each time (the engine's columns: values just before are for a clock)
function atColumn(r, times) {
  const out = new Array(times.length), a = r.tr;
  let k = -1;
  for (let i = 0; i < times.length; i++) { while (k + 1 < a.length && a[k + 1].t <= times[i]) k++; out[i] = rowValue(r, a[k]); }
  return out;
}
// an engine value (a number, "h…", binary digits with x) as a "tv" value of width w
function tvValue(v, w) {
  if (w === 1) return v === 1 || v === '1' ? '1' : v === 0 || v === '0' ? '0' : 'x';
  if (typeof v === 'number') return v.toString(16);
  const s = String(v);
  if (/^h/i.test(s)) return s.slice(1).toLowerCase();
  const b = s.padStart(Math.ceil(s.length / 4) * 4, s[0] === 'x' || s[0] === 'z' ? s[0] : '0');
  let h = '';
  // a nibble all z is z, one with an x or a partial z is x (hexOf of wavelens.js, as GTKWave)
  for (let i = 0; i < b.length; i += 4) { const n = b.slice(i, i + 4); h += /^z{4}$/i.test(n) ? 'z' : /[xz]/i.test(n) ? 'x' : parseInt(n, 2).toString(16); }
  // a nibble of known bits and x / z: "'b" and the w bits, as the readers write it (vcdHex), so no known bit becomes x
  const bw = (s.length >= w ? s.slice(s.length - w) : s.padStart(w, b[0])).toLowerCase(), I = G.WaveLens && G.WaveLens.internal;
  return w > 1 && !/^x+$|^z+$/.test(bw) && I && I.mixedBits(bw) ? "'b" + bw : h;
}
const truthy = v => (typeof v === 'number' ? v !== 0 : /^h/i.test(v) ? /[1-9a-f]/i.test(v) : /1/.test(String(v)));
const MAX_TIMES = 2e6;
// what an expression {text, scope} of model M reads: parsed, its names found -> {clock, body, files, signals, rows} | {err}
async function exprNames(M, pfx, x) {
  const { clock, body } = splitClock(x.text), eng = await SVA.engine(), files = SOURCES();
  const info = eng.call({ files, exprs: [body] });
  const e = info.exprs ? info.exprs[0] : { errors: (info.errors || []).map(r => r.msg) };
  if (e.errors) return { err: e.errors[0] };
  const res = resolveUp(M, pfx, e.signals.map(s => s.name).concat(clock ? [clock.signal] : []), x.scope || '');
  if (res.missing.length || res.errors.length) {
    // a label of an enum is no name of the language here (the dump has it, no source does): said how to write it (B-85)
    const hint = res.missing.map(n => {
      for (const r of [...Object.values(res.map), ...M.rows]) {
        const t = r.type === 'sig' && r.enum, k = t && Object.keys(t).find(k => String(t[k]) === n);
        if (k != null && k !== false) return `${n} is a label of ${r.name} (${k}): write ${r.name} == ${k}`;
      }
      return '';
    }).filter(Boolean);
    return { err: res.errors.concat(res.missing.length ? [`not found: ${res.missing.join(', ')}`] : [], hint).join('; ') };
  }
  const txt = Object.entries(res.map).filter(([, r]) => r.kind === 'real' || r.kind === 'string');   // B-80 of review 2026-11-22
  if (txt.length) return { err: txt.map(([n, r]) => `${n} is a ${r.kind}: an expression reads bits, not a ${r.kind}'s text`).join('; ') };
  return { clock, body, files, eng, signals: e.signals, rows: res.map };
}
// expression {text, scope} of model M -> {text, times, values, width, map, spans, stat} | {err}; need(rows): a large dump
// read as it is needed (view.need)
async function valueOf(M, pfx, x, need) {
  const p = await exprNames(M, pfx, x); if (p.err) return p;
  const { clock, body, files, eng, signals, rows } = p;
  if (need) await need(Object.values(rows));
  for (const [n, r] of Object.entries(rows)) { const b = notInB(r); if (b) return { err: `${n} is not in ${b} (compare: B shown)` }; }   // (B-08)
  const sm = rowSampler(rows);
  let times, col;
  if (clock) { times = sm.edges(clock.signal, clock.edge) || []; col = n => sm.column(n, times); }
  else {
    const all = new Set([M.t0]);
    for (const s of signals) for (const o of rows[s.name].tr) all.add(o.t);
    times = [...all].sort((a, b) => a - b); col = n => atColumn(rows[n], times);
  }
  if (times.length > MAX_TIMES) return { err: `${times.length} changes: give it a clock, @(posedge clk) …` };
  const trace = { cycles: times.length, times: [], signals: {}, widths: {}, ranges: {} };
  for (const s of signals) { trace.signals[s.name] = col(s.name); const w = rowWidth(rows[s.name]), g = rowRange(rows[s.name]);
    if (w) trace.widths[s.name] = w; if (g) trace.ranges[s.name] = g; }
  const out = eng.call({ files, exprs: [body], trace }).exprs[0];
  if (out.errors) return { err: out.errors[0] };
  const res = { text: (clock ? `@(${clock.edge} ${clock.signal}) ` : '') + out.text, times, values: out.values, width: out.width || 1, map: rows };
  res.spans = stretches(res, M.t1);
  res.stat = spanStat(res.spans, M.t1 - M.t0);
  return res;
}
// the times where it becomes true (a match of the search)
function matches(res) {
  const out = [];
  let was = false;
  res.values.forEach((v, i) => { const t = truthy(v); if (t && !was) out.push(res.times[i]); was = t; });
  return out;
}
// the stretches of time it holds: [[from, to], …] by time, the last to `end` when it still holds there
function stretches(res, end) {
  const out = [];
  let at = null;
  res.values.forEach((v, i) => { const t = truthy(v), now = res.times[i];
    if (t && at == null) at = now; else if (!t && at != null) { out.push([at, now]); at = null; } });
  if (at != null) out.push([at, Math.max(end, at)]);
  return out;
}
// the numbers of a list of stretches: how many, the time they take (its share of `whole`), the first and last start, the
// shortest and the longest
function spanStat(S, whole) {
  const len = S.map(([a, b]) => b - a), time = len.reduce((a, b) => a + b, 0);
  return { n: S.length, time, share: whole > 0 ? time / whole : 0, first: S.length ? S[0][0] : null, last: S.length ? S[S.length - 1][0] : null,
    min: S.length ? len.reduce((a, b) => Math.min(a, b)) : null, max: S.length ? len.reduce((a, b) => Math.max(a, b)) : null };
}
// a row that draws the values like a signal ("tv")
function fillRow(row, res) {
  const w = res.width, tv = res.values.map((v, i) => [res.times[i], tvValue(v, w)]);
  const r0 = G.WaveLens.parse({ signal: [{ name: row.name, tv, width: w }] }).rows.find(r => r.type === 'sig');
  Object.assign(row, { tr: r0.tr, gaps: r0.gaps, width: r0.width, tv: true });
}
// An item of the list as a config, a saved state or the expr command gives it -> {text, scope, label, color, on, row, mark, gap,
// measure, count}. A text alone (or an object without "row") draws its row, as "exprs" always did; new ones here say row: false.
// gap: the waves cut to its matches, with the others' that have it. measure, count: below (its measures).
const MARK_KINDS = ['band', 'line', 'strip'];
// Its measures: an arrow from each match to the next one's start ("next") or over each match ("each"), in a lane of its own over
// its row ƒ, with the time between its ends and, with count, how many edges of another signal fall in it — rise, fall, edge (either)
// or change (a bus: its changes), counted in (start, end]. The times are the dump's: the gaps cut the arrow as they cut the
// waves, never its time or its count. count: "clk", "clk:fall" or {signal, edge}; its edge left out: rise of a bit, change of a bus.
const MEASURE_KINDS = ['next', 'each'], COUNT_EDGES = ['rise', 'fall', 'edge', 'change'];
const EDGE_MARK = { rise: '↑', fall: '↓', edge: '↕', change: '×' };
function countNorm(c) {
  if (c == null || c === '' || c === false) return null;
  if (typeof c === 'string') {
    const m = /^\s*(.*?)\s*(?::\s*(rise|fall|edge|change))?\s*$/.exec(c);   // (a line break: no match, review 2026-12-02 B-05)
    return m && m[1] ? { signal: m[1], edge: m[2] || null } : null;
  }
  if (typeof c === 'object' && !Array.isArray(c) && typeof c.signal === 'string' && c.signal.trim() && !/\n/.test(c.signal)) {
    return { signal: c.signal.trim(), edge: COUNT_EDGES.includes(c.edge) ? c.edge : null }; }
  return null;
}
const measureNorm = m => (MEASURE_KINDS.includes(m) ? m : m === true ? 'next' : null);
const exprText = t => String(t == null ? '' : t).trim().replace(/[;\s]+$/, '');
function exprNorm(x) {
  const o = typeof x === 'string' ? { expr: x } : x || {}, color = o.color && U.colorOk ? U.colorOk(o.color) : o.color;
  return { text: exprText(o.expr ?? o.text), scope: o.scope || '', label: o.label != null ? String(o.label) : '', color: color || null, on: o.on !== false,
    row: o.row !== false || !!measureNorm(o.measure), mark: MARK_KINDS.includes(o.mark) ? o.mark : 'band', gap: !!o.gap, measure: measureNorm(o.measure),
    count: countNorm(o.count) };   // (a measure is drawn over its row: row false with one is a row, review 2026-12-02 B-12)
}
// …and back, what is as the defaults left out: a text alone when nothing else is said (tools/viewedit.py expr_json)
function exprJSON(x) {
  const o = Object.fromEntries(Object.entries({ expr: x.text, scope: x.scope, label: x.label, color: x.color, on: x.on ? null : false,
    row: x.row ? null : false, mark: x.mark === 'band' ? null : x.mark, gap: x.gap ? true : null, measure: x.measure || null,
    count: x.count ? (x.count.edge ? { signal: x.count.signal, edge: x.count.edge } : x.count.signal) : null }).filter(([, v]) => v != null && v !== ''));
  return Object.keys(o).length === 1 ? x.text : o;
}
const exprLine = x => x.text.replace(/\s+/g, ' ');
// the colour of the expression at place i of its list when it has none of its own
const EXPR_COLORS = ['#d9822b', '#2f9e8f', '#8e6bd8', '#d6457a', '#5b8def', '#7aa32c', '#c0584a', '#3aa0c9'];
const exprColor = (x, i) => x.color || EXPR_COLORS[i % EXPR_COLORS.length];
// what it marks on the waves (view.extraMarks, paintTimeMarks): the ones on, valued, in the order of the list
const exprMarks = (list, cur) => list.map((x, i) => (x.on && x.res && x.res.spans ? { spans: x.res.spans, color: exprColor(x, i), label: x.label, mark: x.mark,
  on: x === cur, tip: `ƒ ${x.label || exprLine(x)}` } : null)).filter(Boolean);
// what the gaps keep of a list (view.extraKeep): the stretches of the ones with ✂, together
const exprKeeps = list => U.mergeSpans(list.flatMap(x => (x.gap && x.res && x.res.spans) || []));
// a line with ✂ that has something to keep: its matches, or its value not come yet (an error, never true: the gaps were forced on
// and cut nothing, not a word; review 2026-11-23 B-07)
const exprCuts = x => x.gap && !(x.res && (x.res.err || !(x.res.spans && x.res.spans.length)));
// the signal a count names: from the expression's module up to the top, as its own names, else a name or the end of a path (of
// several the one nearest the top) -> its row; none, or more than one: an error
function countRow(M, scope, name, pfx) {
  const n = String(name || '').trim(); if (!n) throw new Error('count: the signal whose edges it counts (clk, clk:fall)');
  const pool = M.rows.filter(r => r.type === 'sig' && r.tr && !r.same && !r.x);
  // a copy (data#2, a slice) by its own path only: its signal's are the signal's (review 2026-12-02 M-03)
  const paths = r => (r.dupOf ? [r.full] : [r.full, r.src && r.src.path, r.src && r.src.abs].filter(Boolean));
  const at = p => pool.find(r => paths(r).includes(p));
  for (let s = scope || ''; ; s = parent(s)) { const r = at(s ? s + '.' + n : n); if (r) return r; if (!s) break; }
  let hit = pool.filter(r => (r.name === n && !r.dupOf) || paths(r).some(p => p.endsWith('.' + n)));
  if (hit.length > 1) { const d = r => r.full.split('.').length, top = Math.min(...hit.map(d)); hit = hit.filter(r => d(r) === top); }
  if (hit.length === 1) return hit[0];
  if (hit.length) throw new Error(`count: "${n}" is more than one signal: ${hit.slice(0, 4).map(r => r.full).join(', ')} — give more of its path`);
  // as the expression's own names are found: the prefixes Names ignores (valid for i_valid; review 2026-12-02 A-02)
  if (pfx && pfx.length) { const h = resolveUp(M, pfx, [n], scope || '').map[n]; if (h && pool.includes(h)) return h; }
  const e = /:\s*(\w+)$/.exec(n);   // clk:up — an edge that is none (I-02)
  if (e && !COUNT_EDGES.includes(e[1])) throw new Error(`count: the edge is ${COUNT_EDGES.join(', ')}, not ${JSON.stringify(e[1])}`);
  throw new Error(`count: no signal "${n}"`);
}
// the edge it counts on that row: given, else rise of a bit and change of a bus (a bus has no rise)
// a row of values that are no bits (a string, a real, a WaveJSON data row): its changes only (review 2026-12-02 B-11)
const valueRow = r => !!(r.kind === 'string' || r.kind === 'real' || ((r.width || 1) === 1 && r.tr && r.tr.some(o => o.k === '=')));
function countEdge(r, e) {
  const w = r.width || 1, v = w === 1 && valueRow(r), k = e || (w > 1 || v ? 'change' : 'rise');
  if (!COUNT_EDGES.includes(k)) throw new Error(`count: the edge is ${COUNT_EDGES.join(', ')}, not ${JSON.stringify(e)}`);
  if (w > 1 && k !== 'change') throw new Error(`count: ${r.name} is a bus (${w} bits): it counts its changes (change), not ${k}`);
  if (v && k !== 'change') throw new Error(`count: ${r.name} holds values, not a bit: it counts its changes (change), not ${k}`);
  return k;
}
// the times of a row's edges of a kind (after its first value), kept by its changes
const EDGE_TIMES = new WeakMap();
function edgeTimes(r, kind) {
  let m = EDGE_TIMES.get(r.tr); if (!m) EDGE_TIMES.set(r.tr, (m = new Map()));
  if (!m.has(kind)) {
    // (bits first: a value partly x / z has the hex x, two of them differ in their bits only, review 2026-12-02 B-02)
    const out = [], ed = kind === 'rise' ? 'posedge' : kind === 'fall' ? 'negedge' : 'edge', val = o => o.bits ?? o.raw ?? o.hex ?? o.v;
    for (let i = 1; i < r.tr.length; i++) {
      const p = r.tr[i - 1], o = r.tr[i];
      if (kind === 'change' ? o.k !== p.k || (o.k === '=' && val(o) !== val(p)) : U.isEdge(ed, p.k, o.k)) out.push(o.t);
    }
    m.set(kind, out);
  }
  return m.get(kind);
}
// how many of the sorted times ts fall in (a, b]
function countIn(ts, a, b) {
  const le = t => { let lo = 0, hi = ts.length; while (lo < hi) { const k = (lo + hi) >> 1; if (ts[k] <= t) lo = k + 1; else hi = k; } return lo; };
  return le(b) - le(a);
}
// a counted row whose changes are not all held (a large dump: not read, a summary, a window; a field or a copy: its signal's) — its
// counts are not known until it is read whole (review 2026-12-02 B-06, B-15)
const unreadRow = r => { const q = r.dupOf || r.of || r; return !!(r.lazy || q.lazy || q.sum || q.part || r.part); };
// a row a compare shows B on that B has not got (review 2026-12-02 B-08): its name, else null
const notInB = r => { const q = r && (r.dupOf || r.of || r); return (q && q.notInB) || (r && r.notInB) || null; };
// an expression's measures over model M -> {iv: [[from, to, count | null]], row, edge, err, stat, cut} | null (no measure, no value
// yet); count null: the row not read (a large dump: m.unread) or the count's error (err). A last match that still holds at the
// dump's end is cut there: its arrow drawn, its time and count left out of the numbers (cut: 1; review 2026-12-02 B-03)
function measureOf(M, x, pfx) {
  const r = x.res; if (!x.measure || !r || r.err || !r.spans) return null;
  const S = r.spans, iv = x.measure === 'each' ? S.map(([a, b]) => [a, b]) : S.slice(1).map((q, i) => [S[i][0], q[0]]);
  const o = { iv, row: null, edge: null, err: null, unread: false, cut: 0 };
  if (x.count) {
    try { o.row = countRow(M, x.scope, x.count.signal, pfx); o.edge = countEdge(o.row, x.count.edge); } catch (e) { o.err = e.message; o.row = null; }
    const b = o.row && notInB(o.row);
    if (b) { o.err = `count: ${o.row.name} is not in ${b}`; o.row = null; }
    o.unread = !!(o.row && unreadRow(o.row));
    const ts = o.row && !o.unread ? edgeTimes(o.row, o.edge) : null;
    for (const v of iv) v.push(ts ? countIn(ts, v[0], v[1]) : null);
  }
  const last = S.length && r.values && r.values.length && truthy(r.values[r.values.length - 1]) && S[S.length - 1][1] >= M.t1;
  const whole = x.measure === 'each' && last ? iv.slice(0, -1) : iv;
  o.cut = iv.length - whole.length;
  const min = a => (a.length ? a.reduce((p, q) => Math.min(p, q)) : null), max = a => (a.length ? a.reduce((p, q) => Math.max(p, q)) : null);
  const d = whole.map(([a, b]) => b - a), c = o.row ? whole.map(v => v[2]).filter(n => n != null) : [];
  o.stat = { n: iv.length, min: min(d), max: max(d), mean: d.length ? d.reduce((p, q) => p + q, 0) / d.length : null };
  if (c.length) o.stat.count = { min: min(c), max: max(c), total: c.reduce((p, q) => p + q, 0) };
  return o;
}
// the lane over its row ƒ its arrows are drawn in
const measureLane = x => 'xm:' + x.text;
// an arrow's texts, the longest first: its time ("3T" on waves without time) and the count with its edge and signal ("?": not read
// yet), then shorter ones for a short arrow (the count without the name, the time alone)
function measureLabels(timed, x, m, v) {
  const dt = v[1] - v[0], t = timed ? G.WaveLens.fmtExact(dt) : (Math.round(dt * 1000) / 1000) + 'T';
  if (!x.count) return [t];
  const n = v[2] == null ? '?' : v[2], e = m.row ? EDGE_MARK[m.edge] : '';
  return [`${t} · ${n}${e}${m.row ? m.row.name : ''}`, `${t} · ${n}${e}`, `${n}${e}`];
}
// its arrows, as an overlay of its row ƒ: in the lane over it (else along the row's top), from each start to each end in sight
// through the gaps as the waves are cut, a head at an end in sight, the text in the middle where it fits (st: the list's
// state — meas(x), color(x), timed, laneH)
function measurePaint(r, st) {
  return (P, o) => {
    const x = r.x, m = x && st.meas ? st.meas(x) : null, q = o.pos.get(r); if (!m || !m.iv.length || !q) return;
    const LH = st.laneH || 16, id = measureLane(x); let y = null;
    for (const p of o.pos.values()) {
      if (p.row.type === 'lane' && Math.abs(p.y + p.h - q.y) < 1) { const k = p.row.ids.indexOf(id); if (k >= 0) y = p.y + LH * k + LH / 2; }
    }
    if (y == null) y = q.y + 5;
    const c = (st.color && st.color(x)) || 'acc', { X, tA, tB } = o, iv = m.iv, fade = P.fade;
    // dimmed with its row while something else is highlighted (review 2026-12-02 I-03) — not the one picked: its own signals lit
    if (o.fade && !(st.cur && st.cur() === x)) P.fade = o.fade(r);
    const head = (hx, s) => P.path([['M', hx, y], ['L', hx + s * 6, y - 3], ['L', hx + s * 6, y + 3], ['Z']], { fill: c });
    let lo = 0, hi = iv.length; while (lo < hi) { const k = (lo + hi) >> 1; if (iv[k][1] < tA) lo = k + 1; else hi = k; }   // the first that ends in sight
    let n = 0, small = 0;
    for (let k = lo; k < iv.length && iv[k][0] <= tB && n < 4000; k++) {
      const v = iv[k], a = Math.max(v[0], tA), b = Math.min(v[1], tB), p = X(a), e = X(b); if (e - p < 2) { small++; continue; }
      n++;
      P.path([['M', p, y], ['L', e, y]], { stroke: c, w: 1 });
      if (v[0] >= tA) { P.path([['M', p, y - 4], ['L', p, y + 4]], { stroke: c, w: 1 }); if (e - p > 14) head(p, 1); }
      if (v[1] <= tB) { P.path([['M', e, y - 4], ['L', e, y + 4]], { stroke: c, w: 1 }); if (e - p > 14) head(e, -1); }
      const room = e - p - (e - p > 14 ? 16 : 2), label = measureLabels(st.timed, x, m, v).find(t => P.measure(t, { size: 10 }) + 6 < room);
      if (label) { const w = P.measure(label, { size: 10 }) + 6, xm = (p + e) / 2; P.rect(xm - w / 2, y - 6, w, 12, 'panel');
        P.text(xm, y, label, { size: 10, fill: c, anchor: 'middle' }); }
    }
    // too short to draw at this zoom: said in the lane, not an empty lane (review 2026-12-02 I-01)
    if (small && !n) { const t = `${small.toLocaleString('en')} arrow${small === 1 ? '' : 's'} under 2 px here: zoom in`, w = P.measure(t, { size: 10 }) + 6;
      P.rect(X(tA) + 4, y - 6, w, 12, 'panel'); P.text(X(tA) + 7, y, t, { size: 10, fill: c }); }
    P.fade = fade;
  };
}
// rows of a list of expressions under one group ("ƒ expressions"); st keeps the row objects between calls
function exprRows(st, all, base = { anc: [], depth: 0 }) {
  const list = all.filter(x => x.row);
  if (!list.length) return [];
  const g = st.g || (st.g = { type: 'group', id: G.WaveLens.rowId() });
  Object.assign(g, { name: `ƒ expressions (${list.length})`, full: 'ƒ', path: 'ƒ', anc: base.anc, depth: base.depth, cls: 'sva-xg',
    title: 'The expressions drawn as signals (the Expressions list: ƒ row); click one to find it in the list' });
  st.rows = st.rows || new Map();
  const rows = list.map(x => {
    const r = st.rows.get(x) || { type: 'sig', tr: [], gaps: [], width: 1, x };
    st.rows.set(x, r);
    const err = x.res && x.res.err;
    if (x.res && !err && r.res !== x.res) { fillRow(r, x.res); r.res = x.res; }
    r.overlay = x.measure ? r.mo || (r.mo = measurePaint(r, st)) : null;   // its measures: arrows in the lane over it
    return Object.assign(r, { anc: base.anc.concat(g.id), depth: base.depth + 1, name: `ƒ ${x.label || exprLine(x)}${err ? '  ⚠ ' + err : ''}`,
      full: `ƒ ${x.text}`, cls: 'sva-expr' + (err ? ' bad' : ''), stroke: x.color || undefined, title:
        `${x.res && x.res.text ? x.res.text : x.text}${x.scope ? '\nnames from ' + x.scope + ' up' : ''}${err ? '\n' + err : ''}` });
  });
  return [g, ...rows];
}
SVA.expressions = { splitClock, valueOf, matches, tvValue, stretches, spanStat, norm: exprNorm, json: exprJSON, measure: measureOf, countRow };

/* ---------------- expressions in a viewer: the list, the editor, the marks, the commands ---------------- */
// The panel under the bar, as the assertions': a line per expression (its marks on or off, colour, label, text, what it
// found, ◀ ▶ through its matches, how it marks, its row ƒ, the matches listed, ✎ ✕). this.cur: the one the user is on (its
// signals highlighted, its marks stronger; ]x [x and the bar's ◀ ▶ step through its matches, ]X [X through the list).
const EXPR_LIST_MAX = 200, CHECK_MS = 300, CHECK_MAX = 300000;   // matches listed under a line; the check while typing: its delay, the changes it values
const SYS_FUNCS = ['$rose', '$fell', '$stable', '$changed', '$past', '$countones', '$onehot', '$onehot0', '$isunknown'];
class Exprs {
  constructor(v) {
    this.v = v; v.svaExprs = this; this.list = []; this.st = { cur: () => this.cur }; this.cur = null; this.ed = null; this.jsonOpen = false; this.checkN = 0;
    this.names = (v.sortIgnore || []).join();
    this.key = 'wavelens.sva-exprs:' + (v.storeId || G.location.pathname + ':' + (v.opts.key || v.root.id || v.root.dataset.wave || v.M.title));
    this.open = store.get(this.key + ':open') ?? !!v.S.exprsOpen;
    const g = v.addTool('expression',
      ('<button type="button" data-x="open" aria-pressed="false" title="The list of expressions: write them, mark them on the waves, go through their ' +
        'matches (g x)">ƒ Expressions<span class="svqn"></span></button>') +
      ('<span class="more"><span class="seg"><button type="button" data-x="prev" aria-label="previous match">◀</button>' +
        '<button type="button" data-x="next" aria-label="next match">▶</button></span></span>' +
        '<span class="svqk" aria-live="polite"></span>'));
    g.classList.add('svx-tool');
    this.btn = g.querySelector('[data-x=open]'); this.cnt = g.querySelector('.svqn'); this.pos = g.querySelector('.svqk');
    g.addEventListener('click', e => { const b = e.target.closest('button[data-x]'); if (!b) return;
      ({ open: () => this.toggle(), prev: () => this.step(-1), next: () => this.step(1) })[b.dataset.x](); });
    this.el = document.createElement('div'); this.el.className = 'sva xpanel'; this.el.hidden = true; v.addPanel(this.el);
    this.el.addEventListener('click', e => this.click(e));
    this.el.addEventListener('change', e => this.changed(e));
    this.el.addEventListener('input', e => this.typed(e));
    this.el.addEventListener('keydown', e => this.keyDown(e));
    // before the names are drawn again
    v.listen('names', 'click', e => { const r = v.rowAt(e.target); if (r && r.x && this.list.includes(r.x)) this.pick(r.x); }, { capture: true });
    // the rows ƒ; a bus of them in the radix and the plot this browser keeps for it (the menu, expr radix / analog), as a signal's
    if (v.extraRows) v.extraRows.push(grp => (grp ? [] : exprRows(this.st, this.list).map(r => this.look(r))));
    v.extraMarks.push(() => exprMarks(this.list, this.cur));
    // its measures: what the arrows over a row ƒ draw (exprRows' overlay), and the lane each takes over its row
    Object.assign(this.st, { meas: x => this.meas(x), color: x => this.color(x), timed: v.M.timed, laneH: v.S.laneHeight });
    if (v.extraLanes) v.extraLanes.push(() => this.list.filter(x => x.measure && x.row && x.res && !x.res.err)
      .map(x => ({ row: this.st.rows && this.st.rows.get(x), lane: measureLane(x) })).filter(o => o.row));
    v.extraKeep = { by: () => this.list.flatMap((x, i) => (exprCuts(x) ? [i + 1] : [])), spans: () => this.keeps(),
      off: (cut, quiet) => this.noGaps(cut, quiet) };
    if (v.extraState) v.extraState.push({ key: 'exprs', get: () => this.json(), set: l => this.setList(l), undo: true });
    if (v.extraJSON) v.extraJSON.push(() => (this.list.length ? this.jsonText() : null));
    v.addKey(']x', () => this.step(1), ']x [x next / previous match of the expression').addKey('[x', () => this.step(-1));
    v.addKey(']X', () => this.stepList(1), ']X [X next / previous expression').addKey('[X', () => this.stepList(-1));
    v.addKey('gx', () => this.toggle(), 'gx the list of expressions');
    v.root.addEventListener('wavelens:settings', () => this.settings(), { signal: v.ac.signal });
    v.root.addEventListener('wavelens:reset', () => this.unpick(), { signal: v.ac.signal });
    v.root.addEventListener('wavelens:gaps', () => { if (this.cut) this.cutText(); }, { signal: v.ac.signal });   // a new cut: the head (B-14)
    // the run shown changed (a compare's A / B): the values again, of the rows as they are now (they were the other run's, B-10)
    v.root.addEventListener('wavelens:data', () => { if (this.list.length) this.again(); }, { signal: v.ac.signal });
    // the markers changed (a command, the Markers list, undo): the |Δ| buttons say whose are there
    v.root.addEventListener('wavelens:edit', () => { for (const b of this.el.querySelectorAll('ol.xl > li > .ab [data-x=mk]')) {
      const x = this.list[+b.closest('li').dataset.i]; if (x) b.setAttribute('aria-pressed', this.marked(x)); }
      if (this.cut) this.cutText(); }, { signal: v.ac.signal });   // what ✂ keeps: a bookmark in a gap keeps more (B-26)
    v.root.addEventListener('wavelens:destroy', () => { this.el.remove(); v.svaExprs = null; }, { once: true });
    const page = (v.M.src.sva && v.M.src.sva.exprs) || [], kept = store.get(this.key);
    this.list = (kept || page).map(exprNorm).filter(x => x.text);
    this.cache = new Map();
    this.render();
    if (this.list.length) this.again();
  }
  // the scope a new expression is written in: the selected signal's module, else the view's top ('')
  scope() { const I = scopeInfo(this.v.M), r = this.v.sel, s = r && I.of.get(r); return s && s !== I.root ? s : ''; }   // '': the view's top
  need() { return this.v.lazy ? rows => this.v.needWhole(rows, 'an expression') : undefined; }   // a large dump: the signals it reads first, whole
  async value(x) {
    const k = x.text + '\n' + x.scope;
    if (!this.cache.has(k)) this.cache.set(k, valueOf(this.v.M, this.v.sortIgnore || [], x, this.need()).catch(err => ({ err: err.message })));
    return this.cache.get(k);
  }
  // every expression again (the files or the name settings changed)
  async again() {
    this.cache.clear();
    await Promise.all(this.list.map(async x => { x.res = await this.value(x); }));
    this.render(); this.redraw();
  }
  // the settings changed: the names read otherwise (the prefixes), or only what the gaps leave
  settings() {
    this.st.laneH = this.v.S.laneHeight;
    const names = (this.v.sortIgnore || []).join();
    if (names !== this.names) { this.names = names; this.again(); } else { this.cutText(); if (!this.el.hidden) this.render(); }   // (the library)
  }
  redraw() {
    // the gaps that follow an expression: its row's changes may be new (its values came, its text changed)
    const fl = this.list.filter(x => x.row && this.follows(x)), fk = fl.map(x => x.res);
    if (fl.length && (!this.fk || fk.length !== this.fk.length || fk.some((r, i) => r !== this.fk[i]))) {
      this.fk = fk; this.v.warpMemo = null; this.v.gapMemo = null; }
    const cut = this.list.some(exprCuts);
    if (cut !== !!this.cut) { this.cut = cut; this.v.gapsChanged(); this.cutText(); return; }   // the gaps on or off: the head, the bar
    this.v.renderNames(); this.v.draw(); if (this.list.some(x => x.gap)) this.cutText();
  }
  // the stretches of the ones with ✂: the same array until those change (the waves' memo goes by it)
  keeps() {
    const rs = this.list.filter(x => x.gap).map(x => x.res), m = this.kept;
    if (!m || m.rs.length !== rs.length || m.rs.some((r, i) => r !== rs[i])) this.kept = { rs, spans: exprKeeps(this.list) };
    return this.kept.spans;
  }
  // ✂ off every line; cut: and the waves drawn whole again now (else the gaps' setting does that); quiet: no step of undo of its
  // own, the gaps' change that ends it makes the one (two steps, the first a view never seen: review 2026-11-23 B-12)
  noGaps(cut, quiet) {
    if (!this.list.some(x => x.gap)) return;
    this.list.forEach(x => { x.gap = false; }); this.cut = false; this.save(quiet); this.render();
    if (cut) this.v.gapsChanged();
  }
  // what ✂ leaves of the waves, in the panel's head
  // (none cut: why; the bookmarks outside the matches kept too, said: B-28)
  cutText() {
    const el = this.el.querySelector('.xcut'), n = this.list.filter(x => x.gap).length; if (!el) return;
    const o = n && this.v.gapParts(0), sp = n ? this.keeps() : [], s = k => (k === 1 ? '' : 's');
    const bm = o && o.gaps ? this.v.bms.filter(b => !sp.some(([p, q]) => b.t >= p && b.t <= q)).length : 0;
    el.textContent = !n ? '' : !o ? `✂ ${n}: nothing to keep (never true, or an error)` : o.why ? `✂ ${n} · ${o.why}` :
      `✂ ${n} · ${o.gaps} gap${s(o.gaps)} · ${this.dur(o.kept)} of ${this.dur(o.total)} kept${bm ? ` · ${bm} bookmark${s(bm)} kept too` : ''}`;
  }
  json() { return this.list.map(exprJSON); }
  jsonText() { return `"exprs": [\n${this.json().map(x => '  ' + JSON.stringify(x)).join(',\n')}\n]`; }
  save(quiet) {   // a step of undo (quiet: none)
    if (!store.set(this.key, this.json())) this.v.toast('not kept in this browser');
    if (!quiet && this.v.undoTick) this.v.undoTick();
  }
  told(detail) { this.v.root.dispatchEvent(new CustomEvent('wavelens:sva-exprs', { detail })); }
  // a saved list (Load… of the viewer's state, the page's edits): these expressions
  async setList(l) {
    this.list = (Array.isArray(l) ? l : []).map(exprNorm).filter(x => x.text);
    if (this.v.sel && this.v.sel.x && !this.list.includes(this.v.sel.x)) this.v.select(null);
    if (this.cur && !this.list.includes(this.cur)) this.unpick();
    this.ed = null; this.unfollowGone(); this.save(); await this.again();
  }
  // the gaps follow no row ƒ that is gone: a path ƒ … of gapSignals that no expression with a row has (a list loaded, delete
  // all: it stayed, the gaps by every row, a new one of that text "followed" nothing, review 2026-11-21 B-10)
  unfollowGone() {
    const g = this.v.gapOpt(true), have = new Set(this.list.filter(y => y.row).map(y => this.fkey(y)));
    const gs = g.gapSignals.filter(p => !p.startsWith('ƒ ') || have.has(p));
    if (gs.length !== g.gapSignals.length) this.v.gapOff({ gapSignals: gs }, 'follow');   // (the last gone: the gaps as before it, B-09)
  }
  color(x) { return exprColor(x, this.list.indexOf(x)); }
  // a time (in cycles on waves without time); mean: a fraction kept, three significant digits (review 2026-12-02 B-10)
  dur(d, mean) {
    const r = mean && !Number.isInteger(d) ? Number(d.toPrecision(Math.max(3, String(Math.trunc(Math.abs(d))).length))) : d;
    return this.v.M.timed ? G.WaveLens.fmtExact(r) : `${r} cycle${r === 1 ? '' : 's'}`;
  }
  // what it found, in words
  found(x) {
    const r = x.res, v = this.v;
    if (!r) return 'evaluating…';
    if (r.err) return `⚠ ${r.err}`;
    const s = r.stat;
    if (!s.n) return 'never true';
    return `${s.n} match${s.n === 1 ? '' : 'es'} · true ${(s.share * 100).toFixed(s.share < 0.1 ? 1 : 0)}% of the time · first ${v.when(s.first)}` +
      (s.n > 1 ? ` · last ${v.when(s.last)} · ${this.dur(s.min)} … ${this.dur(s.max)} long` : ` · ${this.dur(s.max)} long`);
  }
  place(x) { const n = x.res && x.res.stat ? x.res.stat.n : 0; return x.k != null && n ? `${x.k + 1}/${n}` : n ? `${n}` : ''; }
  // its measures (measureOf), kept until its value, its measure, its count or the counted row's changes change; a large dump: the
  // counted signal read whole first (the counts "?" meanwhile)
  // its measures (measureOf), kept until its value, its measure, its count or the counted row's changes change; a large dump: the
  // counted signal read whole first (the counts "?" meanwhile, not kept: each one asked in turn, review 2026-12-02 B-07); a read
  // refused (too busy, failed) kept as the count's error, said (B-06)
  meas(x) {
    if (!x.measure || !x.res || x.res.err) return null;
    const key = [x.res, x.measure, x.count && x.count.signal, x.count && x.count.edge, this.v.M], c = x.mc;
    if (c && c.key.every((k, i) => k === key[i]) && (!c.m || !c.m.row || c.tr === c.m.row.tr)) return c.m;
    const m = measureOf(this.v.M, x, this.v.sortIgnore || []), r = m && m.row;
    if (r && m.unread) {
      const no = this.noRead && this.noRead.get(r);
      if (no) { m.err = 'count: ' + no; m.row = null; } else if (!this.reading) this.readCount(r).then(() => { this.render(); this.redraw(); });
      if (!no) return m;   // (not kept: asked again when the read is done)
    }
    x.mc = { key, m, tr: r ? r.tr : null };
    return m;
  }
  // a counted row read whole (needWhole) -> a promise, never rejected: a refusal kept in noRead (its words), the row not asked again
  // until the data change
  readCount(r) {
    if (!this.v.needWhole) { (this.noRead || (this.noRead = new Map())).set(r, `${r.name} is not read`); return Promise.resolve(); }
    const p = this.reading = this.v.needWhole([r], 'a count').then(() => {
      if (unreadRow(r)) (this.noRead || (this.noRead = new Map())).set(r, `${r.name} is held in part (a large dump read by the window)`);
    }, e => { (this.noRead || (this.noRead = new Map())).set(r, e.message); }).then(() => { if (this.reading === p) this.reading = null; });
    return p;
  }
  // the commands' measures: the counted row read first, so that the answer has its numbers or the reason it has none (M-04)
  async measRead(x) {
    for (let i = 0; i < 3; i++) {
      const m = this.meas(x); if (!m || !m.unread || !m.row) return m;
      if (this.reading) await this.reading; else await this.readCount(m.row);
    }
    return this.meas(x);
  }
  // its measures in words, under its line: how many, the shortest, the longest and the mean, the count's
  measured(x) {
    const m = this.meas(x); if (!m) return '';
    const s = m.stat, cnt = m.row && s.count ? ` · ${EDGE_MARK[m.edge]}${m.row.name} ${s.count.min} … ${s.count.max}` +
      ` (${s.count.total} in all)` : m.row ? ` · ${EDGE_MARK[m.edge]}${m.row.name} ?` : '';
    const what = x.measure === 'next' ? 'to the next match' : 'each match', err = m.err ? ' · ⚠ ' + m.err : '';
    const cut = m.cut ? ` · the last cut by the dump's end, not counted` : '';
    if (!s.n) return `⟷ ${what}: none (${x.measure === 'next' ? 'fewer than two matches' : 'no match'})${err}`;
    if (s.min == null) return `⟷ ${what}: ${s.n}${cut}${err}`;
    return `⟷ ${what}: ${s.n} · ${this.dur(s.min)} … ${this.dur(s.max)}, mean ${this.dur(s.mean, true)}${cnt}${cut}${err}`;
  }
  // its measure on or off from the line (on: to the next match; its row drawn, the arrows are over it)
  setMeasure(x, kind) {
    x.measure = kind; if (kind && !x.row) x.row = true;
    this.save(); this.render(); this.redraw(); this.told({ changed: x.text });
  }

  /* ---------------- the panel ---------------- */
  lineHTML(x, i) {
    const r = x.res, err = r && r.err, S = r && r.spans, go = !!(S && S.length);
    const btn = (a, t, title, on, no) => `<button type="button" class="ic" data-x="${a}"` +
      ` title="${no || title}"${on === undefined ? '' : ` aria-pressed="${on}"`}${no ? ' disabled' : ''}>${t}</button>`;
    const more = S && S.length > EXPR_LIST_MAX ? `<li class="muted">… ${S.length - EXPR_LIST_MAX} more (the expr_matches command gives them)</li>` : '';
    const m = x.open ? this.meas(x) : null, at = k => (m ? m.iv[k] : null);   // its measure from match k (each: over it, next: to match k + 1)
    const mt = iv => (iv ? ` · ⟷ ${esc(this.dur(iv[1] - iv[0]))}${iv[2] != null ? ` · ${iv[2]}${EDGE_MARK[m.edge]}${esc(m.row.name)}` : ''}` : '');
    const list = x.open && S ? `<ol class="atl">${S.slice(0, EXPR_LIST_MAX).map(([a, b], k) => `<li><button type="button" data-x="match"
      data-k="${k}">#${k + 1}</button> ${esc(this.v.when(a))} · ${esc(this.dur(b - a))}${mt(at(k))}</li>`).join('')}${more}</ol>` : '';
    return `<li data-i="${i}" tabindex="0" class="${x === this.cur ? 'here' : ''}${err ? ' bad' : ''}"
      title="click: go to its next match · ↑ ↓ the other expressions · ← → its matches · space: its marks on or off · c: the waves cut to it ·
g: the gaps follow it">
      <span class="an">${i + 1}</span>
      <span class="xc"><input type="checkbox" data-c="on"${x.on ? ' checked' : ''} aria-label="mark it on the waves" title="Mark it on the waves"><input
        type="color" data-c="color" value="${esc(this.hexOf(x))}" aria-label="its colour" title="Its colour on the waves"></span>
      <span class="xb">${x.label ? `<b class="al">${esc(x.label)}</b>` : ''}<code class="at" title="${esc((r && r.text) || x.text)}${x.scope ?
        `\nnames from ${esc(x.scope)} up` : ''}">${propParts(exprLine(x)).map(t => `<span class="pp">${esc(t)}</span>`).join(' ')}</code>
        <span class="xr${err ? ' err' : ''}">${esc(this.found(x))}</span>${x.measure && !err ?
    `<span class="xr xm">${esc(this.measured(x))}</span>` : ''}</span>
      <span class="ab"><button type="button" class="ic" data-x="back" title="Its previous match"${go ? '' : ' disabled'}>◀</button><span
        class="xk">${this.place(x)}</span><button type="button" class="ic" data-x="forth" title="Its next match"${go ? '' : ' disabled'}>▶</button><select
          data-c="mark" aria-label="how it is marked"
          title="On the waves: a pale band where it holds, a line where it starts, or only the strip at the top">${MARK_KINDS.map(k =>
    `<option${k === x.mark ? ' selected' : ''}>${k}</option>`).join('')}</select>${btn('gap', '✂', 'Cut the waves to its matches, with the others that ' +
    'have ✂: idle and keep on the bar, a gap between them', x.gap, err && !x.gap && 'It has an error: nothing to keep')}${
  btn('follow', 'gaps', 'The gaps follow its changes, as a signal\'s (Gaps by ' +
    'this signal): where it stays the same longer than idle is cut out, keep round each change (the bar\'s idle and keep), its row drawn; ✂ or this',
    this.following(x))}${btn('row', 'ƒ row', 'Draw it as a signal (ƒ expressions)', x.row)}${
  btn('meas', '⟷', 'Measure it: an arrow from each match to the next over its row ƒ, its time (✎: over each match instead, and a signal ' +
    'whose edges each arrow counts); again: off', !!x.measure, err && !x.measure && 'It has an error: nothing to measure')}${
  btn('mk', '|Δ|', 'Each match in the window as a marker, the Δ between them on (again: they go)', this.marked(x))}${
  btn('list', '≡', 'List its matches', !!x.open)}${btn('edit', '✎', 'Edit it (ctrl+Enter applies)')}${btn('del', '✕', 'Remove it')}</span>
      ${list}${this.ed && this.ed.x === x ? this.editHTML() : ''}</li>`;
  }
  hexOf(x) { const c = this.color(x); if (/^#[0-9a-f]{6}$/i.test(c)) return c;
    const g = document.createElement('canvas').getContext('2d'); g.fillStyle = c; return /^#/.test(g.fillStyle) ? g.fillStyle : '#808080'; }
  render() {
    const el = this.el, n = this.list.length, on = this.list.filter(x => x.on).length;
    el.hidden = !n && !this.ed && !(this.open && this.library().length);   // (open with a library: its Library…)
    this.btn.setAttribute('aria-pressed', !el.hidden && this.open); this.cnt.textContent = n ? ` (${n})` : '';
    this.bar();
    if (el.hidden) { el.innerHTML = ''; return; }
    const ed = this.keepEd(), ol = el.querySelector('ol.xl'), top = ol ? ol.scrollTop : 0;
    el.innerHTML = `<div class="nh"><button type="button" class="tw" data-x="tw" aria-expanded="${this.open}"
      aria-label="${this.open ? 'fold' : 'open'} the expressions">${this.open ? '▾' : '▸'} <b>Expressions</b></button><span class="muted">${n} · ${on} ` +
      `marked on the waves · click a line to go to its next match · kept in this browser</span><span class="xcut" aria-live="polite"></span>` +
      `<button type="button" data-x="new" title="Write a new expression">+ New</button>` + (this.library().length ? `<select class="xlib" ` +
        `aria-label="the project's expressions" title="The project's expressions (exprLibrary): one into the list"><option value="">Library…</option>${
          this.library().map((x, i) => `<option value="${i}"${this.list.some(y => y.text === x.text) ? ' disabled' : ''}>${
            esc(x.label ? x.label + ' — ' : '')}${
            esc(exprLine(x))}</option>`).join('')}</select>` : '') +
      (this.list.some(x => x.gap) ? `<button type="button" data-x="nogap" title="The waves whole again: ✂ off every expression">✂ off</button>` : '') +
      (n ? `<button type="button" data-x="all" title="Every expression's marks on, or off when they all are">${on === n ? 'All off' : 'All on'}</button>` +
        `<button type="button" data-x="json" aria-pressed="${this.jsonOpen}" title="The list for the config file">JSON</button>` : '') + '</div>' +
      (this.open ? (this.ed && !this.ed.x ? this.editHTML() : '') + (n ? `<ol class="xl">${this.list.map((x, i) => this.lineHTML(x, i)).join('')}</ol>` : '') +
      `<textarea class="json" readonly${this.jsonOpen ? '' : ' hidden'} aria-label="the expressions as JSON"></textarea>` : '');
    const ta = el.querySelector('textarea.json'); if (ta && this.jsonOpen) ta.value = this.jsonText();
    const nol = el.querySelector('ol.xl'); if (nol) nol.scrollTop = top;
    this.backEd(ed); this.cutText();
  }
  // one line's numbers in place
  bar() { const x = this.cur; this.pos.textContent = x ? this.place(x) : ''; }
  lineEl(x) { return this.el.querySelector(`ol.xl > li[data-i="${this.list.indexOf(x)}"]`); }
  mark(x) {
    for (const e of this.el.querySelectorAll('ol.xl > li.here')) e.classList.remove('here');
    const li = x && this.lineEl(x); this.bar(); if (!li) return;
    li.classList.add('here'); const k = li.querySelector('.xk'); if (k) k.textContent = this.place(x);
    const ol = li.closest('ol'), r = li.getBoundingClientRect(), q = ol.getBoundingClientRect();
    if (r.top < q.top || r.bottom > q.bottom) ol.scrollTop += r.top - q.top - ol.clientHeight / 3;
  }
  // the list shown and open, shown folded, or gone when it is empty
  toggle(on = !(this.open && !this.el.hidden)) {
    this.open = on; store.set(this.key + ':open', on);
    if (on && !this.list.length && !this.ed) { this.edit(null); return; }
    if (!on) this.ed = null;
    this.render(); this.v.draw();
  }
  // the one the user is on: its signals highlighted (Esc: none), its line marked
  pick(x) {
    const v = this.v, same = this.cur === x; this.cur = x;
    if (!same) {
      const row = this.st.rows && this.st.rows.get(x);
      v.extraPicks = this.picks = new Map([...Object.values((x.res && x.res.map) || {}), ...(row && x.row ? [row] : [])].map(r => [r, 'hl8']));
      this.redraw();
    }
    this.mark(x);
  }
  unpick() { const v = this.v; this.cur = null; this.mark(null); if (v.extraPicks === this.picks) v.extraPicks = new Map(); v.renderNames(); v.draw(); }
  // the cursor to its match: the next or previous from the cursor (round the ends), or number n of them -> {t, k, n}
  async go(x, dir, n) {
    const v = this.v, res = x.res || (x.res = await this.value(x));
    if (res.err) { v.toast(`ƒ ${exprLine(x)}: ${res.err}`); this.pick(x); return null; }
    const ms = res.spans.map(s => s[0]);
    if (!ms.length) { x.k = null; v.toast(`ƒ ${exprLine(x)}: never true`); this.pick(x); return null; }
    if (n != null && !(n >= 1 && n <= ms.length)) throw new Error(`no match ${n} (there are ${ms.length})`);
    x.k = n != null ? n - 1 : U.stepTo(ms, v.cursor, dir);
    this.pick(x); v.moveTo(ms[x.k]); this.mark(x); v.gapNoteAt(ms[x.k], 'the match');   // in a gap: said (B-16)
    return { t: ms[x.k], k: x.k + 1, n: ms.length };
  }
  // ]x [x, the bar's ◀ ▶: the one the user is on, else the first that is marked
  step(dir) {
    const x = this.cur || this.list.find(y => y.on) || this.list[0];
    if (!x) { this.toggle(true); return; }
    return this.go(x, dir);
  }
  stepList(dir) {
    const n = this.list.length; if (!n) { this.v.toast('no expression'); return; }
    const k = this.list.indexOf(this.cur);
    return this.go(this.list[k < 0 ? (dir > 0 ? 0 : n - 1) : (k + dir + n) % n], 1);
  }
  remove(x) {
    if (this.follows(x)) this.unfollow(x);
    this.list.splice(this.list.indexOf(x), 1); this.st.rows && this.st.rows.delete(x);
    if (this.v.sel && this.v.sel.x === x) this.v.select(null);
    if (this.cur === x) this.unpick();
    if (this.ed && this.ed.x === x) this.ed = null;
    this.save(); this.render(); this.redraw(); this.told({ removed: x.text });
  }
  click(e) {
    const b = e.target.closest('button[data-x]'), li = e.target.closest('ol.xl > li'), x = li ? this.list[+li.dataset.i] : null, a = b && b.dataset.x;
    if (b) {
      if (a === 'tw') this.toggle();
      else if (a === 'new') this.edit(null);
      else if (a === 'all') { const on = this.list.some(y => !y.on); this.list.forEach(y => { y.on = on; }); this.save(); this.render(); }
      else if (a === 'json') { this.jsonOpen = !this.jsonOpen; this.render(); }
      else if (a === 'nogap') this.noGaps(true);
      else if (a === 'apply') this.apply();
      else if (a === 'noedit') this.noEdit();
      else if (a === 'auto' && this.ed && this.ed.x) { this.ed.x.color = null; this.save(); this.render(); this.redraw(); }
      else if (x) {
        if (a === 'forth' || a === 'back') this.go(x, a === 'forth' ? 1 : -1);
        else if (a === 'row') { x.row = !x.row; if (!x.row && this.follows(x)) this.setFollow(x, false);
          if (!x.row && x.measure) { x.mk = x.measure; x.measure = null; }   // (its arrows are over its row: off with it, review 2026-12-02 B-12)
          this.save(); this.render(); this.redraw(); }
        else if (a === 'gap') this.setGap(x, !x.gap);
        else if (a === 'meas') { if (x.measure) x.mk = x.measure; this.setMeasure(x, x.measure ? null : x.mk || 'next'); }   // (its kind kept: I-02)
        else if (a === 'follow') this.setFollow(x, !this.following(x));
        else if (a === 'mk') this.v.run({ op: 'expr_markers', id: this.list.indexOf(x) + 1, delete: this.marked(x) || undefined });
        else if (a === 'list') { x.open = !x.open; this.render(); }
        else if (a === 'edit') this.edit(x);
        else if (a === 'del') this.remove(x);
        else if (a === 'match') this.go(x, 1, +b.dataset.k + 1);
      }
      return;
    }
    if (e.target.closest('.nh') && !e.target.closest('input, select')) { if (!String(G.getSelection())) this.toggle(); return; }
    if (x && !e.target.closest('input, select, textarea, .sve, code.at, ol.atl') && !String(G.getSelection())) this.go(x, 1);
  }
  changed(e) {
    if (e.target.matches('select.xlib')) { const x = this.library()[+e.target.value]; e.target.value = '';
      if (x) this.v.run({ op: 'expr', text: x.text, label: x.label || null }).then(r => { if (r[0].error) this.v.toast(r[0].error); }); return; }
    const c = e.target.dataset.c, li = e.target.closest('ol.xl > li'), x = li && this.list[+li.dataset.i]; if (!c || !x) return;
    if (c === 'on') { x.on = e.target.checked; this.render(); }
    else if (c === 'mark') x.mark = e.target.value;
    else if (c === 'color') x.color = e.target.value;
    this.save(); this.redraw();
  }

  // ✂ of one expression: the waves change at once (the gaps that follow an expression go: ✂ or those)
  setGap(x, on, quiet = false) {
    if (on) this.unfollow();   // first: the gaps it turned on go back off before ✂ holds them on (✂ on would end itself)
    x.gap = on; this.save(); this.render(); this.redraw(); this.told({ changed: x.text });
    if (!on || quiet || !x.res) return;   // what came of it, said (B-01, B-07); its value not come yet: the head says it when it does
    if (x.res.err) this.v.toast(`✂ ƒ ${exprLine(x)}: ${x.res.err}: nothing to keep`);
    else if (!x.res.spans.length) this.v.toast(`✂ ƒ ${exprLine(x)}: never true: nothing to keep`);
    else this.v.gapSay('✂');
  }
  // the gaps that follow an expression as a signal's (the menu's Gaps by this signal on its row ƒ): the row's path in gapSignals
  fkey(x) { return 'ƒ ' + x.text; }
  follows(x) { return this.v.gapOpt(true).gapSignals.includes(this.fkey(x)); }
  // and the gaps on, on the waves: what its button and the commands say (the gaps off, its path still there: not following,
  // a press turns them on, B-28)
  following(x) { const g = this.v.gapOpt(true); return g.gaps && g.gapView && this.follows(x); }
  // on: the gaps follow its changes (its row drawn, the gaps on, on the waves), the others' ✂ off (✂ keeps the matches, these
  // the changes: either); off: no more (the gaps stay on, by the signals left or the rows drawn)
  setFollow(x, on, quiet = false) {
    const v = this.v, k = this.fkey(x), gs = v.gapOpt(true).gapSignals.filter(p => p !== k);
    if (on) { x.row = true; gs.push(k); if (this.list.some(y => y.gap)) { this.list.forEach(y => { y.gap = false; }); this.cut = false; } }
    // the gaps first, the list saved after: one step of undo with both (it was two: its row on, then the gaps, B-11); off, the
    // last one followed: the gaps as they were before it turned them on (they stayed on, by the rows drawn: B-09)
    if (on) v.gapOn({ gapSignals: gs }, 'follow'); else v.gapOff({ gapSignals: gs }, 'follow');
    this.save(); this.render();
    if (!quiet) this.told({ changed: x.text });
    if (on && !quiet) v.gapSay('the gaps by its changes');
  }
  // the gaps follow none of the expressions (one gone; ✂ on); keep: the text of one that stays
  unfollow(only = null) {
    const g = this.v.gapOpt(true), mine = p => (only ? p === this.fkey(only) : this.list.some(y => this.fkey(y) === p));
    const gs = g.gapSignals.filter(p => !mine(p));
    if (gs.length !== g.gapSignals.length) this.v.gapOff({ gapSignals: gs }, 'follow');
  }
  // its text changed: the gaps follow it under the new one
  moveFollow(from, to) {
    const g = this.v.gapOpt(true); if (from === to || !g.gapSignals.includes(from)) return;
    this.v.setGaps({ gapSignals: g.gapSignals.map(p => (p === from ? to : p)) });
  }

  /* ---------------- the editor: under its line, or over the list for a new one ---------------- */
  edit(x) {
    this.open = true;
    this.ed = { x, text: x ? x.text : '', label: x ? x.label : '', scope: x ? x.scope : this.scope(), err: '', focus: true,
      measure: (x && x.measure) || '', count: x && x.count ? x.count.signal : '', edge: (x && x.count && x.count.edge) || '' };
    this.render(); this.v.draw(); this.check();
  }
  noEdit() { const x = this.ed && this.ed.x; this.ed = null; this.render(); const li = x && this.lineEl(x); if (li) li.focus(); else this.v.refocus(); }
  editHTML() {
    const e = this.ed, I = scopeInfo(this.v.M);
    return `<div class="sve xed"><div class="xf"><label>Label <input class="xlb" value="${esc(e.label)}" placeholder="its text on the waves"
        aria-label="its label"></label>
      <label title="Its names are looked for from this module up to the top; a full path always works">Names from <input class="xsc" list="${this.scopeList()}"
        value="${esc(e.scope)}" placeholder="the top" spellcheck="false" aria-label="the module its names start from"></label><datalist
          id="${this.scopeList()}">${I.scopes.filter(Boolean).map(s => `<option value="${esc(s)}">`).join('')}</datalist></div>
      <div class="xf"><label title="An arrow over its row ƒ from each match to the next one's start, or over each match, with its time">Measure <select
        class="xms" aria-label="what it measures">${[['', 'no'], ['next', 'to the next match'], ['each', 'each match']].map(([k, t]) =>
  `<option value="${k}"${k === e.measure ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
        <label title="A signal whose edges each arrow counts (names from the module above up, a full path too)">Count <input class="xcn"
          list="${this.scopeList()}-s" value="${esc(e.count)}" placeholder="a signal: clk" spellcheck="false" aria-label="the signal it counts"></label><select
            class="xce" aria-label="the edges it counts"
            title="rise ↑, fall ↓, either ↕, every change × (a bus: its changes); auto: rise of a bit, change of a bus">${
  [['', 'auto'], ['rise', 'rise ↑'], ['fall', 'fall ↓'], ['edge', 'edge ↕'], ['change', 'change ×']].map(([k, t]) =>
    `<option value="${k}"${k === e.edge ? ' selected' : ''}>${t}</option>`).join('')}</select><datalist id="${this.scopeList()}-s">${
  this.words(e.scope).slice(0, 3000).map(w => `<option value="${esc(w)}">`).join('')}</datalist></div>
      <div class="xta"><textarea class="src" spellcheck="false" rows="${Math.min(10, e.text.split('\n').length + 2)}" aria-label="the expression"
        placeholder="PSEL &amp;&amp; !PREADY&#10;@(posedge PCLK) $rose(req) &amp;&amp; state == IDLE">${esc(e.text)}</textarea><ul class="xac"
          role="listbox" hidden></ul></div>
      <span class="eb"><button type="button" data-x="apply" title="Value it and keep it (ctrl+Enter)">${e.x ? 'Apply' : 'Add'}</button><button type="button"
        data-x="noedit" title="Esc">Cancel</button>${e.x && e.x.color ? `<button type="button" data-x="auto"
          title="Back to the colour of its place in the list">Auto colour</button>` : ''}
        <span class="xp muted" aria-live="polite"></span><span class="em" role="alert">${esc(e.err)}</span></span></div>`;
  }
  scopeList() { return 'wv-xs-' + (this.lid || (this.lid = G.WaveLens.rowId())); }
  // what the editor holds through a render: read before it, put back after
  keepEd() {
    const q = s => this.el.querySelector('.xed ' + s), ta = q('textarea.src'), e = this.ed; if (!e || !ta) return null;
    e.text = ta.value; e.label = q('.xlb').value; e.scope = q('.xsc').value;
    if (q('.xms')) { e.measure = q('.xms').value; e.count = q('.xcn').value; e.edge = q('.xce').value; }
    return { sel: [ta.selectionStart, ta.selectionEnd], on: document.activeElement === ta, hint: q('.xp').textContent };
  }
  backEd(was) {
    const e = this.ed, ta = this.el.querySelector('.xed textarea.src'); if (!e || !ta) return;
    if (was) { ta.setSelectionRange(...was.sel); this.el.querySelector('.xed .xp').textContent = was.hint; }
    if ((was && was.on) || e.focus) { ta.focus({ preventScroll: true }); e.focus = false; }
  }
  // the words the caret may be finishing: the system functions, the names from the scope up, the paths from the top
  words(scope) {
    this.wordsOf = this.wordsOf || new Map();
    if (!this.wordsOf.has(scope)) {
      const I = scopeInfo(this.v.M), out = new Set();
      for (let s = scope; ; s = parent(s)) { for (const r of I.sigs.get(s) || []) out.add(leaf(r)); if (!s || s === I.root) break; }
      for (const r of [...(I.sigs.get(I.root) || []), ...(I.sigs.get(soleTop(I)) || [])]) out.add(leaf(r));
      const pre = I.root ? I.root + '.' : '';
      for (const rs of I.sigs.values()) for (const r of rs) { const p = r.src && r.src.path;
        if (p && p.startsWith(pre)) out.add(p.slice(pre.length)); else if (r.field && r.of && r.bit == null) out.add(leaf(r.of) + '.' + r.name); }
      this.wordsOf.set(scope, [...out]);
    }
    return this.wordsOf.get(scope);
  }
  // the project's expressions (the setting exprLibrary): [{text, label}]
  library() { const l = this.v.S.exprLibrary; return (Array.isArray(l) ? l : []).map(x => (typeof x === 'string' ? { text: x, label: '' } :
    x && typeof x === 'object' ? { text: exprText(x.text ?? x.expr), label: x.label != null ? String(x.label) : '' } : null)).filter(x => x && x.text); }
  // the list under the field for the word before the caret (Tab or Enter takes it); the library's expressions whose label or text has it
  // after the names (one taken: the whole field is its text, its label the label's)
  complete(ta) {
    const box = ta.parentElement.querySelector('ul.xac'), w = (ta.value.slice(0, ta.selectionStart).match(/[$\w.]+$/) || [''])[0];
    const low = w.toLowerCase(), all = w[0] === '$' ? SYS_FUNCS : w ? this.words(this.ed.scope) : [];
    const hit = !w || /^\d/.test(w) ? [] : all.filter(n => n.toLowerCase().includes(low) && n !== w)
      .sort((a, b) => a.toLowerCase().indexOf(low) - b.toLowerCase().indexOf(low) || a.length - b.length).slice(0, 8);
    const lib = !w || w[0] === '$' ? [] : this.library().filter(x => (x.label + ' ' + x.text).toLowerCase().includes(low) && x.text !== ta.value.trim())
      .slice(0, 4);
    hit.push(...lib.map(x => ({ lib: x })));
    this.ac = hit.length ? { w, hit, k: 0, box } : null;
    box.hidden = !hit.length;
    box.innerHTML = hit.map((n, i) => `<li role="option" data-k="${i}" aria-selected="${i === 0}"${n.lib ? ' class="lib"' : ''}>${n.lib ?
      `<b>${esc(n.lib.label || 'library')}</b> — ${esc(exprLine(n.lib))}` : esc(n)}</li>`).join('');
    box.onpointerdown = e => { const li = e.target.closest('li[data-k]'); if (li) { e.preventDefault(); this.ac.k = +li.dataset.k; this.takeWord(ta); } };
  }
  takeWord(ta) {
    const { w, hit, k, box } = this.ac;
    if (hit[k].lib) {   // the library's: the whole expression, its label
      const x = hit[k].lib; ta.value = x.text; if (x.label) { const lb = this.el.querySelector('.xed .xlb'); if (lb && !lb.value) lb.value = x.label; }
      this.ac = null; box.hidden = true; this.keepEd(); this.check(); return;
    }
    const at = ta.selectionStart, text = hit[k] + (hit[k][0] === '$' ? '(' : '');
    ta.setRangeText(text, at - w.length, at, 'end');
    this.ac = null; box.hidden = true; this.keepEd(); this.check();
  }
  typed(e) {
    const t = e.target; if (!this.ed || !t.closest('.xed')) return;
    if (t.matches('textarea.src')) { this.complete(t); this.ed.err = ''; const m = this.el.querySelector('.xed .em'); if (m) m.textContent = ''; }
    this.keepEd(); clearTimeout(this.checkT); this.checkT = setTimeout(() => this.check(), CHECK_MS);
  }
  // what the editor holds, checked while it is typed: parsed, its names found, its matches counted when that is quick
  async check() {
    const e = this.ed; if (!e) return;
    this.keepEd();
    const x = { text: exprText(e.text), scope: exprText(e.scope) }, hint = this.el.querySelector('.xed .xp'), v = this.v, n = ++this.checkN;
    if (!x.text) { if (hint) hint.textContent = ''; return; }
    let t;
    try {
      const p = await exprNames(v.M, v.sortIgnore || [], x);
      if (p.err) t = `⚠ ${p.err}`;
      else if (v.lazy || Object.values(p.rows).reduce((a, r) => a + r.tr.length, 0) > CHECK_MAX) {
        t = `✓ ${p.signals.length} signals: ${e.x ? 'Apply' : 'Add'} counts its matches`; }
      else {
        const r = await valueOf(v.M, v.sortIgnore || [], x), n1 = r.stat && r.stat.n;
        t = r.err ? `⚠ ${r.err}` : n1 ? `✓ ${n1} match${n1 === 1 ? '' : 'es'}, first at ${v.when(r.stat.first)}` : '✓ never true';
      }
    } catch (err) { t = `⚠ ${err.message}`; }
    const h = this.el.querySelector('.xed .xp');
    if (h && this.ed === e && n === this.checkN) { h.textContent = t; h.classList.toggle('bad', t[0] === '⚠'); }
  }
  async apply() {
    const e = this.ed; if (!e) return;
    this.keepEd();
    const text = exprText(e.text), scope = exprText(e.scope);
    const say = m => { e.err = m; const el = this.el.querySelector('.xed .em'); if (el) el.textContent = m; };
    if (!text) { say('write an expression of the signals, e.g. PSEL && !PREADY'); return; }
    const same = this.list.findIndex(y => y !== e.x && y.text === text);   // in any scope: its row ƒ is named by the text (B-22)
    const where = same >= 0 && this.list[same].scope !== scope ? `, names from ${this.list[same].scope || 'the top'}` : '';
    if (same >= 0) { say(`it is there already (${same + 1}${where})`); return; }
    const res = await this.value({ text, scope });
    if (res.err) { say(res.err); return; }
    const count = countNorm(e.count.trim() ? e.edge ? { signal: e.count.trim(), edge: e.edge } : e.count : null);   // (clk:fall typed: I-02)
    if (count) { try { countEdge(countRow(this.v.M, scope, count.signal, this.v.sortIgnore || []), count.edge); } catch (err) { say(err.message); return; } }
    const was = e.x, x = was || exprNorm({ expr: text, row: false, on: true }), from = was && this.fkey(was);
    Object.assign(x, { text, scope, label: e.label.trim(), res, measure: measureNorm(e.measure), count });
    if (x.measure) x.row = true;   // (its arrows are over its row)
    if (was) { this.moveLook(from, this.fkey(x)); this.moveFollow(from, this.fkey(x)); }   // its row's radix, analog, gaps (B-12)
    x.k = null;
    if (!was) this.list.push(x);
    this.ed = null; this.save(); this.render(); this.redraw();
    this.told(was ? { changed: x.text } : { added: x.text });
    if (was) this.pick(x); else await this.go(x, 1);
    const li = this.lineEl(x); if (li) li.focus({ preventScroll: true });
  }
  keyDown(e) {
    const ta = e.target.closest('.xed textarea.src');
    if (ta) {
      const ac = this.ac;
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); this.apply(); }
      else if (ac && (e.key === 'Tab' || e.key === 'Enter')) { e.preventDefault(); this.takeWord(ta); }
      else if (ac && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault();
        ac.k = (ac.k + (e.key === 'ArrowDown' ? 1 : -1) + ac.hit.length) % ac.hit.length;
        [...ac.box.children].forEach((li, i) => li.setAttribute('aria-selected', i === ac.k)); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (ac) { this.ac = null; ac.box.hidden = true; } else this.noEdit(); }
      return;
    }
    if (e.target.closest('.xed')) {   // its label, its module
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.noEdit(); }   // not the viewer's reset
      else if (e.key === 'Enter') { e.preventDefault(); this.apply(); }
      return;
    }
    const li = e.target.matches('ol.xl > li') ? e.target : null, x = li && this.list[+li.dataset.i]; if (!x) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { const n = li[e.key === 'ArrowDown' ? 'nextElementSibling' : 'previousElementSibling'];
      if (n) { n.focus(); this.pick(this.list[+n.dataset.i]); } }
    else if (e.key === 'ArrowRight' || e.key === 'Enter') this.go(x, 1);
    else if (e.key === 'ArrowLeft') this.go(x, -1);
    else if (e.key === ' ') { x.on = !x.on; this.save(); this.render(); const l = this.lineEl(x); if (l) l.focus(); }
    else if (e.key === 'c') { this.setGap(x, !x.gap); const l = this.lineEl(x); if (l) l.focus(); }
    else if (e.key === 'g') { this.setFollow(x, !this.following(x)); const l = this.lineEl(x); if (l) l.focus(); }
    else return;
    e.preventDefault();
  }

  /* ---------------- the commands (wavelens/src/edit.js: expr, expr_go, expr_matches) ---------------- */
  byId(id, op) {
    if (id == null) { if (this.cur) return this.cur; throw new Error(`${op}: id (none is picked)`); }
    const x = this.list[+id - 1]; if (!x) throw new Error(`no expression ${id} (there are ${this.list.length})`); return x;
  }
  summary(x) {
    const r = x.res || {}, j = exprJSON(x), o = Object.assign({ id: this.list.indexOf(x) + 1 }, typeof j === 'string' ? { expr: j } : j,
      { on: x.on, row: x.row, mark: x.mark, gap: x.gap, follow: this.following(x) });
    const m = this.meas(x), ms = m && { n: m.stat.n, min: m.stat.min, max: m.stat.max, mean: m.stat.mean,
      ...(m.row ? { count: { signal: m.row.full, edge: m.edge, ...(m.stat.count || {}) } } : {}), ...(m.err ? { count_error: m.err } : {}),
      ...(m.cut ? { cut: m.cut } : {}) };
    return Object.assign(o, r.err ? { error: r.err } : r.stat ? { ...r.stat } : {}, ms ? { measures: ms } : {});
  }
  async set(a) {
    if (a.id === 'all' && !a.delete) throw new Error('expr: id "all" is for delete (a new one: no id)');
    if (a.delete) {
      if (a.id == null) throw new Error('expr: delete takes id or "all"');
      if (a.id === 'all') { const n = this.list.length; await this.setList([]); return { id: 'all', deleted: true, n }; }
      this.remove(this.byId(a.id, 'expr')); return { id: a.id, deleted: true };
    }
    const was = a.id != null ? this.byId(a.id, 'expr') : null, text = a.text !== undefined ? exprText(a.text) : was ? was.text : '';
    if (a.mark != null && !MARK_KINDS.includes(a.mark)) throw new Error(`expr: mark is ${MARK_KINDS.join(', ')}, not ${JSON.stringify(a.mark)}`);
    for (const k of ['on', 'row', 'gap', 'follow']) {   // "false" was true (B-24)
      if (a[k] != null && typeof a[k] !== 'boolean') throw new Error(`expr: ${k} is true or false, not ${JSON.stringify(a[k])}`); }
    if (!text) throw new Error('expr: text (an expression of the signals: PSEL && !PREADY)');
    if (a.follow && a.gap) throw new Error('expr: gap (the waves cut to its matches) or follow (the gaps by its changes), not both');
    if (a.follow && a.row === false) throw new Error('expr: follow draws its row: not with row false');
    if (a.measure != null && a.measure !== false && !measureNorm(a.measure)) {
      throw new Error(`expr: measure is ${MEASURE_KINDS.join(' or ')} (null: none), not ${JSON.stringify(a.measure)}`); }
    if (a.measure && a.row === false) throw new Error('expr: measure draws its arrows over its row: not with row false');
    const count = a.count !== undefined ? countNorm(a.count) : was ? was.count : null;
    if (a.count != null && a.count !== false && a.count !== '' && !count) {
      throw new Error(`expr: count is a signal ("clk", "clk:fall") or {signal, edge}, not ${JSON.stringify(a.count)}`); }
    if (a.count && typeof a.count === 'object' && a.count.edge != null && !COUNT_EDGES.includes(a.count.edge)) {
      throw new Error(`expr: count's edge is ${COUNT_EDGES.join(', ')}, not ${JSON.stringify(a.count.edge)}`); }
    const scope = a.scope !== undefined ? exprText(a.scope) : was ? was.scope : '';
    // checked when given or when its scope changes; one kept that no longer resolves (another dump) lets the rest change (B-13)
    if (count && (a.count !== undefined || (a.scope !== undefined && scope !== (was ? was.scope : '')) || !was)) {
      try { countEdge(countRow(this.v.M, scope, count.signal, this.v.sortIgnore || []), count.edge); } catch (e) { throw new Error('expr: ' + e.message); } }
    const same = this.list.findIndex(y => y !== was && y.text === text);   // in any scope: its row ƒ and the gaps' path are by the text (B-22)
    const where = same >= 0 && this.list[same].scope !== scope ? `, scope ${this.list[same].scope || 'the top'}` : '';
    if (same >= 0) throw new Error(`expr: it is there already (id ${same + 1}${where})`);
    const res = await this.value({ text, scope }); if (res.err) throw new Error(`expr: ${res.err}`);
    if (a.radix !== undefined || a.analog !== undefined) {   // checked before anything changes: a refused command leaves the list as it was
      if (!(a.row !== undefined ? a.row : was && was.row)) throw new Error('expr: radix and analog are of its row: give row: true');
      if (a.analog && (res.width || 1) < 2) throw new Error('expr: analog is of a bus (wider than a bit)');
    }
    const x = was || exprNorm({ expr: text, row: false }), before = was && { ...was }, oldKey = was && 'ƒ ' + was.text;
    Object.assign(x, { text, scope, res, k: null });
    if (a.label !== undefined) x.label = a.label == null ? '' : String(a.label);
    if (a.color !== undefined) x.color = a.color || null;
    if (a.on !== undefined) x.on = !!a.on;
    if (a.row !== undefined) x.row = !!a.row;
    if (a.mark != null) x.mark = a.mark;
    if (a.measure !== undefined) x.measure = measureNorm(a.measure);
    if (a.count !== undefined) x.count = count;
    if (x.measure && a.row === undefined) x.row = true;   // (its arrows are over its row)
    if (a.row === false && x.measure) x.measure = null;   // (and off with it: the row button the same, review 2026-12-02 B-12)
    if (a.gap) this.unfollow();   // (before ✂: as setGap)
    if (a.gap !== undefined) x.gap = !!a.gap;
    if (!was) this.list.push(x);
    if (was && oldKey !== 'ƒ ' + text) { this.moveLook(oldKey, 'ƒ ' + text); this.moveFollow(oldKey, 'ƒ ' + text); }   // its row's radix, analog, gaps
    try { this.rowLook(x, a); } catch (e) {   // undone: the list and the expression as they were
      if (was) { for (const k of Object.keys(x)) if (!(k in before)) delete x[k]; Object.assign(x, before);
        if (oldKey !== 'ƒ ' + text) this.moveLook('ƒ ' + text, oldKey); } else this.list.splice(this.list.indexOf(x), 1);
      throw e;
    }
    // off: its path gone from gapSignals whether the gaps are on or not (live it stayed with them off, the file dropped it: B-22)
    if (a.follow !== undefined && (a.follow ? !this.following(x) : this.follows(x))) this.setFollow(x, !!a.follow, true);
    if (a.row === false && this.follows(x)) this.setFollow(x, false, true);
    this.save(); this.render(); this.redraw();
    this.told(was ? { changed: x.text } : { added: x.text });
    if (a.gap !== undefined || a.follow !== undefined) this.v.flushHeld();   // (in a run: the rows ƒ laid out, the gaps by them)
    const cut = (a.gap !== undefined || a.follow !== undefined) && this.v.gapParts(50);   // what the waves leave now
    await this.measRead(x);   // (a large dump: the counted signal read, its numbers in the answer: M-04)
    return Object.assign(this.summary(x), cut ? { cut } : {});
  }
  async goTo(a) {
    if (a.dir != null && a.dir !== 1 && a.dir !== -1) throw new Error('expr_go: dir is 1 or -1');
    const x = a.id == null && !this.cur ? this.list.find(y => y.on) : this.byId(a.id, 'expr_go');
    if (!x) throw new Error('expr_go: no expression is marked');
    x.res = x.res || await this.value(x);
    if (x.res.err) throw new Error(`expr_go: ${x.res.err}`);
    const r = await this.go(x, a.dir || 1, a.n);
    return Object.assign({ id: this.list.indexOf(x) + 1 }, r || { n: 0 });
  }
  look(r) {
    const v = this.v; if (r.type !== 'sig') return r;
    const rx = v.radixes.get(r.full), an = v.analogs.get(r.full);
    if (rx && r.radix !== rx) { if (!('radix0' in r)) r.radix0 = r.radix; r.radix = rx; }
    if (an !== undefined && r.analog !== an) { if (!('analog0' in r)) r.analog0 = r.analog; r.analog = an; }
    return r;
  }
  // a row ƒ renamed (its expression's text changed): its radix and analog kept under the new name, and what sits on it — the
  // markers, their Δ, the bookmarks and the spans (review 2026-12-02 B-14)
  moveLook(from, to) {
    const v = this.v; let n = 0, b = 0; if (from === to) return;   // (the same text: nothing to move, else it went)
    for (const M of [v.radixes, v.analogs]) if (M.has(from)) { M.set(to, M.get(from)); M.delete(from); n++; }
    const mv = p => (p === from ? (b++, to) : p);
    for (const x of v.bms || []) x.signal = mv(x.signal);
    for (const m of v.umarks || []) { m.signal = mv(m.signal); m.dsignal = mv(m.dsignal); }
    for (const sp of v.spans || []) if (sp.signals) sp.signals = sp.signals.map(mv);
    if (n) v.saveRows();
    if (b && v.saveBookmarks) { v.saveBookmarks(); if (v.renderNotes) v.renderNotes(); }
  }
  // expr radix / analog: of its row ƒ (a bus: wider than a bit), as the menu gives a signal's
  rowLook(x, a) {
    if (a.radix === undefined && a.analog === undefined) return;
    if (!x.row) throw new Error('expr: radix and analog are of its row: give row: true');
    const r = exprRows(this.st, this.list).find(q => q.x === x); if (!r) return;
    if (a.radix !== undefined) this.v.setRadix(r, a.radix, true);   // (checked by the command)
    if (a.analog !== undefined) { if ((r.width || 1) < 2 && a.analog) throw new Error('expr: analog is of a bus (wider than a bit)');
      this.v.setAnalog(r, a.analog == null ? null : +a.analog || false, true); }
    this.v.saveRows();
  }
  // what expr_markers puts markers by: its id, text, label, colour and stretches
  async spansOf(id, op) {
    const x = this.byId(id, op); x.res = x.res || await this.value(x);
    if (x.res.err) throw new Error(`${op}: ${x.res.err}`);
    return { id: this.list.indexOf(x) + 1, text: x.text, label: x.label, color: this.color(x), spans: x.res.spans };
  }
  // its markers are on the waves (expr_markers, → Δ)
  marked(x) { return this.v.umarks.some(m => m.expr === x.text); }
  // every expression's numbers; with id its stretches in [from, to], limit of them from offset on
  async matchesOf(a, from, to) {
    await Promise.all(this.list.map(async x => { x.res = x.res || await this.value(x); }));
    if (a.id == null) { for (const x of this.list) await this.measRead(x); return { exprs: this.list.map(x => this.summary(x)) }; }
    const x = this.byId(a.id, 'expr_matches'); if (x.res.err) throw new Error(`expr_matches: ${x.res.err}`);
    await this.measRead(x);
    const int = (k, min) => { if (a[k] != null && !(Number.isInteger(a[k]) && a[k] >= min)) {   // (0 looped a pager, -1 lost one: B-25)
      throw new Error(`expr_matches: ${k} is a whole number, ${min} or more, not ${JSON.stringify(a[k])}`); } };
    int('limit', 1); int('offset', 0);
    if (to < from) throw new Error('expr_matches: "to" is before "from"');
    const S = x.res.spans.filter(([p, q]) => q >= from && p <= to), lim = a.limit == null ? 100 : a.limit, off = a.offset || 0;
    const m = this.meas(x), I = m ? m.iv.filter(([p, q]) => q >= from && p <= to) : null;   // its measures in the window, paged as its matches
    const ms = I && { measures: I.slice(off, off + lim).map(([p, q, n]) => (n === undefined ? [p, q, q - p] : [p, q, q - p, n])), measures_total: I.length };
    return Object.assign(this.summary(x), { total: S.length, matches: S.slice(off, off + lim) }, ms || {},
      off + lim < Math.max(S.length, I ? I.length : 0) ? { next_offset: off + lim } : {});
  }
}

/* ---------------- static SVG (WaveSVG): the same rows from the WaveJSON's "sva".bind[].results ---------------- */
// A binding without results (a page built without the sva binary, a hand-made figure) is evaluated in the page through
// the panel's path (evaluateScope) and the figure drawn again. The bound signals are not repeated unless svaSignals is
// true (the figure shows them already).
const SVGST = new WeakMap();
// the rows of the results' own signals (name -> path in the dump): {name: row}; a figure without the hierarchy (a
// clock-sampled view) has the path below the scope
function rowsOf(M, o) {
  const out = {}, pre = o && o.scope ? o.scope + '.' : null;
  for (const [n, p] of Object.entries((o && o.signals) || {})) {
    const rel = pre && p.startsWith(pre) ? p.slice(pre.length) : null;
    const r = M.rows.find(r => r.type === 'sig' && !r.same && (r.full === p || (r.src && (r.src.path === p || r.src.abs === p)))) ||
      (rel && M.rows.find(r => r.type === 'sig' && !r.same && r.full === rel));
    if (r) out[n] = r;
  }
  return out;
}   // WaveJSON -> {binds: [{assert, scope, results, draw}], wait}
function svgRows(M, S) {
  const x = M.src.sva, binds = pageBinds(M), exprs = (x && Array.isArray(x.exprs) && x.exprs) || [];   // a figure: their rows and marks as a viewer draws them
  if (!binds.length && !exprs.length) return null;
  let k = SVGST.get(M.src);
  if (!k) SVGST.set(M.src, k = { binds: binds.map(b => ({ assert: b.assert, scope: b.scope || '', results: b.results || null, draw: {} })), xst: {},
    exprs: exprs.map(exprNorm).filter(e => e.text) });
  // the expressions' measures, as a viewer draws them: arrows over their rows ƒ, each in its lane (kept by its value)
  Object.assign(k.xst, { timed: M.timed, laneH: S.laneHeight, color: x => exprColor(x, k.exprs.indexOf(x)),
    meas: x => (x.mcs && x.mcs.res === x.res ? x.mcs.m : (x.mcs = { res: x.res, m: measureOf(M, x) }).m) });
  if (!k.wait && G.WAVELENS_SVA_WASM && k.binds.some(b => !b.results)) k.wait = svgEvaluate(M, S, k);
  if (!k.xwait && G.WAVELENS_SVA_WASM && k.exprs.length) k.xwait = svgExprs(M, S, k);
  const ok = drawnOf(S, filterOf(S.svaFilter)), I = scopeInfo(M), at = new Map([[-1, exprRows(k.xst, k.exprs.filter(e => e.res && !e.res.err))]]);
  const lanes = [];   // the focused attempts' $past, $stable …: their lanes (as the viewer's selected one)
  for (const b of k.binds) {
    const o = outcome(b), map = o && rowsOf(M, o), x = LIB.byLabel.get(b.assert);
    if (!o || (ok && !ok(queryItem(x && x.a, b, map))) || (o.missing || []).length) continue;
    const g = I.group(b.scope), key = g ? g.id : -1;
    const copies = S.svaSignals === true ? [...new Set(Object.values(map))] : [];
    const rows = assertionRows(b.draw, b.results, { S, label: b.assert, scope: b.scope, copies, map, view: null, focus: focusOf(o),
      base: { anc: g ? g.anc.concat(g.id) : [], depth: g ? g.depth + 1 : 0 }, sel: () => -1, pick: () => {} });
    lanes.push(...b.draw.lanesOf(focusOf(o)));
    if (!at.has(key)) at.set(key, []);
    at.get(key).push(...rows);
  }
  for (const e of k.exprs) {
    const r = e.measure && e.row && e.res && !e.res.err && k.xst.rows && k.xst.rows.get(e); if (r) lanes.push({ row: r, lane: measureLane(e) });
  }
  return [Object.assign(g => at.get(g ? g.id : -1) || [], { marks: () => exprMarks(k.exprs), lanes: () => lanes,
    keeps: () => (k.exprs.some(exprCuts) ? exprKeeps(k.exprs) : null) })];
}
// the expressions of a figure, valued in the page (the files of its "sva" for package constants), then drawn again
function svgExprs(M, S, k) {
  pageFiles([M]);
  const p = (LIB.files.some(f => !f.parsed) ? reparse() : LIB.parsing || reparse()).then(async () => {
    for (const e of k.exprs) { try { e.res = await valueOf(M, S.sortIgnore || [], e); } catch (err) { e.res = { err: err.message }; } }
    G.WaveLens.redrawSvgs();
  });
  LIB.svgs.add(p);
  return p;
}
function svgEvaluate(M, S, k) {
  pageFiles([M]);
  const fake = { M, sortIgnore: S.sortIgnore || [] };
  const p = (LIB.files.some(f => !f.parsed) ? reparse() : LIB.parsing || reparse()).then(async () => {
    const by = new Map();
    for (const b of k.binds) {
      const x = !b.results && LIB.byLabel.get(b.assert); if (!x) continue;
      b.res = resolve(fake, x.a, b.scope);
      if (!b.res.ok) continue;
      if (!by.has(b.scope)) by.set(b.scope, []);
      by.get(b.scope).push(b);
    }
    for (const bs of by.values()) { try { await evaluateScope(fake, bs, () => {}); } catch (err) { /* the figure stays without them */ } }
    G.WaveLens.redrawSvgs();
  });
  LIB.svgs.add(p);
  return p;
}

/* ---------------- start ---------------- */
function start() {
  if (!G.WaveLens || !G.WaveLens.plugin) return;
  // the settings of this plugin (wavelens.config.js lists them): the list open at start, which groups, the signals again
  if (G.WaveLens.registerDefaults) G.WaveLens.registerDefaults({ svaOpen: false, svaShow: null, svaFilter: null, svaSignals: 'view',
    exprsOpen: false });
  G.WaveLens.registerTokens({ 'sva-pass': '--sva-pass', 'sva-fail': '--sva-fail', 'sva-disabled': '--sva-disabled', 'sva-active': '--sva-active',
    'sva-capped': '--sva-capped' });
  localFiles();
  let pending = null;
  G.WaveLens.plugin(v => {
    if (v.sva) return;
    pageFiles([v.M]);
    if (G.WAVELENS_SVA_WASM) new Exprs(v);   // its rows first under the top, before the assertion groups
    new Panel(v);
    // one parse for all the viewers built in this task
    if (!pending) pending = Promise.resolve().then(() => { pending = null; return reparse(); });
  });
  if (G.WaveLens.svgPlugin) G.WaveLens.svgPlugin(svgRows);
  SVA.ready = () => (pending || Promise.resolve()).then(() => LIB.parsing).then(() => Promise.all([...LIB.panels].map(p => p.queue).concat([...LIB.svgs])));
}
start();
})(window);
