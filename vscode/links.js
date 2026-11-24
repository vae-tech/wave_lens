/* vscode/links.js — times and signals in a line of a log or the terminal as links to the dump's WaveLens tab (extension.js), and a
   page's Copy link from the tab ("dump.vcd#t=1234ns&sel=tb.u.sig"). Pure: the extension (node) requires it, tests/smoke.py loads it
   in a page. linksOf(text, patterns) -> [{start, end, ps, sig, dump, hash}]: ps the time in ps (null: none), sig a signal's path of
   the line (the first dotted name that is no file), dump / hash a link of a tab's Copy link. */
(function (root) {
  const UNIT_PS = { fs: 1e-3, ps: 1, ns: 1e3, us: 1e6, 'µs': 1e6, ms: 1e9, s: 1e12 };
  // (a number with separators of thousands, "1,234,500 ps", whole: it was 500 ps, check 2026-11-23 L-09)
  const NUM = '(?<t>(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?(?:e[-+]?\\d+)?)', UNIT = '\\s*(?<unit>fs|ps|ns|us|µs|ms|s)\\b(?!\\s*/)';
  const ELAPSED = '(?:elapsed|cpu|wall|real|user|run|sim(?:ulation)?|compile|load|build)';
  // a time as simulators and testbenches say it: "@ 1234 ns", "@1234ns", "at 1.234 us", "time=1234ns", "t = 5 ns", and a bare "1234 ns" — the
  // bare one in fs / ps / ns / us only ("Finished in 3 s", "100 ms timeout" are no times of a dump); none after a minus ("at -5 ns")
  const TIMES = [`@\\s*${NUM}${UNIT}`, `\\bat\\s+${NUM}${UNIT}`, `(?<!\\b${ELAPSED}\\s)\\b(?:time|t)\\s*[=:]\\s*${NUM}${UNIT}`];
  // the bare one: not a duration ("period 10ns", "late by 3 ns", "a 5 ns pulse"), not an elapsed time ("run time=12 ns"), and only when
  // the line has no time of the forms above (those durations were links to absolute times, the first of the line: L-06, L-09)
  const BARE = `(?<![\\w.\\-,])(?<!\\b(?:period|timeout|delay|width|pulse|by|after|for|within|every|than|of|took|lasts?|latency|skew|jitter)\\s+)` +
    `(?<!\\b${ELAPSED}\\s+(?:time|t)\\s*[=:]\\s*)${NUM}\\s*(?<unit>fs|ps|ns|us|µs)\\b(?!\\s*/)(?!\\s+(?:pulse|period|delay|timeout|late|early|wide|long)\\b)`;
  // a time with no unit, as a simulator writes $time without $timeformat ("@ 1234: …", "UVM_INFO x.sv(25) @ 1234: …"): in the units of
  // the dump's $timescale (or wavelens.logTimeUnit), the tab tells them (check 2026-11-23 L-05)
  const UNITLESS = `(?:^|(?<=\\s))@\\s*(?<t>\\d+)\\s*:(?!\\d)`;
  // a dump's link: what Copy link gives in the tab
  // (letters of any script and + in a path; a path in quotes with any character: "my sims/out/tb.vcd"#t=5ns, as Copy link gives one
  // with a space)
  const DUMP = new RegExp("(?:([\"'])(?<qdump>[^\"'\\n]+\\.(?:vcd|fst))\\1|(?<dump>(?:[A-Za-z]:)?[\\p{L}\\p{N}_./\\\\~+@%=,-]*\\.(?:vcd|fst)))(?<hash>#[^\\s'\"<>)\\]]+)", 'giu');
  // a signal: a path of two names or more (tb.u_dma.req, top.data[3], top.gen[2].u_dma.req: an index in the middle too); a file's name
  // is not one, nor a logger's ("cocotb.regression", "logging.x", "self.x", "uvm_…")
  const SIG = /(?<![\w.$])(?<sig>[A-Za-z_][\w$]*(?:\[\d+\])?(?:\.[A-Za-z_][\w$]*(?:\[\d+\])?)+(?:\[\d+(?::\d+)?\])?)/g;
  // a path as Questa writes an instance, "/tb/dut/u_apb" (taken as tb.dut.u_apb: it was none, L-12)
  const SLASH = /(?<![\w/.])\/(?<sig>[A-Za-z_]\w*(?:\/[A-Za-z_]\w*)+)(?![\w/.])/g;
  const NOT_SIG = /^(?:cocotb|logging|self|uvm_\w*)\./i;
  const FILES = /\.(?:py|pyc|sv|svh|v|vh|vhd|vcd|fst|log|txt|json|html?|c|cc|cpp|h|hpp|tcl|do|f|yaml|yml|md|so|o|sh|js|wlf)$/i;
  // the decimal text with its point shifted by the unit, the nearest double (1.005 × 1e6 was a hair before 1005000: review
  // 2026-11-22 B-11; 15 digits lost the 16th from 1e15 ps: check 2026-11-23 L-07); a separator of thousands dropped ("1,234,500 ps", L-09)
  const UNIT_EXP = { fs: -3, ps: 0, ns: 3, us: 6, 'µs': 6, ms: 9, s: 12 };
  const toPs = (t, unit) => { const u = unit && unit.toLowerCase(), m = /^(\d+(?:\.\d+)?)(?:e([-+]?\d+))?$/i.exec(String(t).replace(/,/g, ''));
    return u && Object.prototype.hasOwnProperty.call(UNIT_EXP, u) && m ? +`${m[1]}e${(+(m[2] || 0)) + UNIT_EXP[u]}` : null; };
  // the user's patterns -> regexes; bad: the ones that are no regex, or have no group "t" (said by the extension, once)
  function compile(list, bad = []) {
    const out = [];
    for (const p of Array.isArray(list) ? list : []) {
      try { const rx = p instanceof RegExp ? new RegExp(p.source, p.flags.includes('g') ? p.flags : p.flags + 'g') : new RegExp(String(p), 'gi');
        if (!/\(\?<t>/.test(rx.source)) { bad.push(`${p}: no group "t" (the time)`); continue; }
        out.push(rx); } catch (e) { bad.push(`${p}: ${e.message}`); }
    }
    return out;
  }
  // the signal of the line: the first dotted name after the time (at: where the time ends), else the first of the line; files and loggers
  // are none
  function sigOf(text, at = 0) {
    const all = []; SIG.lastIndex = 0;
    for (let m; (m = SIG.exec(text));) if (!FILES.test(m.groups.sig) && !/^\d/.test(m.groups.sig) && !NOT_SIG.test(m.groups.sig)) all.push(m);
    SLASH.lastIndex = 0;
    for (let m; (m = SLASH.exec(text));) all.push({ index: m.index, groups: { sig: m.groups.sig.replace(/\//g, '.') } });
    all.sort((a, b) => a.index - b.index);
    const after = all.find(m => m.index >= at) || all[0];
    return after ? after.groups.sig : null;
  }
  // own: the user's patterns (wavelens.logLinks), each with the groups t and unit (and sig), tried first; a time with no unit (an own
  // pattern without "unit", "@ 1234:"): ps null, n its number, in the units the tab's dump says (gotoOf)
  function linksOf(text, own = []) {
    const s = String(text || ''), out = [], taken = [];
    const free = (a, b) => !taken.some(([p, q]) => a < q && b > p);
    const put = o => { if (free(o.start, o.end)) { taken.push([o.start, o.end]); out.push(o); } };
    DUMP.lastIndex = 0;
    for (let m; (m = DUMP.exec(s));) put({ start: m.index, end: m.index + m[0].length, ps: null, sig: null, dump: m.groups.qdump || m.groups.dump, hash: m.groups.hash });
    const timed = () => out.some(o => o.ps != null || o.n != null);
    for (const [rx, bare] of [...compile(own).map(r => [r]), ...compile(TIMES).map(r => [r]), ...compile([UNITLESS]).map(r => [r]),
      ...compile([BARE]).map(r => [r, true])]) {
      if (bare && timed()) break;   // a line with an "@ / at / time=" time: its bare lengths are durations
      rx.lastIndex = 0;
      for (let m; (m = rx.exec(s));) {
        if (!m[0]) { rx.lastIndex++; continue; }
        const g = m.groups || {}, ps = g.unit ? toPs(g.t, g.unit) : null, n = g.unit ? null : +String(g.t).replace(/,/g, '');
        if (g.unit ? ps == null || !isFinite(ps) : !isFinite(n)) continue;
        put({ start: m.index, end: m.index + m[0].length, ps, ...(n != null ? { n } : {}), sig: g.sig || sigOf(s, m.index + m[0].length), dump: null, hash: null });
      }
    }
    return out.sort((a, b) => a.start - b.start);
  }
  // a hash of Copy link -> the goto command's arguments
  function hashArgs(hash) {
    const o = {};
    for (const part of String(hash || '').replace(/^#/, '').split('&')) {
      const k = part.indexOf('='), key = k < 0 ? '' : part.slice(0, k);
      if (['t', 'sel', 'view', 'bm'].includes(key)) try { o[key] = decodeURIComponent(part.slice(k + 1)); } catch (e) { o[key] = part.slice(k + 1); }
    }
    delete o.view;   // the tab has one viewer
    return o;
  }
  // a link -> the goto command; unit: the ps of one unit of a time without one (l.n: the dump's $timescale, "100ps" -> 100), 1 when unknown
  const unitPs = ts => { const m = /^\s*(\d+)\s*(fs|ps|ns|us|µs|ms|s)\s*$/i.exec(String(ts || '')); return m ? +m[1] * UNIT_PS[m[2].toLowerCase()] : null; };
  const gotoOf = (l, unit = 1) => (l.hash ? hashArgs(l.hash) : Object.assign({ t: l.ps != null ? `${l.ps}ps` : `${toPs(String(l.n), 'ps') * (unit || 1)}ps` },
    l.sig ? { sel: l.sig } : {}));
  const badPatterns = list => { const bad = []; compile(list, bad); return bad; };
  const api = { linksOf, hashArgs, gotoOf, toPs, sigOf, badPatterns, unitPs };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.WaveLensLinks = api;
})(typeof window !== 'undefined' ? window : this);
