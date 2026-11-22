"""Global review 2026-11-22, area PR (the page reading a dump and showing it; the three readers side by side): the
tools' reader and the sva CLI on dumps the page's own reader takes. A test of a bug found carries expectedFailure and
the bug's id (PR-xx: the report of the review); the others close a gap (a dump cut at every byte)."""
import os, subprocess, unittest

from tests.unit import helpers as H
import dumpscan, svabuild

HEAD = '$timescale 1ns $end\n$scope module tb $end\n$var wire 1 ! a $end\n$var wire 4 " q [3:0] $end\n$upscope $end\n$enddefinitions $end\n'
BODY = '#0\n0!\nb1010 "\n#5\n1!\n#10\n0!\nb1 "\n#15\n1!\n'


def exact(case, path, signals='tb.a'):
    """vcd2wavedrom.py --exact over signals -> (return code, {name: tv}, stderr)."""
    rc, out, err = H.run_tool('vcd2wavedrom', '--waves', path, '--exact', '--signals', signals)
    doc = __import__('json').loads(out) if not rc else {'signal': []}
    return rc, {s['name']: s['tv'] for s in doc['signal']}, err


class CutDumps(unittest.TestCase):
    """USAGE.md: "A dump cut off at its end (the simulator still writing it) is read up to the cut ... by every reader"."""

    def test_tools_read_a_dump_cut_at_any_byte_but_a_bare_hash(self):
        """Gap: no test cut a dump at every byte for the tools (the page has one for its pieces, none for a dump cut short)."""
        text = HEAD + BODY
        with H.tmp() as d:
            for cut in range(len(HEAD) + 1, len(text)):
                if text[:cut].split()[-1] == '#':   # PR-02, below
                    continue
                p = H.vcd(d, text[len(HEAD):cut], HEAD)
                with H.stderr():
                    for body in ('count', 'collect'):
                        got = dumpscan.read(p, body, [b'!', b'"'])
                        self.assertIn('tb.a', got.vars, cut)

    # fixed: B-02
    def test_tools_read_a_dump_cut_after_a_hash(self):
        """PR-02: the dump ends with "#" (the time not written yet): ValueError and a traceback, not the dump up to the cut."""
        with H.tmp() as d:
            rc, tv, err = exact(self, H.vcd(d, BODY + '#', HEAD))
            self.assertEqual((rc, tv.get('a')), (0, [[0, '0'], [5000, '1'], [10000, '0'], [15000, '1']]), err[-300:])

    # fixed: B-02
    def test_sva_reads_a_dump_cut_after_a_bit(self):
        """PR-02: the dump ends with a bit's value, its code not written yet ("…#15\\n1"): sva --info, sva vcd, sva eval and
        sva diff (wellen) refuse the whole dump; the page, the tools and sva fst leave the value out with a note."""
        sva = svabuild.find_bin()
        if not sva:
            H.skip(self, 'the sva CLI')
        with H.tmp() as d:
            p = H.vcd(d, BODY[:-2], HEAD)
            r = subprocess.run([sva, 'vcd', p, '--out', os.path.join(d, 'o.vcd')], capture_output=True, text=True, timeout=60)
            self.assertEqual(r.returncode, 0, r.stderr[-300:])


class OddDumps(unittest.TestCase):
    # fixed: B-01
    def test_fs_timescale_spacing_just_under_a_power_of_ten(self):
        """PR-01: `timescale 1ps/1fs, a 5 GHz clock whose first edge is at 100.1 ps: its changes are 99.99999999999977 ps
        apart as floats of ps, nice_floor() finds no 1-2-5 step under it: ValueError, no page (the page's own reader opens it)."""
        body = '#0\n0!\n' + ''.join(f'#{100100 + c * 100000}\n{(c + 1) % 2}!\n' for c in range(40))
        with H.tmp() as d:
            rc, tv, err = exact(self, H.vcd(d, body, HEAD.replace('1ns', '1fs')))
            self.assertEqual((rc, len(tv.get('a', []))), (0, 41), err[-300:])

    # fixed: B-07
    def test_changes_on_the_line_of_enddefinitions(self):
        """PR-07: what follows "$enddefinitions $end" on its line is dropped (dumpscan._commands sets rest[0] after the
        yield its caller never resumes): a dump on one line has no values; the page and sva fst read them."""
        with H.tmp() as d:
            rc, tv, err = exact(self, H.vcd(d, '', HEAD.rstrip('\n') + ' #0 0! #5 1! #10 0!\n'))
            self.assertEqual((rc, tv.get('a')), (0, [[0, '0'], [5000, '1'], [10000, '0']]), err[-300:])

    # fixed: B-09
    def test_a_real_at_the_largest_double(self):
        """PR-09: r1.7976931348623157e308 (DBL_MAX): gfmt() rounds it to 15 digits, which is inf: OverflowError and a
        traceback; the page shows 1.79769313486232e+308."""
        head = HEAD.replace('$var wire 1 ! a $end', '$var real 64 ! a $end')
        with H.tmp() as d:
            rc, tv, err = exact(self, H.vcd(d, '#0\nr1.5 !\n#5\nr1.7976931348623157e308 !\n#9\n', head))
            self.assertEqual((rc, tv.get('a')), (0, [[0, '1.5'], [5000, '1.79769313486232e+308']]), err[-300:])

    def test_a_scope_without_a_name_is_no_part_of_the_paths(self):   # B-08: tools tb.a, the page $end.a, sva fst tb.module.a
        head = '$timescale 1ns $end\n$scope module tb $end\n$scope module $end\n$var wire 1 ! a $end\n$upscope $end\n$upscope $end\n$enddefinitions $end\n'
        with H.tmp() as d:
            p = H.vcd(d, '#0\n0!\n#5\n1!\n', head)
            self.assertEqual(list(dumpscan.read(p, 'count').vars), ['tb.a'])
            sva = svabuild.find_bin()
            if sva:
                fst = os.path.join(d, 'o.fst')
                subprocess.run([sva, 'fst', p, '--out', fst, '-q', '--no-types'], check=True, capture_output=True, timeout=60)
                self.assertEqual(list(dumpscan.read(fst, 'count').vars), ['tb.a'])

    def test_a_string_value_is_read_with_its_escapes(self):
        """B-06: RUN\040NOW was shown with its escapes, and a VCD and its FST showed different texts of one value (é \303\251)."""
        head = '$timescale 1ns $end\n$scope module tb $end\n$var string 0 ! s $end\n$upscope $end\n$enddefinitions $end\n'
        with H.tmp() as d:
            p = H.vcd(d, '#0\nsRUN\\040NOW !\n#5\ns\\303\\251\\x41 !\n#10\n', head)
            rc, tv, err = exact(self, p, 'tb.s')
            self.assertEqual((rc, tv.get('s')), (0, [[0, 'RUN NOW'], [5000, 'éA']]), err[-300:])
            sva = svabuild.find_bin()
            if sva:
                fst = os.path.join(d, 'o.fst')
                subprocess.run([sva, 'fst', p, '--out', fst, '-q', '--no-types'], check=True, capture_output=True, timeout=60)
                rc, tv, err = exact(self, fst, 'tb.s')
                self.assertEqual((rc, tv.get('s')), (0, [[0, 'RUN NOW'], [5000, 'éA']]), err[-300:])


if __name__ == '__main__':
    unittest.main()
