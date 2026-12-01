#!/usr/bin/env python3
"""The Modules panel, Only and your group Picked against the rest of the page (compare, the state, the gaps and marks, the
find, the window, the commands of scopes): the checks of the review of 2026-12-01 (docs/reviews/review-2026-12-01-global).
The pane alone is tests/review_1201_pane.py.

  PYTHONDONTWRITEBYTECODE=1 python3 tests/review_1201_rest.py [--only compare,runs,state,marks,find,window,commands,api,twin,live] [--keep]

Standalone (playwright, chromium headless; wavelens/viewer.html from file://, hand-written VCDs in
BUILD/review_1201_rest (the gate's), else /tmp/wavelens-review-1201-scratch/rest; lazy: lazyOpen 0 and a small BIG.piece; the FST by bin/linux-x86_64/sva fst, its
checks left out with a word when the program is not there). Each check prints
  ok name                      as it should be
  XFAIL name (ID): observed    a bug the review found, still there (expected to fail: take the id out of KNOWN when it is fixed)
  XPASS name (ID)              a known bug that no longer shows: fixed? (exit 1: the list here is to be updated)
  FAIL name: observed          broken, and not a known bug (exit 1)
SMOKE_TIME_SCALE (as tests/smoke.py) stretches the waits on a slow machine.
(--probe file.js [--mode whole|lazy|fst] [--dump a|b] [--cmp]: a script of the review run on a dump, its o printed.)"""
import json, os, pathlib, shutil, subprocess, sys, time

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
SVA = ROOT / 'bin' / 'linux-x86_64' / 'sva'
SCALE = float(os.environ.get('SMOKE_TIME_SCALE', '1') or 1)
TMP = pathlib.Path(os.environ['BUILD']) / 'review_1201_rest' if os.environ.get('BUILD') else pathlib.Path('/tmp/wavelens-review-1201-scratch/rest')
KNOWN = {   # check -> the id of the bug in the report (docs/reviews/review-2026-12-01-global)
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


def code(n):
    c = ''
    n += 1
    while n:
        n -= 1; c += chr(33 + n % 94); n //= 94
    return c


def vcd(sigs, differ=(), steps=40):
    """A VCD of [(path, width)]: each signal's waves made of its name (the same name, the same waves in two dumps), the ones
    in differ another phase."""
    o, tree, codes = ['$timescale 1ns $end'], {}, []
    for path, w in sigs:
        parts = path.split('.'); d = tree
        for p in parts[:-1]:
            d = d.setdefault(p, {})
        d[parts[-1]] = (path, w)

    def emit(d):
        for k, x in d.items():
            if isinstance(x, dict):
                o.append(f'$scope module {k} $end'); emit(x); o.append('$upscope $end')
            else:
                c = code(len(codes)); codes.append((c, x[0], x[1]))
                o.append(f'$var wire {x[1]} {c} {k}{f" [{x[1] - 1}:0]" if x[1] > 1 else ""} $end')
    emit(tree)
    o += ['$enddefinitions $end']
    per = lambda path: 1 if path.endswith('clk') else 2 + sum(map(ord, path.split('.')[-1])) % 5

    def val(c, path, w, t):
        k = (t // per(path)) + (1 if path in differ else 0)
        return f'{k % 2}{c}' if w == 1 else f'b{(k * 5) % (1 << w):b} {c}'
    last = {}
    for t in range(steps):
        line = []
        for c, path, w in codes:
            x = val(c, path, w, t)
            if last.get(c) != x:
                last[c] = x; line.append(x)
        if line or t == 0:
            o.append(f'#{t * 5}'); o += line
    o.append(f'#{steps * 5}')
    return '\n'.join(o) + '\n'


A_SIGS = [('tb.clk', 1), ('tb.data', 8), ('tb.u1.x', 1), ('tb.u1.y', 1), ('tb.u1.cnt', 8), ('tb.u1.mv', 1), ('tb.u2.p', 1), ('tb.u2.q', 1),
          ('tb.onlyA.a0', 1), ('tb.onlyA.a1', 1), ('tb.old.r0', 1), ('tb.deep.d1.z', 1), ('tb.deep.d1.w', 4)]
# B: u1.x and u2.q differ, u1.cnt narrower, mv moved to u2, onlyA gone, onlyB new, old renamed new
B_SIGS = [('tb.clk', 1), ('tb.data', 8), ('tb.u1.x', 1), ('tb.u1.y', 1), ('tb.u1.cnt', 4), ('tb.u2.p', 1), ('tb.u2.q', 1), ('tb.u2.mv', 1),
          ('tb.onlyB.b0', 1), ('tb.new.r0', 1), ('tb.deep.d1.z', 1), ('tb.deep.d1.w', 4)]


def dumps():
    TMP.mkdir(parents=True, exist_ok=True)
    (TMP / 'a.vcd').write_text(vcd(A_SIGS)); (TMP / 'b.vcd').write_text(vcd(B_SIGS, differ=('tb.u1.x', 'tb.u2.q')))
    out = {'a': TMP / 'a.vcd', 'b': TMP / 'b.vcd', 'afst': None, 'bfst': None}
    if SVA.exists():
        for k in 'ab':
            f = TMP / f'{k}.fst'
            r = subprocess.run([str(SVA), 'fst', str(TMP / f'{k}.vcd'), '--out', str(f)], capture_output=True, text=True)
            if r.returncode or not f.exists():
                print(f'  (no FST: sva fst said {r.stderr.strip()[:200]})')
            else:
                out[k + 'fst'] = f
    else:
        print(f'  (no FST checks: {SVA} is not there)')
    return out


class Ctx:
    def __init__(self, browser):
        self.browser, self.errs = browser, []

    def page(self, url=None, ctx=None):
        ctx = ctx or self.browser.new_context(viewport={'width': 1360, 'height': 900})
        p = ctx.new_page()
        self.watch(p)
        p.goto(url or (ROOT / 'wavelens' / 'viewer.html').as_uri()); p.wait_for_load_state('load')
        p.wait_for_function('window.WaveLens && WaveLens.views().length > 0', timeout=int(60000 * SCALE))
        self.toasts(p)
        return p

    def watch(self, p):
        p.on('pageerror', lambda e: self.errs.append('pageerror: ' + str(e)))
        p.on('console', lambda m: self.errs.append('console: ' + m.text) if m.type == 'error' else None)

    def toasts(self, p):
        p.evaluate("""() => { window.__toasts = []; const P = WaveLens.WaveView.prototype, t = P.toast; if (P.__t) return; P.__t = 1;
          P.toast = function (m) { window.__toasts.push(String(m)); return t.apply(this, arguments); }; }""")

    def open(self, p, path, lazy=False, cfg=None, piece=4000):
        c = {'lazyKeep': 300, 'lazyBuckets': 50}; c.update(cfg or {}); c['lazyOpen'] = 0 if lazy else False
        p.evaluate("([c, n]) => { WaveLens.configure(c); WaveLens.internal.BIG.piece = n; window.__before = WaveLens.views()[0]; }",
                   [c, piece if lazy else 1 << 20])
        p.locator(INP).first.set_input_files(str(path))
        p.wait_for_function(f'{V0} && {V0} !== window.__before && {V0}.M.rows.length > 0', timeout=int(120000 * SCALE))
        if lazy and str(path).endswith('.vcd'):
            p.wait_for_function(f'{V0}.dumpBig && {V0}.dumpBig.ms != null', timeout=int(120000 * SCALE))
        wait(p, 200)

    def compare(self, p, path, show=None):
        """Compare… with a file, then Compare (g=)."""
        p.locator('input[type=file].cfile').first.set_input_files(str(path))
        wait(p, 100)
        r = p.evaluate(f'async () => {{ const v = {V0}; const r = await v.compareGo(); return r; }}')
        if show:
            p.evaluate(f'async s => {{ await {V0}.compareView(s, true); }}', show)
        wait(p, 100)
        return r

    def js(self, p, body):
        return p.evaluate('async () => {' + PRE + body + '\n return o; }')


# what the scripts share: v, M, m() (the panel, opened), go(module path) -> the pane's names, pick(names…), pk() (your groups),
# T() (the toasts since the last call), run(cmd), vis() (the rows in the view)
PRE = """const v = WaveLens.views()[0], M = v.M, o = {}, sl = ms => new Promise(ok => setTimeout(ok, ms));
  const V = () => WaveLens.views()[0];
  const run = async c => { try { const [r] = await V().run([c]); return r && r.error ? 'ERR ' + r.error : r; } catch (e) { return 'THROW ' + e.message; } };
  const T = () => { const t = window.__toasts.slice(); window.__toasts.length = 0; return t; };
  const m = () => { const w = V(); if (!w.mods) w.modules(true); return w.mods; };
  const at = p => m().rows.findIndex(([nd]) => nd.g.path === p), type = (el, s) => { el.value = s; el.dispatchEvent(new Event('input', { bubbles: true })); };
  const go = p => { const x = m(); x.fi = at(p); if (x.fi < 0) throw new Error('no module ' + p); x.render(true); return x.sigs.map(r => r.name); };
  const pk = () => V().ugroups.map(g => [g.name, [...g.signals]]);
  const pick = (...names) => { const x = m(); x.ssel.clear(); names.forEach((n, k) => { const i = x.sigs.findIndex(r => r.name === n); if (i < 0) throw new Error('no ' + n);
    x.pickSig(i, k ? { ctrlKey: true } : null); }); };
  const vis = () => V().allRows().map(r => (r.ug ? '@' : '') + (r.full || r.name));
  const tree = () => [...m().nodes.values()].map(n => [n.g.path, n.own, n.all].join(' '));
"""


def modes_of(D):
    return [(m, D['afst'] if m == 'fst' else D['a'], m == 'lazy') for m in ('whole', 'lazy', 'fst') if m != 'fst' or D['afst']]


CMP = """T(); const c = v.cmp;
  o.cmp = c && [c.differ, c.missing, c.compared, c.byName.length]; o.lazy = !!v.lazy;
  o.said = window.__cmpSaid;
  o.rows = (await run({ op: 'rows' })).rows.filter(r => r.length > 2).map(r => r[0] + ' ' + r[2]);
  o.tree = tree();
  await run({ op: 'only', modules: ['tb.onlyA'] }); o.visOnly = vis();
  await run({ op: 'compare', show: 'b' }); o.visB = vis(); o.valsB = v.allRows().filter(r => r.type === 'sig').map(r => String(v.valueAt(r, 52000)));
  await run({ op: 'compare', show: 'a' });
  go('tb.onlyA'); pick('a0'); await m().sigAct('sadd'); o.pk = pk(); o.addSaid = T();
  v.diffStep(1); o.stepOnly = T();
  await run({ op: 'only', modules: ['tb.u1'] }); T();
  o.off = await run({ op: 'compare', off: true }); o.afterOff = [v.onlyState(), !!v.mods, vis(), !!v.cmp];
"""


def compare(C, D):
    """A second dump of another tree (a module only in A, only in B, renamed, a signal moved, another width) with the panel and Only."""
    for mode, path, lazy in modes_of(D):
        p = C.page(); C.open(p, path, lazy=lazy)
        p.evaluate('() => { window.__toasts.length = 0; }')
        C.compare(p, D['b'])
        p.evaluate("() => { window.__cmpSaid = window.__toasts.filter(t => /differ/.test(t)).join(' | '); }")
        try:
            r = C.js(p, CMP)
        except Exception as e:
            check(f'compare_run_{mode}', False, str(e)[:400]); p.context.close(); continue
        p.context.close()
        # 13 signals of A: 2 only in A (missing), mv and r0 found in B by name (another module), x q differ, cnt of another width differs
        check(f'compare_counts_{mode}', r['cmp'] == [3, 2, 11, 2] and (mode == 'whole') != r['lazy'], [r['cmp'], r['lazy']])
        check(f'compare_rows_third_column_{mode}', r['rows'] == ['tb.u1.x ≠', 'tb.u1.cnt ≠', 'tb.u2.q ≠', 'tb.onlyA.a0 missing', 'tb.onlyA.a1 missing'], r['rows'])
        # the tree is A's: what B alone has (tb.onlyB.b0; r0 is found by its name) is said, its paths in the log (B-20)
        check(f'compare_only_in_b_said_{mode}', ' · 1 only in b.vcd' in r['said'], r['said'])
        check(f'compare_only_module_b_lacks_{mode}', r['visOnly'] == ['tb', 'tb.onlyA', 'tb.onlyA.a0', 'tb.onlyA.a1'] and r['visB'] == r['visOnly'] and
              r['valsB'] == ['', ''], [r['visOnly'], r['visB'], r['valsB']])
        check(f'compare_add_missing_{mode}', r['pk'] == [['Picked', ['tb.onlyA.a0']]] and r['stepOnly'] == ['no difference from b.vcd'], [r['pk'], r['stepOnly']])
        check(f'compare_off_keeps_only_and_panel_{mode}', r['afterOff'][:2] == [{'modules': ['tb.u1'], 'on': True}, True] and r['afterOff'][3] is False and
              r['afterOff'][2][:3] == ['@Picked', '@tb.onlyA.a0', 'tb'], r['afterOff'])


HOST = """([a, b]) => { window.WAVELENS_RUNS = {
  list: async () => ({ dir: '/runs', runs: [{ id: 1, name: 'runB', tags: [], comment: '', kept: '2026-11-01T10:00:00Z', dump: 'a.vcd', file: '1-a.vcd' }],
    now: { name: 'a.vcd', mtime: 1, bytes: a.length } }),
  open: async id => ({ file: new File([id ? b : a], id ? 'runB.vcd' : 'a.vcd') }) }; }"""
RUN_ST = """() => { const v = WaveLens.views()[0]; return { A: v.runsA(), only: v.onlyState(), groups: v.ugroups.map(g => [g.name, [...g.signals]]),
  hidden: [...v.hiddenRows], mods: !!v.mods, note: v.runsNote || '', sel: v.sel && v.sel.full, lazy: !!v.lazy,
  bar: (b => (b && !b.hidden ? b.textContent : ''))(v.root.querySelector('.bar button[data-act=onlyp]')) }; }"""


def runs(C, D):
    """The walk through the runs kept (a host of the test's: the dump A, the run #1 = B of another tree): Only, Picked, hidden over
    a run that lacks their modules and back. (A slice is cut by the host, VS Code's sva: not in a page.)"""
    for mode, only in (('whole', ['tb.onlyA', 'tb.u1']), ('lazy', ['tb.onlyA', 'tb.u1']), ('whole_all_gone', ['tb.onlyA'])):
        p = C.page(); p.evaluate(HOST, [D['a'].read_text(), D['b'].read_text()])
        C.open(p, D['a'], lazy=mode == 'lazy')
        p.evaluate('async mods => {' + PRE + """go('tb.onlyA'); pick('a0'); await m().sigAct('sadd'); go('tb.u1'); pick('x', 'mv'); await m().sigAct('sadd');
          await run({ op: 'hide', signals: ['tb.old.r0'] }); await run({ op: 'only', modules: mods }); T(); }""", only)

        def show(i):
            p.evaluate("async i => { window.__b = WaveLens.views()[0]; await window.__b.runsShow(i); }", i)
            p.wait_for_function("WaveLens.views()[0] !== window.__b && WaveLens.views()[0].M.rows.length > 3", timeout=int(60000 * SCALE)); wait(p, 400)
            return p.evaluate(RUN_ST)
        try:
            a0 = p.evaluate(RUN_ST); b1 = show(1); a1 = show(0)
        except Exception as e:
            check(f'runs_run_{mode}', False, str(e)[:400]); p.context.close(); continue
        p.context.close()
        left = [x for x in only if x != 'tb.onlyA']
        # on B: what it has of the view kept, the rest said; the panel stays open
        check(f'runs_other_tree_said_{mode}', b1['A'] == 1 and b1['groups'] == [['Picked', ['tb.u1.x']]] and b1['hidden'] == [] and b1['mods'] and
              'of yours not in it' in b1['note'] and '(back on waves that have them)' in b1['note'] and
              b1['only'] == ({'modules': left, 'on': True} if left else None), b1)
        check(f'runs_picked_hidden_back_{mode}', a1['A'] == 0 and a1['groups'] == a0['groups'] and a1['hidden'] == a0['hidden'], [a0['groups'], a1['groups'], a1['hidden']])
        # Only back as it was: not when the run had none of its modules (B-04)
        check(f'runs_only_back_{mode}', a1['only'] == a0['only'] and a1['bar'] == a0['bar'], f"before {a0['only']}, on the run {b1['only']}, back on the dump {a1['only']} · said on the run: {b1['note']}")


STATE = """T();
  go('tb.u1'); pick('x', 'cnt'); await m().sigAct('sadd'); go('tb.u2'); pick('q'); await m().sigAct('shide');
  await run({ op: 'only', modules: ['tb.u1', 'tb.onlyA', 'tb.old'] });
  type(m().sqEl, 'c'); m().el.style.left = '333px'; m().el.style.top = '77px'; T();
  const st = v.state(); o.st = [st.only, st.groups, st.hidden]; o.panelKeys = Object.keys(st).concat(Object.keys(st.config)).filter(k => /panel|mods|modules/i.test(k)); o.panel = st.modules;
  o.storage = Object.keys(localStorage).map(k => localStorage.getItem(k)).filter(x => /"only"|tb\\.onlyA/.test(x)).length;
  // only.modules of another kind
  const s2 = async only => { await run({ op: 'only', clear: true }); const r = await run({ op: 'set_state', state: { wavelens: 'state', only } });
    return [typeof r === 'string' ? r : r.missing, V().onlyState(), vis().length, T()]; };
  o.all = vis().length; o.text = await s2({ modules: 'tb.u1' }); o.signal = await s2({ modules: ['tb.u1.x'] }); o.group = await s2({ modules: ['@Picked'] });
  o.mixed = await s2({ modules: ['tb.nope', 'tb.u2'] }); o.none = await s2({ modules: [] });
"""
STATE_B = """T();
  const st = { wavelens: 'state', hidden: ['tb.u2.q'], groups: [{ name: 'Picked', signals: ['tb.u1.x', 'tb.onlyA.a0', 'tb.u1.cnt', 'tb.u1.mv'] }],
    only: { modules: ['tb.u1', 'tb.onlyA', 'tb.old'], on: true }, select: 'tb.onlyA.a0' };
  o.miss = await v.loadState(JSON.stringify(st)); o.said = T(); o.after = [v.onlyState(), pk(), [...v.hiddenRows]];
  const gone = { wavelens: 'state', only: { modules: ['tb.onlyA', 'tb.old'], on: true } };
  o.fit = [v.stateFit(st).ok, v.stateFit(gone).ok]; o.fitRefused = [await v.loadState(JSON.stringify(gone), null, { fit: true }), T()];
  o.gone = [await v.loadState(JSON.stringify(gone)), v.onlyState(), T()];
  // undo: Only, Add, each a step
  await run({ op: 'only', modules: ['tb.u2'] }); v.undoTick(); go('tb.u2'); pick('p'); await m().sigAct('sadd'); T();
  const u = async () => { await v.undo(); return [V().onlyState(), pk().map(g => g[1].length), T()]; };
  o.u1 = await u(); o.u2 = await u(); o.u3 = await u(); o.u4 = await u(); o.panel = !!V().mods;
"""
PAGE_ST = """() => { const v = WaveLens.views()[0]; return { only: v.onlyState(), groups: v.ugroups.map(g => [g.name, [...g.signals]]), hidden: [...v.hiddenRows],
  mods: !!v.mods, sel: v.sel && v.sel.full, vis: v.allRows().map(r => (r.ug ? '@' : '') + (r.full || r.name)).length }; }"""


def state(C, D):
    """Save / Load… / undo / Save page / the page opened again: Only, Picked, hidden, the panel."""
    for mode, path, lazy in modes_of(D):
        p = C.page(); C.open(p, path, lazy=lazy)
        try:
            r = C.js(p, STATE)
        except Exception as e:
            check(f'state_run_{mode}', False, str(e)[:400]); p.context.close(); continue
        p.context.close()
        check(f'state_only_picked_hidden_{mode}', r['st'] == [{'modules': ['tb.u1', 'tb.onlyA', 'tb.old'], 'on': True},
              [{'name': 'Picked', 'signals': ['tb.u1.x', 'tb.u1.cnt']}], ['tb.u2.q']] and r['storage'] == 0, [r['st'], r['storage']])
        if mode != 'whole':
            continue
        # the panel — open, its module, its filters — in the state (M-06: its place on the screen is not)
        check('state_panel_key', r['panelKeys'] == ['modules'] and r['panel'] == {'open': True, 'module': 'tb.u2', 'filter': '', 'signals': 'c', 'submodules': False},
              [r['panelKeys'], r['panel']])
        # "only": {"modules": "tb.u1"} (a text, as the command only takes it): an Only of no module, every row gone, no word (B-18)
        check('state_only_modules_text', r['text'][1] == {'modules': ['tb.u1'], 'on': True} or (isinstance(r['text'][0], str) and r['text'][0].startswith('ERR')),
              f"{r['text'][1]}, {r['text'][2]} rows of {r['all']} left, said {r['text'][0]} {r['text'][3]}")
        check('state_only_not_a_module_said', r['signal'][:2] == [['tb.u1.x'], None] and r['group'][:2] == [['@Picked'], None] and
              r['mixed'][:2] == [['tb.nope'], {'modules': ['tb.u2'], 'on': True}] and r['none'][1] == {'modules': [], 'on': True}, [r['signal'], r['group'], r['mixed'], r['none']])
    p = C.page(); C.open(p, D['b'])
    try:
        r = C.js(p, STATE_B)
        check('state_other_dump_said', r['miss'] == ['tb.onlyA.a0', 'tb.u1.mv', 'tb.onlyA', 'tb.old'] and 'not in these waves: 4' in r['said'][0] and
              r['after'] == [{'modules': ['tb.u1'], 'on': True}, [['Picked', ['tb.u1.x', 'tb.u1.cnt']]], ['tb.u2.q']], [r['miss'], r['said'], r['after']])
        # (a state taken by itself, VS Code's last state: half of what it names here is enough; an Only of modules all gone is not)
        check('state_fit_refuses_other_waves', r['fit'] == [True, False] and r['fitRefused'][0] is None and 'of other waves' in r['fitRefused'][1][0], r['fitRefused'])
        check('state_only_all_gone_cleared_said', r['gone'][1] is None and 'not in these waves: 2' in r['gone'][2][0], r['gone'])
        check('state_undo_steps', r['u1'][:2] == [{'modules': ['tb.u2'], 'on': True}, [2]] and r['u2'][0] is None and r['u3'][0] == {'modules': ['tb.u1'], 'on': True} and
              r['u4'][:2] == [None, []] and r['panel'], [r['u1'], r['u2'], r['u3'], r['u4']])
    except Exception as e:
        check('state_run_b', False, str(e)[:400])
    p.context.close()
    page = build_page()
    if not page:
        return
    p = C.page(page.as_uri())
    p.evaluate('async () => {' + PRE + """go('tb.u1'); pick('x', 'cnt'); await m().sigAct('sadd'); go('tb.u2'); pick('q'); await m().sigAct('shide');
      await run({ op: 'only', modules: ['tb.u1', 'tb.onlyA'], groups: false }); await run({ op: 'select', signal: 'tb.u1.y' }); go('tb.onlyA'); }""")
    a = p.evaluate(PAGE_ST)
    (TMP / 'saved.html').write_text(p.evaluate("() => WaveLens.pageText()"))
    p2 = C.page((TMP / 'saved.html').as_uri(), C.browser.new_context(viewport={'width': 1360, 'height': 900}))
    wait(p2, 300); s = p2.evaluate(PAGE_ST); p2.context.close()
    check('savepage_only_picked_hidden', all(s[k] == a[k] for k in ('only', 'groups', 'hidden', 'sel', 'vis')) and a['only'].get('groups') is False and s['mods'] == a['mods'], [a, s])   # (the panel in the state: M-06)
    p.reload(); p.wait_for_function('window.WaveLens && WaveLens.views().length > 0'); wait(p, 300)
    r = p.evaluate(PAGE_ST); p.context.close()
    # documented: Only is not kept in this browser; your groups and Hide are
    check('page_again_only_gone_picked_kept', r['only'] is None and r['groups'] == a['groups'] and r['hidden'] == a['hidden'], r)


def build_page():
    """a.vcd as a page built by tools/mkhtml.py (Save page, the live link)."""
    out = TMP / 'page.html'
    cfg = TMP / 'page.config.json'
    cfg.write_text(json.dumps({'hierarchy': True, 'views': {'exact': {'exact': True, 'title': 'rest', 'signals': [s for s, w in A_SIGS]}}}))
    r = subprocess.run([sys.executable, '-I', str(ROOT / 'tools' / 'mkhtml.py'), '--config', str(cfg), '--waves', str(TMP / 'a.vcd'), '--no-sva', '--out', str(out)],
                       capture_output=True, text=True)
    if r.returncode or not out.exists():
        print(f'  (no page: mkhtml said {r.stderr.strip()[-200:]})'); return None
    return out


MARKS = """T();
  await run({ op: 'bookmark', t: '50ns', signal: 'tb.u2.p', text: 'on p', top: 'tb.u2' }); await run({ op: 'bookmark', t: '80ns', signal: 'tb.u1.x', text: 'on x' });
  await run({ op: 'marker', t: '60ns', signal: 'tb.u2.q', label: 'MQ' });
  await run({ op: 'only', modules: ['tb.u1'] }); T();
  o.bms = v.bms.map(b => b.signal);   // the bookmarks stay (on the time axis while their row is out)
  const g = await run({ op: 'goto', bm: 1 }); o.gotoBm = [g.t, g.sel, V().sel && V().sel.full, T()];
  const s = await run({ op: 'goto', sel: 'tb.u2.p' }); o.gotoSel = [s.sel, T()];
  const q = await run({ op: 'select', signal: 'tb.u2.p' }); o.select = [q, T()];
  // the gaps by a signal Only leaves out: counted; "only them": a picture of no signal
  const ga = await run({ op: 'gaps', on: true, signals: ['tb.u2.p'], idle: 1, keep: 0, only: true }); o.gapBy = ga.gaps && ga.gaps.gapSignals;
  const wd = await run({ op: 'picture', format: 'wavedrom' }); o.gapOnlyPic = [typeof wd === 'string' ? wd : (wd.wavedrom.signal || []).length, T()];
  await run({ op: 'gaps', reset: true });
  const svg = await run({ op: 'picture', format: 'svg', rows: 'all' }); o.svg = [...String(svg.svg).matchAll(/>([\\w.]+)<\\/text>/g)].map(x => x[1]).filter(n => /^(clk|data|x|y|cnt|mv|p|q|a0|u1|u2|tb)$/.test(n));
  const wa = await run({ op: 'picture', format: 'wavedrom', rows: 'all' }); o.wdAll = wa.wavedrom.signal.map(x => x.name);
  // an expression of a module outside Only, then of a hidden one: found, its row above every module stays
  const e = await run({ op: 'expr', text: 'p && q', scope: 'tb.u2', row: true }); o.expr = [e.n, vis().filter(x => x.startsWith('ƒ'))];
  await run({ op: 'only', clear: true }); o.bmBack = (await run({ op: 'goto', bm: 1 })).sel;
"""


def marks(C, D):
    """Bookmarks, markers, the gaps, the pictures and expressions with Only."""
    for mode, path, lazy in modes_of(D):
        p = C.page(); C.open(p, path, lazy=lazy)
        try:
            r = C.js(p, MARKS)
        except Exception as e:
            check(f'marks_run_{mode}', False, str(e)[:400]); p.context.close(); continue
        p.context.close()
        check(f'marks_kept_under_only_{mode}', r['bms'] == ['tb.u2.p', 'tb.u1.x'] and r['bmBack'] == 'tb.u2.p', [r['bms'], r['bmBack']])
        # goto bm: the bookmark's signal is out of the view: the answer names it as selected, nothing is, no word (B-19)
        check(f'marks_goto_bm_answer_{mode}', r['gotoBm'][1] == r['gotoBm'][2] or any('Only' in t for t in r['gotoBm'][3]),
              f"answered sel {r['gotoBm'][1]}, selected {r['gotoBm'][2]}, said {r['gotoBm'][3]}")
        check(f'marks_goto_sel_said_{mode}', r['gotoSel'][0] is None and r['gotoSel'][1] == ['tb.u2.p is hidden (or left out by Only): not selected'], r['gotoSel'])
        # select of a signal out of the view: {select: null}, no word (goto sel says it) (B-19)
        check(f'marks_select_out_said_{mode}', isinstance(r['select'][0], str) or 'note' in r['select'][0] or r['select'][1], r['select'])
        # gaps "only them" of signals out of the view: a WaveDrom of no signal, no word (B-21)
        check(f'marks_gaps_only_them_said_{mode}', r['gapBy'] == ['tb.u2.p'] and (r['gapOnlyPic'][0] != 0 or r['gapOnlyPic'][1]), r['gapOnlyPic'])
        check(f'marks_pictures_take_the_view_{mode}', r['svg'][:6] == ['tb', 'u1', 'x', 'y', 'cnt', 'mv'] and 'p' not in r['svg'] and r['wdAll'] == ['x', 'y', 'cnt', 'mv'], [r['svg'], r['wdAll']])
        check(f'marks_expr_outside_only_{mode}', r['expr'][0] == 4 and r['expr'][1] == ['ƒ', 'ƒ p && q'], r['expr'])


FIND = """T();
  go('tb.u1'); pick('x', 'cnt'); await m().sigAct('sadd'); T();
  const f = async (q, extra) => { const r = await run(Object.assign({ op: 'find', query: q }, extra || {}));
    return [r.count, r.found, [...v.root.querySelectorAll('.bar *')].filter(e => /found|no match/.test(e.textContent) && !e.children.length).map(e => e.textContent)[0] || '']; };
  o.x = await f('x');
  await run({ op: 'only', modules: ['tb.u2'] });
  o.xOnly = await f('x'); o.mask = await f('cnt', { mask: true }); o.visMask = vis();
  await run({ op: 'find', query: '', mask: false }); await run({ op: 'only', clear: true });
  o.dup = await run({ op: 'duplicate', signals: ['tb.u1.cnt'], radix: 'dec' }); o.addDup = await run({ op: 'group', name: 'Picked', add: ['tb.u1.cnt#2'] }); o.pk = pk();
  await run({ op: 'paint', signals: ['tb.u2'], color: '#ff0000' }); go('tb.u2'); pick('p'); await m().sigAct('sadd');
  o.colors = v.allRows().filter(r => r.full === 'tb.u2.p').map(r => [(r.ug ? '@' : '') + r.full, v.strokeOf(r)]);
  await run({ op: 'sort', dir: 'desc' }); o.sorted = vis().slice(0, 6); await run({ op: 'sort', dir: 'none' });
  o.order = await run({ op: 'order', signal: '@Picked', move: 'down' }); await run({ op: 'order', signal: 'tb.u2', move: 'top' }); o.ordered = vis().slice(0, 7);
  await run({ op: 'order', clear: true });
  await run({ op: 'bits', signals: ['tb.u1.cnt'] }); o.bits = vis().slice(2, 12); o.total = (await run({ op: 'rows', limit: 100 })).total;
  // Hide (the pane's) of a signal that is in Picked: its row goes, its copy in Picked stays
  go('tb.u1'); pick('x'); await m().sigAct('shide'); o.hide = [vis().filter(x => /u1\\.x$/.test(x)), T()];
"""


def find(C, D):
    """The find, copies, the paint, the sort and your order, a bus bit by bit with Picked and Only."""
    for mode, path, lazy in modes_of(D):
        p = C.page(); C.open(p, path, lazy=lazy)
        try:
            r = C.js(p, FIND)
        except Exception as e:
            check(f'find_run_{mode}', False, str(e)[:400]); p.context.close(); continue
        p.context.close()
        # (a signal and its copy in Picked: two rows found, "2 found" for one signal — the find counts rows)
        check(f'find_counts_rows_and_outside_only_{mode}', r['x'][:2] == [2, ['tb.u1.x', 'tb.u1.x']] and r['xOnly'][0] == 1 and r['xOnly'][2] == '1 found · 1 outside Only' and
              r['visMask'] == ['@Picked', '@tb.u1.cnt'], [r['x'], r['xOnly'], r['visMask']])
        check(f'find_copy_into_picked_{mode}', r['dup'] == {'op': 'duplicate', 'copies': ['tb.u1.cnt#2']} and r['pk'] == [['Picked', ['tb.u1.x', 'tb.u1.cnt', 'tb.u1.cnt#2']]], [r['dup'], r['pk']])
        check(f'find_paint_on_the_copy_{mode}', r['colors'] == [['@tb.u2.p', '#ff0000'], ['tb.u2.p', '#ff0000']], r['colors'])
        check(f'find_sort_order_picked_on_top_{mode}', r['sorted'][:5] == ['@Picked', '@tb.u1.x', '@tb.u1.cnt', '@tb.u1.cnt#2', '@tb.u2.p'] and isinstance(r['order'], str) and
              'group … move' in r['order'] and r['ordered'][:7] == ['@Picked', '@tb.u1.x', '@tb.u1.cnt', '@tb.u1.cnt#2', '@tb.u2.p', 'tb', 'tb.u2'], [r['sorted'], r['order'], r['ordered']])
        check(f'find_bits_of_the_copy_{mode}', r['bits'][0] == '@tb.u1.cnt' and r['bits'][1:9] == [f'tb.u1.cnt[{i}]' for i in range(7, -1, -1)] and r['total'] == 30, [r['bits'], r['total']])
        check(f'find_hide_leaves_the_copy_{mode}', r['hide'][0] == ['@tb.u1.x'] and r['hide'][1][-1].startswith('1 hidden'), r['hide'])


WIN = """() => { const v = WaveLens.views()[0]; return { only: v.onlyState(), groups: v.ugroups.map(g => [g.name, [...g.signals]]), mods: !!v.mods,
  vis: v.allRows().map(r => (r.ug ? '@' : '') + (r.full || r.name)), open: v.visible().map(r => (r.ug ? '@' : '') + (r.full || r.name)), hidden: [...v.hiddenRows],
  said: document.querySelector('.wl-said').textContent, follow: document.querySelector('.wl-follow').checked, at: [v.cursor, v.t0, v.span], lazy: !!v.lazy,
  vals: v.allRows().filter(r => r.ug && r.type === 'sig').map(r => String(v.valueAt(r, 52000))) }; }"""
AT = "() => { const v = WaveLens.views()[0]; return [v.cursor, v.t0, v.span]; }"


def window(C, D):
    """Window of the pane's picked signals: Only and your groups in it, Follow, a second window, the opener read again."""
    for mode, path, lazy in modes_of(D):
        p = C.page(); C.open(p, path, lazy=lazy)

        def win(js):
            with p.context.expect_page() as pi:
                p.evaluate('async () => {' + PRE + js + '}')
            w = pi.value; C.watch(w)
            w.wait_for_function('window.WaveLens && WaveLens.views().length > 0 && WaveLens.views()[0].M.rows.length > 3', timeout=int(60000 * SCALE))
            wait(w, 500); return w
        try:
            w1 = win("""await run({ op: 'group', name: 'Mine', add: ['tb.clk'] }); await run({ op: 'group', name: 'Picked', add: ['tb.data'] });
              await run({ op: 'hide', signals: ['tb.u1.y'] }); await run({ op: 'only', modules: ['tb.u2'] }); go('tb.u1'); pick('x', 'cnt');
              m().el.querySelector('button[data-a=swin]').click();""")
            a = w1.evaluate(WIN)
            opener = p.evaluate("() => { const v = WaveLens.views()[0]; return [v.ugroups.map(g => [g.name, [...g.signals]]), !!v.mods]; }")
            # the window: the opener's state (Only, Hide, your groups), the picked in its Picked at the top, the rest folded, its panel closed
            check(f'window_only_picked_{mode}', a['only'] == {'modules': ['tb.u2'], 'on': True} and a['groups'] == [['Picked', ['tb.u1.x', 'tb.u1.cnt']], ['Mine', ['tb.clk']]] and
                  a['open'] == ['@Picked', '@tb.u1.x', '@tb.u1.cnt', '@Mine', 'tb'] and a['hidden'] == ['tb.u1.y'] and not a['mods'] and a['vals'][:2] == ['1', '0x19'] and
                  a['lazy'] == (mode != 'whole') and opener == [[['Mine', ['tb.clk']], ['Picked', ['tb.data']]], True], [a, opener])
            p.evaluate("async () => { await WaveLens.views()[0].run([{ op: 'cursor', t: '77ns' }, { op: 'view', from: '20ns', to: '90ns' }, { op: 'only', modules: ['tb.deep'] }]); }")
            wait(p, 400)
            check(f'window_follows_time_not_only_{mode}', w1.evaluate(AT) == [77000, 20000, 70000] and w1.evaluate(WIN)['only'] == {'modules': ['tb.u2'], 'on': True},
                  [w1.evaluate(AT), w1.evaluate(WIN)['only']])
            w2 = win("go('tb.u2'); pick('p'); m().el.querySelector('button[data-a=swin]').click();")
            b = w2.evaluate(WIN); wait(w1, 300); a2 = w1.evaluate(WIN)
            check(f'window_second_{mode}', b['groups'][0] == ['Picked', ['tb.u2.p']] and b['only'] == {'modules': ['tb.deep'], 'on': True}, b)
            # two windows of one view ("the bus in one, the FSM in the other"): the first window's Picked is the second's now (B-01)
            check(f'window_first_keeps_its_picked_{mode}', a2['groups'][0] == ['Picked', ['tb.u1.x', 'tb.u1.cnt']],
                  f"the first window's Picked {a2['groups'][0][1]} after a second window of {b['groups'][0][1]}; its rows {a2['vis'][:4]}")
            p.evaluate("async () => { const v = WaveLens.views()[0]; window.__b = v; await v.reloadDump(); }")
            p.wait_for_function("WaveLens.views()[0] !== window.__b && WaveLens.views()[0].M.rows.length > 3", timeout=int(60000 * SCALE)); wait(p, 500)
            p.evaluate("async () => { await WaveLens.views()[0].run([{ op: 'cursor', t: '33ns' }]); }"); wait(p, 500)
            c1, c2 = w1.evaluate(AT)[0], w2.evaluate(AT)[0]
            w2.evaluate("async () => { await WaveLens.views()[0].run([{ op: 'cursor', t: '44ns' }]); }"); wait(p, 500)
            check(f'window_follow_after_reload_both_ways_{mode}', [c1, c2] == [33000, 33000] and p.evaluate(AT)[0] == 44000 and w1.evaluate(AT)[0] == 44000 and
                  w1.evaluate(WIN)['said'] == '', [c1, c2, p.evaluate(AT)[0], w1.evaluate(AT)[0]])
            if mode == 'whole':
                # "Your groups whole" off in the opener: the window's Picked keeps only the signals of the modules Only keeps
                w1.close(); w2.close()
                w3 = win("await run({ op: 'only', modules: ['tb.u2'], groups: false }); go('tb.u1'); pick('x'); m().el.querySelector('button[data-a=swin]').click();")
                c = w3.evaluate(WIN)
                check('window_groups_by_module_picked_shown', '@tb.u1.x' in c['vis'], f"the window asked for tb.u1.x shows {c['vis']} (Only {c['only']})")
        except Exception as e:
            check(f'window_run_{mode}', False, str(e)[:400])
        p.context.close()


CMDS = """T();
  const CM = WaveLens.commands(), names = Array.isArray(CM) ? CM.map(c => c.op || c.name) : Object.keys(CM);
  o.names = names.length; o.panelCmd = names.filter(n => /^(modules|module|scope|scopes|tree|panel)$/i.test(n));
  o.goMod = [await run({ op: 'goto', sel: 'tb.u1' }), await run({ op: 'select', signal: 'tb.u1' })];
  const on = async a => { const r = await run(Object.assign({ op: 'only' }, a)); return typeof r === 'string' ? r : r.only && r.only.modules; };
  o.byName = await on({ modules: ['u1'] }); o.byPattern = await on({ modules: ['tb.u*'] }); o.star = await on({ modules: ['*'] }); o.under = await on({ modules: ['tb.*'] });
  o.deep = await on({ modules: ['d1'] }); o.text = await on({ modules: 'tb.u1, tb.u2' });
  o.cased = await on({ modules: ['TB.U1'] }); o.sig = await on({ modules: ['tb.u1.x'] }); o.grp = await on({ modules: ['@Picked'] }); o.nul = await on({ modules: null });
  o.none = [await on({ modules: [] }), vis().length, v.root.querySelector('.bar button[data-act=onlyp]').textContent];
  await run({ op: 'only', clear: true }); o.pauseNone = await run({ op: 'only', on: false });
  o.rowsAll = (await run({ op: 'rows' })).rows;
  await run({ op: 'only', modules: ['tb.u1'] }); await run({ op: 'hide', signals: ['tb.u1.y'] }); await run({ op: 'fold', groups: ['tb.u1'] });
  o.inView = vis().length; const rv = await run({ op: 'rows', view: true }); o.rowsOnly = rv.rows; o.inViewSaid = rv.in_view; o.page = await run({ op: 'rows', pattern: 'tb.u*', limit: 3, offset: 1 });
  o.stateOnly = (await run({ op: 'state' })).state.only;
  await run({ op: 'show' }); await run({ op: 'only', clear: true }); await run({ op: 'unfold', groups: ['tb.u1'] });
  o.hide = [await run({ op: 'hide', signals: ['tb.u1'] }), [...v.hiddenRows], await run({ op: 'show', signals: ['tb.u1'] })];
  o.hl = await run({ op: 'highlight', add: ['tb.u1'] }); o.paint = await run({ op: 'paint', signals: ['tb.deep'], color: 'red' });
  const g = async spec => { const r = await run({ op: 'group', name: 'G', signals: spec }); return typeof r === 'string' ? r : r.signals; };
  o.groups = [await g('tb.u1.*'), await g('tb.*'), await g('tb.deep'), await g('tb.deep.*')];
  o.fsm = await run({ op: 'fsm_panel' });
"""
FLAT = """const tm = async c => { const t = performance.now(); const r = await run(c); return [Math.round(performance.now() - t), typeof r === 'string' ? r : r.signals ?? r.total]; };
  o.star = await tm({ op: 'group', name: 'Picked', add: 'top.flat.*', move: 'top' });
  o.list = await tm({ op: 'group', name: 'G2', add: Array.from({ length: 2000 }, (x, i) => 'top.flat.sig_' + String(i).padStart(5, '0')) });
  o.only = await tm({ op: 'only', modules: ['top.u1'] }); o.vis = vis().length;
  // M-06: every one of the 6000 picked by the command (past the 500 drawn) and added
  await run({ op: 'only', clear: true }); await run({ op: 'group', name: 'Picked', delete: true });
  const t0 = performance.now(), pa = await run({ op: 'modules', module: 'top.flat', pick: 'all', add: true }); o.pickAll = [Math.round(performance.now() - t0),
    typeof pa === 'string' ? pa : [pa.picked_total, pa.signals.total], (V().ugroups.find(g => g.name === 'Picked') || { signals: [] }).signals.length,
    document.querySelectorAll('.wv-mods .msr').length, document.querySelector('.wv-mods .msn').textContent];
  // M-05: a signal set of a module by its scope, as hide takes it
  const t1 = performance.now(), hs = await run({ op: 'hide', signals: { scope: 'top.flat', width: 1 } }); o.hideSet = [Math.round(performance.now() - t1),
    typeof hs === 'string' ? hs : hs.hidden];
"""
API = """T();
  // M-06 first (nothing read yet on a dump read as it is needed): the command opens the panel on a module, its answer is what the pane shows
  const c1 = await run({ op: 'modules', module: 'tb.u1' }); o.lazyMarks = typeof c1 === 'string' ? c1 : c1.signals.rows.filter(r => r[2] === 'lazy').length;
  const c2 = await run({ op: 'modules', signals: 'c' });
  o.cmd = typeof c2 === 'string' ? c2 : [c2.open, c2.module, c2.kind, c2.own, c2.all, c2.signals.rows.map(r => r.slice(0, 2)), c2.tree];
  o.dom = [document.querySelector('.wv-mods .msm').textContent, [...document.querySelectorAll('.wv-mods .msr .nm')].map(e => e.textContent),
    document.querySelector('.wv-mods .msq').value];
  await run({ op: 'hide', signals: ['tb.u1.y'] });
  const c3 = await run({ op: 'modules', signals: '', pick: ['x', 'cnt'], add: true });
  o.add = typeof c3 === 'string' ? c3 : [c3.picked, c3.signals.rows.map(r => r[0] + ':' + (r[2] || '')), pk()];
  const c4 = await run({ op: 'modules', module: 'd1', filter: 'd1', sort: 'width' });
  o.filtered = typeof c4 === 'string' ? c4 : [c4.module, c4.filter, c4.tree.shown, c4.sort, c4.signals.rows.map(r => r[0]), document.querySelector('.wv-mods .mq').value];
  o.state = (await run({ op: 'state' })).state.modules;
  const off = await run({ op: 'modules', off: true }); o.off = [off.open, !!V().mods, (await run({ op: 'state' })).state.modules];
  const back = await run({ op: 'set_state', state: { wavelens: 'state', modules: o.state } }); o.back = [back.missing, !!V().mods, V().mods && V().mods.keep()];
  o.errs = [];
  for (const c of [{ module: 'tb.nope' }, { off: true, module: 'tb.u1' }, { module: 'tb.u1', pick: 'zz' }, { sort: 'bogus' }, { module: 'tb.u1', filter: 'onlyA' }])
    o.errs.push(await run(Object.assign({ op: 'modules' }, c)));
  o.afterErr = V().mods && V().mods.keep();
  // M-05: a signal set as an object
  const S = async spec => { const r = await run({ op: 'group', name: 'S', signals: spec }); return typeof r === 'string' ? r : (pk().find(g => g[0] === 'S') || [0, []])[1]; };
  o.setOwn = await S({ scope: 'tb.u1', own: true }); await run({ op: 'modules', filter: '', sort: 'decl' }); go('tb.u1'); o.paneOwn = m().sigList().all.map(r => r.full);
  o.setAll = (await S({ scope: 'tb.deep' })); o.setPat = await S({ scope: 'tb', pattern: '*.x' }); o.setW = await S({ scope: 'tb', width: '>1' });
  o.setRange = await S({ scope: 'tb', width: '2..8', own: true }); o.setExact = await S({ exact: ['tb.u1.x', 'tb.clk'] });
  o.setBad = [await S({ scope: 'tb.nope' }), await S({ exact: ['tb.nope'] }), await S({ bogus: 1 }), await S({ scope: 'tb', width: 'wide' }),
    await run({ op: 'only', modules: { scope: 'tb' } }), await S({ exact: ['tb.clk'], scope: 'tb' })];
  await run({ op: 'group', name: 'S', delete: true }); await run({ op: 'show' });
  // M-07: rows of a module, own, a kind, an order
  const R = async a => { const r = await run(Object.assign({ op: 'rows' }, a)); return typeof r === 'string' ? r : r.rows.map(x => x[0]); };
  o.rows = [await R({ scope: 'tb.u1', own: true }), await R({ scope: 'tb.deep' }), await R({ scope: 'tb', own: true, kind: 'signal' }), await R({ kind: 'module' }),
    await R({ scope: 'tb', kind: 'signal', sort: 'width', limit: 3 }), await R({ scope: 'tb.u1', own: true, sort: 'name' }), await R({ kind: 'bogus' })];
"""


TWIN_OPS = [   # the commands of section 4.2 on a page and, by tools/viewedit.py, on its file: the same answers and state (edit.js:146's rule)
    {'op': 'hide', 'signals': ['tb.u1.y']}, {'op': 'only', 'modules': ['tb.u1', 'tb.deep']},
    {'op': 'modules', 'module': 'u1', 'signals': 'c'}, {'op': 'modules', 'signals': '', 'sort': 'name'}, {'op': 'modules', 'module': 'tb.u2'},
    {'op': 'modules', 'filter': 'deep', 'submodules': True}, {'op': 'modules', 'module': 'tb.old', 'filter': 'deep'},
    {'op': 'group', 'name': 'S', 'signals': {'scope': 'tb.u1', 'own': True, 'width': 1}}, {'op': 'group', 'name': 'S', 'add': {'exact': ['tb.data', 'tb.u2.q']}},
    {'op': 'group', 'name': 'T', 'signals': {'scope': 'tb', 'pattern': 'd*.*'}}, {'op': 'hide', 'signals': {'scope': 'tb.old'}},
    {'op': 'paint', 'signals': {'scope': 'tb.u2', 'width': '>=1', 'own': True}, 'color': '#123456'},
    {'op': 'rows', 'scope': 'tb', 'view': True, 'limit': 30}, {'op': 'rows', 'scope': 'tb.u1', 'own': True, 'sort': 'name'},
    {'op': 'rows', 'kind': 'module', 'view': True}, {'op': 'rows', 'kind': 'signal', 'sort': 'width', 'limit': 4}, {'op': 'rows', 'kind': 'group'},
    {'op': 'fold', 'groups': 'tb.deep'}, {'op': 'rows', 'scope': 'tb.deep', 'view': True},
    {'op': 'select', 'signal': 'tb.u1.y'}, {'op': 'select', 'signal': 'tb.u1.x'},
    {'op': 'set_state', 'state': {'wavelens': 'state', 'only': {'modules': 'tb.u2, tb.old'}}},
    {'op': 'modules', 'off': True}, {'op': 'modules'}, {'op': 'modules', 'open': True, 'module': 'tb.u2', 'sort': 'width'},
    {'op': 'modules', 'module': 'tb.nope'}, {'op': 'modules', 'pick': 'x'}, {'op': 'state'},
]


def twin(C, D):
    """The page and its file (tools/viewedit.py) given the commands of section 4.2: the same answers (what the file can know: not a
    tree's rows drawn, a fold's count of the page's own groups, the picked) and the same state; the file's page opens as the commands left
    the live one (its Modules panel too)."""
    page = build_page()
    if not page:
        return
    p = C.page(page.as_uri())
    live = p.evaluate("ops => { const v = WaveLens.views()[0]; return v.run(ops).then(res => ({ res, st: v.state() })); }", TWIN_OPS)
    p.context.close()
    f = TMP / 'twin.html'; shutil.copy(page, f)
    r = subprocess.run([sys.executable, '-I', str(ROOT / 'tools' / 'viewedit.py'), str(f), '--view', 'exact', '--ops', json.dumps(TWIN_OPS)],
                       capture_output=True, text=True)
    fy = json.loads(r.stdout or '[]')
    if len(fy) != len(TWIN_OPS):   # (exit 1: two of the commands are errors, as meant)
        check('twin_run', False, r.stderr.strip()[-400:] or fy); return
    mine = lambda x: {k: v for k, v in x.items() if k not in ('tree', 'state', 'op') and v is not None}
    apart = [(i, o, live['res'][i], fy[i]) for i, o in enumerate(TWIN_OPS) if o['op'] not in ('fold', 'state') and
             not (o['op'] == 'modules' and o.get('pick')) and {k: live['res'][i].get(k) for k in mine(fy[i])} != mine(fy[i])]
    check('twin_answers', not apart, apart[:3])
    # the file refuses what is the live page's alone (the picked) in words; the page takes it (an error there too: no such signal)
    check('twin_pick_is_live', 'in the page only (live)' in fy[-2].get('error', '') and 'no signal "x"' not in fy[-2].get('error', ''), [live['res'][-2], fy[-2]])
    keys = ('modules', 'only', 'groups', 'hidden', 'paint', 'select')
    fs = fy[-1]['state']
    check('twin_state', all(live['st'].get(k) == fs.get(k) for k in keys), {k: [live['st'].get(k), fs.get(k)] for k in keys if live['st'].get(k) != fs.get(k)})
    p = C.page(f.as_uri()); wait(p, 300)
    opened = p.evaluate("() => { const v = WaveLens.views()[0], s = v.state(); return [s.modules, s.only, s.groups, !!v.mods, v.mods && v.mods.sort]; }")
    p.context.close()
    check('twin_page_opens_so', opened == [live['st']['modules'], live['st']['only'], live['st']['groups'], True, 'width'], [opened, live['st']['modules']])


def api(C, D):
    """The API of the review's section 4.2 on the page: a signal set as an object (M-05), the command modules (M-06), rows of a module,
    a kind, an order (M-07); whole, read as it is needed, an FST."""
    for mode, path, lazy in modes_of(D):
        p = C.page(); C.open(p, path, lazy=lazy)
        try:
            r = C.js(p, API)
        except Exception as e:
            check(f'api_run_{mode}', False, str(e)[:400]); p.context.close(); continue
        p.context.close()
        check(f'api_modules_lazy_marks_{mode}', r['lazyMarks'] == (4 if mode != 'whole' else 0), r['lazyMarks'])
        check(f'api_modules_answer_is_the_pane_{mode}', r['cmd'] == [True, 'tb.u1', 'module', 4, 4, [['cnt', 8]], {'modules': 7, 'shown': 7}] and
              r['dom'] == ['tb.u1', ['cnt'], 'c'], [r['cmd'], r['dom']])
        check(f'api_modules_pick_add_{mode}', r['add'] == [['tb.u1.x', 'tb.u1.cnt'], ['x:picked', 'y:hidden', 'cnt:picked', 'mv:' + ('lazy' if mode != 'whole' else '')],
              [['Picked', ['tb.u1.x', 'tb.u1.cnt']]]], r['add'])
        check(f'api_modules_filter_sort_{mode}', r['filtered'] == ['tb.deep.d1', 'd1', 3, 'width', ['w', 'z'], 'd1'], r['filtered'])
        check(f'api_modules_state_{mode}', r['state'] == {'open': True, 'module': 'tb.deep.d1', 'filter': 'd1', 'signals': '', 'submodules': False, 'sort': 'width'} and
              r['off'] == [False, False, None] and r['back'] == [[], True, r['state']], [r['state'], r['off'], r['back']])
        check(f'api_modules_errors_{mode}', all(isinstance(x, str) and x.startswith('ERR') for x in r['errs']) and 'tb.nope' in r['errs'][0] and
              'not in the tree under the filter "onlyA"' in r['errs'][4] and r['afterErr'] == r['back'][2], [r['errs'], r['afterErr']])
        check(f'api_set_scope_{mode}', r['setOwn'] == ['tb.u1.x', 'tb.u1.y', 'tb.u1.cnt', 'tb.u1.mv'] == r['paneOwn'] and r['setAll'] == ['tb.deep.d1.z', 'tb.deep.d1.w'] and
              r['setPat'] == ['tb.u1.x'] and r['setW'] == ['tb.data', 'tb.u1.cnt', 'tb.deep.d1.w'] and r['setRange'] == ['tb.data'] and
              r['setExact'] == ['tb.u1.x', 'tb.clk'], {k: r[k] for k in ('setOwn', 'paneOwn', 'setAll', 'setPat', 'setW', 'setRange', 'setExact')})
        check(f'api_set_refused_{mode}', all(isinstance(x, str) and x.startswith('ERR') for x in r['setBad']), r['setBad'])
        check(f'api_rows_{mode}', r['rows'][:6] == [['tb.u1.x', 'tb.u1.y', 'tb.u1.cnt', 'tb.u1.mv'], ['tb.deep.d1', 'tb.deep.d1.z', 'tb.deep.d1.w'], ['tb.clk', 'tb.data'],
              ['tb', 'tb.u1', 'tb.u2', 'tb.onlyA', 'tb.old', 'tb.deep', 'tb.deep.d1'], ['tb.data', 'tb.u1.cnt', 'tb.deep.d1.w'],
              ['tb.u1.cnt', 'tb.u1.mv', 'tb.u1.x', 'tb.u1.y']] and r['rows'][6].startswith('ERR'), r['rows'])


def commands(C, D):
    """The commands that take modules: only, rows, hide, show, highlight, paint, group; none of the Modules panel."""
    p = C.page(); C.open(p, D['a'])
    try:
        r = C.js(p, CMDS)
        check('commands_only_modules', r['byName'] == ['tb.u1'] and r['byPattern'] == ['tb.u1', 'tb.u2'] and r['star'] == ['tb'] and
              r['under'] == ['tb.u1', 'tb.u2', 'tb.onlyA', 'tb.old', 'tb.deep'] and r['deep'] == ['tb.deep.d1'] and r['text'] == ['tb.u1', 'tb.u2'], r)
        check('commands_only_refuses', all(isinstance(r[k], str) and r[k].startswith('ERR') for k in ('cased', 'sig', 'grp', 'nul', 'pauseNone')), [r[k] for k in ('cased', 'sig', 'grp', 'nul', 'pauseNone')])
        check('commands_only_none', r['none'] == [[], 0, 'Only: 0 modules ‖'], r['none'])   # documented: [] keeps none
        # rows: hidden, folded and left out by Only as the others — a script cannot tell what is in the view (M-07; documented: "hidden and folded ones too")
        st = {x[0]: (x[2:] or ['in'])[-1] for x in r['rowsOnly']}   # (M-07: view: true, each row's state last)
        check('commands_rows_tell_the_view', r['rowsOnly'] != r['rowsAll'] and st.get('tb.u1.y') == 'hidden' and st.get('tb.u2.p') == 'out' and
              st.get('tb.u1.x') == 'folded' and st.get('tb.u1') == 'in' and r['inViewSaid'] == sum(1 for s in st.values() if s == 'in'),
              f"{r['inView']} rows in the view (Only tb.u1, y hidden, tb.u1 folded), rows: {st}, in_view {r['inViewSaid']}")
        check('commands_rows_page', r['page']['total'] == 8 and r['page']['rows'] == [['tb.u1.x', 1], ['tb.u1.y', 1], ['tb.u1.cnt', 8]] and r['page']['next_offset'] == 4 and
              r['stateOnly'] == {'modules': ['tb.u1'], 'on': True}, [r['page'], r['stateOnly']])
        check('commands_module_paths', r['hide'][0]['hidden'] == 1 and r['hide'][1] == ['tb.u1'] and r['hl']['highlighted'] == ['tb.u1'] and r['paint']['painted'] == 2 and
              r['groups'] == [4, 13, 2, 2], [r['hide'], r['hl'], r['paint'], r['groups']])
        # no command opens the Modules panel, goes to a module (goScope) or reads what the panel shows (M-06)
        check('commands_modules_panel', bool(r['panelCmd']) or not any(isinstance(x, str) for x in r['goMod']), f"{r['names']} commands, none of the panel; goto / select of a module: {r['goMod']}")
    except Exception as e:
        check('commands_run', False, str(e)[:400])
    p.context.close()
    f = TMP / 'flat.vcd'
    f.write_text(vcd([('top.clk', 1)] + [(f'top.flat.sig_{i:05d}', 1 if i % 3 else 8) for i in range(6000)] + [('top.u1.a', 1)], steps=4))
    for lazy in (False, True):
        p = C.page(); C.open(p, f, lazy=lazy, piece=1 << 20)
        try:
            r = C.js(p, FLAT)
            tag = 'lazy' if lazy else 'whole'
            check(f'commands_6000_signals_{tag}', r['star'][1] == 6000 and r['star'][0] < 3000 * SCALE and r['list'][1] == 2000 and r['list'][0] < 6000 * SCALE, r)
            # M-06: the command picks every one the filter leaves, past the 500 drawn, and adds them; M-05: a module's signals of a width hidden
            check(f'api_modules_pick_all_{tag}', r['pickAll'][1:] == [[6000, 6000], 6000, 500, '6000 picked'] and r['pickAll'][0] < 8000 * SCALE, r['pickAll'])
            check(f'api_set_hide_scope_{tag}', r['hideSet'][1] == 4000 and r['hideSet'][0] < 3000 * SCALE, r['hideSet'])
            print(f"  ({tag}: group add 'top.flat.*' of 6000 {r['star'][0]} ms, a list of 2000 paths {r['list'][0]} ms, only {r['only'][0]} ms, "
                  f"modules pick all + add {r['pickAll'][0]} ms, hide a set of 4000 {r['hideSet'][0]} ms)")
        except Exception as e:
            check(f'commands_flat_run_{lazy}', False, str(e)[:400])
        p.context.close()
    # M-05 at scale: 100 000 signals in 2000 modules, a set of every one of them hidden (read as it is needed: the header only)
    f = TMP / 'big100k.vcd'
    f.write_text(vcd([('top.clk', 1)] + [(f'top.b{i // 2500:02d}.u{i // 50 % 50:02d}.s{i % 50:02d}', 1) for i in range(100000)], steps=2))
    p = C.page(); C.open(p, f, lazy=True, piece=1 << 22)
    try:
        r = p.evaluate("""async () => { const v = WaveLens.views()[0], t = performance.now();
          const [h] = await v.run([{ op: 'hide', signals: { scope: 'top' } }]); return [Math.round(performance.now() - t), h.hidden ?? h.error]; }""")
        check('api_set_hide_100k', r[1] == 100001 and r[0] < 1000 * SCALE, r)
        print(f'  (hide a set of 100 001 signals: {r[0]} ms)')
    except Exception as e:
        check('api_set_hide_100k', False, str(e)[:400])
    p.context.close(); f.unlink()


def live(C, D):
    """tools/wavemcp.py as an agent's MCP server, a built page connected to it: only and rows on the live path, then on the file."""
    page = build_page()
    if not page:
        return
    pl = TMP / 'live.html'; shutil.copy(page, pl)
    env = dict(os.environ, WAVELENS_LIVE_PORT='0', XDG_CACHE_HOME=str(TMP / 'cache'))
    mcp = subprocess.Popen([sys.executable, '-I', str(ROOT / 'tools' / 'wavemcp.py')], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=env)
    n = [0]

    def tool(name, **a):
        n[0] += 1
        mcp.stdin.write(json.dumps({'jsonrpc': '2.0', 'id': n[0], 'method': 'tools/call', 'params': {'name': name, 'arguments': a}}) + '\n'); mcp.stdin.flush()
        res = json.loads(mcp.stdout.readline())['result']
        try:
            return json.loads(res['content'][0]['text'])
        except ValueError:
            return res['content'][0]['text']
    try:
        tool('view_live', page=str(pl))
        p = C.page(pl.as_uri())
        p.wait_for_function("[...document.querySelectorAll('.wv button[data-act=live]')].every(b => b.textContent === '● live')", timeout=int(30000 * SCALE))
        r = tool('view_edit', page=str(pl), view='exact', ops=[{'op': 'only', 'modules': ['tb.u1']}, {'op': 'hide', 'signals': ['tb.u1.y']},
                                                              {'op': 'group', 'name': 'Picked', 'add': ['tb.u2.p'], 'move': 'top'}])
        seen = p.evaluate("() => { const v = WaveLens.views()[0]; return [v.onlyState(), v.allRows().map(r => (r.ug ? '@' : '') + (r.full || r.name))]; }")
        check('live_only_on_the_page', r.get('live') == str(pl) and r['results'][0]['only'] == {'modules': ['tb.u1'], 'on': True} and
              seen == [{'modules': ['tb.u1'], 'on': True}, ['@Picked', '@tb.u2.p', 'tb', 'tb.u1', 'tb.u1.x', 'tb.u1.cnt', 'tb.u1.mv']], [r, seen])
        g = tool('view_get', page=str(pl), view='exact', rows='')
        check('live_summary_groups_hidden', g.get('groups') == [{'name': 'Picked', 'signals': ['tb.u2.p']}] and g.get('hidden') == ['tb.u1.y'], g)
        # the summary leaves Only out (B-29 finding, here on the live path; full: true has it)
        check('live_summary_says_only', 'only' in g, sorted(k for k in g if k != 'rows'))
        check('live_full_has_only', tool('view_get', page=str(pl), view='exact', full=True).get('only') == {'modules': ['tb.u1'], 'on': True})
        # 7 rows in the view; rows lists the 21, none marked (M-07)
        check('live_rows_tell_the_view', g['rows']['total'] != 21 or any(len(x) > 2 for x in g['rows']['rows']), f"{len(seen[1])} rows in the view, rows: {g['rows']['total']}, none marked")
        p.goto('about:blank'); wait(p, 300)
        r = tool('view_edit', page=str(pl), view='exact', ops=[{'op': 'only', 'modules': ['tb.u2']}])
        g = tool('view_get', page=str(pl), view='exact')
        check('file_summary_says_only', 'written into the page' in r.get('note', '') and 'only' in g, sorted(g))
        p.context.close()
    except Exception as e:
        check('live_run', False, str(e)[:400])
    finally:
        mcp.stdin.close(); mcp.terminate()
        try:
            mcp.wait(timeout=10)
        except subprocess.TimeoutExpired:
            mcp.kill()




def probe(C, D, args):
    mode = args[args.index('--mode') + 1] if '--mode' in args else 'whole'
    dump = args[args.index('--dump') + 1] if '--dump' in args else 'a'
    body = pathlib.Path(args[args.index('--probe') + 1]).read_text()
    p = C.page(); C.open(p, pathlib.Path(dump) if '/' in dump else D[dump + 'fst'] if mode == 'fst' else D[dump], lazy=mode == 'lazy')
    if '--cmp' in args:
        print('compare:', json.dumps(C.compare(p, D['b' if dump == 'a' else 'a'])))
    try:
        for k, x in C.js(p, body).items():
            print(f'{k}: {json.dumps(x, ensure_ascii=False)[:1500]}')
    except Exception as e:
        print('THROW', str(e)[:3000])
    p.context.close()


def main():
    args = sys.argv[1:]
    only = set(args[args.index('--only') + 1].split(',')) if '--only' in args else None
    t0 = time.time()
    D = dumps()
    groups = {'compare': compare, 'runs': runs, 'state': state, 'marks': marks, 'find': find, 'window': window, 'commands': commands, 'api': api, 'twin': twin, 'live': live}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        C = Ctx(browser)
        if '--probe' in args:
            probe(C, D, args); print('errors:', C.errs); browser.close(); return 0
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
