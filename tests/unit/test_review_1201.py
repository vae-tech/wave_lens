"""The scopes of a dump and their signals as an agent asks for them (tools/wavemcp.py wave_info, wave_signals, the names
of wave_values / wave_find; tools/dumpscan.py): the cases of the review of 2026-12-01 (docs/reviews/review-2026-12-01-global).
What is right today passes; each bug the review found is an expectedFailure with its id (B-xx of the report) in the
docstring: the fix takes the decorator away."""
import json, os, subprocess, unittest

from tests.unit import helpers as H
import dumpscan, svabuild
import wavemcp as W

# one design with the odd names a dump may have: a signal named as a sibling scope (top.a, top.a.x), an empty scope, a scope of
# scopes only, a scope opened twice, escaped names with dots, an array's elements, one net under three paths, a vector bit by
# bit (apart and glued), names apart by their case only, a struct with a union in it
ODD = '''$timescale 1ns $end
$scope module top $end
$var wire 1 ! clk $end
$var wire 1 " a $end
$scope module a $end
$var wire 1 # x $end
$upscope $end
$scope module empty $end
$upscope $end
$scope module only_scopes $end
$scope module leaf $end
$var wire 8 $ d [7:0] $end
$upscope $end
$upscope $end
$scope module twice $end
$var wire 1 % p $end
$upscope $end
$scope module twice $end
$var wire 1 & q $end
$upscope $end
$scope module esc $end
$var wire 1 ' \\foo.bar $end
$var wire 1 ( \\a[3] $end
$var wire 1 * plain $end
$upscope $end
$scope module \\esc.mod $end
$var wire 1 + y $end
$upscope $end
$scope module dots $end
$var wire 8 - mem[1] [7:0] $end
$var wire 8 . mem[2] [7:0] $end
$var wire 3 / w[2:0] $end
$upscope $end
$scope module al1 $end
$var wire 1 ! clk $end
$upscope $end
$scope module al2 $end
$var wire 1 ! clk_i $end
$upscope $end
$scope module bits $end
$var wire 1 0 b [0] $end
$var wire 1 1 b [1] $end
$var wire 1 2 b [2] $end
$var wire 1 3 g[0] $end
$var wire 1 4 g[1] $end
$upscope $end
$scope module Case $end
$var wire 1 5 s $end
$upscope $end
$scope module case $end
$var wire 1 6 s $end
$upscope $end
$scope module st $end
$scope struct pkt $end
$var wire 8 ; hdr [7:0] $end
$var wire 1 < vld $end
$scope union u $end
$var wire 8 = raw [7:0] $end
$upscope $end
$upscope $end
$upscope $end
$upscope $end
$enddefinitions $end
#0
0!
0"
0#
b0 $
0%
0&
0'
0(
0*
0+
b0 -
b0 .
b0 /
00
01
02
03
04
05
06
b0 ;
0<
b0 =
''' + ''.join(f'#{5 * t}\n{t % 2}!\n' + (f'{(t // 4) % 2}"\n' if t % 4 == 0 else '') + (f'{(t // 8) % 2}#\n{(t // 8) % 2}1\n' if t % 8 == 0 else '')
              for t in range(1, 41)) + '#205\n'
ODD_SIGNALS = 22   # its paths: b and g one vector each


def wide(scopes, per, tail=''):
    """top with `scopes` modules u000… of `per` signals each (every third a bus), then `tail` (more of the header)."""
    out, n = ['$timescale 1ns $end', '$scope module top $end', '$var wire 1 ! clk $end'], 0
    codes = []
    for s in range(scopes):
        out.append(f'$scope module u{s:03d} $end')
        for i in range(per):
            n += 1
            c, k = '', n
            while True:
                c += chr(34 + k % 93)
                k //= 93
                if not k:
                    break
            codes.append((c, i % 3 == 0))
            out.append(f'$var wire {8 if i % 3 == 0 else 1} {c} sig_{i:05d}{" [7:0]" if i % 3 == 0 else ""} $end')
        out.append('$upscope $end')
    out += [tail.strip()] * bool(tail) + ['$upscope $end', '$enddefinitions $end', '#0', '0!'] + [f'b0 {c}' if bus else f'0{c}' for c, bus in codes]
    return '\n'.join(out + ['#5', '1!', '#10', '0!', '#15', '1!', '#20', '0!', '']) + '\n'


class Scopes(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.d = H.tmp()
        cls.odd = H.vcd(cls.d.name, '', ODD, 'odd.vcd')
        cls.wide = H.vcd(cls.d.name, '', wide(1, 6000), 'wide.vcd')
        cls.many = H.vcd(cls.d.name, '', wide(60, 3, '$scope module zmon $end\n$var wire 1 ! tap $end\n$upscope $end'), 'many.vcd')
        cls.sva = svabuild.find_bin()

    @classmethod
    def tearDownClass(cls):
        cls.d.cleanup()

    def fst(self, vcd):
        if not self.sva:
            H.skip(self, 'no sva CLI')
        out = os.path.splitext(vcd)[0] + '.fst'
        if not os.path.isfile(out):
            subprocess.run([self.sva, 'fst', vcd, '--out', out, '-q'], check=True, capture_output=True)
        return out

    def ask(self, tool, dump=None, **a):
        text, err = W.call(tool, {'dump': dump or self.odd, **a})
        self.assertFalse(err, text)
        return json.loads(text)

    def refused(self, tool, dump=None, **a):
        text, err = W.call(tool, {'dump': dump or self.odd, **a})
        self.assertTrue(err, text)
        return text

    def paths(self, dump=None, **a):
        return [r[0] for r in self.ask('wave_signals', dump, **a)['signals']]

    # ---------------- right today ----------------
    def test_a_scope_lists_its_signals_under_it(self):
        self.assertEqual(self.ask('wave_signals', scope='top.a'), {'total': 1, 'scope': 'top.a', 'own': 1, 'all': 1, 'scopes': 0,
                                                                   'columns': ['path', 'width', 'changes', 'extra'], 'signals': [['x', 1, 5, '']]})
        self.assertEqual(self.paths(scope='top', depth=1), ['clk', 'a'])   # the signal a beside the scope a
        self.assertEqual(self.paths(scope='top.only_scopes'), ['leaf.d'])
        self.assertEqual(self.paths(scope='top.only_scopes', depth=1), [])
        self.assertEqual(self.paths(scope='top.twice'), ['p', 'q'])   # a scope opened twice: one scope
        self.assertEqual(self.paths(scope='top.'), self.paths(scope='top'))   # a dot at its end
        self.assertEqual(self.paths(scope='top.st.pkt'), ['hdr', 'vld', 'u.raw'])   # a struct's members, each a signal

    def test_the_counts_of_wave_info_are_with_the_scopes_under(self):
        sc = dict(self.ask('wave_info')['scopes'])
        self.assertEqual((sc['top'], sc['top.a'], sc['top.only_scopes'], sc['top.only_scopes.leaf'], sc['top.twice'], sc['top.st.pkt']),
                         (ODD_SIGNALS, 1, 1, 1, 2, 3))
        self.assertEqual(self.ask('wave_info')['signals'], ODD_SIGNALS)
        for s, n in sc.items():   # the same number wave_signals counts under each
            if s != '…':
                self.assertEqual(self.ask('wave_signals', scope=s, limit=1)['total'], n, s)

    def test_a_long_list_in_pages(self):
        first = self.ask('wave_signals', self.wide, scope='top.u000')
        self.assertEqual((first['total'], len(first['signals']), first['next_offset']), (6000, 200, 200))
        got, off, calls = [], 0, 0
        while off is not None:
            r = self.ask('wave_signals', self.wide, scope='top.u000', limit=1500, offset=off)
            got, off, calls = got + r['signals'], r.get('next_offset'), calls + 1
        self.assertEqual((calls, len(got), len({r[0] for r in got}), got[0][0], got[-1][0]), (4, 6000, 6000, 'sig_00000', 'sig_05999'))
        last = self.ask('wave_signals', self.wide, scope='top.u000', offset=5999, limit=1)
        self.assertEqual((last['signals'], 'next_offset' in last), ([['sig_05999', 1, 0, '']], False))
        past = self.ask('wave_signals', self.wide, scope='top.u000', offset=6000)
        self.assertEqual((past['total'], past['signals'], 'next_offset' in past), (6000, [], False))
        self.assertIn('"limit" is a positive number', self.refused('wave_signals', self.wide, limit=0))

    def test_a_pattern_is_a_glob_never_a_regular_expression(self):
        for pat in ('.*', '[0-9]+', '(', '(?P<x', 'a{2}'):
            self.assertEqual(self.ask('wave_signals', pattern=pat)['total'], 0, pat)
        self.assertEqual(self.paths(pattern='\\'), ['top.esc.\\foo.bar', 'top.esc.\\a[3]', 'top.\\esc.mod.y'])
        self.assertEqual(self.paths(pattern='mem[*]'), ['top.dots.mem.[1]', 'top.dots.mem.[2]'])
        self.assertEqual(self.paths(pattern='*.S'), ['top.Case.s', 'top.case.s'])   # a pattern: either case
        self.assertIn('no scope TOP', self.refused('wave_signals', scope='TOP'))   # a scope: its own case

    def test_one_net_under_three_paths(self):
        self.assertEqual([r[:3] for r in self.ask('wave_signals', pattern='clk*')['signals']],
                         [['top.clk', 1, 40], ['top.al1.clk', 1, 40], ['top.al2.clk_i', 1, 40]])
        self.assertEqual([c['name'] for c in self.ask('wave_info')['clocks']], ['top.clk'])   # a clock once per net
        self.assertEqual(self.ask('wave_values', signals='clk', at=5)['notes'], ['clk = top.clk (+1 deeper)'])

    def test_a_vector_declared_bit_by_bit_is_one_signal(self):
        self.assertEqual([r[:3] for r in self.ask('wave_signals', scope='top.bits')['signals']], [['b', 3, 5], ['g', 2, 0]])
        self.assertEqual(self.ask('wave_values', signals=['b[1]', 'b', 'g[1]'], at=45)['rows'], [[45, '1', '2', '0']])

    def test_names_as_the_tools_take_them(self):
        ok = lambda s, **a: self.ask('wave_values', signals=s, at=0, **a)['rows']
        for s in ('\\foo.bar', 'esc.\\foo.bar', '\\a[3]', 'mem[1]', 'mem.[1]', 'y', '\\esc.mod.y', 'pkt.hdr', 'u.raw', 'top.a', 'a.x'):
            self.assertEqual(len(ok(s)), 1, s)
        self.assertIn('ambiguous: top.Case.s, top.case.s', self.refused('wave_values', signals='s', at=0))
        self.assertEqual(len(ok('s', scope='top.Case')), 1)
        self.assertIn('no signal "pkt"', self.refused('wave_values', signals='pkt', at=0))   # a struct: its members only

    def test_a_vcd_and_its_fst_answer_alike(self):
        fst = self.fst(self.odd)
        same = lambda tool, **a: self.assertEqual(
            {k: v for k, v in self.ask(tool, **a).items() if k != 'file'}, {k: v for k, v in self.ask(tool, fst, **a).items() if k != 'file'}, (tool, a))
        same('wave_info')
        for a in ({}, {'active': True}, {'depth': 2}, {'scope': 'top', 'depth': 1}, {'scope': 'top.esc'}, {'scope': 'top.\\esc.mod'}, {'scope': 'top.dots'},
                  {'scope': 'top.bits'}, {'scope': 'top.st'}, {'pattern': '*'}, {'pattern': 'clk'}, {'pattern': '\\'}, {'limit': 3, 'offset': 5}):
            same('wave_signals', **a)
        same('wave_find', signal='x', edge='rise')
        same('wave_find', expr='x', scope='top.a')
        same('wave_signals', scope='top.empty')   # an empty scope: a scope of the dump (B-32)
        for a in ({'scope': 'top.a.x'}, {'scope': 'nosuch'}, {'scope': 'top.Cas'}):
            self.assertEqual(self.refused('wave_signals', **a), self.refused('wave_signals', fst, **a))

    # ---------------- the review's findings ----------------
    def test_a_pattern_stays_under_its_scope(self):
        """B-23: "signals": ["*"] (or any pattern that starts with *) with a scope answers the signals of the whole dump:
        Wave.expand matches the pattern against the full path too."""
        got = self.ask('wave_values', signals=['*clk*'], scope='top.al1', at=0)['columns'][1:]
        self.assertEqual(got, ['top.al1.clk'])

    def test_a_small_scope_of_a_large_dump_by_a_star(self):
        """B-23: the scope's 3 signals asked by "*": refused, "matches 241 signals, at most 200": the whole dump counted."""
        w = H.vcd(self.d.name, '', wide(80, 3), 'eighty.vcd')
        self.assertEqual(len(self.ask('wave_values', w, signals=['*'], scope='top.u000', at=0)['columns']), 4)

    def test_depth_counts_an_array_element_at_its_arrays_level(self):
        """B-31: wave_signals depth counts the dots of the path: the elements of an array (mem.[1]) and an escaped name with a dot
        (\\foo.bar) are left out of their own scope's list at depth 1 (common.depth is the rule elsewhere)."""
        self.assertEqual(self.paths(scope='top.dots', depth=1), ['mem.[1]', 'mem.[2]', 'w'])
        self.assertEqual(self.paths(scope='top.esc', depth=1), ['\\foo.bar', '\\a[3]', 'plain'])

    def test_the_hint_of_an_unknown_scope_names_scopes_near_it(self):
        """B-26: "there is:" lists the first six paths of that depth by name, signals among them (top.clk), not the scopes
        near the one asked (top.Cas -> top.Case, top.case), nor the right case of it."""
        e = self.refused('wave_signals', scope='top.Cas')
        self.assertIn('top.Case', e)
        self.assertIn('top.case', e)
        self.assertNotIn('top.clk', self.refused('wave_signals', self.wide, scope='top.nosuch'))

    def test_a_signals_path_as_the_scope_is_said(self):
        """B-26: "scope": a signal's path: "no scope top.a.x in the dump (there is: … top.a.x …)": the signal itself named as
        what there is, and no word that it is a signal (its scope: top.a)."""
        e = self.refused('wave_signals', scope='top.a.x')
        self.assertIn('signal', e)
        self.assertNotIn('there is: top.Case.s', e)

    def test_a_scope_the_dump_has_not_got_is_an_error_everywhere(self):
        """B-24: USAGE: "a scope the dump has not got is an error": wave_values takes a full path under an unknown scope, and
        wave_find's expression is read "from above it" (top.x for scope top.nosuch) with a note."""
        self.refused('wave_values', signals='top.a.x', scope='top.nosuch', at=0)
        self.refused('wave_find', expr='a', scope='top.nosuch')

    def test_an_empty_scope_is_a_scope_of_the_dump(self):
        """B-32: $scope module empty with nothing in it: "no scope top.empty in the dump" (dumpscan keeps it in modules)."""
        self.assertEqual(self.ask('wave_signals', scope='top.empty')['total'], 0)

    def test_wave_find_refuses_a_pattern_of_several_signals_in_words(self):
        """B-33: wave_find "signal": "*": "ValueError: too many values to unpack (expected 1)"."""
        with H.stderr():   # (its trace, the server's log)
            e = self.refused('wave_find', signal='clk*', edge='rise')
        self.assertNotIn('ValueError', e)

    def test_a_pattern_under_a_scope_with_a_dot_at_its_end(self):
        """B-34: "scope": "top.a." takes a name (common.pick strips the dot) and refuses a pattern: Wave.expand does not."""
        self.assertEqual(self.ask('wave_values', signals='x', scope='top.a.', at=0)['columns'], ['t', 'x'])
        self.assertEqual(self.ask('wave_values', signals=['x*'], scope='top.a.', at=0)['columns'], ['t', 'top.a.x'])

    def test_a_list_too_long_for_one_answer_is_cut_with_next_offset(self):
        """B-25: wave_signals with a limit whose rows pass MAX_TEXT (60000 characters; 6000 signals: about 2800 rows) is refused
        whole ("narrow the window (from / to), the signals, or lower "limit""): no total, no number that fits."""
        r = self.ask('wave_signals', self.wide, scope='top.u000', limit=10000)
        self.assertEqual(r['total'], 6000)
        self.assertEqual(r['next_offset'], len(r['signals']))

    def test_the_changes_of_wave_info_count_a_net_once(self):
        """B-35: wave_info "changes" adds every path's count: a net under three paths (clk) is counted three times
        (here 140, the dump's nets change 60 times)."""
        self.assertEqual(self.ask('wave_info')['changes'], 40 + 10 + 5 + 5)   # clk, a, a.x, b's bit 1

    def test_wave_info_lists_an_escaped_scope(self):
        """B-28: the scope \\esc.mod (an escaped name with a dot) is in wave_signals ("scope": "top.\\esc.mod") and on the page,
        not among wave_info's scopes: svabuild.split_path takes an escaped name to the end of the path."""
        self.assertIn('top.\\esc.mod', dict(self.ask('wave_info')['scopes']))

    def test_wave_info_shows_the_second_level_before_the_third(self):
        """B-27: the scopes of three levels sorted by name and cut at 40: a module with many children (top.u000 … its own
        scopes) hides its siblings; here top.zmon, of the second level, is behind "…"."""
        w = H.vcd(self.d.name, '', wide(0, 0, '$scope module dut $end\n' + ''.join(
            f'$scope module s{i:02d} $end\n$var wire 1 ! c{i} $end\n$upscope $end\n' for i in range(45)) +
            '$upscope $end\n$scope module zmon $end\n$var wire 1 ! tap $end\n$upscope $end'), 'deep.vcd')
        self.assertIn('top.zmon', dict(self.ask('wave_info', w)['scopes']))

    def test_a_bit_of_a_vector_declared_bit_by_bit_is_found(self):
        """B-36: the dump declares b [0] … b [2] and g[0], g[1]; wave_values takes "g[1]", wave_signals "pattern": "g[1]"
        finds nothing (the vector g is not named)."""
        self.assertEqual(self.paths(pattern='g[1]'), ['top.bits.g'])


class Dumpscan(unittest.TestCase):
    def test_the_scope_kinds_and_the_modules_are_read(self):
        with H.tmp() as d:
            r = dumpscan.read(H.vcd(d, '', ODD), None)
            self.assertEqual(r.scopes, {'top.st.pkt': 'struct', 'top.st.pkt.u': 'union'})
            self.assertTrue({'top', 'top.empty', 'top.only_scopes', 'top.\\esc.mod', 'top.twice'} <= r.modules)
            self.assertEqual(r.vars['top.al1.clk'].members, r.vars['top.clk'].members)   # one id code: one net

    def test_the_rate_is_per_microsecond(self):
        """B-30: dumpscan.stats multiplies the span (ps already) by the timescale again: a 1 ns dump's "per µs" is a
        thousandth of the truth (40 changes in 205 ns: 195 per µs, said 0.195)."""
        with H.tmp() as d:
            s = dumpscan.stats(dumpscan.read(H.vcd(d, '', ODD), 'count'))
            self.assertAlmostEqual(next(b['rate'] for b in s['busiest'] if b['path'] == 'top.clk'), 40 / 0.205, places=1)

    def test_a_header_cut_off_names_the_file(self):
        """B-37: _header's error "no $enddefinitions" names the last variable ("tb.s: no $enddefinitions"), not the file:
        its argument `path` is assigned in the loop."""
        with self.assertRaises(dumpscan.WaveError) as e:
            dumpscan.read(H.fixture('noend'), None)
        self.assertIn('noend.vcd', str(e.exception))

    def test_a_vector_written_again_in_fewer_digits_is_no_change(self):
        """B-38: b0001 then b1 (the same value, its zeros left out): a VCD's count is 1, wave_changes and the dump's FST say 0
        (tests/unit/vcd/split.vcd tb.y): wave_signals "changes" and "active" differ between a VCD and its FST."""
        self.assertEqual(dumpscan.read(H.fixture('split'), 'count').changes['tb.y'], 0)

    def test_a_port_is_a_wire_in_the_fst_and_said(self):
        """B-38, by design: $var port is "port" from the VCD, a wire from its FST: an FST's port is an extended VCD's 3n+2 bits
        (fstapi), which its readers (wellen, GTKWave) would take as such; sva fst writes the wire of its width and says so."""
        if not svabuild.find_bin():
            H.skip(self, 'no sva CLI')
        with H.tmp() as d:
            fst = os.path.join(d, 'port.fst')
            r = subprocess.run([svabuild.find_bin(), 'fst', H.fixture('port'), '--out', fst], check=True, capture_output=True, text=True)
            self.assertIn('$var port p: written as a wire', r.stdout + r.stderr)
            a, b = dumpscan.read(H.fixture('port'), None).vars['tb.p'], dumpscan.read(fst, None).vars['tb.p']
            self.assertEqual((a.kind, b.kind, a.width, b.width), ('port', 'wire', 1, 1))
