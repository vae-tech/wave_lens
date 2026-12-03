"""The measures of the expressions (roadmap 8, WaveLens 0.73) on the Python side: wave_find's measure / count (tools/wavemcp.py
expr_measures), the times of a live page's answers (ns_out), the twin's expr command (tools/viewedit.py c_expr, count_ok), the
lint of a config's expressions (tools/vcd2wavedrom.py expr_lint): the cases of the review of 2026-12-02
(docs/reviews/review-2026-12-02-global). What is right today passes (T-xx: a gap of the tests); each bug the review found is an
expectedFailure with its id (B-xx, M-xx, D-xx of the report) in the docstring: the fix takes the decorator away."""
import argparse, json, os, unittest

from tests.unit import helpers as H
import svabuild
import vcd2wavedrom
import viewedit as V
import wavemcp as W


def stretches(d, name='m.vcd'):
    """A dump of three stretches of an expression, 60 ns apart: clk (posedge at 5, 15, … 195 ns), a high from 20 to 50, 80 to 110,
    140 to 170 ns — sampled just before the edge it is 1 at 25 35 45, 85 95 105, 145 155 165: the stretches [25, 55], [85, 115],
    [145, 175] ns of 30 ns each (to the edge after the last match). tick: rises at 25 and 40, falls at 30 and 55 (edges at the
    first stretch's two ends). bus[3:0]: 0 → 0x1x (28) → 1x1x (31) → xxxx (34) → zzzz (37) → 0 (41), then 3 (90), 7 (100)."""
    ev = {}
    for t in range(0, 201, 5):
        ev.setdefault(t, []).append(('1' if (t // 5) % 2 else '0') + '!')
    for t, v in ((0, '0"'), (20, '1"'), (50, '0"'), (80, '1"'), (110, '0"'), (140, '1"'), (170, '0"'),
                 (0, '0#'), (25, '1#'), (30, '0#'), (40, '1#'), (55, '0#'),
                 (0, 'b0 $'), (28, 'b0x1x $'), (31, 'b1x1x $'), (34, 'bxxxx $'), (37, 'bzzzz $'), (41, 'b0 $'), (90, 'b11 $'), (100, 'b111 $')):
        ev.setdefault(t, []).append(v)
    path = os.path.join(d, name)
    with open(path, 'w', encoding='utf-8') as f:
        f.write('$timescale 1ns $end\n$scope module tb $end\n$var wire 1 ! clk $end\n$var wire 1 " a $end\n$var wire 1 # tick $end\n'
                '$var wire 4 $ bus [3:0] $end\n$upscope $end\n$enddefinitions $end\n' + ''.join(f'#{t}\n' + '\n'.join(ev[t]) + '\n' for t in sorted(ev)))
    return path


class NsOut(unittest.TestCase):
    """The answers of a live page's commands, their times in ns (wavemcp.ns_out)."""
    def test_an_expression_measures_in_ns(self):
        """B-01: the expr command's measures {n, min, max, mean, count} are the viewer's ps beside its own min / max in ns: 80 ns
        reads 80000; the count's numbers are edges, not times."""
        count = {'signal': 'clk', 'edge': 'rise', 'min': 1, 'max': 3, 'total': 5}
        ms = {'n': 3, 'min': 80000, 'max': 180000, 'mean': 120000, 'count': dict(count)}
        r = W.ns_out([{'op': 'expr', 'min': 10000, 'max': 40000, 'measures': ms}], True)[0]
        self.assertEqual((r['min'], r['max']), (10, 40))
        self.assertEqual(r['measures'], {'n': 3, 'min': 80, 'max': 180, 'mean': 120, 'count': count})

    def test_expr_matches_measures_in_ns(self):
        """B-01: expr_matches' measures rows [from, to, dt, count] in ns, the count and measures_total as they are."""
        r = W.ns_out([{'op': 'expr_matches', 'measures': [[20000, 100000, 80000, 1]], 'measures_total': 1}], True)[0]
        self.assertEqual((r['measures'], r['measures_total']), ([[20, 100, 80, 1]], 1))

    def test_expr_matches_list_measures_in_ns(self):
        """B-01: expr_matches with no id: each expression's measures in ns as its first is."""
        x = {'id': 1, 'n': 1, 'first': 4000, 'measures': {'n': 1, 'min': 1000, 'max': 1000, 'mean': 1000}}
        r = W.ns_out([{'op': 'expr_matches', 'exprs': [x]}], True)[0]
        self.assertEqual(r['exprs'], [{'id': 1, 'n': 1, 'first': 4, 'measures': {'n': 1, 'min': 1, 'max': 1, 'mean': 1}}])

    def test_every_command_said_timed_or_not(self):
        """A-08: each command of the page is in TIMED_ANSWERS (ns_out converts its times) or UNTIMED_ANSWERS (none): a new
        command fails here until someone decides, so a time in ps does not reach an agent unseen."""
        self.assertEqual(set(V.COMMANDS), W.TIMED_ANSWERS | W.UNTIMED_ANSWERS)
        self.assertFalse(W.TIMED_ANSWERS & W.UNTIMED_ANSWERS)

    def test_untimed_left_alone(self):
        """(the other side of B-01) an untimed page's measures are cycles: nothing divided."""
        r = [{'op': 'expr', 'min': 1, 'measures': {'n': 1, 'min': 2, 'max': 2, 'mean': 2}}]
        self.assertEqual(W.ns_out(r, False), r)


@H.needs(svabuild.find_bin(), 'no sva CLI')
class FindMeasures(unittest.TestCase):
    """wave_find's measures of an expression over stretches() (the sva CLI finds the matches)."""
    @classmethod
    def setUpClass(cls):
        cls.d = H.tmp()
        cls.vcd = stretches(cls.d.name)

    @classmethod
    def tearDownClass(cls):
        cls.d.cleanup()

    def call(self, tool, **a):
        text, err = W.call(tool, {'dump': self.vcd, **a})
        self.assertFalse(err, text)
        return json.loads(text)

    def error(self, tool, **a):
        text, err = W.call(tool, {'dump': self.vcd, **a})
        self.assertTrue(err, text)
        return text

    def counts(self, **a):
        return [r[3] for r in self.call('wave_find', expr='a', **a)['measure_rows']]

    def test_count_interval_open_at_its_start(self):
        """T-01: the count is of the edges in (start, end]. The first stretch is [25, 55] ns; tick rises at 25 (its start: not
        counted) and 40 -> 1; falls at 30 and 55 (its end: counted) -> 2; either -> 3. The mutant of expr_measures "both
        bisect_right -> bisect_left" counts [start, end): rise 2, fall 1 — killed by both; either bisect alone changed: rise 2
        (the first) or fall 1 (the second) — killed too."""
        self.assertEqual(self.counts(measure='each', count='tick'), [1, 0, 0])
        self.assertEqual(self.counts(measure='each', count='tick:fall'), [2, 0, 0])
        self.assertEqual(self.counts(measure='each', count={'signal': 'tick', 'edge': 'edge'}), [3, 0, 0])
        # next: (25, 85] and (85, 145]: the rise at 40 alone, the one at 25 not
        self.assertEqual(self.counts(measure='next', count='tick'), [1, 0])
        self.assertEqual(self.call('wave_find', expr='a', measure='each', count='tick:fall')['measures']['count'],
                         {'signal': 'tb.tick', 'edge': 'fall', 'min': 0, 'max': 2, 'total': 2})

    def test_count_bus_changes_through_x_and_z(self):
        """T-02: a bus's changes counted each, through x and z (the page's rule, which its own count breaks: B-02 of the report):
        in (25, 55] the bus goes 0 -> 0x1x (28) -> 1x1x (31) -> xxxx (34) -> zzzz (37) -> 0 (41): 5; in (85, 115] 3 (90), 7 (100): 2."""
        r = self.call('wave_find', expr='a', measure='each', count='bus')
        self.assertEqual([x[3] for x in r['measure_rows']], [5, 2, 0])
        self.assertEqual(r['measures']['count'], {'signal': 'tb.bus', 'edge': 'change', 'min': 0, 'max': 5, 'total': 7})

    def test_a_stretch_cut_by_the_window_is_said(self):
        """B-03: "to" in the middle of the last stretch (160 of [145, 175]): the stretch cut is measured as a whole one — min 15,
        mean 25 of stretches that are 30 ns each — and nothing in the answer says so. Right: the cut one left out of min / mean
        (min 30), or marked (a key or a note with "cut")."""
        r = self.call('wave_find', expr='a', measure='each', to=160)
        self.assertTrue('cut' in json.dumps(r) or r['measures']['min'] == 30,
                        f'a stretch cut at "to" measured as a whole one, no word: {r["measures"]} {r["measure_rows"]}')

    def test_next_from_keeps_the_stretches(self):
        """B-04: the next page of a measured answer (next_from, after the first match listed) starts in the middle of the first
        stretch [25, 55]: its matches at 35 and 45 become a "stretch" of their own (35 -> 85: 50 ns beside the 60 of the others).
        Right: the measures' pages go by the stretches (a cursor of their own, measures_next_from), or the next page starts
        after the stretch."""
        one = self.call('wave_find', expr='a', measure='next', limit=1)
        self.assertEqual((one['measure_rows'], one['measures_more']), ([[25, 85, 60]], 1))
        if 'measures_next_from' in one:
            return
        two = self.call('wave_find', expr='a', measure='next', limit=1, **{'from': one['next_from']})
        self.assertGreaterEqual(two['measure_rows'][0][0], 55,
                                f'page 2 from {one["next_from"]} measures from inside page 1\'s stretch [25, 55]: {two["measure_rows"]}')

    def test_measure_of_a_signal_refused(self):
        """M-01: measure / count go with "expr" only: with "signal" they are dropped without a word (the answer of the edges, no
        measures). Right: refused, naming measure."""
        self.assertIn('measure', self.error('wave_find', signal='a', edge='rise', measure='next'))

    def test_the_measures_of_a_window_and_their_pages(self):
        """B-03, B-04, B-09 fixed: a stretch cut by "from" / "to" is listed, left out of min / mean, named in measures.cut; the
        measures' pages go by measures_next_from (the edge after the last stretch listed) and together give the whole; over the
        matches the engine lists (MAX_MATCHES, lowered here) the measures say truncated and the last stretch is a cut one."""
        r = self.call('wave_find', expr='a', measure='each', to=160)
        self.assertEqual(r['measures']['cut'], [{'from': 145, 'to': 160, 'at': 'end'}])
        self.assertEqual((r['measures']['min'], r['measures']['mean']), (30, 30))
        r = self.call('wave_find', expr='a', measure='each', count='tick', **{'from': 30})
        self.assertEqual(r['measures']['cut'], [{'from': 35, 'to': 55, 'at': 'start'}])
        self.assertEqual(r['measures']['count'], {'signal': 'tb.tick', 'edge': 'rise', 'min': 0, 'max': 0, 'total': 0})
        self.assertNotIn('cut', self.call('wave_find', expr='a', measure='each', **{'from': 55})['measures'])
        for kind, want in (('each', [[25, 55, 30], [85, 115, 30], [145, 175, 30]]), ('next', [[25, 85, 60], [85, 145, 60]])):
            rows, frm = [], None
            for _ in range(5):
                r = self.call('wave_find', expr='a', measure=kind, limit=1, **({'from': frm} if frm else {}))
                rows += r['measure_rows']
                self.assertNotIn('cut', r['measures'])
                frm = r.get('measures_next_from')
                if not frm:
                    break
            self.assertEqual(rows, want, kind)
        old = W.MAX_MATCHES
        W.MAX_MATCHES = 5
        try:
            r = self.call('wave_find', expr='a', measure='each')
        finally:
            W.MAX_MATCHES = old
        self.assertEqual(r['measures']['truncated'], {'matches': 5, 'of': 9, 'to': 95})
        self.assertEqual(r['measures']['cut'], [{'from': 85, 'to': 105, 'at': 'end'}])
        self.assertEqual((r['measures']['n'], r['measures']['min']), (2, 30))

    def test_a_select_and_a_string_counted(self):
        """M-11, B-11: a select counted names its bits; measure "" refused."""
        self.assertEqual(self.call('wave_find', expr='a', measure='each', count='bus[1:0]')['measures']['count']['signal'], 'tb.bus[1:0]')
        self.assertIn('next', self.error('wave_find', expr='a', measure=''))

    def test_measures_pins(self):
        """T-04: what no test held: the clock and its edge given (negedge: a seen 1 at 30 40 50, the stretch [30, 60], clk's rises
        in it 35 45 55), measures_more beside the whole n, count alone is measure next, a select of a bus counted by its own bits
        (bus[1:0] in (25, 55]: 00 -> 1x -> xx -> zz -> 00, the change of bit 3 at 31 not its: 4; in (85, 115]: 3 at 90: 1), no
        match: n 0 and no min."""
        r = self.call('wave_find', expr='a', edge='negedge', clock='clk', measure='each', count='clk')
        self.assertEqual((r['edge'], r['clock']), ('negedge', 'tb.clk'))
        self.assertEqual(r['measure_rows'], [[30, 60, 30, 3], [90, 120, 30, 3], [150, 180, 30, 3]])
        r = self.call('wave_find', expr='a', measure='each', limit=1)
        self.assertEqual((r['measure_rows'], r['measures_more']), ([[25, 55, 30]], 2))
        self.assertEqual(r['measures'], {'kind': 'each', 'n': 3, 'min': 30, 'max': 30, 'mean': 30})
        self.assertEqual((len(r['rows']), r['more']), (1, 8))
        r = self.call('wave_find', expr='a', count='tick')
        self.assertEqual((r['measures']['kind'], r['measure_rows']), ('next', [[25, 85, 60, 1], [85, 145, 60, 0]]))
        self.assertNotIn('measures_more', r)
        self.assertEqual(self.counts(measure='each', count='bus[1:0]'), [4, 1, 0])
        r = self.call('wave_find', expr='a && !a', measure='next', count='tick')
        self.assertEqual((r['matches'], r['measures'], r['measure_rows']), (0, {'kind': 'next', 'n': 0, 'count': {'signal': 'tb.tick', 'edge': 'rise'}}, []))
        self.assertEqual(self.call('wave_find', expr='a && !a', measure='each')['measures'], {'kind': 'each', 'n': 0})


# a page as wave_page {signals: ['tb.*', 'tb.u.*']} makes it (vcd2wavedrom without --hierarchy): rows named from the scope, each
# with "abs", its path in the dump
FLAT = {'signal': [{'name': 'clk', 'abs': 'tb.clk', 'wave': 'p.......'}, {'name': 'a', 'abs': 'tb.a', 'wave': '0.1.0...'},
                   {'name': 'u.tick', 'abs': 'tb.u.tick', 'wave': '01010101'}],
        'time': {'t0': 0, 't1': 80000, 'cycle': 10000, 'unit': 'ps'}}
# one name at two depths (tb.en a bit, tb.dut.en a bus) and at one depth twice (tb.u1.go, tb.u2.go)
DEEP = {'signal': [{'name': 'clk', 'wave': 'p.......'},
                   ['tb', {'name': 'en', 'wave': '0.1.0...'},
                    ['dut', {'name': 'en', 'wave': '=.=.....', 'data': ['0', '1'], 'width': 8}, {'name': 'b', 'wave': '0.1.....'}],
                    ['other', {'name': 'b', 'wave': '0.1.....'}],
                    ['u1', {'name': 'go', 'wave': '0.1.....'}], ['u2', {'name': 'go', 'wave': '01......'}]]],
        'time': {'t0': 0, 't1': 80000, 'cycle': 10000, 'unit': 'ps'}}


def ed(doc):
    return V.Editor(V.Model(doc), None)


class Twin(unittest.TestCase):
    """The expr command of tools/viewedit.py beside the page's (wavelens/sva.js exprCmd, countRow)."""
    def run_ok(self, e, *ops):
        res = e.run(list(ops))
        for r in res:
            self.assertNotIn('error', r, r)
        return res

    def test_count_by_the_dump_path(self):
        """M-02: a row the page names shorter than the dump (u.tick, "abs" tb.u.tick): the page's countRow takes its path in the
        dump (r.src.abs), the twin's Model keeps "path" alone and drops "abs": count "tb.u.tick" is no signal there. (The
        fixture is a document with "abs", as a page's own; the Model is what loses it.)"""
        e = ed(FLAT)
        self.run_ok(e, {'op': 'expr', 'text': 'a', 'measure': 'next', 'count': 'u.tick'})   # as the row is named: fine today
        r = e.run([{'op': 'expr', 'id': 1, 'count': 'tb.u.tick'}])[0]
        self.assertNotIn('error', r)

    def test_measure_zero_refused(self):
        """M-03: measure 0 — the page: "measure is next or each (null: none), not 0"; the twin's `not in (None, False)` takes 0
        for false and answers an id."""
        r = ed(DEEP).run([{'op': 'expr', 'text': 'en', 'measure': 0}])[0]
        self.assertIn('next or each', r.get('error', ''), r)

    def test_count_zero_refused(self):
        """M-03: count 0 — the page: "count is a signal …, not 0"; the twin's `not in (None, False, '')` takes 0 for false."""
        r = ed(DEEP).run([{'op': 'expr', 'text': 'en', 'count': 0}])[0]
        self.assertIn('count is a signal', r.get('error', ''), r)

    def test_a_kept_count_checked_in_the_new_scope(self):
        """M-03: the scope changed, the count kept: the page resolves the count again (from the top "go" is tb.u1.go and tb.u2.go:
        "more than one signal", the command refused); the twin checks a count only when the command gives one and keeps a state
        the page will not draw."""
        e = ed(DEEP)
        self.run_ok(e, {'op': 'expr', 'text': 'b', 'measure': 'next', 'count': 'go', 'scope': 'tb.u1'})
        r = e.run([{'op': 'expr', 'id': 1, 'scope': ''}])[0]
        self.assertIn('more than one signal', r.get('error', ''), r)

    def test_count_with_a_line_break(self):
        """B-05: a count's text with a line break: count_norm's pattern does not match ("." stops at the break), m.group of None —
        the command answers "AttributeError: 'NoneType' object has no attribute 'group'", not its own words of the count."""
        e = ed(DEEP)
        self.run_ok(e, {'op': 'expr', 'text': 'en'})
        r = e.run([{'op': 'expr', 'id': 1, 'count': 'cl\nk'}])[0]   # (never raised: Editor.run answers each command)
        self.assertIn('error', r)
        self.assertNotIn('AttributeError', r['error'])
        self.assertIn('count', r['error'])

    def test_the_fixes_of_the_twin(self):
        """B-12, B-11, M-05, M-10, M-03 fixed in the twin as in the page: row false turns the measure off; a string row counts
        its changes only; a row ƒ named "ƒ <text>" is a signal of the commands; limit / offset / own of a wrong kind refused;
        a copy (clk#2) counted by its own path."""
        doc = dict(DEEP, signal=DEEP['signal'] + [{'name': 'st', 'kind': 'string', 'wave': '==..', 'data': ['A', 'B']}])
        e = ed(doc)
        self.run_ok(e, {'op': 'expr', 'text': 'clk', 'measure': 'each', 'count': 'st'})
        self.assertIn('holds values', e.run([{'op': 'expr', 'id': 1, 'count': 'st:rise'}])[0].get('error', ''))
        self.run_ok(e, {'op': 'expr', 'id': 1, 'row': False})
        self.assertEqual(V.expr_norm(e.st['exprs'][0])['measure'], None)
        self.assertTrue(V.expr_norm({'expr': 'a', 'row': False, 'measure': 'each'})['row'])
        self.run_ok(e, {'op': 'expr', 'id': 1, 'row': True}, {'op': 'marker', 't': '20ns', 'signal': 'ƒ clk'})
        self.assertEqual(e.st['markers'][-1]['signal'], 'ƒ clk')
        self.assertIn('no signal', e.run([{'op': 'marker', 't': '20ns', 'signal': 'ƒ nothing'}])[0].get('error', ''))
        for bad in ({'op': 'rows', 'offset': -2}, {'op': 'rows', 'limit': 'x'}, {'op': 'modules', 'limit': 0},
                    {'op': 'hide', 'signals': {'scope': 'tb', 'own': 1}}):
            self.assertIn('error', e.run([bad])[0], bad)
        self.run_ok(e, {'op': 'duplicate', 'signals': 'clk'}, {'op': 'expr', 'text': 'tb.en', 'count': 'clk#2'})

    def test_count_nearest_the_top_and_from_its_scope(self):
        """T-03: a count's name at two depths (tb.en a bit, tb.dut.en a bus): with no scope the one nearest the top (the bit: its
        rise counted, no "more than one"); from tb.dut the module's own (the bus: rise refused, change taken); from tb.other up
        to tb's. The mutant "the nearest-the-top filter deleted" (viewedit.py count_ok: top = min(…), hit = […]) answers "en is
        more than one signal" to the first command — killed; go, twice at one depth, stays ambiguous with the filter."""
        e = ed(DEEP)
        self.run_ok(e, {'op': 'expr', 'text': 'clk', 'count': 'en:rise'}, {'op': 'expr', 'text': 'b', 'scope': 'tb.other', 'count': 'en:rise'},
                    {'op': 'expr', 'text': 'b && clk', 'scope': 'tb.dut', 'count': 'en'},
                    {'op': 'expr', 'text': '!b', 'scope': 'tb.dut', 'count': 'tb.en:fall'})
        bad = e.run([{'op': 'expr', 'text': '!clk', 'scope': 'tb.dut', 'count': 'en:rise'}, {'op': 'expr', 'text': '!clk', 'count': 'go'}])
        self.assertIn('en is a bus (8 bits)', bad[0].get('error', ''), bad[0])
        self.assertIn('"go" is more than one signal: tb.u1.go, tb.u2.go', bad[1].get('error', ''), bad[1])
        self.assertEqual(len(e.st['exprs']), 4)


@H.needs(svabuild.find_bin(), 'no sva CLI')
class Protocol(unittest.TestCase):
    """M-08, M-10 over the MCP: sva_bin refused from an agent; offset of a wrong kind; view_get's scope without rows."""
    def test_refusals(self):
        with H.tmp() as d:
            v = stretches(d)
            text, err = W.call('wave_find', {'dump': v, 'expr': 'a', 'sva_bin': '/bin/true'}, agent=True)
            self.assertTrue(err and 'server' in text, text)
            for tool, a in (('wave_signals', {'offset': -3}), ('wave_scopes', {'offset': -1})):
                text, err = W.call(tool, {'dump': v, **a})
                self.assertTrue(err and 'offset' in text, (tool, text))


class Table(unittest.TestCase):
    """T-09: tests/measure_cases.json, the twin's side (the page's: tests/review_1202_measures.py, the same table)."""
    def test_the_twin_makes_what_the_table_says(self):
        with open(os.path.join(os.path.dirname(__file__), '..', 'measure_cases.json'), encoding='utf-8') as f:
            cases = json.load(f)['cases']
        for c in cases:
            n = V.expr_norm(c['in'])
            self.assertEqual({k: n[k] for k in ('row', 'measure', 'count')}, c['norm'], c['in'])


class Lint(unittest.TestCase):
    """The lint of a config's expressions (vcd2wavedrom.expr_lint), called as tests/unit/test_vcd2wavedrom.py Lint does."""
    SIG = [{'name': 'clk', 'abs': 'tb.clk', 'tv': []}, {'name': 'a', 'abs': 'tb.a', 'tv': []}]

    def lint(self, *exprs):
        doc = {'meta': {'from_ps': 0, 'to_ps': 1e6}, 'signal': self.SIG, 'sva': {'exprs': list(exprs), 'files': []}}
        return vcd2wavedrom.lint(doc, argparse.Namespace(marker=[], no_match=[], scope='tb'), 'views.v')

    def test_an_expression_name_is_checked(self):
        """(beside D-01) the expression's own names are checked: the lint reaches these expressions."""
        self.assertEqual(self.lint({'expr': 'a', 'measure': 'next', 'count': 'clk'}), [])
        self.assertEqual([w.split(':')[0] for w in self.lint({'expr': 'aa', 'measure': 'next', 'count': 'clk'})], ['expr-name-missing'])

    def test_a_count_name_is_checked(self):
        """D-01: an expression's "count" names no signal of the view (clkk): the page draws its arrows with no count and a word
        on its row only; the lint, which names an expression's own unknown signal, says nothing of the count's."""
        w = self.lint({'expr': 'a', 'measure': 'next', 'count': 'clkk'})
        self.assertTrue(any('clkk' in x for x in w), f'no lint of the count "clkk": {w}')
