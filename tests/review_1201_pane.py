#!/usr/bin/env python3
"""The Modules panel (t) and its signals pane (wavelens/src/modules.js) on edge-case dumps: the checks of the review of
2026-12-01 (docs/reviews/review-2026-12-01-global).

  PYTHONDONTWRITEBYTECODE=1 python3 tests/review_1201_pane.py [--only modes,names,struct,keys,reload,picked,budget,scale] [--keep] [--times] [--big]

Standalone (playwright, chromium headless; wavelens/viewer.html from file://, hand-written VCDs made in a temporary
directory; lazy: lazyOpen 0 and a small BIG.piece; the FST by bin/linux-x86_64/sva fst, its checks left out with a word
when the program is not there). Each check prints
  ok name                      as it should be
  XFAIL name (ID): observed    a bug the review found, still there (expected to fail: take the id out of KNOWN when it is fixed)
  XPASS name (ID)              a known bug that no longer shows: fixed? (exit 1: the list here is to be updated)
  FAIL name: observed          broken, and not a known bug (exit 1)
--times prints the timings of the scale section (one scope of 6000 signals; --big: 100 000 signals in 2041 scopes too).
SMOKE_TIME_SCALE (as tests/smoke.py) stretches the waits on a slow machine."""
import json, os, pathlib, shutil, subprocess, sys, tempfile, time

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
SVA = ROOT / 'bin' / 'linux-x86_64' / 'sva'
SCALE = float(os.environ.get('SMOKE_TIME_SCALE', '1') or 1)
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


class Vcd:
    """A VCD written by hand: sc / up / var, a few changes of its first variables."""
    def __init__(self):
        self.o, self.vs = ['$timescale 1ns $end'], []

    def sc(self, name, kind='module'):
        self.o.append(f'$scope {kind} {name} $end')

    def up(self):
        self.o.append('$upscope $end')

    def var(self, w, ref, kind='wire', same=None):
        c = same or code(len(self.vs))
        if not same:
            self.vs.append((c, w, kind))
        self.o.append(f'$var {kind} {w} {c} {ref} $end')
        return c

    def text(self, steps=40):
        o = self.o + ['$enddefinitions $end', '#0', '$dumpvars']
        o += [f'r0 {c}' if k == 'real' else f'0{c}' if w == 1 else f'b0 {c}' for c, w, k in self.vs] + ['$end']
        for t in range(1, steps):
            o.append(f'#{t * 5}')
            for i, (c, w, k) in enumerate(self.vs[:12]):
                if t % (i + 1) == 0:
                    o.append(f'r{t}.5 {c}' if k == 'real' else f'{(t // (i + 1)) % 2}{c}' if w == 1 else f'b{(t * 3) % (1 << min(w, 16)):b} {c}')
        return '\n'.join(o) + '\n'


def edge_vcd():
    """tb with odd names (a signal named as the sibling scope u0, escaped names with * . ? , [3], a vector bit by bit, array
    elements, unicode, two cases), a struct, a union, an interface, u0 opened twice with an alias of tb.clk, scopes of every
    kind, an empty scope, a scope of scopes only, a struct in a module, two signals above every module. 53 $var (one an
    event): 50 signals."""
    v = Vcd()
    v.sc('tb')
    clk = v.var(1, 'clk'); v.var(8, 'data [7:0]')
    v.var(1, 'u0')
    v.var(1, '\\a*b'); v.var(1, 'a1b'); v.var(1, 'axxb')
    v.var(1, '\\a.b'); v.var(1, '\\q?r'); v.var(1, 'qxr'); v.var(1, '\\c,d')
    v.var(1, '\\e[3]')
    v.var(1, 'lone[3]')
    for i in (2, 1, 0):
        v.var(1, f'vec[{i}]')
    v.var(4, 'mem[0] [3:0]'); v.var(4, 'mem[1] [3:0]')
    v.var(1, 'Ünï_сигнал'); v.var(1, 'CamelCase'); v.var(1, 'camelcase')
    v.var(64, 'temp', 'real'); v.var(1, 'ev', 'event')
    v.sc('pkt', 'struct'); v.var(4, 'hdr [3:0]'); v.var(8, 'len [7:0]'); v.up()
    v.sc('un', 'union'); v.var(8, 'raw [7:0]'); v.var(8, 'cooked [7:0]'); v.up()
    v.sc('ifc', 'interface'); v.var(1, 'valid'); v.var(1, 'ready'); v.up()
    v.sc('u0'); v.var(1, 'x'); v.var(1, 'y'); v.var(1, 'clk', same=clk); v.up()
    v.sc('u0'); v.var(1, 'z'); v.up()
    v.sc('u1'); v.var(1, 'x'); v.var(1, 'clk', same=clk); v.up()
    for k in ('task', 'function', 'begin', 'fork', 'generate', 'package', 'class', 'program',
              'vhdl_architecture', 'vhdl_block', 'vhdl_for_generate', 'vhdl_record'):
        v.sc('k_' + k, k); v.var(1, 's'); v.up()
    v.sc('empty'); v.up()
    v.sc('onlysub'); v.sc('leaf'); v.var(1, 'q0'); v.var(1, 'q1'); v.up(); v.up()
    v.sc('nest'); v.var(1, 'n0'); v.sc('pk2', 'struct'); v.var(2, 'f0 [1:0]'); v.var(2, 'f1 [1:0]'); v.up(); v.up()
    v.up()
    v.var(1, 'toplevel_a'); v.var(1, 'toplevel_b')
    return v.text()


def rel_vcd(mid='mid', more=0, gone=True):
    """tb (clk), tb.first, tb.<mid> (m0..), tb.gone (unless not), tb.last (l0, l1)."""
    v = Vcd(); v.sc('tb'); v.var(1, 'clk')
    v.sc('first'); v.var(1, 'f0'); v.up()
    v.sc(mid)
    for i in range(4 + more):
        v.var(1, f'm{i}')
    v.up()
    if gone:
        v.sc('gone'); v.var(1, 'g0'); v.up()
    v.sc('last'); v.var(1, 'l0'); v.var(1, 'l1'); v.up(); v.up()
    return v.text()


def flat_vcd(n=6000):
    v = Vcd(); v.sc('top'); v.var(1, 'clk'); v.sc('flat')
    for i in range(n):
        v.var(1 if i % 3 else 8, f'sig_{i:05d}' + ('' if i % 3 else ' [7:0]'))
    v.up(); v.up()
    return v.text(steps=6)


def big_vcd():
    """100 000 signals in 2041 scopes (top.blkNN.uNN.sNN), ~3 MB."""
    v = Vcd(); v.sc('top'); v.var(1, 'clk')
    for a in range(40):
        v.sc(f'blk{a:02d}')
        for b in range(50):
            v.sc(f'u{b:02d}')
            for i in range(50):
                v.var(1, f's{i:02d}')
            v.up()
        v.up()
    v.up()
    return v.text(steps=4)


class Ctx:
    def __init__(self, browser, tmp):
        self.browser, self.tmp, self.errs = browser, tmp, []

    def page(self):
        ctx = self.browser.new_context(viewport={'width': 1360, 'height': 900})
        p = ctx.new_page()
        p.on('pageerror', lambda e: self.errs.append('pageerror: ' + str(e)))
        p.on('console', lambda m: self.errs.append('console: ' + m.text) if m.type == 'error' else None)
        p.goto((ROOT / 'wavelens' / 'viewer.html').as_uri()); p.wait_for_load_state('load')
        p.wait_for_function('window.WaveLens && WaveLens.views().length > 0', timeout=int(60000 * SCALE))
        p.evaluate("""() => { window.__toasts = []; const P = WaveLens.WaveView.prototype, t = P.toast;
          P.toast = function (m) { window.__toasts.push(String(m)); return t.apply(this, arguments); }; }""")
        return p

    def open(self, p, path, lazy=False, cfg=None, piece=4000):
        c = {'lazyKeep': 300, 'lazyBuckets': 50}; c.update(cfg or {}); c['lazyOpen'] = 0 if lazy else False
        p.evaluate("([c, n]) => { WaveLens.configure(c); WaveLens.internal.BIG.piece = n; window.__before = WaveLens.views()[0]; }",
                   [c, piece if lazy else 1 << 20])
        p.locator(INP).first.set_input_files(str(path))
        p.wait_for_function(f'{V0} && {V0} !== window.__before && {V0}.M.rows.length > 0', timeout=int(120000 * SCALE))
        if lazy and str(path).endswith('.vcd'):
            p.wait_for_function(f'{V0}.dumpBig && {V0}.dumpBig.ms != null', timeout=int(120000 * SCALE))
        wait(p, 200)

    def js(self, p, body):
        return p.evaluate('async () => {' + PRE + body + '\n return o; }')


# what the scripts share: v, M, m (the panel, opened), go(module path) -> the pane's names, pick(names…), pk() (your groups),
# T() (the toasts since the last call), run(cmd)
PRE = """const v = WaveLens.views()[0], M = v.M, o = {}, sl = ms => new Promise(ok => setTimeout(ok, ms));
  const run = async c => { try { const [r] = await v.run([c]); return r && r.error ? 'ERR ' + r.error : r; } catch (e) { return 'THROW ' + e.message; } };
  const T = () => { const t = window.__toasts.slice(); window.__toasts.length = 0; return t; };
  if (!v.mods) v.modules(true); const m = v.mods;
  const at = p => m.rows.findIndex(([nd]) => nd.g.path === p), type = (el, s) => { el.value = s; el.dispatchEvent(new Event('input', { bubbles: true })); };
  const go = p => { m.fi = at(p); if (m.fi < 0) throw new Error('no module ' + p); m.render(true); return m.sigs.map(r => r.name); };
  const pk = () => v.ugroups.map(g => [g.name, [...g.signals]]);
  const pick = (...names) => { m.ssel.clear(); names.forEach((n, k) => { const i = m.sigs.findIndex(r => r.name === n); if (i < 0) throw new Error('no ' + n);
    m.pickSig(i, k ? { ctrlKey: true } : null); }); };
  const vis = () => v.allRows().map(r => (r.ug ? '@' : '') + (r.full || r.name));
  const reset = async () => { for (const g of [...v.ugroups]) await run({ op: 'group', name: g.name, delete: true }); await run({ op: 'show' }); T(); };
"""

TREE = """o.lazy = !!v.lazy; T();
  o.tree = [...m.nodes.values()].map(n => [n.g.path, n.g.kind || '', n.own, n.all].join(' '));
  o.top = M.rows.filter(r => !r.anc.length).map(r => r.type + ' ' + r.full);
  o.panes = {}; for (const n of m.nodes.values()) { go(n.g.path);
    o.panes[n.g.path] = m.sigs.map(r => r.name + (r.type === 'group' ? '{}' : '') + (r.width > 1 ? '/' + r.width : '')).join(' ') + ' | ' +
      m.el.querySelector('.msn').textContent + ' | ' + ((m.sEl.querySelector('.msx') || {}).textContent || ''); }
  o.signals = M.rows.filter(r => r.type === 'sig' && r.tr && !r.field).length;
  // the same actions in every mode: a signal, a bus bit by bit, an array's element, an alias, a struct
  o.acts = [];
  for (const [mod, name] of [['tb', 'clk'], ['tb', 'vec'], ['tb.mem', '[0]'], ['tb.u0', 'clk'], ['tb.u0', 'z'], ['tb', 'pkt'], ['tb', 'un'], ['tb.nest', 'pk2'],
      ['tb', '\\\\e[3]'], ['tb', '\\\\a.b'], ['tb', '\\\\c,d'], ['tb', '\\\\q?r'], ['tb', 'Ünï_сигнал'], ['tb', 'CamelCase']]) {
    await reset(); go(mod); pick(name); const n0 = vis().length; await m.sigAct('sadd'); const a = pk(); await reset(); go(mod); pick(name);
    const n1 = v.allRows().filter(r => r.type === 'sig').length; await m.sigAct('shide'); const h = [...v.hiddenRows], n2 = v.allRows().filter(r => r.type === 'sig').length;
    pick(name); await m.sigAct('sshow'); o.acts.push([mod + ':' + name, a, h, n1 - n2, [...v.hiddenRows], v.sel && v.sel.full]); }
"""


def modes(C, tmp):
    """The tree, the counts and the pane's lists: what they are (the table of the review), and the same whole, lazy and from an FST."""
    out = {}
    fst = None
    if SVA.exists():
        fst = tmp / 'edge.fst'
        r = subprocess.run([str(SVA), 'fst', str(tmp / 'edge.vcd'), '--out', str(fst)], capture_output=True, text=True)
        if r.returncode or not fst.exists():
            print(f'  (no FST: sva fst said {r.stderr.strip()[:200]})'); fst = None
    else:
        print(f'  (no FST checks: {SVA} is not there)')
    for mode, path, lazy in (('whole', tmp / 'edge.vcd', False), ('lazy', tmp / 'edge.vcd', True), ('fst', fst, False)):
        if path is None:
            continue
        p = C.page(); C.open(p, path, lazy=lazy)
        try:
            out[mode] = C.js(p, TREE)
        except Exception as e:
            check(f'modes_run_{mode}', False, str(e)[:400])
        p.context.close()
    w = out.get('whole')
    if not w:
        return
    tree = dict((t.split(' ')[0], t.split(' ')[1:]) for t in w['tree'])
    pn = lambda path: w['panes'][path].split(' | ')
    check('counts_tree', tree['tb'] == ['', '19', '45'] and tree['tb.u0'] == ['', '4', '4'] and tree['tb.onlysub'] == ['', '0', '2'] and
          tree['tb.ifc'] == ['interface', '2', '2'] and tree['tb.nest'] == ['', '2', '2'] and tree['tb.mem'] == ['', '2', '2'], w['tree'])
    # a scope opened twice is one module (x y clk z), a struct / a union one signal, a vector bit by bit one bus, an alias a signal of its own
    check('counts_scope_twice_one_module', pn('tb.u0')[0] == 'x y clk z' and sum(1 for t in w['tree'] if t.startswith('tb.u0 ')) == 1, w['panes']['tb.u0'])
    check('counts_struct_one_signal', 'pkt{}' in pn('tb')[0].split() and 'un{}' in pn('tb')[0].split() and 'hdr' not in pn('tb')[0] and
          pn('tb.nest')[0] == 'n0 pk2{}', [w['panes']['tb'], w['panes']['tb.nest']])
    check('counts_bit_by_bit_one_bus', 'vec/3' in pn('tb')[0].split() and 'lone' in pn('tb')[0].split(), w['panes']['tb'])
    check('counts_pane_as_tree', all(w['panes'][path].split(' | ')[1] == f'{own} signal' + ('' if own == '1' else 's')
                                     for path, (kind, own, all_) in tree.items()), w['panes'])
    check('counts_no_signal_said', pn('tb.onlysub')[2] == 'no signal of its own: submodules', w['panes']['tb.onlysub'])
    check('counts_kinds_are_modules', all(('tb.k_' + k) in tree for k in ('task', 'function', 'begin', 'fork', 'generate', 'package', 'class', 'program',
                                                                         'vhdl_architecture', 'vhdl_block', 'vhdl_for_generate', 'vhdl_record')), w['tree'])
    check('counts_empty_scope_left_out', 'tb.empty' not in tree, w['tree'])   # (a scope with no variable is not in the page at all)
    # the signals above every module (declared after the last $upscope): in the names, in no module of the panel (B-09)
    roots = sum(int(a) for path, (k, o_, a) in tree.items() if '.' not in path)
    check('counts_top_signals_reachable', roots + 3 == w['signals'],   # (+3: the structs' fields counted as one each: 2 + 2 + 2 fields, 3 structs)
          f"{w['signals']} signals on the page, {roots} in the tree: {[t for t in w['top'] if t.startswith('sig')]} are in no module of the panel")
    for mode in ('lazy', 'fst'):
        if mode in out:
            d = [k for k in ('tree', 'top', 'panes', 'signals', 'acts') if out[mode][k] != w[k]]
            check(f'modes_{mode}_as_whole', not d and out[mode]['lazy'] is True, {k: [w[k], out[mode][k]] for k in d} or 'not read lazily')
    acts = {a[0]: a[1:] for a in w['acts']}
    check('names_plain_add_hide_show', acts['tb:clk'] == [[['Picked', ['tb.clk']]], ['tb.clk'], 1, [], 'tb.clk'] and
          acts['tb.u0:clk'][0] == [['Picked', ['tb.u0.clk']]] and acts['tb.u0:z'][0] == [['Picked', ['tb.u0.z']]], [acts['tb:clk'], acts['tb.u0:clk']])
    check('names_bus_and_element', acts['tb:vec'][:3] == [[['Picked', ['tb.vec']]], ['tb.vec'], 1] and
          acts['tb.mem:[0]'][:3] == [[['Picked', ['tb.mem.[0]']]], ['tb.mem.[0]'], 1], [acts['tb:vec'], acts['tb.mem:[0]']])
    odd = ['tb:\\e[3]', 'tb:\\a.b', 'tb:\\c,d', 'tb:\\q?r', 'tb:Ünï_сигнал', 'tb:CamelCase']
    check('names_odd_exact', all(acts[k][0] == [['Picked', ['tb.' + k[3:]]]] and acts[k][1] == ['tb.' + k[3:]] and acts[k][2] == 1 and acts[k][3] == []
                                 for k in odd), {k: acts[k] for k in odd})
    check('struct_add_hide_show', acts['tb:pkt'] == [[['Picked', ['tb.pkt.hdr', 'tb.pkt.len']]], ['tb.pkt'], 2, [], 'tb.pkt.hdr'] and
          acts['tb:un'][0] == [['Picked', ['tb.un.raw', 'tb.un.cooked']]] and acts['tb.nest:pk2'][1] == ['tb.nest.pk2'],
          [acts['tb:pkt'], acts['tb:un'], acts['tb.nest:pk2']])


NAMES = """T();
  const act = async (mod, name) => { await reset(); go(mod); pick(name); await m.sigAct('sadd'); const a = pk(), ta = T(); await reset(); go(mod); pick(name);
    const n1 = v.allRows().filter(r => r.type === 'sig').length; await m.sigAct('shide'); const h = [...v.hiddenRows], n2 = v.allRows().filter(r => r.type === 'sig').length;
    return { add: a, addSaid: ta, hidden: h, gone: n1 - n2, hideSaid: T() }; };
  o.u0 = await act('tb', 'u0'); o.star = await act('tb', '\\\\a*b');
  // the module tb.u0 hidden on the names: the signal tb.u0, of the same path, goes with it
  await reset(); v.hide(v.scopeOf('tb.u0')); o.hideModule = [[...v.hiddenRows], v.allRows().some(r => r.type === 'sig' && r.full === 'tb.u0')]; await reset();
"""


def names(C, tmp):
    """Add / Hide of a picked signal take that signal, and only it."""
    p = C.page(); C.open(p, tmp / 'edge.vcd')
    try:
        r = C.js(p, NAMES)
    except Exception as e:
        check('names_run', False, str(e)[:400]); p.context.close(); return
    # tb.u0 is a signal and tb.u0 a module: the pane's Add takes the module's signals too, its Hide the module (B-05)
    check('names_signal_named_as_scope_add', r['u0']['add'] == [['Picked', ['tb.u0']]], r['u0']['add'])
    check('names_signal_named_as_scope_hide', r['u0']['gone'] == 1, f"{r['u0']['gone']} signals gone for one picked, said {r['u0']['hideSaid']}")
    # \a*b: the star of its name read as a pattern (B-06)
    check('names_star_add', r['star']['add'] == [['Picked', ['tb.\\a*b']]], r['star']['add'])
    check('names_star_hide', r['star']['hidden'] == ['tb.\\a*b'] and r['star']['gone'] == 1, [r['star']['hidden'], r['star']['hideSaid']])
    p.context.close()


STRUCT = """T();
  // Window: what would be sent to the new window (window.open stubbed)
  const G0 = window.open; window.open = () => ({ document: { write() {}, close() {} }, postMessage() {}, closed: false, addEventListener() {}, focus() {} });
  go('tb'); pick('pkt'); o.winEnabled = !m.el.querySelector('button[data-a=swin]').disabled; m.el.querySelector('button[data-a=swin]').click(); o.winStruct = T();
  pick('pkt', 'clk'); m.el.querySelector('button[data-a=swin]').click(); o.winBoth = T();
  pick('vec', 'data'); m.el.querySelector('button[data-a=swin]').click(); o.winSigs = T(); window.open = G0;
  // go to a struct (B-20 of 11-28), to a union, to a struct in a module
  v.goSignal(m.sigs.find(r => r.name === 'pkt')); o.goStruct = v.sel && v.sel.full; v.goSignal(m.sigs.find(r => r.name === 'un')); o.goUnion = v.sel && v.sel.full;
  // the pane's filter: a struct by its name; its fields are not rows of the pane
  const f = q => { type(m.sqEl, q); const a = m.sigList().all.map(r => r.name); type(m.sqEl, ''); return a; };
  o.filter = [f('pkt'), f('hdr'), f('pkt.hdr')];
"""


def struct(C, tmp):
    """A struct, one signal of the pane: Window, go, the filter."""
    p = C.page(); C.open(p, tmp / 'edge.vcd')
    try:
        r = C.js(p, STRUCT)
    except Exception as e:
        check('struct_run', False, str(e)[:400]); p.context.close(); return
    # Window with a struct picked: the button is on, the window opens with nothing at its top and says "a new window of these waves" (B-07)
    check('struct_window', r['winEnabled'] and any('signal' in t and 'at its top' in t for t in r['winStruct']), r['winStruct'])
    check('struct_window_signals', any('2 signals at its top' in t for t in r['winSigs']), r['winSigs'])
    check('struct_go', r['goStruct'] == 'tb.pkt.hdr' and r['goUnion'] == 'tb.un.raw', [r['goStruct'], r['goUnion']])
    check('struct_filter_by_name', r['filter'][0] == ['pkt'], r['filter'])
    p.context.close()


FILTERS = """T(); go('tb');
  const f = q => { type(m.sqEl, q); return m.sigList().all.map(r => r.name); };
  o.f = {}; for (const q of ['.*', '[0', '(', '\\\\', 'сиг', 'СИГ', 'camel', 'CAMEL', 'tb.clk', 'zzz', ' ', 'a b']) o.f[q] = f(q);
  type(m.sqEl, 'zzz'); o.none = (m.sEl.querySelector('.msx') || {}).textContent; type(m.sqEl, '');
  m.subEl.checked = true; m.subEl.dispatchEvent(new Event('change')); o.sub = {}; for (const q of ['u0.x', 'u1.clk', 'leaf.q0', 'nest.pk2', 'mem.[0]']) o.sub[q] = f(q);
  type(m.sqEl, ''); o.subAll = m.sigList().all.length; m.subEl.checked = false; m.subEl.dispatchEvent(new Event('change'));
  // the picked over a change of the filter: gone (a new list); Esc in the filter keeps them
  pick('clk', 'data'); type(m.sqEl, 'cl'); o.pickAfterFilter = [...m.ssel].map(r => r.name); type(m.sqEl, '');
  // the modules' filter
  const fm = q => { type(m.qEl, q); return [m.rows.map(([nd]) => nd.g.name), m.hits ? m.hits.length : null]; };
  o.m = {}; for (const q of ['.*', '(', 'K_TASK', 'onlysub.leaf', 'zzz', 'pkt']) o.m[q] = fm(q);
  type(m.qEl, 'zzz'); o.noMod = [m.rows.length, m.sigs.length, m.el.querySelector('button[data-a=sadd]').disabled]; type(m.qEl, '');
  go('tb.u0'); await run({ op: 'select', signal: 'tb.data' }); await run({ op: 'cursor', t: 50000 });
  window.__snap = () => { const v = WaveLens.views()[0]; return JSON.stringify([v.sel && v.sel.full, v.cursor, v.t0, v.span, [...v.hiddenRows], v.bms.length,
    v.ugroups.length, !!v.mods, v.sort, v.q || '', JSON.stringify(v.only)]); };
"""


def keys(C, tmp):
    """The filters; the keys typed in the list stay in the panel."""
    p = C.page(); C.open(p, tmp / 'edge.vcd')
    try:
        r = C.js(p, FILTERS)
    except Exception as e:
        check('keys_run', False, str(e)[:400]); p.context.close(); return
    f = r['f']
    check('filter_no_regex', f['.*'] == ['\\a*b'] and f['[0'] == [] and f['('] == [] and len(f['\\']) == 5 and r['none'] == 'no signal matches', f)
    check('filter_unicode_case', f['сиг'] == ['Ünï_сигнал'] and f['СИГ'] == ['Ünï_сигнал'] and f['camel'] == f['CAMEL'] == ['CamelCase', 'camelcase'], f)
    check('filter_module_before_dot', f['tb.clk'] == ['clk'] and r['sub']['u0.x'] == ['x'] and r['sub']['u1.clk'] == ['clk'] and r['sub']['leaf.q0'] == ['q0'] and
          r['sub']['nest.pk2'] == ['pk2'] and r['sub']['mem.[0]'] == ['[0]'] and r['subAll'] == 45, [f['tb.clk'], r['sub'], r['subAll']])
    check('filter_blank_is_all', len(f[' ']) == 19 and f['zzz'] == [], [len(f[' ']), f['zzz']])
    check('filter_change_drops_the_picked', r['pickAfterFilter'] == [], r['pickAfterFilter'])   # (as it is: said in the review's UX gaps)
    check('filter_modules', r['m']['.*'][1] == 0 and r['m']['K_TASK'][0] == ['tb', 'k_task'] and r['m']['onlysub.leaf'][0] == ['tb', 'onlysub', 'leaf'] and
          r['m']['pkt'][1] == 0 and r['noMod'] == [0, 0, True], [r['m'], r['noMod']])
    # the viewer's keys typed in the list do nothing on the waves
    p.locator('.wv-mods .msr[data-i="1"]').click(); s0 = p.evaluate('__snap()'); leak = []
    for k in ('h', 'd', 'm', 'b', 'Delete', 'i', 'ArrowRight', 's', 'x', 'c', 'n', 'Control+a'):
        p.keyboard.press(k)
        if p.evaluate('__snap()') != s0:
            leak.append(k); s0 = p.evaluate('__snap()')
    check('keys_none_leaks', not leak and p.evaluate("document.activeElement.className") == 'msl', leak)
    # a (Add), ctrl+Z in the list: the Add taken back
    p.keyboard.press('a'); wait(p, 200); n1 = p.evaluate(f"{V0}.ugroups.length"); p.keyboard.press('Control+z'); wait(p, 300)
    check('keys_add_undo_in_list', n1 == 1 and p.evaluate(f"{V0}.ugroups.length") == 0, [n1, p.evaluate(f"{V0}.ugroups.length")])
    # End in the list of signals: the last signal of the list, not another module of the tree with the picked gone (B-02)
    p.locator('.wv-mods .msr[data-i="1"]').click(); p.keyboard.press('End'); wait(p, 100)
    e = p.evaluate(f"(() => {{ const m = {V0}.mods; return [m.rows[m.fi][0].g.path, m.ssel.size, document.activeElement.className]; }})()")
    check('keys_end_in_list', e[0] == 'tb.u0' and e[1] >= 1, f'End in the list of tb.u0: the pane is of {e[0]}, {e[1]} picked, the focus on .{e[2]}')
    p.keyboard.press('Escape'); p.keyboard.press('Escape'); wait(p, 100)
    check('keys_esc_closes', p.evaluate(f"!{V0}.mods"))
    p.context.close()


def reload(C, tmp):
    """⟳ with the panel open; another dump opened over it; a compare."""
    p = C.page(); C.open(p, tmp / 'rel_a.vcd')
    C.js(p, """go('tb.last'); pick('l1'); type(m.sqEl, 'l'); type(m.qEl, 'la'); m.fi = at('tb.last'); m.render(true); window.__v1 = v; v.reloadAll();""")
    p.wait_for_function(f"{V0} !== window.__v1", timeout=int(30000 * SCALE)); wait(p, 500)
    r = p.evaluate(f"(() => {{ const m = {V0}.mods; return m ? [m.rows[m.fi][0].g.path, m.sq, m.q, m.sigs.map(r => r.name), document.querySelectorAll('.wv-mods').length] : null; }})()")
    check('reload_panel_open', r is not None and r[4] == 1 and r[1] == 'l', r)   # (B-21 of 11-28: open, the pane's filter kept)
    # … but the pane is of the first module again, its filter of the module left applied to it, and the tree's filter gone (B-03)
    check('reload_keeps_module', r is not None and r[0] == 'tb.last', f'the pane was of tb.last with the filter "l": after ⟳ it is of {r and r[0]} {r and r[3]}, filter "{r and r[1]}"')
    check('reload_keeps_tree_filter', r is not None and r[2] == 'la', f'the tree\'s filter "la" after ⟳: "{r and r[2]}"')
    # a compare picked and run: the tree, the pane and its pick as they were
    C.js(p, "type(m.sqEl, ''); type(m.qEl, ''); go('tb.mid'); pick('m1'); window.__m = m;")
    p.locator('input[type=file].cfile').first.set_input_files(str(tmp / 'rel_b.vcd')); wait(p, 500)
    r = C.js(p, """const c = await run({ op: 'compare', go: true }); await sl(300); o.cmp = typeof c === 'string' ? c : [c.compared, c.differ];
      o.same = m === window.__m; o.pane = [m.rows[m.fi][0].g.path, [...m.ssel].map(r => r.name), [...m.nodes.values()].map(n => n.g.path + ' ' + n.own)];""")
    check('compare_keeps_panel', r['same'] and r['pane'][:2] == ['tb.mid', ['m1']] and 'tb.gone 1' in r['pane'][2] and isinstance(r['cmp'], list), r)
    # another dump (a module renamed, one gone, signals added) opened over an open panel with a filter, a pick and Only: a panel of the new one
    C.js(p, "await run({ op: 'compare', clear: true }); go('tb.gone'); pick('g0'); await run({ op: 'only', modules: ['tb.gone', 'tb.mid'] }); type(m.sqEl, 'g'); window.__m = m;")
    p.evaluate("WaveLens.configure({ modulesOpen: true })")
    C.open(p, tmp / 'rel_b.vcd')
    r = C.js(p, """o.old = window.__m.el.isConnected; o.n = document.querySelectorAll('.wv-mods').length; o.tree = [...m.nodes.values()].map(n => n.g.path + ' ' + n.own);
      o.pane = [m.rows[m.fi][0].g.path, m.sq, m.ssel.size]; o.only = v.only;""")
    check('open_other_dump_new_panel', r['old'] is False and r['n'] == 1 and r['tree'] == ['tb 1', 'tb.first 1', 'tb.renamed 7', 'tb.last 2'] and
          r['pane'] == ['tb', '', 0] and r['only'] is None, r)
    p.context.close()


PICKED = """T();
  go('tb.u0'); pick('x', 'y'); await m.sigAct('sadd'); o.add = [pk(), T()]; await m.sigAct('sadd'); o.twice = [pk(), T()];
  // Only with your groups whole: Picked whole; a signal of a module Only leaves out added: in the view
  await run({ op: 'only', modules: ['tb.u1'] }); o.onlyWhole = vis(); go('tb.ifc'); pick('valid'); await m.sigAct('sadd'); o.addUnderOnly = vis(); T();
  await run({ op: 'only', clear: true });
  // undo of Only from the panel, of Hide from the pane
  go('tb.u1'); m.only([m.rows[m.fi][0]]); await sl(50); o.onlySet = v.only && v.only.modules; await v.undo(); await sl(100); o.onlyUndone = v.only;
  // Picked hidden (the names' Hide on the group), then Add: said to be at the top of the waves
  await run({ op: 'hide', signals: '@Picked' }); T(); go('tb.u1'); pick('x'); await m.sigAct('sadd');
  o.hidden = [vis().filter(x => x[0] === '@'), [...v.hiddenRows], T()]; await run({ op: 'show' });
  // Picked folded, then Add
  const g = () => v.ugRows().find(r => r.type === 'group'); v.collapsed.add(g().id); v.renderNamesNow(); go('tb.u1'); pick('clk'); await m.sigAct('sadd');
  o.folded = [v.collapsed.has(g().id), T()]; v.collapsed.delete(g().id);
  // Picked deleted, then Add: made again
  await run({ op: 'group', name: 'Picked', delete: true }); go('tb'); pick('clk'); await m.sigAct('sadd'); o.afterDelete = [pk(), T()];
  // a divider of yours named Picked
  await run({ op: 'group', name: 'Picked', delete: true }); await run({ op: 'group', name: 'Picked', divider: true }); T(); go('tb'); pick('clk'); await m.sigAct('sadd');
  o.divider = [pk(), T()]; await run({ op: 'group', name: 'Picked', delete: true });
  // a copy (Duplicate) of a signal: not a row of the pane; the signal added and hidden by its own name
  o.dup = await run({ op: 'duplicate', signals: 'tb.data', radix: 'dec' }); go('tb'); o.paneDup = m.sigs.filter(r => /#/.test(r.full)).length;
  pick('data'); await m.sigAct('sadd'); o.addDup = pk(); await m.sigAct('shide'); o.hideDup = [...v.hiddenRows]; await run({ op: 'show' });
  // a hidden module's signals in the pane: marked, Add takes them into Picked in the view
  await reset(); await run({ op: 'hide', signals: 'tb.u1' }); go('tb.u1'); o.hidMarks = [...m.sEl.querySelectorAll('.msr')].map(e => e.classList.contains('hid'));
  pick('x'); await m.sigAct('sadd'); o.addFromHidden = vis().filter(x => x[0] === '@'); await reset();
"""


def picked(C, tmp):
    """Add to waves and the group Picked with the rest of the viewer."""
    p = C.page(); C.open(p, tmp / 'edge.vcd')
    try:
        r = C.js(p, PICKED)
    except Exception as e:
        check('picked_run', False, str(e)[:400]); p.context.close(); return
    check('picked_add_twice', r['add'][0] == [['Picked', ['tb.u0.x', 'tb.u0.y']]] and r['twice'][0] == r['add'][0], [r['add'], r['twice']])
    check('picked_whole_under_only', r['onlyWhole'][:3] == ['@Picked', '@tb.u0.x', '@tb.u0.y'] and '@tb.ifc.valid' in r['addUnderOnly'], [r['onlyWhole'], r['addUnderOnly']])
    check('only_undo', r['onlySet'] == ['tb.u1'] and r['onlyUndone'] is None, [r['onlySet'], r['onlyUndone']])
    # the group is hidden: nothing of it in the view, and the toast says "at the top of the waves" (B-08)
    check('picked_hidden_group_said', r['hidden'][0] != [] or not any('at the top of the waves' in t for t in r['hidden'][2]), r['hidden'])
    check('picked_folded_group_opened', r['folded'][0] is False, f"Picked stays folded after Add, said {r['folded'][1]}")
    check('picked_made_again', r['afterDelete'][0] == [['Picked', ['tb.clk']]], r['afterDelete'])
    # a divider named Picked: the Add is refused with the command's words, nothing about the name (B-11)
    check('picked_divider_said', r['divider'][0] != [['Picked', []]] or any('Picked' in t for t in r['divider'][1]), r['divider'])
    check('picked_duplicate', r['paneDup'] == 0 and r['addDup'] == [['Picked', ['tb.data']]] and r['hideDup'] == ['tb.data'], [r['paneDup'], r['addDup'], r['hideDup']])
    check('picked_from_hidden_module', all(r['hidMarks']) and r['addFromHidden'] == ['@Picked', '@tb.u1.x'], [r['hidMarks'], r['addFromHidden']])
    # a dump of the same name opened again without two of Picked's signals: the group keeps their names, Add counts them (B-10)
    a = tmp / 'same' / 'one'; b = tmp / 'same' / 'two'; a.mkdir(parents=True); b.mkdir(parents=True)
    (a / 'run.vcd').write_text(rel_vcd()); (b / 'run.vcd').write_text(rel_vcd(mid='renamed', more=3, gone=False))
    C.open(p, a / 'run.vcd'); C.js(p, "await run({ op: 'group', name: 'Picked', add: ['tb.mid.m1', 'tb.gone.g0'] }); await sl(600);")
    C.open(p, b / 'run.vcd')
    r = C.js(p, """T(); o.kept = pk(); go('tb.last'); pick('l0'); await m.sigAct('sadd'); o.said = T(); o.rows = vis().filter(x => x[0] === '@'); await reset();""")
    if r['kept'] == [['Picked', ['tb.mid.m1', 'tb.gone.g0']]]:
        check('picked_gone_signals_counted', any('Picked: 1 signal' in t for t in r['said']), f"one signal of Picked is on the waves {r['rows']}, said {r['said']}")
    else:
        check('picked_kept_by_name', r['kept'] == [], r['kept'])   # the group not kept for a dump of that name: nothing to count
    p.context.close()


SCALE_JS = """T(); const tm = async (f, n = 1) => { const t = performance.now(); for (let i = 0; i < n; i++) await f(); return Math.round((performance.now() - t) / n * 10) / 10; };
  const big = BIGPATH, f1 = F1, f2 = F2; o.t = {}; o.rows = M.rows.length;
  v.modules(false); o.t['open the panel'] = await tm(() => { v.modules(true); }); const mm = v.mods; o.nodes = mm.nodes.size; o.drawn = mm.rows.length;
  o.t['the tree drawn again'] = await tm(() => mm.render(true), 3);
  mm.fi = mm.rows.findIndex(([nd]) => nd.g.path === big); mm.render(true);
  o.said = [mm.sigs.length, mm.el.querySelector('.msn').textContent, (mm.sEl.querySelector('.msx') || {}).textContent || ''];
  o.t['a key in the signals filter'] = await tm(() => type(mm.sqEl, f1)); o.t['a second key'] = await tm(() => type(mm.sqEl, f1 + '1')); type(mm.sqEl, '');
  o.t['a key in the modules filter'] = await tm(() => type(mm.qEl, f2)); o.t['the modules filter cleared'] = await tm(() => type(mm.qEl, ''));
  mm.fi = mm.rows.findIndex(([nd]) => nd.g.path === big); mm.render(true);
  mm.pickSig(0); o.t['shift+click a run'] = await tm(() => mm.pickSig(mm.sigs.length - 1, { shiftKey: true })); o.picked = mm.ssel.size;
  o.t[`Add ${o.picked}`] = await tm(() => mm.sigAct('sadd')); o.group = v.ugroups.map(g => g.signals.length); await sl(200);
  o.t[`Hide ${o.picked}`] = await tm(() => mm.sigAct('shide')); o.t[`Show ${o.picked}`] = await tm(() => mm.sigAct('sshow')); T();
  mm.fi = 0; mm.render(true); o.t['submodules at the root'] = await tm(() => { mm.subEl.checked = true; mm.subEl.dispatchEvent(new Event('change')); });
  o.subSaid = mm.el.querySelector('.msn').textContent; o.t['a key in the filter, submodules at the root'] = await tm(() => type(mm.sqEl, f1)); type(mm.sqEl, '');
  mm.subEl.checked = false; mm.subEl.dispatchEvent(new Event('change'));
  mm.subtree(mm.roots[0], true); o.allOpen = mm.rows.length;
  o.t['a pointermove of the box (render)'] = await tm(() => { mm.pv = [0, (mm.pv ? mm.pv[1] : 0) + 1]; mm.render(); }, 10); mm.pv = null; mm.render();
  o.t['↓ in the tree'] = await tm(() => mm.focusRow(mm.fi + 1), 5);
  // every way to pick in the list: ctrl+A, shift+End … none takes more than the SIG_SHOWN drawn
  o.pickAll = mm.sigs.length;
"""


def budget(C, tmp):
    """A dump cut by dumpBudget: the panel says how many signals were not read (B-13)."""
    p = C.page(); C.open(p, tmp / 'edge.vcd', cfg={'dumpBudget': 60})
    r = C.js(p, """o.omitted = Object.values((M.src.meta && M.src.meta.omitted && M.src.meta.omitted.paths) || {}).reduce((t, l) => t + l.length, 0);
      o.said = (m.el.querySelector('.ms .mom') || {}).textContent || '';""")
    check('budget_omitted_said', r['omitted'] > 0 and r['said'] == f"{r['omitted']} signal{'' if r['omitted'] == 1 else 's'} not read (dumpBudget)", r)
    # signals a page's config left out ("show": false: vcd2wavedrom.py's why "config") are not said to be past dumpBudget
    r = C.js(p, """M.src.meta.omitted.why = 'config'; m.render(true); o.said = (m.el.querySelector('.ms .mom') || {}).textContent || '';""")
    check('config_omitted_said', r['said'].endswith('left out by the config') and 'dumpBudget' not in r['said'], r)
    p.context.close()


FLAT = """$timescale 1ns $end
$var wire 1 ! clk $end
$var wire 4 " cnt [3:0] $end
$var wire 1 # done $end
$enddefinitions $end
#0
0!
b0 "
0#
#5
1!
b1 "
#10
0!
1#
"""


def top(C, tmp):
    """B-09: a dump with no scope has a panel, its signals in "(top)"; Only refuses it, a click goes to its first signal."""
    (tmp / 'flat.vcd').write_text(FLAT)
    p = C.page(); C.open(p, tmp / 'flat.vcd')
    r = C.js(p, """o.tree = m.rows.map(([nd]) => nd.g.name + ' ' + nd.own); o.pane = go('');
      o.ct = m.rowsEl.querySelector('.mn .ct').textContent; T(); m.toggle(m.rows[0][0]); o.only = v.only; o.said = T();
      m.only([m.rows[0][0]]); o.only2 = v.only; v.select(null); v.goScope(m.rows[0][0].g); o.sel = v.sel && v.sel.full;
      pick('done'); await m.sigAct('shide'); o.hidden = [...v.hiddenRows]; o.tree2 = m.rows.length;
      v.select(v.M.rows.find(r => r.full === 'cnt')); m.fi = 99; m.locate(); o.loc = m.rows[m.fi][0].g.name;""")
    check('top_flat_dump_panel', r['tree'] == ['(top) 3'] and r['pane'] == ['clk', 'cnt', 'done'] and r['ct'] == '3', r)
    check('top_only_refused_said', r['only'] is None and r['only2'] is None and any('(top)' in t and 'Only keeps modules' in t for t in r['said']), r)
    check('top_go_first_signal', r['sel'] == 'clk', r)
    check('top_hide_one', r['hidden'] == ['done'] and r['tree2'] == 1, r)
    check('top_locate', r['loc'] == '(top)', r)
    p.context.close()



def mouse(C, tmp):
    """T-02, T-04: the pane by the mouse and the keys as a user works it (no private field set): a click, ctrl+click, shift+click on
    its rows, a double click, the four buttons, its keys, the tree's ↓ moving it; Add with a group of yours above (Picked to the
    top), the rows marked hidden, a lazy signal's mark going once it is read, the submodules box over ⟳."""
    p = C.page(); C.open(p, tmp / 'edge.vcd')
    C.js(p, "await run({ op: 'group', name: 'Mine', signals: ['tb.clk'] }); window.__win = null; v.openWindow = (...a) => { window.__win = a.map(x => [].concat(x || []).map(r => r.full || r)); };")
    M_ = '.wv-mods'
    row = lambda n: p.locator(f'{M_} .msr').filter(has=p.locator('.nm', has_text=n)).first
    tb = p.locator(f'{M_} .mn[title^="tb.u0:"]').first   # the tree's row of tb.u0
    tb.click(); wait(p, 150)
    st = lambda: p.evaluate(f"""(() => {{ const m = {V0}.mods; return {{ mod: m.el.querySelector('.msm').textContent, picked: [...m.el.querySelectorAll('.msr.on .nm')].map(e => e.textContent),
      hid: [...m.el.querySelectorAll('.msr.hid .nm')].map(e => e.textContent), n: m.el.querySelector('.msn').textContent,
      sel: {V0}.sel && {V0}.sel.full, dis: [...m.el.querySelectorAll('.msb button')].map(b => b.disabled) }}; }})()""")
    a = st()
    check('mouse_tree_click_pane', a['mod'] == 'tb.u0' and a['picked'] == [] and all(a['dis']), a)
    row('x').click(); b = st()
    row('clk').click(modifiers=['Control']); c = st()
    row('z').click(modifiers=['Shift']); d = st()
    check('mouse_click_ctrl_shift', b['picked'] == ['x'] and c['picked'] == ['x', 'clk'] and d['picked'] == ['clk', 'z'] and d['n'] == '2 picked'
          and not any(d['dis']), [b, c, d])
    p.locator(f'{M_} button[data-a=sadd]').click(); wait(p, 200)
    r = C.js(p, "o.top = v.allRows().filter(r => r.type === 'group' && r.user).map(r => r.name); o.pk = pk();")
    check('mouse_add_button_picked_on_top', r['top'][:2] == ['Picked', 'Mine'] and ['Picked', ['tb.u0.clk', 'tb.u0.z']] in r['pk'], r)
    p.locator(f'{M_} button[data-a=shide]').click(); wait(p, 200); e = st()
    check('mouse_hide_button_rows_marked', e['hid'] == ['clk', 'z'], e)
    p.locator(f'{M_} button[data-a=sshow]').click(); wait(p, 200); f = st()
    check('mouse_show_button', f['hid'] == [], f)
    p.locator(f'{M_} button[data-a=swin]').click(); wait(p, 200)
    w = p.evaluate('window.__win')
    check('mouse_window_button_picked', w is not None and w[0] == ['tb.u0.clk', 'tb.u0.z'], w)
    row('y').dblclick(); wait(p, 200); g = st()
    check('mouse_double_click_goes', g['sel'] == 'tb.u0.y', g)
    row('x').click(); p.keyboard.press('ArrowDown'); h1 = st(); p.keyboard.press('End'); h2 = st(); p.keyboard.press('Home'); h3 = st()
    p.keyboard.press('Shift+ArrowDown'); h4 = st()
    check('mouse_list_keys', [h1['picked'], h2['picked'], h3['picked'], h4['picked']] == [['y'], ['z'], ['x'], ['x', 'y']], [h1, h2, h3, h4])
    tb.click(); wait(p, 100); p.keyboard.press('ArrowDown'); wait(p, 100); k = st()
    check('mouse_tree_down_moves_pane', k['mod'] != 'tb.u0' and k['mod'].startswith('tb'), k)
    # the submodules box and the order kept over ⟳ (T-04: view.js's restore of the pane)
    tb.click(); p.locator(f'{M_} .msub').check(); wait(p, 100)
    p.evaluate(f"() => {{ window.__v1 = {V0}; {V0}.reloadAll(); }}")
    p.wait_for_function(f'{V0} !== window.__v1 && {V0}.mods', timeout=int(60000 * SCALE)); wait(p, 300)
    k2 = p.evaluate(f"[{V0}.mods.sub, {V0}.mods.el.querySelector('.msub').checked, {V0}.mods.el.querySelector('.msm').textContent]")
    check('mouse_submodules_kept_over_reload', k2 == [True, True, 'tb.u0'], k2)
    p.context.close()
    # lazy: a signal not read yet is marked; read, the mark goes (the render key counts the lazy rows: T-04)
    p = C.page(); C.open(p, tmp / 'edge.vcd', lazy=True)
    r = C.js(p, """go('tb.u0'); o.lz0 = m.el.querySelectorAll('.msr.lz').length;
      const rows = M.rows.filter(r => r.lazy && r.anc.includes(v.scopeOf('tb.u0').id)); await v.exactRows(rows, M.t0, M.t1, 'a test');
      v.renderNamesNow(); await sl(100); o.lz1 = m.el.querySelectorAll('.msr.lz').length; o.n = rows.length;""")
    check('mouse_lazy_mark_goes_once_read', r['lz0'] > 0 and r['lz1'] == 0, r)
    p.context.close()


def scale(C, tmp, times, big):
    """One scope of 6000 signals (and --big: 100 000 signals in 2041 scopes): the pane draws 500, the timings."""
    jobs = [('flat6000', flat_vcd(), 'top.flat', 's', 'f', False), ('flat6000', None, 'top.flat', 's', 'f', True)]
    if big:
        jobs += [('big100k', big_vcd(), 'top.blk07.u07', 's', 'u', False), ('big100k', None, 'top.blk07.u07', 's', 'u', True)]
    for name, text, path, f1, f2, lazy in jobs:
        f = tmp / (name + '.vcd')
        if text:
            f.write_text(text)
        p = C.page(); C.open(p, f, lazy=lazy, piece=1 << 20)
        try:
            r = C.js(p, SCALE_JS.replace('BIGPATH', json.dumps(path)).replace('F1', json.dumps(f1)).replace('F2', json.dumps(f2)))
        except Exception as e:
            check(f'scale_run_{name}_{"lazy" if lazy else "whole"}', False, str(e)[:400]); p.context.close(); continue
        tag = f'{name}_{"lazy" if lazy else "whole"}'
        if name == 'flat6000':
            check(f'scale_500_drawn_{tag}', r['said'] == [500, '6000 signals', '5500 more: the filter narrows them'] and r['picked'] == 500 and r['group'] == [500] and
                  r['subSaid'] == '6001 signals', [r['said'], r['picked'], r['group'], r['subSaid']])
        else:
            check(f'scale_tree_{tag}', r['nodes'] == 2041 and r['said'][:2] == [50, '50 signals'] and r['subSaid'] == '100001 signals', [r['nodes'], r['said'], r['subSaid']])
        if times:
            print(f'  {tag}: {r["rows"]} rows, {r["nodes"]} modules, {r["drawn"]} tree rows drawn at first, {r["allOpen"]} all open (ms, script only, no layout):')
            for k, x in r['t'].items():
                print(f'    {x:8.1f}  {k}')
        p.context.close()
        if lazy and f.stat().st_size > (1 << 20):
            f.unlink()


def main():
    args = sys.argv[1:]
    only = set(args[args.index('--only') + 1].split(',')) if '--only' in args else None
    t0 = time.time()
    tmp = pathlib.Path(tempfile.mkdtemp(prefix='wavelens-pane-'))
    (tmp / 'edge.vcd').write_text(edge_vcd())
    (tmp / 'rel_a.vcd').write_text(rel_vcd()); (tmp / 'rel_b.vcd').write_text(rel_vcd(mid='renamed', more=3, gone=False))
    groups = {'modes': lambda C: modes(C, tmp), 'names': lambda C: names(C, tmp), 'struct': lambda C: struct(C, tmp), 'keys': lambda C: keys(C, tmp),
              'reload': lambda C: reload(C, tmp), 'picked': lambda C: picked(C, tmp), 'budget': lambda C: budget(C, tmp), 'top': lambda C: top(C, tmp), 'mouse': lambda C: mouse(C, tmp),
              'scale': lambda C: scale(C, tmp, '--times' in args, '--big' in args)}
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
        else:
            res['ok'] += 1; print('ok page_errors')
        browser.close()
    if '--keep' in args:
        print('kept', tmp)
    else:
        shutil.rmtree(tmp, ignore_errors=True)
    print(' · '.join(f'{k} {n}' for k, n in res.items()) + f' · {time.time() - t0:.0f} s')
    return 1 if res['FAIL'] or res['XPASS'] else 0


if __name__ == '__main__':
    sys.exit(main())
