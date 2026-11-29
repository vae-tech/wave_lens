#!/usr/bin/env python3
"""The lazy page as a workplace: a VCD read as it is needed by the page itself (lazyOpen; wavelens/src/big.js, the lazy
machinery of view.js / model.js) and the Modules panel's signals pane (wavelens/src/modules.js): the checks of the review
of 2026-11-28 (docs/reviews/review-2026-11-28-global).

  PYTHONDONTWRITEBYTECODE=1 python3 tests/review_1128_lazy.py [--only features,state,walk,pane,compare] [--keep] [--times]

Standalone (playwright, chromium headless; wavelens/viewer.html from file://, small dumps made in a temporary directory,
lazyOpen 0 and a small BIG.piece so that they are read as a gigabyte one is). Each check prints
  ok name                      as it should be
  XFAIL name (ID): observed    a bug the review found, still there (expected to fail: take the id out of KNOWN when it is fixed)
  XPASS name (ID)              a known bug that no longer shows: fixed? (exit 1: the list here is to be updated)
  FAIL name: observed          broken, and not a known bug (exit 1)
SMOKE_TIME_SCALE (as tests/smoke.py) stretches the waits on a slow machine."""
import json, os, pathlib, random, shutil, sys, tempfile, time

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
SCALE = float(os.environ.get('SMOKE_TIME_SCALE', '1') or 1)
KNOWN = {   # check -> the review's id of the bug it meets (all fixed on review-1128-fixes; a new one here until it is)
}
INP = 'input[type=file][accept=".vcd,.fst,.json"]'
V0 = 'WaveLens.views()[0]'
CFG = {'lazyKeep': 300, 'lazyBuckets': 50}
PIECE = 4000
res = {'ok': 0, 'XFAIL': 0, 'XPASS': 0, 'FAIL': 0}
only = None


def check(name, good, seen=''):
    """good: the behaviour that should be; a known bug's check is expected not to hold."""
    known = KNOWN.get(name)
    kind = ('XPASS' if known else 'ok') if good else ('XFAIL' if known else 'FAIL')
    res[kind] += 1
    print(f'{kind} {name}' + (f' ({known})' if known else '') + (f': {seen}' if seen != '' and kind != 'ok' else ''), flush=True)


def wait(page, ms):
    page.wait_for_timeout(int(ms * SCALE))


def code(n):
    c = ''
    n += 1
    while n:
        n -= 1; c += chr(33 + n % 94); n //= 94
    return c


def design_vcd(cycles=3000, mods=4, seed=1):
    """tb: a busy clk and cnt, quiet slow / state (an enum) / ev / valid, a real; a struct pkt; modules u0.. with cores:
    quiet signals. 10 ns a cycle."""
    rnd = random.Random(seed)
    out = ['$timescale 1ns $end', '$attrbegin misc 07 st_t 3 IDLE RUN DONE 00 01 10 1 $end', '$scope module tb $end']
    vs = []

    def var(w, name, kind='wire', ref=False):
        c = code(len(vs)); vs.append((c, w, kind))
        if ref:
            out.append('$attrbegin misc 07 "" 1 $end')
        out.append(f'$var {kind} {w} {c} {name}' + (f' [{w - 1}:0]' if w > 1 and kind == 'wire' else '') + ' $end')
        return len(vs) - 1
    clk, rst, cnt, slow = var(1, 'clk'), var(1, 'rst_n'), var(16, 'cnt'), var(8, 'slow')
    state, ev, temp, valid = var(2, 'state', ref=True), var(1, 'ev'), var(64, 'temp', 'real'), var(1, 'valid')
    out.append('$scope struct pkt $end'); hdr = var(4, 'hdr'); ln = var(8, 'len'); out.append('$upscope $end')
    quiet = []
    for a in range(mods):
        out.append(f'$scope module u{a} $end'); quiet += [var(8, 'a'), var(1, 'b'), var(1, 'c')]
        for k in range(2):
            out.append(f'$scope module core{k} $end')
            quiet += [var(rnd.choice([1, 4, 8, 32]), f's{d}') for d in range(6)]
            out.append('$upscope $end')
        out.append('$upscope $end')
    out += ['$upscope $end', '$enddefinitions $end', '#0', '$dumpvars']
    out += [f'r0 {c}' if k == 'real' else f'0{c}' if w == 1 else f'b0 {c}' for c, w, k in vs] + ['$end']
    evs = {cycles * 3 // 20, cycles * 9 // 20, cycles * 15 // 20}
    C = lambda i: vs[i][0]
    for cy in range(cycles):
        t = cy * 10
        out += [f'#{t + 5}', f'1{C(clk)}', f'b{(cy + 1) & 0xffff:b} {C(cnt)}']
        if cy == 3: out.append(f'1{C(rst)}')
        if cy % 100 == 99: out.append(f'b{(cy // 100) % 3:b} {C(state)}')
        if cy % 500 == 499: out += [f'b{(cy // 500) & 0xff:b} {C(slow)}', f'r{cy / 7:.3f} {C(temp)}']
        if cy in evs: out.append(f'1{C(ev)}')
        if cy - 1 in evs: out.append(f'0{C(ev)}')
        if cy % 50 == 7: out += [f'{(cy // 50) & 1}{C(valid)}', f'b{cy % 16:b} {C(hdr)}', f'b{cy % 251:b} {C(ln)}']
        if rnd.random() < 0.08:
            i = rnd.choice(quiet); c, w, k = vs[i]
            out.append(f'{rnd.getrandbits(1)}{c}' if w == 1 else f'b{rnd.getrandbits(w):b} {c}')
        out += [f'#{t + 10}', f'0{C(clk)}']
    return '\n'.join(out) + '\n'


def pane_vcd(big=700):
    """tb (clk, data, a struct pkt), tb.u0 (x, y, Zed), tb.big (s0.. : more than the pane draws), tb.wide.sub0..2 (q0..9)."""
    out, vs = ['$timescale 1ns $end', '$scope module tb $end'], []

    def var(w, name):
        c = code(len(vs)); vs.append((c, w)); out.append(f'$var wire {w} {c} {name} $end'); return c
    clk = var(1, 'clk'); data = var(8, 'data [7:0]')
    out.append('$scope struct pkt $end'); var(4, 'hdr [3:0]'); var(8, 'len [7:0]'); out.append('$upscope $end')
    out.append('$scope module u0 $end'); var(1, 'x'); var(1, 'y'); var(4, 'Zed [3:0]'); out.append('$upscope $end')
    out.append('$scope module big $end')
    for i in range(big): var(1, f's{i}')
    out += ['$upscope $end', '$scope module wide $end']; var(1, 'own')
    for s in range(3):
        out.append(f'$scope module sub{s} $end')
        for i in range(10): var(1, f'q{i}')
        out.append('$upscope $end')
    out += ['$upscope $end', '$upscope $end', '$enddefinitions $end', '#0', '$dumpvars']
    out += [f'0{c}' if w == 1 else f'b0 {c}' for c, w in vs] + ['$end']
    for t in range(1, 200):
        out += [f'#{t * 5}', f'{t % 2}{clk}']
        if t % 10 == 0: out += [f'b{t & 255:b} {data}', f'1{vs[10 + t][0]}']
    return '\n'.join(out) + '\n'


class Ctx:
    def __init__(self, browser, tmp):
        self.browser, self.tmp, self.errs = browser, tmp, []

    def page(self, slow=0):
        ctx = self.browser.new_context(viewport={'width': 1360, 'height': 900})
        p = ctx.new_page()
        p.on('pageerror', lambda e: self.errs.append(str(e)))
        p.goto((ROOT / 'wavelens' / 'viewer.html').as_uri()); p.wait_for_load_state('load')
        p.wait_for_function('window.WaveLens && WaveLens.views().length > 0', timeout=int(60000 * SCALE))
        p.evaluate("""() => { window.__toasts = []; const P = WaveLens.WaveView.prototype, t = P.toast;
          P.toast = function (m) { window.__toasts.push(String(m)); return t.apply(this, arguments); }; }""")
        if slow:   # every read of the File takes this long: a walk that lasts
            p.evaluate("""ms => { const A = Blob.prototype.arrayBuffer; Blob.prototype.arrayBuffer = function () {
              return new Promise(ok => setTimeout(ok, ms)).then(() => A.call(this)); }; }""", slow)
        return p

    def open(self, p, path, lazy=True, wait_walk=True, cfg=None, piece=PIECE):
        c = dict(CFG); c.update(cfg or {}); c['lazyOpen'] = 0 if lazy else False
        p.evaluate("([c, n]) => { WaveLens.configure(c); WaveLens.internal.BIG.piece = n; window.__before = WaveLens.views()[0]; }", [c, piece])
        p.locator(INP).first.set_input_files(str(path))
        p.wait_for_function(f'{V0} && {V0} !== window.__before && {V0}.M.rows.length > 3', timeout=int(60000 * SCALE))
        if lazy and wait_walk:
            p.wait_for_function(f'{V0}.root.wlBig && {V0}.root.wlBig.ms != null', timeout=int(60000 * SCALE))
        wait(p, 200)


# what the scripts below share: v, M, row(path), sl(ms), settle() (the lazy reads and windows in flight done), run(cmd)
PRE = """const v = WaveLens.views()[0], M = v.M, o = {}, sl = ms => new Promise(ok => setTimeout(ok, ms));
  const row = p => M.rows.find(r => r.full === p);
  const idle = () => !v.winAsk && !(v.wholeQ && v.wholeQ.size);   // (v.winT is a timer's id, never cleared: WIN_DEBOUNCE 150 ms waited instead)
  const settle = async () => { for (let i = 0; i < 200; i++) { await sl(25); await (v.lazyQ || 0); if (idle()) { await sl(220); await (v.lazyQ || 0); if (idle()) break; } } };
  const run = async c => { try { const [r] = await v.run([c]); return r && r.error ? 'ERR ' + r.error : r; } catch (e) { return 'THROW ' + e.message; } };
  const logs = () => v.logList().map(x => x.level + ': ' + x.text);
"""

FEATURES = "async () => {" + PRE + """
  v.draw(); await settle(); await v.need(M.rows.filter(r => r.depth <= 1)); await settle();
  const names = ['tb.clk', 'tb.cnt', 'tb.slow', 'tb.state', 'tb.ev', 'tb.valid'];
  o.busy = [!!row('tb.clk').sum, !!row('tb.cnt').sum, !!row('tb.slow').sum];
  // the whole time: what a busy signal cannot say is said, a quiet one answers
  await run({ op: 'select', signal: 'tb.slow' }); await run({ op: 'range', from: 1000000, to: 20000000, signal: 'tb.slow' }); o.rangeQuiet = v.rangeText();
  await run({ op: 'select', signal: 'tb.clk' }); await run({ op: 'range', from: 1000000, to: 20000000, signal: 'tb.clk' }); o.fitRangeBusy = v.rangeText();
  await run({ op: 'range' });
  o.fitValBusy = String(v.valueAt(row('tb.cnt'), 12345000));
  await run({ op: 'cursor', t: 10000000 }); window.__toasts.length = 0;
  o.fitEdgeBusy = [(await run({ op: 'edge', dir: 1, signal: 'tb.clk' })).moved, window.__toasts.slice(-1)[0] || ''];
  await run({ op: 'cursor', t: 10000000 }); o.edgeQuiet = (await run({ op: 'edge', dir: 1, signal: 'tb.ev' })).t;
  // zoomed in: exact
  await run({ op: 'view', from: 10000000, to: 10400000 }); v.draw(); await settle(); v.draw(); await settle();
  o.zoomVals = [10000000, 10000005, 10399999].map(t => names.map(p => v.valueAt(row(p), t)).join(','));
  await run({ op: 'select', signal: 'tb.clk' }); await run({ op: 'range', from: 10010000, to: 10390000, signal: 'tb.clk' }); o.zoomRange = v.rangeText();
  await run({ op: 'range' }); await run({ op: 'cursor', t: 10200000 });
  o.zoomEdge = (await run({ op: 'edge', dir: 1, signal: 'tb.clk' })).t;
  await run({ op: 'cursor', t: 10399000 }); o.edgeAcross = [];
  for (let i = 0; i < 3; i++) { const r = await run({ op: 'edge', dir: 1, signal: 'tb.clk' }); await settle(); o.edgeAcross.push(r && r.t); }
  // an analog row of the busy bus over a short window: its scale
  await run({ op: 'analog', signals: 'tb.cnt', rows: 3 }); await run({ op: 'view', from: 12340000, to: 12350000 }); v.draw(); await settle(); v.draw(); await settle();
  o.an = row('tb.cnt').an ? [row('tb.cnt').an.lo, row('tb.cnt').an.hi] : null;
  await run({ op: 'analog', signals: 'tb.cnt', rows: false });
  // the features that need a signal whole (lazyWhole)
  await run({ op: 'cycles', on: true, clock: 'tb.clk' }); await settle(); await run({ op: 'cursor', t: 10003000 }); o.cycle = v.cycText();
  await run({ op: 'cycles', on: false });
  const g = await run({ op: 'gaps', on: true, view: true, signals: 'tb.ev', clock: 'tb.clk' }); await settle();
  o.gaps = (() => { try { return v.gapParts(10).parts; } catch (e) { return 'THROW ' + e.message; } })(); await run({ op: 'gaps', reset: true });
  const ex = async text => { const r = await run({ op: 'expr', text, scope: 'tb' }); await settle(); return typeof r === 'string' ? r : [r.n, r.first, r.last]; };
  o.exprBusy = await ex("cnt == 16'h0300"); o.exprClocked = await ex("@(posedge clk) state == 2'd1"); o.exprQuiet = await ex("slow > 8'd2 && valid");
  const f = await run({ op: 'fsm_stats', signal: 'tb.state' }); o.fsm = typeof f === 'string' ? f : f.states.map(s => [s.state, s.entries, s.time]);
  o.bits = await (async () => { await run({ op: 'bits', signals: 'tb.cnt' }); await run({ op: 'duplicate', signals: 'tb.cnt', radix: 'dec' }); v.draw(); await settle();
    return (v.rowsL || []).filter(r => (r.of && r.of.full === 'tb.cnt') || r.dupOf).slice(0, 20).map(r => String(v.valueAt(r, 10200000))).join(' '); })();
  if (window.SVA) { try {
    await SVA.loadFiles([{ name: 'a.sv', text: "module tb;\\n  a_ev: assert property (@(posedge clk) ev |-> valid);\\n  a_cnt: assert property (@(posedge clk) cnt != 16'h0300);\\nendmodule\\n" }]);
    await SVA.ready(); const bs = ['a_ev', 'a_cnt'].map(n => { try { return v.sva.bind(n, 'tb'); } catch (e) { return { error: e.message }; } });
    await v.sva.queue; await settle();
    o.sva = bs.map(b => b.error || (b.results && b.results.assertions && b.results.assertions[0] ? [b.results.assertions[0].stats.pass, b.results.assertions[0].stats.fail] : null));
  } catch (e) { o.sva = 'THROW ' + e.message; } }
  const pc = await run({ op: 'picture', format: 'wavedrom', from: 10000000, to: 10200000 }); o.wavedrom = typeof pc === 'string' ? pc : JSON.stringify(pc.wavedrom).length;
  return o; }"""


def features(C, vcd):
    """Whole and lazy give the same answers where the lazy page answers, and it says where it does not."""
    out = {}
    for mode in ('whole', 'lazy'):
        p = C.page(); C.open(p, vcd, lazy=mode == 'lazy')
        try:
            out[mode] = p.evaluate(FEATURES)
        except Exception as e:
            out[mode] = {'error': str(e)[:300]}
        p.context.close()
    W, L = out['whole'], out['lazy']
    if 'error' in W or 'error' in L:
        check('features_run', False, json.dumps(out)[:400]); return
    check('lazy_busy_is_summary', L['busy'] == [True, True, False] and W['busy'] == [False, False, False], [L['busy'], W['busy']])
    for k in ('rangeQuiet', 'edgeQuiet', 'zoomVals', 'zoomRange', 'zoomEdge', 'edgeAcross', 'cycle', 'gaps', 'exprBusy', 'exprClocked', 'exprQuiet', 'fsm',
              'bits', 'sva', 'wavedrom'):
        if k in W or k in L:
            check('same_' + k, k in W and k in L and W[k] == L[k] and not str(W[k]).startswith(('ERR', 'THROW')), f'whole {json.dumps(W.get(k))[:160]} lazy {json.dumps(L.get(k))[:160]}')
    check('fit_range_busy_said', 'read in part' in L['fitRangeBusy'] and '↑' not in L['fitRangeBusy'], L['fitRangeBusy'])
    check('fit_value_busy_said', L['fitValBusy'] == '…', L['fitValBusy'])
    check('fit_edge_busy_said', L['fitEdgeBusy'][0] is False and 'zoom in' in L['fitEdgeBusy'][1], L['fitEdgeBusy'])
    # an analog row's scale is the signal's over the dump (paint.js paintAnalog), whatever window of it is read
    check('analog_scale_whole_dump', L['an'] == W['an'] and W['an'] == [0, 3000], {'whole': W['an'], 'lazy': L['an']})


def state(C, vcd):
    """A view made on a lazy dump, kept and found again: Open… of the same dump (the kept view), undo over a read, a link."""
    p = C.page(); C.open(p, vcd)
    r = p.evaluate("async () => {" + PRE + """
      const rs = await v.run([{ op: 'group', name: 'G', signals: ['tb.u3.core1.s3', 'tb.cnt', 'tb.u2.b'] }, { op: 'bookmark', n: 1, t: 5000000, signal: 'tb.u1.a', text: 'bm' },
        { op: 'marker', t: 6000000, label: 'M1', signal: 'tb.u2.core0.s2' }, { op: 'paint', signals: 'tb.u3.core1.s5', color: '#ff0000' }, { op: 'hide', signals: 'tb.u1' },
        { op: 'view', from: 4000000, to: 7000000 }]);
      await settle(); return { errs: rs.filter(r => r && r.error).map(r => r.error), st: v.state() }; }""")
    check('state_made', not r['errs'], r['errs'])
    st = r['st']
    SEE = "async () => {" + PRE + """ v.draw(); await settle();
      return { groups: v.ugroups.map(g => [g.name, g.signals]), hidden: [...v.hiddenRows], view: [Math.round(v.t0), Math.round(v.t0 + v.span)],
        read: ['tb.u3.core1.s3', 'tb.cnt', 'tb.u2.b'].map(p => !row(p).lazy), vals: (v.rowsL || []).filter(r => r.ug).slice(0, 3).map(r => String(v.valueAt(r, 5500000))),
        painted: v.painted.get('tb.u3.core1.s5') || null, log: logs().filter(x => /^error/.test(x)) }; }"""
    want = {'groups': [['G', ['tb.u3.core1.s3', 'tb.cnt', 'tb.u2.b']]], 'hidden': ['tb.u1'], 'view': [4000000, 7000000], 'read': [True, True, True]}
    # the same dump opened again in the page (Open…): the kept view, its group's rows read
    C.open(p, vcd); a = p.evaluate(SEE)
    check('reopen_keeps_view', all(a[k] == want[k] for k in ('groups', 'hidden')) and a['painted'], a)
    check('reopen_group_rows_read', a['read'] == [True, True, True] and '' not in a['vals'] and not a['log'], a)
    p.context.close()
    # the state file loaded on a fresh page of the same dump
    p = C.page(); C.open(p, vcd)
    e = p.evaluate("async st => { try { await WaveLens.views()[0].setState(st); return null; } catch (e) { return e.message; } }", st); a = p.evaluate(SEE)
    check('state_loaded_on_lazy', e is None and all(a[k] == want[k] for k in want) and '' not in a['vals'], [e, a])
    # undo over a read: the rows read stay read
    r = p.evaluate("async () => {" + PRE + """
      await run({ op: 'hide', signals: 'tb.rst_n' }); await sl(150);
      const g = M.rows.find(r => r.type === 'group' && r.path === 'tb.u2'); v.collapsed.delete(g.id); v.foldTouched = true; v.renderNamesNow(); v.draw(); await settle();
      const rd = () => !row('tb.u2.a').lazy && row('tb.u2.a').tr.length > 0; o.read = rd();
      await run({ op: 'paint', signals: 'tb.u2.a', color: '#00ff00' }); await sl(150);
      await v.undo(); await sl(200); await v.undo(); await sl(200); o.after = [rd(), v.hiddenRows.has('tb.rst_n'), !!v.painted.get('tb.u2.a')];
      await v.undo(1); await v.undo(1); await sl(200); o.redo = [rd(), v.hiddenRows.has('tb.rst_n'), !!v.painted.get('tb.u2.a')]; return o; }""")
    check('undo_over_a_read', r['read'] and r['after'] == [True, False, False] and r['redo'] == [True, True, True], r)
    # a link to a moment on the lazy view: the cursor, the signal (in a folded module) selected and read
    p.evaluate("location.hash = '#t=6.6us&sel=tb.u3.core1.s2'"); wait(p, 1200)
    r = p.evaluate("(() => { const v = WaveLens.views()[0]; return [v.cursor, v.sel && v.sel.full, v.sel && !v.sel.lazy]; })()")
    check('link_on_lazy', r == [6600000, 'tb.u3.core1.s2', True], r)
    p.context.close()


def walk(C, vcd, tmp):
    """While the walk runs: the page answers; ⟳ and another dump opened; a walk that fails; the file changed on the disk."""
    small = tmp / 'small.vcd'
    small.write_text('$timescale 1ns $end $scope module t $end $var wire 1 ! a $end $upscope $end $enddefinitions $end\n#0\n0!\n#5\n1!\n#9\n0!\n')
    p = C.page(slow=120); C.open(p, vcd, wait_walk=False); wait(p, 400)
    r = p.evaluate(f"""(async () => {{ const v = {V0}, B = v.root.wlBig, t = performance.now();
      const x = await Promise.race([v.run([{{ op: 'cursor', t: 5000000 }}]), new Promise(ok => setTimeout(() => ok('late'), 2000))]);
      return [B.ms == null, x !== 'late', Math.round(performance.now() - t), window.__toasts.some(m => /finding where its signals change/.test(m))]; }})()""")
    check('midwalk_page_answers', r[0] and r[1] and r[2] < 1000 and r[3], r)
    # ⟳ while the walk runs: a new viewer, the old walk stopped, and no error of it in the log
    p.evaluate(f"window.__v1 = {V0}; window.__B1 = {V0}.root.wlBig; {V0}.reloadAll()")
    p.wait_for_function(f"{V0} !== window.__v1", timeout=int(30000 * SCALE)); wait(p, 600)
    r = p.evaluate(f"[window.__B1.stopped, {V0}.logList().filter(x => x.level === 'error').map(x => x.text)]")
    check('reload_midwalk_stops_walk', r[0] is True, r)
    check('reload_midwalk_no_error', not r[1], r[1])
    # a small dump (read whole) opened while the large one is walked: its walk stopped, its notes and its pieces let go
    p.evaluate(f"window.__B2 = {V0}.root.wlBig; window.__v1 = {V0}; WaveLens.configure({{ lazyOpen: 64 }})")
    mid = p.evaluate("window.__B2.ms == null")
    p.locator(INP).first.set_input_files(str(small))
    p.wait_for_function(f"{V0} !== window.__v1", timeout=int(30000 * SCALE)); wait(p, 300)
    n1 = p.evaluate("window.__B2.pieces.length"); wait(p, 1000)
    r = p.evaluate(f"[window.__B2.stopped, window.__B2.pieces.length, {V0}.root.wlBig === window.__B2, {V0}.opts.title]")
    check('small_dump_stops_walk', mid and r[0] is True and r[1] == n1, {'mid': mid, 'stopped': r[0], 'pieces': [n1, r[1]]})
    check('small_dump_frees_cache', r[2] is False, 'root.wlBig is still the large dump\'s (its pieces held)')
    p.context.close()
    # a time that goes back in the middle of the file: the header shows, the walk's error is in the log and on the rows
    bad = tmp / 'back.vcd'; t = vcd.read_text(); i = t.index('#10005\n'); bad.write_text(t[:i] + '#7\n' + t[i:])
    p = C.page(); C.open(p, bad, wait_walk=False); wait(p, 2500)
    r = p.evaluate(f"""(() => {{ const v = {V0}; return [v.M.rows.length > 20, v.logList().filter(x => x.level === 'error').map(x => x.text), v.M.rows.find(r => r.full === 'tb.clk').unread || '']; }})()""")
    check('walk_error_said', r[0] and any('cannot be read as it is needed: time goes back: #7 after #10000' in x for x in r[1]) and 'time goes back' in r[2], r)
    p.context.close()
    # the file written again after it was opened (a simulation still running): a read of it fails; is it said for what it is?
    live = tmp / 'live.vcd'; shutil.copy(vcd, live)
    p = C.page(); C.open(p, live)
    p.evaluate(f"(() => {{ const B = {V0}.root.wlBig; B.cache.clear(); B.held = 0; window.__toasts.length = 0; }})()")   # (a dump above the 256 MB held)
    with open(live, 'a') as fh: fh.write('#30005\n1!\n')
    p.evaluate(f"(() => {{ const v = {V0}; v.expandAll(); v.draw(); }})()"); wait(p, 1500)
    r = p.evaluate(f"[{V0}.logList().filter(x => x.level === 'error').map(x => x.text), window.__toasts.slice(-2)]")
    check('changed_file_error', len(r[0]) > 0, 'a read of a changed file: no error')
    check('changed_file_said', any(('changed' in x or 'written' in x or '⟳' in x) and 'permission' not in x for x in r[0]), r[0][:1])
    # ⟳ with a handle reads the file of now: every row again
    p.evaluate("""() => { const i = document.createElement('input'); i.type = 'file'; i.id = 'fresh'; document.body.append(i); }""")
    p.locator('#fresh').set_input_files(str(live))
    p.evaluate(f"""(() => {{ const v = {V0}; v.opts.dumpSrc.handle = {{ name: 'live.vcd', getFile: async () => document.getElementById('fresh').files[0] }}; window.__v1 = v; v.reloadAll(); }})()""")
    p.wait_for_function(f"{V0} !== window.__v1 && {V0}.root.wlBig && {V0}.root.wlBig.ms != null", timeout=int(30000 * SCALE)); wait(p, 1200)
    r = p.evaluate(f"(() => {{ const v = {V0}; return [v.M.t1, v.M.rows.filter(r => r.unread).length]; }})()")
    check('changed_file_reload', r == [30005000, 0], r)
    # a file that is no VCD (a .wlf, a .vcd.gz of lazyOpen MB or more): given up on after its start, not read whole in search of a header
    noise = tmp / 'noise.wlf'; noise.write_bytes(os.urandom(3 << 20))
    p.evaluate("""() => { const i = document.createElement('input'); i.type = 'file'; i.id = 'noise'; document.body.append(i);
      const S = Blob.prototype.slice; window.__rd = 0; Blob.prototype.slice = function (a, b) {
        if (this.name === 'noise.wlf') window.__rd += Math.max(0, Math.min(b == null ? this.size : b, this.size) - (a || 0)); return S.apply(this, arguments); }; }""")
    p.locator('#noise').set_input_files(str(noise))
    r = p.evaluate("""async () => { const f = document.getElementById('noise').files[0]; let e = null; try { await WaveLens.internal.bigVcd(f); } catch (x) { e = x.message; }
      return [e, window.__rd, f.size]; }""")
    check('not_a_vcd_refused', r[0] is not None and 'not a VCD' in r[0], r)
    check('not_a_vcd_given_up_early', r[1] <= (3 << 20) // 2, f'{r[1]} of {r[2]} bytes read (and held) before "{r[0]}"')
    p.context.close()


PANE = "async () => {" + PRE + """
  const T = () => { const t = window.__toasts.slice(); window.__toasts.length = 0; return t.filter(x => !/finding where/.test(x)); };
  o.openAtStart = !!v.mods; if (!v.mods) v.modules(true); const m = v.mods;
  const at = p => m.rows.findIndex(([nd]) => nd.g.path === p), type = (el, s) => { el.value = s; el.dispatchEvent(new Event('input', { bubbles: true })); };
  const pk = () => v.ugroups.map(g => [g.name, g.signals.map(x => x.split('.').pop())]);
  m.fi = at('tb.big'); m.render(true);
  o.shown = [m.sigs.length, (m.sEl.querySelector('.msx') || {}).textContent || '', m.el.querySelector('.msn').textContent];
  type(m.sqEl, 's69'); o.filter = m.sigs.map(r => r.name); type(m.sqEl, '');
  // Add to waves: twice, then one more; undo and redo
  m.pickSig(3); m.pickSig(1, { ctrlKey: true }); await m.sigAct('sadd'); o.add1 = pk(); await m.sigAct('sadd'); o.add2 = pk();
  o.addedRead = ['tb.big.s3', 'tb.big.s1'].map(p => !row(p).lazy); await settle(); o.addedReadLater = ['tb.big.s3', 'tb.big.s1'].map(p => !row(p).lazy);
  m.pickSig(0); await m.sigAct('sadd'); o.add3 = pk();
  await v.undo(); await sl(100); o.undo = pk(); await v.undo(1); await sl(100); o.redo = pk();
  // Hide and Show, undo
  m.pickSig(10); m.pickSig(11, { ctrlKey: true }); await m.sigAct('shide'); o.hide = [...v.hiddenRows];
  await v.undo(); await sl(100); o.hideUndo = [...v.hiddenRows];
  await m.sigAct('shide'); await m.sigAct('sshow'); o.show = [[...v.hiddenRows], v.sel && v.sel.full];
  // Show of a signal whose module is hidden: it is in the view
  await run({ op: 'hide', signals: 'tb.u0' }); m.fi = at('tb.u0'); m.render(true); m.pickSig(0); await m.sigAct('sshow'); await sl(50);
  o.showInHidden = [v.shown(m.sigs[0]), [...v.hiddenRows]]; await run({ op: 'show', signals: 'tb.u0' });
  // under Only: Show and Enter on a signal Only leaves out
  await run({ op: 'only', modules: ['tb.big'] }); T(); m.fi = at('tb.u0'); m.render(true); m.pickSig(1); await m.sigAct('sshow'); await sl(50);
  o.showUnderOnly = [v.shown(m.sigs[1]), v.sel && v.sel.full, v.only && v.only.on, T().some(x => /Only paused/.test(x))];
  await run({ op: 'only', modules: ['tb.big'] }); T(); m.fi = at('tb.u0'); m.render(true); v.goSignal(m.sigs[2]); await sl(50);
  o.goUnderOnly = [v.sel && v.sel.full, v.only && v.only.on, T().some(x => /Only paused/.test(x))]; await run({ op: 'only', clear: true }); T();
  // a struct: one signal of the pane; go, add, hide
  m.fi = at('tb'); m.render(true); o.tb = m.sigs.map(r => r.name);
  { const i = m.sigs.findIndex(r => r.name === 'pkt'); if (i >= 0) { try { v.goSignal(m.sigs[i]); o.goStruct = v.sel && (v.sel.full || v.sel.path); } catch (e) { o.goStruct = 'THROW ' + e.message; }
      m.pickSig(i); const n = v.ugroups.length ? v.ugroups[0].signals.length : 0; await m.sigAct('sadd'); o.addStruct = [(v.ugroups[0] || { signals: [] }).signals.length - n, T()];
      await m.sigAct('shide'); o.hideStruct = [[...v.hiddenRows], T()]; await m.sigAct('sshow'); } }
  // the filter and the find: the same matches
  m.fi = at('tb.wide'); m.subEl.checked = true; m.subEl.dispatchEvent(new Event('change'));
  o.subs = m.sigs.length; o.rel = m.sigs.length > 3 ? m.sEl.querySelector('.msr[data-i="3"] .nm').textContent : '';
  o.filters = [];
  for (const q of ['sub1.q9', 'Q9', 'q1 q2', 'zzz']) { type(m.sqEl, q); const a = m.sigList().all.length; const f = await run({ op: 'find', query: 'wide.' + q }); await run({ op: 'find', query: '' });
    o.filters.push([q, a, f && f.count]); }
  type(m.sqEl, ''); m.subEl.checked = false; m.subEl.dispatchEvent(new Event('change'));
  // a pick, then the pane's filter: a shift+click picks a run of what is listed now
  m.fi = at('tb.big'); m.render(true); m.pickSig(40); type(m.sqEl, 's1'); m.pickSig(2, { shiftKey: true });
  o.shiftAfterFilter = [...m.ssel].map(r => r.name); type(m.sqEl, '');
  // a pick, then another module: nothing of the first stays picked, a shift+click starts anew
  m.fi = at('tb.big'); m.render(true); m.pickSig(4); m.pickSig(6, { ctrlKey: true }); m.fi = at('tb.u0'); m.render(true);
  o.pickOtherModule = [m.ssel.size, m.el.querySelector('button[data-a=sadd]').disabled]; m.pickSig(0, { shiftKey: true }); o.shiftOtherModule = [...m.ssel].map(r => r.full);
  o.picked = pk(); o.title = m.el.querySelector('.mt').textContent;
  return o; }"""


def pane(C, mods, vcd):
    """The Modules panel's signals pane."""
    p = C.page(); C.open(p, mods)
    try:
        r = p.evaluate(PANE)
    except Exception as e:
        check('pane_run', False, str(e)[:400]); p.context.close(); return
    check('pane_open_at_start', r['openAtStart'] is True, r['openAtStart'])
    check('pane_500_and_more', r['shown'][0] == 500 and r['shown'][1].startswith('200 more') and r['shown'][2] == '700 signals', r['shown'])
    check('pane_filter', r['filter'][0] == 's69' and 's169' in r['filter'] and 's699' in r['filter'] and 's96' not in r['filter'] and len(r['filter']) == 25, r['filter'])   # (fuzzy, as the find)
    check('pane_add_twice', r['add1'] == [['Picked', ['s3', 's1']]] and r['add2'] == r['add1'], [r['add1'], r['add2']])
    check('pane_added_are_read', r['addedReadLater'] == [True, True], [r['addedRead'], r['addedReadLater']])
    check('pane_add_undo', r['add3'] == [['Picked', ['s3', 's1', 's0']]] and r['undo'] == r['add2'] and r['redo'] == r['add3'], [r['add3'], r['undo'], r['redo']])
    check('pane_hide_show', r['hide'] == ['tb.big.s10', 'tb.big.s11'] and r['hideUndo'] == [] and r['show'] == [[], 'tb.big.s10'], [r['hide'], r['hideUndo'], r['show']])
    check('pane_show_in_hidden_module', r['showInHidden'][0] is True, r['showInHidden'])
    check('pane_show_under_only', r['showUnderOnly'][0] is True and r['showUnderOnly'][1] == 'tb.u0.y', r['showUnderOnly'])
    check('pane_go_under_only', r['goUnderOnly'] == ['tb.u0.Zed', False, True], r['goUnderOnly'])
    check('pane_struct_one_signal', 'pkt' in r['tb'] and 'hdr' not in r['tb'], r['tb'])
    check('pane_go_struct', str(r.get('goStruct')).startswith('tb.pkt.'), r.get('goStruct'))   # the struct opened, its first field selected
    check('pane_struct_add_hide', r.get('addStruct', [0])[0] >= 1 and r.get('hideStruct', [[]])[0] != [], [r.get('addStruct'), r.get('hideStruct')])
    check('pane_submodules', r['subs'] == 31 and r['rel'].startswith('sub0.'), [r['subs'], r['rel']])
    check('pane_filter_as_find', all(a == b for q, a, b in r['filters']) and r['filters'][0][1] == 1 and r['filters'][3][1] == 0, r['filters'])
    check('pane_shift_after_filter', r['shiftAfterFilter'] and all(n.startswith('s1') for n in r['shiftAfterFilter']) and len(r['shiftAfterFilter']) <= 3, r['shiftAfterFilter'][:8])
    check('pane_pick_other_module', r['pickOtherModule'] == [0, True], r['pickOtherModule'])
    check('pane_shift_other_module', r['shiftOtherModule'] == ['tb.u0.x'], r['shiftOtherModule'])
    # the keys, with the keyboard
    p.evaluate(f"(() => {{ const m = {V0}.mods; m.fi = m.rows.findIndex(([nd]) => nd.g.path === 'tb.big'); m.render(true); m.ssel.clear(); m.renderSigs(); }})()")
    p.locator('.wv-mods .msq').click(); p.keyboard.type('s12'); p.keyboard.press('ArrowDown'); p.keyboard.press('Shift+ArrowDown'); p.keyboard.press('Shift+ArrowDown')
    k = {'run': p.evaluate(f"[...{V0}.mods.ssel].map(r => r.name)"), 'focus': p.evaluate("document.activeElement.className")}
    n0 = p.evaluate(f"({V0}.ugroups.find(g => g.name === 'Picked') || {{ signals: [] }}).signals.length")
    p.keyboard.press('a'); wait(p, 300); k['a'] = p.evaluate(f"({V0}.ugroups.find(g => g.name === 'Picked') || {{ signals: [] }}).signals.length") - n0
    p.keyboard.press('/'); k['slash'] = p.evaluate("document.activeElement.className")
    p.keyboard.press('Escape'); k['escFilter'] = p.evaluate(f"[{V0}.mods && {V0}.mods.sqEl.value, !!{V0}.mods]")
    p.keyboard.press('ArrowDown'); p.keyboard.press('Enter'); wait(p, 200); k['enter'] = p.evaluate(f"{V0}.sel && {V0}.sel.full")
    p.keyboard.press('Escape'); k['escPick'] = p.evaluate(f"[{V0}.mods && {V0}.mods.ssel.size, !!{V0}.mods]")
    p.keyboard.press('Escape'); k['escClose'] = p.evaluate(f"!!{V0}.mods")
    check('pane_keys', k['run'] == ['s12', 's102', 's112'] and 'msl' in k['focus'] and k['a'] == 3 and 'msq' in k['slash'] and k['escFilter'] == ['', True] and
          k['enter'] == 'tb.big.s0' and k['escPick'] == [0, True] and k['escClose'] is False, k)
    # modulesOpen: 'large' a lazy dump only, true every dump, false none; ⟳ follows the setting
    m = {}
    for mo in ("'large'", 'true', 'false'):
        p.evaluate(f"WaveLens.configure({{ modulesOpen: {mo} }}); window.__v1 = {V0}; {V0}.reloadAll()")
        p.wait_for_function(f"{V0} !== window.__v1", timeout=int(30000 * SCALE)); wait(p, 500); m[mo] = p.evaluate(f"!!{V0}.mods")
    check('modules_open_setting', m == {"'large'": True, 'true': True, 'false': False}, m)
    # the panel closed by hand stays closed over ⟳ (as the FSM and the Runs panels stay as they were)
    p.evaluate(f"WaveLens.configure({{ modulesOpen: 'large' }}); window.__v1 = {V0}; {V0}.reloadAll()")
    p.wait_for_function(f"{V0} !== window.__v1", timeout=int(30000 * SCALE)); wait(p, 500)
    p.evaluate(f"{V0}.modules(false); window.__v1 = {V0}; {V0}.reloadAll()")
    p.wait_for_function(f"{V0} !== window.__v1", timeout=int(30000 * SCALE)); wait(p, 500)
    check('modules_panel_kept_over_reload', p.evaluate(f"!!{V0}.mods") is False, 'closed by hand, open again after ⟳')
    # another dump in the same viewer: the panel is of it
    p.evaluate("WaveLens.configure({ modulesOpen: 'large' })"); C.open(p, vcd)
    r = p.evaluate(f"(() => {{ const m = {V0}.mods; return m ? [m.el.querySelector('.mt').textContent, m.rows.map(([nd]) => nd.g.path).includes('tb.big'), document.querySelectorAll('.wv-mods').length, m.ssel.size] : null; }})()")
    check('pane_of_the_new_dump', r is not None and r[0] == vcd.name and r[1] is False and r[2] == 1 and r[3] == 0, r)
    # a small dump read whole after it: 'large' leaves the panel closed
    C.open(p, vcd, lazy=False); check('modules_closed_on_whole', p.evaluate(f"!!{V0}.mods") is False)
    p.context.close()


def compare(C, vcd, tmp):
    """Compare with… on a lazy page: over a window it is the whole page's answer, over the whole time it says why not."""
    b = tmp / 'b.vcd'; t = vcd.read_text(); i = t.index('#10205\n'); j = t.index('\n', i) + 1
    b.write_text(t[:j] + '1&\n#10207\n0&\n' + t[j:])   # ev (code &) rises in B only
    JS = "async () => {" + PRE + """ v.draw(); await settle(); window.__toasts.length = 0;
      const c = async x => { const r = await run(Object.assign({ op: 'compare', go: true }, x)); await settle(); return typeof r === 'string' ? r : [r.compared, r.differ, r.first]; };
      o.fit = await c({}); o.win = await c({ from: 10000000, to: 10400000 }); return o; }"""
    out = {}
    for mode in ('whole', 'lazy'):
        p = C.page(); C.open(p, vcd, lazy=mode == 'lazy')
        p.locator('input[type=file].cfile').first.set_input_files(str(b)); wait(p, 300)
        out[mode] = p.evaluate(JS); p.context.close()
    check('compare_window_same', out['whole']['win'] == out['lazy']['win'] and out['whole']['fit'] == out['lazy']['win'] and out['lazy']['win'][1] >= 1, out)
    check('compare_fit_said', isinstance(out['lazy']['fit'], str) and 'read in part' in out['lazy']['fit'], out['lazy']['fit'])


def main():
    global only
    args = sys.argv[1:]
    if '--only' in args:
        only = set(args[args.index('--only') + 1].split(','))
    t0 = time.time()
    tmp = pathlib.Path(tempfile.mkdtemp(prefix='wavelens-lazy-'))
    vcd = tmp / 'design.vcd'; vcd.write_text(design_vcd())
    mods = tmp / 'mods.vcd'; mods.write_text(pane_vcd())
    groups = {'features': lambda C: features(C, vcd), 'state': lambda C: state(C, vcd), 'walk': lambda C: walk(C, vcd, tmp),
              'pane': lambda C: pane(C, mods, vcd), 'compare': lambda C: compare(C, vcd, tmp)}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        C = Ctx(browser, tmp)
        for name, fn in groups.items():
            if only and name not in only:
                continue
            try:
                t = time.time(); fn(C)
                if '--times' in args:
                    print(f'  ({name}: {time.time() - t:.1f} s)', flush=True)
            except Exception as e:
                res['FAIL'] += 1; print(f'FAIL {name}: the section stopped: {str(e)[:400]}', flush=True)
        if C.errs:
            res['FAIL'] += 1; print('FAIL page_errors: ' + ' | '.join(C.errs[:5])[:600], flush=True)
        browser.close()
    if '--keep' in args:
        print('kept', tmp)
    else:
        shutil.rmtree(tmp, ignore_errors=True)
    print(' · '.join(f'{k} {n}' for k, n in res.items()) + f' · {time.time() - t0:.0f} s')
    return 1 if res['FAIL'] or res['XPASS'] else 0


if __name__ == '__main__':
    sys.exit(main())
