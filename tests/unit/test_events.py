"""tools/wavemcp.py wave_events: every occurrence of events (expressions, a signal's edges or values, assertions) over the dump,
a window of before / after clock cycles each, a string per signal, the shapes over every occurrence, the cut and its cursor,
the page and the file it writes; on the dump of test_around (around_vcd), its answers worked out by hand."""
import json, os, unittest

from tests.unit import helpers as H
from tests.unit.test_around import around_vcd
import svabuild
import viewedit as E
import wavemcp as W


@H.needs(svabuild.find_bin(), 'no sva CLI')
class Events(unittest.TestCase):
    """around_vcd: clk rises at 5 + 10 k (cycle k); a sampled 1 at cycles 5, 6, 7 and 20; b rises at 75 (the edge of cycle 7:
    seen at 8) and 228 (seen at 23); d 0x11 at 45 (seen at 5), 0x22 at 58 (6), 0x33 at 201 (20); e always 1."""
    @classmethod
    def setUpClass(cls):
        cls.d = H.tmp()
        cls.vcd = around_vcd(os.path.join(cls.d.name, 'h.vcd'))

    @classmethod
    def tearDownClass(cls):
        cls.d.cleanup()

    def call(self, **a):
        text, err = W.call('wave_events', {'dump': self.vcd, **a})
        self.assertFalse(err, text)
        return json.loads(text)

    def error(self, **a):
        text, err = W.call('wave_events', {'dump': self.vcd, **a})
        self.assertTrue(err, text)
        return text

    def test_an_expression_its_occurrences_and_windows(self):
        # a holds at 5..7 and 20: two occurrences (cycles on end are one), four cycles of matches
        r = self.call(expr='a', signals='a b d', before=1, after=2)
        self.assertEqual((r['events'], r['occurrences'], r['complete'], r['clock'], r['searched']['cycles']),
                         ({'e': {'expr': 'a', 'cycles': 4, 'occurrences': 2}}, 2, True, 'tb.clk', 40))
        self.assertEqual(r['columns'], ['n', 'cycle', 't', 'len', 'shape', 'a', 'b', 'd'])
        # cycles 4..7 and 19..22, a | before the occurrence's first cycle; d in hex without 0x and leading zeros, run-length
        self.assertEqual(r['windows'], [[1, 5, 55, 3, 1, '0|111', '0|000', '0|11 22*2'], [2, 20, 205, 1, 2, '0|100', '0|000', '22|33*3']])
        self.assertEqual(r['shapes'], {'by': ['a', 'b'], 'n': 2, 'columns': ['count', 'first_cycle', 'last_cycle', 'a', 'b'],
                                       'rows': [[1, 5, 5, '0|111', '0|000'], [1, 20, 20, '0|100', '0|000']]})
        self.assertEqual(r['kept'], {'parts': 2, 'cycles': 8, 'of': 40})

    def test_at_span_and_end(self):
        w = self.call(expr='a', signals='a', before=1, after=2, at='span')['windows'][0]
        self.assertEqual(w[5], '0|111|00')   # cycles 4..9: | before the first, | after the last
        w = self.call(expr='a', signals='a', before=1, after=1, at='end')['windows'][0]
        self.assertEqual(w[5], '1|10')       # cycles 6..8 round its last (7): a fell at 82, the edge of 8 sees it
        r = self.call(expr='a ##1 a', signals='a', before=0, after=0, at='span')   # a sequence: each match, no joining
        self.assertEqual([(x[1], x[3]) for x in r['windows']], [(5, 2), (6, 2)])

    def test_a_signals_edge_and_several_events(self):
        # b rises at 75 (an edge) and 228: the edges that see them, 8 and 23
        r = self.call(events=[{'name': 'up', 'signal': 'b', 'edge': 'rise'}, {'name': 'hold', 'expr': 'a'}], signals='b', before=0, after=1, shapes=False)
        self.assertEqual((r['events']['up'], r['occurrences'], 'shapes' in r), ({'signal': 'tb.b', 'edge': 'rise', 'occurrences': 2}, 4, False))
        self.assertEqual([x[:5] for x in r['windows']], [[1, 'hold', 5, 55, 3], [2, 'up', 8, 75, 1], [3, 'hold', 20, 205, 1], [4, 'up', 23, 228, 1]])
        self.assertEqual(r['windows'][1][5], '|11')
        r = self.call(events=[{'signal': 'd', 'value': '0x33'}], signals='d', before=1, after=0)
        self.assertEqual([x[1:] for x in r['windows']], [[20, 201, 1, '22|33']])   # a bus alone: no shapes, no shape column

    def test_formats(self):
        r = self.call(expr='a', signals='a d', before=1, after=1, format='table', limit=1)
        self.assertEqual((r['table_columns'], r['windows'][0][5]), (['cycle', 'a', 'd'], [[4, '0', '0'], [5, '1', '11'], [6, '1', '22']]))
        r = self.call(expr='a', signals='d', before=1, after=1, format='changes', limit=1)
        self.assertEqual(r['windows'][0][4], {'d': ['0', [[45, '11'], [58, '22']]]})   # [45, 65): the change at its first edge in it (no shapes)
        r = self.call(expr='a', format='none')
        self.assertNotIn('windows', r)
        self.assertEqual((r['occurrences'], r['shapes']['n']), (2, 2))
        self.assertIn('"format"', self.error(expr='a', format='csv'))

    def test_the_cut_the_cursor_and_pick(self):
        r = self.call(expr='a', signals='a', limit=1)
        self.assertEqual((r['complete'], r['truncated']), (False, {'why': 'limit', 'windows_given': 1, 'windows_left': 1, 'next': {'cursor': 'c:1'}}))
        r2 = self.call(expr='a', signals='a', limit=1, cursor='c:1')
        self.assertEqual(([x[0] for x in r2['windows']], r2['complete']), ([2], True))
        r = self.call(expr='a', signals='a b', pick={'shape': 2})
        self.assertEqual(([x[0] for x in r['windows']], r['picked']), ([2], 1))
        self.assertEqual([x[0] for x in self.call(expr='a', signals='a', pick={'n': [2]})['windows']], [2])
        self.assertIn('"cursor"', self.error(expr='a', cursor='next'))

    def test_signals_by_pattern_and_activity(self):
        r = self.call(expr='a', signals=['tb.*'], format='none')
        self.assertEqual(r['shapes']['by'], ['tb.a', 'tb.b', 'tb.e'])   # the clock left out, d a bus (no shape)
        r = self.call(expr='a', signals=[{'scope': 'tb', 'active': 2}], before=1, after=1, limit=1)
        self.assertEqual(r['columns'][5:], ['tb.a', 'tb.d'])   # [45, 65) and [195, 215): they change in both, b in none
        self.assertIn('"active"', self.error(expr='a', signals=[{'scope': 'tb', 'active': 0}]))

    def test_out_a_file_and_a_page(self):
        j = os.path.join(self.d.name, 'ev.json')
        r = self.call(expr='a', signals='a', limit=1, out=j)
        with open(j, encoding='utf-8') as f:
            whole = json.load(f)
        self.assertEqual((r['windows_written'], 'windows' in r, len(whole['windows']), whole['complete']), (2, False, 2, True))
        p = os.path.join(self.d.name, 'ev.html')
        r = self.call(events=[{'name': 'hold', 'expr': 'a'}, {'name': 's', 'expr': 'a ##1 a'}], before=1, after=3, out=p, format='none')
        st = E.Page(p).state(E.Page(p).view())
        self.assertEqual((st['exprs'], st['config']['gapKeep'], st['config']['gapIdle']),
                         ([{'expr': '@(posedge tb.clk) a', 'scope': 'tb', 'label': 'hold', 'gap': True}], '1:3', '1'))
        self.assertEqual((len(st['spans']), r['page_gaps']['keep']), (2, '1:3'))   # the sequence: a span per occurrence (5-6, 6-7)
        self.assertIn('s: no line', r['page_note'])

    def test_its_arguments(self):
        for a, said in (({}, '"events"'), ({'expr': 'a', 'events': ['a']}, 'not both'), ({'events': [{'expr': 'a', 'x': 1}]}, 'not x'),
                        ({'events': [{'signal': 'b'}]}, '"edge"'), ({'events': [{'signal': 'b', 'edge': 'up'}]}, 'rise, fall or change'),
                        ({'events': [{'expr': 'a', 'name': 'x'}, {'expr': 'b', 'name': 'x'}]}, 'two events named'),
                        ({'expr': 'a', 'at': 'both'}, '"at"'), ({'expr': 'a', 'before': -1}, '"before"'), ({'expr': 'a', 'out': 'x.txt'}, '"out"'),
                        ({'events': [{'assert': 'p'}]}, 'needs "sva"'), ({'expr': 'a', 'pick': {'k': 1}}, '"pick"')):
            self.assertIn(said, self.error(**a), a)


@H.needs(svabuild.find_bin(), 'no sva CLI')
class Scopes(unittest.TestCase):
    """The clock at the top, the expression's signals in a module under it, no scope given: the scope of its signals (it was the
    clock's, and "no req in scope tb")."""
    def test_the_scope_of_the_expressions_signals(self):
        with H.tmp() as d:
            vcd = os.path.join(d, 's.vcd')
            ev = {t: [('1' if (t // 5) % 2 else '0') + '!'] for t in range(0, 201, 5)}
            ev[20].append('1"'); ev[30].append('0"')
            with open(vcd, 'w', encoding='utf-8') as f:
                f.write('$timescale 1ns $end\n$scope module tb $end\n$var wire 1 ! clk $end\n$scope module u $end\n$var wire 1 " req $end\n'
                        '$upscope $end\n$upscope $end\n$enddefinitions $end\n#0\n0"\n' + ''.join(f'#{t}\n' + '\n'.join(ev[t]) + '\n' for t in sorted(ev)))
            for tool in ('wave_find', 'wave_events'):
                text, err = W.call(tool, {'dump': vcd, 'expr': '$rose(req)'})
                self.assertFalse(err, text)
                r = json.loads(text)
                self.assertEqual((r['scope'], r['clock']), ('tb.u', 'tb.clk'), tool)


@H.needs(svabuild.find_bin(), 'no sva CLI')
class Assertions(unittest.TestCase):
    """An assertion's failures as events: from its attempt's start to where it failed."""
    def test_failures(self):
        with H.tmp() as d:
            vcd = around_vcd(os.path.join(d, 'h.vcd'))
            sv = os.path.join(d, 'p.sv')
            with open(sv, 'w', encoding='utf-8') as f:
                f.write('module tb; a_ab: assert property (@(posedge clk) a |-> ##1 b); endmodule\n')
            text, err = W.call('wave_events', {'dump': vcd, 'events': [{'assert': 'a_ab@tb'}], 'sva': [sv], 'signals': 'a b', 'before': 0, 'after': 0})
            self.assertFalse(err, text)
            r = json.loads(text)
            # a at 5, 6, 7, 20: b sampled 1 at 8 only (75..100: cycles 8, 9, 10): 5 -> 6 fails, 6 -> 7 fails, 7 -> 8 passes, 20 -> 21 fails
            self.assertEqual((r['events']['e']['occurrences'], [(x[1], x[3]) for x in r['windows']]), (3, [(5, 2), (6, 2), (20, 2)]))
