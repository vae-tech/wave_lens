#!/usr/bin/env python3
"""The waves in a window of their own (wavelens/src/detach.js) and an FST read in the page (wavelens/src/big.js bigFst,
wavelens/fst.wasm.js): the checks of the review of 2026-11-28 (docs/reviews/review-2026-11-28-global).

  PYTHONDONTWRITEBYTECODE=1 python3 tests/review_1128_window.py [--only a,b] [--keep]

Standalone (playwright, chromium headless; wavelens/viewer.html from file://, the dumps made in a temporary directory; the FST
checks need the sva CLI: $BUILD/sva-target/release/sva, out/…, or bin/linux-x86_64/sva, else they are skipped). Each check prints
  ok name                      as it should be
  XFAIL name (ID): observed    a bug the review found, still there (expected to fail: take the id out of KNOWN when it is fixed)
  XPASS name (ID)              a known bug that no longer shows: fixed? (exit 1: the list here is to be updated)
  FAIL name: observed          broken, and not a known bug (exit 1)
SMOKE_TIME_SCALE (as tests/smoke.py) stretches the waits on a slow machine."""
import os, pathlib, random, shutil, subprocess, sys, tempfile, time

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
SCALE = float(os.environ.get('SMOKE_TIME_SCALE', '1') or 1)
KNOWN = {   # check -> the review's id of the bug it meets (all fixed on review-1128-fixes; a new one here until it is)
}
INP = 'input[type=file][accept=".vcd,.fst,.json"]'
V0 = 'WaveLens.views()[0]'
GET = '(v => [Math.round(v.t0), Math.round(v.span)])'
res = {'ok': 0, 'XFAIL': 0, 'XPASS': 0, 'FAIL': 0, 'skip': 0}


def check(name, good, seen=''):
    """good: the behaviour that should be; a known bug's check is expected not to hold."""
    known = KNOWN.get(name)
    kind = ('XPASS' if known else 'ok') if good else ('XFAIL' if known else 'FAIL')
    res[kind] += 1
    print(f'{kind} {name}' + (f' ({known})' if known else '') + (f': {seen}' if seen and kind != 'ok' else ''), flush=True)


def skip(name, why):
    res['skip'] += 1
    print(f'skip {name}: {why}', flush=True)


def wait(page, ms):
    page.wait_for_timeout(int(ms * SCALE))


def sva_cli():
    build = pathlib.Path(os.environ.get('BUILD') or ROOT / 'out')
    for p in (build / 'sva-target/release/sva', ROOT / 'out/sva-target/release/sva', ROOT / 'bin/linux-x86_64/sva'):
        if p.exists() and sys.platform.startswith('linux'):
            return p
    return None


def big_vcd(seed, steps, sigs=60):
    """A dump of a few modules: tb.clk and tb.mN.sK, 12 of them changed at each time."""
    rnd = random.Random(seed)
    out, codes = ['$timescale 1ns $end', '$scope module tb $end', '$var wire 1 ! clk $end'], []
    for m in range(4):
        out.append(f'$scope module m{m} $end')
        for k in range(sigs // 4):
            c = chr(34 + len(codes)); codes.append(c)
            out.append(f'$var wire 16 {c} s{k} [15:0] $end')
        out.append('$upscope $end')
    out += ['$upscope $end', '$enddefinitions $end', '#0', '$dumpvars', '0!'] + [f'b0 {c}' for c in codes] + ['$end']
    for t in range(1, steps):
        out.append(f'#{t * 5}'); out.append(f'{t % 2}!')
        out += [f'b{rnd.getrandbits(16):b} {c}' for c in rnd.sample(codes, 12)]
    return '\n'.join(out) + '\n'


SMALL = ('$timescale 1ns $end $scope module o $end $var wire 1 ! a $end $var wire 8 " d [7:0] $end $var wire 1 # e $end $upscope $end '
         '$enddefinitions $end #0 0! b0 " 0# ' + ' '.join(f'#{10 * k} {k % 2}! b{k % 256:b} " {(k // 3) % 2}#' for k in range(1, 400)) + ' #4000\n')


class T:
    def __init__(self, browser, tmp):
        self.b, self.tmp = browser, tmp
        self.ctx = browser.new_context(viewport={'width': 1360, 'height': 900}, accept_downloads=True)
        self.ctx.set_offline(True)   # the pages are self-contained (a font asked of the network is not waited for)
        self.errs = []

    def viewer(self, lazy=0, piece=3000, clear=True):
        """wavelens/viewer.html in a new page; lazy: the setting lazyOpen (0: every VCD read as it is needed)."""
        page = self.ctx.new_page()
        page.on('pageerror', lambda e: self.errs.append(str(e)))
        page.goto((ROOT / 'wavelens/viewer.html').as_uri()); page.wait_for_load_state('load')
        page.wait_for_function('window.WaveLens && WaveLens.views().length')
        if clear:
            page.evaluate('localStorage.clear()')
        page.evaluate(f"WaveLens.configure({{ lazyOpen: {('false' if lazy is False else lazy)}, modulesOpen: false }}); WaveLens.internal.BIG.piece = {piece}")
        return page

    def open(self, page, path, cond=None):
        name = pathlib.Path(path).name
        page.locator(INP).first.set_input_files(str(path))
        page.wait_for_function(cond or f"{V0}.opts.title === '{name}'", timeout=int(60000 * SCALE))

    def window(self, page, expr, cond=f'window.WaveLens && WaveLens.views().length && {V0}.M.rows.length > 1', must=True):
        """The window `expr` (an openWindow call of the page) opens, when `cond` holds in it (must False: or after 4 s)."""
        with self.ctx.expect_page() as pi:
            page.evaluate(f'({expr}, 0)')
        w = pi.value
        try:
            w.wait_for_function(cond, timeout=int((30000 if must else 4000) * SCALE))
        except Exception:
            if must:
                raise
        wait(w, 400)
        return w


def small_file(t, name='small.vcd'):
    p = t.tmp / name
    if not p.exists():
        p.write_text(SMALL)
    return p


# ---------------------------------------------------------------- the window: what works
def follow(t):
    """Both ways, the cursor with its field, Follow off; the pop-up blocked: said."""
    page = t.viewer(lazy=False); t.open(page, small_file(t))
    w = t.window(page, f'{V0}.openWindow()')
    page.evaluate(f'({V0}.zoomTo(1000000, 1500000), {V0}.setCursor(1200000), 0)'); wait(page, 400)
    a, b = page.evaluate(f'[{GET}({V0}), {V0}.cursor]'), w.evaluate(f'[{GET}({V0}), {V0}.cursor]')
    field = [page.evaluate(f'{V0}.ctEl.value'), w.evaluate(f'{V0}.ctEl.value')]
    check('follow_opener_to_window', a == b and a[0] == [1000000, 500000] and field[0] == field[1], f'{a} {b} cursor fields {field}')
    w.evaluate(f'({V0}.zoomTo(2000000, 2400000), 0)'); wait(page, 400)
    check('follow_window_to_opener', page.evaluate(f'{GET}({V0})') == [2000000, 400000], page.evaluate(f'{GET}({V0})'))
    w.locator('.wl-follow').uncheck(); wait(w, 200)
    page.evaluate(f'({V0}.zoomTo(0, 1000000), 0)'); wait(page, 400)
    check('follow_off', w.evaluate(f'{GET}({V0})') == [2000000, 400000], w.evaluate(f'{GET}({V0})'))
    w.close()
    said = page.evaluate(f"""(() => {{ const o = window.open; window.open = () => null; const r = {V0}.openWindow(); window.open = o;
      return [r, {V0}.root.querySelector('.bar .toast').textContent]; }})()""")
    check('popup_blocked_said', said[0] is None and 'blocked' in said[1], said)
    page.close()


def echo(t):
    """A move at every frame in the opener (a drag): the two end at the same place and no message chases another after; two
    moves before the echo of the first is back: the same (B-22: the two echo each other's places for ever)."""
    page = t.viewer(lazy=False); t.open(page, small_file(t))
    w = t.window(page, f'{V0}.openWindow()')
    count = "window.__n = 0; addEventListener('message', e => { if (e.data && e.data.wavelens === 'follow') window.__n++; })"
    page.evaluate(count); w.evaluate(count)
    page.evaluate(f"""new Promise(done => {{ const v = {V0}; let k = 0; const step = () => {{ v.zoomTo(100000 * k, 100000 * k + 500000);
      if (++k < 25) requestAnimationFrame(step); else done(); }}; requestAnimationFrame(step); }})""")
    wait(page, 1200)
    n0 = [page.evaluate('window.__n'), w.evaluate('window.__n')]; wait(page, 800)
    n1 = [page.evaluate('window.__n'), w.evaluate('window.__n')]
    a, b = page.evaluate(f'{GET}({V0})'), w.evaluate(f'{GET}({V0})')
    check('follow_no_echo_loop', n0 == n1 and a == b == [2400000, 500000], f'opener {a} window {b}; messages got {n0} then {n1}')
    # two moves before the first one's echo is back (two wheel events of one frame, a slow window): they settle too
    page.evaluate(f'({V0}.zoomTo(100000, 600000), {V0}.zoomTo(300000, 800000), 0)')
    wait(page, 1200)
    n0 = [page.evaluate('window.__n'), w.evaluate('window.__n')]; wait(page, 800)
    n1 = [page.evaluate('window.__n'), w.evaluate('window.__n')]
    a, b = page.evaluate(f'{GET}({V0})'), w.evaluate(f'{GET}({V0})')
    check('follow_two_moves_settle', n0 == n1 and a == b == [300000, 500000],
          f'two moves in one task in the opener, 1.2 s later: opener {a} window {b}; messages got {n0}, 0.8 s after {n1}')
    w.close(); page.close()


def two_windows(t):
    """Two windows of one view: Follow unticked in one leaves the other following (B-23: the view has one winPeer)."""
    page = t.viewer(lazy=False); t.open(page, small_file(t))
    w1 = t.window(page, f'{V0}.openWindow()'); w2 = t.window(page, f'{V0}.openWindow()')
    page.evaluate(f'({V0}.zoomTo(100000, 400000), 0)'); wait(page, 400)
    both = [w1.evaluate(f'{GET}({V0})'), w2.evaluate(f'{GET}({V0})')]
    check('two_windows_follow', both == [[100000, 300000]] * 2, both)
    w1.locator('.wl-follow').uncheck(); wait(w1, 300)
    page.evaluate(f'({V0}.zoomTo(3000000, 3300000), 0)'); wait(page, 400)
    a = w2.evaluate(f'{GET}({V0})')
    w2.evaluate(f'({V0}.zoomTo(2000000, 2200000), 0)'); wait(page, 400)
    b = page.evaluate(f'{GET}({V0})')
    check('two_windows', a == [3000000, 300000] and b == [2000000, 200000] and w1.evaluate(f'{GET}({V0})') == [100000, 300000],
          f'Follow unticked in window 1: window 2 (ticked) after the opener went to [3000000, 300000]: {a}; the opener after window 2 went to [2000000, 200000]: {b}')
    w1.close(); w2.close(); page.close()


def reload(t):
    """The opener's dump read again (⟳, R: a new viewer on the element): the window goes on following (B-24)."""
    page = t.viewer(lazy=False); t.open(page, small_file(t))
    w = t.window(page, f'{V0}.openWindow()')
    page.evaluate(f"(async () => {{ const v = {V0}; window.__old = v; await v.openDump(v.opts.dumpSrc.file, null, true); }})()")
    page.wait_for_function(f'{V0} !== window.__old'); wait(page, 300)
    page.evaluate(f'({V0}.zoomTo(1000000, 1500000), 0)'); wait(page, 400)
    a = w.evaluate(f'{GET}({V0})')
    w.evaluate(f'({V0}.zoomTo(2000000, 2400000), 0)'); wait(page, 400)
    b = page.evaluate(f'{GET}({V0})')
    box = w.locator('.wl-follow').is_checked()
    check('follow_after_reload', a == [1000000, 500000] and b == [2000000, 400000],
          f'after the opener read its dump again, Follow ticked ({box}): the window {a} (opener at [1000000, 500000]), the opener {b} (window at [2000000, 400000])')
    w.close(); page.close()


def storage(t):
    """viewer.html: a window of two signals leaves the opener's view (and what it keeps) as it was (B-27)."""
    page = t.viewer(lazy=False); t.open(page, small_file(t))
    look = "(v => [v.ugroups.map(g => g.name), v.hiddenRows.size])"
    before = page.evaluate(f'{look}({V0})')
    w = t.window(page, f"(v => v.openWindow(v.M.rows.filter(r => r.type === 'sig').slice(0, 2)))({V0})", cond=f'window.WaveLens && WaveLens.views().length && {V0}.ugroups.length > 0')
    w.evaluate(f"(async () => {{ const v = {V0}; await v.run([{{ op: 'hide', signals: [v.M.rows.filter(r => r.type === 'sig')[2].full] }}]); }})()"); wait(page, 600)
    same = page.evaluate(f'{V0}.storeId') == w.evaluate(f'{V0}.storeId')
    after = page.evaluate(f'{look}({V0})')
    check('window_own_storage', after == before, f'the opener before {before}, after a window of two signals hid a row of its own {after}; one storage key for both: {same}')
    w.close(); page.close()


def settings(t):
    """A viewer's own settings (its element's data-*, its opts) in its window (B-28)."""
    page = t.viewer(lazy=False)
    page.evaluate("""(() => { const el = document.createElement('div'); el.id = 'own'; document.body.append(el);
      window.__v = new WaveLens.WaveView(el, { signal: [{ name: 'clk', wave: 'p.......' }, { name: 'd', wave: 'x.3.4.x.', data: ['a', 'b'] }] }, { rowHeight: 41, radix: 'bin' }); })()""")
    w = t.window(page, 'window.__v.openWindow()', cond='window.WaveLens && WaveLens.views().length > 0')
    a, b = page.evaluate('[window.__v.S.rowHeight, window.__v.S.radix]'), w.evaluate(f'[{V0}.S.rowHeight, {V0}.S.radix]')
    check('window_settings', a == b, f'the viewer\'s rowHeight, radix {a}, its window\'s {b}')
    w.close(); page.close()


def save_page(t):
    """A page of mkhtml.py (all in itself): its window has the same rows; Save page in the window gives a page with the waves,
    or is not offered (B-26)."""
    wj = t.tmp / 'w.json'
    wj.write_text('{"signal": [{"name": "clk", "wave": "p......."}, {"name": "dat", "wave": "x.3.4.x.", "data": ["a", "b"]}, {"name": "vld", "wave": "0.1.0.1."}]}')
    out = t.tmp / 'page.html'
    r = subprocess.run([sys.executable, '-I', str(ROOT / 'tools/mkhtml.py'), f'w={wj}', '--out', str(out)], capture_output=True, text=True)
    if r.returncode or not out.exists():
        skip('window_of_built_page', 'mkhtml.py: ' + r.stderr.strip()[-120:]); return
    page = t.ctx.new_page(); page.goto(out.as_uri()); page.wait_for_function('window.WaveLens && WaveLens.views().length')
    w = t.window(page, f'{V0}.openWindow()', cond='window.WaveLens && WaveLens.views().length > 0')
    rows = [page.evaluate(f"{V0}.M.rows.map(r => r.name)"), w.evaluate(f"{V0}.M.rows.map(r => r.name)")]
    check('window_of_built_page', rows[0] == rows[1] and len(rows[0]) == 3, rows)
    x = w.evaluate("""(() => { const b = document.querySelector('.bar [data-act=spage]');
      try { return [!!b && !b.hidden, WaveLens.pageText()]; } catch (e) { return [!!b && !b.hidden, null, e.message]; } })()""")
    if x[1] is None:
        check('window_save_page', not x[0], f'Save page offered in the window: {x[0]}, and refused: {x[2]}')
    else:   # the page it saves, opened: the waves are in it
        saved = t.tmp / 'saved.html'; saved.write_text(x[1], encoding='utf-8')
        p2 = t.ctx.new_page(); p2.goto(saved.as_uri()); wait(p2, 1500)
        n = p2.evaluate("window.WaveLens ? WaveLens.views().length : -1")
        check('window_save_page', n > 0, f'Save page offered in the window: {x[0]}; the page it saves ({len(x[1])} bytes), opened: {n} viewers, its text {p2.evaluate("document.body.innerText.trim().slice(0, 40)")!r}')
        p2.close()
    w.close(); page.close()


# ---------------------------------------------------------------- a large VCD read as it is needed, its window
ROW = "(v => { const r = v.M.rows.find(x => x.full === 'tb.m3.s14'); return r && !r.lazy ? [r.tr.length, r.tr[r.tr.length - 1].t] : null; })"


def walk_window(t):
    """The window asked while the opener still walks the file: its signal has the changes the opener's has (B-02: the notes of
    the pieces walked so far are taken as the whole walk)."""
    f = t.tmp / 'walk.vcd'; f.write_text(big_vcd(3, 4000))
    page = t.viewer(lazy=0, piece=2000)
    t.open(page, f, cond=f'{V0}.root.wlBig && {V0}.lazy')
    at = page.evaluate(f'(B => [B.pieces.length, B.ms == null])({V0}.root.wlBig)')
    w = t.window(page, f"(v => v.openWindow(v.M.rows.filter(r => r.full === 'tb.m3.s14')))({V0})", cond=f"window.WaveLens && WaveLens.views().length && !!{ROW}({V0})")
    page.wait_for_function(f'{V0}.root.wlBig.ms != null', timeout=int(120000 * SCALE))
    page.evaluate(f"(async () => {{ const v = {V0}; await v.need([v.M.rows.find(x => x.full === 'tb.m3.s14')]); }})()")
    page.wait_for_function(f'!!{ROW}({V0})'); wait(w, 800)
    a, b = page.evaluate(f'{ROW}({V0})'), w.evaluate(f'{ROW}({V0})')
    wb = w.evaluate(f'(B => [B.pieces.length, B.ms])({V0}.root.wlBig)')
    if not at[1]:
        skip('walk_window', 'the walk had ended before the window was asked'); w.close(); page.close(); return
    check('walk_window', a == b, f'asked with {at[0]} pieces walked: tb.m3.s14 [changes, the last at] in the opener {a}, in the window {b} (its pieces, ms {wb}), nothing said')
    w.close()
    # the walk done: the window takes its notes (no second walk) and reads the same
    n = page.evaluate(f'{V0}.root.wlBig.pieces.length')
    w = t.window(page, f"(v => v.openWindow(v.M.rows.filter(r => r.full === 'tb.m3.s14')))({V0})", cond=f"window.WaveLens && WaveLens.views().length && !!{ROW}({V0})")
    b = w.evaluate(f'{ROW}({V0})')
    check('walked_window', a == b and w.evaluate(f'{V0}.root.wlBig.pieces.length') == n, f'{a} {b}')
    w.close()
    # the file changed on disk: the window says it cannot read it (B-25: "reading …" for ever)
    time.sleep(1.1); f.write_text(big_vcd(4, 4000))
    errs = []
    with t.ctx.expect_page() as pi:
        page.evaluate(f'({V0}.openWindow(), 0)')
    w = pi.value; w.on('pageerror', lambda e: errs.append(str(e))); wait(w, 2500)
    x = w.evaluate(f"""window.WaveLens && WaveLens.views().length ? [{V0}.M.rows.map(r => r.name).join(' | ').slice(0, 60),
      (document.querySelector('.wl-said') || {{}}).textContent || '', ({V0}.root.querySelector('.bar .toast') || {{}}).textContent || ''] : ['no viewer', '', '']""")
    check('window_error_said', bool(x[1] or x[2]) and not errs, f'the file changed on disk, then a window: its rows {x[0]!r}, said {x[1]!r}, toast {x[2]!r}, page errors {[e[:90] for e in errs[:1]]}')
    w.close(); page.close()


def failed_open(t):
    """Open… of a file that cannot be read, over a large VCD still being walked: the VCD shown goes on (B-04)."""
    f = t.tmp / 'walk2.vcd'; f.write_text(big_vcd(5, 4000))
    for name, other, data in (('failed_open_keeps_walk', 'none.fst', b'not an fst at all\n' * 50), ('failed_vcd_keeps_walk', 'none.vcd', b'no header here\n' * 50)):
        page = t.viewer(lazy=0, piece=2000)
        t.open(page, f, cond=f'{V0}.root.wlBig && {V0}.lazy')
        page.evaluate(f'window.__B = {V0}.root.wlBig')
        early = page.evaluate('window.__B.ms == null')
        (t.tmp / other).write_bytes(data)
        page.locator(INP).first.set_input_files(str(t.tmp / other)); wait(page, 1500)
        x = page.evaluate(f"[{V0}.opts.title, window.__B.stopped, {V0}.root.wlBig === window.__B, {V0}.root.querySelector('.bar .toast').textContent.slice(0, 60)]")
        r = page.evaluate(f"""(async () => {{ const v = {V0}, rows = v.M.rows.filter(r => r.type === 'sig' && r.lazy).slice(0, 2);
          try {{ await Promise.race([v.need(rows), new Promise((_, no) => setTimeout(() => no(new Error('no answer in 15 s')), 15000))]); }} catch (e) {{ return 'need: ' + e.message; }}
          return rows.map(r => (r.lazy ? 'not read: ' + (r.unread || '') : 'read')).join(', '); }})()""")
        if not early:
            skip(name, 'the walk had ended before the second Open'); page.close(); continue
        check(name, x[0] == 'walk2.vcd' and not x[1] and r == 'read, read', f'{other} opened over walk2.vcd being walked: shown {x[0]}, said {x[3]!r}, its walk stopped: {x[1]}, its signals then: {r}')
        page.close()


def small_over_big(t):
    """A small VCD (read whole) opened over a large one being walked: the walk of the dump no longer shown stops (B-10)."""
    f = t.tmp / 'walk3.vcd'; f.write_text(big_vcd(6, 4000))
    page = t.viewer(lazy=0, piece=2000)
    t.open(page, f, cond=f'{V0}.root.wlBig && {V0}.lazy')
    page.evaluate(f'window.__B = {V0}.root.wlBig; WaveLens.configure({{ lazyOpen: 64 }})')
    early = page.evaluate('window.__B.ms == null')
    t.open(page, small_file(t)); n0 = page.evaluate('window.__B.pieces.length'); wait(page, 700)
    x = page.evaluate(f'[window.__B.stopped, window.__B.pieces.length, window.__B.ms != null, {V0}.root.wlBig === window.__B]')
    if not early:
        skip('walk_stopped_by_small', 'the walk had ended before the second Open')
    else:
        check('walk_stopped_by_small', x[0] or x[1] == n0, f'small.vcd shown; walk3.vcd\'s walk: stopped {x[0]}, pieces {n0} -> {x[1]} 0.7 s later (ended {x[2]}), still the element\'s wlBig: {x[3]}')
    page.close()


# ---------------------------------------------------------------- an FST in the page
def fst(t):
    exe = sva_cli()
    if not exe:
        skip('fst', 'no sva CLI (make sva-build, or bin/linux-x86_64/sva)'); return
    v, f = t.tmp / 'g.vcd', t.tmp / 'g.fst'
    v.write_text(big_vcd(7, 1500))
    subprocess.run([str(exe), 'fst', str(v), '--no-types', '-q', '--out', str(f)], check=True)
    page = t.viewer(lazy=False)
    t.open(page, f, cond=f'{V0}.lazy && !!{V0}.root.wlFst')
    codes = ['!', '"', '0', 'A']
    bad = []
    for win in (None, {'from': 0, 'to': 3000000, 'lod': 8, 'keep': 3}, {'from': 0, 'lod': 8, 'keep': 3}, {'to': 2000000, 'lod': 16, 'keep': 1},
                {'lod': 4, 'keep': 2}, {'from': 7499000, 'to': 7500000, 'lod': 64, 'keep': 50}):
        flags = [y for k in ('from', 'to', 'lod', 'keep') if win and k in win for y in ('--' + k, str(win[k]))]
        cli = subprocess.run([str(exe), 'vcd', str(f), '--codes', '-', *flags], input=' '.join(codes), capture_output=True, text=True)
        mine = page.evaluate(f'([c, w]) => {V0}.opts.loadCodes(c, w).catch(e => "ERR " + e.message)', [codes, win])
        if cli.returncode or mine != cli.stdout:
            bad.append((win, cli.returncode, mine[:60]))
    check('fst_windows_as_cli', not bad, bad)
    # several reads in flight: each answer its own
    many = page.evaluate(f"""(async () => {{ const L = {V0}.opts.loadCodes, one = [['!'], ['"'], ['0'], ['A'], ['!', 'A']];
      const alone = []; for (const c of one) alone.push(await L(c, null));
      const got = await Promise.all(one.map(c => L(c, null))); return got.every((x, i) => x === alone[i]) && new Set(got).size === 5; }})()""")
    check('fst_reads_in_flight', many)
    # a window of it: a reader of its own, the signal read there
    w = t.window(page, f"(v => v.openWindow(v.M.rows.filter(r => r.full === 'tb.m3.s14')))({V0})", cond=f'window.WaveLens && WaveLens.views().length && !!{ROW}({V0})')
    a = page.evaluate(f"(async () => {{ const v = {V0}; await v.need([v.M.rows.find(x => x.full === 'tb.m3.s14')]); return {ROW}(v); }})()")
    check('fst_window', a == w.evaluate(f'{ROW}({V0})') and len(w.workers) == 1, f'{a} {w.evaluate(ROW + "(" + V0 + ")")} workers {len(w.workers)}')
    w.close()
    # a small VCD opened over the FST: the FST's Worker (and the memory of its reader) goes (B-29)
    t.open(page, small_file(t)); wait(page, 300)
    check('fst_worker_ended', len(page.workers) == 0, f'small.vcd shown over g.fst: Workers of the page {len(page.workers)}, the element\'s wlFst still set: {page.evaluate(V0 + ".root.wlFst != null")}')
    # files that are no FST: said so, the view stays; a reader that panics says more than "unreachable" (B-30)
    said, n0 = {}, len(page.workers)
    for name, data in (('text.fst', b'hello, not an fst\n' * 200), ('empty.fst', b''), ('zeros.fst', bytes(5000)), ('half.fst', f.read_bytes()[:f.stat().st_size // 2])):
        (t.tmp / name).write_bytes(data)
        page.evaluate(f"{V0}.root.querySelector('.bar .toast').textContent = ''")
        page.locator(INP).first.set_input_files(str(t.tmp / name))
        try:
            page.wait_for_function(f"{V0}.root.querySelector('.bar .toast').textContent.startsWith('{name}')", timeout=int(15000 * SCALE))
        except Exception:
            pass
        said[name] = page.evaluate(f"[{V0}.opts.title, {V0}.root.querySelector('.bar .toast').textContent.slice(0, 90)]")
    check('fst_bad_said', all(x[0] == 'small.vcd' and x[1].startswith(n + ': ') for n, x in said.items()) and len(page.workers) == n0, f'{said} workers {n0} -> {len(page.workers)}')
    check('fst_trap_said', not any(x[1].endswith(': unreachable') for x in said.values()), {n: x[1] for n, x in said.items() if 'unreachable' in x[1]})
    page.close()


CHECKS = [follow, echo, two_windows, reload, storage, settings, save_page, walk_window, failed_open, small_over_big, fst]


def main():
    only = None
    if '--only' in sys.argv:
        only = set(sys.argv[sys.argv.index('--only') + 1].split(','))
    tmp = pathlib.Path(tempfile.mkdtemp(prefix='wl-review-1128-'))
    t0 = time.time()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            for fn in CHECKS:
                if only and fn.__name__ not in only:
                    continue
                t = T(browser, tmp)
                try:
                    fn(t)
                except Exception as e:   # a check that could not run to its end
                    res['FAIL'] += 1
                    print(f'FAIL {fn.__name__}: {type(e).__name__}: {str(e)[:300]}', flush=True)
                if t.errs:
                    res['FAIL'] += 1
                    print(f'FAIL {fn.__name__}: page errors {t.errs[:2]}', flush=True)
                t.ctx.close()
            browser.close()
    finally:
        if '--keep' in sys.argv:
            print('kept', tmp)
        else:
            shutil.rmtree(tmp, ignore_errors=True)
    print(f"{res['ok']} ok, {res['XFAIL']} expected failures, {res['XPASS']} unexpected passes, {res['FAIL']} failed, {res['skip']} skipped · {time.time() - t0:.0f} s")
    return 1 if res['FAIL'] or res['XPASS'] else 0


if __name__ == '__main__':
    sys.exit(main())
