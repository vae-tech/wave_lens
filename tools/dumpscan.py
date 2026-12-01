"""dumpscan.py — read a dump as VCD text: a VCD directly (under any name: its first byte), an FST by the sva CLI's own
reads of its parts (`sva vcd --header`, `--counts`, `--codes -`: no text of the rest), else whole through GTKWave's
`fst2vcd -e` or `sva vcd` (the same text; both write the FST enum tables as `$attrbegin misc 07 …`); an sva CLI older than
its own reads: the whole text. WAVELENS_FST=sva or fst2vcd picks one (fst2vcd: no own reads). Used by vcd2wavedrom.py (the built-in reader, enum labels) and mkconfig.py
(signal list, declaration order, change counts, enums).

read(path, body=…, want=…) -> Dump with
  vars   {path: Var}  every signal under its full path: "mem[1] [7:0]" is "mem.[1]", bit-blasted 1-bit
                      "err[0]".."err[3]" are one vector "err"; Var = width, members [(id code, None: the whole value,
                      or (msb, lsb): its bits in the vector, bit 0 the vector's last)], enum, order, kind (the $var
                      type: wire reg integer … real realtime shortreal string event), scope (the chain of $scope
                      names it was declared in, as read: an escaped scope \\gen.blk[0] one part)
  tree() [Scope] every $scope in declaration order, empty ones too, with its kind and counts (own, all, events,
                      changes, child scopes); scope(path) one of them; under(Scope, own) the paths under one
  alias  {other spelling: path}  ("mem[1]", "sig[7:0]")
  unit_ps, t_start, t_end (ps; t_* need body), changes {path: value changes; a value written again is none} (body='count'),
  trans  {id code: [(time in dump units, raw value bytes)]} for the id codes in `want` (body='collect')
scan(path, body=True) -> {path or alias: {'order', 'changes', 'enum', 'width', 'kind'}} (mkconfig.py, enum lookup).
check_scope, scope_rows, select_signals, signal_rows: the hierarchy as wavemcp.py's wave_scopes / wave_signals and this
tool's --scopes / --signals list it (one rule for both).

The reference of a $var (parse_ref, the same rule as the page's wavelens/src/vcd.js): an escaped identifier (\\a.b) is a
name as it is, to its end; a range glued to the name (data[7:0]) or given apart (data [7:0]) is the vector's, not a
child; a 1-bit "err[3]" is a bit of the vector "err"; another "mem[1]" an element of the array "mem" (path "mem.[1]"),
as a "[1]" in the scope "mem" (the scope form) is.
The same path under two id codes with the same range (a simulator declares some nets twice) is one signal whose changes
are merged. A path declared in parts (the bits "err[0]" "err[1]", or ranges apart "err [0]" "err [1]", "data [7:0]"
"data [15:8]") is one vector from its lowest declared index to its highest (bits not declared: x), merged bit by bit;
an ascending range ([0:3] [4:7]) keeps index 0 on the left. real, realtime, shortreal, real_parameter and string are
texts (TEXT_KINDS: their "kind" real / string); a size 0 (a string as fst2vcd writes it) is 1.

The value changes: tokens apart by any white space, as the page reads them — one per line as simulators write them,
several on a line (#0 0! b01 "), indented, a vector's id code on the next line; $comment … $end is skipped (also over
lines); VHDL's nine values are folded into four (U W - X: x, H: 1, L: 0, Z: z). Time must not go
back (a WaveError). A $dumpoff block (every value x) counts as changes in `changes`. Times above 2^53 ps and a
timescale finer than 1 ps get a warning: the page holds times as JavaScript numbers (ps).
"""
import collections, difflib, itertools, os, re, shutil, subprocess, sys, tempfile
from typing import Dict, Iterable, Optional

sys.dont_write_bytecode = True   # a shared checkout stays as it is: -I ignores PYTHONDONTWRITEBYTECODE (AU-WL-003)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))   # -I drops the script dir from sys.path
from common import TS_RE, UNIT_PS, WaveError, glued  # noqa: E402

# rng: the declared range (msb, lsb) when it is not (width-1, 0): [0:7], [8:1] (a select of an assertion names bits by it)
# scope: the chain of $scope names it was declared in, as read (an escaped name one part: \\gen.blk[0]); () above every scope
Var = collections.namedtuple('Var', 'width members enum order kind rng scope', defaults=('wire', None, ()))
# one $scope of the dump (Dump.tree()): its path and parts, its kind (module struct union interface task function begin fork
# generate package vhdl_* …), its parent's path (None at the top), own (its variables, events apart), all (with the scopes under),
# events (with the scopes under), changes (of all: a path's count each), scopes (its child scopes), order (of declaration)
Scope = collections.namedtuple('Scope', 'path parts kind parent own all events changes scopes order')
TEXT_KINDS = {'real': 'real', 'realtime': 'real', 'shortreal': 'real', 'real_parameter': 'real', 'string': 'string'}
# ^ a $var type whose value is a text, not bits -> its "kind" in the WaveJSON (labelled as written)
SCALAR = b'01xzXZuUwWhHlL-'
VHDL = bytes.maketrans(b'XZUWHL-uwhl', b'xzxx10xxx10')   # VHDL std_logic -> 0 1 x z


class Dump:
    def __init__(self):
        self.vars, self.alias, self.unit_ps, self.t_start, self.t_end = {}, {}, 1, None, None
        self.changes, self.trans = {}, {}
        self.scopes = {}   # path -> scope type other than module ($scope struct / union / interface …: an FST as VCD text)
        self.modules = set()   # the paths of every $scope module (the instances the dump has)
        self.date = None   # its $date, as written
        self.scope_kinds = {}   # (part, …) -> kind of every $scope in the order declared (a scope opened twice: once), empty ones too
        self.scope_at = {}   # (part, …) -> the variables declared before the $scope opened (its place among them)

    def tree(self):
        """[Scope] of every $scope in declaration order (a parent before its children), empty scopes too: the hierarchy as the
        reader's own $scope stack had it (no path is split again: an escaped scope \\gen.blk[0] is one part). An unpacked
        array (mem.[1], mem.[2] of a $var mem[1]) is a scope of kind "array" under its $scope, as the page shows it; its
        elements are its own and their $scope's own too (a signal's level is its $scope's: common.depth). own / all count
        paths (one net under several paths: each), events apart; a struct's members each (the page counts a packed struct as
        one signal)."""
        key = (len(self.vars), len(self.changes), len(self.scope_kinds))
        got = getattr(self, '_tree', None)
        if got and got[0] == key:
            return got[1]
        kinds = dict(self.scope_kinds)
        at = {k: (self.scope_at.get(k, 0), 0) for k in kinds}
        for v in self.vars.values():   # (a Dump made by hand: the scopes its variables name)
            for i in range(1, len(v.scope) + 1):
                if v.scope[:i] not in kinds:
                    kinds[v.scope[:i]], at[v.scope[:i]] = 'module', (v.order, 0)
        arrays = {}   # (part, …, array name) -> its elements' paths
        own, every, ev, ch, kids = (collections.Counter() for _ in range(5))
        for p, v in self.vars.items():
            sc = v.scope
            if v.kind == 'event':
                for i in range(1, len(sc) + 1):
                    ev[sc[:i]] += 1
                continue
            own[sc] += 1
            c = self.changes.get(p) or 0
            for i in range(1, len(sc) + 1):
                every[sc[:i]] += 1
                ch[sc[:i]] += c
            leaf = p[len('.'.join(sc)) + 1:] if sc else p
            if '.[' in leaf and not leaf.startswith('\\'):   # an element of an array declared in this scope
                arr = sc + (leaf[:leaf.index('.[')],)
                if arr not in kinds:
                    kinds[arr], at[arr] = 'array', (v.order, 0.5)
                if kinds[arr] == 'array':
                    arrays.setdefault(arr, []).append(p)
                    own[arr] += 1
                    every[arr] += 1
                    ch[arr] += c
        for parts in kinds:
            if len(parts) > 1:
                kids[parts[:-1]] += 1
        order = sorted(kinds, key=lambda k: at[k])   # (stable: the $scope's own order among those at one place)
        out = [Scope('.'.join(parts), parts, kinds[parts], '.'.join(parts[:-1]) or None, own[parts], every[parts], ev[parts], ch[parts],
                     kids[parts], i) for i, parts in enumerate(order)]
        self._tree = (key, out, {s.path: s for s in out}, own[()], arrays)
        return out

    def scope(self, path):
        """The Scope of a path (exact: its case, no dot at its end), or None."""
        self.tree()
        return self._tree[2].get(path)

    def under(self, sc, own=False):
        """The paths of the variables under a Scope (None: the whole dump), in declaration order; own: its own only (an
        array's elements: its own, and their $scope's)."""
        if sc is None:
            return [p for p, v in self.vars.items() if not own or not v.scope]
        if sc.kind == 'array':
            self.tree()
            got = self._tree[4].get(sc.parts)
            if got is not None:
                return list(got)
        n, parts = len(sc.parts), sc.parts
        return [p for p, v in self.vars.items() if (v.scope == parts if own else v.scope[:n] == parts)]

    def find(self, path):
        """A variable by its path or an alias; an array element by either spelling, ptr[1] / ptr.[1], m[1][2] / m.[1].[2]
        (WL-009, review 2026-11-05 B-07): the paths compared without the dot before a [."""
        hit = path if path in self.vars else self.alias.get(path)
        if hit or '[' not in path:
            return hit
        by = getattr(self, '_glued', None)
        if by is None or by[0] != len(self.vars):
            by = (len(self.vars), {})
            for p in self.vars:
                by[1].setdefault(glued(p), p)
            self._glued = by
        return by[1].get(glued(path))


def fst_reader():
    """The command that writes an FST as VCD text: [fst2vcd, -e], else [sva, vcd] (the CLI of this repository), or None.
    WAVELENS_FST=sva / fst2vcd: that one only."""
    want = os.environ.get('WAVELENS_FST', '')
    exe = shutil.which('fst2vcd') if want in ('', 'fst2vcd') else None
    if exe:
        return [exe, '-e']
    if want in ('', 'sva'):
        import svabuild   # here: svabuild imports this module
        sva = svabuild.find_bin()
        if sva:
            return [sva, 'vcd']
    return None


def fst_tool():
    """The name of the FST's reader for the WaveJSON's "meta": 'sva vcd' (its own reads, sva_vcd()), 'fst2vcd', or ''
    (review 2026-11-21-wave-events B-16: fst2vcd was named where sva read)."""
    if sva_vcd():
        return 'sva vcd'
    r = fst_reader()
    return '' if not r else 'fst2vcd' if os.path.basename(r[0]).startswith('fst2vcd') else 'sva vcd'


def sva_vcd():
    """[sva, vcd] for an FST's own reads (the declarations, the counts, some signals' changes: no text of the rest), the sva CLI
    of this repository; None without it or with WAVELENS_FST=fst2vcd (review 2026-11-21 I-05: a large FST was turned into text
    whole at every read)."""
    if os.environ.get('WAVELENS_FST') == 'fst2vcd':
        return None
    import svabuild
    sva = svabuild.find_bin()
    return [sva, 'vcd'] if sva else None


def is_text(path):
    """A dump of VCD text whatever its name (q.dump, run.trc): its first byte a VCD's ($, a blank, a letter of a comment), never
    an FST's (a block type: 0 the header, 254 a wrapped one). An FST's own reads take an FST only (review B-12)."""
    if path.lower().endswith('.vcd'):
        return True
    try:
        with open(path, 'rb') as f:
            b = f.read(1)
    except OSError:
        return False
    return bool(b) and (b in b'$ \t\r\n' or 32 < b[0] < 127)


def available(path):
    return path.lower().endswith('.vcd') or fst_reader() is not None


def _lines(path, extra=(), argv=None, stdin=None):
    """(line iterator, close function, done function) over the dump as VCD text; None if not possible. done() after the
    text was read to its end: an FST's converter that failed (a partial text, then an error) raises WaveError with the
    end of what it said; a read that stops early (the declarations only) does not call it."""
    if not os.path.isfile(path):
        raise WaveError(f'no such dump: {path}')
    if is_text(path) and not argv:   # a VCD, under another name too (review B-12)
        f = open(path, 'rb', buffering=1 << 20)
        return f, f.close, lambda timeout=None: None
    argv = argv or fst_reader()
    if not argv:
        print('dumpscan: neither fst2vcd (GTKWave) nor the sva CLI found: cannot read ' + os.path.basename(path) + ' as text', file=sys.stderr)
        return None
    err = tempfile.TemporaryFile()   # a file, not a pipe: a converter that says much cannot block on it
    p = subprocess.Popen(argv + list(extra) + [path], stdout=subprocess.PIPE, stderr=err, bufsize=1 << 20,
                         stdin=subprocess.PIPE if stdin is not None else subprocess.DEVNULL)
    if stdin is not None:   # (sva vcd --codes -: the codes read whole before a line is written)
        try:
            p.stdin.write(stdin)
            p.stdin.close()
        except BrokenPipeError:   # it stopped before reading them all (an error): done() says what it said (review B-13)
            pass

    def close():
        p.stdout.close(); p.kill(); p.wait(); err.close()

    def done(timeout=None):   # timeout: a read that failed on its own (the header): what the converter said, if it ended
        try:
            rc = p.wait(timeout)
        except subprocess.TimeoutExpired:
            return
        if rc != 0:
            err.seek(0, os.SEEK_END)
            err.seek(max(0, err.tell() - 2000))   # its end only: a converter may say a great deal
            said = err.read().decode(errors='replace').strip()
            raise WaveError(f'{os.path.basename(argv[0])} {os.path.basename(path)}: exit {p.returncode}' + (f': {said}' if said else '') +
                            ' (the dump is cut off, or not an FST it reads)')
    return p.stdout, close, done


def _enum_table(tok):
    """$attrbegin misc 07 NAME COUNT LABEL… VALUE… HANDLE $end -> (handle, {int value: label}); reference form -> (handle, None)."""
    body = [t.decode(errors='replace') for t in tok[3:-1]]
    if len(body) == 2:                       # "" HANDLE: the next $var uses table HANDLE
        return body[1], None
    try:
        n = int(body[1])
    except (IndexError, ValueError):
        return None, None
    labels, values, handle = body[2:2 + n], body[2 + n:2 + 2 * n], body[2 + 2 * n] if len(body) > 2 + 2 * n else None
    table = {}
    for lab, v in zip(labels, values):
        try:
            table[int(v, 2)] = lab
        except ValueError:                   # x/z in an enum value: no label for it
            pass
    return handle, table


def _commands(lines, rest):
    """The header one command per item (`$scope module tb $end`), however the lines break it: several on one line
    (`$upscope $end $upscope $end`), one over several lines. Stops after $enddefinitions; what follows it on the same
    line (`$enddefinitions $end #0 0!`) goes to rest[0]."""
    buf, first = [], True
    for line in lines:
        if first:   # a byte order mark (Windows tools) before the first command
            line, first = line[3:] if line.startswith(b'\xef\xbb\xbf') else line, False
        toks = line.split()
        for i, t in enumerate(toks):
            buf.append(t)
            if t == b'$end':
                last = buf[0] == b'$enddefinitions'
                if last:   # before the yield: the caller stops there (its generator is not resumed: review 2026-11-22 B-07)
                    rest[0] = b' '.join(toks[i + 1:])
                yield b' '.join(buf)
                if last:
                    return
                buf = []


def parse_ref(tok: list) -> tuple:
    """The tokens of a $var after its id code (up to $end) -> (name, range): '\\a.b' -> ('\\a.b', ''), 'data[7:0]' ->
    ('data', '[7:0]'), 'data [7:0]' -> ('data', '[7:0]'), 'mem[1]' -> ('mem[1]', '')."""
    ref = tok[0] if tok else ''
    rng = tok[1] if len(tok) > 1 and tok[1].startswith('[') else ''
    if not ref.startswith('\\') and not rng:
        m = re.fullmatch(r'(.+?)(\[\d+:\d+\])', ref)
        if m:
            ref, rng = m.group(1), m.group(2)
    return ref, rng


def _header(lines, d, file):
    """Declarations up to $enddefinitions -> d.vars / d.alias / d.unit_ps / d.scope_kinds; -> what follows $enddefinitions on its
    line. file: the dump's path, for an error (review 2026-12-01 B-37: a variable's path was named)."""
    scope, n, tables, pending, rest, done = [], 0, {}, None, [b''], False
    decls = {}   # path -> [(code, (msb, lsb) or None, size, kind, enum, order, a bit glued to the name, aliases, scope chain)]
    for line in _commands(lines, rest):
        tok = line.split()
        t0 = tok[0]
        if t0 == b'$enddefinitions':
            done = True
            break
        if t0 == b'$timescale':   # one command: _commands joined its lines
            m = TS_RE.search(line)
            d.unit_ps = int(m.group(1)) * UNIT_PS[m.group(2).decode()] if m else 1
        elif t0 == b'$date':
            d.date = b' '.join(tok[1:-1] if tok[-1] == b'$end' else tok[1:]).decode(errors='replace') or None
        elif t0 == b'$scope' and len(tok) > 2:
            scope.append(tok[2].decode(errors='replace') if tok[2] != b'$end' else '')   # no name: a level with an empty one
            kind = tok[1].decode(errors='replace').lower()
            chain = tuple(filter(None, scope))
            if chain:
                d.scope_kinds.setdefault(chain, 'module' if kind == '$end' else kind)
                d.scope_at.setdefault(chain, n)
            if kind not in ('module', '$end'):
                d.scopes['.'.join(filter(None, scope))] = kind
            else:
                d.modules.add('.'.join(filter(None, scope)))
        elif t0 == b'$upscope' and scope:
            scope.pop()
        elif t0 == b'$attrbegin' and len(tok) > 4 and tok[1] == b'misc' and tok[2] in (b'07', b'7'):
            handle, table = _enum_table(tok)
            if table is None:
                pending = handle
            elif handle is not None:
                tables[handle] = table
        elif t0 == b'$var' and len(tok) > 4:
            kind, code = tok[1].decode(errors='replace').lower(), tok[3]
            size = int(tok[2]) if tok[2].isdigit() else 0
            size = size or 1   # a string's size 0 (fst2vcd, sva vcd): one value, as the page reads it
            ref, rng = parse_ref([t.decode(errors='replace') for t in tok[4:-1]])
            enum, pending = tables.get(pending), None
            chain = tuple(filter(None, scope))
            pre = '.'.join(chain) + '.' if chain else ''
            esc = ref.startswith('\\')
            m = None if esc else re.fullmatch(r'(.+)\[(\d+)\]', ref)
            if m and not rng and size == 1 and kind not in TEXT_KINDS and kind != 'event':  # one bit of a bit-blasted vector
                decls.setdefault(pre + m.group(1), []).append((code, (int(m.group(2)),) * 2, 1, kind, None, n, True, {pre + ref}, chain))
            else:
                # an element of an array: under its name (q[0] -> q.[0]); in the scope form ($scope module q + $var [0]) as it is
                at = pre + ref.replace('[', '.[', 1) if not esc and '[' in ref and not ref.startswith('[') else pre + ref
                r = re.fullmatch(r'\[(\d+)(?::(\d+))?\]', rng)
                part = (int(r.group(1)), int(r.group(2) or r.group(1))) if r else None
                decls.setdefault(at, []).append((code, part, size, kind, enum, n, False, {pre + ref, pre + ref + rng, at + rng} - {at}, chain))
            n += 1
    if not done:
        raise WaveError(f'{os.path.basename(file)}: no $enddefinitions: not a VCD, or its header is cut off')
    for p, ds in decls.items():
        _, part0, size0, kind0, enum0, order0 = ds[0][:6]
        if not any(x[6] for x in ds) and all(x[1] == part0 for x in ds):   # one range (or none): the other codes alias it
            members = list(dict.fromkeys((x[0], None) for x in ds))
            odd = part0 if part0 and part0 != (size0 - 1, 0) and abs(part0[0] - part0[1]) + 1 == size0 and kind0 not in TEXT_KINDS else None
            d.vars[p] = Var(size0, members, enum0, order0, kind0, odd, ds[0][8])
            for x in ds:
                for a in sorted(x[7]):
                    d.alias.setdefault(a, p)
            continue
        # a vector in parts (bits glued "err[0]" "err[1]", ranges apart "data [7:0]" "data [15:8]"): one vector from the
        # lowest index to the highest (as wellen merges them), bits not declared x; ascending ranges ([0:3] [4:7]) keep
        # their direction; members (code, (msb, lsb)) count from bit 0 of the vector
        parts = [(x[0], x[1] or (x[2] - 1, 0)) for x in ds]
        lo, hi = min(min(q) for _, q in parts), max(max(q) for _, q in parts)
        asc = any(q[0] < q[1] for _, q in parts)
        pos = (lambda i: hi - i) if asc else (lambda i: i - lo)
        members = list(dict.fromkeys((c, (pos(q[0]), pos(q[1]))) for c, q in parts))
        d.vars[p] = Var(hi - lo + 1, members, enum0, order0, kind0, (lo, hi) if asc else (hi, lo) if lo else None, ds[0][8])
        for x in ds:
            if x[6]:
                d.alias.setdefault(next(iter(x[7])), p)
        d.alias.setdefault(p + (f'[{lo}:{hi}]' if asc else f'[{hi}:{lo}]'), p)
    return rest[0]


DUMP_KW = (b'$dumpvars', b'$dumpall', b'$dumpon', b'$dumpoff', b'$end')


def _widths(d):
    """id code -> its widest size (a text 0), as the page's reader keeps them: for _glued."""
    out = {}
    for v in d.vars.values():
        for code, part in v.members:
            w = 0 if v.kind in TEXT_KINDS else abs(part[0] - part[1]) + 1 if part else v.width
            out[code] = max(out.get(code, 0), w)
    return out


def _glued(tok, widths):
    """A vector without its b, glued to its id code (Questa 2023 writes an integer so: 0000…0001A& is 1 of A&): when the
    token is no bit of a declared code, the length of the digits of a code declared that wide (the longest first), else
    of any declared code (an enum at its own width: the value cut to it) -> where its code starts; 0: a bit and its
    code as usual (sva fst glued and the page's reader: the same)."""
    if len(tok) < 3 or tok[1:] in widths:
        return 0
    run = 0
    while run < len(tok) - 1 and tok[run] in b'01xzXZ':
        run += 1
    return next((j for j in range(run, 1, -1) if widths.get(tok[j:]) == j), 0) or next((j for j in range(run, 1, -1) if tok[j:] in widths), 0)


def read(path: str, body: Optional[str] = 'count', want: Optional[Iterable[bytes]] = None) -> Optional[Dump]:
    """body: None (declarations only), 'count' (value changes per signal), 'collect' (transitions of the id codes in want)."""
    own = None if is_text(path) else sva_vcd()   # an FST: its declarations, its counts, some signals only
    try:
        return _read(path, body, want, own)
    except WaveError as e:   # an sva CLI older than its own reads (unknown option --counts): the whole text (review B-13)
        if own and 'unknown option' in str(e):
            return _read(path, body, want, None)
        raise


def _read(path, body, want, own):
    if own and body == 'count':
        src = _lines(path, ['--counts'], own)
    elif own and body == 'collect':
        src = _lines(path, ['--codes', '-'], own, b'\n'.join(sorted(set(want or ()))) + b'\n')
    elif own and body is None:
        src = _lines(path, ['--header'], own)
    else:
        src = _lines(path)
    if src is None:
        return None
    lines, close, done = src
    d = Dump()
    name = os.path.basename(path)
    try:
        try:
            first = _header(lines, d, path)
        except WaveError:   # the converter's own word first (a cut FST, an unknown option), not "not a VCD" (review B-13)
            done(5)
            raise
        widths, last = _widths(d), _last_word(path)
        if own and body == 'count':   # sva vcd --counts: the span's times, then "code count" lines in a comment
            cnt, times, inside = collections.Counter(), [], False
            for raw in itertools.chain([first], lines):
                s = raw.strip()
                if not s:
                    continue
                if s == b'$comment wavelens counts':
                    inside = True
                elif s == b'$end':
                    inside = False
                elif inside:
                    code, _, k = s.rpartition(b' ')
                    cnt[code] = int(k)
                elif s[:1] == b'#':
                    times.append(int(s[1:]))
            done()
            for p, v in d.vars.items():
                d.changes[p] = sum(max(0, cnt[code] - 1) for code in dict.fromkeys(c for c, _ in v.members))
            d.t_start, d.t_end = (times[0] if times else 0) * d.unit_ps, (times[-1] if times else 0) * d.unit_ps
        elif body == 'count':
            cnt = collections.Counter()
            span = _scan(lines, first, name, cnt, None, widths=widths, last=last)
            if span is None:   # a change line with more on it: the dump again, every line token by token
                close()
                lines, close, done = _lines(path)
                first, cnt = _header(lines, Dump(), path), collections.Counter()
                span = _scan(lines, first, name, cnt, None, fast=False, widths=widths, last=last)
            done()
            for k in [k for k in cnt if k not in widths]:   # a glued vector counted under its bit's code: its own
                j = _glued(b'0' + k, widths)
                if j:
                    cnt[(b'0' + k)[j:]] += cnt.pop(k)
            t_first, t_last = span
            for p, v in d.vars.items():
                d.changes[p] = sum(max(0, cnt[code] - 1) for code in dict.fromkeys(c for c, _ in v.members))
            d.t_start, d.t_end = (t_first or 0) * d.unit_ps, (t_last or 0) * d.unit_ps
        elif body == 'collect':
            tr = d.trans = {code: [] for code in set(want or ())}
            t_first, t_last = _scan(lines, first, name, None, tr, widths=widths, last=last)
            done()
            d.t_start, d.t_end = (t_first or 0) * d.unit_ps, (t_last or 0) * d.unit_ps
    finally:
        close()
    if body and d.t_end and d.t_end > 2 ** 53:
        print(f'dumpscan: {name}: times above 2^53 ps ({d.t_end:.0f}): the page holds times as JavaScript numbers, '
              'they are rounded there', file=sys.stderr)
    if body and d.unit_ps < 1:
        print(f'dumpscan: {name}: timescale finer than 1 ps: the page and the sva CLI count in ps, times are rounded there', file=sys.stderr)
    return d


def _last_word(path):
    """The last word of a VCD's text (None for an FST, read through a converter): a time there that goes back is the
    dump cut off, not an error (_scan)."""
    if not path.lower().endswith('.vcd'):
        return None
    with open(path, 'rb') as f:
        f.seek(0, os.SEEK_END)
        f.seek(max(0, f.tell() - 256))
        words = f.read().split()
    return words[-1] if words else None


def _vkey(v):
    """A vector's value as written (b'b0001') -> one text for every spelling of it: a VCD writes a value left-extended (b1 is
    0001: a 0 or 1 first extends with 0, an x with x, a z with z), so b0001 then b1 is no change, as the FST of the dump has it
    (review 2026-12-01 B-38)."""
    d = v[1:].lower()
    c = d[:1]
    return b'b0' + d.lstrip(b'0') if c in (b'0', b'1') else b'b' + c + d.lstrip(c)


def _scan(lines, first, name, cnt, tr, fast=True, widths=None, last=None):
    """The value changes: counted per id code into cnt, or kept as (time in dump units, value bytes) in tr[code] for
    the codes tr has; -> (first time, last time). Values as stored: b'0' / b'1' / b'x' / b'z' (a bit), the digits of a
    vector without its b (b'0101'), b'r1.5' (a real), b'sHello' (a string). The usual line, one change or one time
    alone, is read here directly, one loop for counting and one for collecting (3 s on a 24 MB dump); any other line
    (indented, several changes, a $comment, VHDL's U W H L -) goes through slow(): the same tokens, also over the next
    lines while a vector waits for its id code (b0101 then " on the next line) or a $comment for its $end. Counting
    looks for white space in a code only at the end (a test per line costs a third more): a code with white space
    (a line "0! #5 1!") -> None, read() counts again with fast=False, every line through slow(). widths: the codes'
    sizes, for a vector glued to its code (_glued; counting puts it right afterwards, in read()). last: the file's last
    word (_last_word)."""
    widths = widths or {}
    st = {'t': 0, 'first': None}
    prev = {}   # counting: each code's last value, a value written again is no change (Questa, VCS write a register on every assignment)
    def at(v):
        try:
            tn = int(v)
        except ValueError:
            # a "#" with no digits as the file's last word: the dump cut off where a time begins (still being written: B-02)
            if not v and last == b'#':
                print(f'dumpscan: {name}: "#" at the end of the file (cut off: still being written? vcd flush, or quit vsim): left out', file=sys.stderr)
                return
            raise WaveError(f'{name}: "#{v.decode(errors="replace")}" is not a time') from None
        if tn < st['t']:
            if last == b'#' + v:   # the last word of the file: a time cut short (still being written), left out
                print(f'dumpscan: {name}: #{tn} after #{st["t"]} at the end of the file (cut off: still being written? vcd flush, '
                      'or quit vsim): left out', file=sys.stderr)
                return
            raise WaveError(f'{name}: time goes back: #{tn} after #{st["t"]} (a VCD lists its times in order)')
        st['t'] = tn
        if st['first'] is None:   # values before the first time (a $dumpvars block): the dump starts at 0
            st['first'] = 0 if (cnt if cnt is not None else any(tr.values())) else tn
    def put(code, v):   # v as written: b'0', b'U', b'b0101', b'r1.5', b'sHello'
        if cnt is not None:
            if v[:1] in b'bB':
                v = _vkey(v)
            if prev.get(code) != v:
                prev[code] = v
                cnt[code] += 1
            return
        q = tr.get(code)
        if q is not None:
            c = v[:1]
            q.append((st['t'], v[1:] if c in b'bB' else c.lower() + v[1:] if c in b'rRsS' else c.translate(VHDL)))
    def slow(line):
        toks, i, val, com = line.split(), 0, None, False
        while True:
            if i == len(toks):
                if val is None and not com:
                    return
                line = next(lines, None)
                if line is None:
                    return
                toks, i = line.split(), 0
                continue
            tk = toks[i]
            i += 1
            if com:
                com = tk != b'$end'
            elif val is not None:   # the id code of a vector, a real, a string
                put(tk, val)
                val = None
            else:
                c = tk[:1]
                if c == b'#':
                    at(tk[1:])
                elif c == b'$':
                    com = tk not in DUMP_KW   # $comment and the like: to their $end
                elif c in b'bBrRsS':
                    val = tk
                elif c in SCALAR:
                    j = _glued(tk, widths) if cnt is None else 0
                    if j:
                        put(tk[j:], b'b' + tk[:j])
                    else:
                        put(tk[1:], c)
    if first:
        slow(first)
    if not fast:
        for l in lines:
            slow(l)
    elif cnt is not None:
        for l in lines:
            c = l[:1]
            if c in b'01xzXZ':
                k = l[1:].rstrip()
                if prev.get(k) != c:
                    prev[k] = c
                    cnt[k] += 1
            elif c == b'#':
                s = l.rstrip()
                if b' ' in s or b'\t' in s:
                    slow(l)
                else:
                    at(s[1:])
            elif c in b'bBrRsS':
                v, _, k = l.partition(b' ')
                k = k.rstrip()
                if k and b'\t' not in v:
                    if c in b'bB':
                        v = _vkey(v)
                    if prev.get(k) != v:
                        prev[k] = v
                        cnt[k] += 1
                else:   # b0101\t" or its code on the next line
                    slow(l)
            elif c != b'$' or l.strip() not in DUMP_KW:
                slow(l)
        if any(b' ' in k or b'\t' in k for k in cnt):
            return None
    else:
        t = st['t']
        for l in lines:
            c = l[:1]
            if c in b'01xzXZ':
                code = l[1:].rstrip()
                q = tr.get(code)
                if q is not None:
                    q.append((t, c))
                elif b' ' in code or b'\t' in code:
                    slow(l)
                    t = st['t']
                elif code not in widths:   # a vector glued to its code (_glued)
                    j = _glued(c + code, widths)
                    q = tr.get(code[j - 1:]) if j else None
                    if q is not None:
                        q.append((t, (c + code)[:j]))
            elif c == b'#':
                s = l.rstrip()
                if b' ' in s or b'\t' in s:
                    slow(l)
                else:
                    at(s[1:])
                t = st['t']
            elif c in b'bBrRsS':
                v, _, code = l[1:].partition(b' ')
                code = code.rstrip()
                if not code or b' ' in code or b'\t' in code or b'\t' in v:
                    slow(l)
                    t = st['t']
                else:
                    q = tr.get(code)
                    if q is not None:
                        q.append((t, v if c in b'bB' else c.lower() + v))
            elif c != b'$' or l.strip() not in DUMP_KW:
                slow(l)
                t = st['t']
    return st['first'], (st['t'] if st['first'] is not None else None)


def scan(path: str, body: bool = True) -> Dict[str, dict]:
    """{path or alias: {order, changes, enum, width, kind}} of every variable ({} when the dump cannot be read as text)."""
    d = read(path, 'count' if body else None)
    if d is None:
        return {}
    info = {p: {'order': v.order, 'changes': d.changes.get(p) if body else None, 'enum': v.enum, 'width': v.width, 'kind': v.kind} for p, v in d.vars.items()}
    for a, p in d.alias.items():
        info.setdefault(a, info[p])
    return info


# ---------------- the hierarchy as an agent or a script asks for it (wavemcp.py wave_scopes / wave_signals, --scopes / --signals) ----------------
SCOPE_SORTS = ('decl', 'name', 'signals', 'own', 'changes')
SIGNAL_SORTS = ('decl', 'name', 'width', 'kind', 'changes', 'activity')
DESC_FIRST = {'signals', 'own', 'changes', 'width', 'activity'}   # the sorts that list the largest first unless "desc" says otherwise
SCOPE_KINDS = ('module', 'interface', 'struct', 'union', 'task', 'function', 'begin', 'fork', 'generate', 'package', 'program', 'class')
VAR_KINDS = ('wire', 'reg', 'logic', 'bit', 'integer', 'int', 'shortint', 'longint', 'byte', 'time', 'real', 'realtime', 'shortreal',
             'string', 'parameter', 'event', 'enum', 'port', 'supply0', 'supply1', 'tri', 'triand', 'trior', 'trireg', 'tri0', 'tri1',
             'wand', 'wor', 'sparray', 'real_parameter')
PLAIN = ('wire', 'reg', 'logic')   # the kinds wave_signals' "extra" leaves unsaid; sort "kind" lists them first


def natural(s):
    """A sort key that reads the numbers in a name (d2 before d10), any case first, then the name as it is."""
    return [int(x) if x.isdigit() else x.lower() for x in re.split(r'(\d+)', s)], s


def check_scope(d, scope):
    """A scope as a tool gets it -> its Scope (None: none given). One dot at its end is dropped; the case is the dump's. A
    scope the dump has not got is a WaveError that says what is near it (review 2026-12-01 B-24, B-26, B-34): the path being a
    signal's, the same path in another case, the scopes of the same parent that start alike, the scopes most like it
    (difflib), else the scopes under the nearest one that exists (the top scopes)."""
    if scope is None or scope == '':
        return None
    s = str(scope)
    s = s[:-1] if s.endswith('.') else s
    hit = d.scope(s)
    if hit:
        return hit
    raise WaveError(f'no scope {s} in the dump' + scope_hint(d, s))


def scope_hint(d, s):
    """What check_scope says of a scope the dump has not got (see there)."""
    tree = d.tree()
    p = d.find(s)
    if p:
        up = '.'.join(d.vars[p].scope)
        return f': {s} is a signal' + (f' of the scope {up}' if up else ' above every scope')
    show = lambda xs: ', '.join(xs[:6]) + (f' … (+{len(xs) - 6})' if len(xs) > 6 else '')
    case = [x.path for x in tree if x.path.lower() == s.lower()]
    if case:
        return f' (in its case: {show(case)})'
    parent = max((x for x in tree if s.startswith(x.path + '.')), key=lambda x: len(x.path), default=None)
    up = parent.path if parent else None
    rest = (s[len(up) + 1:] if up else s).split('.')[0].lower()
    kids = [x for x in tree if x.parent == up]
    for k in range(len(rest), 0, -1):   # the children of its parent that start as it does, the longest start that any has (2 at least)
        alike = [x.path for x in kids if x.parts[-1].lower().startswith(rest[:k])]
        if alike and (k >= 2 or k == len(rest)):
            return f' (near it: {show(alike)})'
    near = difflib.get_close_matches(s, [x.path for x in tree], 6, 0.6)
    if near:
        return f' (near it: {show(near)})'
    if kids:
        return (f' (the scopes of {up}: ' if up else ' (the top scopes: ') + show([x.path for x in kids]) + ')'
    return ' (it has no scopes)' if not tree else ''


def matcher(pattern):
    """A pattern of wave_signals / wave_scopes -> a test of the texts of one thing (its path, the path under the scope, its
    name, other spellings): with * or ? a glob of the whole text, else a substring; any case; an array element by either
    spelling (glued); never a regular expression. None: no pattern."""
    pat = (pattern or '').strip()
    if not pat:
        return None
    gp = glued(pat)
    if '*' in pat or '?' in pat:
        rx = re.compile(''.join('.*' if c == '*' else '.' if c == '?' else re.escape(c) for c in gp), re.I | re.S)
        return lambda texts: any(rx.fullmatch(glued(t)) for t in texts)
    low = gp.lower()
    return lambda texts: any(low in glued(t).lower() for t in texts)


def check_choice(what, v, allowed):
    """A value of a few: it, else a WaveError that names them."""
    if v not in allowed:
        raise WaveError(f'"{what}": {" | ".join(allowed)}; not {str(v)[:40]!r}')
    return v


def kinds_arg(v, known, have, what='kind'):
    """"kind" as given (a text or a list) -> a set of them (None: none); a kind neither known nor in the dump is an error that
    says the dump's."""
    if v is None or v == '' or v == []:
        return None
    ks = [str(k).lower() for k in (v if isinstance(v, list) else [v])]
    bad = [k for k in ks if k not in known and k not in have and not k.startswith('vhdl_')]
    if bad:
        raise WaveError(f'"{what}": no kind {", ".join(bad)} (this dump has: {", ".join(sorted(have)) or "none"})')
    return set(ks)


def width_test(v):
    """"width" as given -> a test of a width (None: none): 8, "8", ">1", ">=32", "<8", "<=8", "8..16"."""
    if v is None or v == '':
        return None
    bad = WaveError(f'"width": a number, or a text "8", ">1", ">=32", "<8", "<=16", "8..16"; not {str(v)[:40]!r}')
    if isinstance(v, bool):
        raise bad
    if isinstance(v, (int, float)):
        return lambda w: w == v
    t = str(v).replace(' ', '')
    m = re.fullmatch(r'(\d+)\.\.(\d+)', t)
    if m:
        lo, hi = sorted((int(m.group(1)), int(m.group(2))))
        return lambda w: lo <= w <= hi
    m = re.fullmatch(r'(>=|<=|>|<|==|=)?(\d+)', t)
    if not m:
        raise bad
    n, op = int(m.group(2)), m.group(1) or '='
    return {'>=': lambda w: w >= n, '<=': lambda w: w <= n, '>': lambda w: w > n, '<': lambda w: w < n}.get(op, lambda w: w == n)


def nets(d):
    """{path: the first declared path of its net} of the paths that share their id codes with an earlier one (aliases)."""
    got = getattr(d, '_nets', None)
    if got and got[0] == len(d.vars):
        return got[1]
    first, out = {}, {}
    for p, v in d.vars.items():
        k = tuple(v.members)
        if k in first:
            out[p] = first[k]
        else:
            first[k] = p
    d._nets = (len(d.vars), out)
    return out


def bits_of(d):
    """{vector path: [the spellings of its bits]} of the vectors declared bit by bit (g[0] g[1], b [0] b [1]): a pattern
    of a bit finds its vector (review 2026-12-01 B-36)."""
    got = getattr(d, '_bits', None)
    if got and got[0] == len(d.alias):
        return got[1]
    out = {}
    for k, p in d.alias.items():
        if re.search(r'\[\d+\]\Z', k) and len(d.vars[p].members) > 1:
            out.setdefault(p, []).append(k)
    d._bits = (len(d.alias), out)
    return out


def scope_rows(d, sc=None, depth=1, pattern=None, kind=None, sort='decl', desc=None, empty=True):
    """The scopes under sc (a Scope, None: the top) -> [(path under sc, Scope)], depth levels down (None: every level),
    of a pattern (its path, the path under sc or its name), of a kind, with no signal too (empty), in an order:
    decl (declaration), name (natural), signals (all), own, changes (of all, a path's count each)."""
    check_choice('sort', sort, SCOPE_SORTS)
    if depth is not None and (isinstance(depth, bool) or not isinstance(depth, int) or depth < 1):
        raise WaveError('"depth": 1 or more (1: the children)')
    kinds = kinds_arg(kind, SCOPE_KINDS + ('array',), {x.kind for x in d.tree()})
    base, parts = (len(sc.parts), sc.parts) if sc else (0, ())
    hit = matcher(pattern)
    out = []
    for x in d.tree():
        n = len(x.parts) - base
        if n < 1 or x.parts[:base] != parts or (depth is not None and n > depth):
            continue
        rel = x.path[len(sc.path) + 1:] if sc else x.path
        if kinds and x.kind not in kinds or not empty and not x.all or hit and not hit((x.path, rel, x.parts[-1])):
            continue
        out.append((rel, x))
    key = {'decl': None, 'name': lambda r: natural(r[0]), 'signals': lambda r: r[1].all, 'own': lambda r: r[1].own,
           'changes': lambda r: r[1].changes}[sort]
    if key:
        out.sort(key=key, reverse=sort in DESC_FIRST if desc is None else bool(desc))   # (stable: the dump's order among equals)
    elif desc:
        out.reverse()
    return out


def select_signals(d, sc=None, own=False, depth=None, pattern=None, width=None, kind=None, aliases='all'):
    """The variables under sc (a Scope, None: the dump) -> their paths in declaration order: own (its own only), depth
    (levels of scopes under sc, counted by the dump's own $scope chain: an array's element and an escaped name with a dot
    are at their scope's level), a pattern (matcher(): the path, the path under sc, the name, a bit of a vector declared bit
    by bit), a width (width_test()), a kind (the $var type, "enum": one with labels), aliases "first" (a net once)."""
    if depth is not None and (isinstance(depth, bool) or not isinstance(depth, int) or depth < 1):
        raise WaveError('"depth": 1 or more (1: the scope\'s own signals, as "own")')
    check_choice('aliases', aliases, ('all', 'first', 'mark'))
    kinds = kinds_arg(kind, VAR_KINDS, {v.kind for v in d.vars.values()} | {'enum'})
    wt, hit = width_test(width), matcher(pattern)
    base = len(sc.parts) if sc else 0
    lim = 1 if own else depth
    bits = bits_of(d) if hit else {}
    seen, out = set(), []
    arr = sc is not None and sc.kind == 'array'   # an array's elements: all its own
    for p in d.under(sc):
        v = d.vars[p]
        if not arr and lim is not None and len(v.scope) - base >= lim:
            continue
        if wt and not wt(v.width) or kinds and not (v.kind in kinds or 'enum' in kinds and v.enum):
            continue
        if hit:
            rel = p[len(sc.path) + 1:] if sc else p
            if not hit((p, rel, glued(p).rsplit('.', 1)[-1], *bits.get(p, ()))):
                continue
        if aliases == 'first':
            k = tuple(v.members)
            if k in seen:
                continue
            seen.add(k)
        out.append(p)
    return out


def extra(d, p, mark=False):
    """wave_signals' "extra" of a variable: enum:N (its labels), its kind when not wire / reg / logic, =<the first path of its
    net> (mark: one net under several paths)."""
    v = d.vars[p]
    first = nets(d).get(p) if mark else None
    return ' '.join(([f'enum:{len(v.enum)}'] if v.enum else []) + ([v.kind] if v.kind not in PLAIN else []) + ([f'={first}'] if first else []))


def signal_rows(d, paths, sc=None, sort='decl', desc=None, counts=None, mark=False):
    """select_signals()'s paths -> [[path under sc, width, changes, extra]] in an order: decl, name (natural, of the path under
    sc), width, kind (wire reg logic first, then by name), changes (of the whole dump), activity (counts: of a window; none:
    the whole dump's). counts: the "changes" column (default the whole dump's)."""
    check_choice('sort', sort, SIGNAL_SORTS)
    counts = counts if counts is not None else d.changes
    rows = [(p, p[len(sc.path) + 1:] if sc else p) for p in paths]
    key = {'decl': None, 'name': lambda r: natural(r[1]), 'width': lambda r: d.vars[r[0]].width,
           'kind': lambda r: (d.vars[r[0]].kind not in PLAIN, '' if d.vars[r[0]].kind in PLAIN else d.vars[r[0]].kind),
           'changes': lambda r: d.changes.get(r[0]) or 0,
           'activity': lambda r: counts.get(r[0]) or 0}[sort]
    if key:
        rows.sort(key=key, reverse=sort in DESC_FIRST if desc is None else bool(desc))   # (stable: the dump's order among equals)
    elif desc:
        rows.reverse()
    return [[rel, d.vars[p].width, counts.get(p) or 0, extra(d, p, mark)] for p, rel in rows]


def scope_head(d, sc):
    """The counts of a scope (None: the whole dump) an answer opens with: own, all, scopes (its children), changes, events."""
    if sc:
        return {'own': sc.own, 'all': sc.all, 'scopes': sc.scopes, 'changes': sc.changes, 'events': sc.events}
    tree = d.tree()
    sig = [p for p, v in d.vars.items() if v.kind != 'event']
    return {'own': d._tree[3], 'all': len(sig), 'scopes': sum(1 for x in tree if x.parent is None),
            'changes': sum(d.changes.get(p) or 0 for p in sig), 'events': len(d.vars) - len(sig)}


def stats(d, top=20):
    """A dump read with its counts (read(path, 'count')) -> {signals, changing, dead: [paths], busiest: [{path, changes, rate}]}: the signals that
    change and the ones that never do after their first value (a constant, a tie-off, a net nothing drives), the busiest by their
    changes (rate: changes per µs of the dump)."""
    span = max((d.t_end or 0) - (d.t_start or 0), 0)   # ps already (review 2026-12-01 B-30: times the timescale again)
    ch = {p: d.changes.get(p) or 0 for p, v in d.vars.items() if v.kind != 'event'}
    busy = sorted(((p, n) for p, n in ch.items() if n), key=lambda x: (-x[1], x[0]))
    return {'signals': len(ch), 'changing': len(busy), 'dead': sorted(p for p, n in ch.items() if not n),
            'busiest': [{'path': p, 'changes': n, 'rate': round(n / (span / 1e6), 3) if span else None} for p, n in busy[:top]]}


def table(head, columns, rows):
    """--scopes / --signals as text: the counts, then the rows in columns."""
    out = ['  '.join(f'{k} {v}' for k, v in head.items() if v is not None)]
    w = [max([len(str(c))] + [len(str(r[i])) for r in rows]) for i, c in enumerate(columns)]
    for r in [columns] + rows:
        out.append('  '.join(str(x).ljust(w[i]) if i == 0 or not isinstance(x, int) else str(x).rjust(w[i]) for i, x in enumerate(r)).rstrip())
    return '\n'.join(out)


def main():
    import argparse, json
    ap = argparse.ArgumentParser(
        description='dumpscan.py: a dump\'s statistics (the signals that change, the busiest, the ones that never change); with --scopes '
                    'the scopes under a scope, with --signals the signals of one (the rows of the MCP tools wave_scopes and wave_signals, '
                    'for a script with no MCP)',
        epilog='--scopes: path (under SCOPE), kind, own (its own signals), all (with the scopes under), scopes (its child scopes), changes '
               '(of all). --signals: path (under SCOPE), width, changes (of the whole dump), extra (enum:N, a kind other than wire reg logic, '
               '=<first path> with --aliases mark). A pattern: a substring, or a glob with * ? of the path, the path under SCOPE or the '
               'name, any case. The hierarchy is the dump\'s own $scope nesting (an escaped scope one name, an empty scope listed).')
    ap.add_argument('dump', help='a VCD or FST')
    ap.add_argument('--stats', action='store_true', help='the statistics: the one thing it prints, with or without it (kept for scripts that say it)')
    ap.add_argument('--top', type=int, default=20, help='the busiest signals listed (default 20); the ones that never change are listed whole')
    ap.add_argument('--json', action='store_true', help='as JSON')
    ap.add_argument('--scopes', nargs='?', const='', metavar='SCOPE', help='the scopes under SCOPE (none: the top ones)')
    ap.add_argument('--signals', nargs='?', const='', metavar='SCOPE', help='the signals under SCOPE (none: the whole dump)')
    ap.add_argument('--depth', type=int, help='levels under SCOPE (--scopes: default 1, every level with --pattern; --signals: default every level)')
    ap.add_argument('--own', action='store_true', help='--signals: the scope\'s own signals only')
    ap.add_argument('--pattern', help='a substring, or a glob with * ?, any case')
    ap.add_argument('--kind', action='append', help='of this kind only (again: another): a scope\'s (module struct interface …) or a '
                    'signal\'s (wire reg integer real … enum)')
    ap.add_argument('--width', help='--signals: 8, ">1", ">=32", "8..16"')
    ap.add_argument('--aliases', choices=('all', 'first', 'mark'), default='all', help='--signals: one net under several paths: each '
                    '(default), the first only, each marked =<first path>')
    ap.add_argument('--sort', help=f'--scopes: {" ".join(SCOPE_SORTS)}; --signals: {" ".join(SIGNAL_SORTS[:-1])} (default decl, the '
                    'dump\'s order; signals, own, width, changes: the largest first)')
    ap.add_argument('--desc', action='store_const', const=True, help='the order reversed from the smallest first')
    ap.add_argument('--asc', dest='desc', action='store_const', const=False, help='the smallest first')
    ap.add_argument('--no-empty', action='store_true', help='--scopes: not the ones with no signal')
    a = ap.parse_args()
    d = read(a.dump, 'count')
    if d is None:
        raise WaveError(f'cannot read {a.dump}: an FST is read through fst2vcd (GTKWave) or the sva CLI, and neither is there')
    if a.scopes is not None or a.signals is not None:
        if a.scopes is not None and a.signals is not None:
            raise WaveError('--scopes or --signals, not both')
        sc = check_scope(d, a.scopes if a.scopes is not None else a.signals)
        h = scope_head(d, sc)
        head = {'scope': sc.path if sc else None, 'kind': sc.kind if sc else None, 'own': h['own'], 'all': h['all'], 'scopes': h['scopes']}
        if a.scopes is not None:
            got = scope_rows(d, sc, a.depth if a.depth is not None else None if a.pattern else 1, a.pattern, a.kind, a.sort or 'decl', a.desc,
                             not a.no_empty)
            cols, rows = ['path', 'kind', 'own', 'all', 'scopes', 'changes'], [[rel, x.kind, x.own, x.all, x.scopes, x.changes] for rel, x in got]
        else:
            if (a.sort or 'decl') == 'activity':
                raise WaveError('--sort activity is the MCP\'s (changes in a window): here "changes" (of the whole dump)')
            paths = select_signals(d, sc, a.own, a.depth, a.pattern, a.width, a.kind, a.aliases)
            cols, rows = ['path', 'width', 'changes', 'extra'], signal_rows(d, paths, sc, a.sort or 'decl', a.desc, None, a.aliases == 'mark')
        head['total'] = len(rows)
        print(json.dumps({**head, 'columns': cols, 'rows': rows}, indent=1, ensure_ascii=False) if a.json else table(head, cols, rows))
        return 0
    s = stats(d, a.top)
    if a.json:
        print(json.dumps(s, indent=1))
        return 0
    print(f'{a.dump}: {s["signals"]} signals, {s["changing"]} change, {len(s["dead"])} never change')
    for b in s['busiest']:
        print(f'  {b["changes"]:>10}  {b["path"]}' + (f'  ({b["rate"]:g} per µs)' if b['rate'] else ''))
    if s['dead']:
        print('  never change: ' + ', '.join(s['dead'][:20]) + (f' … (+{len(s["dead"]) - 20})' if len(s['dead']) > 20 else ''))
    return 0


if __name__ == '__main__':
    from common import run_main
    sys.exit(run_main(main, 'dumpscan'))
