"""Review 2026-11-28, B-03: a window of a window of a large VCD (lazyOpen). The second window is given opts.dumpSrc.file of
the first, which is the lazy File (the header + "#t0 #t1"), not the dump: every signal is flat there, and nothing is said.
A standalone playwright script (chromium headless, wavelens/viewer.html from file://):
    PYTHONDONTWRITEBYTECODE=1 python3 tests/review_1128_window2.py
Prints `ok name` or `FAIL name: observed` (B-03 is fixed: this guards it). Exit code 0 iff no FAIL."""
import pathlib, random, shutil, sys, tempfile
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent
V0 = 'WaveLens.views()[0]'
def big_vcd(seed, steps, sigs=60):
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
ROW = """(async v => { const r = v.M.rows.find(x => x.full === 'tb.m3.s14'); await v.need([r]); const s = v.opts.dumpSrc;
  return { changes: r.tr.length, last: r.tr.length ? r.tr[r.tr.length - 1].t : null, src: [s.file.name, s.file.size, !!s.file.wlLazy], lazy: !!v.lazy,
    pieces: v.root.wlBig ? v.root.wlBig.pieces.length : null, log: [...document.querySelectorAll('.ll')].map(e => e.textContent.slice(0, 140)).slice(-3) }; })"""
tmp = pathlib.Path(tempfile.mkdtemp(prefix='wl-win2-'))
bad = 0
try:
    f = tmp / 'walk.vcd'; f.write_text(big_vcd(3, 4000))
    with sync_playwright() as p:
        b = p.chromium.launch(); ctx = b.new_context(viewport={'width': 1360, 'height': 900}); ctx.set_offline(True)
        page = ctx.new_page()
        page.goto((ROOT / 'wavelens/viewer.html').as_uri()); page.wait_for_function('window.WaveLens && WaveLens.views().length')
        page.evaluate("WaveLens.configure({ lazyOpen: 0, modulesOpen: false }); WaveLens.internal.BIG.piece = 2000")
        page.locator('input[type=file][accept=".vcd,.fst,.json"]').first.set_input_files(str(f))
        page.wait_for_function(f'{V0}.root.wlBig && {V0}.lazy && {V0}.root.wlBig.ms != null', timeout=120000)
        o = page.evaluate(f'{ROW}({V0})')
        cond = f'window.WaveLens && WaveLens.views().length && {V0}.lazy && {V0}.M.rows.length > 10'
        with ctx.expect_page() as pi: page.evaluate(f'({V0}.openWindow(), 0)')
        w1 = pi.value; w1.wait_for_function(cond, timeout=90000); w1.wait_for_timeout(800)
        a1 = w1.evaluate(f'{ROW}({V0})')
        if a1['changes'] == o['changes'] and o['changes'] > 100: print('ok window_as_opener')
        else: bad += 1; print('FAIL window_as_opener:', o['changes'], a1['changes'])
        with ctx.expect_page() as pi: w1.evaluate(f'({V0}.openWindow(), 0)')
        w2 = pi.value
        try:
            w2.wait_for_function(cond, timeout=60000); w2.wait_for_timeout(800)
            a2 = w2.evaluate(f'{ROW}({V0})'); got = f"opener {o['changes']} changes, the window of its window {a2['changes']}, its File {a2['src']}"
            same = a2['changes'] == o['changes']
        except Exception as e:
            got = str(e)[:160]; same = False
        if same: print('ok window_of_window')   # B-03, fixed
        else: bad += 1; print(f'FAIL window_of_window (B-03): {got}')
        b.close()
finally:
    shutil.rmtree(tmp, ignore_errors=True)
sys.exit(1 if bad else 0)
