"""Global review 2026-11-22, area MC (the MCP server, tools/wavemcp.py, as an agent meets it): the bugs a Python test can
hold (expected failures, each with its id of the report) and two paths no test walked (a time with a fraction exactly on
an edge; a VCD and its FST answering alike for a wide bus, a real, a bus written bit by bit, an escaped name)."""
import json, os, socket, sys, time, unittest

from . import helpers as H

sys.path.insert(0, H.TOOLS)
import svabuild  # noqa: E402
import wavemcp as W  # noqa: E402

SVA = svabuild.find_bin()
HEAD = ('$timescale {ts} $end\n$scope module tb $end\n$var wire 1 ! clk $end\n$var wire 1 # valid $end\n$var wire 8 % data [7:0] $end\n'
        '$var wire 128 & wide [127:0] $end\n$var real 64 r temp $end\n$var wire 1 e \\esc.name[3] $end\n'
        '$var wire 1 b0 bb [0] $end\n$var wire 1 b1 bb [1] $end\n$upscope $end\n$enddefinitions $end\n')


def dump(tmp, name='d.vcd', ts='1ps', mul=1000, cycles=40):
    """A clock of period 10 (first rise at 5), valid high over the edges 25, 35 and 65 … 95; times in units of mul."""
    ev = {0: ['0!', '0#', 'bx %', 'b0 &', 'r0.5 r', '0e', '0b0', '0b1']}
    for k in range(cycles):
        ev.setdefault(5 + 10 * k, []).append('1!')
        ev.setdefault(10 + 10 * k, []).append('0!')
    for t, s in ((22, '1#'), (42, '0#'), (62, '1#'), (102, '0#'), (22, 'b10100101 %'), (105, 'b11111111 %'), (15, '1e'), (45, '1b0'), (55, '1b1'),
                 (30, 'b1' + '0' * 127 + ' &'), (40, 'b' + '1' * 128 + ' &'), (50, 'b1' + '0' * 64 + ' &'), (33, 'r-1.25e3 r')):
        ev.setdefault(t, []).append(s)
    if cycles > 100:
        ev.setdefault(1005, []).append('b10101010 %')
    body = ''.join(f'#{t * mul}\n' + '\n'.join(ev[t]) + '\n' for t in sorted(ev)) + f'#{(5 + 10 * cycles) * mul}\n'
    return H.vcd(tmp, body, HEAD.format(ts=ts), name)


def call(tool, **a):
    text, err = W.call(tool, a)
    if err:
        raise AssertionError(text)
    return json.loads(text)


class Answers(unittest.TestCase):
    def setUp(self):
        self.d = H.tmp()
        self.addCleanup(self.d.cleanup)

    def test_a_time_with_a_fraction_on_an_edge(self):
        """What holds (Wave.snap): "1.005us" is 1004999.9999999999 ps as a float product (PI-10 of this review: the cursor of
        a page reads before the edge); the wave_ tools answer the value after the change at 1005 ns, and a window that ends
        there has that change."""
        p = dump(self.d.name, cycles=101)
        self.assertNotEqual(1.005 * 1e6, 1005000)
        self.assertEqual(call('wave_values', dump=p, signals=['tb.data'], at=['1.005us', 1005, '1005000ps'])['rows'],
                         [[1005, '0xAA'], [1005, '0xAA'], [1005, '0xAA']])
        self.assertEqual(call('wave_changes', dump=p, signals=['tb.data'], **{'from': 500, 'to': '1.005us'})['signals']['tb.data']['changes'], [[1005, '0xAA']])
        self.assertEqual(call('wave_find', dump=p, signal='tb.data', edge='change', **{'from': '1.005us'})['times'], [1005])

    @H.needs(SVA, 'the sva CLI')
    def test_a_vcd_and_its_fst_answer_alike(self):
        """A wide bus, a real, a bus written bit by bit, an escaped name, an alias-free dump: the same answers of the FST."""
        p = dump(self.d.name)
        f = call('wave_to_fst', dump=p)['fst']
        sig = ['tb.data', 'tb.wide', 'tb.temp', 'tb.bb', 'tb.\\esc.name[3]', 'tb.wide[127]', 'tb.data[7:4]']
        for tool, a in (('wave_signals', {}), ('wave_values', {'signals': sig, 'at': [0, 22, 35, 45, 55, 105, 400]}),
                        ('wave_changes', {'signals': sig}), ('wave_stats', {'signals': sig[:5]}),
                        ('wave_find', {'expr': 'valid && bb == 1', 'scope': 'tb'})):
            with self.subTest(tool):
                self.assertEqual(call(tool, dump=p, **a), call(tool, dump=f, **a))

    @H.needs(SVA, 'the sva CLI')
    def test_the_occurrences_on_a_femtosecond_dump(self):
        """What holds on a ps dump (the other half of MC-01): two stretches of valid, 2 and 4 cycles."""
        r = call('wave_events', dump=dump(self.d.name), expr='valid', scope='tb', shapes=False)
        self.assertEqual([w[1:4] for w in r['windows']], [[2, 25, 2], [6, 65, 4]])

    @H.needs(SVA, 'the sva CLI')
    # fixed: B-57
    def test_the_occurrences_on_a_dump_finer_than_ps(self):
        """MC-01: `timescale 1fs`, edges that are no whole ps (a 644.53 MHz clock): sva eval rounds the cycles' times to ps
        and wave_events maps them back to its own edges by time, so an edge rounded down lands in the cycle before: the
        two stretches (2 and 4 cycles) come out as other ones of 1 cycle; the CLI's note of the rounding is dropped."""
        p = dump(self.d.name, ts='1fs', mul=155151)
        r = call('wave_events', dump=p, expr='valid', scope='tb', shapes=False)
        self.assertEqual([(w[1], w[3]) for w in r['windows']], [(2, 2), (6, 4)])

    @H.needs(SVA, 'the sva CLI')
    # fixed: B-56 (the engine refuses the bus whole: an error that says it, a select of its low bits answers)
    def test_the_cut_to_64_bits_is_said(self):
        """MC-02: an expression over a signal wider than 64 bits is evaluated over its low 64 bits (sva eval says so on
        stderr, sva_check hands it on in "messages"); wave_find answers a count with no word: `wide != 0` holds at 38 of
        the 40 edges and the answer is 1."""
        text, err = W.call('wave_find', {'dump': dump(self.d.name), 'expr': 'wide != 0', 'scope': 'tb'})
        self.assertTrue(err and "'wide' is 128 bits wide: at most 64 bits are evaluated" in text, text)
        text, err = W.call('wave_find', {'dump': dump(self.d.name), 'expr': 'wide[127]', 'scope': 'tb'})
        self.assertTrue(err and "bit 127 of 'wide': only its low 64 bits are evaluated" in text, text)
        self.assertEqual(call('wave_find', dump=dump(self.d.name), expr='wide[63:0] == 0', scope='tb')['matches'], 39)   # all edges but 45 ns (all ones)

    @H.needs(SVA, 'the sva CLI')
    def test_a_real_in_an_expression_is_refused(self):   # B-80: its text is no value of bits
        text, err = W.call('wave_find', {'dump': dump(self.d.name), 'expr': 'temp < 0', 'scope': 'tb'})
        self.assertTrue(err and 'tb.temp is a real: an assertion reads bits' in text, text)

    # fixed: B-58
    def test_a_page_is_not_written_over_the_dump(self):
        """MC-03: wave_page writes `out` whatever it is: here the dump itself (wave_cut and wave_to_fst refuse that)."""
        p = dump(self.d.name)
        size = os.path.getsize(p)
        text, err = W.call('wave_page', {'dump': p, 'signals': ['tb.clk'], 'out': p})
        self.assertTrue(err, text)
        self.assertEqual(os.path.getsize(p), size)


    def test_a_page_written_again_keeps_the_persons_marks(self):   # B-58: "edits": null after the same out, and over anything
        p, out = dump(self.d.name), os.path.join(self.d.name, 'o.html')
        call('wave_page', dump=p, signals=['tb.clk', 'tb.valid'], out=out)
        W.viewedit.edit_page(out, [{'op': 'bookmark', 'n': 4, 't': '30ns', 'text': 'mine'}])
        r = call('wave_page', dump=p, signals=['tb.clk', 'tb.valid', 'tb.data'], out=out)
        self.assertIn('are kept', ' '.join(r['notes']))
        self.assertEqual([b['text'] for b in W.viewedit.Page(out).state(W.viewedit.Page(out).view())['bookmarks']], ['mine'])
        other = os.path.join(self.d.name, 'notes.html')
        with open(other, 'w') as f:
            f.write('<p>my own page</p>')
        text, err = W.call('wave_page', {'dump': p, 'signals': ['tb.clk'], 'out': other})
        self.assertTrue(err and 'is no page of WaveLens' in text, text)
        text, err = W.call('wave_page', {'dump': p, 'signals': ['tb.clk'], 'out': os.path.join(self.d.name, 'a.txt')})
        self.assertTrue(err and '.html page or a .json' in text, text)

    def test_the_server_holds_a_bounded_number_of_changes(self):   # B-60
        p = dump(self.d.name, cycles=400)
        was = W.MAX_CHANGES
        self.addCleanup(setattr, W, 'MAX_CHANGES', was)
        W.WAVES.clear()
        W.MAX_CHANGES = 900
        call('wave_values', dump=p, signals=['tb.clk'], at=[0, 5])
        w = next(iter(W.WAVES.values()))
        self.assertTrue(0 < w.held() <= 900, w.held())
        W.MAX_CHANGES = 100
        text, err = W.call('wave_values', {'dump': p, 'signals': ['tb.clk'], 'at': [0]})   # (held already: not read again)
        W.WAVES.clear()
        text, err = W.call('wave_values', {'dump': p, 'signals': ['tb.clk'], 'at': [0]})
        self.assertTrue(err and 'wave_cut' in text and 'value changes' in text, text)
        W.MAX_CHANGES = was
        W.WAVES.clear()

    @H.needs(SVA, 'the sva CLI')
    def test_small_answers(self):
        p = dump(self.d.name)
        # B-61: "A5" is hex, B-64: the edge at the window's start is no change in it, B-65: a time finer than 1 ps, B-66: patterns, scopes
        self.assertEqual(call('wave_find', dump=p, signal='tb.data', value='A5')['matches'], 1)
        st = call('wave_stats', dump=p, signals=['tb.clk'], **{'from': 5, 'to': 45})['signals']['tb.clk']
        self.assertEqual((st['rises'], st['changes']), (4, 8))
        text, err = W.call('wave_diff', {'a': p, 'b': p, 'from': '100fs', 'to': '200fs'})
        self.assertTrue(err and 'finer than 1 ps' in text, text)
        self.assertEqual(call('wave_values', dump=p, signals=['tb.b*'], at=[60]), call('wave_values', dump=p, signals=['tb.bb'], at=[60]))
        self.assertEqual(call('wave_values', dump=p, signals=['tb.??lid'], at=[60])['columns'], ['t', 'tb.valid'])
        text, err = W.call('wave_signals', {'dump': p, 'scope': 'tb.nosuch'})
        self.assertTrue(err and 'no scope tb.nosuch' in text, text)
        # B-67: one vocabulary or the other
        self.assertEqual(call('wave_find', dump=p, expr='valid', scope='tb', edge='fall')['matches'], call('wave_find', dump=p, expr='valid', scope='tb', edge='negedge')['matches'])
        a = call('wave_sample', dump=p, signals=['tb.valid'], edge='fall', **{'from': 0, 'to': 100})
        self.assertEqual(a['edge'], 'negedge')
        text, err = W.call('wave_diff', {'a': p})   # B-62
        self.assertTrue(err and '"b" is required' in text, text)

    def test_a_live_command_is_taken_when_the_page_says_so(self):
        """B-59: a tab that died without /bye (a successful write to its stream is no more than that): the command is not taken, withdrawn, and
        the page does not run it later; one that said it starts it (ack) and is slow is kept (LiveLate)."""
        import threading, wavelive
        b = W.Bridge(port=0, token='t' * 20)
        self.addCleanup(b.close)
        was = wavelive.ACK_WAIT
        self.addCleanup(setattr, wavelive, 'ACK_WAIT', was)
        wavelive.ACK_WAIT = 0.2
        page = os.path.join(self.d.name, 'p.html')
        def connect(take):
            q = b.attach('abcd1234')
            b.hello('abcd1234', {'path': page, 'title': 't', 'views': [{'key': 'one', 'timed': True}], 'ack': True})
            def reader():
                m = q.get(timeout=5)
                b.delivered(m['rid'])   # written to the stream: a dead tab too
                got.append(b.ack('abcd1234', m['rid']) if take else m['rid'])
            got = []
            threading.Thread(target=reader, daemon=True).start()
            return got
        got = connect(False)
        with self.assertRaisesRegex(W.LiveGone, 'did not take the commands'):
            b.send('abcd1234', 'one', [{'op': 'state'}], timeout=0.5)
        self.assertEqual(b.pages(), [])   # taken for gone
        self.assertFalse(b.ack('abcd1234', got[0]), 'withdrawn: the page that comes late does not run it')
        got = connect(True)
        with self.assertRaisesRegex(W.LiveLate, 'took the commands'):
            b.send('abcd1234', 'one', [{'op': 'state'}], timeout=0.6)
        self.assertEqual(got, [True])
        self.assertEqual(len(b.pages()), 1)


# MC-04 / B-59: above; the page half (the tab of a headless page killed: "applied there" after 10 s, the edit nowhere) is the
# review's live2.py


if __name__ == '__main__':
    unittest.main()
