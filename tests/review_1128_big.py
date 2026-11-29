#!/usr/bin/env python3
"""tests/review_1128_big.py — the reader of a large VCD in the page (wavelens/src/big.js), review 2026-11-28.

A standalone script (playwright, chromium headless, wavelens/viewer.html from file://; no build product needed):

  * regression checks: small odd-but-legal dumps held here, read as they are needed (WaveLens.internal.bigVcd with
    BIG.piece of 16, 64 and 257 bytes) give the rows the whole-text reader gives; the text of a read (a whole one, windows
    with --from --to --lod --keep, the boundary of keep) is the one a reference written here from the help text of
    `sva vcd --codes` gives, line for line;
  * one check per bug the review found (BIG-n), expected to fail until it is fixed.

Each check prints `ok name`, `FAIL name: observed`, or for a known bug `XFAIL name (BIG-n): observed` (still there) /
`XPASS name (BIG-n)` (fixed: take the check into the regression ones). Exit code 0 iff no FAIL and no XPASS.

    PYTHONDONTWRITEBYTECODE=1 python3 tests/review_1128_big.py [--only NAME,...] [-v]
"""
import argparse
import base64
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
PIECES = (16, 64, 257)

# ---------------------------------------------------------------- the page's side
HELPERS = r"""() => {
  const I = WaveLens.internal;
  const F = (b64, name) => new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], name || 'x.vcd');
  const key = r => JSON.stringify([r.type, r.full, r.width, r.kind || null,
    (r.type === 'sig' ? r.tr : r.sig ? r.sig.tr : []).map(o => [o.t, o.k, o.raw ?? null, o.v ?? null, o.bits ?? null])]);
  const div = () => document.body.appendChild(document.createElement('div'));
  // the rows of the whole text and of the same dump read as it is needed (every row asked for)
  const rows = async (b64, piece) => {
    I.BIG.piece = piece;
    const file = F(b64), text = await file.text(), out = { werr: null, berr: null, walk: null, same: null, diff: null };
    let va = null, vb = null;
    try {
      try { va = new WaveLens.WaveView(div(), WaveLens.vcdToWave(text, { name: 'x', budget: Infinity }).doc, {}); } catch (e) { out.werr = e.message; }
      let f = null;
      try { f = await I.bigVcd(file); } catch (e) { out.berr = e.message; }
      if (f) { try { await f.wlBig.ready; } catch (e) { out.walk = e.message; } }
      if (va && f && !out.walk) {
        vb = new WaveLens.WaveView(div(), WaveLens.vcdToWave(await f.text(), { name: 'x', lazy: true }).doc, { loadCodes: f.wlLoad });
        const was = vb.M.rows.filter(r => r.lazy).length; await vb.need(vb.M.rows);
        const a = va.M.rows.map(key), b = vb.M.rows.map(key);
        let i = 0; while (i < Math.max(a.length, b.length) && a[i] === b[i]) i++;
        const left = vb.M.rows.filter(r => r.lazy).length, t = [va.M.t0, va.M.t1, vb.M.t0, vb.M.t1];
        out.same = i >= Math.max(a.length, b.length) && t[0] === t[2] && t[1] === t[3] && !left && was > 0;
        if (!out.same) out.diff = { whole: (a[i] || '').slice(0, 260), lazy: (b[i] || '').slice(0, 260), t, left, was };
      }
    } finally {
      for (const v of [va, vb]) if (v) { const el = v.root; v.destroy(); el.remove(); }
      I.BIG.piece = 4 << 20;
    }
    return out;
  };
  // the texts of some reads [[codes, win | null]] of a dump, and what its walk noted
  const asks = async (b64, piece, list) => {
    I.BIG.piece = piece;
    try {
      const f = await I.bigVcd(F(b64)), B = f.wlBig, out = { texts: [] }; await B.ready;
      for (const [codes, win] of list) { try { out.texts.push(await f.wlLoad(codes, win)); } catch (e) { out.texts.push('ERROR ' + e.message); } }
      Object.assign(out, { t0: B.t0, t1: B.t1, n: B.n, pieces: B.pieces.length, held: B.held, cached: [...B.cache.values()].reduce((a, u) => a + u.length, 0) });
      return out;
    } finally { I.BIG.piece = 4 << 20; }
  };
  window.T = { I, F, rows, asks, div };
}"""

# ---------------------------------------------------------------- the dumps
H = ('$timescale 1ns $end\n$scope module tb $end\n$var wire 1 ! a $end\n$var wire 8 " v [7:0] $end\n$var real 64 # r $end\n'
     '$var string 1 $ s $end\n$upscope $end\n$enddefinitions $end\n')
B = '#0\n$dumpvars\n0!\nb0 "\nr0 #\nsidle $\n$end\n#10\n1!\nb1010 "\n#20\n0!\nr1.5 #\n#30\n1!\nsrun $\n#40\n0!\n'
COMMENT = '$comment #123 1! b101 ! $dumpvars $var wire 1 ! x #999999999999 r1.5 $dumpoff the value $end\n'
LONG_COMMENT = '$comment ' + ' '.join(['#77777', '1!', 'word', 'b1', '!'] * 60) + ' $end\n'   # longer than a piece of 257
ODD_HEAD = ('$timescale 10 ps $end\n$scope module tb $end\n$var string 1 #5 st $end\n$var wire 8 $x bus [7:0] $end\n$var wire 1 b1 w1 $end\n'
            '$var wire 1 s w2 $end\n$scope begin blk $end\n$var wire 1 0a w3 $end\n$var real 64 1! re $end\n$var wire 4 abcdefghi long [3:0] $end\n'
            '$var wire 1 ~~~~~~~~ eight $end\n{}$upscope $end\n$upscope $end\n$enddefinitions $end\n')
ODD_BODY = ('#0\n$dumpvars\nsIDLE #5\nb0 $x\n0b1\n1s\nx0a\nr0 1!\nb0000 abcdefghi\n0~~~~~~~~\n{0}$end\n#3\n1b1\nb1010 $x\n#7\n0s\n10a\nsRUN\\040now #5\n'
            '#12\nr-2.5e3 1!\nb1x0z abcdefghi\n1~~~~~~~~\n{1}#20\n0b1\n')


def dumps():
    """name -> bytes: odd-but-legal VCDs the lazy reader and the whole reader both read, the same."""
    d = {}
    d['plain'] = H + B
    d['no_final_newline'] = (H + B).rstrip()
    d['values_before_the_first_time'] = H + '$dumpvars\n0!\nb1 "\n$end\n#5\n1!\n'
    d['same_time_twice'] = H + '#0\n0!\n#10\n1!\n#10\n0!\n#20\n1!\n'
    d['cut_in_a_value'] = H + B + '#50\nb101'
    d['cut_in_a_time'] = H + B + '#5'
    d['ends_with_dumpoff'] = H + B + '#50\n$dumpoff\nx!\nbx "\n$end\n'
    d['ends_with_a_time'] = H + B + '#100\n'
    d['vcdclose'] = H + B + '$vcdclose #50 $end\n'
    d['crlf'] = (H + B).replace('\n', '\r\n')
    d['one_line_tabs'] = ' '.join(H.split()) + ' ' + '\t'.join(B.split())
    d['body_comments'] = H + '#0\n0!\n' + COMMENT + 'b11 "\n#10\n1!\n' + COMMENT + '#20\n' + LONG_COMMENT + '0!\nb1 "\n#30\n'
    d['dump_blocks'] = H + B + '#50\n$dumpoff\nx!\nbx "\n$end\n#60\n$dumpon\n1!\nb11 "\n$end\n#70\n$dumpall\n1!\nb11 "\nr2 #\nsx $\n$end\n#80\n0!\n'
    d['odd_codes'] = ODD_HEAD.format('') + ODD_BODY.format('', '')
    # an id code numbered past 2^22: the codes by a Map, not a table
    d['odd_codes_map'] = (ODD_HEAD.format('$var wire 2 ~~~~ far [1:0] $end\n') + ODD_BODY.format('b01 ~~~~\n', 'b1x ~~~~\n'))
    d['reals_strings'] = H + ('#0\nr1.5e-3 #\nsHello\\040world $\n#1\nr-0 #\ns\\303\\251 $\n#2\nrnan #\ns"" $\n#3\nr1e300 #\ns#5 $\n#4\nrinf #\n'
                               'sb101 $\n#5\nr123456789.123456789 #\ns\\\\ $\n#6\n')
    d['alias_same_width'] = H.replace('$upscope', '$scope module u $end\n$var wire 1 ! a2 $end\n$var wire 8 " v2 [7:0] $end\n$upscope $end\n$upscope') + B
    d['blasted_bits'] = ('$timescale 1ns $end\n$scope module tb $end\n$var wire 1 ! d[2] $end\n$var wire 1 " d[1] $end\n$var wire 1 # d[0] $end\n'
                         '$upscope $end\n$enddefinitions $end\n#0\n1!\n0"\n1#\n#10\n0!\n#20\n1"\n#30\n')
    d['questa_glued'] = ('$timescale 1ns $end\n$scope module tb $end\n$var integer 32 A& st $end\n$var reg 1 B bit $end\n$upscope $end\n'
                         '$enddefinitions $end\n#0\n00000000000000000000000000000000A&\n0B\n#5\n00000000000000000000000000000001A&\n#10\n'
                         'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxA&\n1B\n#15\n00000000000000000000000000000011A&\n')
    d['vhdl_upper'] = H + '#0\nU!\nB0101 "\nR1.5 #\nSidle $\n#5\nW!\nbXZxz01 "\n#10\n-!\n#15\nH!\n#20\nL!\n#25\nX!\n#30\nZ!\n'
    d['no_timescale'] = H.replace('$timescale 1ns $end\n', '') + B
    d['timescale_in_lines'] = H.replace('$timescale 1ns $end', '$timescale\n\t100\n\tfs\n$end') + B
    d['timescale_1s'] = H.replace('1ns', '1 s') + B
    d['header_sections'] = ('$date Sat Nov 28 2026 $end\n$version a tool\n  second line $end\n$comment the header ends at $enddefinitions and has '
                            '$var wire 1 ! x $scope words $end\n') + H + B
    d['bom'] = b'\xef\xbb\xbf' + (H + B).encode()
    d['utf8_names'] = H.replace(' a $end', ' сигнал $end').replace('module tb', 'module café') + B
    d['unknown_codes'] = H + '#0\n0!\n1%\nb101 &&\n#10\n1!\n'
    d['only_a_time'] = H + '#0\n'
    return {k: (v if isinstance(v, bytes) else v.encode()) for k, v in d.items()}


# the dump of the reads compared with the reference: a clock, a counter, an enable, a late signal
W_HEAD = ['$timescale 1ns $end', '$scope module tb $end', '$var wire 1 ! clk $end', '$var wire 8 " cnt [7:0] $end', '$var wire 1 # en $end',
          '$scope module u $end', '$var wire 1 $ q $end', '$upscope $end', '$upscope $end', '$enddefinitions $end']
W_WIDTH = {'!': 1, '"': 8, '#': 1, '$': 1}


def w_dump(steps=200):
    """-> (bytes, events [(t, code, line)]) in the file's order."""
    ev = []
    for i in range(steps):
        t = 5 * i
        ev.append((t, '!', f'{i & 1}!'))
        if i % 4 == 0:
            ev.append((t, '"', f'b{i // 4:b} "'))
        if i in (0, 3, 50, 51, 52, 120):
            ev.append((t, '#', f'{"01"[i % 2]}#'))
        if i in (100, 150):
            ev.append((t, '$', f'{"10"[i == 150]}$'))
    out, now = list(W_HEAD), None
    for t, _, line in ev:
        if t != now:
            out.append(f'#{t}')
            now = t
        out.append(line)
    out.append(f'#{5 * steps}')
    return ('\n'.join(out) + '\n').encode(), ev


def code_index(c):
    n = 0
    for ch in reversed(c):
        n = n * 94 + ord(ch) - 32
    return n - 1


def reference(ev, codes, win, unit=1000):
    """The text `sva vcd --codes [--from --to --lod --keep]` answers for the dump of w_dump (its help text; win in ps)."""
    want = []
    for c in codes:
        if c in W_WIDTH and c not in want:
            want.append(c)
    out, opened, shown = [W_HEAD[0]], [], 0
    for line in W_HEAD[1:-1]:
        w = line.split()
        if w[0] == '$scope':
            opened.append([line, False])
        elif w[0] == '$upscope':
            if opened.pop()[1]:
                out.append(line)
        elif w[3] in want:
            for o in opened:
                if not o[1]:
                    out.append(o[0])
                    o[1] = True
            out.append(line)
            shown += 1
    out.append(W_HEAD[-1])
    if not shown:
        return '\n'.join(out) + '\n'
    evs = [e for e in ev if e[1] in want]
    if win is None:
        now = None
        for t, _, line in evs:
            if t != now:
                out.append(f'#{t}')
                now = t
            out.append(line)
        return '\n'.join(out) + '\n'
    frm, to = max(0, win['from'] // unit), -(-win['to'] // unit)
    step, keep = max(1, -(-(to - frm) // max(1, win['lod']))), max(1, win['keep'])
    before, inwin = {}, {c: [] for c in want}
    for seq, (t, c, line) in enumerate(evs):
        if t <= frm:
            before[c] = line
        elif t <= to:
            inwin[c].append((t, seq, line))
    note, kept = f'$comment sva window {frm} {to} {step}', []
    for c in want:
        xs = inwin[c]
        if len(xs) <= keep:   # more than keep changes: reduced
            kept += xs
            continue
        buckets = []
        for x in xs:
            i = (x[0] - frm - 1) // step
            if not buckets or buckets[-1][0] != i:
                buckets.append((i, []))
            buckets[-1][1].append(x)
        dense = []
        for i, b in buckets:
            if len(b) <= 2:
                kept += b
            else:
                kept.append(b[-1])
                dense.append(f'{i}*{len(b)}/{sum(1 for x in b if W_WIDTH[c] == 1 and x[2][0] == "1")}')
        note += f' {code_index(c)}={len(xs)}:' + ','.join(dense)
    out += [note + ' $end', f'#{frm}', '$dumpvars'] + [before[c] for c in want if c in before] + ['$end']
    now = frm
    for t, _, line in sorted(kept):
        if t != now:
            out.append(f'#{t}')
            now = t
        out.append(line)
    if now < to:
        out.append(f'#{to}')
    return '\n'.join(out) + '\n'


W_ASKS = [
    (['!', '"', '#', '$'], None),
    (['$', '!', 'no-such-code', '!'], None),
    (['no-such-code'], {'from': 0, 'to': 1000000, 'lod': 16, 'keep': 100}),
    (['!', '"', '#', '$'], {'from': 0, 'to': 1000000, 'lod': 16, 'keep': 1000}),      # nothing reduced
    (['!', '"', '#', '$'], {'from': 0, 'to': 1000000, 'lod': 16, 'keep': 10}),        # the clock and the counter reduced
    (['!'], {'from': 0, 'to': 100000, 'lod': 4, 'keep': 20}),                          # exactly keep changes: whole
    (['!'], {'from': 0, 'to': 100000, 'lod': 4, 'keep': 19}),                          # one more than keep: reduced
    (['"', '!'], {'from': 50000, 'to': 75000, 'lod': 2, 'keep': 1}),                   # both ends on a change
    (['#', '!', '$'], {'from': 250000, 'to': 262000, 'lod': 64, 'keep': 2}),           # buckets of one unit; q has no value yet
    (['!', '"'], {'from': 12345, 'to': 678901, 'lod': 1, 'keep': 3}),                  # ps between two steps of the unit; one bucket
    (['!', '$'], {'from': 990000, 'to': 5000000, 'lod': 8, 'keep': 16384}),            # past the dump's end
    (['!', '$'], {'from': 4000000, 'to': 5000000, 'lod': 8, 'keep': 1}),               # all of it past the end
    (['!', '#'], {'from': 500000, 'to': 500000, 'lod': 8, 'keep': 1}),                 # an empty window
    (['#', '$'], {'from': 0, 'to': 995000, 'lod': 3, 'keep': 3}),                      # en: 6 changes, buckets of 1, 2 and 3
]

# ---------------------------------------------------------------- the checks
CHECKS = []   # (name, bug id | None, fn(page) -> (passed, observed))


def check(name, bug=None):
    def deco(fn):
        CHECKS.append((name, bug, fn))
        return fn
    return deco


def b64(data):
    return base64.b64encode(data if isinstance(data, bytes) else data.encode()).decode()


def rows_same(page, data, pieces=PIECES):
    """-> (the rows are the whole reader's at every piece size, what differs)."""
    bad = []
    for piece in pieces:
        r = page.evaluate('([b, p]) => T.rows(b, p)', [b64(data), piece])
        if r['same'] is not True:
            bad.append(f'piece {piece}: ' + json.dumps({k: v for k, v in r.items() if v not in (None, False)}, ensure_ascii=False)[:520])
    return not bad, '; '.join(bad[:1])


def _rows_check(name, data):
    @check('rows ' + name)
    def _(page):
        return rows_same(page, data)


for _n, _d in dumps().items():
    _rows_check(_n, _d)


@check('reads against the reference of sva vcd --codes (whole, windows, the boundary of keep)')
def _(page):
    data, ev = w_dump()
    bad = []
    for piece in PIECES:
        r = page.evaluate('([b, p, a]) => T.asks(b, p, a)', [b64(data), piece, [[c, w] for c, w in W_ASKS]])
        if [r['t0'], r['t1'], r['n']] != [0, 1000, len(ev)] or r['held'] != r['cached']:
            bad.append(f'piece {piece}: the walk {[r["t0"], r["t1"], r["n"], r["held"], r["cached"]]}, expected {[0, 1000, len(ev)]}')
        for k, ((codes, win), got) in enumerate(zip(W_ASKS, r['texts'])):
            exp = reference(ev, codes, win)
            if got != exp:
                g, e = got.split('\n'), exp.split('\n')
                i = next((i for i, (x, y) in enumerate(zip(g, e)) if x != y), min(len(g), len(e)))
                bad.append(f'piece {piece} read {k} {codes} {win}: line {i}: got {g[max(0, i - 1):i + 3]}, expected {e[max(0, i - 1):i + 3]}')
    return not bad, '; '.join(bad[:2])


@check('a read asked before the walk is done waits for it; one asked to stop rejects as stopped')
def _(page):
    data, ev = w_dump()
    lines = len(reference(ev, ['!'], None).split('\n'))
    r = page.evaluate("""async ([b]) => { T.I.BIG.piece = 16;
      try { const f = await T.I.bigVcd(T.F(b)), B = f.wlBig, p = f.wlLoad(['!'], null), early = B.pieces.length, text = await p;
        const q = f.wlLoad(['!', '"'], { from: 0, to: 1e6, lod: 4, keep: 1 }); q.stop(); let st = null; try { await q; } catch (e) { st = e.stopped === true; }
        return { early, pieces: B.pieces.length, lines: text.split('\\n').length, st }; } finally { T.I.BIG.piece = 4 << 20; } }""", [b64(data)])
    return r['early'] < r['pieces'] and r['lines'] == lines and r['st'] is True, json.dumps(r)


@check('a file that is no VCD, a header cut off: refused at once (no $keyword first: said, not read whole; B-08)')
def _(page):
    r = page.evaluate("""async (list) => { const out = []; for (const b of list) { try { await T.I.bigVcd(T.F(b)); out.push('read'); } catch (e) { out.push(e.message); } }
      return out; }""", [b64(''), b64('hello world\n' * 20), b64(H[:120]), b64(H.replace('$enddefinitions $end\n', '$comment $enddefinitions $end'))])
    return all('not a VCD' in x for x in r) and 'a $keyword' in r[1], json.dumps(r)


@check('a time that goes back in the middle: the walk says so, as the whole reader does')
def _(page):
    r = page.evaluate('([b, p]) => T.rows(b, p)', [b64(H + B + '#35\n1!\n'), 64])
    ok = 'time goes back: #35 after #40' in (r['werr'] or '') and 'time goes back: #35 after #40' in (r['walk'] or '')
    return ok, json.dumps(r)


@check('the end of the file read from inside a long $comment (no $word in it): the walk gives the dump\'s last time, the guess said')   # T-04, A-05
def _(page):
    vcd = H + B + '#50\n$comment ' + 'w ' * 50000 + '#999999 ' + 'w ' * 1000 + '$end\n#60\n1!\n'
    r = page.evaluate("async ([b]) => { const f = await T.I.bigVcd(T.F(b)), B = f.wlBig; await B.ready; return [B.t1, B.t1Was ?? null]; }", [b64(vcd)])
    return r == [60, 999999], f'[the last time after the walk, the guess before it] {r}, want [60, 999999]'


@check('a window of a few pieces makes room for them in a full cache: the window of now stays held')   # T-04
def _(page):
    data, _ = w_dump(2000)   # (about 20 kB: some 80 pieces, the cache holds 8)
    r = page.evaluate("""async ([b]) => { const I = T.I, keep = I.BIG.cache; I.BIG.piece = 257; I.BIG.cache = 2048;
      try { const f = await I.bigVcd(T.F(b)), B = f.wlBig; await B.ready; const last = B.pieces.length - 1, full = B.held;
        // (the last piece is short: the walk may hold it; the three before it are full ones it had no room for)
        await f.wlLoad(['!'], { from: B.pieces[last - 3].t * B.unit, to: B.t1 * B.unit, lod: 100, keep: 16384 });
        return { pieces: B.pieces.length, full, held: B.held, last: [1, 2, 3].every(i => B.cache.has(last - i)) };
      } finally { I.BIG.cache = keep; I.BIG.piece = 4 << 20; } }""", [b64(data)])
    return r['last'] and r['held'] <= 2048 and r['pieces'] > 10, json.dumps(r)


# ---- the bugs of the review (expected to fail until fixed)

@check('a vector glued to its code (Questa) when a longer code ends the same way: the code of its width')  # B-01, fixed
def _(page):
    return rows_same(page, ('$timescale 1ns $end\n$scope module tb $end\n$var integer 32 A& st $end\n$var reg 1 1A& bit $end\n$upscope $end\n'
                            '$enddefinitions $end\n#0\n00000000000000000000000000000000A&\n01A&\n#5\n00000000000000000000000000000001A&\n#10\n'
                            '00000000000000000000000000000010A&\n#15\n00000000000000000000000000000011A&\n11A&\n'), (64,))


@check('a window of the waves opened while the walk still runs: its reads are the whole dump\'s')  # B-02, fixed
def _(page):
    data, _ = w_dump()
    r = page.evaluate("""async ([b]) => { T.I.BIG.piece = 16;
      try { const f = await T.I.bigVcd(T.F(b)), B = f.wlBig;
        while (B.pieces.length < 20) await new Promise(ok => setTimeout(ok, 1));
        const prior = structuredClone({ pieces: B.pieces, n: B.n, ms: B.ms });   // what openWindow posts (detach.js), the walk not done
        const g = await T.I.bigVcd(T.F(b), prior), part = await g.wlLoad(['!'], null); await B.ready; const full = await f.wlLoad(['!'], null);
        return { posted: prior.pieces.length, pieces: B.pieces.length, window: part.split('\\n').length, right: full.split('\\n').length };
      } finally { T.I.BIG.piece = 4 << 20; } }""", [b64(data)])
    return r['window'] == r['right'], f'{r["posted"]} of {r["pieces"]} pieces posted: the window\'s read has {r["window"]} lines, the dump\'s {r["right"]}'


@check('a vector declared bit by bit, one bit under the code of a signal read before it: every bit read')  # B-05, fixed
def _(page):
    vcd = ('$timescale 1ns $end\n$scope module tb $end\n$var wire 1 ! p $end\n$scope module u $end\n$var wire 1 ! d[1] $end\n$var wire 1 " d[0] $end\n'
           '$upscope $end\n$upscope $end\n$enddefinitions $end\n#0\n1!\n1"\n#10\n0"\n#20\n0!\n#30\n')
    r = page.evaluate("""async ([b]) => { const f = await T.I.bigVcd(T.F(b)), el = T.div(), el2 = T.div();
      const v = new WaveLens.WaveView(el, WaveLens.vcdToWave(await f.text(), { name: 'x', lazy: true }).doc, { loadCodes: f.wlLoad });
      const tr = v => v.M.rows.find(r => r.full === 'tb.u.d').tr.map(o => [o.t, o.raw ?? o.k]);
      await v.need([v.M.rows.find(r => r.full === 'tb.p')]);   // tb.p in sight first (the module u folded)
      await v.need(v.M.rows);                                    // then the module u opened
      const w = new WaveLens.WaveView(el2, WaveLens.vcdToWave(await T.F(b).text(), { name: 'x', budget: Infinity }).doc, {});
      const out = { lazy: tr(v), whole: tr(w) }; v.destroy(); w.destroy(); el.remove(); el2.remove(); return out; }""", [b64(vcd)])
    return r['lazy'] == r['whole'], f'tb.u.d read as it is needed {r["lazy"]}, the whole reader {r["whole"]}'


@check('a dump that ends with $dumpoff … $end: its last time found in its last 64 KB')  # B-07, fixed
def _(page):
    r = page.evaluate("""async () => { const head = '$timescale 1ns $end\\n$scope module tb $end\\n$var wire 1 ! clk $end\\n$var wire 8 " d [7:0] $end\\n' +
        '$upscope $end\\n$enddefinitions $end\\n', parts = [head]; let t = 0, n = 0;
      while (n < 3 << 20) { let s = ''; for (let i = 0; i < 20000; i++) { t += 5; s += `#${t}\\n${i & 1}!\\nb${(i * 7 & 255).toString(2)} "\\n`; } parts.push(s); n += s.length; }
      parts.push(`#${t + 5}\\n$dumpoff\\nx!\\nbx "\\n$end\\n`);
      const file = new File(parts, 'x.vcd'), sl = Blob.prototype.slice, reads = []; let on = true;
      Blob.prototype.slice = function (a, b) { const r = sl.apply(this, arguments); if (on && this === file) reads.push(r.size); return r; };
      T.I.BIG.piece = 64 << 10;
      try { const f = await T.I.bigVcd(file); on = false; f.wlBig.stopped = true; await f.wlBig.ready.catch(() => {});
        return { size: file.size, read: reads.reduce((a, b) => a + b, 0), reads: reads.map(x => Math.round(x / 1024)), t1: f.wlBig.t1, last: t + 5 };
      } finally { Blob.prototype.slice = sl; T.I.BIG.piece = 4 << 20; } }""")
    ok = r['t1'] == r['last'] and r['read'] <= (1 << 20) + 4 * (64 << 10)   # the header, the two ends, the walk's first piece
    return ok, f'{r["read"]} bytes read of a file of {r["size"]} before the viewer opens (reads in KB {r["reads"]}), last time {r["t1"]}'


@check('a string value in UTF-8: its text, as the whole reader has it')  # B-06, fixed
def _(page):
    return rows_same(page, H + '#0\nsпривет $\n#10\nsété\\040x $\n#20\n1!\n', (64,))


@check('the end of the file inside a long $comment that names a $word: the last time is the dump\'s')  # B-12, fixed
def _(page):
    filler = ' '.join(['word'] * 15000)
    vcd = H + B + '#50\n$comment ' + filler + ' #777777 see $display ' + filler[:30000] + ' $end\n#60\n1!\n'
    r = page.evaluate("async ([b]) => { const f = await T.I.bigVcd(T.F(b)); await f.wlBig.ready; return f.wlBig.t1; }", [b64(vcd)])
    return r == 60, f'the last time {r}, the dump\'s 60'


@check('reads of the same piece at once: the bytes held counted once')  # B-13, fixed
def _(page):
    data, _ = w_dump()
    r = page.evaluate("""async ([b]) => { const I = T.I, keep = I.BIG.cache; I.BIG.piece = 257; I.BIG.cache = 0;   // (a dump larger than the cache)
      try { const f = await I.bigVcd(T.F(b)), B = f.wlBig; await B.ready; I.BIG.cache = keep;
        const win = { from: 0, to: 1e6, lod: 16, keep: 100 }, codes = ['!', '"', '#', '$'];
        await Promise.all([f.wlLoad(codes, win), f.wlLoad(codes, win), f.wlLoad(codes, win)]);   // a window, a summary, a whole read at once
        return { held: B.held, cached: [...B.cache.values()].reduce((a, u) => a + u.length, 0) };
      } finally { I.BIG.piece = 4 << 20; I.BIG.cache = keep; } }""", [b64(data)])
    return r['held'] == r['cached'], f'B.held {r["held"]}, the bytes in B.cache {r["cached"]}'


@check('$timescale 1as (the whole reader reads it): the changes after the first time')  # B-14, fixed
def _(page):
    return rows_same(page, H.replace('1ns', '1as') + B, (64,))


@check('a time that is no whole number (#1.5): refused as the whole reader and the CLI refuse it; never "time goes back"')  # B-15, fixed
def _(page):
    r = page.evaluate('([b, p]) => T.rows(b, p)', [b64(H + '#0\n0!\n#1.5\n1!\n#3\n0!\n'), 64])
    said = lambda x: 'is not a time' in (x or '')
    return r['same'] is True or bool(r['berr']) or (said(r['werr']) and said(r['walk'])), f'the whole reader: {r["werr"] or "reads it"}; the walk: {r["walk"]}'


@check('an id code that is no ASCII: its changes read')  # B-16, fixed
def _(page):
    return rows_same(page, H.replace(' ! a', ' é a') + '#0\n0é\n#10\n1é\n#20\n0é\n', (64,))


@check('a $comment closed by a $end glued to its last word: the last time covers the changes the reads give')  # B-17, fixed
def _(page):
    r = page.evaluate("""async ([b]) => { const f = await T.I.bigVcd(T.F(b)), B = f.wlBig; await B.ready; const text = await f.wlLoad(['!'], null);
      return { t1: B.t1, last: Math.max(...text.split('\\n').filter(x => /^#\\d+$/.test(x)).map(x => +x.slice(1))) }; }""",
                      [b64(H + '#0\n0!\n$comment x$end\n#10\n1!\n')])
    return r['t1'] >= r['last'], f'the dump\'s last time {r["t1"]}, a read of it has a change at {r["last"]}'


@check('Open… of a file that is refused while a large VCD is still walked: the VCD on the screen goes on being read')  # B-04, fixed
def _(page):
    data, _ = w_dump(600)   # (a walk of some seconds at this piece size)
    r = page.evaluate("""async ([b]) => { const I = T.I; WaveLens.configure({ lazyOpen: 0 }); I.BIG.piece = 16;
      try { let v = await WaveLens.views()[0].openDump(T.F(b, 'busy.vcd')); await v.ready;
        const walking = v.dumpBig && v.dumpBig.ms == null;
        await v.openDump(new File(['no FST at all, 40 bytes of text and more'], 'bad.fst'));   // refused: the view stays
        v = WaveLens.views()[0]; await v.need(v.M.rows);
        return { walking, lazy: v.lazy, title: v.opts.title, unread: v.M.rows.filter(r => r.type === 'sig').map(r => r.unread || (r.lazy ? 'lazy' : null)) };
      } finally { I.BIG.piece = 4 << 20; } }""", [b64(data)])
    ok = r['walking'] and r['title'] == 'busy.vcd' and not any(r['unread'])
    return ok, json.dumps(r)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--only', default='', help='the checks whose name holds one of these texts (or a bug id)')
    ap.add_argument('-v', action='store_true', help='what an ok check observed too')
    a = ap.parse_args()
    from playwright.sync_api import sync_playwright
    only = [x for x in a.only.split(',') if x]
    n = {'ok': 0, 'FAIL': 0, 'XFAIL': 0, 'XPASS': 0}
    with sync_playwright() as p:
        browser = p.chromium.launch()

        def fresh():
            page = browser.new_context(viewport={'width': 1360, 'height': 900}).new_page()
            page.set_default_timeout(60000)
            page.goto((ROOT / 'wavelens' / 'viewer.html').as_uri())
            page.wait_for_load_state('networkidle')
            page.evaluate(HELPERS)
            return page
        page = fresh()
        for name, bug, fn in CHECKS:
            if only and not any(x in name or x == bug for x in only):
                continue
            try:
                passed, seen = fn(page)
            except Exception as e:   # noqa: BLE001  (a page that crashed or hangs: the check fails, the next has a page of its own)
                passed, seen = None, 'an exception: ' + str(e).splitlines()[0][:300]
                try:
                    page.context.close()
                except Exception:   # noqa: BLE001
                    pass
                page = fresh()
            if bug and passed is False:
                word = 'XFAIL'
            elif bug and passed:
                word = 'XPASS'
            else:
                word = 'ok' if passed else 'FAIL'
            n[word] += 1
            tail = f' ({bug})' if bug else ''
            print(f'{word} {name}{tail}' + (f': {seen}' if seen and (word != 'ok' or a.v) else ''), flush=True)
            if bug:   # a bug's check may leave the page odd (a view opened, a walk stopped): the next has its own
                page.context.close()
                page = fresh()
        browser.close()
    print(f'{n["ok"]} ok, {n["XFAIL"]} expected failures (known bugs), {n["XPASS"]} unexpected passes, {n["FAIL"]} FAIL')
    return 1 if n['FAIL'] or n['XPASS'] else 0


if __name__ == '__main__':
    sys.exit(main())
