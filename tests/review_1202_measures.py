#!/usr/bin/env python3
"""The measures on the expressions (⟷: an arrow from match to match or over each, a signal's edges counted; wavelens/sva.js
measureOf, edgeTimes, countIn, countRow, measurePaint, svgRows) in the page: the checks of the review of 2026-12-02
(docs/reviews/review-2026-12-02-global). Numbers counted by hand on dumps written here.

  PYTHONDONTWRITEBYTECODE=1 python3 tests/review_1202_measures.py [--only counts,line,draw,api,state,lazy,compare,fixes] [--build DIR]

Standalone (playwright, chromium headless; pages made by tools/mkhtml.py from hand-written VCDs and a WaveJSON in
BUILD/review_1202 (the gate's; --build DIR sets BUILD), else /tmp/wavelens-review-1202-scratch/mut/pages; the large dump read as
needed: wavelens/viewer.html with lazyOpen 0 and a small BIG.piece). Each check prints
  ok name                      as it should be
  XFAIL name (ID): observed    a bug the review found, still there (expected to fail: take the id out of KNOWN when it is fixed)
  XPASS name (ID)              a known bug that no longer shows: fixed? (exit 1: the list here is to be updated)
  FAIL name: observed          broken, and not a known bug (exit 1)
SMOKE_TIME_SCALE (as tests/smoke.py) stretches the waits on a slow machine.

The dump m.vcd (1 ns; the page's times are ps): go is true over [20,23) [40,43) [60,63) [100,103), so "to the next match" is three
arrows (20,40] (40,60] (60,100]; s rises at 20 40 61 100 and falls at 30 60 99 (an edge exactly at an arrow's start and at its end,
off the clock's edges at 5, 15, …); f changes first at 25; d is a bus between plain values, dx between values with x / z bits; st a
string; en is in tb.u1 and in tb.u2."""
import json, os, pathlib, re, subprocess, sys, time

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
SCALE = float(os.environ.get('SMOKE_TIME_SCALE', '1') or 1)
if '--build' in sys.argv[1:]:
    os.environ['BUILD'] = sys.argv[sys.argv.index('--build') + 1]
TMP = pathlib.Path(os.environ['BUILD']) / 'review_1202' if os.environ.get('BUILD') else pathlib.Path('/tmp/wavelens-review-1202-scratch/mut/pages')
KNOWN = {   # check -> the id of the bug in the report (docs/reviews/review-2026-12-02-global); all fixed on fix-1202
}
INP = 'input[type=file][accept=".vcd,.fst,.json"]'
V0 = 'WaveLens.views()[0]'
res = {'ok': 0, 'XFAIL': 0, 'XPASS': 0, 'FAIL': 0}


def check(name, good, seen=''):
    """good: the behaviour that should be; a known bug's check is expected not to hold."""
    known = KNOWN.get(name)
    kind = ('XPASS' if known else 'ok') if good else ('XFAIL' if known else 'FAIL')
    res[kind] += 1
    print(f'{kind} {name}' + (f' ({known})' if known else '') + (f': {seen}' if seen != '' and kind != 'ok' else ''), flush=True)


def wait(page, ms):
    page.wait_for_timeout(int(ms * SCALE))


def vcd(ts, sigs, end):
    """A VCD of [(path, width, kind, [(t, value)])] up to the time end."""
    o, ev, tree = [f'$timescale {ts} $end'], {}, {}
    for i, (path, w, kind, ch) in enumerate(sigs):
        c, parts, d = chr(33 + i), path.split('.'), tree
        for p in parts[:-1]:
            d = d.setdefault(p, {})
        d[parts[-1]] = (c, w, kind)
        for t, x in ch:
            ev.setdefault(t, []).append(f's{x} {c}' if kind == 'string' else f'{x}{c}' if w == 1 else f'b{x} {c}')

    def emit(d):
        for k, x in d.items():
            if isinstance(x, dict):
                o.append(f'$scope module {k} $end'); emit(x); o.append('$upscope $end')
            else:
                o.append(f'$var {x[2]} {x[1]} {x[0]} {k}{f" [{x[1] - 1}:0]" if x[1] > 1 and x[2] != "string" else ""} $end')
    emit(tree); o.append('$enddefinitions $end'); ev.setdefault(end, [])
    for t in sorted(ev):
        o.append(f'#{t}'); o += ev[t]
    return '\n'.join(o) + '\n'


def clk(end, half=5):
    return [(t, (t // half) % 2) for t in range(0, end + 1, half)]


def pulses(ps):
    return [(0, 0)] + [x for a, b in ps for x in ((a, 1), (b, 0))]


M_SIGS = [('tb.clk', 1, 'wire', clk(130)),
          ('tb.go', 1, 'wire', pulses([(20, 23), (40, 43), (60, 63), (100, 103)])),
          ('tb.s', 1, 'wire', [(0, 0), (20, 1), (30, 0), (40, 1), (60, 0), (61, 1), (99, 0), (100, 1)]),
          ('tb.f', 1, 'wire', [(0, 0), (25, 1), (45, 0), (85, 1)]),
          ('tb.d', 4, 'wire', [(0, '0000'), (22, '0011'), (31, '0101'), (50, '1001'), (70, '1010'), (80, '1011')]),
          ('tb.dx', 4, 'wire', [(0, '0000'), (24, '0x1x'), (28, '1x1x'), (50, '0000'), (72, 'zz1x'), (75, 'zz0x'), (90, '0001')]),
          ('tb.st', 1, 'string', [(0, 'IDLE'), (25, 'RUN'), (45, 'DONE'), (70, 'IDLE')]),
          ('tb.u1.en', 1, 'wire', pulses([(20, 30), (50, 60), (90, 95)])),
          ('tb.u2.en', 1, 'wire', pulses([(10, 15)]))]
BIG_N = 6000   # the clock's half periods in big.vcd: more changes than lazyKeep, so it is held in part


def mkhtml(*args):
    r = subprocess.run([sys.executable, '-I', str(ROOT / 'tools' / 'mkhtml.py'), *map(str, args)], capture_output=True, text=True,
                       env=dict(os.environ, PYTHONDONTWRITEBYTECODE='1'))
    if r.returncode:
        raise RuntimeError(f'mkhtml {" ".join(map(str, args))}: {(r.stderr or r.stdout).strip()[-400:]}')


def dumps():
    """The dumps and their pages -> {name: path}."""
    TMP.mkdir(parents=True, exist_ok=True)
    w = lambda name, text: ((TMP / name).write_text(text), TMP / name)[1]
    D = {'m.vcd': w('m.vcd', vcd('1ns', M_SIGS, 130)),
         'b.vcd': w('b.vcd', vcd('1ns', [x for x in M_SIGS if x[0] != 'tb.s'], 130)),   # the other run: no tb.s
         'ps.vcd': w('ps.vcd', vcd('1ps', [('tb.clk', 1, 'wire', clk(60)), ('tb.go', 1, 'wire', pulses([(10, 11), (22, 23), (35, 36)]))], 60)),
         'big.vcd': w('big.vcd', vcd('1ns', [('tb.clk', 1, 'wire', clk(BIG_N * 5)),
                                              ('tb.go', 1, 'wire', pulses([(t, t + 3) for t in range(1000, BIG_N * 5, 4000)]))], BIG_N * 5))}
    # waves without time: go true in the cycles 1, 4, 8, 12 (arrows of 3, 4, 4 cycles); txt a row of texts changing at 3, 7, 9
    w('wj.json', json.dumps({'signal': [{'name': 'clk', 'wave': 'p...............'}, {'name': 'go', 'wave': '010.10..10..10..'},
                                         {'name': 'txt', 'wave': '=..=...=.=......', 'data': ['a', 'b', 'c', 'd']}]}))
    for name, sigs in (('m', [x[0] for x in M_SIGS]), ('ps', ['tb.clk', 'tb.go'])):
        w(f'{name}.config.json', json.dumps({'waves': f'{name}.vcd', 'exact': True, 'hierarchy': True, 'signals': sigs, 'config': {'nameWidth': 200}}))
        mkhtml('--config', TMP / f'{name}.config.json', '--out', TMP / f'{name}.html')
        D[name] = TMP / f'{name}.html'
    mkhtml(f'wj={TMP / "wj.json"}', '--out', TMP / 'wj.html')
    D['wj'] = TMP / 'wj.html'
    return D


PRE = """const SCALE = %s, v = %s, X = v.svaExprs, I = WaveLens.internal, o = {}, sl = ms => new Promise(r => setTimeout(r, ms * SCALE));
await SVA.ready();
const run1 = async c => (await v.run([c]))[0];
const lay = () => I.peek(v).lay.map(q => [q.row.type, q.row.type === 'lane' ? q.row.ids.join('|') : q.row.full, q.y, q.h]);
// the texts of an SVG that hold one of the words: [text, x, y]
const texts = (svg, ...words) => [...svg.matchAll(/<text x="([^"]*)" y="([^"]*)"[^>]*>([^<]*)</g)].map(m => [m[3], +m[1], +m[2]])
  .filter(t => words.some(w => t[0].includes(w)));
// the counts of expression id's arrows (expr_matches), or the error
const counts = async (id, count) => { const q = await v.run([{ op: 'expr', id, count }, { op: 'expr_matches', id }]);
  return q[0].error || q[1].error || q[1].measures.map(m => (m.length > 3 ? m[3] : undefined)); };
""" % (SCALE, V0)


class Ctx:
    def __init__(self, browser):
        self.browser, self.errs = browser, []

    def page(self, url):
        """A page in a context of its own (nothing kept from another check)."""
        ctx = self.browser.new_context(viewport={'width': 1400, 'height': 1000})
        p = ctx.new_page()
        p.set_default_timeout(int(60000 * SCALE))
        p.on('pageerror', lambda e: self.errs.append('pageerror: ' + str(e)[:300]))
        p.on('console', lambda m: self.errs.append('console: ' + m.text[:300]) if m.type == 'error' else None)
        p.goto(url.as_uri() if isinstance(url, pathlib.Path) else url); p.wait_for_load_state('load')
        p.wait_for_function('window.WaveLens && WaveLens.views().length > 0 && window.SVA')
        p.evaluate('SVA.ready()')
        return p

    def js(self, p, body, arg=None):
        return p.evaluate('async ARG => {' + PRE + body + '\n return o; }', arg)


def counts(C, D):
    """P1 P2 P3 P9, B-02 B-11: the numbers of the counts."""
    p = C.page(D['m'])
    g = C.js(p, """
      o.first = await run1({ op: 'expr', text: 'go', measure: 'next', count: 's:rise' });
      o.iv = (await run1({ op: 'expr_matches', id: 1 })).measures;
      for (const c of ['s:rise', 's:fall', 's:edge', 's:change', 'f', 'f:fall', 'f:change', 'd', 'd:change', 'dx', 'st', 'st:change', 'clk', 'en'])
        o[c] = await counts(1, c);
      o.bus_rise = await counts(1, 'd:rise');
      o.u1 = await run1({ op: 'expr', text: 'en', scope: 'tb.u1', measure: 'next', count: 'en' });
      o.u1m = (await run1({ op: 'expr_matches', id: 2 })).measures;
      o.u2 = await run1({ op: 'expr', text: 'go && 1', scope: 'tb.u2', measure: 'next', count: 'en' });
      o.u2m = (await run1({ op: 'expr_matches', id: 3 })).measures;
      o.top = await run1({ op: 'expr', text: 'go || 0', measure: 'next', count: 'en' });
      o.each = await run1({ op: 'expr', text: 's', measure: 'each', count: 'clk:edge' });
      o.eachm = (await run1({ op: 'expr_matches', id: 4 })).measures;""")
    ms = g['first'].get('measures') or {}
    check('next_arrows_from_start_to_start', g['iv'] == [[20000, 40000, 20000, 1], [40000, 60000, 20000, 0], [60000, 100000, 40000, 2]]
          and (ms.get('n'), ms.get('min'), ms.get('max')) == (3, 20000, 40000), f"{g['iv']} {ms}")
    # P1: (start, end]: s rises at 20 (arrow 1's start: not in it) and 40 (its end: in it; arrow 2's start: not in it), 61, 100 (arrow 3's end)
    check('count_rise_start_out_end_in', g['s:rise'] == [1, 0, 2] and ms.get('count') == {'signal': 'tb.s', 'edge': 'rise', 'min': 0, 'max': 2, 'total': 3},
          f"rises of s in (20,40] (40,60] (60,100]: {g['s:rise']} (by hand 1, 0, 2) {ms.get('count')}")
    # … and falls at 30, 60 (arrow 2's end: in it; arrow 3's start: not in it), 99
    check('count_fall_start_out_end_in', g['s:fall'] == [1, 1, 1], f"falls of s: {g['s:fall']} (by hand 1, 1, 1)")
    # P2
    check('count_edge_and_change_of_a_bit', g['s:edge'] == [2, 1, 3] and g['s:change'] == [2, 1, 3], f"edge {g['s:edge']} change {g['s:change']} (by hand 2, 1, 3)")
    check('count_first_change_of_the_signal', g['f'] == [1, 0, 1] and g['f:fall'] == [0, 1, 0] and g['f:change'] == [1, 1, 1],
          f"f (0, then 1 at 25, 0 at 45, 1 at 85): rise {g['f']} fall {g['f:fall']} change {g['f:change']} (by hand 1 0 1, 0 1 0, 1 1 1)")
    check('count_clock_rises', g['clk'] == [2, 2, 4], f"rises of clk (5, 15, …): {g['clk']} (by hand 2, 2, 4)")
    # P3
    check('bus_change_between_plain_values', g['d'] == [2, 1, 2] and g['d:change'] == [2, 1, 2] and 'is a bus' in str(g['bus_rise']),
          f"changes of d (22 31 | 50 | 70 80): {g['d']} {g['d:change']} (by hand 2, 1, 2); its rise: {g['bus_rise']}")
    # B-02: dx 0 -> 0x1x at 24 -> 1x1x at 28 | 0 at 50 | zz1x at 72 -> zz0x at 75 -> 1 at 90
    check('bus_change_between_x_values', g['dx'] == [2, 1, 3], f"changes of dx (24 28 | 50 | 72 75 90): {g['dx']} (by hand 2, 1, 3)")
    # B-11: a string is one "bit" wide: its default edge
    check('string_row_default_edge_is_change', g['st'] == [1, 1, 1], f"st (RUN at 25, DONE at 45, IDLE at 70) with no edge given: {g['st']}"
          f" (its changes: 1, 1, 1; with :change {g['st:change']})")
    check('string_row_change_asked', g['st:change'] == [1, 1, 1], g['st:change'])
    # P9
    u1, u2 = g['u1'].get('measures') or {}, g['u2'].get('measures') or {}
    check('count_name_from_the_scope_up', (u1.get('count') or {}).get('signal') == 'tb.u1.en' and g['u1m'] == [[20000, 50000, 30000, 1], [50000, 90000, 40000, 1]]
          and (u2.get('count') or {}).get('signal') == 'tb.u2.en' and [m[3] for m in g['u2m'] or []] == [0, 0, 0],
          f"en from tb.u1: {g['u1'].get('error') or u1.get('count')} {g['u1m']}; from tb.u2: {g['u2'].get('error') or u2.get('count')} {g['u2m']}")
    check('count_name_twice_refused', 'more than one signal' in str(g['top'].get('error')) and 'tb.u1.en, tb.u2.en' in str(g['top'].get('error'))
          and 'more than one signal' in str(g['en']), f"{g['top'].get('error') or g['top'].get('measures')} | {g['en']}")
    # each: s is 1 over [20,30) [40,60) [61,99) [100,130]: clk's edges in them (25 | 45 50 55 60 | 65 … 95 | 105 … 130)
    check('each_arrows_over_the_matches', g['eachm'] == [[20000, 30000, 10000, 2], [40000, 60000, 20000, 4], [61000, 99000, 38000, 7], [100000, 130000, 30000, 6]],
          f"{g['each'].get('error')} {g['eachm']}")
    p.context.close()
    # B-11 on a WaveJSON's row of texts (waves without time)
    p = C.page(D['wj'])
    g = C.js(p, """await run1({ op: 'expr', text: 'go', measure: 'next' });
      o.auto = await counts(1, 'txt'); o.change = await counts(1, 'txt:change');""")
    check('data_row_default_edge_is_change', g['auto'] == [1, 1, 1], f"txt (b at 3, c at 7, d at 9) in (1,4] (4,8] (8,12] with no edge given: {g['auto']}"
          f" (its changes: 1, 1, 1; with :change {g['change']})")
    check('data_row_change_asked', g['change'] == [1, 1, 1], g['change'])
    p.context.close()


def line(C, D):
    """P4 P5 P11, B-10 B-12: the panel's line, its ⟷ and ≡, the editor."""
    p = C.page(D['m'])
    C.js(p, "await run1({ op: 'expr', text: 'go', label: 'G', row: false }); X.toggle(true); await sl(200);")
    S = lambda: C.js(p, """const x = X.list[0], li = X.lineEl(x), b = li.querySelector('button[data-x="meas"]'), m = li.querySelector('.xm');
      await sl(300);
      o.x = [x.measure, x.row]; o.pressed = b.getAttribute('aria-pressed'); o.text = m ? m.textContent : null;
      o.lane = lay().some(q => q[0] === 'lane' && q[1] === 'xm:go'); o.rowf = lay().some(q => q[1] === 'ƒ go');
      o.named = [...v.root.querySelectorAll('.names .row.sva-expr')].map(e => e.textContent).some(t => t.includes('ƒ G'));""")
    btn = p.locator('.wv ol.xl > li button[data-x="meas"]').first
    a = S(); btn.click(); b = S()
    check('measure_button_on', a['x'] == [None, False] and a['pressed'] == 'false' and not a['lane'] and b['x'] == ['next', True] and b['pressed'] == 'true'
          and b['lane'] and b['rowf'] and b['named'], f'before {a} after a click {b}')
    check('measure_line_text', b['text'] == '⟷ to the next match: 3 · 20 ns … 40 ns, mean 26.667 ns', b['text'])
    C.js(p, "await v.undo(-1);"); u = S()
    C.js(p, "await v.undo(1);"); r = S()
    check('measure_button_undo_redo', u['x'] == [None, False] and not u['lane'] and u['text'] is None and r['x'] == ['next', True] and r['lane']
          and r['text'] == b['text'], f'undo {u} redo {r}')
    p.locator('.wv ol.xl > li button[data-x="meas"]').first.click(); c = S()
    check('measure_button_off', c['x'][0] is None and c['pressed'] == 'false' and not c['lane'] and c['text'] is None, c)
    # P5: the list of the matches
    C.js(p, "await run1({ op: 'expr', id: 1, measure: 'next', count: 'clk' });")
    p.locator('.wv ol.xl > li button[data-x="list"]').first.click()
    g = C.js(p, "await sl(300); const li = X.lineEl(X.list[0]); o.list = [...li.querySelectorAll('ol.atl li')].map(e => e.textContent); o.text = li.querySelector('.xm').textContent;")
    check('match_list_measures', g['list'] == ['#1 20 ns · 3 ns · ⟷ 20 ns · 2↑clk', '#2 40 ns · 3 ns · ⟷ 20 ns · 2↑clk', '#3 60 ns · 3 ns · ⟷ 40 ns · 4↑clk',
                                                '#4 100 ns · 3 ns'], g['list'])
    check('measure_line_count_text', g['text'] == '⟷ to the next match: 3 · 20 ns … 40 ns, mean 26.667 ns · ↑clk 2 … 4 (8 in all)', g['text'])
    # B-12: its row taken away while it is measured
    g = C.js(p, """const st = () => { const x = X.list[0]; return { measure: x.measure, row: x.row, lane: lay().some(q => q[0] === 'lane'),
        pressed: X.lineEl(x).querySelector('button[data-x="meas"]').getAttribute('aria-pressed') }; };
      o.r = await run1({ op: 'expr', id: 1, row: false }); await sl(300); o.cmd = st();
      await run1({ op: 'expr', id: 1, row: true, measure: 'next' }); await sl(200); o.back = st();""")
    ok = lambda s, err=None: bool(err) or s['measure'] is None or (s['row'] and s['lane'])
    check('row_false_on_a_measured_one_command', ok(g['cmd'], g['r'].get('error')),
          f"expr row: false on a measured expression: no error, {g['cmd']} (measured, ⟷ pressed, and no row nor lane to draw its arrows in)")
    p.locator('.wv ol.xl > li button[data-x="row"]').first.click()
    h = C.js(p, """await sl(300); const x = X.list[0]; o.s = { measure: x.measure, row: x.row, lane: lay().some(q => q[0] === 'lane'),
        pressed: X.lineEl(x).querySelector('button[data-x="meas"]').getAttribute('aria-pressed') };""")
    check('row_button_on_a_measured_one', g['back']['lane'] and ok(h['s']), f"the row button on a measured expression: {h['s']} (was {g['back']})")
    p.context.close()
    # P11: a new expression of the editor with Measure set
    p = C.page(D['m'])
    C.js(p, "X.toggle(true); await sl(200);")
    p.locator('.wv button[data-x="new"]').first.click()
    p.locator('.wv .xed textarea.src').fill('go')
    p.locator('.wv .xed .xms').select_option('next')
    p.locator('.wv .xed .xcn').fill('f')
    p.locator('.wv .xed button[data-x="apply"]').dispatch_event('click')   # (the editor's check redraws it under a pointer's click)
    g = C.js(p, """await sl(800); const x = X.list[0]; o.x = x ? [x.text, x.measure, x.row, x.count] : null; o.lay = lay().slice(0, 3).map(q => q.slice(0, 2));
      o.text = x && X.lineEl(x).querySelector('.xm') ? X.lineEl(x).querySelector('.xm').textContent : null;
      o.svg = texts(v.toSVG({ from: 0, to: 130000 }), '↑f').map(t => t[0]);""")
    check('editor_new_measured_has_its_row', g['x'] == ['go', 'next', True, {'signal': 'f', 'edge': None}] and g['lay'] == [['group', 'ƒ'], ['lane', 'xm:go'], ['sig', 'ƒ go']]
          and g['text'] == '⟷ to the next match: 3 · 20 ns … 40 ns, mean 26.667 ns · ↑f 0 … 1 (2 in all)'
          and g['svg'] == ['20 ns · 1↑f', '20 ns · 0↑f', '40 ns · 1↑f'], g)
    p.context.close()
    # B-10: the mean in the dump's own unit, and in cycles
    p = C.page(D['ps'])
    g = C.js(p, """await run1({ op: 'expr', text: 'go', measure: 'next' }); X.toggle(true); await sl(300);
      o.text = X.lineEl(X.list[0]).querySelector('.xm').textContent; o.m = (await run1({ op: 'expr', id: 1 })).measures;""")
    check('mean_fraction_of_the_dump_unit', 'mean 12.5 ps' in g['text'] and g['m']['mean'] == 12.5, f"arrows of 12 and 13 ps (1 ps dump): {g['text']!r}; the command's mean {g['m']['mean']}")
    p.context.close()
    p = C.page(D['wj'])
    g = C.js(p, """await run1({ op: 'expr', text: 'go', measure: 'next' }); X.toggle(true); await sl(300);
      o.text = X.lineEl(X.list[0]).querySelector('.xm').textContent; o.m = (await run1({ op: 'expr', id: 1 })).measures;""")
    check('mean_fraction_of_cycles', bool(re.search(r'mean 3\.6+7? cycles', g['text'])) and g['text'].startswith('⟷ to the next match: 3 · 3 cycles … 4 cycles'),
          f"arrows of 3, 4, 4 cycles: {g['text']!r}; the command's mean {g['m']['mean']}")
    p.context.close()


def draw(C, D):
    """P6 P7 P10: where the arrows are drawn — the viewer's lane, a window that cuts one, the static figure."""
    p = C.page(D['m'])
    g = C.js(p, """await run1({ op: 'expr', text: 'go', label: 'G', measure: 'next', count: 's:fall' }); await sl(300);
      const L = lay(), k = L.findIndex(q => q[1] === 'ƒ go');
      o.row = L[k]; o.lane = k > 0 ? L[k - 1] : null;
      const svg = v.toSVG({ from: 0, to: 130000 });
      o.name = texts(svg, 'ƒ G')[0]; o.arrows = texts(svg, '↓s');
      o.win = texts(v.toSVG({ from: 70000, to: 130000 }), '↓s', ' ns ·'); o.win2 = texts(v.toSVG({ from: 30000, to: 50000 }), '↓s');
      o.none = texts(v.toSVG({ from: 104000, to: 130000 }), '↓s');""")
    row, lane, name, arrows = g['row'], g['lane'], g['name'], g['arrows']
    good = bool(row and lane and name and len(arrows) == 3 and lane[0] == 'lane' and lane[1] == 'xm:go')
    if good:
        off = name[2] - (row[2] + row[3] / 2)   # the SVG's y of the layout's 0, by the row's name
        ys = [a[2] - off for a in arrows]
        good = all(lane[2] < y < lane[2] + lane[3] for y in ys) and lane[2] + lane[3] <= row[2] + 1 and [a[0] for a in arrows] == ['20 ns · 1↓s'] * 2 + ['40 ns · 1↓s'] \
            and arrows[0][1] < arrows[1][1] < arrows[2][1]
    check('arrows_in_the_lane_over_the_row', good, f'lane {lane} row {row} the name {name} the arrows {arrows}')
    # P7: a window from 70 ns: the arrow 60 -> 100 ns began before it, its text (the whole time, the whole count) still drawn
    check('arrow_cut_by_the_window', [a[0] for a in g['win']] == ['40 ns · 1↓s'] and [a[0] for a in g['win2']] == ['20 ns · 1↓s', '20 ns · 1↓s'] and g['none'] == [],
          f"70…130 ns: {g['win']}; 30…50 ns (one ends, one begins in it): {g['win2']}; 104…130 ns (none): {g['none']}")
    # P10: the static figure (WaveSVG, no viewer) of the same waves with "exprs"
    g = C.js(p, """const fig = async exprs => { const doc = JSON.parse(JSON.stringify(v.M.src)); doc.sva = Object.assign({}, doc.sva || {}, { exprs }); delete doc.sva.bind;
        const host = document.createElement('div'); host.style.width = '1200px'; document.body.append(host);
        WaveLens.WaveSVG.render(host, WaveLens.parse(doc), {});
        for (let i = 0; i < 40 && !host.innerHTML.includes('ƒ G'); i++) await sl(250);
        await sl(500); const s = host.innerHTML; host.remove(); return s; };
      const a = await fig([{ expr: 'go', label: 'G', measure: 'next', count: 's:fall' }]), b = await fig([{ expr: 'go', label: 'G' }]);
      o.with = [texts(a, 'ƒ G')[0], texts(a, '↓s')]; o.without = [texts(b, 'ƒ G')[0], texts(b, '↓s')]; o.rowH = v.S.rowHeight; o.laneH = v.S.laneHeight;""")
    (n1, a1), (n0, a0) = g['with'], g['without']
    check('static_figure_draws_the_arrows', bool(n1) and [a[0] for a in a1] == ['20 ns · 1↓s', '20 ns · 1↓s', '40 ns · 1↓s'] and a0 == [], f'{a1} (without a measure: {a0})')
    check('static_figure_lane_over_the_row', bool(n1 and n0 and a1) and n1[2] - n0[2] == g['laneH'] and all(n0[2] - g['rowH'] / 2 <= a[2] <= n1[2] - g['rowH'] / 2 for a in a1),
          f"the row's name at y {n1 and n1[2]} (without a measure {n0 and n0[2]}; a lane is {g['laneH']}), the arrows' texts at {[a[2] for a in a1]}, a row is {g['rowH']}")
    p.context.close()


def api(C, D):
    """P8, M-05 B-14 B-05: the commands."""
    p = C.page(D['m'])
    g = C.js(p, """await run1({ op: 'expr', text: 'go', measure: 'next', count: 's:fall' });
      const em = async a => { const r = await run1(Object.assign({ op: 'expr_matches', id: 1 }, a)); return r.error || [r.measures, r.measures_total, r.matches, r.total, r.next_offset ?? null]; };
      o.all = await em({}); o.mid = await em({ from: '45ns', to: '55ns' }); o.one = await em({ from: '61ns', to: '62ns' }); o.edge = await em({ from: '40ns', to: '40ns' });
      o.after = await em({ from: '101ns', to: '130ns' }); o.page = await em({ limit: 1, offset: 1 });""")
    A = [[20000, 40000, 20000, 1], [40000, 60000, 20000, 1], [60000, 100000, 40000, 1]]
    check('expr_matches_measures_whole', g['all'] == [A, 3, [[20000, 23000], [40000, 43000], [60000, 63000], [100000, 103000]], 4, None], g['all'])
    check('expr_matches_measures_in_the_window', g['mid'] == [A[1:2], 1, [], 0, None] and g['one'] == [A[2:], 1, [[60000, 63000]], 1, None]
          and g['edge'][:2] == [A[:2], 2] and g['after'] == [[], 0, [[100000, 103000]], 1, None],
          f"45…55 ns {g['mid']}; 61…62 ns {g['one']}; at 40 ns {g['edge']}; 101…130 ns {g['after']}")
    check('expr_matches_measures_paged', g['page'] == [A[1:2], 3, [[40000, 43000]], 4, 2], g['page'])
    # M-05: a marker on the row ƒ (the state and the page's menu give one; the command?)
    g = C.js(p, """o.r = await run1({ op: 'marker', t: '50ns', signal: 'ƒ go', label: 'MK' }); o.marks = v.umarks.map(m => [m.t, m.label, m.signal || null]);""")
    check('marker_on_a_row_f_by_the_command', not g['r'].get('error') and g['marks'] == [[50000, 'MK', 'ƒ go']], f"{{op: 'marker', signal: 'ƒ go'}}: {g['r'].get('error') or g['r']} {g['marks']}")
    # B-14: the expression's text edited: the marker on its row
    g = C.js(p, """await v.run([{ op: 'marker', delete: true, id: 'all' }]); v.setMarks([]);
      v.umarks.push({ t: 70000, label: 'onf', color: null, signal: 'ƒ go', lift: true }); v.setMarks(); await sl(200);
      o.before = v.umarks.map(m => [m.label, m.signal]); o.st = (v.state().markers || []).map(m => [m.label, m.signal]);
      o.r = (await run1({ op: 'expr', id: 1, text: 'go && 1' })).error || null; await sl(300);
      o.after = v.umarks.map(m => [m.label, m.signal]); o.rows = lay().filter(q => String(q[1]).startsWith('ƒ ')).map(q => q[1]);""")
    check('marker_follows_the_expression_text', g['before'] == [['onf', 'ƒ go']] and g['r'] is None and g['after'] == [['onf', 'ƒ go && 1']],
          f"a marker on the row \"ƒ go\" (in the state: {g['st']}), then the expression's text is \"go && 1\": the marker's signal {g['after']}, the rows {g['rows']}")
    # B-05: a count with a line break
    g = C.js(p, """o.r = (await v.run([{ op: 'expr', text: 'f', measure: 'next', count: 'cl\\nk' }]))[0];""")
    err = str(g['r'].get('error') or '')
    check('command_count_with_line_break_refused_in_words', bool(err) and 'Cannot read' not in err and 'count' in err, f"expr count: 'cl\\nk': {err or g['r']}")
    p.context.close()


def state(C, D):
    """P12, B-05: the state."""
    p = C.page(D['m'])
    Q = """o.m = [(await run1({ op: 'expr_matches', id: 1 })).measures, (await run1({ op: 'expr_matches', id: 2 })).measures];
      o.s = X.list.map(x => [x.text, x.scope, x.measure, x.count, x.row]); o.sum = [(await run1({ op: 'expr', id: 1 })).measures, (await run1({ op: 'expr', id: 2 })).measures];
      o.lanes = lay().filter(q => q[0] === 'lane').map(q => q[1]); o.svg = texts(v.toSVG({ from: 0, to: 130000 }), '↕s').map(t => t[0]);"""
    a = C.js(p, """await v.run([{ op: 'expr', text: 'go', label: 'G', measure: 'next', count: 's:edge' }, { op: 'expr', text: 'en', scope: 'tb.u1', measure: 'each', count: 'en' }]);
      await sl(300);""" + Q + "o.state = v.state();")
    p.context.close()
    p = C.page(D['m'])
    b = C.js(p, "o.before = X.list.length; await v.setState(ARG); await sl(500);" + Q, a['state'])
    check('state_keeps_measures_and_counts', b['before'] == 0 and a['m'][0] == [[20000, 40000, 20000, 2], [40000, 60000, 20000, 1], [60000, 100000, 40000, 3]]
          and a['m'][1] == [[20000, 30000, 10000, 0], [50000, 60000, 10000, 0], [90000, 95000, 5000, 0]]
          and a['state']['exprs'] == [{'expr': 'go', 'label': 'G', 'measure': 'next', 'count': {'signal': 's', 'edge': 'edge'}},
                                      {'expr': 'en', 'scope': 'tb.u1', 'measure': 'each', 'count': 'en'}]
          and all(a[k] == b[k] for k in ('m', 's', 'sum', 'lanes', 'svg')) and len(a['lanes']) == 2 and len(a['svg']) == 3,
          f"saved {a['state'].get('exprs')} {a['m']} {a['lanes']} {a['svg']}; loaded in a fresh page {b['m']} {b['s']} {b['lanes']} {b['svg']}")
    p.context.close()
    # B-05: a state whose count has a line break (a hand-edited file): the other expression and the rest of the state
    p = C.page(D['m'])
    g = C.js(p, """try { await v.setState({ wavelens: 'state', version: 3, markers: [{ t: 30000, label: 'kept' }],
          exprs: [{ expr: 'go', measure: 'next' }, { expr: 'f', measure: 'next', count: 'cl\\nk' }] }); } catch (e) { o.threw = e.message; }
      await sl(400); o.list = X.list.map(x => [x.text, x.measure, x.count]); o.marks = v.umarks.map(m => m.label);
      const t = v.root.querySelector('.toast'); o.toast = t ? t.textContent : '';""")
    check('state_count_with_line_break_keeps_the_list', not g.get('threw') and 'go' in [x[0] for x in g['list']] and 'Cannot read' not in g['toast'],
          f"a state with exprs [go, f count 'cl\\nk']: the list {g['list']}, the markers {g['marks']}, said: {g.get('threw') or g['toast']!r}")
    p.context.close()


def lazy(C, D):
    """B-06: a large dump read as needed: a count on a signal held in part."""
    p = C.page(ROOT / 'wavelens' / 'viewer.html')
    p.evaluate("c => { WaveLens.configure(c); WaveLens.internal.BIG.piece = 3000; window.__before = WaveLens.views()[0]; }",
               {'lazyOpen': 0, 'modulesOpen': False, 'lazyKeep': 256, 'lazyBuckets': 512})
    p.locator(INP).first.set_input_files(str(D['big.vcd']))
    p.wait_for_function(f'(v => v && v !== window.__before && v.dumpBig && v.dumpBig.ms != null && v.M.rows.length > 2)({V0})', timeout=int(120000 * SCALE))
    wait(p, 500)
    g = C.js(p, """const c = v.M.rows.find(r => r.full === 'tb.clk');
      o.clk = [v.lazy, c.tr.length, !!c.part, c.sum && c.sum.part && c.sum.part.n];
      o.r = await run1({ op: 'expr', text: 'go', measure: 'next', count: 'clk' }); X.toggle(true);
      const Q = async () => { const r = await v.run([{ op: 'expr_matches', id: 1, limit: 3 }, { op: 'expr', id: 1 }]);
        return { iv: r[0].error || r[0].measures, sum: r[1].error || r[1].measures, text: X.measured(X.list[0]), svg: texts(v.toSVG({}), '↑clk').slice(0, 3).map(t => t[0]) }; };
      o.at = await Q();
      for (let i = 0; i < 16 && (o.later = await Q()).text.endsWith('?'); i++) { await sl(500); v.draw(); }""")
    ms, later = g['r'].get('measures') or {}, g['later']
    check('lazy_measures_times', g['clk'][0] is True and g['clk'][2] and (ms.get('n'), ms.get('min'), ms.get('max')) == (7, 4000000, 4000000), f"{g['clk']} {g['r'].get('error') or ms}")
    nums = isinstance(later['iv'], list) and [m[3] for m in later['iv']] == [400, 400, 400] and (later['sum'].get('count') or {}).get('total') == 2800
    why = '⚠' in later['text'] or bool(isinstance(later['sum'], dict) and later['sum'].get('count_error'))
    check('lazy_count_numbers_or_a_reason', nums or why, f"clk held in part ({g['clk'][1]} of {g['clk'][3]} changes): 8 s later the line {later['text']!r}, expr_matches {later['iv']},"
          f" the arrows {later['svg']} (400 rises in each 4 µs, or a word why not)")
    p.context.close()


def compare(C, D):
    """B-08: compare with the other run shown, the counted signal not in it."""
    p = C.page(D['m'])
    p.locator('input[type=file].cfile').first.set_input_files(str(D['b.vcd']))
    wait(p, 300)
    g = C.js(p, """o.go = await v.compareGo();
      o.r = await run1({ op: 'expr', text: 'go', measure: 'next', count: 's:edge' }); X.toggle(true); await sl(200);
      const Q = async () => { await sl(400); const r = await v.run([{ op: 'expr_matches', id: 1 }, { op: 'expr', id: 1 }]);
        return { run: v.cmpRun, text: X.measured(X.list[0]), iv: r[0].error || r[0].measures.map(m => m[3] ?? null), sum: r[1].error || r[1].measures,
          svg: texts(v.toSVG({ from: 0, to: 130000 }), '↕').map(t => t[0]) }; };
      o.a = await Q(); o.sb = await run1({ op: 'compare', show: 'b' }); o.b = await Q(); await run1({ op: 'compare', show: 'a' }); o.a2 = await Q();""")
    a, b = g['a'], g['b']
    check('compare_a_counts', (g['go'] or {}).get('missing') == 1 and a['run'] == 'a' and a['iv'] == [2, 1, 3] and g['a2']['iv'] == [2, 1, 3] and g['a2']['run'] == 'a',
          f"{g['go']} {a} then back on A {g['a2']}")
    zero = b['iv'] == [0, 0, 0] and '0 … 0' in b['text'] and not (isinstance(b['sum'], dict) and b['sum'].get('count_error'))
    check('compare_b_counted_signal_missing', b['run'] == 'b' and not zero, f"B (no tb.s in it) shown {g['sb'].get('error') or ''}: the line {b['text']!r}, the counts {b['iv']},"
          f" the arrows {b['svg']} (A: {a['iv']}; a signal B has not got is not 0 edges)")
    p.context.close()


def fixes(C, D):
    """What the fixes of fix-1202 added (each check fails on the code of the review): T-09's table on the page's side, the last match
    cut by the dump's end (B-03), arrows too short to draw said (I-01), rows without a plugin's rows (M-06), a kept count that no
    longer resolves (B-13), the listings' arguments (M-10), two counts on a large dump (B-07, T-12)."""
    cases = json.loads((ROOT / 'tests' / 'measure_cases.json').read_text(encoding='utf-8'))['cases']
    p = C.page(D['m'])
    g = C.js(p, """o.table = ARG.map(c => { const n = SVA.expressions.norm(c.in); return { row: n.row, measure: n.measure, count: n.count }; });
      o.each = await run1({ op: 'expr', text: 's', measure: 'each' }); X.toggle(true); await sl(200); o.line = X.measured(X.list[0]);
      o.rows = (await run1({ op: 'rows', limit: 500 })).rows.map(r => r[0]).filter(f => f.startsWith('ƒ'));
      o.mk = await run1({ op: 'marker', t: '30ns', signal: 'ƒ s', label: 'F' });
      o.lim = await run1({ op: 'rows', limit: 0 }); o.own = await run1({ op: 'hide', signals: { scope: 'tb', own: 1 } });
      o.mods = await run1({ op: 'modules', offset: -2 });
      o.ss = await run1({ op: 'set_state', state: { wavelens: 'state', exprs: [{ expr: 'go', measure: 'next', count: 'nosuch' }] } }); await sl(300);
      o.kept = await run1({ op: 'expr', id: 1, label: 'kept' }); o.keptLine = X.measured(X.list[0]);""", cases)
    bad = [(c['in'], c['norm'], n) for c, n in zip(cases, g['table']) if n != c['norm']]
    check('table_of_forms_page', not bad, f'{len(bad)} of {len(cases)} differ from tests/measure_cases.json: {bad[:3]}')
    ms = g['each'].get('measures') or {}
    check('each_last_cut_by_the_end', ms.get('cut') == 1 and (ms.get('n'), ms.get('min'), ms.get('max')) == (4, 10000, 38000)
          and 'the last cut by the dump' in g['line'], f"s holds from 100 ns to the end: {ms} {g['line']!r}")
    check('rows_without_plugin_rows', g['rows'] == [] and not g['mk'].get('error'), f"rows ƒ in rows: {g['rows']}; a marker on ƒ s: {g['mk']}")
    check('listing_arguments_refused', all('error' in x for x in (g['lim'], g['own'], g['mods'])), f"{g['lim']} {g['own']} {g['mods']}")
    check('kept_count_lets_the_rest_change', not g['kept'].get('error') and g['kept'].get('label') == 'kept' and '⚠ count' in g['keptLine'],
          f"{g['ss']} {g['kept']} {g['keptLine']!r}")
    p.context.close()
    # I-01 and B-07 / T-12 on the large dump read as needed: arrows of 3 ns over 30 µs; two counts on two signals not read whole
    p = C.page(ROOT / 'wavelens' / 'viewer.html')
    p.evaluate("c => { WaveLens.configure(c); WaveLens.internal.BIG.piece = 3000; window.__before = WaveLens.views()[0]; }",
               {'lazyOpen': 0, 'modulesOpen': False, 'lazyKeep': 256, 'lazyBuckets': 512})
    p.locator(INP).first.set_input_files(str(D['big.vcd']))
    p.wait_for_function(f'(v => v && v !== window.__before && v.dumpBig && v.dumpBig.ms != null && v.M.rows.length > 2)({V0})', timeout=int(120000 * SCALE))
    wait(p, 500)
    g = C.js(p, """o.a = await run1({ op: 'expr', text: 'go', measure: 'each', count: 'go:change' });
      o.b = await run1({ op: 'expr', text: '!go', measure: 'each', count: 'clk' });
      await run1({ op: 'fit' }); await sl(300);
      o.small = texts(v.toSVG({}), 'under 2 px').map(t => t[0]);
      o.lines = X.list.map(x => X.measured(x));""")
    ca, cb = (g['a'].get('measures') or {}).get('count') or {}, (g['b'].get('measures') or {}).get('count') or {}
    check('two_lazy_counts', ca.get('total') is not None and (cb.get('total') is not None or g['b']['measures'].get('count_error')),
          f"{g['a'].get('error') or g['a'].get('measures')} | {g['b'].get('error') or g['b'].get('measures')} | {g['lines']}")
    check('arrows_too_short_said', any('arrows under 2 px' in t for t in g['small']), g['small'])
    p.context.close()


def main():
    args = sys.argv[1:]
    only = set(args[args.index('--only') + 1].split(',')) if '--only' in args else None
    t0 = time.time()
    D = dumps()
    groups = {'counts': counts, 'line': line, 'draw': draw, 'api': api, 'state': state, 'lazy': lazy, 'compare': compare, 'fixes': fixes}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        C = Ctx(browser)
        for name, fn in groups.items():
            if only and name not in only:
                continue
            n0 = len(C.errs)
            try:
                fn(C, D)
            except Exception as e:
                res['FAIL'] += 1; print(f'FAIL {name}: the section stopped: {str(e)[:400]}', flush=True)
            check(f'{name}_page_errors', len(C.errs) == n0, ' | '.join(C.errs[n0:n0 + 5])[:600])
        browser.close()
    print(' · '.join(f'{k} {n}' for k, n in res.items()) + f' · {time.time() - t0:.0f} s')
    return 1 if res['FAIL'] or res['XPASS'] else 0


if __name__ == '__main__':
    sys.exit(main())
