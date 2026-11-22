"""The global review of 2026-11-22, the page's parts no one walked (area PX): FSMs, structs, bus transactions, expressions,
pictures. The page itself is driven by the playwright scripts of the review (docs/reviews/review-2026-11-22-global); here
only what the standard library reaches. The tests of the bugs found carry expectedFailure and the finding's id."""
import json, os, unittest

from . import helpers as H

APB = """$timescale 1ns $end
$scope module tb $end
$var wire 1 ! pclk $end
$var wire 1 " psel $end
$var wire 1 # penable $end
$var wire 1 $ pwrite $end
$var wire 8 % paddr [7:0] $end
$var wire 8 & pwdata [7:0] $end
$var wire 8 ' state [7:0] $end
$upscope $end
$enddefinitions $end
#0
0!
0"
0#
1$
b0 %
b0 &
b0 '
#5
1!
#10
0!
#15
1!
1"
b10000 %
b10100001 &
b1 '
#20
0!
#25
1!
1#
#30
0!
#35
1!
0"
0#
b10 '
#40
0!
#45
1!
#50
0!
"""


class GlobalReviewPx(unittest.TestCase):
    def config(self, tmp):
        dump = H.vcd(tmp, '', header=APB, name='apb.vcd')
        out = os.path.join(tmp, 'apb.config.json')
        rc, _, err = H.run_tool('mkconfig', dump, '--out', out)
        self.assertEqual(rc, 0, err)
        return H.load(out)

    # fixed: B-78 (the row stays out of the page, its value goes with it: meta.constants, which bus.js reads as the role)
    def test_a_bus_port_keeps_its_constant_signals(self):
        """PX-01: a write-only test (PWRITE tied high) — mkconfig leaves the constant PWRITE out of the page, and the
        page's bus decoder (wavelens/bus.js: a role with no row reads 0) listed every write as a read `R 0x10 → ?`."""
        with H.tmp() as tmp:
            sig = self.config(tmp)['signals']
            self.assertTrue(sig['tb.psel']['show'])
            self.assertEqual((sig['tb.pwrite']['show'], sig['tb.pwrite']['changes']), (False, 0))
            rc, out, err = H.run_tool('vcd2wavedrom', '--config', os.path.join(tmp, 'apb.config.json'))
            self.assertEqual(rc, 0, err)
            self.assertEqual(json.loads(out)['meta']['constants'], {'tb.pwrite': '1'})

    def test_fsmstats_counts_a_state_bus_by_hand(self):
        """A gap: fsmstats.py against numbers derived by hand (the smoke compares it with the page only): x before the
        first value, a code without a label, the last state held to the end."""
        with H.tmp() as tmp:
            dump = H.vcd(tmp, '', header=APB, name='apb.vcd')
            rc, out, err = H.run_tool('fsmstats', dump, '--signal', 'state', '--enum', 'tb.state=0:IDLE,1:RUN,3:NEVER', '--json')
            self.assertEqual(rc, 0, err)
            s = json.loads(out)
            self.assertEqual([(x['state'], x['entries'], x['time'], x['first']) for x in s['states']],
                             [('IDLE', 1, 15000, 0), ('RUN', 1, 20000, 15000), ('NEVER', 0, 0, None)])
            self.assertEqual([(x['state'], x['entries'], x['time']) for x in s['invalid']], [('2 (no label)', 1, 15000)])
            self.assertEqual(s['never'], ['NEVER'])
            self.assertEqual([(c['from'], c['to'], c['count'], c['first']) for c in s['changes']],
                             [('IDLE', 'RUN', 1, 15000), ('RUN', '2 (no label)', 1, 35000)])


if __name__ == '__main__':
    unittest.main()
