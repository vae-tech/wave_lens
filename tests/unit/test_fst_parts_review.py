"""An FST read by its own parts (sva vcd --counts, tools/dumpscan.py) and the gaps' keep "before:after" in a page file: the
cases the review of 2026-11-21 (docs/reviews/review-2026-11-21-wave-events) added. The counts of an FST against its VCD's on
dumps with an alias, a bus declared bit by bit, several blocks, a value written again (B-07 of that review, failing
before its fix); --counts with a cut refused; keep's refusals in viewedit."""
import os, subprocess, unittest

from tests.unit import helpers as H
import dumpscan, svabuild
import viewedit as E
import wavemcp as W

HEAD = ('$timescale 1ns $end\n$scope module tb $end\n$var wire 1 ! clk $end\n$var wire 4 " v $end\n$var wire 1 # c $end\n'
        '$var wire 1 $ a [1] $end\n$var wire 1 % a [0] $end\n$scope module u $end\n$var wire 1 ! clk_i $end\n$upscope $end\n'
        '$upscope $end\n$enddefinitions $end\n')


def body(again):
    """40 half cycles: clk toggles, v counts every fourth, a[0] toggles every second, a[1] every eighth, c stays 0; again: v and c
    written at every time, changed or not (as a simulator that writes a register at each assignment)."""
    out, last = [], {}
    for k in range(40):
        vals = {'!': str(k % 2), '"': f'b{(k // 4) % 16:04b} ', '#': '0', '$': str((k // 8) % 2), '%': str((k // 2) % 2)}
        lines = [(v + c) for c, v in vals.items() if last.get(c) != v or (again and c in '"#')]
        last = vals
        out.append(f'#{5 * k}\n' + ''.join(x + '\n' for x in lines))
    return ''.join(out) + '#200\n'


WANT = {'tb.clk': 39, 'tb.v': 9, 'tb.c': 0, 'tb.a': 19 + 4, 'tb.u.clk_i': 39}   # a: the changes of its two bits


@H.needs(svabuild.find_bin(), 'no sva CLI')
class Counts(unittest.TestCase):
    def fst(self, d, again, *more):
        vcd, fst = os.path.join(d, 'x.vcd'), os.path.join(d, 'x.fst')
        with open(vcd, 'w', encoding='utf-8') as f:
            f.write(HEAD + body(again))
        subprocess.run([svabuild.find_bin(), 'fst', vcd, '--out', fst, '-q', *more], check=True, capture_output=True)
        return vcd, fst

    def test_an_alias_and_a_bus_bit_by_bit(self):
        with H.tmp() as d:
            vcd, fst = self.fst(d, False)
            a, b = dumpscan.read(vcd, 'count'), dumpscan.read(fst, 'count')
            self.assertEqual((dict(a.changes), dict(b.changes), b.t_start, b.t_end), (WANT, WANT, 0, 200000))

    def test_several_blocks(self):
        with H.tmp() as d:
            vcd, fst = self.fst(d, False, '--block-bytes', '64')   # a block every few times: a value is not counted again per block
            self.assertEqual(dict(dumpscan.read(fst, 'count').changes), WANT)

    # fixed: B-07: --counts counts a value written again (v 39, c 39): the VCD and the whole text say 9 and 0
    def test_a_value_written_again_is_no_change(self):
        with H.tmp() as d:
            vcd, fst = self.fst(d, True)
            self.assertEqual(dict(dumpscan.read(vcd, 'count').changes), WANT)
            self.assertEqual(dict(dumpscan.read(fst, 'count').changes), WANT)

    def test_the_agents_answers_of_a_vcd_and_its_fst(self):   # T-12: wave_info / wave_signals alike (B-07 made them differ)
        import json
        with H.tmp() as d:
            vcd, fst = self.fst(d, True)
            ask = lambda tool, dump, **a: {k: v for k, v in json.loads(W.call(tool, {'dump': dump, **a})[0]).items() if k not in ('file', 'notes')}
            self.assertEqual(ask('wave_info', vcd), ask('wave_info', fst))
            self.assertEqual(ask('wave_signals', vcd, pattern='*'), ask('wave_signals', fst, pattern='*'))
            self.assertEqual(ask('wave_signals', vcd, pattern='*')['signals'][:3], [['tb.clk', 1, 39, ''], ['tb.v', 4, 9, ''], ['tb.c', 1, 0, '']])

    def test_counts_of_the_whole_dump_only(self):
        with H.tmp() as d:
            vcd, fst = self.fst(d, False)
            for more in (['--from', '10ns', '--to', '20ns'], ['--signals', 'tb.v'], ['--codes', '-']):
                r = subprocess.run([svabuild.find_bin(), 'vcd', fst, '--counts', *more], capture_output=True, text=True, stdin=subprocess.DEVNULL)
                self.assertEqual((r.returncode, r.stdout), (2, ''), more)
                self.assertIn('--counts is of the whole dump', r.stderr, more)
            out = os.path.join(d, 'c.txt')
            r = subprocess.run([svabuild.find_bin(), 'vcd', fst, '--counts', '--out', out], capture_output=True, text=True)
            self.assertEqual((r.returncode, r.stdout), (0, ''))
            self.assertIn('$comment wavelens counts\n', H.text(out))


    def test_a_vcd_under_another_name(self):   # B-12: q.dump taken for an FST, "no $enddefinitions"
        with H.tmp() as d:
            vcd, _ = self.fst(d, False)
            other = os.path.join(d, 'q.dump')
            with open(vcd, 'rb') as f, open(other, 'wb') as g:
                g.write(f.read())
            self.assertTrue(dumpscan.is_text(other))
            self.assertEqual(dict(dumpscan.read(other, 'count').changes), WANT)

    def test_what_sva_said_when_its_read_fails(self):   # B-13: "not a VCD" in place of sva's own word
        with H.tmp() as d:
            _, fst = self.fst(d, False)
            cut = os.path.join(d, 'cut.fst')
            with open(fst, 'rb') as f, open(cut, 'wb') as g:
                g.write(f.read()[:200])
            with self.assertRaises(dumpscan.WaveError) as e:
                dumpscan.read(cut, 'count')
            self.assertNotIn('not a VCD', str(e.exception))
            self.assertIn('sva', str(e.exception))

    def test_an_sva_without_its_own_reads(self):   # B-13: an older sva CLI (unknown option --counts): the whole text instead
        with H.tmp() as d:
            _, fst = self.fst(d, False)
            old = os.path.join(d, 'sva-old')
            with open(old, 'w', encoding='utf-8') as f:
                f.write('#!/bin/sh\nfor a; do case "$a" in --counts|--header|--codes) echo "unknown option $a" >&2; exit 2;; esac; done\n'
                        f'exec "{svabuild.find_bin()}" "$@"\n')
            os.chmod(old, 0o755)
            env = {k: os.environ.get(k) for k in ('WAVELENS_SVA', 'WAVELENS_FST')}
            os.environ.update(WAVELENS_SVA=old, WAVELENS_FST='sva')
            try:
                self.assertEqual(dict(dumpscan.read(fst, 'count').changes), WANT)
                self.assertEqual(dumpscan.fst_tool(), 'sva vcd')   # B-16: the reader that read is named
            finally:
                for k, v in env.items():
                    os.environ.pop(k, None) if v is None else os.environ.__setitem__(k, v)


class Keep(unittest.TestCase):
    """The gaps command's keep in a page file (viewedit, through edit_page as view_edit runs it): what it takes and refuses, the
    verdicts of the page's own command (edit.js gapsOk; run on a page in the review of 2026-11-21)."""
    def test_what_keep_takes_and_refuses(self):
        with H.tmp() as d:
            vcd = os.path.join(d, 'x.vcd')
            with open(vcd, 'w', encoding='utf-8') as f:
                f.write(HEAD + body(False))
            page = os.path.join(d, 'x.html')
            text, err = W.call('wave_page', {'dump': vcd, 'signals': 'clk v c', 'out': page})
            self.assertFalse(err, text)
            op = lambda k: E.edit_page(page, [{'op': 'gaps', 'keep': k}])[0][0]
            self.assertEqual(op([2, 4]).get('gaps', {}).get('gapKeep'), '2:4')   # as the setting takes it (review 2026-11-23 B-24)
            for k in ('2:4', '0:4', '4:0', '0:0', '10ns:0', '2:4ns', ' 2 : 4 ', '1e1:2', 2, 2.5, '3'):
                self.assertEqual(op(k).get('gaps', {}).get('gapKeep'), k, op(k))
            for k in ('2:', ':4', ':', '2:4:6', 'a:b', '-1:2', '2,4', '', [2, 4, 6], ['2', 'x'], True, -1):
                self.assertIn('before:after', op(k).get('error', ''), k)
            pg = E.Page(page)
            self.assertEqual(pg.state(pg.view())['config']['gapKeep'], '3')   # the last one taken, none of the refused
