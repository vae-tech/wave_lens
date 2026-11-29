"""tools/vcd2wavedrom.py: values, labels, options and the conversion of the fixtures (exact and clock-sampled)."""
import json, os, shutil, subprocess, unittest

from tests.unit import helpers as H
import svabuild
import vcd2wavedrom as V
from common import WaveError


class Times(unittest.TestCase):
    """review 0.31 P2, T8: a config's times read as the page and viewedit.py read them."""
    TABLE = (('100NS', 1e5), ('0.1µs', 1e5), ('2.5us', 2.5e6), ('1e-3ns', 1), ('1E2ps', 100), ('3as', 3e-6), (' 5 ns ', 5000))

    def test_to_ps(self):
        for text, ps in self.TABLE:
            with self.subTest(text):
                self.assertAlmostEqual(V.to_ps(text), ps)
        for text in ('5', '-5ns', '5 parsecs', '1.2.3ns', 'ns', ''):
            with self.subTest(text), self.assertRaisesRegex(WaveError, 'bad time'):
                V.to_ps(text)

    def test_a_config_from(self):
        with H.tmp() as d:
            c = os.path.join(d, 'c.json')
            H.dump({'waves': H.fixture('names'), 'exact': True, 'signals': 'tb.clk', 'from': '0.001µs', 'to': '100NS'}, c)
            rc, out, err = H.run_tool('vcd2wavedrom', '--config', c)
        self.assertEqual(rc, 0, err)
        self.assertEqual(json.loads(out)['meta']['from_ps'], 1000)


class Golden(unittest.TestCase):
    # review VI T7: what the converter writes for each fixture, byte for byte (exact, every variable, by scope; enum.vcd
    # sampled by its clock too): a change of the text that json would read the same is a change of every page's bytes
    def test_the_fixtures(self):
        import dumpscan
        for f in sorted(os.listdir(H.VCD)):
            if not f.endswith('.vcd'):
                continue
            p = os.path.join(H.VCD, f)
            try:
                d = dumpscan.read(p, None)
            except WaveError:
                continue   # a dump the tools refuse (test_dumpscan, smoke readers)
            sigs = ','.join(q for q, v in d.vars.items() if v.kind != 'event')
            rc, out, err = H.run_tool('vcd2wavedrom', '--waves', f, '--exact', '--hierarchy', '--signals', sigs, cwd=H.VCD)
            if rc:
                continue
            with self.subTest(f):
                H.golden(self, f'vcd2wavedrom/{f[:-4]}.json', out)
        rc, out, err = H.run_tool('vcd2wavedrom', '--waves', 'enum.vcd', '--clock', 'tb.clk', '--signals', 'tb.clk,tb.state,tb.plain,tb.st.s', cwd=H.VCD)
        self.assertEqual(rc, 0, err)
        H.golden(self, 'vcd2wavedrom/enum.clock.json', out)

    def test_one_code_many_ways(self):
        # one code under two names (an alias in another scope), a vector in two ranges apart, a clock of 40 edges: "tv"
        # wrapped (16 pairs a line); exact and sampled; the signals asked in another order give each one the same
        head = ('$timescale 1ns $end\n$scope module tb $end\n$var wire 1 ! clk $end\n$var wire 8 " bus [7:0] $end\n'
                '$var wire 4 # d [7:4] $end\n$var wire 4 $ d [3:0] $end\n$scope module u $end\n$var wire 8 " bus_alias [7:0] $end\n'
                '$upscope $end\n$upscope $end\n$enddefinitions $end\n')
        body = ''.join(f'#{5 * i}\n{i % 2}!\n' + (f'b{i:b} "\nb{i % 16:b} #\nb{(i * 7) % 16:b} $\n' if i % 2 == 0 else '') for i in range(40))
        sigs = ['tb.clk', 'tb.bus', 'tb.d', 'tb.u.bus_alias']
        with H.tmp() as tmp:
            H.vcd(tmp, body, head, 'many.vcd')
            got = {}
            for name, args in (('many.exact', ['--exact', '--hierarchy']), ('many.clock', ['--clock', 'tb.clk'])):
                rc, out, err = H.run_tool('vcd2wavedrom', '--waves', 'many.vcd', *args, '--signals', ','.join(sigs), cwd=tmp)
                self.assertEqual(rc, 0, err)
                H.golden(self, f'vcd2wavedrom/{name}.json', out)
                got[name] = out
            rc, out, err = H.run_tool('vcd2wavedrom', '--waves', 'many.vcd', '--exact', '--hierarchy', '--signals', ','.join(reversed(sigs)), cwd=tmp)
            self.assertEqual(rc, 0, err)
        self.assertIn('"tv": [\n', got['many.exact'])
        def by_path(text):
            out = {}
            def walk(items):
                for it in items:
                    if isinstance(it, list):
                        walk(it[1:] if it and isinstance(it[0], str) else it)
                    else:
                        out[it.get('path', it['name'])] = {k: v for k, v in it.items() if k != 'same'}
            walk(json.loads(text)['signal'])
            return out
        a, b = by_path(got['many.exact']), by_path(out)
        for p in a:   # an alias is "same" as the one written first: its own transitions are the other's
            for x in (a, b):
                if 'tv' not in x[p]:
                    x[p]['tv'] = next(v['tv'] for v in x.values() if 'tv' in v and v.get('width') == x[p].get('width') and v is not x[p])
        self.assertEqual(a, b)


class Values(unittest.TestCase):
    def test_norm_literals(self):
        self.assertEqual(V.norm("8'ha5", 8), 'a5')
        self.assertEqual(V.norm("1'h1", 1), '1')
        self.assertEqual(V.norm("4'b0x01", 4), "'b0x01")          # a nibble of known bits and x: its binary digits
        self.assertEqual(V.norm("8'b0000x001", 8), "'b0000x001")
        self.assertEqual(V.norm("8'b1010xxxx", 8), 'ax')            # whole nibbles x: hex loses nothing
        self.assertEqual(V.norm("8'd64", 8), '40')
        self.assertEqual(V.norm("6'o17", 6), '0f')

    def test_norm_x_z_as_gtkwave(self):
        self.assertEqual(V.norm("8'bxxxxxxxx", 8), 'x')            # all x: one letter, as the page reads it
        self.assertEqual(V.norm("12'bzzzzzzzzzzzz", 12), 'z')
        self.assertEqual(V.norm("8'bzzzz0000", 8), 'z0')            # a nibble all z: z
        self.assertEqual(V.norm("8'bzz000000", 8), "'bzz000000")   # a partial z: the bits (GTKWave's hex: x0)
        self.assertEqual(V.norm("8'hxx", 8), 'x')                    # in hex, the same

    def test_bits_extension_and_slice(self):
        self.assertEqual(V.bits(b'1', 8, None), '01')
        self.assertEqual(V.bits(b'x1', 8, None), "'bxxxxxxx1")       # left-extended with x; bit 0 known
        self.assertEqual(V.bits(b'z', 12, None), 'z')
        self.assertEqual(V.bits(b'zz1', 12, None), "'bzzzzzzzzzzz1")
        self.assertEqual(V.bits(b'10100101', 8, (5, 2)), '9')
        self.assertEqual(V.bits(b'1u0h', 4, None), "'b1x01")         # VHDL U: unknown
        self.assertEqual(V.bits(b'01hl', 4, None), '6')

    def test_bits_texts(self):
        self.assertEqual(V.bits(b'r1.5', 64, None), '1.5')
        self.assertEqual(V.bits(b'r-3e-2', 64, None), '-0.03')
        self.assertEqual(V.bits(b'sHello', 1, None), 'Hello')

    def test_label_every_radix(self):
        cases = [(('ff', 8, None, 'hex'), '0xFF'), (('ff', 8, None, 'dec'), '255'), (('ff', 8, None, 'signed'), '-1'),
                 (('05', 8, None, 'bin'), '00000101'), (('08', 8, None, 'oct'), '0o10'), (('4142', 16, None, 'ascii'), '"AB"'),
                 (('3c00', 16, None, 'float'), '1'), (('3fc00000', 32, None, 'float'), '1.5'), (('80', 8, None, 'sq4'), '-8'),
                 (('18', 8, None, 'q4'), '1.5'), (('ff', 8, None, 'sq4'), '-0.0625'), (('f' * 15, 60, None, 'q4'), '72057594037927935.9375'), (('05', 4, None, None), '5'),
                 (('5', 4, {5: 'IDLE'}, None), 'IDLE'), (('x1', 8, None, 'hex'), 'x1'), (('ff', 8, None, 'unsigned'), '255'),
                 (("'b10x1", 4, None, None), 'x'), (("'b10x1", 4, None, 'bin'), '10x1'), (("'b1x0101", 6, None, 'hex'), 'x5'),
                 (('xz', 8, None, 'bin'), 'xxxxzzzz'), (('x1', 6, None, 'bin'), 'xx0001')]
        for args, want in cases:
            with self.subTest(args):
                self.assertEqual(V.label(*args), want)

    def test_gfmt_matches_js(self):
        for f, p, want in [(1.5, 7, '1.5'), (0.1, 7, '0.1'), (1e-7, 7, '1e-07'), (123456789.0, 7, '1.234568e+08'), (-0.0, 7, '-0'),
                           (float('inf'), 7, 'inf'), (float('nan'), 7, 'nan'), (2.5, 1, '3'), (0.125, 2, '0.13'),
                           (0.00001234, 7, '1.234e-05'), (0.0001234, 7, '0.0001234')]:
            with self.subTest(f=f, p=p):
                self.assertEqual(V.gfmt(f, p), want)

    def test_wave_of(self):
        self.assertEqual(V.wave_of(['0', '1', '1', None, '0'], 1, None), ('01.|0', [], []))
        self.assertEqual(V.wave_of(['5', '5', '6'], 4, {5: 'A', 6: 'B'}), ('8.9', ['A', 'B'], ['5', '6']))   # enum colour 3 + n % 7
        self.assertEqual(V.wave_of(['x', 'z', '1f'], 8, None), ('xz=', ['0x1F'], ['1f']))
        self.assertEqual(V.wave_of([V.X_TEXT, '1.5', '1.5'], 64, None, kind='real'), ('x=.', ['1.5'], []))
        self.assertEqual(V.wave_of(['0', '1', '0'], 1, None, clock=True), ('p..', [], []))


class Options(unittest.TestCase):
    CAT = {'tb.a': {'show': False}, 'tb.b_valid': {}, 'tb.c_valid': {'alias': 'cv'}, 'tb.u.d': {}}

    def test_select_patterns_and_alias(self):
        got = V.select(self.CAT, ['tb.*_valid', 'tb.a=A'])
        self.assertEqual(list(got), ['tb.b_valid', 'tb.c_valid', 'tb.a'])
        self.assertEqual(got['tb.a'], {'show': True, 'alias': 'A'})
        self.assertEqual(got['tb.c_valid']['alias'], 'cv')

    def test_select_pattern_without_match_warns(self):
        with H.stderr() as e:
            self.assertEqual(V.select(self.CAT, ['tb.zz*']), {})
        self.assertIn('matches no signal', e.getvalue())

    def test_view_config_merges(self):
        cfg = {'exact': True, 'config': {'sort': 'asc', 'dim': 0.5}, 'enum': {'s': {'0': 'A'}},
               'views': {'v': {'clock': 'clk', 'config': {'dim': 0.2}, 'enum': {'t': {'1': 'B'}}}}}
        v = V.view_config(cfg, 'v')
        self.assertNotIn('exact', v)                                   # a view's mode replaces the top-level one
        self.assertEqual(v['config'], {'sort': 'asc', 'dim': 0.2})
        self.assertEqual(set(v['enum']), {'s', 't'})
        with self.assertRaisesRegex(WaveError, 'no view "w"'):
            V.view_config(cfg, 'w')

    def resolve(self, cfg, argv=()):
        return V.resolve(V.parser().parse_args(list(argv)), cfg)

    def test_unknown_key_is_an_error(self):
        with self.assertRaisesRegex(WaveError, 'unknown config key "wavez"'):
            self.resolve({'wavez': 'x.vcd'})

    def test_unknown_config_setting_is_an_error(self):
        with self.assertRaisesRegex(WaveError, r'rowHeigth \(did you mean rowHeight'):
            self.resolve({'waves': H.fixture('zero'), 'signals': 'tb.s', 'exact': True, 'config': {'rowHeigth': 30}})

    def test_needs_one_mode(self):
        with self.assertRaisesRegex(WaveError, 'exactly one of'):
            self.resolve({'waves': H.fixture('zero'), 'signals': 'tb.s'})

    def test_command_line_wins(self):
        a = self.resolve({'waves': H.fixture('zero'), 'signals': 'tb.s', 'exact': True, 'title': 'cfg'}, ['--title', 'cli'])
        self.assertEqual(a.title, 'cli')

    def test_parse_enums_markers_groups(self):
        self.assertEqual(V.parse_enums(['st=0:IDLE,1:RUN', {'q': {'0x2': 'B', '010': 'T'}}]), {'st': {0: 'IDLE', 1: 'RUN'}, 'q': {2: 'B', 10: 'T'}})
        self.assertEqual(V.parse_markers(['posedge done=done', {'on': 'x'}]), [('posedge done', 'done', None), ('x', 'x', None)])
        self.assertEqual(V.parse_groups(['tx=a,b', {'rx': ['c']}]), [('tx', ['a', 'b']), ('rx', ['c'])])

    def test_bad_time_is_an_error(self):
        with self.assertRaisesRegex(WaveError, 'bad time "12"'):
            V.to_ps('12')


class Convert(unittest.TestCase):
    def test_real_signal_is_labelled(self):
        s = H.wavejson_of(H.fixture('real'))['tb.volt']
        self.assertEqual(s['kind'], 'real')
        self.assertEqual(s['tv'], [[0, '1.5'], [10000, '2.25'], [20000, '-0.03']])

    def test_integer_signed_decimal(self):
        # an integer variable (Questa writes an int-based enum so) reads as signed decimal; a parameter, a time do not
        s = H.wavejson_of(H.fixture('integer'))
        self.assertEqual({p: x.get('radix') for p, x in s.items()}, {'tb.n': 'signed', 'tb.P': None, 'tb.t': None})

    def test_real_kinds_and_non_finite(self):
        s = H.wavejson_of(H.fixture('realkinds'))
        self.assertEqual({p: x.get('kind') for p, x in s.items()}, {'tb.r': 'real', 'tb.rt': 'real', 'tb.sr': 'real', 'tb.rp': 'real', 'tb.msg': 'string'})
        self.assertEqual(s['tb.r']['tv'], [[0, '1.25'], [10000, 'inf'], [20000, '-inf'], [30000, 'nan'], [40000, '0']])
        self.assertEqual(s['tb.rt']['tv'], [[0, '7'], [10000, '2.5e-09']])
        self.assertEqual(s['tb.sr']['tv'], [[0, '0.5'], [30000, '-inf']])

    def test_real_clock_sampled(self):
        with H.tmp() as d:
            body = ''.join(f'#{t}\n{t // 5 % 2}"\nr{t / 10} !\n' for t in range(0, 40, 5))
            p = H.vcd(d, body, header=H.text(H.fixture('real')).split('#0')[0])
            rc, out, err = H.run_tool('vcd2wavedrom', '--waves', p, '--clock', 'tb.clk', '--signals', 'tb.clk,tb.volt')
        self.assertEqual(rc, 0, err)
        volt = json.loads(out)['signal'][1]
        self.assertEqual((volt['kind'], volt['wave'], volt['data']), ('real', '====', ['0.5', '1.5', '2.5', '3.5']))
        self.assertNotIn('raw', volt)

    def test_string_signal_event_refused(self):
        sigs = H.wavejson_of(H.fixture('string_event'))
        self.assertEqual(sigs['tb.msg']['tv'], [[0, 'Hello'], [10000, 'World']])
        rc, _, err = H.run_tool('vcd2wavedrom', '--waves', H.fixture('string_event'), '--exact', '--signals', 'tb.ev')
        self.assertEqual(rc, 1)
        self.assertIn('is an event', err)

    def test_merged_duplicate_codes(self):
        self.assertEqual(H.wavejson_of(H.fixture('dup'))['tb.s']['tv'], [[0, '0'], [10000, '1'], [30000, '0']])

    def test_vector_in_parts(self):
        s = H.wavejson_of(H.fixture('split'))
        self.assertEqual({p: (x.get('width', 1), x['tv']) for p, x in s.items()}, {
            'tb.err': (2, [[0, '1'], [5000, '0'], [6000, '2']]), 'tb.data': (16, [[0, '0201'], [5000, '0203']]),
            'tb.e': (2, [[0, '1']]), 'tb.x': (8, [[0, '3a']]), 'tb.y': (8, [[0, '81']]), 'tb.q': (3, [[0, "'b1x0"], [5000, "'b1x1"]])})
        part = H.wavejson_of(H.fixture('split'), '--exact', '--signals', 'tb.data[15:8]')['data[15:8]']   # a part's own slice
        self.assertEqual(part['tv'], [[0, '02']])

    def test_bit_blasted_shared_code_and_vector_value(self):
        s = H.wavejson_of(H.fixture('blasted'))
        self.assertEqual(s['tb.flags']['tv'], [[0, '4'], [5000, '7'], [7000, '3']])   # flags[0] flags[1] both !
        self.assertEqual(s['tb.e']['tv'], [[0, '1'], [5000, '0'], [7000, '2']])       # b01 for one bit: its last digit

    def test_tokens_apart_by_any_white_space(self):
        s = H.wavejson_of(H.fixture('spaces'))
        self.assertEqual((s['tb.s']['tv'], s['tb.bus']['tv']), ([[0, '0'], [5000, '1'], [9000, '0'], [12000, '1']],
                                                               [[0, '2'], [5000, '3'], [7000, '4'], [12000, 'f']]))

    def test_several_tokens_per_line(self):
        sigs = H.wavejson_of(H.fixture('oneline'))
        self.assertEqual((sigs['tb.s']['tv'], sigs['tb.v']['tv']), ([[0, '0'], [10000, '1']], [[0, '1'], [10000, '2']]))

    def test_vhdl_and_body_comment(self):
        v = H.wavejson_of(H.fixture('vhdl'))
        self.assertEqual(v['top.v']['tv'], [[0, 'x'], [10000, '6'], [20000, "'b1xx0"]])   # VHDL U W - unknown, the rest kept
        c = H.wavejson_of(H.fixture('body_comment'))
        self.assertEqual(c['tb.s']['tv'], [[0, '0'], [10000, '1']])

    def test_escaped_names_in_the_hierarchy(self):
        rc, out, err = H.run_tool('vcd2wavedrom', '--waves', H.fixture('escaped'), '--exact', '--hierarchy', '--signals', 'tb.\\a.b,tb.\\bus$x')
        sig = json.loads(out)['signal']
        self.assertEqual(sig[0][0], 'tb')
        self.assertEqual([s['name'] for s in sig[0][1:]], ['\\a.b', '\\bus$x'])

    def test_time_backwards_one_line(self):
        rc, _, err = H.run_tool('vcd2wavedrom', '--waves', H.fixture('backwards'), '--exact', '--signals', 'tb.s')
        self.assertEqual((rc, err.count('\n')), (1, 1))
        self.assertIn('time goes back: #5 after #20', err)

    def test_missing_files_one_line(self):
        for args in (['--waves', 'nope.vcd', '--exact', '--signals', 'a'], ['--config', 'nope.json']):
            with self.subTest(args):
                rc, _, err = H.run_tool('vcd2wavedrom', *args)
                self.assertEqual(rc, 1)
                self.assertNotIn('Traceback', err)
                self.assertIn('nope', err)

    def test_unknown_signal_one_line(self):
        rc, _, err = H.run_tool('vcd2wavedrom', '--waves', H.fixture('zero'), '--exact', '--signals', 'tb.nope')
        self.assertEqual((rc, err.strip()), (1, 'vcd2wavedrom: no signal "tb.nope" in zero.vcd'))

    def test_exact_same_dedup(self):
        sigs = H.wavejson_of(H.fixture('idreuse'))
        self.assertEqual(sigs['tb.dut.clk']['tv'], sigs['tb.clk']['tv'])

    def test_exact_window(self):
        sigs = H.wavejson_of(H.fixture('crlf'), '--exact', '--from', '5ns', '--to', '15ns', '--signals', 'tb.s')
        self.assertEqual(sigs['s']['tv'], [[5000, '0'], [10000, '1']])

    def test_clock_skip_cells(self):
        with H.tmp() as d:
            body = ''.join(f'#{t}\n{t // 5 % 2}!\n' for t in range(0, 105, 5))
            p = H.vcd(d, body, header='$timescale 1ns $end\n$scope module tb $end\n$var wire 1 ! clk $end\n$upscope $end\n$enddefinitions $end\n')
            rc, out, err = H.run_tool('vcd2wavedrom', '--waves', p, '--clock', 'tb.clk', '--signals', 'tb.clk', '--gap', '30ns:60ns')
            doc = json.loads(out)
        self.assertEqual(rc, 0, err)
        self.assertIn('|', doc['signal'][0]['wave'])
        self.assertEqual(doc['time']['skip'], [[3, 3]])   # the edges at 35, 45 and 55 ns in one "|" cell

    def test_auto_gaps(self):
        times = list(range(0, 200, 10))
        col = ['a'] * 5 + ['b'] * 15            # a change in cycle 5, none after: cycles 6 … 7 kept, 8 … 17 one gap, 18 19 kept
        self.assertEqual(V.auto_gaps('8:2', times, [col]), [(80, 170)])
        self.assertEqual(V.auto_gaps('16', times, [col]), [])            # 15 cycles idle: no gap
        self.assertEqual(V.auto_gaps('3:0', times, [['a'] * 20]), [(10, 190)])   # the first cycle stays
        for bad in ('0', 'x', '4:'):
            with self.assertRaises(WaveError):
                V.auto_gaps(bad, times, [col])

    def test_clock_auto_gap(self):
        with H.tmp() as d:
            ev = sorted([(t, f'{t // 5 % 2}!') for t in range(0, 205, 5)] + [(0, '0"'), (52, '1"')])
            body = ''.join(f'#{t}\n{v}\n' for t, v in ev)
            hdr = '$timescale 1ns $end\n$scope module tb $end\n$var wire 1 ! clk $end\n$var wire 1 " en $end\n$upscope $end\n$enddefinitions $end\n'
            p = H.vcd(d, body, header=hdr)
            rc, out, err = H.run_tool('vcd2wavedrom', '--waves', p, '--clock', 'tb.clk', '--signals', 'tb.clk,tb.en', '--auto-gap', '6:1')
            doc = json.loads(out)
        self.assertEqual(rc, 0, err)
        self.assertEqual([s['wave'] for s in doc['signal']], ['p......|.', '0....1.|.'])   # en rises in cycle 5; cycles 7 … 18 left out
        self.assertEqual(doc['time']['skip'], [[7, 12]])

    def test_hierarchy_scopes_struct_width(self):
        _, out, _ = H.run_tool('vcd2wavedrom', '--waves', H.fixture('scopes'), '--exact', '--hierarchy', '--signals', 'tb.st.f0,tb.st.f1,tb.ifc.d')
        self.assertEqual(json.loads(out)['scopes'], {'tb.st': {'kind': 'struct', 'width': 3}, 'tb.ifc': 'interface'})

    def test_huge_time_written_as_int(self):
        s = H.wavejson_of(H.fixture('huge2'))['tb.s']
        self.assertEqual(s['tv'][1][0], 9007199254740993)

    def test_omitted_signals_in_meta(self):
        """A catalog's "show": false: in the dump, not in the page; meta.omitted names them by scope (the page's find says so)."""
        with H.tmp() as d:
            cfg = os.path.join(d, 'c.json')
            with open(cfg, 'w') as f:
                json.dump({'waves': H.fixture('scopes'), 'exact': True, 'signals': {'tb.blk.a': {}, 'tb.fk.b': {'show': False},
                                                                                    'tb.fn.c': {'show': False}}}, f)
            rc, out, err = H.run_tool('vcd2wavedrom', '--config', cfg)
        self.assertEqual(rc, 0, err)
        self.assertEqual(json.loads(out)['meta']['omitted'], {'why': 'config', 'paths': {'tb.fk': ['b'], 'tb.fn': ['c']}})
        with H.tmp() as d:   # paths under --scope: the dump's own; one the dump does not have is not said to be in it
            cfg = os.path.join(d, 'c.json')
            with open(cfg, 'w') as f:
                json.dump({'waves': H.fixture('scopes'), 'exact': True, 'scope': 'tb', 'hierarchy': True,
                           'signals': {'blk.a': {}, 'fk.b': {'show': False}, 'not_in_dump': {'show': False}}}, f)
            rc, out, err = H.run_tool('vcd2wavedrom', '--config', cfg)
        self.assertEqual(rc, 0, err)
        self.assertEqual(json.loads(out)['meta']['omitted'], {'why': 'config', 'paths': {'tb.fk': ['b']}})

    def test_wide_vector(self):
        self.assertEqual(H.wavejson_of(H.fixture('wide'))['tb.w']['tv'][0][1], 'f' * 24)

    def readers(self):
        """The FST readers here: fst2vcd (GTKWave) and the sva CLI's `sva vcd` (WAVELENS_FST picks one)."""
        import svabuild
        return [r for r, ok in (('fst2vcd', shutil.which('fst2vcd')), ('sva', svabuild.find_bin())) if ok]

    def convert(self, reader, cfg, view, waves):
        old = os.environ.get('WAVELENS_FST')
        os.environ['WAVELENS_FST'] = reader
        try:
            rc, out, err = H.run_tool('vcd2wavedrom', '--config', cfg, '--view', view, '--waves', waves)
        finally:
            os.environ.pop('WAVELENS_FST') if old is None else os.environ.__setitem__('WAVELENS_FST', old)
        self.assertEqual(rc, 0, err)
        d = json.loads(out)
        return d, d['meta'].pop('tool'), d['meta'].pop('waves')

    def test_vcd_vs_fst_identical(self):
        """The APB example's VCD and its FST, the FST read by each reader there is: the same WaveJSON."""
        ex = os.path.join(H.BUILD, 'examples', 'apb')
        if not os.path.exists(os.path.join(ex, 'apb.fst')):
            H.skip(self, 'make examples')
        if not self.readers():
            H.skip(self, 'neither fst2vcd nor the sva CLI')
        cfg = os.path.join(H.ROOT, 'examples', 'apb', 'apb.config.json')
        vcd = self.convert('', cfg, 'transfers', os.path.join(ex, 'apb.vcd'))[0]
        for r in self.readers():
            with self.subTest(r):
                doc, tool, _ = self.convert(r, cfg, 'transfers', os.path.join(ex, 'apb.fst'))
                self.assertEqual(tool, 'wavelens reader (' + ('fst2vcd' if r == 'fst2vcd' else 'sva vcd') + ')')
                self.assertEqual(doc, vcd)

    def test_fst_readers_identical(self):
        """The FSM example's FST (enum tables, a struct scope) through fst2vcd and through sva vcd: the same WaveJSON."""
        fst = os.path.join(H.BUILD, 'examples', 'fsm', 'fsm.fst')
        if not os.path.exists(fst):
            H.skip(self, 'make examples')
        if len(self.readers()) < 2:
            H.skip(self, 'fst2vcd and the sva CLI', built=False)
        cfg = os.path.join(H.ROOT, 'examples', 'fsm', 'fsm.config.json')
        for view in ('run', 'status'):
            with self.subTest(view):
                self.assertEqual(self.convert('fst2vcd', cfg, view, fst)[0], self.convert('sva', cfg, view, fst)[0])

    # small dumps made FST by vcd2fst: what the two FST readers once told apart
    FST_PROBES = {
        # bit selects glued and apart: not adjacent (err[0], err[2]), a lone one, a vector bit by bit, a range in two
        # parts, escaped names with brackets (wellen merges \e[0] \e[1]: sva vcd reads the FST's names itself)
        'selects': ('$var wire 1 ! err[0] $end\n$var wire 1 " err[2] $end\n$var wire 1 # mem[3] $end\n'
                    '$var wire 1 $ d[4] $end\n$var wire 1 % d[5] $end\n$var wire 1 & d[6] $end\n$var wire 1 \' d[7] $end\n'
                    '$var wire 8 ( data [7:0] $end\n$var wire 8 ) data [15:8] $end\n$var wire 1 * q [3] $end\n'
                    '$var wire 1 + \\e[0] $end\n$var wire 1 , \\e[1] $end\n',
                    '#0\n1!\n0"\n1#\n0$\n1%\n0&\n1\'\nb1 (\nb10 )\n1*\n0+\n1,\n#5\n0!\n1"\nb11 (\n0,\n#7\n1$\n0#\n'),
        # strings with a tab, a newline, a space, quotes, a backslash, a byte above 127: one token each in the text, no
        # change of another signal made up from what follows a raw newline
        'strings': ('$var string 1 ! s $end\n$var wire 1 " a $end\n',
                    '#0\nsx !\n0"\n#1\nsa\\x09b\\x20c !\n#2\nsq\\x0a1"\\x3f\\x27\\x5c\\x01\\xc3\\xa9 !\n#3\n1"\n#4\ns\\x5c040 !\n'),
        # changes at 0 and 5, the dump ends at 10: the idle stretch is part of the dump
        'idle_tail': ('$var wire 1 ! a $end\n$var wire 4 " b $end\n', '#0\n0!\nb0 "\n#5\n1!\nb101 "\n#10\n'),
    }

    def read_all(self, reader, fst):
        """The FST through `reader` (WAVELENS_FST): every variable, exact, with the hierarchy -> the WaveJSON, the reader's
        name and the dump's path left out of its meta."""
        import dumpscan
        old = os.environ.get('WAVELENS_FST')
        os.environ['WAVELENS_FST'] = reader
        try:
            d = dumpscan.read(fst, None)
            sigs = ','.join(p for p, v in d.vars.items() if v.kind != 'event')
            rc, out, err = H.run_tool('vcd2wavedrom', '--waves', fst, '--exact', '--hierarchy', '--signals', sigs)
        finally:
            os.environ.pop('WAVELENS_FST') if old is None else os.environ.__setitem__('WAVELENS_FST', old)
        self.assertEqual(rc, 0, err)
        doc = json.loads(out)
        doc['meta'].pop('tool')
        doc['meta'].pop('waves')
        return sorted(d.vars), doc

    def test_fst_readers_identical_on_probes(self):
        """FST_PROBES through fst2vcd and through sva vcd: the same variables, the same WaveJSON."""
        if not shutil.which('vcd2fst') or len(self.readers()) < 2:
            H.skip(self, 'vcd2fst, fst2vcd and the sva CLI', built=False)
        with H.tmp() as d:
            for name, (decl, body) in self.FST_PROBES.items():
                with self.subTest(name):
                    vcd = H.vcd(d, body, '$timescale 1ns $end\n$scope module tb $end\n' + decl + '$upscope $end\n$enddefinitions $end\n',
                                name + '.vcd')
                    fst = os.path.join(d, name + '.fst')
                    subprocess.run(['vcd2fst', vcd, fst], capture_output=True, check=True)
                    self.assertEqual(self.read_all('sva', fst), self.read_all('fst2vcd', fst))

    def test_sva_fst_of_every_fixture(self):
        """Every fixture VCD made an FST by `sva fst`: the same variables and the same WaveJSON as the VCD through each FST
        reader there is (VHDL's bits, $dumpoff, one line, enum tables, strings, reals); a time that goes back or a header
        cut off is an error with its line, and no FST."""
        import svabuild
        exe = svabuild.find_bin()
        if not exe:
            H.skip(self, 'the sva CLI')
        with H.tmp() as d:
            for f in sorted(os.listdir(H.VCD)):
                name = f[:-4]
                with self.subTest(name):
                    vcd, fst = os.path.join(d, f), os.path.join(d, name + '.fst')
                    shutil.copy(os.path.join(H.VCD, f), vcd)
                    p = subprocess.run([exe, 'fst', vcd, '--no-types', '-q'], capture_output=True, text=True)
                    if name in ('backwards', 'unsorted', 'noend', 'time_words'):
                        self.assertEqual(p.returncode, 2, p.stderr)
                        self.assertRegex(p.stderr, rf'{name}\.vcd:\d+: ')
                        self.assertFalse(os.path.exists(fst))
                        continue
                    self.assertEqual(p.returncode, 0, p.stderr)
                    want = self.read_all('', vcd)
                    want[1].get('head', {}).pop('text', None)   # the file's name
                    for r in self.readers():
                        got = self.read_all(r, fst)
                        got[1].get('head', {}).pop('text', None)
                        self.assertEqual(got, want, r)


CMP_HEAD = ('$timescale 1ns $end\n$scope module {top} $end\n$var wire 1 ! clk $end\n$var wire 4 " d [3:0] $end\n$var integer 32 # tb_test $end\n'
            '$upscope $end\n$enddefinitions $end\n')


def cmp_bench(d, name, top, d30):
    """A dump of three test cases (tb_test 0, 1, 2) with the bus d of value d30 from 30 ns."""
    return H.vcd(d, f'#0\n0!\nb0 "\nb0 #\n#10\n1!\nb1010 "\nb1 #\n#20\n0!\n#30\n1!\nb{d30} "\nb10 #\n#40\n0!\n#50\n',
                 header=CMP_HEAD.format(top=top), name=name)


@H.needs(svabuild.find_bin(), 'the sva CLI (make sva-build)')
class Compare(unittest.TestCase):
    """Stage 14.3: the config's "compare" (sva diff at the build -> the WaveJSON "compare", by the rows as the page names
    them), refused on a clock view; "spans" with "every" (a span per test case, {value} and {n})."""

    def conv(self, d, cfg):
        c = os.path.join(d, 'c.json')
        with open(c, 'w', encoding='utf-8') as f:
            json.dump(cfg, f)
        rc, out, err = H.run_tool('vcd2wavedrom', '--config', c)
        return rc, (json.loads(out) if rc == 0 else None), err

    def test_compare_key(self):
        with H.tmp() as d:
            cmp_bench(d, 'a.vcd', 'tb', '1011'), cmp_bench(d, 'b.vcd', 'top', '1111')
            rc, doc, err = self.conv(d, {'waves': 'a.vcd', 'exact': True, 'signals': ['tb.clk', 'tb.d'], 'compare': {'dump': 'b.vcd'}})
            self.assertEqual(rc, 0, err)
            c = doc['compare']
            self.assertEqual((c['name'], c['from'], c['to'], c['compared'], c['differ'], c['first']), ('b.vcd', 0, 50000, 2, 1, 30000))
            self.assertEqual(c['signals']['d'], {'spans': [[30000, 50000]], 'b': 'top.d'}, 'by the row as the page names it')
            self.assertEqual((c['signals']['clk']['spans'], c['missing'], c['map'][0]['auto']), ([], [], True))
            rc, _, err = self.conv(d, {'waves': 'a.vcd', 'clock': 'tb.clk', 'signals': ['tb.d'], 'compare': {'dump': 'b.vcd'}})
            self.assertEqual(rc, 1)
            self.assertIn('"compare" is of exact waves', err)
            rc, _, err = self.conv(d, {'waves': 'a.vcd', 'exact': True, 'signals': ['tb.d'], 'compare': {'dump': 'b.vcd', 'sideways': 1}})
            self.assertIn('unknown key(s) sideways', err)
            rc, _, err = self.conv(d, {'waves': 'a.vcd', 'exact': True, 'signals': ['tb.d'], 'compare': 'b.vcd'})
            self.assertIn('"compare" is {"dump"', err)

    def test_compare_show(self):   # review 0.31 S2, T6: what the page opens with, checked at the build
        with H.tmp() as d:
            cmp_bench(d, 'a.vcd', 'tb', '1011'), cmp_bench(d, 'b.vcd', 'top', '1111')
            cfg = {'waves': 'a.vcd', 'exact': True, 'signals': ['tb.clk', 'tb.d']}
            rc, _, err = self.conv(d, {**cfg, 'compare': {'dump': 'b.vcd', 'show': 'c'}})
            self.assertEqual(rc, 1)
            self.assertIn('"compare": show is a, b or overlay, not "c"', err)
            for show in ('a', 'b', 'overlay'):
                rc, doc, err = self.conv(d, {**cfg, 'compare': {'dump': 'b.vcd', 'show': show}})
                self.assertEqual((rc, doc['compare']['show']), (0, show), err)
            rc, doc, err = self.conv(d, {**cfg, 'compare': {'dump': 'b.vcd'}})
            self.assertNotIn('show', doc['compare'], err)

    def test_spans_every(self):
        with H.tmp() as d:
            cmp_bench(d, 'a.vcd', 'tb', '1011')
            rc, doc, err = self.conv(d, {'waves': 'a.vcd', 'exact': True, 'signals': ['tb.d'], 'spans': [
                {'every': 'tb.tb_test', 'label': 'case {value} ({n})', 'color': 'c5'}, {'every': {'signal': 'tb.d', 'value': '0xe'}}]})
            self.assertEqual(rc, 0, err)
            self.assertEqual(doc['spans'], [{'color': 'c5', 'from': 0, 'to': 10000, 'label': 'case 0 (1)'},
                                            {'color': 'c5', 'from': 10000, 'to': 30000, 'label': 'case 1 (2)'},
                                            {'color': 'c5', 'from': 30000, 'to': 50000, 'label': 'case 2 (3)'}])
            self.assertIn('span-every-no-match: spans[1]', err)
            rc, _, err = self.conv(d, {'waves': 'a.vcd', 'exact': True, 'signals': ['tb.d'], 'spans': [{'every': 'tb.tb_test', 'from': 0}]})
            self.assertIn('no "from" / "to" with it', err)


class RowNames(unittest.TestCase):
    """A row is called the same whatever the waves (WL-007), a config's name finds it in a group (WL-005), its path in the dump goes with it."""
    VCD = ('$timescale 1ns $end\n$scope module tb $end\n$var wire 1 c clk $end\n$var wire 1 d o_done $end\n$var wire 1 e i_other $end\n'
           '$upscope $end\n$enddefinitions $end\n#0\n0c\n0d\n0e\n')

    def page(self, d, same, sig='ctrl.o_done', **view):
        seq = ((10, 1, 1), (20, 0, 0), (30, 1, 1), (40, 0, 0), (50, 1, 1)) if same else ((10, 1, 0), (20, 0, 1), (30, 1, 1), (40, 0, 0), (50, 1, 0))
        vcd, cfg = os.path.join(d, 'x.vcd'), os.path.join(d, 'x.json')
        with open(vcd, 'w', encoding='utf-8') as f:
            f.write(self.VCD + ''.join(f'#{t}\n{t // 30 % 2}c\n{a}d\n{b}e\n' for t, a, b in seq))
        with open(cfg, 'w', encoding='utf-8') as f:
            json.dump({'waves': vcd, 'scope': 'tb', 'exact': True, 'signals': ['clk', 'o_done', 'i_other'], 'group': {'ctrl': ['o_done', 'i_other']},
                       'bookmarks': [{'n': 1, 't': 10000, 'signal': sig, 'text': 'x'}], **view}, f)
        rc, out, err = H.run_tool('vcd2wavedrom', '--config', cfg)
        self.assertEqual(rc, 0, err)
        return json.loads(out), err

    def test_the_waves_of_another_row_change_no_name(self):
        with H.tmp() as d:
            for same in (False, True):
                doc, err = self.page(d, same)
                self.assertEqual(V.row_paths(doc['signal']), ['clk', 'ctrl.o_done', 'ctrl.i_other'], f'same waves: {same}')
                self.assertEqual(doc['bookmarks'][0]['signal'], 'ctrl.o_done')
                self.assertNotIn('bookmark-signal-missing', err)
            ctrl = doc['signal'][1]
            self.assertEqual((ctrl[1]['abs'], ctrl[2]['same']), ('tb.o_done', 'tb.o_done'), 'the copy finds its net by "abs"')
            self.assertNotIn('path', ctrl[1])

    def test_a_signal_named_twice_is_one_row(self):
        # clk and tb.clk: one row with its changes (review 2026-11-21 B-03: two rows, both "same" of themselves, no tv)
        with H.tmp() as d:
            vcd, cfg = os.path.join(d, 'x.vcd'), os.path.join(d, 'x.json')
            with open(vcd, 'w', encoding='utf-8') as f:
                f.write(self.VCD + ''.join(f'#{t}\n{t // 10 % 2}c\n{t // 20 % 2}d\n' for t in range(10, 80, 10)))
            with open(cfg, 'w', encoding='utf-8') as f:
                json.dump({'waves': vcd, 'scope': 'tb', 'exact': True, 'signals': ['clk', 'o_done', 'tb.clk']}, f)
            rc, out, err = H.run_tool('vcd2wavedrom', '--config', cfg)
            self.assertEqual(rc, 0, err)
            rows = json.loads(out)['signal']
            self.assertEqual([(x['name'], 'tv' in x, 'same' in x) for x in rows], [('clk', True, False), ('o_done', True, False)])
            self.assertIn('tb.clk is a signal named before: one row', err)

    def test_a_config_name_or_a_dump_path_finds_a_row_in_a_group(self):
        with H.tmp() as d:
            for sig in ('o_done', 'tb.o_done'):
                doc, err = self.page(d, False, sig)
                self.assertEqual(doc['bookmarks'][0]['signal'], 'ctrl.o_done', sig)
                self.assertNotIn('bookmark-signal-missing', err)

    def test_a_span_finds_its_rows_as_a_bookmark_does(self):   # WL-010
        with H.tmp() as d:
            for group, row in (({'ctrl': ['o_done', 'i_other']}, 'ctrl.o_done'), ({}, 'o_done')):
                for sig in ('o_done', 'tb.o_done', row):
                    with self.subTest(group=bool(group), sig=sig):
                        doc, err = self.page(d, False, sig, group=group, spans=[{'from': 10, 'to': 30, 'label': 's', 'signals': [sig, 'clk']},
                                                                                {'from': 10, 'to': 30, 'signals': sig}])
                        self.assertEqual([sp['signals'] for sp in doc['spans']], [[row, 'clk'], row])
                        self.assertNotIn('span-signal-missing', err)
            doc, err = self.page(d, False, spans=[{'from': 10, 'to': 30, 'signals': ['tb.nope']}])
            self.assertEqual(doc['spans'][0]['signals'], ['tb.nope'])
            self.assertIn('span-signal-missing', err)

    def test_a_bookmark_on_a_pattern(self):   # P-10: wl.note(text, signal="*done"): the first row the pattern matches
        with H.tmp() as d:
            for sig, row in (('*done', 'ctrl.o_done'), ('tb.*_other', 'ctrl.i_other'), ('*', 'clk'), ('c?k', 'clk')):
                with self.subTest(sig=sig):
                    doc, err = self.page(d, False, sig)
                    self.assertEqual(doc['bookmarks'][0]['signal'], row)
                    self.assertNotIn('bookmark-signal-missing', err)
            doc, err = self.page(d, False, '*nothing*')
            self.assertEqual(doc['bookmarks'][0]['signal'], '*nothing*')
            self.assertIn('bookmark-signal-missing', err)

    def test_a_measure_by_events(self):   # P-21: the ends of a measure as a span's: a time, an event, a bookmark
        with H.tmp() as d:
            ms = [{'label': 'a', 'from': {'signal': 'o_done', 'edge': 'rise'}, 'to': {'signal': 'o_done', 'value': 0, 'from': '15ns'}, 'max': '5ns'},
                  {'label': 'b', 'from': {'bookmark': 1}, 'to': '45ns'}, {'label': 'c', 'from': {'signal': 'o_done', 'edge': 'rise', 'nth': 2}}]
            doc, err = self.page(d, False, measures=ms)
            self.assertEqual([(m['label'], m['from'], m['to']) for m in doc['measures']], [('a', 10000, 20000), ('b', 10000, 45000), ('c', 30000, None)])
            self.assertEqual(doc['measures'][0]['max'], '5ns')
            cfg = os.path.join(d, 'x.json')
            with open(cfg) as f:
                c = json.load(f)
            c['measures'] = [{'label': 'z', 'from': {'signal': 'o_done', 'value': 7}}, {'label': 'q', 'from': {'bookmark': 9}}]
            with open(cfg, 'w') as f:
                json.dump(c, f)
            rc, out, err = H.run_tool('vcd2wavedrom', '--config', cfg)
            self.assertNotEqual(rc, 0)   # a bookmark that is none: still an error
            self.assertIn('measures[1].from', err)

    def test_array_elements_either_way(self):   # review 2026-11-05 B-07: a view's signals, a bookmark's and a span's by either spelling
        hdr = ('$timescale 1ns $end\n$scope module tb $end\n$var logic 8 ! q[0] [7:0] $end\n$var logic 8 " q[1] [7:0] $end\n'
               '$var logic 4 # m[1][2] [3:0] $end\n$upscope $end\n$enddefinitions $end\n')
        with H.tmp() as d:
            vcd, cfg = H.vcd(d, '#0\nb0 !\nb1 "\nb10 #\n#10\nb11 !\n#20\n', hdr), os.path.join(d, 'a.json')
            with open(cfg, 'w', encoding='utf-8') as f:
                json.dump({'waves': vcd, 'scope': 'tb', 'exact': True, 'signals': ['q.[0]', 'q[1]', 'tb.m[1].[2]'],
                           'bookmarks': [{'n': 1, 't': 10000, 'signal': 'q[0]', 'text': 'a'}, {'n': 2, 't': 10000, 'signal': 'tb.q.[1]', 'text': 'b'}],
                           'spans': [{'from': 0, 'to': 10000, 'signals': ['q[1]']}]}, f)
            rc, out, err = H.run_tool('vcd2wavedrom', '--config', cfg)
            self.assertEqual(rc, 0, err)
            doc = json.loads(out)
            rows = V.row_paths(doc['signal'])
            self.assertEqual(len(rows), 3, rows)
            self.assertEqual([b['signal'] in rows for b in doc['bookmarks']], [True, True], doc['bookmarks'])
            self.assertIn(doc['spans'][0]['signals'][0], rows)
            self.assertNotIn('signal-missing', err)

    def test_a_measure_on_a_signal_that_is_no_row(self):   # review 2026-11-05 B-01, B-16
        with H.tmp() as d:
            ms = [{'label': 'a', 'from': '5ns', 'to': {'signal': 'i_other', 'edge': 'rise'}},             # no row: loaded for its event
                  {'label': 'rev', 'from': {'signal': 'o_done', 'edge': 'rise', 'nth': 2}, 'to': {'signal': 'o_done', 'edge': 'rise'}},
                  {'label': 'open', 'from': '5ns', 'to': {'signal': 'o_done', 'value': 7}},                # never: an open pair
                  {'label': 'gone', 'from': {'signal': 'i_other', 'edge': 'rise', 'nth': 9}, 'to': '45ns'}]   # never: no measure
            doc, err = self.page(d, False, signals=['clk', 'o_done'], group={}, measures=ms)
            self.assertEqual([(m['label'], m['from'], m['to']) for m in doc['measures']],
                             [('a', 5000, 20000), ('rev', 10000, 30000), ('open', 5000, None)])   # rev: its ends in order
            lint = [x.split('lint: ', 1)[1] for x in err.splitlines() if 'measure-no-match' in x]
            self.assertEqual([x.split(':')[1].strip() for x in lint], ['measures[2].to', 'measures[3].from'])
            self.assertIn('open pair', lint[0])
            self.assertIn('no measure', lint[1])

    def test_a_measure_of_nothing(self):   # review 2026-11-05 (runs) B-28: its two ends one time (one event at both): measure-empty
        with H.tmp() as d:
            ms = [{'label': 'same', 'from': '20ns', 'to': 20000}, {'from': {'signal': 'o_done', 'edge': 'rise'}, 'to': {'signal': 'o_done', 'edge': 'rise'}},
                  {'label': 'ok', 'from': '20ns', 'to': '30ns'}]
            doc, err = self.page(d, False, signals=['clk', 'o_done'], group={}, measures=ms)
            self.assertEqual([(m['from'], m['to']) for m in doc['measures']], [(20000, 20000), (10000, 10000), (20000, 30000)])   # kept, said
            lint = [x.split('lint: ', 1)[1] for x in err.splitlines() if 'measure-empty' in x]
            self.assertEqual([x.split(': ')[1] for x in lint], ['measures[0] (same)', 'measures[1]'])
            self.assertIn('one time (20ns)', lint[0])

    def test_also_adds_rows_by_name_and_pattern(self):
        with H.tmp() as d:
            doc, err = self.page(d, False, also=['*_other', 'o_done', 'gone', '*nothing*'])
            self.assertEqual(V.row_paths(doc['signal']), ['clk', 'ctrl.o_done', 'ctrl.i_other'], 'what is shown stays once')
            doc, err = self.page(d, False, signals=['clk'], group={}, bookmarks=[], also=['*_other', 'o_done', 'gone'])
            self.assertEqual(V.row_paths(doc['signal']), ['clk', 'i_other', 'o_done'])
            self.assertIn('also-no-match', err)
            self.assertIn('"gone"', err)

    def test_also_says_when_a_pattern_is_cut(self):
        with H.tmp() as d:
            vcd = os.path.join(d, 'm.vcd')
            with open(vcd, 'w', encoding='utf-8') as f:
                names = [chr(33 + i) for i in range(V.ALSO_MAX + 3)]
                f.write('$scope module tb $end\n' + ''.join(f'$var wire 1 {c} s{i} $end\n' for i, c in enumerate(names)) + '$upscope $end\n$enddefinitions $end\n#0\n'
                        + ''.join(f'0{c}\n' for c in names) + '#5\n' + ''.join(f'1{c}\n' for c in names))
            rc, out, err = H.run_tool('vcd2wavedrom', '--waves', vcd, '--scope', 'tb', '--exact', '--signals', 's0', '--also', 's*')
            self.assertEqual(rc, 0, err)
            self.assertIn('also-cut', err)
            self.assertLessEqual(len(V.row_paths(json.loads(out)['signal'])), V.ALSO_MAX + 1)

    def test_a_marker_with_on_keeps_its_colour(self):
        with H.tmp() as d:
            doc, err = self.page(d, False, marker=[{'on': 'posedge o_done', 'label': 'm', 'color': '#c03030'}])
            self.assertEqual({m.get('color') for m in doc['markers']}, {'#c03030'})
            self.assertNotIn('marker-key', err)

    def test_a_name_of_no_row_still_warns(self):
        with H.tmp() as d:
            doc, err = self.page(d, False, 'o_gone')
            self.assertEqual(doc['bookmarks'][0]['signal'], 'o_gone')
            self.assertIn('bookmark-signal-missing', err)

    def test_a_name_two_rows_answer_to_stays_and_warns(self):
        specs = [{'abs': 'tb.a.x', 'path': 'a.x', 'name': 'x'}, {'abs': 'tb.b.x', 'path': 'b.x', 'name': 'x'}]
        doc = {'signal': [{'name': 'x', 'path': 'tb.a.x', 'tv': []}, {'name': 'x', 'path': 'tb.b.x', 'tv': []}], 'bookmarks': [{'n': 1, 'signal': 'x'}]}
        self.assertEqual(V.bookmarks_on_rows(doc, specs)[0]['signal'], 'x')


class Lint(unittest.TestCase):
    """lint(): each check by itself, on a WaveJSON as convert() writes it (meta, signal, config) and the options."""
    import argparse
    A = argparse.Namespace(marker=[], no_match=[])
    SIG = [{'name': 'clk', 'wave': 'p'}, ['u', {'name': 'state', 'wave': '='}], {'name': 'x', 'path': 'tb.d.x', 'wave': '0'}]

    def lint(self, a=None, **doc):
        doc = {'meta': {'from_ps': 0, 'to_ps': 1e6}, 'signal': self.SIG, **doc}
        return V.lint(doc, a or self.A, 'views.v')

    def codes(self, *a, **doc):
        return [w.split(':', 1)[0] for w in self.lint(*a, **doc)]

    def exprs(self, *exprs, source='', **a):
        import argparse
        doc = {'sva': {'exprs': list(exprs), 'files': [{'path': 'x.sv', 'source': source}]}}
        sig = [{'name': 'clk', 'abs': 'tb.clk', 'tv': []}, {'name': 'u.fsm', 'abs': 'tb.u.fsm', 'tv': [], 'enum': {'0': 'IDLE'}}, {'name': 'o_valid', 'abs': 'tb.o_valid', 'tv': []}]
        return self.lint(argparse.Namespace(marker=[], no_match=[], scope='tb', **a), signal=sig, **doc)

    def test_an_expression_reads_what_the_page_finds(self):
        ok = ['clk', 'u.fsm == 3', 'tb.u.fsm == 3', "u.fsm == 2'b01 && $rose(clk)", '@(posedge clk) u.fsm == IDLE', 'u.fsm[1:0] == WIDTH', '##1 clk and not u.fsm', {'expr': 'fsm', 'scope': 'tb.u'}]
        self.assertEqual(self.exprs(*ok, source='parameter WIDTH = 2;'), [])

    def test_an_expression_of_a_name_nobody_has(self):
        w = self.exprs('fsm == 3', 'u.gone && clk')
        self.assertEqual([x.split(':')[0] for x in w], ['expr-name-missing'] * 2)
        self.assertIn('views.v.exprs[0]: "fsm" is no signal of the view', w[0])
        self.assertIn('u.fsm', w[0], 'names the row it may be')
        self.assertIn('"u.gone"', w[1])

    def test_an_expression_by_the_page_s_prefixes(self):
        self.assertEqual(self.exprs('valid', sva_prefixes=['o_', 'i_']), [])

    def test_no_engine_for_the_expressions(self):
        self.assertEqual([x.split(':')[0] for x in self.exprs('clk', no_engine=True)], ['exprs-no-engine'])

    def settings(self, **cfg):
        import argparse
        sig = [{'name': 'clk', 'abs': 'tb.clk', 'tv': []}, {'name': 'u.a', 'abs': 'tb.u.a', 'tv': []}]
        return self.lint(argparse.Namespace(marker=[], no_match=[], page_config=cfg), signal=sig)

    def test_gapview_alone(self):
        self.assertEqual([x.split(':')[0] for x in self.settings(gapView=True)], ['gap-view-off'])
        self.assertEqual(self.settings(gapView=True, gaps=True), [])

    def test_a_setting_that_names_no_row(self):
        self.assertEqual(self.settings(cycles=True, cycleClock='tb.clk'), [], 'its path in the dump')
        self.assertEqual(self.settings(cycles=True, cycleClock='clk'), [])
        self.assertEqual(self.settings(gaps=True, gapSignals='*.a, tb.clk', gapClock='clk'), [])
        self.assertEqual(self.settings(cycleClock='gone'), [], 'the cycles are off')
        w = self.settings(cycles=True, cycleClock='gone')
        self.assertEqual(w, ['setting-signal-missing: views.v.config.cycleClock: "gone" is no row of the view: not used'])
        self.assertEqual(len(self.settings(gaps=True, gapSignals='gone*, clk', gapAux='no')), 2)

    def test_cycle_zero_before_a_window(self):
        """AU-WL-001: a window with cycleZero before it: the page counts the edges before it at the clock's period; the dump's
        own count differs only when the clock stops between (cycle-zero-window), and the build says so."""
        hdr = '$timescale 1ns $end\n$scope module tb $end\n$var wire 1 ! clk $end\n$upscope $end\n$enddefinitions $end\n'
        def run(stop, late=None):
            ts = [t for t in range(5, 200, 10) if not (stop and 30 < t < 80)]   # rises every 10 ns from 5 ns (stop: none in 35..75)
            if late:   # none from late[0] to late[1]: the clock off at the window's start (100 ns), on inside it
                ts = [t for t in ts if not late[0] < t < late[1]]
            body = '#0\n0!\n' + ''.join(f'#{t}\n1!\n#{t + 5}\n0!\n' for t in ts)
            with H.tmp() as d:
                cfg = os.path.join(d, 'w.config.json')
                with open(cfg, 'w', encoding='utf-8') as f:
                    json.dump({'waves': H.vcd(d, body, hdr), 'exact': True, 'from': '100ns', 'to': '160ns', 'signals': ['tb.clk'],
                               'config': {'cycles': True, 'cycleClock': 'clk', 'cycleZero': '5ns'}}, f)
                rc, _, err = H.run_tool('vcd2wavedrom', '--config', cfg, '--out', os.path.join(d, 'w.json'))
            self.assertEqual(rc, 0, err)
            return [x for x in err.splitlines() if 'cycle-zero-window' in x]
        self.assertEqual(run(False), [], 'a steady clock: the page\'s numbers are the dump\'s (the edge at 105 ns: cycle 10)')
        w = run(True)
        self.assertEqual(len(w), 1, w)
        self.assertIn('config.cycleZero: before the window', w[0])
        self.assertIn('cycle 10, the dump\'s 5', w[0])   # edges 5 15 25, none to 75, 85 95 105
        # review 2026-11-05 (runs) B-25: a clock that starts inside the window (the first edge at 125 ns, two periods in): the page
        # numbers that edge 0 (model.js cycZero: no period count), as the dump does: no lint; edges before it, the clock off over
        # the window's start: the page's 0 is not the dump's 3, said
        self.assertEqual(run(False, (0, 120)), [])
        w = run(False, (30, 120))
        self.assertEqual(len(w), 1, w)
        self.assertIn('cycle 0, the dump\'s 3', w[0])   # edges 5 15 25, none to 115, 125

    def test_clean(self):
        self.assertEqual(self.lint(bookmarks=[{'n': 1, 't': '100ns', 'signal': 'u.state'}, {'n': 2, 't': 500000, 'signal': 'tb.d.x'}],
                                   arrows=[{'from': 1, 'to': 2, 'label': 'a'}]), [])

    def test_row_paths_as_the_page_names_them(self):
        self.assertEqual(V.row_paths(self.SIG), ['clk', 'u.state', 'tb.d.x'])

    def test_bookmark_outside_the_view(self):
        w = self.lint(bookmarks=[{'n': 1, 't': '1133.8us', 'signal': 'clk'}])
        self.assertEqual(w, ['bookmark-outside-view: views.v.bookmarks[0] (n 1): 1133.8us is outside the view 0ps…1us: not drawn'])

    def test_bookmark_signal_missing_with_a_hint(self):
        w = self.lint(bookmarks=[{'n': 1, 't': 10, 'signal': 'state'}])
        self.assertEqual(len(w), 1)
        self.assertTrue(w[0].startswith('bookmark-signal-missing: views.v.bookmarks[0] (n 1): "state" is no row'), w)
        self.assertIn('full path: u.state', w[0])

    def test_duplicate_bad_time_unknown_key(self):
        self.assertEqual(self.codes(bookmarks=[{'n': 1, 't': 10}, {'n': 1, 't': 'soon', 'lable': 'x'}]),
                         ['bookmark-key', 'bookmark-time', 'bookmark-duplicate'])

    def test_arrow_to_no_bookmark(self):
        w = self.lint(bookmarks=[{'n': 1, 't': 10}], arrows=[{'from': 1, 'to': 3, 'colour': 'r'}])
        self.assertEqual([x.split(':')[0] for x in w], ['arrow-key', 'arrow-end-missing'])
        self.assertIn('"to" 3 is no bookmark of the view (have: 1)', w[1])

    def test_marker(self):
        import argparse
        a = argparse.Namespace(marker=['posedge q=q', {'on': 'q', 'lable': 'x'}], no_match=[(0, 'posedge q')])
        self.assertEqual(self.codes(a), ['marker-key', 'marker-no-match'])

    def test_bind_and_svashow(self):
        sva = {'notes': ["bind: no assertion 'a_nope' in t.sva", "bind: 'z_*' matches no assertion", 'bind: no sva binary at build time'],
               'files': [{'parsed': {'assertions': [{'label': 'a1'}, {'label': 'a2'}]}}]}
        w = self.lint(sva=sva, config={'svaShow': ['a*', 'zz']})
        self.assertEqual([x.split(':')[0] for x in w], ['bind-unknown', 'bind-unknown', 'svashow-no-match'])
        self.assertIn('"zz" is no assertion of the files (have: a1, a2)', w[2])
        self.assertEqual(self.codes(sva=sva | {'notes': []}, config={'svaShow': 'a1, a2'}), [])
        # a text of the panel's search (sva.js): its words are no names, nothing said of them; a list stays names
        self.assertEqual(self.codes(sva=sva | {'notes': []}, config={'svaShow': 'zz* !is:cover'}), [])
        self.assertEqual(self.codes(sva=sva | {'notes': []}, config={'svaShow': '@PREADY'}), [])
        self.assertEqual(self.codes(sva=sva | {'notes': []}, config={'svaShow': ['@PREADY']}), ['svashow-no-match'])

    def test_close_circles_on_one_row(self):
        bms = [{'n': 1, 't': 1000, 'signal': 'clk'}, {'n': 2, 't': 5000, 'signal': 'clk'}]
        self.assertEqual(self.codes(bookmarks=bms), ['bookmarks-close'])
        self.assertEqual(self.codes(bookmarks=[bms[0], {**bms[1], 'lift': True}]), [])   # another lane
        self.assertEqual(self.codes(bookmarks=[bms[0], {**bms[1], 't': 30000}]), [])      # 30 px apart

    def test_hex_enum_colours_in_an_auto_theme(self):
        self.assertEqual(self.codes(config={'enumColors': {'IDLE': '#ffe066', 'RUN': 'c3'}}), ['enum-colors-hex'])
        self.assertEqual(self.codes(config={'theme': 'light', 'enumColors': {'IDLE': '#ffe066'}}), [])
        sig = [{'name': 's', 'wave': '=', 'enumColors': {'A': '#123'}}]
        self.assertEqual(self.codes(signal=sig), ['enum-colors-hex'])

    def test_spans(self):
        self.assertEqual(self.codes(spans=[{'from': 2e6, 'to': 3e6}, {'from': 0, 'to': 10, 'signals': ['state', 'u.state', 'nope'], 'colour': 1}]),
                         ['span-outside-view', 'span-key', 'span-signal-missing'])

    def test_convert_prints_them(self):
        with H.tmp() as d:
            cfg = os.path.join(d, 'c.json')
            H.dump({'waves': H.fixture('names'), 'exact': True, 'signals': 'tb.clk', 'marker': ['posedge tb.dut.i_ready=r'],
                    'bookmarks': [{'n': 1, 't': '1s', 'signal': 'tb.clk'}]}, cfg)
            rc, _, err = H.run_tool('vcd2wavedrom', '--config', cfg)
        self.assertIn('vcd2wavedrom: lint: bookmark-outside-view: bookmarks[0] (n 1)', err)


if __name__ == '__main__':
    unittest.main()
