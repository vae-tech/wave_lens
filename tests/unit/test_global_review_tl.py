"""Global review 2026-11-22, area TL (the tools from the command line): the findings a Python test can hold. Each bug's test is an
expectedFailure with its id; the repro scripts of the rest (playwright, cocotb, Verilator) are kept with the report."""
import json, os, sys, unittest

from . import helpers as H

sys.path.insert(0, H.TOOLS)
sys.path.insert(0, os.path.join(H.ROOT, 'python'))
import gtkw  # noqa: E402
import viewedit  # noqa: E402

HEAD = ('$timescale 1ns $end\n$scope module tb $end\n$var wire 1 ! clk $end\n$var wire 8 " data [7:0] $end\n'
        '$scope module u_a $end\n' + ''.join(f'$var wire 2 {c} s{i} [1:0] $end\n' for i, c in enumerate('#%&()*+,-./0')) +
        '$upscope $end\n$upscope $end\n$enddefinitions $end\n')
BODY = '#0\n0!\nb0 "\n' + ''.join(f'b0 {c}\n' for c in '#%&()*+,-./0') + '#10\n1!\nb101 "\n#20\n0!\n'


class Gtkw(unittest.TestCase):
    def test_a_marker_with_no_name(self):
        """What holds: the named markers of the "*" line come as A, B …"""
        g = gtkw.parse('*-16.0 250 400 -1 900\n@28\ntb.clk\n')
        self.assertEqual([m['label'] for m in g['markers']], ['marker', 'A', 'C'])

    # fixed: B-49
    def test_a_marker_name_as_gtkwave_writes_it(self):
        """TL-06: GTKWave writes a named marker's text as `[markername] AStart of frame` (its format string "[markername] %s%s": the
        letter and the text glued); gtkw.py reads only `[markername_A] text`, which GTKWave never writes: the names are lost
        without a note."""
        g = gtkw.parse('*-16.0 250 400 -1\n[markername] AStart of frame\n@28\ntb.clk\n')
        self.assertEqual(g['markers'][1]['label'], 'A Start of frame')

    # fixed: B-50
    def test_a_bit_of_a_bus_as_gtkwave_writes_it(self):
        """TL-07: a bus opened in GTKWave is saved bit by bit as `(3)tb.data[7:0]`; gtkw.py takes "(3)tb.data" for a path, so the
        trace is "not in the dump, left out" (its own bit form, `tb.data[3]`, is what a VCD of single bits gives)."""
        g = gtkw.parse('@28\n(3)tb.data[7:0]\n')
        self.assertEqual((g['signals'][0]['path'], g['signals'][0].get('bit')), ('tb.data', 3))


class ViewEdit(unittest.TestCase):
    DOC = {'signal': [['tb', {'name': 'clk', 'wave': 'p.'}, {'name': 'data', 'wave': '==', 'data': ['1', '2'], 'width': 8}]]}

    def run_ops(self, ops):
        ed = viewedit.Editor(viewedit.Model(self.DOC))
        return ed.run(ops), ed.st

    def test_the_cycles_clock_is_one_bit(self):
        """What holds: cycles refuses a bus as its clock, as the page does."""
        res, _ = self.run_ops([{'op': 'cycles', 'clock': 'tb.data'}])
        self.assertIn('not a 1-bit signal', res[0].get('error', ''))

    # fixed: B-47
    def test_the_gaps_clock_is_one_bit_and_there(self):
        """TL-04: `gaps clock` on a file takes a bus, a module or a name of nothing ("gapClock": "nosuch") and answers ok; the page
        (edit.js, review 2026-11-21 B-27) refuses both: "not a 1-bit signal", "no signal". The fix went into one twin."""
        res, st = self.run_ops([{'op': 'gaps', 'clock': 'tb.data'}, {'op': 'gaps', 'clock': 'nosuch'}])
        self.assertTrue(all('error' in r for r in res), res)


class ConfigLife(unittest.TestCase):
    def make(self, d):
        vcd = H.vcd(d, BODY, HEAD, 'tb.vcd')
        types = {'wavelens': 'types', 'version': 1, 'producer': {'tool': 'test'},
                 'signals': {f'tb.u_a.s{i}': {'width': 2, 'enum': {'0': f'A{i}', '1': f'B{i}'}} for i in range(12)}}
        H.dump(types, os.path.join(d, 'tb.types.json'))
        return vcd

    # fixed: B-48
    def test_the_same_dump_gives_the_same_config(self):
        """TL-05: with a types file the config's "typed" is written in the order of a Python set (svtypes.apply's `given`): every run
        of mkconfig.py (make config) on the same dump writes another file, a diff in a config kept in git with nothing changed."""
        with H.tmp() as d:
            vcd, outs = self.make(d), set()
            for i in range(4):
                rc, _, err = H.run_tool('mkconfig', vcd, '--out', os.path.join(d, 'c.json'), '--force')
                self.assertEqual(rc, 0, err)
                outs.add(H.text(os.path.join(d, 'c.json')))
            self.assertEqual(len(outs), 1)

    # fixed: B-44
    def test_a_renamed_scope_in_the_views_too(self):
        """TL-08: --update --map OLD=NEW moves the catalog's settings ("keeps their settings") and leaves the views naming OLD:
        their "signals", bookmarks, "state" — the next mkhtml.py stops at `no signal "tb.u_a.s0"`."""
        with H.tmp() as d:
            vcd, cfg = self.make(d), os.path.join(d, 'tb.config.json')
            self.assertEqual(H.run_tool('mkconfig', vcd)[0], 0)
            c = H.load(cfg)
            c['views'] = {'v': {'signals': ['tb.clk', 'tb.u_a.s0'], 'bookmarks': [{'n': 1, 't': '10ns', 'signal': 'tb.u_a.s0', 'text': 'x'}]}}
            H.dump(c, cfg)
            with open(vcd, 'w', encoding='utf-8') as f:
                f.write(HEAD.replace('module u_a', 'module u_b') + BODY)
            rc, _, err = H.run_tool('mkconfig', vcd, '--update', '--map', 'tb.u_a=tb.u_b')
            self.assertEqual(rc, 0, err)
            rc, _, err = H.run_tool('mkhtml', '--config', cfg, '--lint')
            self.assertEqual(rc, 0, err)

    # fixed: B-43
    def test_a_view_past_the_end_of_the_dump_is_said(self):
        """TL-03: the run got shorter and a view's window ("from": "2us", "to": "3us") is past the dump's end (20 ns): the page draws
        a microsecond of every signal's last value, as if simulated, and lint says nothing."""
        with H.tmp() as d:
            vcd, cfg = self.make(d), os.path.join(d, 'tb.config.json')
            self.assertEqual(H.run_tool('mkconfig', vcd)[0], 0)
            c = H.load(cfg)
            c['views'] = {'late': {'from': '2us', 'to': '3us'}}
            H.dump(c, cfg)
            rc, _, err = H.run_tool('mkhtml', '--config', cfg, '--lint', '--strict')
            self.assertNotEqual(rc, 0, err)


class Tools(unittest.TestCase):
    def test_a_config_knows_its_signals(self):   # B-45: no names, no widths: a duplicate's bits refused, a pattern written as it stands
        with H.tmp() as d:
            cfg = os.path.join(d, 'c.json')
            H.dump({'waves': 'x.vcd', 'signals': {'tb.clk': {'show': True, 'width': 1}, 'tb.u.di': {'show': True, 'width': 8}, 'tb.u.valid': {'show': True, 'width': 1},
                                                   'tb.hid': {'show': False, 'width': 4}}, 'views': {'v': {'exact': True}}}, cfg)
            ops = lambda o: viewedit.edit_config(cfg, o, 'v')[0]
            self.assertEqual(ops([{'op': 'duplicate', 'signals': 'di', 'bits': '7:4'}])[0].get('copies'), ['tb.u.di[7:4]'])
            self.assertEqual(ops([{'op': 'hide', 'signals': 'valid'}])[0].get('hidden'), 1)
            self.assertEqual(H.load(cfg)['views']['v']['state']['hidden'], ['tb.u.valid'])
            self.assertIn('no signal', ops([{'op': 'hide', 'signals': 'nothere'}])[0]['error'])
            self.assertIn('no signal', ops([{'op': 'hide', 'signals': 'hid'}])[0]['error'])   # not shown: no row of the page

    def test_a_gap_is_two_times(self):   # B-52: an IndexError, a reversed one silent
        with H.tmp() as d:
            vcd = H.vcd(d, '#0\n0!\n' + ''.join(f'#{5 + 10 * k}\n1!\n#{10 + 10 * k}\n0!\n' for k in range(6)), HEAD, 'tb.vcd')
            for gap, text in (('100ns', 'a gap is FROM:TO'), ('300ns:100ns', 'is reversed')):
                rc, _, err = H.run_tool('vcd2wavedrom', '--waves', vcd, '--clock', 'tb.clk', '--signals', 'tb.clk', '--gap', gap)
                self.assertEqual((rc != 0, 'Traceback' in err), (True, False), err)
                self.assertIn(text, err)
            rc, _, err = H.run_tool('vcd2wavedrom', '--waves', vcd, '--exact', '--signals', 'tb.clk', '--from', '300ns', '--to', '100ns')
            self.assertEqual((rc != 0, 'the window is reversed' in err), (True, True), err)

    def test_an_edge_is_of_one_bit(self):   # B-55: "posedge X" on a bus matched nothing
        with H.tmp() as d:
            vcd = H.vcd(d, BODY, HEAD, 'tb.vcd')
            rc, _, err = H.run_tool('vcd2wavedrom', '--waves', vcd, '--exact', '--signals', 'tb.data', '--marker', 'posedge tb.data')
            self.assertEqual((rc != 0, 'an edge is of a 1-bit signal' in err), (True, True), err)

    def test_a_config_with_a_byte_order_mark(self):   # B-55
        with H.tmp() as d:
            vcd = H.vcd(d, BODY, HEAD, 'tb.vcd')
            cfg = os.path.join(d, 'c.json')
            with open(cfg, 'wb') as f:
                f.write(b'\xef\xbb\xbf' + json.dumps({'waves': vcd, 'signals': ['tb.clk'], 'views': {'v': {'exact': True}}}).encode())
            rc, _, err = H.run_tool('mkhtml', '--config', cfg, '--out', os.path.join(d, 'o.html'))
            self.assertEqual(rc, 0, err)
            page = os.path.join(d, 'o.html')
            self.assertIsNone(viewedit.Page(page).old_note())
            with open(page, encoding='utf-8') as f:   # B-54: a page of an older WaveLens than the tool is said
                text = f.read()
            cur = __import__('common').version()
            with open(page, 'w', encoding='utf-8') as f:
                f.write(text.replace(f"WaveLens = {{ version: '{cur}'", "WaveLens = { version: '0.20'"))
            self.assertIn('is a page of WaveLens 0.20', viewedit.Page(page).old_note() or '')


class CocotbMarks(unittest.TestCase):
    # fixed: B-41
    def test_two_test_modules_one_marks_file(self):
        """TL-01: each test module does `wl = Marks()` as the guide shows; two modules in one simulation are two objects writing one
        WAVELENS_MARKS file, each its own list numbered from 1: the file holds the last module's tests only (a failed test of the
        first is gone from the page: "2 tests: 2 passed") and TEST_CASE takes 1, 2 twice."""
        import wavelens_cocotb

        class Marks(wavelens_cocotb.Marks):
            clock = 0

            def now(self):
                Marks.clock += 1000
                return Marks.clock

        class Dut:
            _path = 'tb'

        async def test_a(dut):
            pass

        async def test_b(dut):
            pass
        with H.tmp() as d, H.stderr():
            path = os.path.join(d, 'm.json')
            for fn in (test_a, test_b):   # a module each
                wl = Marks(signal=None, path=path, logs=False)
                wl.begin(Dut(), fn)
                wl.end(None, {})
            doc = H.load(path)
        self.assertEqual([t['name'] for t in doc['tests']], ['test_a', 'test_b'])


if __name__ == '__main__':
    unittest.main()
