"""Global review 2026-11-22, area RC (runs and compare): the bugs found, each as a test that fails until it is fixed
(`expectedFailure`, the bug's id in its docstring), and the neighbour of each that works today (a guard for the fix)."""
import json, os, subprocess, tempfile, unittest

from . import helpers as H

SVA = os.environ.get('WAVELENS_SVA') or os.path.join(H.ROOT, 'bin', 'linux-x86_64', 'sva')
HEAD = ('$timescale 1ns $end\n$scope module tb $end\n$var wire 1 ! clk $end\n$var wire 4 " cnt [3:0] $end\n$var wire 1 # ok $end\n'
        '$upscope $end\n$enddefinitions $end\n')
SEG = ('$timescale 1ns $end\n$scope module tb $end\n$var wire 1 ! clk $end\n$var wire 8 " tb_test [7:0] $end\n$var wire 8 # d [7:0] $end\n'
       '$upscope $end\n$enddefinitions $end\n')


def body(cnt_at_25='10'):
    """clk of 10 ns, cnt set at each rising edge (5, 15, 25, 35): the one of 25 ns is the run's own."""
    out = ['#0', '0!', 'b0 "', '1#']
    for t in range(5, 41, 5):
        out += [f'#{t}', f'{t // 5 % 2}!']
        if t % 10 == 5:
            out.append(f'b{cnt_at_25 if t == 25 else bin(t // 10)[2:]} "')
    return '\n'.join(out) + '\n'


def cases(seq, bad=None):
    """Test cases one after another, 10 ns a cycle from 10 ns on: seq [(tb_test's value, cycles)], d counts the cycles of each
    case from 0; bad (case index, cycle): that d is 0xEE."""
    out, t = ['#0', '0!', 'b0 "', 'b0 #'], 10
    for k, (n, ln) in enumerate(seq):
        for c in range(ln):
            out += [f'#{t}', '1!'] + ([f'b{n:b} "'] if c == 0 else []) + [f'b{0xEE if bad == (k, c) else c:b} #', f'#{t + 5}', '0!']
            t += 10
    return '\n'.join(out) + f'\n#{t}\n'


def sva(*args, stdin=None, cwd=None):
    r = subprocess.run([SVA, *args], capture_output=True, text=True, input=stdin, cwd=cwd)
    return r.returncode, r.stdout, r.stderr


@H.needs(os.path.isfile(SVA), 'the sva CLI ($WAVELENS_SVA, or bin/linux-x86_64/sva)')
class Diff(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.a = H.vcd(self.tmp.name, body(), HEAD, 'a.vcd')
        self.b = H.vcd(self.tmp.name, body('111'), HEAD, 'b.vcd')   # cnt is 7, not 2, over 25 ns … 35 ns

    def diff(self, *args):
        code, out, err = sva('diff', self.a, self.b, '--json', '-', *args)
        self.assertIn(code, (0, 1), err)
        return code, json.loads(out)

    def test_a_window_with_a_change_in_it_starts_with_the_difference(self):
        """The guard of RC-01: clk falls at 30 ns inside 26 … 31 ns, so the window's start is compared."""
        code, d = self.diff('--from', '26ns', '--to', '31ns')
        self.assertEqual((code, d['signals_differ'], d['first']['t'], d['first']['signal']), (1, 1, 26000, 'tb.cnt'))

    # fixed: B-23
    def test_a_window_where_nothing_changes_still_differs_at_its_start(self):
        """RC-01: over 26 … 29 ns nothing changes and cnt is 2 in A, 7 in B (since 25 ns, the last step before the window, which
        stamped the pair): sva diff says equal, exit 0."""
        code, d = self.diff('--from', '26ns', '--to', '29ns')
        self.assertEqual((code, d['signals_differ']), (1, 1), d)
        self.assertEqual((d['first']['t'], d['first']['signal']), (26000, 'tb.cnt'))

    # fixed: B-23
    def test_one_signal_between_its_changes(self):
        """RC-01 with --signals: the window lies between two changes of the one signal compared."""
        code, d = self.diff('--signals', 'tb.cnt', '--from', '27ns', '--to', '33ns')
        self.assertEqual((code, d['signals_differ']), (1, 1), d)

    # fixed: B-23
    def test_the_page_shape_of_that_window(self):
        """RC-01 as VS Code's Compare and the Runs panel get it (sva diff --page): no band over a window that differs whole."""
        code, out, err = sva('diff', self.a, self.b, '--page', '--from', '26ns', '--to', '29ns')
        d = json.loads(out)
        self.assertEqual((code, d['differ'], d['signals']['tb.cnt']['spans']), (1, 1, [[26000, 29000]]), d)


@H.needs(os.path.isfile(SVA), 'the sva CLI ($WAVELENS_SVA, or bin/linux-x86_64/sva)')
class Segments(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)

    def align(self, b_first):
        """A: case 1 (4 cycles), case 3 (3 cycles), 80 ns. B: case 1 of b_first cycles, then case 3 with a wrong d in its 2nd cycle."""
        a = H.vcd(self.tmp.name, cases([(1, 4), (3, 3)]), SEG, 'a.vcd')
        b = H.vcd(self.tmp.name, cases([(1, b_first), (3, 3)], bad=(1, 1)), SEG, 'b.vcd')
        code, out, err = sva('diff', a, b, '--segment', 'tb.tb_test', '--align', '--json', '-')
        self.assertIn(code, (0, 1), err)
        return code, json.loads(out)

    def test_a_longer_case_of_b_inside_the_time_of_a(self):
        """The guard of RC-02: B's case 1 ends at 70 ns (A's dump at 80 ns): case 3 is compared and differs."""
        code, d = self.align(6)
        self.assertEqual((code, [s['value'] for s in d['segments']], d['segments'][-1]['differ']), (1, ['0', '1', '3'], 1))

    # fixed: B-24
    def test_a_longer_case_of_b_past_the_end_of_a(self):
        """RC-02: B's case 1 ends at 130 ns, past A's end (80 ns): A's case 3 is not compared and not listed, no note; equal, exit 0."""
        code, d = self.align(12)
        self.assertEqual([s['value'] for s in d['segments']], ['0', '1', '3'], d['segments'])
        self.assertEqual(code, 1)


@H.needs(os.path.isfile(SVA), 'the sva CLI ($WAVELENS_SVA, or bin/linux-x86_64/sva)')
class Runs(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dump = os.path.join(self.tmp.name, 'tb.vcd')
        self.dir = os.path.join(self.tmp.name, '.wavelens-runs')

    def write(self, text, head=HEAD):
        with open(self.dump, 'w', encoding='utf-8', newline='') as f:
            f.write(head + text)

    # fixed: B-25
    def test_a_case_that_is_the_same_in_both_runs_is_equal(self):
        """RC-03: the case t_one (10 … 50 ns) is the same in both runs, another case follows it in each; the window's end is
        compared too (the first sample of the next case): "1 of 3 signals differ, first at 50 ns"."""
        cs = lambda second, to: json.dumps([{'name': 't_one', 'from': '10ns', 'to': '50ns'}, {'name': second, 'from': '50ns', 'to': to}])
        self.write(cases([(1, 4), (2, 6)]), SEG)
        self.assertEqual(sva('runs', 'keep', self.dump, '--cases', '-', stdin=cs('t_two', '110ns'))[0], 0)
        self.write(cases([(1, 4), (3, 3)]), SEG)
        code, out, err = sva('runs', 'diff', self.dump, '--cases', '-', '--case', 't_one', '--json', stdin=cs('t_three', '80ns'))
        self.assertEqual((code, json.loads(out)['runs'][0]['signals_differ']), (0, 0), out)

    # fixed: B-25
    def test_a_difference_at_the_last_time_has_a_band(self):
        """RC-03: a difference at the window's last time is counted (differ 1, first) with a stretch of no length, [to, to]: the
        page draws its stretches [t, u) and shows ≠ 0 for a result that says 1 (the Runs panel's Δ says 1 too)."""
        self.write(body())
        other = H.vcd(self.tmp.name, body().rstrip('\n') + '\n0#\n', HEAD, 'b.vcd')   # ok falls at 40 ns, the end
        d = json.loads(sva('diff', self.dump, other, '--page')[1])
        spans = d['signals']['tb.ok']['spans']
        self.assertTrue(d['differ'] == 0 or all(u > t for t, u in spans), (d['differ'], spans))

    # fixed: B-27
    def test_a_keep_that_fails_leaves_no_file(self):
        """RC-05: an FST cut short (the simulator still writes it) is copied into the directory, then refused: the copy stays there,
        in no list, each time."""
        self.write(body())
        fst = os.path.join(self.tmp.name, 'tb.fst')
        self.assertEqual(sva('fst', self.dump, '--out', fst)[0], 0)
        with open(fst, 'rb') as f:
            half = f.read()[:200]
        with open(fst, 'wb') as f:
            f.write(half)
        self.assertEqual(sva('runs', 'keep', fst)[0], 2)
        self.assertEqual([n for n in os.listdir(self.dir) if n.endswith(('.fst', '.part'))], [])

    # fixed: B-28
    def test_a_comment_that_looks_like_an_option(self):
        """RC-06: a value starting with -- and holding an = is split as --opt=value: the comment "--seed=7" is a usage error."""
        self.write(body())
        code, out, err = sva('runs', 'keep', self.dump, '--comment', '--seed=7', '--json')
        self.assertEqual(code, 0, err[:200])
        self.assertEqual(json.loads(out)['comment'], '--seed=7')

    def test_a_slice_starts_with_the_values_at_its_cut(self):
        """A slice from the middle of a pulse carries the values in: cnt is 1 at 18 ns (set at 15 ns), the slice's 0 ns."""
        self.write(body())
        code, out, err = sva('runs', 'keep', self.dump, '--from', '18ns', '--to', '32ns', '--json')
        self.assertEqual(code, 0, err)
        run = json.loads(out)
        self.assertEqual((run['slice'], run['start'], run['end']), ({'from': 18000, 'to': 32000}, 0, 14000))
        text = sva('vcd', run['path'])[1]
        first = text[text.index('#0\n'):text.index('#2\n')]
        self.assertIn('b0001 "', first)
        self.assertIn('1!', first)
        # and the dump equals its slice at the slice's place
        code, out, err = sva('runs', 'diff', self.dump, '--json')
        self.assertEqual((code, json.loads(out)['runs'][0]['offset']), (0, -18000), out)


if __name__ == '__main__':
    unittest.main()
