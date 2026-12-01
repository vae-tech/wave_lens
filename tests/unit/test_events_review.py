"""tools/wavemcp.py wave_events, the cases the review of 2026-11-21 (docs/reviews/review-2026-11-21-wave-events) added: the
windows at the dump's ends, a falling clock, a clock that starts late, a sequence with a range, no match, a VCD and its FST
alike, the cut by bytes walked by its cursor against the file of every window, pick with a cursor, the shapes counted, enum
labels, an assertion's passes, values and slices, more signals than a window holds, an event listed in part, the page of a
signal's edge and of a value, the note of a large VCD. Each dump is written from its values per cycle: the answers are read off
the lists. The class Bugs and the tests marked "fixed: B-nn" are the bugs of that review (their ids in the report), each
failing before its fix."""
import json, os, random, subprocess, unittest
from unittest import mock

from tests.unit import helpers as H
import svabuild
import viewedit as E
import wavemcp as W


def cycle_vcd(path, sigs, n, first=5, per=10, widths=None, scopes=None):
    """A VCD of n cycles of tb.clk (rising at first + per k, falling half a cycle later); sigs {name: [the value sampled at
    cycle k]}: a value is set 3 ns before the edge that first samples it (cycle 0's at #0); widths {name: bits} (1), scopes
    {name: 'u'} a module under tb (tb itself)."""
    widths, scopes = widths or {}, scopes or {}
    code = {s: chr(34 + i) for i, s in enumerate(sigs)}
    line = lambda s, v: f'{v}{code[s]}' if widths.get(s, 1) == 1 else f'b{v:b} {code[s]}' if isinstance(v, int) else f'b{v} {code[s]}'
    ev = {0: ['0!']}
    for k in range(n):
        ev.setdefault(first + per * k, []).append('1!')
        ev.setdefault(first + per * k + per // 2, []).append('0!')
    for s, vs in sigs.items():
        prev = None
        for k, v in enumerate(vs):
            if v != prev:
                ev.setdefault(first + per * k - 3 if k else 0, []).append(line(s, v))
                prev = v
    var = lambda s: f'$var wire {widths.get(s, 1)} {code[s]} {s} $end\n'
    head = '$timescale 1ns $end\n$scope module tb $end\n$var wire 1 ! clk $end\n' + ''.join(var(s) for s in sigs if s not in scopes)
    for m in dict.fromkeys(scopes.values()):
        head += f'$scope module {m} $end\n' + ''.join(var(s) for s in sigs if scopes.get(s) == m) + '$upscope $end\n'
    with open(path, 'w', encoding='utf-8') as f:
        f.write(head + '$upscope $end\n$enddefinitions $end\n' + ''.join(f'#{t}\n' + ''.join(x + '\n' for x in ev[t]) for t in sorted(ev)) +
                f'#{first + per * n}\n')
    return path


class Case(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.d = H.tmp()
        cls.make()

    @classmethod
    def tearDownClass(cls):
        cls.d.cleanup()

    @classmethod
    def path(cls, name):
        return os.path.join(cls.d.name, name)

    def call(self, dump=None, **a):
        text, err = W.call('wave_events', {'dump': dump or self.vcd, **a})
        self.assertFalse(err, text)
        return json.loads(text)

    def error(self, dump=None, **a):
        text, err = W.call('wave_events', {'dump': dump or self.vcd, **a})
        self.assertTrue(err, text)
        return text


@H.needs(svabuild.find_bin(), 'no sva CLI')
class Windows(Case):
    """30 cycles (edges at 5 + 10 k): a sampled 1 at cycles 0, 1 (the dump's start), 10, 11, 12 and 28, 29 (its end); b at 12;
    d (12 bits) 0 at 0..4, 3 at 5..9, 0xAB at 10..19, 0x100 from 20."""
    @classmethod
    def make(cls):
        a = [1, 1] + [0] * 8 + [1, 1, 1] + [0] * 15 + [1, 1]
        b = [0] * 12 + [1] + [0] * 17
        d = [0] * 5 + [3] * 5 + [0xAB] * 10 + [0x100] * 10
        cls.vcd = cycle_vcd(cls.path('w.vcd'), {'a': a, 'b': b, 'd': d}, 30, widths={'d': 12})

    def test_windows_cut_at_the_dumps_ends(self):
        r = self.call(expr='a', signals='a b d', before=2, after=4)
        # cycles 0..4 (nothing before the first), 8..14, 26..29 (nothing after the last)
        self.assertEqual(r['windows'], [[1, 0, 5, 2, 1, '|11000', '|00000', '|0*5'], [2, 10, 105, 3, 2, '00|11100', '00|00100', '3*2|AB*5'],
                                        [3, 28, 285, 2, 3, '00|11', '00|00', '100*2|100*2']])
        self.assertEqual((r['events']['e'], r['kept'], r['complete']), ({'expr': 'a', 'cycles': 7, 'occurrences': 3}, {'parts': 3, 'cycles': 16, 'of': 30}, True))

    def test_at_end_and_span_at_the_ends(self):
        r = self.call(expr='a', signals='a d', before=2, after=4, at='end', shapes=False)
        # round the last cycle of each (1, 12, 29): 0..5, 10..16, 27..29; the row's cycle and t stay its first cycle's
        self.assertEqual(r['windows'], [[1, 0, 5, 2, '1|10000', '0|0*4 3'], [2, 10, 105, 3, '11|10000', 'AB*2|AB*5'], [3, 28, 285, 2, '01|1', '100*2|100']])
        r = self.call(expr='a', signals='a', before=2, after=4, at='span', shapes=False)
        # no | after the last cycle of the dump (nothing after it)
        self.assertEqual(([x[4] for x in r['windows']], r['kept']), (['|11|0000', '00|111|0000', '00|11'], {'parts': 3, 'cycles': 19, 'of': 30}))

    def test_windows_that_touch_are_one_part(self):
        # $rose(a) at 0, 10, 28: with 9 after and 0 before, 0..9 and 10..19 touch: one part of 20 cycles, and 28..29
        r = self.call(expr='$rose(a)', signals='a', before=0, after=9, format='none')
        self.assertEqual((r['occurrences'], r['kept']), (3, {'parts': 2, 'cycles': 22, 'of': 30}))

    def test_a_falling_clock(self):
        # the falling edges at 10 + 10 k see the same values: the same cycles, their times the falling edges'
        r = self.call(expr='a', signals='a d', before=1, after=1, edge='negedge', shapes=False)
        self.assertEqual((r['edge'], r['windows']), ('negedge', [[1, 0, 10, 2, '|11', '|0*2'], [2, 10, 110, 3, '0|11', '3|AB*2'], [3, 28, 290, 2, '0|11', '100|100*2']]))

    def test_a_sequence_with_a_range(self):
        # a ##[1:3] b: b at 12 only, a at 10, 11 (and 12: b a cycle later is 0): two matches, each to cycle 12
        r = self.call(expr='a ##[1:3] b', signals='a b', before=1, after=1, at='span')
        self.assertEqual(r['events']['e'], {'expr': 'a ##[1:3] b', 'occurrences': 2})
        self.assertEqual([x[:4] + x[5:] for x in r['windows']], [[1, 10, 105, 3, '0|111|0', '0|001|0'], [2, 11, 115, 2, '1|11|0', '0|01|0']])
        self.assertEqual(r['kept'], {'parts': 1, 'cycles': 5, 'of': 30})

    def test_no_match(self):
        r = self.call(expr='b && !b', signals='a b')
        self.assertEqual((r['occurrences'], r['windows'], r['complete'], r['kept'], r['shapes']['rows'], 'truncated' in r),
                         (0, [], True, {'parts': 0, 'cycles': 0, 'of': 30}, [], False))

    def test_a_window_of_time(self):
        r = self.call(expr='a', signals='a', before=1, after=1, **{'from': 100, 'to': 200})
        self.assertEqual(([x[1] for x in r['windows']], r['searched']), ([10], {'from': 100, 'to': 200, 'cycles': 10}))
        r = self.call(events=[{'signal': 'a', 'edge': 'rise'}], signals='a', before=1, after=1, **{'from': 100, 'to': 200})
        self.assertEqual([x[1:4] for x in r['windows']], [[10, 102, 1]])   # its t: the change's, the cycle: the edge that sees it

    def test_edges_values_and_a_slice(self):
        r = self.call(events=[{'signal': 'a', 'edge': 'fall'}], signals='a', before=1, after=1)
        self.assertEqual([x[1:4] + x[5:] for x in r['windows']], [[2, 22, 1, '1|00'], [13, 132, 1, '1|00']])
        r = self.call(events=[{'signal': 'd', 'edge': 'change'}], signals='d', before=1, after=1)
        self.assertEqual([x[1:] for x in r['windows']], [[5, 52, 1, '0|3*2'], [10, 102, 1, '3|AB*2'], [20, 202, 1, 'AB|100*2']])
        # a value it has from the start: the first cycle; again later: the edge that first sees it
        r = self.call(events=[{'signal': 'd', 'value': 0}], signals='d', before=1, after=1)
        self.assertEqual([x[1:] for x in r['windows']], [[0, 0, 1, '|0*2']])
        r = self.call(events=[{'signal': 'd[0]', 'edge': 'rise'}], signals='d[0]', before=1, after=1)   # 0 -> 3 at cycle 5, 0x100 -> … none
        self.assertEqual((r['events']['e'], [x[1] for x in r['windows']]), ({'signal': 'tb.d[0]', 'edge': 'rise', 'occurrences': 1}, [5]))

    def test_a_radix(self):
        r = self.call(expr='b', signals='d', before=3, after=8, radix='dec')
        self.assertEqual((r['windows'][0][4], 'hex' in r['window']['wave']), ('3 171*2|171*8 256', False))

    def test_shapes_counted_over_every_occurrence(self):
        # $rose(a) at 0, 10, 28 with one cycle each side: 0 is cut at the start (its own shape), 10 and 28 alike
        r = self.call(expr='$rose(a)', signals='a b', before=1, after=1, limit=1)
        self.assertEqual(r['shapes']['rows'], [[2, 10, 28, '0|11', '0|00'], [1, 0, 0, '|11', '|00']])   # the most first; first and last cycle
        self.assertEqual((len(r['windows']), r['windows'][0][4]), (1, 2))   # the shapes of all three, one window given: the shape 2
        r = self.call(expr='$rose(a)', signals='a b', before=1, after=1, pick={'shape': 1})
        self.assertEqual(([x[0] for x in r['windows']], r['picked'], r['complete']), ([2, 3], 2, True))
        r = self.call(expr='$rose(a)', signals='a b d', before=1, after=1, shapes={'by': ['d'], 'top': 1}, format='none')
        self.assertEqual((r['shapes']['by'], r['shapes']['n'], len(r['shapes']['rows']), r['shapes']['more']), (['d'], 3, 1, 2))
        self.assertIn('"by"', self.error(expr='a', signals='a', shapes={'by': ['b']}))   # not a signal of the windows

    def test_pick_with_a_cursor(self):
        r = self.call(expr='a', signals='a', pick={'n': [1, 3]}, limit=1)
        self.assertEqual(([x[0] for x in r['windows']], r['picked'], r['truncated']),
                         ([1], 2, {'why': 'limit', 'windows_given': 1, 'windows_left': 1, 'next': {'cursor': 'c:1'}}))
        r = self.call(expr='a', signals='a', pick={'n': [1, 3]}, limit=1, cursor='c:1')
        self.assertEqual(([x[0] for x in r['windows']], r['complete']), ([3], True))   # its own number, not the place among the picked

    def test_a_vcd_and_its_fst(self):
        fst = self.path('w.fst')
        subprocess.run([svabuild.find_bin(), 'fst', self.vcd, '--out', fst], check=True, capture_output=True)
        for a in ({'expr': 'a', 'signals': 'a b d'}, {'events': [{'signal': 'd', 'edge': 'change'}, {'expr': 'a ##[1:3] b'}], 'signals': ['tb.*'], 'at': 'span'},
                  {'expr': 'b', 'signals': [{'scope': 'tb', 'active': 2}], 'format': 'table'}, {'expr': 'b', 'signals': 'd a', 'format': 'changes'},
                  {'events': [{'signal': 'd', 'value': '0xAB'}], 'format': 'none'}):
            self.assertEqual(self.call(**a), self.call(fst, **a), a)

    def test_a_clock_given_and_an_event_of_a_signal(self):
        r = self.call(events=[{'signal': 'b', 'edge': 'rise'}], clock='tb.clk', signals='b', before=0, after=0)
        self.assertEqual((r['clock'], r['scope'], [x[1] for x in r['windows']]), ('tb.clk', 'tb', [12]))


@H.needs(svabuild.find_bin(), 'no sva CLI')
class LateClock(Case):
    """The clock's first rising edge at 105 (the signals have values before it): the cycles count from that edge."""
    @classmethod
    def make(cls):
        cls.vcd = cycle_vcd(cls.path('l.vcd'), {'req': [1 if k in (5, 6, 15) else 0 for k in range(30)], 'ack': [1 if k in (7, 16) else 0 for k in range(30)]},
                            30, first=105)

    def test_the_cycles_count_from_the_first_edge(self):
        r = self.call(expr='req', signals='req ack', before=1, after=2)
        self.assertEqual([x[:4] + x[5:] for x in r['windows']], [[1, 5, 155, 2, '0|110', '0|001'], [2, 15, 255, 1, '0|100', '0|010']])
        r = self.call(events=[{'signal': 'req', 'edge': 'rise'}], signals='req', before=5, after=0, shapes=False)
        self.assertEqual(r['windows'][0], [1, 5, 152, 1, '00000|1'])   # five cycles before: from cycle 0, the edge at 105


@H.needs(svabuild.find_bin(), 'no sva CLI')
class Paging(Case):
    """600 occurrences (a at every fifth of 3000 cycles), two buses of 32 random bits: an answer holds some 70 windows."""
    @classmethod
    def make(cls):
        rnd = random.Random(7)
        n = 3000
        cls.vcd = cycle_vcd(cls.path('p.vcd'), {'a': [1 if k % 5 == 0 else 0 for k in range(n)], 'd': [rnd.randrange(1 << 32) for _ in range(n)],
                                                'e': [rnd.randrange(1 << 32) for _ in range(n)]}, n, widths={'d': 32, 'e': 32})

    def test_the_cut_by_bytes_walked_loses_and_repeats_nothing(self):
        j = self.path('all.json')
        r = self.call(expr='a', signals='a d e', before=3, after=6, out=j)
        self.assertEqual((r['occurrences'], r['windows_written'], r['complete'], 'windows' in r), (600, 600, True, False))
        whole = H.load(j)
        self.assertEqual(([x[0] for x in whole['windows']], whole['complete']), (list(range(1, 601)), True))
        got, cur, calls = [], None, 0
        while True:
            text, err = W.call('wave_events', {'dump': self.vcd, 'expr': 'a', 'signals': 'a d e', 'before': 3, 'after': 6, 'limit': 1000,
                                               **({'cursor': cur} if cur else {})})
            self.assertFalse(err, text)
            x = json.loads(text)
            calls += 1
            got += x['windows']
            if 'truncated' not in x:
                self.assertTrue(x['complete'])
                break
            t = x['truncated']
            self.assertEqual((t['why'], x['complete'], t['windows_given'], t['windows_left']), ('bytes', False, len(x['windows']), 600 - len(got)))
            self.assertLess(len(text), W.EVENTS_BYTES + 200)   # cut at a window's end, the note of the cut after it
            cur = t['next']['cursor']
            self.assertLess(calls, 50)
        self.assertGreater(calls, 3)
        self.assertEqual(got, whole['windows'])

    def test_one_window_past_the_cut_is_given_whole(self):
        r = self.call(expr='a', signals='a d e', before=500, after=500, limit=3)
        self.assertEqual((len(r['windows']), r['truncated']['why'], r['truncated']['next']), (1, 'bytes', {'cursor': 'c:1'}))


@H.needs(svabuild.find_bin(), 'no sva CLI')
class Labels(Case):
    """state (3 bits) with an enum of the types file beside the dump; an assertion with passes and a failure."""
    @classmethod
    def make(cls):
        st = [0] * 5 + [1] * 2 + [2] + [0] * 7 + [1] + [2] + [0] * 13
        cls.vcd = cycle_vcd(cls.path('e.vcd'), {'req': [1 if k in (5, 6, 15, 22) else 0 for k in range(30)],
                                                'ack': [1 if k in (7, 16) else 0 for k in range(30)], 'state': st}, 30, widths={'state': 3})
        with open(cls.path('e.types.json'), 'w', encoding='utf-8') as f:
            json.dump({'wavelens': 'types', 'version': 1, 'producer': {'tool': 'x', 'by': 'hand', 'root': '/*', 'date': '2026-11-21T12:00:00'},
                       'instances': {'tb': 'tb'},
                       'describe': {'tb.state': 'Verilog enum: (2 downto 0) [3 enumeration values]\n  (IDLE=0,WAIT_ACK=1,DONE=2)'}}, f)
        cls.sv = cls.path('p.sv')
        with open(cls.sv, 'w', encoding='utf-8') as f:
            f.write('module tb;\n a_ra: assert property (@(posedge clk) $rose(req) |-> ##[1:2] ack);\nendmodule\n')

    def test_enum_labels_in_the_strings_and_the_shapes(self):
        r = self.call(expr='req', signals='req state', before=1, after=3)
        self.assertEqual(r['shapes']['by'], ['req', 'state'])   # an enum is of the shapes, a plain bus is not
        self.assertEqual([x[5:] for x in r['windows']], [['0|1100', 'IDLE|WAIT_ACK*2 DONE IDLE'], ['0|1000', 'IDLE|WAIT_ACK DONE IDLE*2'], ['0|1000', 'IDLE|IDLE*4']])
        r = self.call(events=[{'signal': 'state', 'value': 'DONE'}], signals='state', before=1, after=1)   # a value by its label
        self.assertEqual(([x[1] for x in r['windows']], r['shapes']['rows']), ([7, 16], [[2, 7, 16, 'WAIT_ACK|DONE IDLE']]))
        r = self.call(expr='state == DONE', signals='state', before=0, after=0, shapes=False)   # a label in an expression
        self.assertEqual([x[1:] for x in r['windows']], [[7, 75, 1, '|DONE'], [16, 165, 1, '|DONE']])

    def test_an_assertions_passes_and_its_failure(self):
        # $rose(req) at 5 (ack at 7), 15 (ack at 16), 22 (none by 24: fails there)
        r = self.call(events=[{'assert': 'a_ra@tb', 'result': 'pass'}], sva=[self.sv], signals='req ack', before=1, after=1, at='span')
        self.assertEqual((r['events']['e']['occurrences'], [x[1:4] + x[5:] for x in r['windows']]),
                         (2, [[5, 55, 3, '0|110|0', '0|001|0'], [15, 155, 2, '0|10|0', '0|01|0']]))
        r = self.call(events=[{'name': 'f', 'assert': 'a_ra'}, {'name': 'r', 'expr': '$rose(req)'}], sva=self.sv, signals='req', before=0, after=2, shapes=False)
        self.assertEqual((r['events']['f']['scope'], [x[:5] for x in r['windows']]),   # no @scope: the call's; one cycle: the shorter first
                         ('tb', [[1, 'r', 5, 55, 1], [2, 'r', 15, 155, 1], [3, 'r', 22, 225, 1], [4, 'f', 22, 225, 3]]))
        self.assertIn('no assertion', self.error(events=[{'assert': 'a_zz@tb'}], sva=[self.sv], signals='req'))
        self.assertIn('give "signals"', self.error(events=[{'assert': 'a_ra@tb'}], sva=[self.sv]))   # an assertion alone names no signal

    def test_an_event_listed_in_part(self):
        with mock.patch.object(W, 'MAX_MATCHES', 2):
            r = self.call(expr='req', signals='req', before=0, after=0)   # 4 cycles, 2 listed: how many stretches is not known
            self.assertEqual((r['events']['e'], r['complete'], 'matches' in r['truncated']),
                             ({'expr': 'req', 'cycles': 4, 'cycles_listed': 2, 'occurrences_at_least': 1}, False, True))
            r = self.call(expr='req ##1 !req', signals='req', before=0, after=0)   # a sequence: 3 matches, 2 listed
            self.assertEqual((r['events']['e'], r['complete']), ({'expr': 'req ##1 !req', 'occurrences': 3, 'listed': 2}, False))


@H.needs(svabuild.find_bin(), 'no sva CLI')
class Many(Case):
    """30 one-bit signals and the event's: a window holds 24 (EVENTS_COLS), the rest named."""
    @classmethod
    def make(cls):
        cls.vcd = cycle_vcd(cls.path('m.vcd'), {'a': [1 if k == 9 else 0 for k in range(20)],
                                                **{f's{i:02}': [(k >> (i % 4)) & 1 for k in range(20)] for i in range(30)}}, 20)

    def test_the_signals_left_out_and_one_not_there(self):
        r = self.call(expr='a', signals=['tb.*'], before=1, after=1)
        self.assertEqual((len(r['columns']) - 5, r['columns'][5:7], r['signals_left']), (W.EVENTS_COLS, ['tb.a', 'tb.s00'], [f'tb.s{i:02}' for i in range(23, 30)]))
        r = self.call(expr='a', signals=['nosuch', 'a'], before=1, after=1)
        self.assertEqual((r['columns'][5:], len(r['missing'])), (['a'], 1))


@H.needs(svabuild.find_bin(), 'no sva CLI')
class Pages(Case):
    """The page of other events than a plain expression; req and ack in a module under the clock's."""
    @classmethod
    def make(cls):
        cls.vcd = cycle_vcd(cls.path('g.vcd'), {'req': [1 if k in (5, 6, 15) else 0 for k in range(30)], 'ack': [1 if k in (7, 16) else 0 for k in range(30)],
                                                'state': [0] * 7 + [2] + [0] * 8 + [2] + [0] * 13}, 30, widths={'state': 3},
                            scopes={'req': 'u', 'ack': 'u', 'state': 'u'})

    def state(self, p):
        pg = E.Page(p)
        return pg.state(pg.view())

    def test_a_signals_edge_is_a_line_of_the_page(self):
        p = self.path('edge.html')
        r = self.call(events=[{'name': 'up', 'signal': 'tb.u.req', 'edge': 'rise'}], before=1, after=2, out=p, format='none')
        st = self.state(p)
        self.assertEqual(st['exprs'], [{'expr': '@(posedge tb.clk) $rose(tb.u.req)', 'scope': 'tb', 'label': 'up', 'gap': True}])
        self.assertEqual((st['config']['gapKeep'], st['config']['gapIdle'], st['config']['gapClock'], r['page_gaps']['keep']), ('1:2', '1', 'tb.clk', '1:2'))
        self.assertNotIn('page_note', r)

    def test_a_value_is_spans_of_its_windows(self):
        p = self.path('value.html')
        r = self.call(events=[{'name': 'done', 'signal': 'state', 'value': 2}], before=1, after=2, out=p, format='none')
        st = self.state(p)
        # state 2 seen at 7 and 16: from the edge of cycle 6 (65 ns) to that of 9, and 15 .. 18
        self.assertEqual([(x['from'], x['to'], x['label']) for x in st['spans']], [(65000, 95000, 'done 1'), (155000, 185000, 'done 2')])
        self.assertIn('done: no line', r['page_note'])
        self.assertNotIn('exprs', st)

    def test_the_scope_of_the_expression_under_the_clocks(self):
        r = self.call(expr='req && !ack', before=1, after=2)
        self.assertEqual((r['scope'], r['clock'], [x[1] for x in r['windows']]), ('tb.u', 'tb.clk', [5, 15]))

    # fixed: B-03: with "clock" given the scope is the clock's again ("no req, ack in scope tb"); wave_find takes it
    def test_the_scope_with_the_clock_given(self):
        r = self.call(expr='req && !ack', clock='tb.clk', before=1, after=2)
        self.assertEqual((r['scope'], [x[1] for x in r['windows']]), ('tb.u', [5, 15]))

    # fixed: B-06: "page_gaps" is said of a page that has no gaps (every event a span)
    def test_no_gaps_said_of_a_page_without_them(self):
        p = self.path('value2.html')
        r = self.call(events=[{'signal': 'state', 'value': 2}], before=1, after=2, out=p, format='none')
        self.assertNotIn('gapKeep', self.state(p).get('config', {}))
        self.assertNotIn('page_gaps', r)


@H.needs(svabuild.find_bin(), 'no sva CLI')
class Bugs(Case):
    """The bugs of the review of 2026-11-21 (wave-events), each a test that fails until its fix."""
    @classmethod
    def make(cls):
        n = 40
        cls.vcd = cycle_vcd(cls.path('b.vcd'), {'hit': [1 if k == 12 else 0 for k in range(n)], 'run': [1 if 4 <= k <= 6 else 0 for k in range(n)],
                                                'c4': [k % 16 for k in range(n)], 'c8': [k % 16 for k in range(n)]}, n, widths={'c4': 4, 'c8': 8})

    # fixed: B-01: a bus of 6 bits or fewer is written in decimal ("10 11|12 …") under a legend that says hex
    def test_a_narrow_bus_in_hex_as_the_legend_says(self):
        r = self.call(expr='hit', signals='c4 c8', before=2, after=4)
        self.assertIn('in hex', r['window']['wave'])
        self.assertEqual(r['windows'][0][4:], ['A B|C D E F 0', 'A B|C D E F 0'])

    # fixed: B-02: a value whose text starts with the digits 0 and x ("0x12": 0000 xxxx 0001 0010) loses them: "12"
    def test_a_value_with_an_x_nibble_after_a_zero(self):
        p = self.path('x.vcd')
        with open(p, 'w', encoding='utf-8') as f:
            f.write('$timescale 1ns $end\n$scope module tb $end\n$var wire 1 ! clk $end\n$var wire 1 " a $end\n$var wire 16 # d $end\n$upscope $end\n'
                    '$enddefinitions $end\n#0\n0!\n0"\nb0 #\n' +
                    ''.join(f'#{5 + 10 * k}\n1!\n#{8 + 10 * k}\n' + {1: 'b0000xxxx00010010 #\n', 2: '1"\n', 3: '0"\nb0000000000010010 #\n'}.get(k, '') +
                            f'#{10 + 10 * k}\n0!\n' for k in range(8)))
        r = self.call(p, expr='a', signals='d', before=2, after=2, format='table')
        vals = [row[1] for row in r['windows'][0][4]]   # cycles 1..5: 0, then two cycles with the x nibble, then 0x0012
        self.assertNotEqual(vals[1], vals[3], vals)

    # fixed: B-04: "join" is read by the tool (join: false: each cycle an occurrence) and refused by its schema
    def test_join_false_each_cycle_an_occurrence(self):
        r = self.call(expr='run', signals='run', before=0, after=0, join=False)
        self.assertEqual([x[1:4] for x in r['windows']], [[4, 45, 1], [5, 55, 1], [6, 65, 1]])

    # fixed: B-05: "changes": a signal with no value yet at the window's start is given its first one, that change left out
    def test_changes_of_a_signal_whose_first_value_comes_late(self):
        p = self.path('late.vcd')
        with open(p, 'w', encoding='utf-8') as f:
            f.write('$timescale 1ns $end\n$scope module tb $end\n$var wire 1 ! clk $end\n$var wire 1 " a $end\n$var wire 8 # d $end\n$upscope $end\n'
                    '$enddefinitions $end\n#0\n0!\n0"\n' +
                    ''.join(f'#{5 + 10 * k}\n1!\n' + ('b10000101 #\n' if k == 1 else '') + ('1"\n' if k == 2 else '0"\n' if k == 3 else '') +
                            f'#{10 + 10 * k}\n0!\n' for k in range(10)))
        self.assertEqual(self.call(p, expr='a', signals='d', before=5, after=1)['windows'][0][4], '-*2 85|85*2')   # (the strings are right)
        r = self.call(p, expr='a', signals='d', before=5, after=1, format='changes')
        self.assertEqual(r['windows'][0][4]['d'], [None, [[15, '85']]])


    def test_two_expressions_in_two_scopes(self):   # B-09: the first's scope was forced on the second
        p = self.path('two.vcd')
        cycle_vcd(p, {'rq1': [1 if k == 5 else 0 for k in range(20)], 'rq2': [1 if k == 9 else 0 for k in range(20)]}, 20,
                  scopes={'rq1': 'u', 'rq2': 'v'})
        r = self.call(p, events=[{'name': 'a', 'expr': 'rq1'}, {'name': 'b', 'expr': 'rq2'}], before=0, after=0, signals='rq1 rq2')
        self.assertEqual((r['scope'], r['events']['b'].get('scope'), [x[1:3] for x in r['windows']]), ('tb.u', 'tb.v', [['a', 5], ['b', 9]]))
        pg = self.path('two.html')
        self.call(p, events=[{'name': 'a', 'expr': 'rq1'}, {'name': 'b', 'expr': 'rq2'}], out=pg, format='none')
        page = E.Page(pg)
        self.assertEqual([x['scope'] for x in page.state(page.view())['exprs']], ['tb.u', 'tb.v'])   # each read in its own

    def test_a_change_after_the_clocks_last_edge_is_said(self):   # B-10: dropped with no word
        p = self.path('stop.vcd')
        cycle_vcd(p, {'a': [0] * 10}, 10)
        with open(p, encoding='utf-8') as f:
            text = f.read()
        with open(p, 'w', encoding='utf-8') as f:
            f.write(text + '#300\n1"\n#310\n')
        r = self.call(p, events=[{'signal': 'a', 'edge': 'rise'}], format='none')
        self.assertEqual((r['occurrences'], r['events']['e'].get('unseen')), (0, 1))

    def test_bad_input_said(self):   # B-11: bare exceptions, a silent zero, an empty end
        for a, word in (({'shapes': {'top': 'x'}}, '"shapes"'), ({'shapes': {'top': -1}}, '"shapes"'), ({'pick': {'shape': 'x'}}, '"pick" "shape"'),
                        ({'pick': {'n': 'x'}}, '"pick" "n"'), ({'pick': {'n': [1.5]}}, '"pick" "n"'), ({'cursor': 'c:99'}, '"cursor"'),
                        ({'out': self.path('no/such/e.json')}, 'no folder'), ({'signals': [{'scope': 'zz', 'active': 2}]}, 'no scope zz')):
            self.assertIn(word, self.error(expr='hit', **a), a)

    def test_a_text_with_the_marks_in_quotes(self):   # B-11: a string value with a space, * or | read as runs
        self.assertEqual(W.wave_string(['a b', 'a b', 'x*2'], {1}, False), '"a b"|"a b" "x*2"')


class LargeVcd(unittest.TestCase):
    """A VCD past BIG_VCD: the answer's notes say to give its FST (the one beside it when it is newer), once a call; an FST: no note."""
    def info(self, path):
        text, err = W.call('wave_info', {'dump': path})
        self.assertFalse(err, text)
        return [n for n in json.loads(text).get('notes', []) if 'large VCD' in n]

    def test_the_note(self):
        with H.tmp() as d:
            vcd = cycle_vcd(os.path.join(d, 'big.vcd'), {'a': [0, 1, 0, 0]}, 4)
            self.assertEqual(self.info(vcd), [])
            with mock.patch.object(W, 'BIG_VCD', 16):
                notes = self.info(vcd)
                self.assertEqual(len(notes), 1, notes)
                self.assertIn('wave_to_fst', notes[0])
                exe = svabuild.find_bin()
                if not exe:
                    H.skip(self, 'the sva CLI (make sva-build)')
                fst = os.path.join(d, 'big.fst')
                subprocess.run([exe, 'fst', vcd, '--out', fst], check=True, capture_output=True)
                os.utime(fst, (os.path.getmtime(vcd) + 5,) * 2)
                notes = self.info(vcd)
                self.assertEqual((len(notes), 'big.fst' in notes[0], 'wave_to_fst' in notes[0]), (1, True, False), notes)
                self.assertEqual(self.info(fst), [])
                os.utime(fst, (os.path.getmtime(vcd) - 5,) * 2)   # an FST older than its VCD is not the one to give
                self.assertIn('wave_to_fst', self.info(vcd)[0])
                text, err = W.call('wave_events', {'dump': vcd, 'expr': 'a', 'out': os.path.join(d, 'e.html'), 'format': 'none'})
                self.assertFalse(err, text)
                self.assertEqual(len([n for n in json.loads(text).get('notes', []) if 'large VCD' in n]), 1)   # (the page reads it again: one note)
