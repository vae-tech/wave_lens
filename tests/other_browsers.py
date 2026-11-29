#!/usr/bin/env python3
"""tests/other_browsers.py — wavelens/viewer.html in Firefox and WebKit (Safari's engine), not Chromium only (review 2026-11-28
T-12: README promises Firefox 113 and Safari 16.2; every other check runs in Chromium).

In each browser that starts: a VCD read whole and the same VCD read as it is needed (lazyOpen, big.js: the walk, every row
read from its pieces) give the same rows; an FST read by fst.wasm.js (a Worker, FileReaderSync, DecompressionStream
deflate-raw) gives the rows of its VCD; a window of the waves (detach.js: a File and the walk's notes posted, structured
clone) shows the opener's values. Prints `ok name`, `FAIL name: observed`, `skip name: why` (a browser not installed:
python3 -m playwright install firefox webkit; WebKit also wants its libraries: sudo python3 -m playwright install-deps webkit).
Exit 0 iff no FAIL. smoke.py runs it as its section `browsers` when asked (make browsers), not in make check.

    PYTHONDONTWRITEBYTECODE=1 python3 tests/other_browsers.py [firefox] [webkit]
"""
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
SCALE = float(os.environ.get('SMOKE_TIME_SCALE', '1') or 1)
bad = 0


def say(kind, name, seen=''):
    global bad
    bad += kind == 'FAIL'
    print(f'{kind} {name}' + (f': {seen}' if seen and kind != 'ok' else ''), flush=True)


def dump(steps=1500):
    """A VCD of 40 signals (bits, buses, a real, a string) with changes everywhere -> its text."""
    import random
    rnd = random.Random(5)
    head = ['$timescale 1ns $end', '$scope module tb $end', '$var wire 1 ! clk $end']
    codes = []
    for m in range(4):
        head.append(f'$scope module m{m} $end')
        for k in range(10):
            c = chr(35 + m * 10 + k) + 'x'
            w = 1 if k < 5 else 8
            head.append(f'$var wire {w} {c} s{k}{"" if w == 1 else " [7:0]"} $end')
            codes.append((c, w))
        head.append('$upscope $end')
    head += ['$var real 64 r! level $end', '$var string 1 s! phase $end', '$upscope $end', '$enddefinitions $end', '#0', '$dumpvars', '0!']
    head += [(f'0{c}' if w == 1 else f'b0 {c}') for c, w in codes] + ['r0 r!', 'sidle s!', '$end']
    out = head
    for i in range(1, steps):
        out.append(f'#{5 * i}')
        out.append(f'{i & 1}!')
        for c, w in rnd.sample(codes, 3):
            out.append(f'{rnd.getrandbits(1)}{c}' if w == 1 else f'b{rnd.getrandbits(8):b} {c}')
        if i % 50 == 0:
            out += [f'r{i / 7:.3f} r!', f'sstep{i} s!']
    out.append(f'#{5 * steps}')
    return '\n'.join(out) + '\n'


ROWS = """(() => { const v = WaveLens.views()[0]; return v.M.rows.filter(r => r.type === 'sig').map(r => [r.full, r.lazy ? 'LAZY' :
  r.tr.map(o => [o.t, o.k, o.raw ?? null, o.v ?? null]).slice(0, 400)]); })()"""
READ_ALL = """(async () => { const v = WaveLens.views()[0]; v.expandAll(); await v.need(v.M.rows); v.draw(); })()"""


def open_dump(page, path, lazy):
    page.goto((ROOT / 'wavelens' / 'viewer.html').as_uri())
    page.wait_for_function('window.WaveLens && WaveLens.views().length', timeout=30000 * SCALE)
    page.evaluate(f"WaveLens.configure({{ lazyOpen: {'0' if lazy else 'false'}, modulesOpen: false }}); WaveLens.internal.BIG.piece = 8192")
    page.locator('input[type=file][accept=".vcd,.fst,.json"]').first.set_input_files(str(path))
    page.wait_for_function(f"(v => v && v.opts.title === {path.name!r})(WaveLens.views()[0])", timeout=60000 * SCALE)
    if lazy and path.suffix == '.vcd':
        page.wait_for_function("(B => B && B.ms != null)(WaveLens.views()[0].dumpBig)", timeout=60000 * SCALE)
    page.evaluate(READ_ALL)
    return page.evaluate(ROWS)


def one(pw, name, vcd, fst):
    try:
        b = getattr(pw, name).launch()
    except Exception as e:   # noqa: BLE001 — a browser not installed, or its libraries missing
        say('skip', f'{name}', str(e).strip().splitlines()[0][:160] + ' (python3 -m playwright install firefox webkit; WebKit: '
            'sudo python3 -m playwright install-deps webkit)')
        return
    try:
        ctx = b.new_context(viewport={'width': 1360, 'height': 900})
        page = ctx.new_page(); errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        whole = open_dump(page, vcd, False)
        lazy = open_dump(page, vcd, True)
        n = len(whole)
        say('ok' if n > 40 and lazy == whole else 'FAIL', f'{name}: a VCD read as it is needed, the rows of the whole read',
            f'{n} rows; first different: {next((a[0] for a, c in zip(whole, lazy) if a != c), None)}')
        if fst:
            got = open_dump(page, fst, True)
            say('ok' if got == whole else 'FAIL', f'{name}: an FST read by fst.wasm.js (Worker, FileReaderSync, DecompressionStream), the rows of its VCD',
                f'first different: {next((a[0] for a, c in zip(whole, got) if a != c), None)}; {len(got)} rows')
        else:
            say('skip', f'{name}: FST', 'no sva CLI to make one (make sva-build)')
        open_dump(page, vcd, True)
        with ctx.expect_page(timeout=30000 * SCALE) as pi:
            page.evaluate("WaveLens.views()[0].openWindow()")
        w = pi.value
        w.on('pageerror', lambda e: errs.append('window: ' + str(e)))
        w.wait_for_function("(v => v && v.opts.title && v.dumpBig && v.dumpBig.ms != null)(window.WaveLens && WaveLens.views()[0])",
                            timeout=60000 * SCALE)
        w.evaluate(READ_ALL)
        win = w.evaluate(ROWS)
        say('ok' if win == whole else 'FAIL', f'{name}: a window of the waves (the File and the walk posted) shows the same rows',
            f'first different: {next((a[0] for a, c in zip(whole, win) if a != c), None)}; {len(win)} rows')
        say('ok' if not errs else 'FAIL', f'{name}: no page error', ' | '.join(errs[:3])[:400])
        ctx.close()
    except Exception as e:   # noqa: BLE001 — one FAIL of that browser, the other goes on
        say('FAIL', f'{name}: stopped', str(e).strip().splitlines()[0][:300])
    finally:
        b.close()


def main():
    names = sys.argv[1:] or ['firefox', 'webkit']
    tmp = pathlib.Path(tempfile.mkdtemp(prefix='wl-browsers-'))
    try:
        vcd = tmp / 'b.vcd'; vcd.write_text(dump())
        build = pathlib.Path(os.environ.get('BUILD') or ROOT / 'out')
        exe = next((x for x in (build / 'sva-target/release/sva', ROOT / 'bin/linux-x86_64/sva') if x.exists()), None)
        fst = None
        if exe and sys.platform.startswith('linux'):
            fst = tmp / 'b.fst'
            r = subprocess.run([str(exe), 'fst', str(vcd), '--out', str(fst), '-q'], capture_output=True, text=True)
            if r.returncode:
                say('FAIL', 'sva fst', r.stderr.strip()[:200]); fst = None
        with sync_playwright() as pw:
            for n in names:
                one(pw, n, vcd, fst)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
