"""tools/wavemcp.py and tools/viewedit.py, the expressions and the gaps as an agent uses them (the review of 2026-11-21: what
worked and had no test): wave_around on a dump whose answers are worked out by hand (the end and both, a sequence, the
latencies as ##n, a window of the dump, no match, limit and changes, selects, defines, what it refuses, an FST as its VCD),
wave_find with an expression and wave_explain of its match against wave_sample, two clocks, the options of the expr and gaps
commands in a page's file. What the review found wrong (docs/reviews/review-2026-11-21-gap-expr) is not pinned here."""
import json, os, shutil, unittest

from tests.unit import helpers as H
import svabuild
import viewedit as E
import wavemcp as W

HEAD = ('$timescale 1ns $end\n$scope module tb $end\n$var wire 1 ! clk $end\n$var wire 1 " a $end\n$var wire 1 # b $end\n'
        '$var wire 8 $ d [7:0] $end\n$var wire 1 % e $end\n$upscope $end\n$enddefinitions $end\n'
        '#0\n$dumpvars\n0!\n0"\n0#\nb00000000 $\n1%\n$end\n')


def around_vcd(path):
    """clk: 40 cycles, cycle k rises at 5 + 10 k ns. a: sampled 1 at cycles 5, 6, 7 (set at 52, between two edges) and 20.
    b: rises exactly at the edge of cycle 7 (75: seen at cycle 8) and at 228 (seen at cycle 23). d: 0x11 exactly at the edge of
    cycle 4 (45), 0x22 at 58, 0x33 at 201. e: never changes."""
    ev = {}
    for k in range(40):
        ev.setdefault(5 + 10 * k, []).append('1!')
        ev.setdefault(10 + 10 * k, []).append('0!')
    for t, x in ((52, '1"'), (82, '0"'), (200, '1"'), (212, '0"'), (75, '1#'), (100, '0#'), (228, '1#'), (240, '0#'),
                 (45, 'b00010001 $'), (58, 'b00100010 $'), (201, 'b00110011 $')):
        ev.setdefault(t, []).append(x)
    with open(path, 'w', encoding='utf-8') as f:
        f.write(HEAD + ''.join(f'#{t}\n' + '\n'.join(ev[t]) + '\n' for t in sorted(ev)) + '#405\n')
    return path


class Calls(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.d = H.tmp()
        cls.vcd = around_vcd(os.path.join(cls.d.name, 'h.vcd'))

    @classmethod
    def tearDownClass(cls):
        cls.d.cleanup()

    def call(self, tool='wave_around', **a):
        text, err = W.call(tool, {'dump': self.vcd, **a})
        self.assertFalse(err, text)
        return json.loads(text)

    def error(self, tool='wave_around', **a):
        text, err = W.call(tool, {'dump': self.vcd, **a})
        self.assertTrue(err, text)
        return text

    def wins(self, **a):
        return [(w['from'], w['to'], w['matches']) for w in self.call(**a)['windows']]


@H.needs(svabuild.find_bin(), 'no sva CLI')
class AroundMore(Calls):
    """wave_around on a dump whose answers are worked out by hand (around_vcd)."""

    def test_round_the_end_and_both(self):
        # a holds at cycles 5..7 (55..75 ns) and 20 (205): round the end 2 before cycle 7, 4 after
        self.assertEqual(self.wins(expr='a', signals='b', at='end'), [(55, 115, [[55, 75]]), (185, 245, [[205, 205]])])
        # both: round its start (cycle 5) and where it stops holding (cycle 8); the two of the second match touch: one part; the
        # first two one cycle apart: one part too, as the page that cuts no gap under two cycles (review 2026-11-23 B-26)
        r = self.call(expr='a', signals='b', at='both', before=1, after=1)
        self.assertEqual([(w['from'], w['to']) for w in r['windows']], [(45, 95), (195, 225)])
        self.assertEqual((r['matches'], r['stretches'], r['parts'], r['gaps'], r['kept'], r['total']), (4, 2, 2, 1, 80, 405))

    def test_a_sequence_is_its_first_cycle_to_its_last(self):
        # a ##[1:3] b: the attempts of cycles 5, 6, 7 end at 8, the one of 20 at 23: two stretches, 4 cycles each
        r = self.call(expr='a ##[1:3] b', signals='a b', before=1, after=1)
        self.assertEqual([w['matches'] for w in r['windows']], [[[55, 85]], [[205, 235]]])
        self.assertEqual(self.wins(expr='a ##[1:3] b', signals='b', at='end', before=1, after=1),
                         [(75, 95, [[55, 85]]), (225, 245, [[205, 235]])])

    def test_latencies_as_cycles(self):
        s = self.call(expr='a', signals='a b d e clk')['signals']
        # b changes exactly at the edge of cycle 7: the edge of cycle 8 sees it, ##3 after the match's start (cycle 5); 228: cycle 23
        self.assertEqual(s['b'], {'changed_in': 2, 'of': 2, 'after': {'n': 2, 'min': 3, 'max': 3}, 'at_match': {'0': 2}})
        # d: 58 is seen at cycle 6 (##1), nothing after 201; before: 45 (at the edge of cycle 4) and 201, the cycle before each
        self.assertEqual(s['d'], {'changed_in': 2, 'of': 2, 'after': {'n': 1, 'min': 1, 'max': 1}, 'before': {'n': 2, 'min': 1, 'max': 1},
                                  'at_match': {'0x11': 1, '0x33': 1}})
        self.assertEqual(s['e'], {'changed_in': 0, 'of': 2, 'at_match': {'1': 2}})   # never changes: no after, no before
        self.assertEqual((s['clk']['after'], s['clk']['at_match']), ({'n': 2, 'min': 1, 'max': 1}, {'0': 2}))   # the clock itself
        # after: only the changes within "after" cycles are counted (n says how many matches had one)
        self.assertNotIn('after', self.call(expr='a', signals='b', after=2)['signals']['b'])

    def test_at_match_is_what_wave_sample_says(self):
        r = self.call(expr='a', signals='a b d')
        rows = {x[1]: x[2:] for x in self.call('wave_sample', signals='a b d', only_changes=False)['rows']}
        for w in r['windows']:
            t = w['matches'][0][0]
            for name, v in zip(('a', 'b', 'd'), rows[t]):
                self.assertIn(v, r['signals'][name]['at_match'], (t, name))
        v = self.call('wave_values', signals='d', at=[55, 205], side='before')
        self.assertEqual({x[1] for x in v['rows']}, set(r['signals']['d']['at_match']))

    def test_a_window_of_the_dump(self):
        # from / to: the matches inside only (cycle 5 at 55 ns is left out), windows cut at them, total the window's
        r = self.call(expr='a', signals='b', **{'from': 60, 'to': 230})
        self.assertEqual((r['matches'], r['stretches'], r['cycles_matched'], r['kept'], r['total']), (3, 2, 3, 90, 170))
        self.assertEqual([(w['from'], w['to'], w['matches']) for w in r['windows']], [(60, 105, [[65, 75]]), (185, 230, [[205, 205]])])
        self.assertEqual(self.wins(expr='a', signals='b', **{'from': '0.2us', 'to': '230ns'}), [(200, 230, [[205, 205]])])
        self.assertIn('"to"', self.error(expr='a', **{'from': 100, 'to': 50}))

    def test_nothing_round_and_no_match(self):
        r = self.call(expr='a', signals='b', before=0, after=0)
        self.assertEqual((r['kept'], [(w['from'], w['to']) for w in r['windows']]), (0, [(55, 55), (205, 205)]))
        r = self.call(expr='a && !a')   # never: zeros, no error
        self.assertEqual((r['matches'], r['stretches'], r['cycles_matched'], r['parts'], r['gaps'], r['kept'], r['windows']), (0, 0, 0, 0, 0, 0, []))
        self.assertEqual(r['signals'], {'a': {'changed_in': 0, 'of': 0, 'at_match': {}}})

    def test_limit_changes_and_more(self):
        r = self.call(expr='a', signals=['d'], limit=1, changes=1)
        self.assertEqual((len(r['windows']), r['more'], r['parts']), (1, 1, 2))
        self.assertEqual(r['windows'][0]['signals'], {'d': {'initial': '0x00', 'changes': [[45, '0x11']], 'more': 1}})
        self.assertEqual(r['signals']['d']['changed_in'], 2)   # the summary is of every window, not of the ones listed
        self.assertEqual(self.call(expr='a', signals='d', changes=0)['windows'][1]['signals'], {'d': {'initial': '0x22', 'more': 1}})

    def test_signals_selects_radix_and_one_not_found(self):
        r = self.call(expr='a', signals='d[4] d[7:4] nope', radix='dec')
        self.assertEqual(list(r['signals']), ['d[4]', 'd[7:4]'])
        self.assertEqual(r['signals']['d[7:4]']['at_match'], {'1': 1, '3': 1})
        self.assertEqual(r['windows'][0]['signals']['d[4]'], {'initial': '0', 'changes': [[45, '1'], [58, '0']]})
        self.assertIn('nope', r['missing'][0])
        self.assertEqual(self.call(expr='a', signals='d', radix='dec')['signals']['d']['at_match'], {'17': 1, '51': 1})
        self.assertEqual(list(self.call(expr='a', signal='b')['signals']), ['b'])   # "signal" for "signals", as the other tools take it

    def test_default_signals_are_the_expressions(self):
        # a system function, a bit-select and a literal are no names; a full path stays as written
        self.assertEqual(list(self.call(expr="$past(a) && d[5] && d != 8'hff")['signals']), ['a', 'd'])
        self.assertEqual(list(self.call(expr='tb.a && d[7:4] == 2')['signals']), ['tb.a', 'd'])
        self.assertEqual(self.wins(expr='$past(a) && d[5]', signals='a')[0], (45, 105, [[65, 85]]))

    def test_defines(self):
        for defs in ({'W': 34}, ['W=34']):
            r = self.call(expr='d == `W', signals='d', defines=defs)
            self.assertEqual((r['stretches'], r['signals']['d']['at_match']), (1, {'0x22': 1}))

    def test_what_it_refuses(self):
        self.assertIn('no zz in scope tb', self.error(expr='a && zz'))
        self.assertIn('did not evaluate', self.error(expr='a &&'))
        self.assertIn('"before": an integer', self.error(expr='a', before=1.5))
        self.assertIn('"before": an integer', self.error(expr='a', before='2'))
        self.assertIn('no argument "nth"', self.error(expr='a', nth=2))
        self.assertIn('.html', self.error(expr='a', out=os.path.join(self.d.name, 'x.txt')))
        self.assertIn('not a 1-bit signal', self.error(expr='a', clock='d'))
        self.assertIn('"limit"', self.error(expr='a', limit=0))
        self.assertIn('"radix"', self.error(expr='a', radix='foo'))
        self.assertEqual(self.call(expr='a', before=2.0)['before'], 2)   # a whole number as a float is that number

    def test_fst_answers_as_the_vcd(self):
        fst = os.path.join(self.d.name, 'h.fst')
        text, err = W.call('wave_to_fst', {'dump': self.vcd, 'out': fst})
        self.assertFalse(err, text)
        for tool, a in (('wave_around', {'expr': 'a', 'signals': 'a b d e clk', 'at': 'both'}), ('wave_around', {'expr': 'a ##[1:3] b'}),
                        ('wave_find', {'expr': 'a', 'values': 'd b'}), ('wave_explain', {'expr': 'a', 'nth': 4})):
            self.assertEqual(W.call(tool, {'dump': fst, **a}), W.call(tool, {'dump': self.vcd, **a}), (tool, a))


@H.needs(svabuild.find_bin(), 'no sva CLI')
class FindExprMore(Calls):
    """wave_find with an expression, wave_explain of its match: the same cycles and times as wave_sample and wave_around."""

    def test_cycles_are_the_dumps_in_a_window_too(self):
        f = self.call('wave_find', expr='a', **{'from': 60, 'to': 230})
        self.assertEqual((f['matches'], f['rows']), (3, [[6, 65, 6, 65], [7, 75, 7, 75], [20, 205, 20, 205]]))
        s = self.call('wave_sample', signals='a', **{'from': 60, 'to': 230})
        self.assertEqual((s['first_cycle'], s['rows'][0][:2]), (6, [6, 65]))   # the same numbers: the rising edges from the dump's start
        # the next page of the matches: from just after the last one listed
        f = self.call('wave_find', expr='a', limit=2)
        self.assertEqual(f['more'], 2)
        g = self.call('wave_find', expr='a', **{'from': f['rows'][-1][1] + 1})
        self.assertEqual([x[0] for x in g['rows']], [7, 20])

    def test_a_sequences_latency_per_match(self):
        f = self.call('wave_find', expr='a ##[1:3] b', values='b d')
        self.assertEqual([(x[0], x[2] - x[0]) for x in f['rows']], [(5, 3), (6, 2), (7, 1), (20, 3)])   # end_cycle - cycle: the ##n of each
        self.assertEqual([x[4:] for x in f['rows']], [['1', '0x22']] * 3 + [['1', '0x33']])   # values: at its last cycle, sampled

    def test_clock_edge_of_an_expression(self):
        f = self.call('wave_find', expr='a', edge='negedge', values='d')
        self.assertEqual([x[:2] + x[4:] for x in f['rows']], [[5, 60, '0x22'], [6, 70, '0x22'], [7, 80, '0x22'], [20, 210, '0x33']])

    def test_values_one_not_found(self):
        f = self.call('wave_find', expr='a', values='nope b', limit=1)
        self.assertEqual((f['columns'][4:], f['rows'][0][4:]), (['b'], ['0']))
        self.assertIn('nope', f['missing'][0])
        self.assertIn('nope', self.error('wave_find', expr='a', values='nope'))

    def test_explain_a_match(self):
        x = self.call('wave_explain', expr='a', nth=4)
        self.assertEqual((x['at'], x['window'], x['match'], x['matches'], x['signals']), (205, {'from': 185, 'to': 245}, 4, 4, ['a']))
        self.assertEqual(x['table']['rows'], [[18, 185, '0'], [20, 205, '1'], [21, 215, '0']])
        # the window of wave_around round the same match, with the same before / after
        w = self.call(expr='a', before=2, after=4, **{'from': 100})['windows'][0]
        self.assertEqual((w['from'], w['to']), (x['window']['from'], x['window']['to']))
        self.assertIn('no match 5', self.error('wave_explain', expr='a', nth=5))
        self.assertIn('"before"', self.error('wave_explain', expr='a', before=-1))
        x = self.call('wave_explain', expr='a ##[1:3] b', before=0, after=0)   # its signals: the expression's
        self.assertEqual((x['signals'], x['table']['rows']), (['a', 'b'], [[5, 55, '1', '0']]))


@H.needs(svabuild.find_bin(), 'no sva CLI')
class TwoClocks(unittest.TestCase):
    """Two modules, each with a clock and a signal v: the scope given says whose v and on which clock; a clock given says the scope."""
    @classmethod
    def setUpClass(cls):
        cls.d = H.tmp()
        ev = {50: ['0"'], 1: ['1#'], 32: ['0#'], 280: ['1#'], 120: ['1$'], 150: ['0$']}
        for k in range(30):   # tb.u_a.clk: 10 ns, cycle k at 5 + 10 k
            ev.setdefault(5 + 10 * k, []).append('1!')
            ev.setdefault(10 + 10 * k, []).append('0!')
        for k in range(12):   # tb.u_b.clk: 14 ns, x until 50, its first rising edge at 103
            ev.setdefault(103 + 14 * k, []).append('1"')
            ev.setdefault(110 + 14 * k, []).append('0"')
        cls.vcd = os.path.join(cls.d.name, 'two.vcd')
        with open(cls.vcd, 'w', encoding='utf-8') as f:
            f.write('$timescale 1ns $end\n$scope module tb $end\n$scope module u_a $end\n$var wire 1 ! clk $end\n$var wire 1 # v $end\n$upscope $end\n'
                    '$scope module u_b $end\n$var wire 1 " clk $end\n$var wire 1 $ v $end\n$upscope $end\n$upscope $end\n$enddefinitions $end\n'
                    '#0\n$dumpvars\n0!\nx"\n0#\n0$\n$end\n' + ''.join(f'#{t}\n' + '\n'.join(ev[t]) + '\n' for t in sorted(ev)) + '#305\n')

    @classmethod
    def tearDownClass(cls):
        cls.d.cleanup()

    def call(self, tool='wave_around', **a):
        text, err = W.call(tool, {'dump': self.vcd, **a})
        self.assertFalse(err, text)
        return json.loads(text)

    def test_scope_or_clock_says_which(self):
        for a in ({'scope': 'tb.u_b'}, {'clock': 'tb.u_b.clk'}):
            r = self.call(expr='v', **a)
            self.assertEqual((r['clock'], r['scope'], r['windows'][0]['matches']), ('tb.u_b.clk', 'tb.u_b', [[131, 145]]), a)
        x = self.call('wave_explain', expr='v', scope='tb.u_b')
        self.assertEqual((x['clock'], x['table']['first_cycle'], x['table']['rows'][1]), ('tb.u_b.clk', 0, [2, 131, '1']))

    def test_the_clock_nearest_the_expressions_signals(self):
        # no clock, no scope: the one of the module of its signal (review 2026-11-21 B-16: the busiest, tb.u_a.clk)
        r = self.call(expr='tb.u_b.v')
        self.assertEqual((r['clock'], r['windows'][0]['matches']), ('tb.u_b.clk', [[131, 145]]))


@H.needs(svabuild.find_bin(), 'no sva CLI')
class Review1121(Calls):
    """What the review of 2026-11-21 found on the agent's side, fixed: more than 100 matches, a window read back from ns, a change
    at a window's first edge, at "end", enum labels, the next page, the arguments, the clock in the expression."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        ev = {}   # many.vcd: clk 10 ns (rises at 5 + 10 k), a high over cycles 0..299: 300 matches, one stretch
        for k in range(400):
            ev.setdefault(5 + 10 * k, []).append('1!')
            ev.setdefault(10 + 10 * k, []).append('0!')
        ev[1] = ['1"']
        ev[2996] = ['0"']
        cls.many = os.path.join(cls.d.name, 'many.vcd')
        with open(cls.many, 'w', encoding='utf-8') as f:
            f.write('$timescale 1ns $end\n$scope module tb $end\n$var wire 1 ! clk $end\n$var wire 1 " a $end\n$upscope $end\n$enddefinitions $end\n'
                    '#0\n$dumpvars\n0!\n0"\n$end\n' + ''.join(f'#{t}\n' + '\n'.join(ev[t]) + '\n' for t in sorted(ev)) + '#4005\n')
        ev = {}   # ps.vcd, 1 ps: clk 20 ps rising at 1 + 20 k (8001 among them), a high at the edge of 8001 only
        for k in range(500):
            ev.setdefault(1 + 20 * k, []).append('1!')
            ev.setdefault(11 + 20 * k, []).append('0!')
        ev.setdefault(7990, []).append('1"')
        ev.setdefault(8010, []).append('0"')
        cls.ps = os.path.join(cls.d.name, 'ps.vcd')
        with open(cls.ps, 'w', encoding='utf-8') as f:
            f.write('$timescale 1ps $end\n$scope module tb $end\n$var wire 1 ! clk $end\n$var wire 1 " a $end\n$upscope $end\n$enddefinitions $end\n'
                    '#0\n$dumpvars\n0!\n0"\n$end\n' + ''.join(f'#{t}\n' + '\n'.join(ev[t]) + '\n' for t in sorted(ev)) + '#10005\n')

    def test_more_than_a_hundred_matches(self):
        # B-01: sva eval listed 100 and said nothing; every tool took them for all
        f = self.call('wave_find', dump=self.many, expr='a', limit=200)
        self.assertEqual((f['matches'], len(f['rows']), f['more'], f['rows'][-1][:2], f['next_from']), (300, 200, 100, [199, 1995], '1995001ps'))
        g = self.call('wave_find', dump=self.many, expr='a', limit=500, **{'from': f['next_from']})   # B-14: the next page
        self.assertEqual((g['matches'], g['rows'][0][:2], len(g['rows']), g['cycles']), (100, [200, 2005], 100, 200))   # cycles: the window's
        r = self.call(dump=self.many, expr='a', signals='a', before=1, after=1)
        self.assertEqual((r['matches'], r['stretches'], r['cycles_matched'], 'listed' in r), (300, 1, 300, False))
        x = self.call('wave_explain', dump=self.many, expr='a', nth=250)
        self.assertEqual((x['at'], x['match'], x['matches']), (2495, 250, 300))

    def test_a_window_in_ps(self):
        # B-06: 8001 ps as 8.001 ns read back was 8000.999…: the window a cycle early, no change after
        r = self.call(dump=self.ps, expr='a', signals='a', before=1, after=1)
        self.assertEqual((r['windows'][0]['from'], r['windows'][0]['to'], r['signals']['a']['after']), (7.981, 8.021, {'n': 1, 'min': 1, 'max': 1}))
        x = self.call('wave_explain', dump=self.ps, expr='a', signals='a', before=1, after=1)
        self.assertEqual((x['at'], x['window']), (8.001, {'from': 7.981, 'to': 8.021}))

    def test_a_change_at_the_windows_first_edge(self):
        # B-07: d changes exactly at the edge of cycle 4 (45), the window's first: its old value the initial one, the change in it
        w = self.call(expr='a', signals='d', before=1, after=1)['windows'][0]
        self.assertEqual((w['from'], w['signals']['d']), (45, {'initial': '0x00', 'changes': [[45, '0x11'], [58, '0x22']]}))
        s = self.call(expr='a', signals='d', before=1, after=1)['signals']['d']
        self.assertEqual((s['changed_in'], s['before']), (2, {'n': 2, 'min': 1, 'max': 1}))

    def test_at_end_measures_from_the_end(self):
        # B-08: b rises at the edge of cycle 7 (the first match's last) and at 228 (cycle 23, the second's 20): ##1 and ##3 from the end
        r = self.call(expr='a', signals='b', at='end')
        self.assertEqual((r['measured'], r['signals']['b']['after']), ('end', {'n': 2, 'min': 1, 'max': 3}))
        self.assertEqual(self.call(expr='a', signals='b')['measured'], 'start')

    def test_enum_labels(self):
        # B-13: a state by its label, as the answers print it and wave_find "value" takes it
        qv = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'types', 'questa.vcd')
        f = self.call('wave_find', dump=qv, expr='al == STOP')
        self.assertEqual(f['matches'], self.call('wave_find', dump=qv, expr='al == 3')['matches'])
        self.assertIn('no NOPE', self.error('wave_find', dump=qv, expr='al == NOPE'))

    def test_the_arguments(self):
        # B-17: an edge that is none, signal beside expr; negedge said; B-19: nth 0; B-20: the clock in its own expression
        self.assertIn('"edge"', self.error('wave_find', expr='a', edge='bogus'))
        self.assertIn('not both', self.error('wave_find', expr='a', signal='b'))
        self.assertEqual(self.call('wave_find', expr='a', edge='negedge')['edge'], 'negedge')
        self.assertNotIn('edge', self.call('wave_find', expr='a'))
        self.assertIn('"nth"', self.error('wave_explain', expr='a', nth=0))
        self.assertEqual(self.call('wave_find', expr='clk || a')['matches'], 4)   # sampled just before its rising edge: 0
        self.assertEqual(self.call('wave_find', expr='a', clock='a')['clock'], 'tb.a')
        x = self.call('wave_explain', expr='a && a')
        self.assertEqual(x['signals'], ['a'])


class ExprGapsOps(unittest.TestCase):
    """viewedit.py on a page's file: the options of expr and gaps (through edit_page, as view_edit runs them)."""
    @classmethod
    def setUpClass(cls):
        cls.d = H.tmp()
        vcd = around_vcd(os.path.join(cls.d.name, 'h.vcd'))
        cls.made = os.path.join(cls.d.name, 'made.html')
        text, err = W.call('wave_page', {'dump': vcd, 'signals': 'clk a b d', 'out': cls.made})
        assert not err, text

    @classmethod
    def tearDownClass(cls):
        cls.d.cleanup()

    def setUp(self):   # each test its own copy of the page, with one expression (any order: make unit-shuffle)
        self.page = os.path.join(self.d.name, self.id().rsplit('.', 1)[-1] + '.html')
        shutil.copy(self.made, self.page)
        self.assertEqual(self.ops({'op': 'expr', 'text': 'a && !b'}), [{'op': 'expr', 'id': 1}])

    def ops(self, *ops):
        return E.edit_page(self.page, list(ops))[0]

    def test_expr_options(self):
        for op, said in (({'text': 'a && !b'}, 'it is there already (id 1)'), ({'id': 1, 'gapp': True}, 'not gapp'),
                         ({'id': 1, 'mark': 'dots'}, 'mark is band, line, strip'), ({'id': 9, 'gap': True}, 'no expression 9 (there are 1)'),
                         ({'id': 'all'}, 'id "all" is for delete'), ({'id': 1, 'radix': 'bin'}, 'give row: true'),
                         ({'id': 1, 'gap': True, 'follow': True}, 'not both'), ({'id': 1, 'follow': True, 'row': False}, 'not with row false'),
                         ({}, 'expr: text')):
            self.assertIn(said, self.ops({'op': 'expr', **op})[0]['error'], op)
        pg = E.Page(self.page)
        self.assertEqual(pg.state(pg.view())['exprs'], [{'expr': 'a && !b', 'row': False}])   # a refused command changed nothing
        self.ops({'op': 'expr', 'id': 1, 'row': True, 'radix': 'bin', 'analog': 3, 'scope': 'tb', 'label': 'L', 'color': '#ff0000', 'mark': 'line', 'on': False})
        pg = E.Page(self.page)
        st = pg.state(pg.view())
        self.assertEqual(st['exprs'], [{'expr': 'a && !b', 'scope': 'tb', 'label': 'L', 'color': '#ff0000', 'on': False, 'mark': 'line'}])
        self.assertEqual((st['radix'], st['analog']), ({'ƒ a && !b': 'bin'}, {'ƒ a && !b': 3}))

    def test_review_1121(self):
        # B-24: "false" is no boolean; B-22: one text once whatever its scope; B-29: delete takes its row's look; B-23: a row ƒ with
        # commas in a text of names is one name
        for k in ('gap', 'on', 'row', 'follow'):
            self.assertIn(f'{k} is true or false', self.ops({'op': 'expr', 'id': 1, k: 'false'})[0]['error'])
        self.assertIn('it is there already (id 1, scope the top)', self.ops({'op': 'expr', 'text': 'a && !b', 'scope': 'tb'})[0]['error'])
        self.ops({'op': 'expr', 'id': 1, 'row': True, 'radix': 'bin'}, {'op': 'expr', 'id': 1, 'delete': True})
        st = E.Page(self.page).state(E.Page(self.page).view())
        self.assertEqual((st.get('exprs'), st.get('radix') or {}), ([], {}))
        g = self.ops({'op': 'gaps', 'signals': 'ƒ {a, b}, d'})[0]['gaps']
        self.assertEqual(g['gapSignals'], ['ƒ {a, b}', 'd'])
        # keep before : after apart (gapKeep "2:4", 2026-11-21 I-08), each a length; another text refused
        self.assertEqual(self.ops({'op': 'gaps', 'keep': '2:4'})[0]['gaps']['gapKeep'], '2:4')
        self.assertEqual(self.ops({'op': 'gaps', 'keep': '10ns:0'})[0]['gaps']['gapKeep'], '10ns:0')
        for bad in ('2:x', '1:2:3', ':'):
            self.assertIn('before:after', self.ops({'op': 'gaps', 'keep': bad})[0]['error'], bad)

    def test_gap_or_follow(self):
        self.ops({'op': 'expr', 'id': 1, 'gap': True})
        g = self.ops({'op': 'gaps'})[0]['gaps']
        self.assertEqual((g['gaps'], g['gapView'], g['gapBy'], g['gapSignals']), (True, True, [1], []))
        self.ops({'op': 'expr', 'id': 1, 'follow': True})   # follow takes ✂ off: either
        g = self.ops({'op': 'gaps'})[0]['gaps']
        self.assertEqual((g['gaps'], g['gapView'], 'gapBy' in g, g['gapSignals']), (True, True, False, ['ƒ a && !b']))
        text, err = W.call('view_get', {'page': self.page})
        got = json.loads(text)
        self.assertEqual((got['exprs'][0].get('follow'), got['gaps']['signals'], got['gaps']['view']), (True, ['ƒ a && !b'], True))
        self.ops({'op': 'expr', 'id': 1, 'row': False})   # its row off: no more followed
        self.assertEqual(self.ops({'op': 'gaps'})[0]['gaps']['gapSignals'], [])

    def test_gaps_options(self):
        g = self.ops({'op': 'gaps', 'on': True, 'view': True, 'idle': 3, 'keep': 1, 'signals': 'a', 'clock': 'clk', 'count': 'rise', 'aux': ['d*'], 'only': True})[0]['gaps']
        self.assertEqual(g, {'gaps': True, 'gapIdle': 3, 'gapKeep': 1, 'gapSignals': ['a'], 'gapClock': 'clk', 'gapAux': ['d*'], 'gapOnly': True,
                             'gapCount': 'rise', 'gapLine': 'dashdot', 'gapView': True})
        for op, said in (({'idle': 0}, 'idle: clock cycles (more than 0)'), ({'keep': -1}, 'keep: clock cycles or a time'), ({'keep': '3 cycles'}, 'keep:'),
                         ({'count': 'bogus'}, 'count: one of off, clock, edges, rise, fall, any'), ({'on': 'true'}, 'on: true or false'),
                         ({'line': 'dash'}, 'not line'), ({'signals': 5}, 'signals: names')):
            self.assertIn(said, self.ops({'op': 'gaps', **op})[0]['error'], op)
        self.assertEqual(self.ops({'op': 'gaps'})[0]['gaps'], g)   # nothing changed by the refused ones
        g = self.ops({'op': 'gaps', 'idle': '100ns', 'keep': '0'})[0]['gaps']
        self.assertEqual((g['gapIdle'], g['gapKeep']), ('100ns', '0'))   # a time, cycles as a text
        g = self.ops({'op': 'gaps', 'reset': True})[0]['gaps']
        self.assertEqual((g['gaps'], g['gapView'], g['gapIdle'], g['gapKeep'], g['gapSignals'], g['gapClock']), (False, False, 16, 2, [], None))

    def test_live_only(self):
        r = self.ops({'op': 'expr_matches', 'id': 1}, {'op': 'expr_go', 'id': 1})
        self.assertTrue(all('runs in the page only (live)' in x['error'] for x in r), r)
