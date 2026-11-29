"""The FST parts of sva vcd after their move to sva/fstpart (the page reads an FST with the same code: sva/fstwasm), the
checks of the review of 2026-11-28 (docs/reviews/review-2026-11-28-global): a window of some id codes (--codes --from --to
--lod --keep) against what the VCD itself holds — the tests of sva/fstwasm and tests/smoke.py fst_page compare the page
with the CLI, the same code on both sides, so a wrong window passes them — and an FST whose header is damaged."""
import os, random, struct, subprocess, unittest

from tests.unit import helpers as H
import svabuild

CODES = ['!', '"', '#']
WIDTH = {'!': 1, '"': 8, '#': 1}


def dump(seed=11, steps=600):
    """-> the VCD text (1 ns; clk every 5 ns, d and e now and then) and its changes [(t, code, value)] in the file's order."""
    rnd, out, ch = random.Random(seed), [], [(0, '!', '0'), (0, '"', '0'), (0, '#', '0')]
    last = {'!': '0', '"': '0', '#': '0'}
    for k in range(1, steps):
        t, now = 5 * k, []
        for c in CODES:
            v = str(k % 2) if c == '!' else f'{rnd.getrandbits(8):b}' if c == '"' else str(rnd.getrandbits(1))
            if (c == '!' or rnd.random() < 0.2) and v != last[c]:
                last[c] = v; now.append((t, c, v))
        ch += now
        out.append(f'#{t}\n' + ''.join((f'b{v} {c}\n' if WIDTH[c] > 1 else f'{v}{c}\n') for _, c, v in now))
    head = ('$timescale 1ns $end\n$scope module tb $end\n$var wire 1 ! clk $end\n$var wire 8 " d [7:0] $end\n$var wire 1 # e $end\n'
            '$upscope $end\n$enddefinitions $end\n#0\n0!\nb0 "\n0#\n')
    return head + ''.join(out) + f'#{5 * steps}\n', ch


def body(text):
    """The body of a VCD text -> the lines of its $dumpvars block and its changes [(t, code, value)] after it."""
    lines = text.split('$enddefinitions $end', 1)[1].split('\n')
    t, first, ch, inside = None, [], [], False
    for l in lines:
        l = l.strip()
        if not l or l.startswith('$comment'):
            continue
        if l == '$dumpvars':
            inside = True
        elif l == '$end':
            inside = False
        elif l[0] == '#':
            t = int(l[1:])
        else:
            c, v = (l.split()[1], l.split()[0][1:]) if l[0] == 'b' else (l[1:], l[0])
            (first if inside else ch).append((t, c, v))
    return first, ch, t


@H.needs(svabuild.find_bin(), 'no sva CLI')
class Window(unittest.TestCase):
    def run_cli(self, *args, inp=''):
        return subprocess.run([svabuild.find_bin(), *args], input=inp, capture_output=True, text=True)

    def fst(self, d, *more):
        text, ch = dump()
        vcd, fst = os.path.join(d, 'x.vcd'), os.path.join(d, 'x.fst')
        with open(vcd, 'w', encoding='utf-8') as f:
            f.write(text)
        subprocess.run([svabuild.find_bin(), 'fst', vcd, '--no-types', '-q', '--out', fst, *more], check=True, capture_output=True)
        return fst, ch

    def test_a_window_holds_the_values_at_its_start_and_the_changes_in_it(self):
        """keep above the changes there (nothing reduced): each code's value at `from` under $dumpvars, then exactly the changes
        of the VCD after `from` up to `to`; from 0 and a window in a late block of the FST too (frame_at)."""
        with H.tmp() as d:
            for more in ([], ['--block-bytes', '256']):
                fst, ch = self.fst(d, *more)
                for a, b in ((0, 400), (5, 5), (1000, 1375), (2990, 2995), (2401, 2999), (0, 3000)):
                    r = self.run_cli('vcd', fst, '--codes', '-', '--from', str(a * 1000), '--to', str(b * 1000), '--lod', '8', '--keep', '100000', inp=' '.join(CODES))
                    self.assertEqual(r.returncode, 0, r.stderr)
                    first, got, end = body(r.stdout)
                    at = {c: [v for t, cc, v in ch if cc == c and t <= a][-1] for c in CODES}
                    norm = lambda c, v: v.lstrip('0') or '0' if WIDTH[c] > 1 else v
                    self.assertEqual({c: norm(c, v) for _, c, v in first}, {c: norm(c, v) for c, v in at.items()}, f'{more} {a}..{b}: the values at its start')
                    want = [(t, c, norm(c, v)) for t, c, v in ch if a < t <= b]
                    self.assertEqual(sorted((t, c, norm(c, v)) for t, c, v in got), sorted(want), f'{more} {a}..{b}: its changes')
                    self.assertEqual(end, b, f'{more} {a}..{b}: its last time')

    def test_a_reduced_signal_keeps_its_count_and_its_last_value(self):
        """lod 4, keep 2: the clock is reduced; the line "$comment sva window" gives its changes there, and the value it ends
        with is the VCD's at `to`."""
        with H.tmp() as d:
            fst, ch = self.fst(d, '--block-bytes', '256')
            a, b = 1000, 2000
            r = self.run_cli('vcd', fst, '--codes', '-', '--from', str(a * 1000), '--to', str(b * 1000), '--lod', '4', '--keep', '2', inp='!')
            self.assertEqual(r.returncode, 0, r.stderr)
            note = next(l for l in r.stdout.split('\n') if l.startswith('$comment sva window'))
            n = len([1 for t, c, _ in ch if c == '!' and a < t <= b])
            self.assertIn(f' 0={n}:', note, note)
            first, got, _ = body(r.stdout)
            self.assertEqual((first + got)[-1][2], [v for t, c, v in ch if c == '!' and t <= b][-1])

    # B-31 (review 2026-11-28), fixed: this guards it
    def test_a_damaged_header_is_an_error_not_an_abort(self):
        with H.tmp() as d:
            fst, _ = self.fst(d)
            with open(fst, 'rb') as f:
                g = bytearray(f.read())
            self.assertEqual(g[0], 0, 'the header block first')
            g[9 + 48:9 + 56] = struct.pack('>Q', 1 << 40)   # its max handle
            bad = os.path.join(d, 'bad.fst')
            with open(bad, 'wb') as f:
                f.write(bytes(g))
            r = self.run_cli('vcd', bad, '--header')
            self.assertIn(r.returncode, (0, 2), f'exit {r.returncode}: {r.stderr[:120]}')


if __name__ == '__main__':
    unittest.main()
