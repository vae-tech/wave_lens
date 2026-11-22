"""The global review of 2026-11-22, assertions (area SV): `sva eval` over hand-made dumps against verdicts derived by hand
from IEEE 1800-2017 clause 16. One letter per start cycle: P pass, F fail, V vacuous, A active, D disabled, - no attempt.
The tests of the bugs found carry expectedFailure and the finding's id (docs/reviews/review-2026-11-22-global)."""
import json, os, subprocess, tempfile, unittest

from . import helpers as H

SVA = os.environ.get('WAVELENS_SVA') or os.path.join(H.ROOT, 'bin', 'linux-x86_64', 'sva')
LETTER = {'pass': 'P', 'fail': 'F', 'vacuous': 'V', 'active': 'A', 'disabled': 'D', 'capped': 'C'}


def dump(path, sigs, width=None, extra_vars='', extra_init=''):
    """A VCD: a clock rising at 5, 15, 25 ... ns; sigs {name: one value per cycle}, the value sampled at cycle k written at
    10 * k ns (in the low phase of the clock, so what an edge samples is plain)."""
    width = width or {}
    n = max(len(v) for v in sigs.values())
    ids = {name: chr(34 + i) for i, name in enumerate(sigs)}
    out = ['$timescale 1ns $end', '$scope module tb $end', '$var wire 1 ! clk $end']
    for name in sigs:
        w = width.get(name, 1)
        out.append(f'$var wire {w} {ids[name]} {name}' + (f' [{w - 1}:0]' if w > 1 and '[' not in name else '') + ' $end')
    out += [extra_vars] * bool(extra_vars) + ['$upscope $end', '$enddefinitions $end']
    val = lambda name, v: f'{v}{ids[name]}' if width.get(name, 1) == 1 else f'b{v} {ids[name]}'
    ev = {0: ['0!'] + [extra_init] * bool(extra_init)}
    for k in range(n):
        ev.setdefault(5 + 10 * k, []).append('1!')
        ev.setdefault(10 + 10 * k, []).append('0!')
        for name, vs in sigs.items():
            if k < len(vs) and (k == 0 or vs[k] != vs[k - 1]):
                ev.setdefault(10 * k, []).append(val(name, vs[k]))
    with open(path, 'w', encoding='utf-8', newline='') as f:
        f.write('\n'.join(out) + '\n' + ''.join(f'#{t}\n' + '\n'.join(ev[t]) + '\n' for t in sorted(ev)))
    return n


@H.needs(os.path.isfile(SVA), 'the sva CLI ($WAVELENS_SVA, or bin/linux-x86_64/sva)')
class Verdicts(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)

    def run_props(self, sigs, ports, props, width=None, scope='tb', **kw):
        """-> ({label: letters}, the results document, stderr)"""
        d = self.tmp.name
        n = dump(os.path.join(d, 't.vcd'), sigs, width, **kw)
        src = [f'module tb({ports});', '  default clocking @(posedge clk); endclocking']
        src += [f'  p{i}: assert property ({p});' for i, p in enumerate(props)] + ['endmodule']
        with open(os.path.join(d, 't.sv'), 'w', encoding='utf-8') as f:
            f.write('\n'.join(src) + '\n')
        r = subprocess.run([SVA, 'eval', '--waves', os.path.join(d, 't.vcd'), '--scope', scope, '--sva', os.path.join(d, 't.sv'), '--json', '--vacuous'],
                           capture_output=True, text=True)
        self.assertTrue(r.stdout.lstrip().startswith('{'), r.stdout + r.stderr)
        doc = json.loads(r.stdout)
        got = {}
        for a in doc['assertions']:
            s = ['-'] * n
            for x in a.get('attempts', []):
                s[x['start']] = LETTER[x['result']]
            got[a['name']] = ''.join(s)
        return got, doc, r.stderr

    def test_operators_by_hand(self):
        """The operators over one 10-cycle trace, each attempt's verdict derived by hand (the engine agrees: this holds it)."""
        sigs = {'a': '0110100100', 'b': '0011001000', 'c': '1110111111'}
        table = [
            ('a |-> ##1 b', 'VPPVFVVFVV'), ('a ##1 b', 'FPPFFFFFFF'), ('not (a ##1 b)', 'PFFPPPPPPP'), ('a |-> b[->1]', 'VPPVPVVAVV'),
            ('a |-> s_eventually b', 'VPPVPVVFVV'), ('$rose(a) |-> c', 'VPVVPVVPVV'), ('$fell(a) |-> !c', 'FVVPVFVVFV'),
            ('a ##[1:2] b |-> c', 'VFFVPVVVVV'), ('first_match(a ##[1:2] b) |-> c', 'VPFVPVVVVV'), ('a |-> ##[1:3] b', 'VPPVPVVAVV'),
            ('c throughout (a ##[1:3] b)', 'FPFFPFFAFF'), ('(a ##2 a) intersect (c ##1 !c ##1 c)', 'FFPFFFFFFF'),
            ('(a ##1 b) or (!a ##1 !b)', 'PPPPFFPFPA'), ('if (a) b else c', 'PFPFFPPFPP'), ('a |-> b[=1] ##1 c', 'VFFVPVVAVV'),
            ('a |-> always [0:1] c', 'VPFVPVVPVV'), ('c |-> s_nexttime a', 'PPFVFFPFFF'), ('c |-> nexttime a', 'PPFVFFPFFA'),
            ('(a |-> b) and (b |-> c)', 'VFPFFVPFVV'), ('(a |-> b) or (b |-> c)', 'VVPVVVPVVV'), ('a #=# b', 'FPPFFFFFFF'),
            ('disable iff (!c) a |-> ##[1:2] b', 'VPD-PVVFVV'), ('a |=> a |=> b', 'VPVVVVVVVV'), ('a |-> b[*0:1] ##1 !c', 'VFPVFVVFVV'),
        ]
        got, _, _ = self.run_props(sigs, 'input clk, a, b, c', [p for p, _ in table])
        for i, (p, want) in enumerate(table):
            self.assertEqual(got[f'p{i}'], want, p)

    # fixed: B-32
    def test_concatenation_wider_than_64_bits(self):
        """SV-01: {tdata, tkeep, tlast} with a 64-bit tdata is 73 bits; the engine keeps its low 64 without a word, so a
        change of tdata's top byte while the beat is stalled is not seen: $stable passes where the dump has the failure."""
        d0, d1 = format(0x1122334455667788, '064b'), format(0xFF22334455667788, '064b')
        sigs = {'tvalid': '011110', 'tready': '010010', 'tdata': [d0, d0, d0, d1, d1, d1], 'tkeep': ['11111111'] * 6, 'tlast': '000000'}
        got, doc, err = self.run_props(sigs, 'input clk, tvalid, tready, tlast, input [63:0] tdata, input [7:0] tkeep',
                                       ['tvalid && !tready |=> $stable({tdata, tkeep, tlast})', 'tvalid && !tready |=> $stable(tdata)'],
                                       width={'tdata': 64, 'tkeep': 8})
        self.assertEqual(got['p1'], 'VVFPVV')   # the bus alone: seen
        self.assertNotIn('p0', got)   # refused where it is written, not evaluated on its low 64 bits
        self.assertIn("p0: '{tdata, tkeep, tlast}' is 73 bits wide: at most 64 bits are evaluated", err)

    def test_a_signal_wider_than_64_bits(self):   # B-32 / B-79: the bus whole refused, a select of its low 64 bits read
        wide = lambda top: format((top << 64) | 0x55, '072b')
        sigs = {'go': '1111', 'w': [wide(0), wide(0), wide(1), wide(1)]}
        got, doc, err = self.run_props(sigs, 'input clk, go, input [71:0] w', ['go |-> w != 0', 'go |-> w[7:0] == 8\'h55', 'go |-> w[70] == 0'],
                                       width={'w': 72})
        self.assertEqual(got.get('p1'), 'PPPP')
        self.assertIn("p0: 'w' is 72 bits wide: at most 64 bits are evaluated", err)
        self.assertIn("p2: bit 70 of 'w': only its low 64 bits are evaluated", err)

    # fixed: B-35
    def test_select_of_an_ascending_range(self):
        """SV-04: `logic [0:7] d` (the dump says [0:7] too) = 8'b1000_0000: d[0] is its leftmost bit, 1. The engine reads
        every vector as [N-1:0], so d[0] is 0 and the check fails, with no note."""
        d = self.tmp.name
        dump(os.path.join(d, 't.vcd'), {'go': '111', 'd [0:7]': ['10000000'] * 3}, {'d [0:7]': 8})
        with open(os.path.join(d, 't.sv'), 'w', encoding='utf-8') as f:
            f.write('module tb(input clk, go, input [0:7] d);\n  p0: assert property (@(posedge clk) go |-> d[0] && !d[7]);\nendmodule\n')
        r = subprocess.run([SVA, 'eval', '--waves', os.path.join(d, 't.vcd'), '--scope', 'tb', '--sva', os.path.join(d, 't.sv'), '--json'], capture_output=True, text=True)
        a = json.loads(r.stdout)['assertions'][0]
        self.assertEqual((a['stats']['fail'], a['stats']['pass']), (0, 3), r.stderr)

    def test_selects_by_their_declared_range(self):   # B-35: [0:7] and [8:1] read by their indices, parts and +: -:
        d = self.tmp.name
        dump(os.path.join(d, 't.vcd'), {'go': '11', 'a [0:7]': ['11000101'] * 2, 'o [8:1]': ['10100011'] * 2}, {'a [0:7]': 8, 'o [8:1]': 8})
        props = ["a[0] && a[1] && !a[2] && a[7]", "a[0:3] == 4'b1100", "a[4:7] == 4'b0101", "a[2 +: 3] == 3'b000", "a[7 -: 2] == 2'b01",
                 "o[8] && !o[7] && o[1]", "o[8:5] == 4'b1010", "o[4 -: 4] == 4'b0011", "o[1 +: 2] == 2'b11"]
        with open(os.path.join(d, 't.sv'), 'w', encoding='utf-8') as f:
            f.write('module tb(input clk, go, input [0:7] a, input [8:1] o);\n' + ''.join(f'  p{i}: assert property (@(posedge clk) go |-> {p});\n'
                                                                                         for i, p in enumerate(props)) + 'endmodule\n')
        r = subprocess.run([SVA, 'eval', '--waves', os.path.join(d, 't.vcd'), '--scope', 'tb', '--sva', os.path.join(d, 't.sv'), '--json'], capture_output=True, text=True)
        res = {a['name']: (a['stats']['pass'], a['stats']['fail']) for a in json.loads(r.stdout)['assertions']}
        self.assertEqual(res, {f'p{i}': (2, 0) for i in range(len(props))}, r.stderr)
        bad = os.path.join(d, 'b.sv')
        with open(bad, 'w', encoding='utf-8') as f:
            f.write("module tb(input clk, go, input [0:7] a);\n  p0: assert property (@(posedge clk) go |-> a[3:0] == 0);\nendmodule\n")
        r = subprocess.run([SVA, 'eval', '--waves', os.path.join(d, 't.vcd'), '--scope', 'tb', '--sva', bad], capture_output=True, text=True)
        self.assertIn("[3:0] of 'a' goes the other way of its declared range", r.stderr)

    # fixed: B-34
    def test_parameter_of_the_instance(self):
        """SV-02: the checker's `parameter LAT = 2` is 3 in the simulated instance (the dump has `$var parameter ... LAT` = 3,
        b comes 3 cycles after a): `a |-> ##LAT b` is evaluated with the default 2 and fails, with no note."""
        d = self.tmp.name
        dump(os.path.join(d, 't.vcd'), {'a': '100000', 'b': '000100'}, extra_vars='$var parameter 32 p LAT [31:0] $end', extra_init='b11 p')
        with open(os.path.join(d, 't.sv'), 'w', encoding='utf-8') as f:
            f.write('module tb #(parameter LAT = 2) (input clk, a, b);\n  p0: assert property (@(posedge clk) a |-> ##LAT b);\nendmodule\n')
        r = subprocess.run([SVA, 'eval', '--waves', os.path.join(d, 't.vcd'), '--scope', 'tb', '--sva', os.path.join(d, 't.sv'), '--json'], capture_output=True, text=True)
        a = json.loads(r.stdout)['assertions'][0]
        self.assertEqual((a['stats']['fail'], a['stats']['pass']), (0, 1), r.stderr)
        self.assertIn("sva: parameter tb.LAT = 3 (the dump's tb.LAT; the file's default 2)", r.stderr)
        # --param over the dump's; a localparam keeps its value
        r = subprocess.run([SVA, 'eval', '--waves', os.path.join(d, 't.vcd'), '--scope', 'tb', '--sva', os.path.join(d, 't.sv'), '--json', '--param', 'LAT=2'],
                           capture_output=True, text=True)
        self.assertEqual(json.loads(r.stdout)['assertions'][0]['stats']['fail'], 1, r.stderr)
        with open(os.path.join(d, 'l.sv'), 'w', encoding='utf-8') as f:
            f.write('module tb (input clk, a, b);\n  localparam LAT = 2;\n  p0: assert property (@(posedge clk) a |-> ##LAT b);\nendmodule\n')
        r = subprocess.run([SVA, 'eval', '--waves', os.path.join(d, 't.vcd'), '--scope', 'tb', '--sva', os.path.join(d, 'l.sv'), '--json'], capture_output=True, text=True)
        self.assertEqual(json.loads(r.stdout)['assertions'][0]['stats']['fail'], 1, r.stderr)


if __name__ == '__main__':
    unittest.main()
