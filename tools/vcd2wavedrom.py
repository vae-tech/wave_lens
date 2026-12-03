#!/usr/bin/env python3
"""vcd2wavedrom.py — convert a window of a VCD/FST dump into WaveDrom JSON: the built-in reader (one pass over the dump
as VCD text; an FST through GTKWave's fst2vcd, else the sva CLI's `sva vcd`).
Enum labels (FSM states) come from the config ("enum", per-signal "enum") or from the dump's own enum tables (FST).

Modes
  --clock CLK   one WaveDrom cycle per period of CLK. Values are sampled at each rising edge of CLK (the value
                after the edge, i.e. what holds during the cycle). Output is plain WaveDrom (wave strings + data) plus the "time"
                extension, so it renders in stock WaveDrom too.
  --exact       exact transitions per signal in the "tv" extension (every change), which
                wavelens.js draws at their real timestamps. A wave string quantised to a --cycle grid is added
                as a fallback for stock WaveDrom.

Config file (--config cfg.json): every option can be a key (dashes or underscores), command-line options win.
  "signals" list or comma string, or a catalog {full.path: {per-signal settings}} (what mkconfig.py writes),
  "enum" {sig: {"0": "IDLE"}}, "group" {name: [sigs]}, "hierarchy" true (nest signals in groups by scope), "also" [names or patterns: more rows, none in the dump: lint],
  "gap" ["A:B"], "marker" ["EXPR=label", {"on": EVENT, "label", "color"}], "bookmarks" [{"n": 1, "t": 85120000, "signal": "tb.x", "text": "…"}]
  (or "at": EVENT instead of "t": the time found in the dump; EVENT is "posedge X", {"signal", "value" | "edge"}, {"expr",
  "clock"}, {"assert", "result", "point"}, with "nth", "from", "to": tools/wavefind.py), "arrows" [{"from": 1, "to": 2}],
  "config" {...} (copied into the WaveJSON "config": theme, colors,
  style, radix, fold, rowHeight, sort, …), "views" {key: {...}} named variants of the top-level settings (pick one
  with --view; mkhtml.py builds them all). With a catalog, a view's "signals" list selects from it ("*" and "?"
  patterns match full paths). Relative "waves" paths are relative to the config file.
  "sva" ["checks.sv", …] SystemVerilog assertion files (parsed with the sva CLI, inlined for the page's assertions
  panel), "bind" [{"assert": "a_req_ack", "scope": "tb.dut"}] or ["a_req_ack@tb.dut"] (evaluated over the dump with
  sva eval; the page opens with them bound): the WaveJSON extension "sva" (tools/svabuild.py, docs/USAGE.md "Assertions").
  "exprs" ["PSEL && !PREADY", "@(posedge PCLK) $rose(req)", {"expr": "…", "scope": "tb.dut", "label", "color", "on", "row",
  "mark", "gap", "measure", "count"}] expressions of the signals, on the page's list of expressions: marked on the waves, each a row
  "ƒ expressions" unless "row": false (valued in the page: names from the scope up, or full paths); "measure" "next" (arrows from
  match to match) or "each" (over each match), "count" "clk", "clk:fall" or {"signal", "edge"} (the edges of a signal in each arrow).
  Clock-sampled buses get "width" and, when their labels do not read back as values (bin signed oct ascii, x digits),
  "raw": the hex value of each label (the page's assertions sample them); "'b" and the bits when hex would lose some.
  Per-signal settings: show (false: left out), alias (displayed name), radix (auto hex dec signed bin oct ascii),
  color (trace / outline / name), fill (bus fill), style (auto wavedrom questa square), enum {"0": "IDLE"}, enumColors
  {"IDLE": "#ffe066"}, analog true / rows (a bus as a step plot, that many rows high), height (the row's px); radix also
  float, q8, sq15; width and changes are information only. A real (also realtime, shortreal, real_parameter) or string
  variable of the dump is written with "kind": "real" / "string" and its values as texts (null: unknown); an event
  variable is not a signal to draw. A vector dumped in parts (bit by bit "err[0]" "err[1]", or ranges apart
  "data [7:0]" "data [15:8]" under several id codes) is one signal: its lowest declared index to its highest.

Warnings ("vcd2wavedrom: lint: <code>: <JSON path>: <text>", on stderr; mkhtml.py --lint / --strict, docs/USAGE.md "Lint"): a
bookmark outside the window or on no row of the view, a number twice, an arrow to no bookmark, a marker that matches
nothing, a binding to no assertion, an svaShow name of none, two circles that overlap, unknown keys, hex enum fills.
--lint-json FILE: the same as JSON, the fields mkhtml.py --lint-json gives (code, where, message, signal / name, rows) but "view":
one view a run; "where" starts with views.<name>. only with --view.

Examples
  python3 -I tools/vcd2wavedrom.py --waves dump.vcd --scope tb --clock clk --from 0ns --to 400ns \
      --signals clk,state,data=DATA --enum state=0:IDLE,1:RUN --gap 200ns:300ns --out cyc.json
  python3 -I tools/vcd2wavedrom.py --waves dump.vcd --scope tb --exact --from 0ns --to 2us \
      --signals clk,txd,state --group tx=state,txd --marker 'posedge done=done' --out exact.json
  python3 -I tools/vcd2wavedrom.py --config dump.config.json --view exact --out exact.json
"""
import argparse, bisect, collections, decimal, functools, json, math, os, re, statistics, struct, sys

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))   # -I drops the script dir from sys.path
import dumpscan, svabuild, wavefind, wavejson  # noqa: E402
from common import WaveError, add_sva_bin_arg, check_config, depth, glob_re, parse_time, pick, run_main  # noqa: E402

INT_KINDS = {'integer', 'int', 'shortint', 'longint', 'byte'}   # $var types read as signed decimal without an enum (wavelens/src/vcd.js VCD_INT)
X_TEXT = object()   # an unknown value of a "kind" real / string signal in a clock-sampled row (None there is a "|" gap)


def to_ps(s):
    t = parse_time(str(s), None)
    if t is None or t < 0:
        raise WaveError(f'vcd2wavedrom: bad time "{s}" (need a unit, e.g. 250ns)')
    return t


class NoSignal(WaveError):
    """A name that is no signal of the dump (Builtin.find)."""


class Builtin:
    """The built-in reader: one pass over the dump as VCD text (an FST through fst2vcd or sva vcd), keeping only the requested
    signals; the window, clock sampling and markers are then computed in memory."""
    EVENT = wavefind.EVENT
    keys = frozenset()   # the streams prepare() reads for: their raw changes go once made (none: a reader that keeps them)

    def __init__(self, waves, scope):
        self.waves, self.scope = waves, scope
        self.decl = dumpscan.read(waves, None)
        self.tool = 'wavelens reader' + ('' if waves.lower().endswith('.vcd') else f' ({dumpscan.fst_tool()})')
        self.streams = {}

    def find(self, name, scope='', note=None):
        """A signal by the one rule of naming (common.pick): its path under scope or as it is, the end of a path (under
        scope), a longer path ending with one, a [msb:lsb] or [bit] select of one; of several at different levels the
        shallowest (note: told "name = path (+n deeper)") -> (path, select or None). None found: NoSignal."""
        name = str(name).strip()
        hits, deeper = pick(self.decl.vars, name, exact=self.decl.find, bit=lambda s: self.select(s, scope, note), scope=scope)
        if len(hits) == 1:
            if deeper and note:
                note(f'{name} = {hits[0]} (+{deeper} deeper)')
            return hits[0] if isinstance(hits[0], tuple) else (hits[0], None)
        if hits:
            hits = sorted(hits, key=lambda p: (depth(p), p))
            raise WaveError(f'"{name}" is ambiguous: {", ".join(hits[:8])}' + (f' (+{len(hits) - 8})' if len(hits) > 8 else '')
                            + ' — give more of its path or a scope')
        under = [p for p in self.decl.vars if not scope or p.startswith(scope.rstrip('.') + '.')]
        low = name.lower().split('.')[-1]
        leaf = lambda p: p.rsplit('.', 1)[-1].lower()
        near = sorted((p for p in under if low in leaf(p) or (len(leaf(p)) > 2 and leaf(p) in low)), key=len)[:6]
        raise NoSignal(f'no signal "{name}"' + (f' under {scope}' if scope else '') + (f'; similar: {", ".join(near)}' if near else ''))

    def select(self, name, scope, note=None):
        """The step "bit" of common.pick on a dump: name[msb:lsb] or name[bit] of a vector found by the rule -> (path, (msb,
        lsb)); None when it is no select of one; bits it has not got: an error."""
        m = re.fullmatch(r'(.+?)\[(\d+)(?::(\d+))?\]', name)
        if not m:
            return None
        try:
            path, sl = Builtin.find(self, m.group(1), scope, note)
        except WaveError:
            return None
        if sl:
            return None
        hi = int(m.group(2))
        lo = int(m.group(3)) if m.group(3) is not None else hi
        v = self.decl.vars[path]
        if v.kind in dumpscan.TEXT_KINDS:
            raise WaveError(f'"{name}": {path} is a {v.kind}, it has no bits to select')
        if lo > hi or hi >= v.width:
            raise WaveError(f'"{name}": {path} has bits [{v.width - 1}:0]')
        return path, (hi, lo)

    def resolve(self, p):
        """A signal of the options under the converter's --scope, by the rule of find -> (path, select or None)."""
        try:
            return Builtin.find(self, p, self.scope)
        except NoSignal:
            raise WaveError(f'vcd2wavedrom: no signal "{p}" in {os.path.basename(self.waves)}' + (f' (scope {self.scope})' if self.scope else '')) from None
        except WaveError as e:
            raise WaveError(f'vcd2wavedrom: {e}') from None

    def event_signal(self, expr):
        m = self.EVENT.fullmatch(expr)
        if not m:
            raise WaveError(f'vcd2wavedrom: a marker is "posedge X", "negedge X", "edge X" or "X" (any change), not "{expr}"')
        return m.group(1) or 'change', m.group(2)

    def prepare(self, paths, clock=None, events=()):
        self.res = [self.resolve(p) for p in paths]
        for p, (path, _) in zip(paths, self.res):
            if self.decl.vars[path].kind == 'event':
                raise WaveError(f'vcd2wavedrom: "{p}" is an event: it has no value to draw (leave it out)')
        extra = ([self.resolve(clock)] if clock else []) + [self.resolve(self.event_signal(e)[1]) for e in events]
        codes = {c for path, _ in self.res + extra for c, _ in self.decl.vars[path].members}
        self.d = dumpscan.read(self.waves, 'collect', codes)
        self.keys = {(path, sl) for path, sl in self.res} | {(path, None) for path, _ in extra} | set(extra)   # who reads each id code: its
        self.users = collections.Counter(c for path, _ in self.keys for c, _ in dict.fromkeys(self.decl.vars[path].members))   # changes go once all have
        self.t_start, self.t_end = self.d.t_start, self.d.t_end
        self.specs = [(path + (f'[{sl[0]}:{sl[1]}]' if sl else ''), sl[0] - sl[1] + 1 if sl else self.decl.vars[path].width) for path, sl in self.res]
        self.kinds = [dumpscan.TEXT_KINDS.get(self.decl.vars[path].kind) for path, _ in self.res]   # realtime … -> real
        self.ranges = [None if sl else self.decl.vars[path].rng for path, sl in self.res]   # [0:7], [8:1]: "range" in the JSON
        return self.specs

    def stream(self, path, sl=None):
        """[(t ps, normalised value)] over the whole dump, one entry per timestamp with a change."""
        key = (path, sl)
        if key not in self.streams:
            v, u, out = self.decl.vars[path], self.d.unit_ps, []
            w = v.width
            if all(b is None for _, b in v.members):   # one id code, or the same path under several: their changes merged
                ev = self.d.trans[v.members[0][0]] if len(v.members) == 1 else sorted((x for c, _ in v.members for x in self.d.trans[c]), key=lambda x: x[0])
                for t, raw in ev:
                    if u != 1:   # (1 ps: the reader's own time, not a new number per change)
                        t *= u
                    val = bits(raw, w, sl)
                    if out and out[-1][0] == t:
                        out[-1] = (t, val)
                    else:
                        out.append((t, val))
            else:   # a vector in parts (bit-blasted, or ranges declared apart): rebuild it bit by bit
                state = ['x'] * w   # state[0]: bit 0, the last digit
                ev = sorted(((t, part, raw) for code, part in v.members for t, raw in self.d.trans[code]), key=lambda e: e[0])
                for i, (t, (hi, lo), raw) in enumerate(ev):
                    n, step = abs(hi - lo) + 1, -1 if hi >= lo else 1
                    b = raw.decode(errors='replace').lower().translate(VHDL) or 'x'   # b01 for a 1-bit part: its last digit
                    for j, ch in enumerate(b.rjust(n, b[0] if b[0] in 'xz' else '0')[-n:]):
                        state[hi + j * step] = ch
                    if i + 1 == len(ev) or ev[i + 1][0] != t:
                        out.append((t * u, bits(''.join(reversed(state)).encode(), w, sl)))
            self.streams[key] = out
            for c, _ in dict.fromkeys(v.members) if key in self.keys else ():   # the raw changes once every stream of the code is made
                self.users[c] -= 1
                if self.users[c] <= 0:
                    self.d.trans[c] = []
        return self.streams[key]

    def _at(self, st, t):   # value at t (after the changes at t)
        i = bisect.bisect_right(st, (t, '\uffff')) - 1
        return st[i][1] if i >= 0 else None

    def base(self, t):   # an unknown value: x, or None for a real / string (its text could be "x")
        return [self._at(self.stream(*r), t) or (None if k else bits(b'x', w, None)) for r, (_, w), k in zip(self.res, self.specs, self.kinds)]

    def changes(self, t0, t1):
        out = []
        for r in self.res:
            st = self.stream(*r)
            out.append(st[bisect.bisect_left(st, (t0, '')):bisect.bisect_right(st, (t1, '\uffff'))])
        return out

    def edges(self, path, kind, t0, t1):
        return wavefind.edge_times(self.stream(path), kind, t0, t1)

    def sampled(self, clock, t0, t1):
        times = self.edges(self.resolve(clock)[0], 'posedge', t0, t1)
        return times, [[self._at(self.stream(*r), t) for t in times] for r in self.res]

    def preponed(self, times):   # the values just before each time (what an assertion samples at a clock edge)
        out = []
        for r in self.res:
            st = self.stream(*r)
            out.append([st[i][1] if i >= 0 else None for i in (bisect.bisect_left(st, (t, '')) - 1 for t in times)])
        return out

    def events(self, expr, t0, t1):
        kind, sig = self.event_signal(expr)
        path, sl = self.resolve(sig)
        w = sl[0] - sl[1] + 1 if sl else self.decl.vars[path].width
        if kind in ('posedge', 'negedge') and w > 1:   # (it matched nothing, as if the dump had none: review 2026-11-22 B-55)
            raise WaveError(f'vcd2wavedrom: "{expr}": {kind} of {path} ({w} bits): an edge is of a 1-bit signal ("{sig}": any change)')
        return self.edges(self.resolve(sig)[0], kind, t0, t1)


ESCAPED = re.compile(rb'\\(x[0-9a-fA-F]{1,2}|X[0-9a-fA-F]{1,2}|[0-7]{1,3}|.)', re.S)
ESC_CHAR = {b'a': b'\a', b'b': b'\b', b'f': b'\f', b'n': b'\n', b'r': b'\r', b't': b'\t', b'v': b'\v'}


def vcd_unescape(b):
    """A VCD string value's bytes with its escapes read (\\040 a space, \\n, \\x41, \\303\\251 é's bytes: sva vcd writes a text
    so, fst2vcd and simulators too): one rule with the page's (vcd.js vcdUnesc) and sva fst's (unescape), so a VCD and its FST
    give the same text (review 2026-11-22 B-06)."""
    if b'\\' not in b:
        return b
    def one(m):
        e = m.group(1)
        if e[:1] in b'xX' and len(e) > 1:
            return bytes([int(e[1:], 16)])
        if e.isdigit():
            return bytes([int(e, 8) & 255])
        return ESC_CHAR.get(e, e)
    return ESCAPED.sub(one, b)


VHDL = str.maketrans('uwhl-', 'xx10x')   # VHDL std_logic in a vector: U W - unknown, H L weak 1 / 0


@functools.lru_cache(maxsize=1 << 18)
def bits(raw, width, sl):
    """VCD value bytes (vector digits "10x1", a bit "1", "r1.5", "sHello") -> the normalised form of norm(); VCD
    left-extends with 0, or x / z. A real -> its number as wavelens.js prints it (gfmt, 15 digits), a string -> its text."""
    if raw[:1] == b'r':
        try:
            return gfmt(float(raw[1:].decode()), 15)
        except ValueError:
            return raw[1:].decode(errors='replace')
    if raw[:1] == b's':
        return vcd_unescape(raw[1:]).decode(errors='replace')
    b = raw.decode().lower().translate(VHDL)
    b = b.rjust(width, b[0] if b[0] in 'xz' else '0')[-width:]
    if sl:
        b, width = b[len(b) - 1 - sl[0]:len(b) - sl[1]], sl[0] - sl[1] + 1
    if width > 1 and not b.strip('01'):   # known bits (the most of a big dump): their hex at once, as norm() gives it
        return format(int(b, 2), 'x').rjust((width + 3) // 4, '0')
    return norm(f"{width}'b{b}", width)


def open_reader(a):
    if not os.path.isfile(a.waves):
        raise WaveError(f'vcd2wavedrom: no such dump: {a.waves}')
    if not dumpscan.available(a.waves):
        raise WaveError(f'vcd2wavedrom: cannot read {a.waves}: an FST is read through fst2vcd (GTKWave) or the sva CLI, and neither is there')
    return Builtin(a.waves, a.scope)


def hex_of(bits):
    """Binary digits -> lower-case hex, as GTKWave: a nibble all z is z, one with an x or a partial z is x."""
    bits = bits.rjust((len(bits) + 3) // 4 * 4, '0')
    out = ''
    for i in range(0, len(bits), 4):
        nib = bits[i:i + 4]
        out += 'z' if nib == 'zzzz' else 'x' if 'x' in nib or 'z' in nib else format(int(nib, 2), 'x')
    return out


def mixed(bits):
    """True when hex would lose bits: a nibble with an x or z that is not all x or all z ("10x1")."""
    bits = bits.rjust((len(bits) + 3) // 4 * 4, '0')
    return any(set(n) & {'x', 'z'} and n not in ('xxxx', 'zzzz') for n in (bits[i:i + 4] for i in range(0, len(bits), 4)))


@functools.lru_cache(maxsize=1 << 18)   # values repeat a lot (clocks, flags)
def norm(value, width):
    """Verilog literal ("8'ha5", "1'h1", "4'bxx01") -> '0'/'1'/'x'/'z' (1 bit), lower-case hex, or "'b" and the
    width's binary digits when a nibble mixes x / z with known bits ("4'b10x1" -> "'b10x1": hex would make it x)."""
    m = re.fullmatch(r"(\d+)'([hbdo])([0-9a-fA-FxXzZ_]+)", value)
    if not m:
        return value.lower()
    radix, digits = m.group(2), m.group(3).lower().replace('_', '')
    if radix == 'b':
        bits = digits.rjust(width, '0')
        if width == 1:
            return bits[-1]
        if set(bits) <= {'x'} or set(bits) <= {'z'}:   # all x / all z: one letter, as the page reads it
            return bits[0]
        return "'b" + bits[-width:] if mixed(bits) else hex_of(bits)
    if radix == 'd':
        digits = format(int(digits), 'x') if digits.isdigit() else digits
    if radix == 'o':
        digits = format(int(digits, 8), 'x') if digits.isdigit() else digits
    if width == 1:
        return digits[-1] if digits[-1] in '01xz' else '1'
    if set(digits) <= {'x'} or set(digits) <= {'z'}:
        return digits[0]
    return digits.rjust((width + 3) // 4, '0')


def jsfmt(f, spec):
    """format() of the exact binary value with JavaScript's ties (away from zero: toFixed, toExponential), not Python's."""
    with decimal.localcontext() as c:
        c.rounding = decimal.ROUND_HALF_UP
        return format(decimal.Decimal(f), spec)


def gfmt(f, p=7):
    """A float as wavelens.js gfmt (C's %.<p>g with a two-digit exponent)."""
    if f != f:
        return 'nan'
    if f in (float('inf'), float('-inf')):
        return '-inf' if f < 0 else 'inf'
    if f == 0:
        return '-0' if math.copysign(1, f) < 0 else '0'
    e = int(jsfmt(f, f'.{p - 1}e').lower().split('e')[1])   # the exponent of the text: the largest double rounds up to inf (B-09)
    trim = lambda s: s.rstrip('0').rstrip('.') if '.' in s else s
    if -4 <= e < p:   # C's %g: exponential below 1e-4
        return trim(jsfmt(f, f'.{max(0, p - 1 - e)}f'))
    m, x = jsfmt(f, f'.{p - 1}e').lower().split('e')
    return trim(m) + 'e' + ('-' if x[0] == '-' else '+') + x.lstrip('+-').rjust(2, '0')


def order_key(n, width, radix=None):
    """A bus value n (unsigned) as the number its radix reads, for min / max: signed and sq<F> two's complement, float its
    IEEE value (NaN: None, no order); the rest (and q<F>: one scale) the unsigned order."""
    r = {'unsigned': 'dec', 'sdec': 'signed'}.get(radix, radix)
    q = re.fullmatch(r'(s?)q(\d+)', r or '')
    if r == 'float' and width in (16, 32, 64):
        f = struct.unpack({16: '>e', 32: '>f', 64: '>d'}[width], n.to_bytes(width // 8, 'big'))[0]
        return None if f != f else f
    if (r == 'signed' or (q and q[1])) and width > 1 and n >= 1 << (width - 1):
        return n - (1 << width)
    return n


def label(v, width, enum=None, radix=None):
    """Bus label, the same radixes as wavelens.js: auto (<=6 bits dec, else hex) hex dec signed bin oct ascii float, fixed
    point q<F> / sq<F>."""
    if enum is not None and re.fullmatch('[0-9a-f]+', v) and int(v, 16) in enum:
        return enum[int(v, 16)]
    if v[:2] == "'b":   # known bits among x / z: binary digits in bin, else the hex of GTKWave (x for a mixed nibble)
        return v[2:] if radix == 'bin' else hex_of(v[2:])
    if re.search('[xz]', v):   # whole nibbles x / z: bin spells them out
        return ''.join(c * 4 if c in 'xz' else format(int(c, 16), '04b') for c in v)[-width:] if radix == 'bin' else v
    n, r = int(v, 16), {'unsigned': 'dec', 'sdec': 'signed'}.get(radix, radix)
    q = re.fullmatch(r'(s?)q(\d+)', r or '')
    if q:   # fixed point: the value / 2^F exactly, as wavelens.js (the F decimals of 1/2^F: the fraction times 5^F)
        if q[1] and width > 1 and n >= 1 << (width - 1):
            n -= 1 << width
        f, a = int(q[2]), abs(n)
        ip, fp = a >> f, a & ((1 << f) - 1)
        return ('-' if n < 0 else '') + str(ip) + ('.' + str(fp * 5 ** f).rjust(f, '0').rstrip('0') if fp else '')
    if r == 'float' and width in (16, 32, 64):
        return gfmt(struct.unpack({16: '>e', 32: '>f', 64: '>d'}[width], n.to_bytes(width // 8, 'big'))[0], {16: 4, 32: 7, 64: 15}[width])
    if r == 'dec':
        return str(n)
    if r == 'signed':
        return str(n - (1 << width) if width > 1 and n >= 1 << (width - 1) else n)
    if r == 'bin':
        return format(n, 'b').rjust(width, '0')
    if r == 'oct':
        return '0o' + format(n, 'o')
    if r == 'ascii':
        b = n.to_bytes(max(1, (width + 7) // 8), 'big').lstrip(b'\0') or b'\0'
        return '"' + ''.join(chr(c) if 32 <= c < 127 else '.' for c in b) + '"'
    if r == 'hex':
        return '0x' + v.upper()
    return str(n) if width <= 6 else '0x' + v.upper()


def wave_of(items, width, enum, clock=False, radix=None, kind=None):
    """items: per-cycle normalised values, or None for a '|' gap cell -> (wave, data, the hex value of each label).
    kind real / string: the values are texts, labelled as they are (X_TEXT: unknown)."""
    if clock:
        return ''.join('|' if v is None else ('p' if i == 0 else '.') for i, v in enumerate(items)), [], []
    out, data, raw, prev = [], [], [], object()
    for v in items:
        if v is None:
            out.append('|'); continue
        if v == prev:
            out.append('.'); continue
        prev = v
        if kind:
            out.append('x' if v is X_TEXT else '=')
            if v is not X_TEXT:
                data.append(v)
            continue
        if width == 1:
            out.append(v if v in ('0', '1', 'x', 'z') else 'x')
        elif set(v) == {'x'}:
            out.append('x')
        elif set(v) == {'z'}:
            out.append('z')
        else:
            n = int(v, 16) if re.fullmatch('[0-9a-f]+', v) else None
            out.append(str(3 + n % 7) if enum is not None and n is not None else '=')
            data.append(label(v, width, enum, radix))
            raw.append(v)
    return ''.join(out), data, raw


def decade(x):   # 10 to the power of x's decade, x a time of any size (a femtosecond dump's 0.1 ps: the text of %e rounds up, B-01)
    if not x > 0:
        return 1
    e = 10 ** math.floor(math.log10(x))
    while e > x:
        e /= 10
    while e * 10 <= x:
        e *= 10
    return e


def nice_ceil(x):
    e = decade(x)
    return next(m * e for m in (1, 2, 5, 10, 20) if m * e >= x * (1 - 1e-12))


def nice_floor(x):
    e = decade(x)
    return max(m * e for m in (1, 2, 5, 10) if m * e <= x * (1 + 1e-12))


# ---------------- options: command line + config file ----------------
LIST_KEYS = ('signals', 'also', 'gap', 'enum', 'group', 'marker', 'sva', 'bind', 'exprs')
SKIP_KEYS = ('views', 'page', 'config', 'description', 'comment', 'render', 'note', 'select', 'rules', 'typed', 'report', 'compare', 'state')   # not converter options
SIG_KEYS = ('show', 'alias', 'radix', 'color', 'fill', 'style', 'enum', 'width', 'changes', 'enumColors', 'analog', 'height', 'fields')   # catalog entry keys


def parser():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--config', dest='config_file', help='JSON settings file (options, WaveJSON "config", views)')
    ap.add_argument('--view', help='use the "views" entry KEY of the config file')
    ap.add_argument('--waves', help='VCD or FST file')
    ap.add_argument('--scope', help='scope for relative signal names (e.g. tb.u_dut)')
    ap.add_argument('--signals', action='append', help='comma-separated paths, each optionally path=alias')
    mode = ap.add_mutually_exclusive_group()
    mode.add_argument('--clock', help='sample on posedge of this signal: one WaveDrom cycle per clock period')
    mode.add_argument('--exact', action='store_true', default=None, help='exact transitions ("tv" extension)')
    ap.add_argument('--from', dest='t_from', help='window start, e.g. 120ns (default: dump start)')
    ap.add_argument('--to', dest='t_to', help='window end (default: dump end)')
    ap.add_argument('--cycle', help='grid for the quantised wave string in --exact mode (default: finest change spacing, at most ~2000 cells)')
    ap.add_argument('--gap', action='append', help='FROM:TO window collapsed into one "|" cell (--clock mode)')
    ap.add_argument('--auto-gap', help='IDLE[:KEEP] clock cycles: where no signal but a clock changes for IDLE cycles, all but KEEP (default 2) '
                    'after the last change and before the next one collapsed into one "|" cell (--clock mode)')
    ap.add_argument('--enum', action='append', help='sig=0:IDLE,1:RUN (sig = path or alias)')
    ap.add_argument('--group', action='append', help='name=sig1,sig2: nest these signals in a WaveDrom group')
    ap.add_argument('--hierarchy', action='store_true', default=None, help='nest signals in groups by their scope path (instead of --group)')
    ap.add_argument('--marker', action='append', help="'EVENT=label', EVENT is 'posedge X', 'negedge X', 'edge X' or 'X' (any change)")
    ap.add_argument('--title', help='head.text')
    ap.add_argument('--bookmarks', help='JSON list [{"n", "t", "signal", "text", "color", "lift", "top"}] (usually in the config file; the viewer\'s JSON button writes it)')
    ap.add_argument('--arrows', help='JSON list [{"from", "to", "shape", "head", "line", "color", "label"}] between bookmarks (label: {dt}, {cycles}, '
                    '{cycles:CLK} filled at the ends)')
    ap.add_argument('--also', action='append', help='more rows by name or pattern ("*fifo_full"); one the dump has not got is a lint warning, not an error')
    ap.add_argument('--spans', help='JSON list [{"from", "to", "label", "color", "signals"}]: coloured stretches of time; from / to a time, an event '
                    '(as a bookmark\'s "at") or {"bookmark": n}')
    ap.add_argument('--measures', help='JSON list [{"label", "from", "to", "min"?, "max"?, "signal"?, "color"?}]: times measured (a cocotb test\'s '
                    'wl.measure, tools/testmarks.py): a pair of markers each with the Δ between them, red out of min / max ("120ns", "3 cycles"); '
                    'from / to as a span\'s: a time, an event or {"bookmark": n}')
    ap.add_argument('--sva', action='append', help='SystemVerilog assertion file for the page (repeatable; one compilation unit, in order)')
    ap.add_argument('--bind', action='append', help='NAME@SCOPE: bind assertion NAME to instance SCOPE, evaluated over the dump (repeatable)')
    ap.add_argument('--expr', dest='exprs', action='append', help='an expression of the signals on the page\'s list, marked on the waves and drawn as a row (ƒ expressions; repeatable), e.g. "PSEL && !PREADY"')
    add_sva_bin_arg(ap)
    ap.add_argument('--hscale', type=float)
    ap.add_argument('--out', help='output file (default: stdout)')
    ap.add_argument('--lint-json', metavar='FILE', help='the lint warnings as JSON into FILE (- stdout, with --out only), as mkhtml.py '
                    '--lint-json writes them: {"count", "warnings": [{"code", "where", "message", and what it is about: "signal" / "name", '
                    '"rows" it may mean}]}; a failed conversion too, with "error": its message (exit 1). One view a run: no "view" (mkhtml.py '
                    'has it), "where" starts with views.<name>. only with --view')
    return ap


def load_config(path):
    """A JSON config file -> dict; a missing file, bad JSON or "views" not {name: {…}} is a WaveError (one line)."""
    try:
        with open(path, encoding='utf-8-sig') as f:   # (Windows Notepad's byte order mark: review 2026-11-22 B-55)
            cfg = json.load(f)
    except FileNotFoundError:
        raise WaveError(f'no such file: {path}') from None
    except json.JSONDecodeError as e:
        raise WaveError(f'{path}: {e}') from None
    except UnicodeDecodeError as e:
        raise WaveError(f'{path}: not UTF-8 text ({e.reason} at byte {e.start})') from None
    except OSError as e:   # a directory, not readable (B-92: a traceback)
        raise WaveError(f'{path}: {e.strerror or e}') from None
    if not isinstance(cfg, dict):
        raise WaveError(f'{path}: a JSON object {{…}} expected, not a {type(cfg).__name__}')
    views = cfg.get('views')
    if views is not None and not (isinstance(views, dict) and all(isinstance(v, dict) for v in views.values())):
        raise WaveError(f'{path}: "views" is {{"name": {{settings}}, …}}, one entry per view (not a {type(views).__name__})')
    return cfg


def view_config(cfg, view=None):
    """Top-level settings of a config file with one "views" entry laid over them ("config" and "enum" merge)."""
    top = {k: v for k, v in cfg.items() if k != 'views'}
    if view is None:
        return top
    views = cfg.get('views') or {}
    if view not in views:
        raise WaveError(f'vcd2wavedrom: no view "{view}" in the config (have: {", ".join(views) or "none"})')
    out = dict(top)
    if views[view].get('clock'):        # a view's mode replaces the top-level one
        out.pop('exact', None)
    if views[view].get('exact'):
        out.pop('clock', None)
    for k, v in views[view].items():
        if k == 'signals' and isinstance(out.get(k), dict) and isinstance(v, (list, str)):
            v = select(out[k], v)
        out[k] = {**out[k], **v} if k in ('config', 'enum') and isinstance(out.get(k), dict) and isinstance(v, dict) else v
    return out


def select(catalog, items):
    """A view's signal list against a catalog {path: settings}: "*"/"?" patterns match full paths (in catalog order),
    other entries ("path" or "path=alias") are taken as they are. -> {path: settings} with show forced on."""
    out = {}
    for it in [items] if isinstance(items, str) else items:
        for s in filter(None, (x.strip() for x in it.split(','))):
            path, _, alias = s.partition('=')
            if '*' in path or '?' in path:
                rx = glob_re(path)
                hits = [p for p in catalog if rx.match(p)]
                if not hits:
                    print(f'vcd2wavedrom: pattern "{path}" matches no signal', file=sys.stderr)
                out.update((p, {**catalog[p], 'show': True}) for p in hits)
            else:
                out[path] = {**catalog.get(path, {}), 'show': True, **({'alias': alias} if alias else {})}
    return out


def resolve(a, cfg, base='.'):
    """Fill options not given on the command line from a config dict; then check and default them."""
    cli_mode = a.clock is not None or a.exact
    check_config(cfg.get('config'), 'vcd2wavedrom: "config"')
    a.wave_config = dict(cfg.get('config') or {})
    for k, v in cfg.items():
        k = {'from': 't_from', 'to': 't_to'}.get(k, k.replace('-', '_'))
        if k in SKIP_KEYS or (k in ('clock', 'exact') and cli_mode):
            continue
        if not hasattr(a, k) or k in ('config_file', 'view', 'out'):
            raise WaveError(f'vcd2wavedrom: unknown config key "{k}"')
        if getattr(a, k) not in (None, []) or (k == 'sva' and v is False):
            continue                                   # the command line wins; "sva": false is mkhtml.py's
        if k in LIST_KEYS:
            v = [v] if isinstance(v, (str, dict)) else list(v)
        elif k == 'waves':
            v = os.path.join(base, os.path.expanduser(v))
        if k == 'sva':   # (path on disk, path as written); "sva": false is mkhtml.py's (no assertion engine)
            v = [(os.path.join(base, os.path.expanduser(x)), x) for x in v if isinstance(x, str)]
        setattr(a, k, v)
    for k in LIST_KEYS:
        setattr(a, k, getattr(a, k) or [])
    a.sva = [x if isinstance(x, tuple) else (x, x) for x in a.sva]
    c = cfg.get('compare')   # a second dump compared when the page is built (finish: sva diff)
    if c is not None and not (isinstance(c, dict) and isinstance(c.get('dump'), str) and c['dump']):
        raise WaveError('vcd2wavedrom: "compare" is {"dump": "b.vcd", "map"?: {a: b}, "offset"?, "segment"?, "align"?}')
    a.compare = dict(c, dump=os.path.join(base, os.path.expanduser(c['dump']))) if c else None
    if not a.waves or not a.signals:
        raise WaveError('vcd2wavedrom: need --waves and --signals (on the command line or in the config)')
    if bool(a.clock) == bool(a.exact):
        raise WaveError('vcd2wavedrom: need exactly one of --clock CLK / --exact')
    a.hscale = a.hscale or 1
    return a


def options(argv=None, cfg=None, base='.'):
    """argv (+ optional config dict) -> resolved options; also loads --config/--view from argv."""
    a = parser().parse_args(argv)
    if a.config_file:
        file_cfg = load_config(a.config_file)
        if a.view is None and file_cfg.get('views') and not (file_cfg.get('clock') or file_cfg.get('exact')):
            raise WaveError(f'vcd2wavedrom: pick a view with --view ({", ".join(file_cfg["views"])})')
        cfg, base = view_config(file_cfg, a.view), os.path.dirname(os.path.abspath(a.config_file))
    return resolve(a, cfg or {}, base)


def parse_enums(items):
    out = {}
    for e in items:
        pairs = e.items() if isinstance(e, dict) else [e.partition('=')[::2]]
        for sig, body in pairs:
            kv = body.items() if isinstance(body, dict) else (x.split(':', 1) for x in body.split(','))
            out[sig] = {int(str(k), 0) if not re.fullmatch(r'0\d+', str(k)) else int(k): str(v) for k, v in kv}
    return out


def parse_groups(items):  # -> [(name, [members])]
    out = []
    for g in items:
        if isinstance(g, dict):
            out += [(n, m.split(',') if isinstance(m, str) else list(m)) for n, m in g.items()]
        else:
            n, _, body = g.partition('=')
            out.append((n, body.split(',')))
    return out


def parse_markers(items):  # -> [(expr, an event object (wavefind) or {"t": ps}, label, colour or None)]
    out = []
    for mk in items:
        if isinstance(mk, dict):
            if ('on' in mk) == ('t' in mk) or ('t' in mk and bm_time(mk['t']) is None):
                raise WaveError(f'vcd2wavedrom: a marker {{"on": EVENT, "label"}} or {{"t": TIME, "label"}}, not {json.dumps(mk)[:80]}')
            if 't' in mk:   # at a time (testmarks: a phase of a test): outside the window none, without a word
                out.append(({'t': bm_time(mk['t'])}, mk.get('label', 'marker'), mk.get('color')))
                continue
            out.append((mk['on'], mk.get('label', mk['on'] if isinstance(mk['on'], str) else 'marker'), mk.get('color')))
        else:
            expr, _, lab = mk.rpartition('=')
            out.append((expr, lab, None) if expr else (lab, lab, None))
    return out


# ---------------- conversion ----------------
def leaf_name(a, path):
    """The name a signal is shown under: the path as given with --scope (and no hierarchy), else its last part."""
    return path if a.scope and not a.hierarchy else (svabuild.split_path(path) or [path])[-1]


ALSO_MAX = 32   # the rows one pattern of "also" adds


def also_rows(a, rd, specs, leaf):
    """"also": more rows, by name or pattern ("*fifo_full"): what a test asks for its own view. Unlike "signals", a name the dump has not got stops nothing, one
    test's slip is not the end of a page: lint says so."""
    a.also_missing, a.also_cut = [], []
    root = (a.scope + '.') if a.scope else ''
    rel = lambda p: p[len(root):] if root and p.startswith(root) else p
    seen = {rd.resolve(s['path'])[0] for s in specs}
    for p in getattr(a, 'also', None) or []:
        p = str(p).strip()
        if '*' in p:
            rx = glob_re(p)
            hits = [q for q in rd.decl.vars if q.startswith(root) and '$' not in q and (rx.fullmatch(q) or rx.fullmatch(rel(q)))]
            if len(hits) > ALSO_MAX:
                a.also_cut.append((p, len(hits)))
            found = [(q, rel(q)) for q in hits[:ALSO_MAX]]
        else:
            try:
                found = [(rd.resolve(p)[0], p)]
            except WaveError:
                found = []
        if not found:
            a.also_missing.append(p)
        for q, name in found:
            if q not in seen:
                seen.add(q)
                specs.append({'path': name, 'name': leaf(name), 'set': {}})


MAX_CONSTANTS = 4096


def constant_paths(a, rd):
    """The signals the config leaves out for never changing ("show": false, "changes": 0): their values go into the page
    (meta.constants) for what reads a thing's every signal — a bus port's PWRITE / we / ready tied off (review 2026-11-22
    B-78) — at most MAX_CONSTANTS, 64 bits or fewer."""
    out = []
    for chunk in (a.signals if isinstance(a.signals, list) else [a.signals]):
        for path, st in (chunk.items() if isinstance(chunk, dict) else ()):
            st = st or {}
            if st.get('show', True) is False and st.get('changes') == 0 and len(out) < MAX_CONSTANTS:
                try:
                    p = rd.resolve(path)[0]
                except WaveError:
                    continue
                v = rd.decl.vars.get(p)
                if v and v.kind not in dumpscan.TEXT_KINDS and v.kind != 'event' and v.width <= 64:
                    out.append(p)
    return out


def collect_specs(a, rd):
    """The signals of the options (a list, or a catalog {path: settings}) -> (specs, markers, t_from, t_to): each spec
    {path, name, set, abs, width, kind, base, enum, radix}, read through the reader rd."""
    # ---- signal list, widths (from the value literal, e.g. "7'h00", so nested scopes and bit selects work) ----
    specs = []
    chunks = a.signals if isinstance(a.signals, list) else [a.signals]
    leaf = lambda p: leaf_name(a, p)
    for chunk in chunks:
        if isinstance(chunk, dict):   # catalog {path: {show, alias, radix, color, fill, style, enum, …}}
            for path, st in chunk.items():
                st = st or {}
                bad = set(st) - set(SIG_KEYS)
                if bad:
                    raise WaveError(f'vcd2wavedrom: {path}: unknown signal setting(s) {", ".join(sorted(bad))} (have: {", ".join(SIG_KEYS)})')
                if st.get('show', True) is not False:
                    specs.append({'path': path, 'name': st.get('alias') or leaf(path), 'set': st})
            continue
        for s in filter(None, (x.strip() for x in chunk.split(','))):
            path, _, alias = s.partition('=')
            specs.append({'path': path, 'name': alias or leaf(path), 'set': {}})
    if not specs:
        raise WaveError('vcd2wavedrom: no signals to show (all "show": false?)')
    # a signal named twice (clk and tb.clk): one row, the first (the rows are keyed by the path: the second took the
    # first's changes and both were left empty, review 2026-11-21 B-03)
    seen, a.dup_rows = set(), []
    for sp in list(specs):
        k = repr(rd.resolve(sp['path']))
        if k in seen:
            specs.remove(sp)
            a.dup_rows.append(sp['path'])
            print(f'vcd2wavedrom: {sp["path"]} is a signal named before: one row', file=sys.stderr)
        seen.add(k)
    also_rows(a, rd, specs, leaf)
    paths = [s['path'] for s in specs]
    marks = parse_markers(a.marker)
    events = [e for e, *_ in marks if isinstance(e, str)] + [n for e, *_ in marks if not isinstance(e, str) for n in wavefind.signals_of(e)]
    events += [n for b in bookmark_list(a) if isinstance(b, dict) and b.get('at') is not None for n in wavefind.signals_of(b['at'])]
    events += [n for sp in span_list(a) if isinstance(sp, dict) for k in ('from', 'to', 'every') if isinstance(sp.get(k), (str, dict)) and not is_time(sp[k])
               for n in wavefind.signals_of(sp[k])]
    events += [n for m in measure_list(a) for k in ('from', 'to') if isinstance(m.get(k), (str, dict)) and not is_time(m[k])
               for n in wavefind.signals_of(m[k])]   # a measure's events on signals that are no row (review 2026-11-05 B-01)
    a.const_paths = constant_paths(a, rd)
    events += a.const_paths
    for s, (absp, w), k in zip(specs, rd.prepare(paths, a.clock, events), getattr(rd, 'kinds', None) or [None] * len(specs)):
        s['abs'], s['width'], s['kind'] = absp, w, k
    for s, r in zip(specs, getattr(rd, 'ranges', None) or [None] * len(specs)):
        s['range'] = r
    t_from = to_ps(a.t_from) if a.t_from else rd.t_start
    t_to = to_ps(a.t_to) if a.t_to else rd.t_end
    if t_from > t_to:
        raise WaveError(f'vcd2wavedrom: the window is reversed: from {fmt_t(t_from)} is after to {fmt_t(t_to)}')
    a.dump_end = rd.t_end
    for s, b in zip(specs, rd.base(t_from)):
        s['base'] = b
    enums = parse_enums(a.enum)
    for s in specs:
        e = s['set'].get('enum')
        s['enum'] = parse_enums([{s['path']: e}])[s['path']] if e else enums.get(s['name'], enums.get(s['path']))
        s['radix'] = s['set'].get('radix') or None
    if any(not s['enum'] or not s['radix'] for s in specs):
        decl = dumpscan.scan(a.waves, body=False)
        for s in specs:   # FSM states by name: enum tables of the dump (FST; VCD written by fst2vcd -e or sva vcd)
            d = decl.get(s['abs']) or {}
            if not s['enum'] and d.get('enum'):
                s['enum'] = d['enum']
            if not s['enum'] and not s['radix'] and d.get('kind') in INT_KINDS:   # an integer (Questa's int enum): signed decimal
                s['radix'] = s['int'] = 'signed'
    return specs, marks, t_from, t_to


def is_clock(s):
    """A clock by its name, as the page's isClkRow: a 1-bit *clk* / *clock*."""
    return s['width'] == 1 and re.search('clk|clock', s['name'], re.I) is not None


def auto_gaps(spec, times, cols):
    """--auto-gap IDLE[:KEEP] over the sampled columns: where none changes for IDLE cycles or more (between two changes,
    or a change and an end of the window), the cycles between them but the first one and KEEP after it and KEEP before
    the other, two at least -> [(from, to)] times of the --gap kind. The page's gaps (wavelens.js gapCuts) cut the same way."""
    m = re.fullmatch(r'\s*(\d+)\s*(?::\s*(\d+)\s*)?', str(spec))
    if not m or int(m.group(1)) < 1:
        raise WaveError(f'vcd2wavedrom: --auto-gap {spec}: IDLE[:KEEP] in clock cycles, IDLE 1 at least (16:2)')
    idle, keep, n = int(m.group(1)), int(m.group(2) or 2), len(times)
    pts = [0] + [i for i in range(1, n) if any(c[i] != c[i - 1] for c in cols)] + [n]
    return [(times[p + 1 + keep], times[q - keep - 1]) for p, q in zip(pts, pts[1:]) if q - p >= idle and q - p - 1 - 2 * keep >= 2]


def engine_value(v, width):
    """A normalised value (bits(): a bit, hex digits, "N'b…" / "'b…" with x / z) as the SVA engine's trace takes it."""
    if width == 1:
        return v
    if "'b" in v:
        return v.split("'b", 1)[1]
    return 'h' + v


def gap_of(g):
    """A --gap / "gap": FROM:TO, or a list of the two times -> (from, to) in ps."""
    p = g.split(':') if isinstance(g, str) else g
    if not isinstance(p, (list, tuple)) or len(p) != 2:
        raise WaveError(f'vcd2wavedrom: a gap is FROM:TO (two times, "100ns:300ns"), not {g!r}')
    lo, hi = to_ps(p[0]), to_ps(p[1])
    if lo > hi:
        raise WaveError(f'vcd2wavedrom: the gap {g!r} is reversed: from {fmt_t(lo)} is after to {fmt_t(hi)}')
    return lo, hi


def clock_mode(a, rd, specs, t_from, t_to):
    """--clock: one WaveDrom cell per period of the clock -> ({abs path: signal JSON}, {head, time})."""
    doc, sig_json = {}, {}
    times, cols = rd.sampled(a.clock, t_from, t_to)
    if len(times) < 2:
        raise WaveError('vcd2wavedrom: fewer than two clock edges in the window')
    cycle = statistics.median(b - a_ for a_, b in zip(times, times[1:]))
    gaps = [gap_of(g) for g in a.gap]
    clk_abs = next((s['abs'] for s in specs if s['path'] == a.clock or s['name'] == a.clock), None)
    if a.auto_gap:
        gaps += auto_gaps(a.auto_gap, times, [cols[j] for j, s in enumerate(specs) if s['abs'] != clk_abs and not is_clock(s)])
    cells, skip = [], []   # cells: row index or None ('|'); skip: [[cell index, cycles it stands for]]
    for i, t in enumerate(times):
        g = next((g for g in gaps if g[0] <= t <= g[1]), None)
        if g is None:
            cells.append(i)
        elif cells and cells[-1] is None and skip and skip[-1][2] is g:
            skip[-1][1] += 1
        else:
            cells.append(None); skip.append([len(cells) - 1, 1, g])
    vals = {s['abs']: cols[j] for j, s in enumerate(specs)}
    pre_cols = {}
    for s in specs:
        col = vals[s['abs']] if not s['kind'] else [X_TEXT if v is None else v for v in vals[s['abs']]]
        items = [None if c is None else col[c] for c in cells]
        wave, data, raw = wave_of(items, s['width'], s['enum'], clock=s['abs'] == clk_abs, radix=s['radix'], kind=s['kind'])
        j = {'name': s['name'], 'wave': wave}
        if data:
            j['data'] = data
        if s['width'] > 1:
            j['width'] = s['width']
        if s.get('range'):
            j['range'] = list(s['range'])
        # the values next to labels that do not read back (the page's assertions sample them): binary, signed,
        # octal and ascii labels, values with x / z digits
        # an enum's labels too: two codes of one label read back as the first (review 2026-11-22 B-37)
        if data and not s['kind'] and (s['enum'] or s['radix'] in ('bin', 'signed', 'sdec', 'oct', 'ascii', 'float') or re.fullmatch(r's?q\d+', s['radix'] or '')
                                       or any(re.search('[xz]', v) for v in raw)):
            j['raw'] = raw
        # the value an assertion samples at each edge (just before it) where it is not the cell before (a signal that
        # changes between the edges, a testbench's #1): "pre" [[cell, value], …] in the engine's form, which the page's
        # evaluation reads there (review 2026-11-22 B-33; the cell holds the value after the edge)
        if not s['kind'] and s['abs'] != clk_abs and hasattr(rd, 'preponed'):
            pc = pre_cols.setdefault(None, rd.preponed(times))[specs.index(s)]
            seen, prev = [], None
            for p, c in enumerate(cells):
                if c is None:
                    continue
                v = pc[c]
                if v is not None and v != prev:
                    seen.append([p, engine_value(v, s['width'])])
                prev = col[c]
            if seen:
                j['pre'] = seen
        sig_json[s['abs']] = j
    doc['head'] = {'text': a.title or f'{os.path.basename(a.waves)} @ posedge {a.clock}', 'tick': 0}
    doc['time'] = {'t0': times[0], 't1': times[0] + len(times) * cycle, 'cycle': cycle, 'unit': 'ps'}
    if skip:
        doc['time']['skip'] = [[k, n] for k, n, _ in skip]
    return sig_json, doc


def exact_mode(a, rd, specs, t_from, t_to):
    """--exact: the transitions of each signal ("tv") and a quantised wave string for stock WaveDrom -> ({abs path:
    signal JSON}, {head, time})."""
    doc, sig_json = {}, {}
    tv = {s['abs']: [(t_from, s['base'])] for s in specs}   # (t, value): the reader's own pairs, not copies (a big dump)
    for s, ch in zip(specs, rd.changes(t_from, t_to)):
        q = tv[s['abs']]
        for p in ch:
            t, val = p
            if q[-1][0] == t:          # same timestamp (e.g. the baseline): keep the last value
                q[-1] = p
                if len(q) > 1 and q[-2][1] == val:
                    q.pop()
            elif q[-1][1] != val:      # dumps may repeat a value (initial $dumpvars, glitches): drop it
                q.append(p)
    if a.cycle:
        cycle = to_ps(a.cycle)
    else:  # finest spacing between changes (so clocks don't alias), but at most ~2000 cells
        dts = [b[0] - a_[0] for q in tv.values() for a_, b in zip(q, q[1:]) if b[0] > a_[0]]
        cycle = max(nice_floor(min(dts)) if dts else t_to - t_from, nice_ceil((t_to - t_from) / 2000))
    n = max(1, round((t_to - t_from) / cycle))
    for s in specs:
        seq, k, items = tv[s['abs']], 0, []
        for i in range(n):          # quantised fallback: value at the start of each grid cell
            g = t_from + i * cycle
            while k + 1 < len(seq) and seq[k + 1][0] <= g:
                k += 1
            items.append(X_TEXT if s['kind'] and seq[k][1] is None else seq[k][1])
        wave, data, _ = wave_of(items, s['width'], s['enum'], radix=s['radix'], kind=s['kind'])
        j = {'name': s['name'], 'width': s['width'], 'wave': wave}
        if s.get('range'):
            j['range'] = list(s['range'])
        if data:
            j['data'] = data
        j['tv'] = seq
        sig_json[s['abs']] = j
    # the same net seen at several levels (tb.clk, tb.dut.clk, …): store its transitions once, the copies say "same"
    # (found by a hash of the transitions, then compared: no text of each list)
    first = {}
    for s in specs:
        j = sig_json[s['abs']]
        key = (s['width'], len(j['tv']), hash(tuple(j['tv'])))
        if key in first and len(j['tv']) > 2 and sig_json[first[key]]['tv'] == j['tv']:
            del j['tv']; j['same'] = first[key]
        else:
            first.setdefault(key, s['abs'])
    doc['head'] = {'text': a.title or os.path.basename(a.waves)}
    doc['time'] = {'t0': t_from, 't1': t_to, 'cycle': cycle, 'unit': 'ps'}
    return sig_json, doc


def signal_settings(a, specs, sig_json):
    """The per-signal settings of the config onto each signal's JSON (kind, enum, radix, colours, …, path)."""
    for s in specs:
        j = sig_json[s['abs']]
        if s['kind']:
            j['kind'] = s['kind']   # its values are texts (a real's number, a string), null: unknown
        if s['enum']:
            j['enum'] = {str(k): v for k, v in s['enum'].items()}
        if s.get('int'):
            j['radix'] = s['int']
        for k in ('radix', 'color', 'fill', 'style', 'enumColors', 'analog', 'height', 'fields'):
            if s['set'].get(k) not in (None, ''):   # "" = the global setting
                j[k] = s['set'][k]
        j['path' if a.hierarchy else 'abs'] = s['abs']   # "path" names the row; "abs" only says where it is in the dump, what names may find


def group(a, rd, specs, sig_json):
    """The signals in groups -> (the WaveJSON "signal" list, {scope path: struct / union / interface}): the scopes with
    --hierarchy, else the --group lists (members at the place of the first one)."""
    kinds = {}
    out = []
    if a.hierarchy:   # ---- groups = scopes: tb.dut.u_x.sig -> ["tb", ["dut", ["u_x", sig]]], in signal order ----
        root = (a.scope + '.') if a.scope else ''
        node = {(): out}
        decl = getattr(rd, 'decl', None) or dumpscan.read(a.waves, None)
        types = decl.scopes if decl else {}   # struct / union / interface scopes (an FST through fst2vcd or sva vcd; a VCD that says so)
        rp = decl.scope(a.scope.rstrip('.')) if decl and a.scope else None
        rp = rp.parts if rp else tuple(svabuild.split_path(a.scope or ''))
        for s in specs:
            v = decl.vars.get(s['abs']) if decl else None
            if v is not None:   # the dump's own $scope chain: an escaped scope (\gen.blk[0]) a group, as the page's reader makes it (review 2026-12-01 B-28)
                parts = list(v.scope[len(rp):] if v.scope[:len(rp)] == rp else v.scope)
                own = s['abs'][len('.'.join(v.scope)) + 1:] if v.scope else s['abs']
                if not own.startswith('\\') and '.' in own:   # an array's element (mem.[1]): the array a group, as on the page
                    parts += own.split('.')[:-1]
                    own = own.split('.')[-1]
                if v.scope and sig_json[s['abs']].get('name') == leaf_name(a, s['path']) != own:   # its shown name: the leaf the reader reads
                    sig_json[s['abs']]['name'] = own
            else:
                parts = svabuild.split_path(s['abs'][len(root):] if s['abs'].startswith(root) else s['abs'])[:-1]
            for i in range(len(parts)):
                key = tuple(parts[:i + 1])
                if key not in node:
                    node[key] = [parts[i]]; node[key[:-1]].append(node[key])
                    t, at = types.get(root + '.'.join(key)), root + '.'.join(key)
                    if t in ('struct', 'union', 'interface'):   # with its width in the dump: the page puts a whole value together only from all of it
                        kinds['.'.join(key)] = {'kind': t, 'width': sum(v.width for p, v in decl.vars.items() if p.startswith(at + '.'))} if t != 'interface' else t
            node[tuple(parts)].append(sig_json[s['abs']])
    else:   # ---- groups: nest members at the position of the first one ----
        member = {}
        for gname, members in parse_groups(a.group):
            for m in members:
                member[m.strip()] = gname
        placed = {}
        for s in specs:
            g = member.get(s['name']) or member.get(s['path'])
            if g is None:
                out.append(sig_json[s['abs']])
            elif g in placed:
                placed[g].append(sig_json[s['abs']])
            else:
                placed[g] = [g, sig_json[s['abs']]]; out.append(placed[g])
    return out, kinds


def finish(a, rd, doc, specs, marks, t_from, t_to):
    """Markers, bookmarks, arrows, the assertions ("sva"), the expressions and "meta" onto the document."""

    # ---- markers from event expressions (posedge / negedge / edge / any change of a signal) ----
    markers = []
    a.no_match = []   # the markers that matched nothing (lint)
    for i, (expr, lab, color) in enumerate(marks):
        if isinstance(expr, str):
            hits = rd.events(expr, t_from, t_to)
        elif set(expr) == {'t'}:   # a time
            hits = [expr['t']] if t_from <= expr['t'] <= t_to else []
            if not hits:
                continue
        else:   # an event object: every match, or the nth one
            sp = wavefind.spec(expr)
            hits = event_times(a, rd, sp, t_from, t_to, specs)
            if 'nth' in expr:
                hits = hits[sp['nth'] - 1:sp['nth']]
        if not hits:
            a.no_match.append((i, expr if isinstance(expr, str) else json.dumps(expr, ensure_ascii=False)))
        for k, t in enumerate(hits):
            markers.append({'t': t, 'label': lab if len(hits) == 1 else f'{lab} {k + 1}', **({'color': color} if color else {})})
    if markers:
        doc['markers'] = sorted(markers, key=lambda m: m['t'])
    if a.bookmarks:
        doc['bookmarks'] = bookmark_list(a)
    if a.arrows:
        doc['arrows'] = json.loads(a.arrows) if isinstance(a.arrows, str) else a.arrows
    a.sva_aliases = {s['abs']: s['name'] for s in specs if s.get('abs') and s['name'] != leaf_name(a, s['path'])}   # shown names, for the assertions
    if a.sva or a.bind:
        pfx = getattr(a, 'sva_prefixes', None)
        pfx = (a.wave_config or {}).get('sortIgnore') if pfx is None else pfx   # names resolve as in the page
        doc['sva'] = svabuild.build(a.sva, a.bind, a.waves, a.sva_bin, t_from, t_to, [pfx] if isinstance(pfx, str) else pfx, a.sva_aliases)
    if any(isinstance(b, dict) and 'at' in b for b in doc.get('bookmarks') or []):   # after the assertions: an "at" of a binding's attempt
        doc['bookmarks'] = bookmarks_at(a, rd, doc['bookmarks'], specs, t_from, t_to)
    if isinstance(doc.get('bookmarks'), list):
        doc['bookmarks'] = bookmarks_on_rows(doc, specs)
    if span_list(a):
        doc['spans'] = spans_of(a, rd, doc.get('bookmarks') or [], specs, t_from, t_to)
        doc['spans'] = spans_on_rows(doc, specs)
    if getattr(a, 'measures', None):
        doc['measures'] = measures_of(a, rd, doc.get('bookmarks') or [], specs, t_from, t_to)
    if getattr(a, 'compare', None):
        doc['compare'] = compare_of(a, doc, t_from, t_to)
    if a.exprs:   # the page values them (the rows "ƒ expressions"); a scope: {"expr", "scope"}
        doc.setdefault('sva', {})['exprs'] = a.exprs
    doc['meta'] = {'waves': os.path.basename(a.waves), 'tool': rd.tool, 'mode': 'clock' if a.clock else 'exact',
                   'from_ps': t_from, 'to_ps': t_to, **({'scope': a.scope} if a.scope else {})}
    omitted = {}   # the catalog's "show": false: in the dump, not in the page (its find says so), by scope
    for chunk in (a.signals if isinstance(a.signals, list) else [a.signals]):
        for path, st in (chunk.items() if isinstance(chunk, dict) else ()):
            if (st or {}).get('show', True) is False:
                try:
                    path = rd.resolve(path)[0]   # the dump's own path (a --scope put in front); one not in the dump is not said to be
                except WaveError:
                    continue
                lf = (svabuild.split_path(path) or [path])[-1]
                omitted.setdefault(path[:max(0, len(path) - len(lf) - 1)], []).append(lf)
    if omitted:
        doc['meta']['omitted'] = {'why': 'config', 'paths': omitted}
    consts = {}
    for p in getattr(a, 'const_paths', None) or []:
        st = rd.stream(p)
        v = st[0][1] if st else None
        if v is not None:
            consts[p] = v
    if consts:   # the value each of them holds (as "tv": a bit, hex digits, "'b…"): a bus port reads its role there (B-78)
        doc['meta']['constants'] = consts


COMPARE_KEYS = ('dump', 'map', 'offset', 'segment', 'align', 'show')


def compare_of(a, doc, t_from, t_to):
    """The config's "compare": `sva diff` of the view's dump and that one over the view's window and rows (svabuild.compare)
    -> the WaveJSON extension "compare"."""
    c = a.compare
    bad = sorted(set(c) - set(COMPARE_KEYS))
    if bad:
        raise WaveError(f'vcd2wavedrom: "compare": unknown key(s) {", ".join(bad)} (have: {", ".join(COMPARE_KEYS)})'
                        + ('; the red mask is the setting compareMask of "config"' if 'mask' in bad else ''))
    if c.get('show') not in (None, 'a', 'b', 'overlay'):
        raise WaveError(f'vcd2wavedrom: "compare": show is a, b or overlay, not "{c["show"]}"')
    if a.clock:
        raise WaveError('vcd2wavedrom: "compare" is of exact waves (one cell per cycle is another time scale): give the view "exact"')
    if not os.path.isfile(c['dump']):
        raise WaveError(f'vcd2wavedrom: "compare": no such dump {c["dump"]}')
    exe = svabuild.find_bin(a.sva_bin)
    if not exe:
        raise WaveError('vcd2wavedrom: "compare" needs the sva CLI (make sva-build, or bin/<os>-x86_64/sva)')
    rows = getattr(a, 'row_abs', None) or [(r, r) for r in row_paths(doc.get('signal') or [])]
    try:
        return svabuild.compare(exe, a.waves, c['dump'], rows, t_from, t_to, c.get('map'), c.get('offset'), c.get('segment'), c.get('align'), c.get('show'))
    except WaveError as e:
        raise WaveError(f'vcd2wavedrom: "compare": {e}') from None


# ---------------- events: a bookmark "at", a marker "on" (tools/wavefind.py, the rules of wave_find) ----------------
def bookmark_list(a):
    """The bookmarks of the options (a list, or its JSON text from --bookmarks) -> list."""
    v = a.bookmarks
    if isinstance(v, str):
        try:
            v = json.loads(v)
        except json.JSONDecodeError as e:
            raise WaveError(f'vcd2wavedrom: --bookmarks: {e}') from None
    a.bookmarks = v if isinstance(v, list) else [] if v is None else v
    return a.bookmarks if isinstance(a.bookmarks, list) else []


def measure_list(a):
    """The measurements of the options as dicts (a JSON text that is none: [], measures_of says why)."""
    v = getattr(a, 'measures', None)
    if isinstance(v, str):
        try:
            v = json.loads(v)
        except json.JSONDecodeError:
            return []
    return [m for m in (v if isinstance(v, list) else [v]) if isinstance(m, dict)]


def measures_of(a, rd=None, bms=(), specs=(), t_from=None, t_to=None):   # (rd None: times and bookmarks only)
    """The measurements of the options (a list, or its JSON text from --measures), their ends in ps -> the WaveJSON's "measures"; an end
    is a time, {"bookmark": n} or an event as a span's ends take it ({"signal": "u.state", "value": 5, "from": "1300ns"}), so a measure in a
    document holds the next run too (P-21). Its ends in order, as a span's (review 2026-11-05 B-16); an event that never happens in the
    window is the lint measure-no-match, not an error: a "to" leaves an open pair (one marker), a "from" leaves the measure out; its
    two ends at one time (one event at both): the lint measure-empty (review 2026-11-05 runs B-28)"""
    v = a.measures
    if isinstance(v, str):
        try:
            v = json.loads(v)
        except json.JSONDecodeError as e:
            raise WaveError(f'vcd2wavedrom: --measures: {e}') from None
    out = []
    a.measure_no_match, a.measure_empty = [], []
    for i, m in enumerate(v if isinstance(v, list) else [v]):
        where = f'{where_of(a)}measures[{i}]'
        if not isinstance(m, dict) or m.get('from') is None:
            raise WaveError(f'vcd2wavedrom: {where}: {{"label", "from", "to", "min"?, "max"?, "signal"?, "color"?}}, the ends a time, {{"bookmark": n}} '
                            f'or an event, not {json.dumps(m, ensure_ascii=False)[:80]}')
        ends = {}
        for k in ('from', 'to'):
            try:
                ends[k] = None if m.get(k) is None else end_time(a, rd, m[k], f'{where}.{k}', bms, specs, t_from, t_to)
            except WaveError as err:
                if rd is None or is_time(m[k]) or (isinstance(m[k], dict) and set(m[k]) == {'bookmark'}) or \
                        not re.search(r': (no match|\d+ match\(es\), no number \d+) for ', str(err)):
                    raise
                a.measure_no_match.append((f'{where}.{k}', str(err).split(': ', 1)[-1], k))
                ends[k] = None
        if ends['from'] is None:
            continue
        if ends['to'] is not None and ends['to'] < ends['from']:
            ends['from'], ends['to'] = ends['to'], ends['from']
        if ends['to'] is not None and ends['to'] == ends['from']:
            a.measure_empty.append((where, m.get('label'), ends['from']))
        x = {**m, **ends}
        out.append({k: (int(t) if isinstance(t, float) and t.is_integer() else t) for k, t in x.items()})
    return out


def span_list(a):
    """The spans of the options (a list, or its JSON text from --spans)."""
    v = getattr(a, 'spans', None)
    if isinstance(v, str):
        try:
            v = json.loads(v)
        except json.JSONDecodeError as e:
            raise WaveError(f'vcd2wavedrom: --spans: {e}') from None
    a.spans = v if isinstance(v, list) else []
    return a.spans


def is_time(v):
    """A span's end that is a time: ps, or a number with a unit (else an event or {"bookmark": n})."""
    return isinstance(v, (int, float)) and not isinstance(v, bool) or isinstance(v, str) and bm_time(v) is not None


def spans_of(a, rd, bms, specs, t_from, t_to):
    """The spans with their ends in ps: a time as it is, a bookmark's time, an event's first match (or its "nth"); one
    with "every" (an event) a span from each match to the next (the last: to the end of the view), its label's {n} the
    number of the match (1 the first) and {value} the value of the event's signal after it (a test case's number)."""
    out, at = [], where_of(a)
    a.span_no_match = []
    for i, sp in enumerate(span_list(a)):
        where = f'{at}spans[{i}]'
        if isinstance(sp, dict) and 'every' in sp:
            if 'from' in sp or 'to' in sp:
                raise WaveError(f'vcd2wavedrom: {where}: "every" makes the spans from its matches: no "from" / "to" with it')
            out += spans_every(a, rd, sp, specs, t_from, t_to, where)
            continue
        if not isinstance(sp, dict) or 'from' not in sp or 'to' not in sp:
            raise WaveError(f'vcd2wavedrom: {where}: a span is {{"from", "to", "label"?, "color"?, "signals"?}}, or {{"every": EVENT, "label"?, …}}')
        ends = [end_time(a, rd, sp[k], f'{where}.{k}', bms, specs, t_from, t_to) for k in ('from', 'to')]
        x = {**{k: sp[k] for k in sp if k not in ('from', 'to')}, 'from': min(ends), 'to': max(ends)}
        out.append({k: (int(v) if isinstance(v, float) and v.is_integer() else v) for k, v in x.items()})
    return out


def end_time(a, rd, v, where, bms, specs, t_from, t_to):
    """An end of a span or a measure -> ps: a time as it is, {"bookmark": n} its time, an event (as a bookmark's "at": its first
    match in the view, or its "nth")."""
    if is_time(v):
        return bm_time(v)
    if isinstance(v, dict) and set(v) == {'bookmark'}:
        b = next((b for b in bms or () if isinstance(b, dict) and b.get('n') == v['bookmark']), None)
        if b is None or bm_time(b.get('t')) is None:
            raise WaveError(f'vcd2wavedrom: {where}: no bookmark {v["bookmark"]} with a time in the view')
        return bm_time(b['t'])
    if rd is None:
        raise WaveError(f'vcd2wavedrom: {where}: a time or {{"bookmark": n}}, not {json.dumps(v, ensure_ascii=False)[:60]}')
    try:
        e = wavefind.spec(v)
        return wavefind.pick(event_times(a, rd, e, t_from, t_to, specs), e, where, f'{fmt_t(t_from)}…{fmt_t(t_to)}')
    except WaveError as err:
        raise WaveError(str(err) if str(err).startswith(where) else f'{where}: {err}') from None


def spans_every(a, rd, sp, specs, t_from, t_to, where):
    """A span "every": one from each match of the event to the next, the last to the end of the view."""
    try:
        e = wavefind.spec(sp['every'])
        e.pop('nth', None)
        times = sorted(set(event_times(a, rd, e, t_from, t_to, specs)))
    except WaveError as err:
        raise WaveError(f'{where}.every: {err}') from None
    value = lambda t: ''
    if e['kind'] == 'signal':   # {value}: the label of the event's signal after the match, as the page shows it
        path, sl = rd.resolve(e['signal'])
        st, width = rd.stream(path, sl), sl[0] - sl[1] + 1 if sl else rd.decl.vars[path].width
        if e.get('edge') == 'change' and (not times or times[0] > t_from) and wavefind.value_at(st, t_from) is not None:
            times.insert(0, t_from)   # every change of a value: the value the window starts with is the first (sva diff --segment's)
        own = next((s for s in specs if s['abs'] == path + (f'[{sl[0]}:{sl[1]}]' if sl else '')), None)
        var = rd.decl.vars.get(path)
        enum = own['enum'] if own else parse_enums(a.enum).get(e['signal'], parse_enums(a.enum).get(path)) or (None if sl or not var else var.enum)
        radix = own['radix'] if own and own.get('radix') else 'signed' if var and var.kind in ('integer', 'int', 'shortint', 'longint', 'byte') else None
        value = lambda t: (lambda v: '' if v is None else label(v, width, enum, radix))(wavefind.value_at(st, t))
    if not times:
        a.span_no_match.append((where, json.dumps(sp['every'], ensure_ascii=False)))
        return []
    text = str(sp.get('label') or '')
    out = []
    for k, t in enumerate(times):
        u = times[k + 1] if k + 1 < len(times) else t_to
        x = {**{n: sp[n] for n in sp if n not in ('every', 'label')}, 'from': t, 'to': u,
             'label': text.replace('{n}', str(k + 1)).replace('{value}', value(t))}
        out.append({n: (int(v) if isinstance(v, float) and v.is_integer() else v) for n, v in x.items()})
    return out


def where_of(a):
    w = getattr(a, 'lint_at', None) or (f'views.{a.view}' if getattr(a, 'view', None) else None)
    return (w + '.') if w else ''


def ev_time(v, what):
    """An event's "from" / "to": ps, or a time with a unit."""
    t = bm_time(v)
    if t is None:
        raise WaveError(f'"{what}" {json.dumps(v)} is no time (ps, or a number with a unit: "800us")')
    return t


def event_times(a, rd, sp, t_from, t_to, specs):
    """The times of an event (wavefind.spec) in this view's dump -> [ps], in order: a signal's value or edges in the
    window (the event's "from" / "to", else the view's), an expression's matches (the sva engine), a binding's attempts
    over the whole dump."""
    t0 = ev_time(sp['from'], 'from') if 'from' in sp else None
    t1 = ev_time(sp['to'], 'to') if 'to' in sp else None
    if sp['kind'] == 'signal':
        t0, t1 = t_from if t0 is None else t0, t_to if t1 is None else t1
        path, sl = rd.resolve(sp['signal'])
        st = rd.stream(path, sl)
        width = sl[0] - sl[1] + 1 if sl else rd.decl.vars[path].width
        if 'value' not in sp:
            if sp['edge'] in ('posedge', 'negedge') and width > 1:   # it matched nothing (review 2026-11-22 B-55)
                raise WaveError(f'{sp["edge"]} of {sp["signal"]} ({width} bits): an edge is of a 1-bit signal')
            return wavefind.edge_times(st, sp['edge'], t0, t1)
        own = next((s for s in specs if s['abs'] == path + (f'[{sl[0]}:{sl[1]}]' if sl else '')), None)
        if own:
            enum, radix = own['enum'], own['radix']
        else:
            enums = parse_enums(a.enum)
            enum, radix = enums.get(sp['signal'], enums.get(path)) or (None if sl else rd.decl.vars[path].enum), None
        return wavefind.value_times(st, sp['value'], width, t0, t1, lambda v: label(v, width, enum, radix))
    if sp['kind'] == 'expr':
        t0, t1 = t_from if t0 is None else t0, t_to if t1 is None else t1
        clock = sp.get('clock') or a.clock
        if not clock:
            raise WaveError('an expression is sampled on a clock: give "clock" (an exact view has none)')
        scope = sp.get('scope', a.scope or '')
        clk = rd.resolve(clock)[0]
        cname = clk[len(scope) + 1:] if scope and clk.startswith(scope + '.') else clk
        res, msgs = wavefind.cover(svabuild.find_bin(a.sva_bin), a.waves, sp['expr'], cname, scope, t0, t1, sp.get('edge') or 'posedge',
                                   t_start=rd.t_start, t_end=rd.t_end)
        return [h[1] for h in wavefind.cover_hits(res, msgs, scope)[0]]
    return [t for t in wavefind.attempt_times(assert_results(a, sp), sp['result'], sp.get('point'))
            if (t0 is None or t >= t0) and (t1 is None or t <= t1)]


def assert_results(a, sp):
    """The results of a binding over the whole dump (cached per options): the assertion named, in its "scope", else the
    scope of the one binding of it (the view's "bind"), else the view's scope."""
    if not a.sva:
        raise WaveError(f'an event {{"assert": "{sp["assert"]}"}} needs the "sva" files')
    exe = svabuild.find_bin(a.sva_bin)
    if not exe:
        raise WaveError(f'an event {{"assert": "{sp["assert"]}"}} needs the sva CLI (make sva-build)')
    scope = sp.get('scope')
    if scope is None:
        import fnmatch
        scopes = list(dict.fromkeys(b['scope'] for b in svabuild.bind_list(a.bind) if fnmatch.fnmatchcase(sp['assert'], b['assert'])))
        if len(scopes) > 1:
            raise WaveError(f'"{sp["assert"]}" is bound to {" and ".join(scopes)}: give "scope"')
        scope = scopes[0] if scopes else (a.scope or '')
    cache = a.__dict__.setdefault('assert_cache', {})
    key = (sp['assert'], scope)
    if key not in cache:
        pfx = getattr(a, 'sva_prefixes', None)
        pfx = (a.wave_config or {}).get('sortIgnore') if pfx is None else pfx
        fs = svabuild.parse_files(a.sva, exe, quiet=True)
        bs, notes = svabuild.evaluate([{'assert': sp['assert'], 'scope': scope}], a.sva, a.waves, exe, parsed=fs, quiet=True,
                                      prefixes=[pfx] if isinstance(pfx, str) else pfx, aliases=getattr(a, 'sva_aliases', None))
        r = bs[0].get('results') if bs else None
        if not r or r['assertions'][0].get('missing'):
            why = '; '.join(notes) or (f'missing {", ".join(r["assertions"][0]["missing"])}' if r else 'not evaluated')
            raise WaveError(f'"{sp["assert"]}"@{scope or "(top)"}: {why}')
        cache[key] = r
    return cache[key]


def bookmarks_at(a, rd, bms, specs, t_from, t_to):
    """Each bookmark with "at": its time ("t", ps) from the event; the event goes along (the viewer and view_edit {config}
    keep it). No match, "t" too: an error that names the bookmark."""
    out, at = [], where_of(a)
    for i, b in enumerate(bms):
        if not isinstance(b, dict) or 'at' not in b:
            out.append(b)
            continue
        where = f'{at}bookmarks[{i}] (n {b.get("n", i + 1)})'
        if 't' in b:
            raise WaveError(f'vcd2wavedrom: {where}: "t" and "at" both: one time')
        try:
            sp = wavefind.spec(b['at'])
            win = f'{fmt_t(ev_time(sp["from"], "from") if "from" in sp else t_from)}…{fmt_t(ev_time(sp["to"], "to") if "to" in sp else t_to)}' \
                if sp['kind'] != 'assert' else 'the whole dump'
            t = wavefind.pick(event_times(a, rd, sp, t_from, t_to, specs), sp, where, win)
        except WaveError as e:
            raise WaveError(str(e) if str(e).startswith(where) else f'{where}: {e}') from None
        out.append({**b, 't': int(t) if float(t).is_integer() else t})
    return out


# ---------------- lint: what the page would draw otherwise than meant, or not at all, said at build time ----------------
BM_KEYS = ('n', 't', 'at', 'signal', 'text', 'color', 'lift', 'top', 'link', 'to', 'shape', 'label')   # model.js bmNorm (to, shape, label: an old arrow)
AR_KEYS = ('from', 'to', 'shape', 'head', 'line', 'color', 'label')                     # model.js arNorm
MK_KEYS = ('on', 't', 'label', 'color')
SPAN_KEYS = ('from', 'to', 'label', 'color', 'signals')
CLOSE_PX = 16   # two circles of one row nearer than this at 1000 px of waves overlap (a circle is 16 px wide)
HEX = re.compile(r'#[0-9a-fA-F]{3,8}')


def row_paths(items, anc=()):
    """The rows' full paths as the page names them (model.js: a signal's "path", else its groups' names and its name)."""
    out = []
    for it in items:
        if isinstance(it, list) and it and isinstance(it[0], str):
            out += row_paths(it[1:], anc + (it[0],))
        elif isinstance(it, list):
            out += row_paths(it, anc)
        elif isinstance(it, dict) and 'name' in it:
            out.append(it.get('path') or '.'.join(anc + (it['name'],)))
    return out


def row_walk(items, anc=()):
    """As row_paths: (the row's full path, its JSON) of each signal."""
    out = []
    for it in items:
        if isinstance(it, list) and it and isinstance(it[0], str):
            out += row_walk(it[1:], anc + (it[0],))
        elif isinstance(it, list):
            out += row_walk(it, anc)
        elif isinstance(it, dict) and 'name' in it:
            out.append((it.get('path') or '.'.join(anc + (it['name'],)), it))
    return out


def row_items(items):
    """As row_paths: (the row's full path, id of its JSON) of each signal."""
    return [(full, id(it)) for full, it in row_walk(items)]


def row_namer(doc, specs):
    """name -> the row of the page it means, by the rule of the bookmarks: a row's own name, or a signal as the config said it in
    "signals", or its path in the dump, whatever group holds it; a name that is a row, no row or two rows comes back as it is (lint says)."""
    rows = row_walk(doc.get('signal') or [])
    have, by, names, gl = {f for f, _ in rows}, {s['abs']: s for s in specs}, {}, {}
    for full, it in rows:
        path = it.get('abs') or it.get('path')
        s = by.get(path) or {}
        for n in (path, s.get('path'), s.get('name')):
            if n:
                names.setdefault(n, set()).add(full)
        for n in (full, path, s.get('path'), s.get('name')):   # an array element either way, q[0] / q.[0] (review 2026-11-05 B-07)
            if n and '[' in n:
                gl.setdefault(dumpscan.glued(n), set()).add(full)
    def row(n):
        if isinstance(n, str) and n not in have and ('*' in n or '?' in n):   # a pattern (wl.note(signal="*full")): the first row it matches, in the page's order
            rx = glob_re(n)
            for full, it in rows:
                s = by.get(it.get('abs') or it.get('path')) or {}
                if any(x and rx.fullmatch(x) for x in (full, it['name'], it.get('abs'), it.get('path'), s.get('path'), s.get('name'))):
                    return full
            return n
        hit = names.get(n) if isinstance(n, str) and n not in have else None
        if not hit and isinstance(n, str) and n not in have and '[' in n:
            hit = gl.get(dumpscan.glued(n))
        return next(iter(hit)) if hit and len(hit) == 1 else n
    return row


def bookmarks_on_rows(doc, specs):
    """The bookmarks with their "signal" as the rows of the page are called (row_namer)."""
    row = row_namer(doc, specs)
    return [{**b, 'signal': row(b['signal'])} if isinstance(b, dict) and b.get('signal') else b for b in doc['bookmarks']]


def spans_on_rows(doc, specs):
    """The spans with their "signals" as the rows are called, by the rule of the bookmarks (WL-010: a phase of a test begun in
    ReadOnly is a span on its step row, named by its path)."""
    row = row_namer(doc, specs)
    def on(sp):
        sg = sp.get('signals') if isinstance(sp, dict) else None
        if isinstance(sg, str):
            return {**sp, 'signals': row(sg)}
        return {**sp, 'signals': [row(x) for x in sg]} if isinstance(sg, list) else sp
    return [on(sp) for sp in doc['spans']]


SV_WORDS = frozenset('posedge negedge edge and or not iff intersect throughout within first_match disable if else inside dist strong weak always '
                     'eventually nexttime until until_with implies s_always s_eventually s_nexttime s_until s_until_with'.split())
SV_NAME = re.compile(r"(?<![\w$'.])[A-Za-z_][\w$]*(?:\.[A-Za-z_][\w$]*)*")
SV_NOISE = re.compile(r'''"[^"]*"|\d*'[sS]?[bBoOdDhH][0-9a-fA-F_xXzZ?]+''')


def expr_names(text):
    """The names an expression reads (the engine's list is the page's; this one is for lint, which has no engine): no literal, no $function, no keyword."""
    return [n for n in SV_NAME.findall(SV_NOISE.sub(' ', str(text))) if n not in SV_WORDS]


def expr_lint(doc, a, at):
    """An expression's name the page will not find (sva.js resolveUp: from its scope up to the top, a full path; a row's shown name; package constants of
    the sources) -> warnings: a row "ƒ" that stays empty looks like "never true"."""
    sva = doc.get('sva') or {}
    rows = row_walk(doc.get('signal') or [])
    paths = {it.get('abs') or it.get('path') for _, it in rows}
    shown = {it['name'] for _, it in rows} | {f for f, _ in rows}
    labels = {v for _, it in rows for v in (it.get('enum') or {}).values()}
    text = ' '.join(f.get('source') or '' for f in sva.get('files') or [])
    pfx = getattr(a, 'sva_prefixes', None) or (getattr(a, 'wave_config', None) or {}).get('sortIgnore') or []
    pfx = [p.strip() for p in (pfx.split(',') if isinstance(pfx, str) else pfx)]
    bare = lambda n: next((n[len(p):] for p in pfx if p and n.startswith(p) and len(n) > len(p)), n)
    tops = {p.split('.')[0] for p in paths if p}
    def found(x, n):
        chain, s = [], x.get('scope') or ''
        while s:
            chain.append(s)
            s = s.rpartition('.')[0]
        chain += [getattr(a, 'scope', None) or '', ''] + list(tops if len(tops) == 1 else ())
        return n in shown or any(f'{s}.{n}' in paths if s else n in paths for s in chain) or bare(n) in {bare(k) for k in shown}
    out = []
    for i, x in enumerate(sva.get('exprs') or []):
        x = x if isinstance(x, dict) else {'expr': x}
        for n in dict.fromkeys(expr_names(x.get('expr', ''))):
            ps = n.split('.')
            if n in labels or re.search(rf'\b{re.escape(n)}\b', text) or any(found(x, '.'.join(ps[:k])) for k in range(len(ps), 0, -1)):   # (a shorter one: a struct's field)
                continue
            like = [f for f, it in rows if (it.get('abs') or it.get('path') or f).endswith('.' + ps[-1]) or f == ps[-1]]
            out.append(Lint(f'expr-name-missing: {at}exprs[{i}]: "{n}" is no signal of the view: its row stays empty'
                            + (f' (a row, or a path from the scope or the top: {" or ".join(like[:3])})' if like else ''), name=n, rows=like[:3]))
        # its count ("clk", "clk:fall" or {"signal", "edge"}): as sva.js countRow, from the scope up, else a name or a path's end
        c = x.get('count')
        c = c.get('signal') if isinstance(c, dict) else re.sub(r'\s*:\s*(rise|fall|edge|change)\s*$', '', c) if isinstance(c, str) else None
        c = str(c or '').strip()
        ends = lambda it, f: it['name'] == c or any(p.endswith('.' + c) for p in (f, it.get('abs'), it.get('path')) if p)
        if c and not (found(x, c) or any(ends(it, f) for f, it in rows)):
            out.append(Lint(f'expr-name-missing: {at}exprs[{i}].count: "{c}" is no signal of the view: its arrows are drawn with no count',
                            name=c))
    if sva.get('exprs') and getattr(a, 'no_engine', False):
        out.append(f'exprs-no-engine: {at}exprs: the page has no assertion engine (--no-sva, "sva": false): the expressions are left out')
    return out


def settings_lint(doc, a, at):
    """A setting that does nothing, without a word: a clock or a signal of the gaps and the cycles no row answers to, gapView alone."""
    st = {**(getattr(a, 'page_config', None) or {}), **(doc.get('config') or {})}
    rows = row_walk(doc.get('signal') or [])
    names = {n for f, it in rows for n in (f, it['name'], it.get('abs'), it.get('path')) if n}
    hit = lambda p: any(glob_re(p).fullmatch(n) for n in names) if '*' in p else p in names
    out = []
    by_expr = any(isinstance(x, dict) and x.get('gap') for x in (doc.get('sva') or {}).get('exprs') or [])
    if st.get('gapView') and not st.get('gaps') and not by_expr:
        out.append(f'gap-view-off: {at}config.gapView: the waves are cut with "gaps": true too; alone it does nothing')
    for key, on in (('cycleClock', st.get('cycles')), ('gapClock', st.get('gaps')), ('gapSignals', st.get('gaps')), ('gapAux', st.get('gaps'))):
        v = st.get(key)
        for p in filter(None, (x.strip() for x in (v if isinstance(v, list) else str(v or '').split(',')))) if on else ():
            if not hit(p):
                out.append(f'setting-signal-missing: {at}config.{key}: "{p}" is no row of the view: not used')
    return out


def bm_time(t):
    """A bookmark's "t": ps, or a time with a unit -> ps | None (model.js parseT)."""
    if isinstance(t, bool):
        return None
    if isinstance(t, (int, float)):
        return float(t)
    try:
        return to_ps(t) if isinstance(t, str) and not re.fullmatch(r'\s*[\d.]+\s*', t) else float(t)
    except (WaveError, ValueError, TypeError):
        return None


class Lint(str):
    """A lint line ("<code>: <JSON path>: <text>") that carries fields a tool reads without parsing the text (mkhtml.py --lint-json): the
    name it is about, the rows it may mean."""
    def __new__(cls, text, **data):
        s = super().__new__(cls, text)
        s.data = {k: v for k, v in data.items() if v not in (None, [], '')}
        return s


def lint_item(w, view=None):
    """A lint line -> {"code", "where", "message", "view"?, its fields}: what --lint-json writes."""
    code, _, rest = str(w).partition(': ')
    where, _, msg = rest.partition(': ')
    return {'code': code, 'where': where, 'message': msg, **({'view': view} if view else {}), **getattr(w, 'data', {})}


def cycle_window(a, rd, doc, specs, t_from, t_to):
    """AU-WL-001: the page numbers the cycles of a window with cycleZero before it by the clock's mean period in the window
    (model.js cycZero) when the clock runs at the window's start (its first edge within a period), else that edge is its cycle 0;
    the dump has the edges themselves: [(the page's number of the window's first edge, the dump's, its time)] when they differ
    (the clock stopped or changed its period between), else []."""
    st = {**(getattr(a, 'page_config', None) or {}), **(doc.get('config') or {})}
    z, cc = st.get('cycleZero'), st.get('cycleClock')
    zero = z if isinstance(z, (int, float)) and not isinstance(z, bool) else parse_time(z) if isinstance(z, str) and z.strip() else None
    if a.clock or not st.get('cycles') or not cc or zero is None or zero >= t_from:
        return []
    abs_ = next((s['abs'] for s in specs if cc in (s['abs'], s['name']) or s['abs'].endswith('.' + cc)), None)
    if abs_ is None:
        return []
    ups = [t for t in rd.edges(abs_, 'posedge', t_from, t_to) if t > t_from]   # a first value 1 is the level, not an edge (model.js cycUps)
    per = (ups[-1] - ups[0]) / (len(ups) - 1) if len(ups) > 1 else 0
    if per <= 0:
        return []
    run = ups[0] - t_from <= per * 1.02   # the clock running at the window's start; else its first edge is cycle 0 (B-25)
    page, dump = math.floor((ups[0] - zero) / per + 0.02) if run else 0, len(rd.edges(abs_, 'posedge', zero, ups[0])) - 1
    return [(page, dump, ups[0])] if page != dump else []


def lint(doc, a, where=None):
    """The view's WaveJSON and options -> ["<code>: <JSON path>: <text>"]: a bookmark outside the window or not on a row of
    the view (the page leaves it out or puts it on the axis, without a word), a number twice, an arrow to no bookmark, a
    marker that matched nothing, a binding to no assertion, an svaShow name of none, two circles that overlap, unknown keys,
    hex colours in a theme that may be dark. where: the config path of the view ("views.gap"), else the top level."""
    at = (where + '.') if where else ''
    out = []
    m = doc.get('meta') or {}
    t0, t1 = m.get('from_ps'), m.get('to_ps')
    end = getattr(a, 'dump_end', None)
    # a view past the dump's end is built of the last values, as if simulated (a run that ended earlier: review 2026-11-22 B-43)
    # (a tail past the end, a quarter of the view at most, is left as it is: the last bookmark's text of a cocotb test goes there)
    if end is not None and t0 is not None and t1 is not None and (a.t_from or a.t_to) and t1 > end and (t0 >= end or t1 - end > 0.25 * (t1 - t0)):
        out.append(f'view-past-dump: {at}"{"from" if t0 >= end else "to"}": the view {fmt_t(t0)}…{fmt_t(t1)} goes past the dump\'s end '
                   f'({fmt_t(end)}): drawn as its last values, no simulation there')
    rows = row_paths(doc.get('signal') or [])
    have = set(rows)
    leaf = {}
    for r in rows:
        leaf.setdefault((svabuild.split_path(r) or [r])[-1], []).append(r)
    bms = doc.get('bookmarks') if isinstance(doc.get('bookmarks'), list) else []
    seen, placed = {}, []
    for i, b in enumerate(bms):
        p = f'{at}bookmarks[{i}]'
        if not isinstance(b, dict):
            out.append(f'bookmark-bad: {p}: not an object ({b!r})')
            continue
        bad = sorted(set(b) - set(BM_KEYS))
        if bad:
            out.append(f'bookmark-key: {p}: unknown key(s) {", ".join(bad)} (have: {", ".join(BM_KEYS)})')
        n = b.get('n', i + 1)
        t = bm_time(b.get('t'))
        if t is None:
            out.append(f'bookmark-time: {p} (n {n}): "t" {b.get("t")!r} is no time (ps, or a number with a unit: "825.654us")')
        elif t0 is not None and t1 is not None and not t0 <= t <= t1:
            out.append(f'bookmark-outside-view: {p} (n {n}): {b.get("t")} is outside the view {fmt_t(t0)}…{fmt_t(t1)}: not drawn')
        if n in seen:
            out.append(f'bookmark-duplicate: {p}: number {n} again ({at}bookmarks[{seen[n]}]): arrows take the first')
        seen.setdefault(n, i)
        sig = b.get('signal')
        if sig and sig not in have:
            hint = leaf.get((svabuild.split_path(str(sig)) or [str(sig)])[-1])
            out.append(Lint(f'bookmark-signal-missing: {p} (n {n}): "{sig}" is no row of the view: the circle goes on the time axis'
                            + (f' (a row is named by its full path: {" or ".join(hint[:3])})' if hint else ''), signal=sig, rows=(hint or [])[:3]))
        link = b.get('link')
        lv = link if isinstance(link, str) else link.get('view') if isinstance(link, dict) else None
        if link is not None and (not lv or (getattr(a, 'views_known', None) is not None and lv not in a.views_known)):
            out.append(f'bookmark-link-missing: {p} (n {n}): "link" {json.dumps(link)} is no view of the page' +
                       (f' (have: {", ".join(a.views_known)})' if getattr(a, 'views_known', None) else ''))
        if t is not None and sig:
            placed.append((n, t, sig, 'below' if b.get('lift') == 'below' else bool(b.get('lift'))))   # (one row, one lane)
    nums = set(seen)
    for i, ar in enumerate(doc.get('arrows') if isinstance(doc.get('arrows'), list) else []):
        p = f'{at}arrows[{i}]'
        if not isinstance(ar, dict):
            out.append(f'arrow-bad: {p}: not an object ({ar!r})')
            continue
        bad = sorted(set(ar) - set(AR_KEYS))
        if bad:
            out.append(f'arrow-key: {p}: unknown key(s) {", ".join(bad)} (have: {", ".join(AR_KEYS)})')
        for end in ('from', 'to'):
            if ar.get(end) not in nums:
                out.append(f'arrow-end-missing: {p}: "{end}" {ar.get(end)!r} is no bookmark of the view (have: {", ".join(map(str, sorted(nums))) or "none"}): not drawn')
    for i, sp in enumerate(doc.get('spans') or []):
        p = f'{at}spans[{i}]'
        bad = sorted(set(sp) - set(SPAN_KEYS))
        if bad:
            out.append(f'span-key: {p}: unknown key(s) {", ".join(bad)} (have: {", ".join(SPAN_KEYS)})')
        if t0 is not None and t1 is not None and (sp['to'] < t0 or sp['from'] > t1):
            out.append(f'span-outside-view: {p}: {fmt_t(sp["from"])}…{fmt_t(sp["to"])} is outside the view {fmt_t(t0)}…{fmt_t(t1)}: not drawn')
        for sg in [sp['signals']] if isinstance(sp.get('signals'), str) else sp.get('signals') or []:
            if sg not in have and sg not in leaf:   # (the page takes a row's full path or its name)
                hint = leaf.get((svabuild.split_path(str(sg)) or [str(sg)])[-1])
                out.append(Lint(f'span-signal-missing: {p}: "{sg}" is no row of the view'
                                + (f' (a row is named by its full path: {" or ".join(hint[:3])})' if hint else ''), signal=sg, rows=(hint or [])[:3]))
    for p, x in ((doc.get('compare') or {}).get('signals') or {}).items():
        if x.get('more'):
            out.append(f'compare-spans-cut: {at}compare: {p} differs in {len(x["spans"]) + x["more"]} stretches; the page has the first {len(x["spans"])}')
    for i, mk in enumerate(a.marker or []):
        if isinstance(mk, dict):
            bad = sorted(set(mk) - set(MK_KEYS))
            if bad:
                out.append(f'marker-key: {at}marker[{i}]: unknown key(s) {", ".join(bad)} (have: {", ".join(MK_KEYS)})')
    out += expr_lint(doc, a, at) + settings_lint(doc, a, at)
    out += [f'cycle-zero-window: {at}config.cycleZero: before the window, the page counts the edges before it at the clock\'s period: '
            f'its first edge ({fmt_t(t)}) cycle {p}, the dump\'s {d} (the clock stops or changes its period): set cycleZero inside the window'
            for p, d, t in getattr(a, 'cycle_window', [])]
    out += [f'also-no-match: {at}also: "{p}" is no signal of the dump: no row' for p in getattr(a, 'also_missing', [])]
    out += [f'also-cut: {at}also: "{p}" matches {n} signals; the first {ALSO_MAX} are rows' for p, n in getattr(a, 'also_cut', [])]
    for i, expr in getattr(a, 'no_match', []):
        out.append(f'marker-no-match: {at}marker[{i}]: "{expr}" matches nothing in the window: no marker')
    for where, expr in getattr(a, 'span_no_match', []):
        out.append(f'span-every-no-match: {where}: "every" {expr} matches nothing in the window: no span')
    for where, what, k in getattr(a, 'measure_no_match', []):
        out.append(f'measure-no-match: {where}: {what}: ' + ('the measure is an open pair (one marker)' if k == 'to' else 'no measure'))
    for where, label, t in getattr(a, 'measure_empty', []):
        out.append(f'measure-empty: {where}' + (f' ({label})' if label else '') + f': its two ends are one time ({fmt_t(t)}): a measure of nothing')
    sva = doc.get('sva') or {}
    for note in sva.get('notes') or []:
        if note.startswith('bind: no assertion') or note.endswith('matches no assertion'):
            out.append(f'bind-unknown: {at}bind: {note[6:]}')
    labels = [x['label'] for f in sva.get('files') or [] for x in (f.get('parsed') or {}).get('assertions', [])]
    show = (doc.get('config') or {}).get('svaShow')
    # (a text of the panel's search, "apb_* !is:cover": sva.js QUERY_LIKE, its words are not names; the page says its errors)
    if isinstance(show, str) and re.search(r'(^|[\s,])(!|@|in:|is:)|[^\s,]\s+[^\s,]', show.strip(), re.I):
        show = None
    if show is not None and labels:
        for name in (show if isinstance(show, list) else str(show).split(',')):
            name = str(name).strip()
            if name and not any(glob_re(name).fullmatch(x) for x in labels):
                out.append(f'svashow-no-match: {at}config.svaShow: "{name}" is no assertion of the files (have: {", ".join(labels[:8])}{", …" if len(labels) > 8 else ""})')
    if t0 is not None and t1 is not None and t1 > t0:   # advisory: at 1000 px of waves, the whole window
        near = (t1 - t0) * CLOSE_PX / 1000
        placed.sort(key=lambda x: (x[2], str(x[3]), x[1]))
        for (n1, ta, s1, l1), (n2, tb, s2, l2) in zip(placed, placed[1:]):
            if s1 == s2 and l1 == l2 and tb - ta < near:
                out.append(f'bookmarks-close: {at}bookmarks (n {n1}, n {n2}): {(tb - ta) * 1000 / (t1 - t0):.0f} px apart at 1000 px of the whole window on '
                           f'{s1}: they overlap (a heuristic: zoomed in they part); lift one of them ("lift": true)')
    cfg = doc.get('config') or {}
    cyc_bound = lambda b: (isinstance(b, dict) and 'cycles' in b) or (isinstance(b, str) and re.fullmatch(r'\s*\d+(\.\d+)?\s*(cycles?|clk)\s*', b, re.I))
    meas = [i for i, x in enumerate(doc.get('measures') or []) if isinstance(x, dict) and (cyc_bound(x.get('min')) or cyc_bound(x.get('max')))]
    if meas:   # the page counts cycles on cycleClock, else a clock it finds (a 1-bit row named clk / clock, or a wave of p / n)
        def clockish(items):
            for it in items:
                if isinstance(it, list) and clockish([x for x in it if not isinstance(x, str)]):
                    return True
                if isinstance(it, dict) and (re.search('clk|clock', str(it.get('name', '')), re.I) or str(it.get('wave', ''))[:1] in ('p', 'n', 'P', 'N')):
                    return True
            return False
        if not (cfg.get('cycleClock') in have or clockish(doc.get('signal') or [])):
            out.append(f'measure-no-clock: {at}measures[{meas[0]}]: a bound in cycles on a view with no clock to count them on: the Δ is not '
                       'checked ("? no clock"); add the clock to the view, or set cycleClock')
    if cfg.get('theme') in (None, 'auto'):
        sigs = []
        def walk(items):
            for it in items:
                if isinstance(it, list):
                    walk(it)
                elif isinstance(it, dict):
                    sigs.append(it)
        walk(doc.get('signal') or [])
        hexes = list(dict.fromkeys(k for e in [cfg.get('enumColors')] + [s.get('enumColors') for s in sigs] if isinstance(e, dict)
                                   for k, v in e.items() if isinstance(v, str) and HEX.fullmatch(v)))
        if hexes:
            out.append(f'enum-colors-hex: {at}config.enumColors: a hex fill ({", ".join(hexes[:4])}{", …" if len(hexes) > 4 else ""}) is the same in the dark '
                       'theme, under a light text there; the tokens c3…c9 follow the theme')
    return out


def fmt_t(ps):
    for f, u in ((1e12, 's'), (1e9, 'ms'), (1e6, 'us'), (1e3, 'ns')):
        if abs(ps) >= f:
            return f'{ps / f:g}{u}'
    return f'{ps:g}ps'


def convert(a: argparse.Namespace) -> dict:
    """Resolved options -> WaveJSON dict: the signals read, clock-sampled or exact, grouped, then the extensions."""
    rd = open_reader(a)
    specs, marks, t_from, t_to = collect_specs(a, rd)
    sig_json, doc = (clock_mode if a.clock else exact_mode)(a, rd, specs, t_from, t_to)
    signal_settings(a, specs, sig_json)
    out, scopes = group(a, rd, specs, sig_json)
    if scopes:
        doc['scopes'] = scopes
    doc = {'signal': out, **doc, 'config': {'hscale': a.hscale, **a.wave_config}}
    by_id = {id(j): p for p, j in sig_json.items()}
    a.row_abs = [(r, by_id[i]) for r, i in row_items(out) if i in by_id]   # (the row as the page names it, its dump path): "compare"
    finish(a, rd, doc, specs, marks, t_from, t_to)
    a.cycle_window = cycle_window(a, rd, doc, specs, t_from, t_to)
    a.lint = lint(doc, a, getattr(a, 'lint_at', None) or (f'views.{a.view}' if getattr(a, 'view', None) else None))
    for w in a.lint:
        print(f'{a.prog if hasattr(a, "prog") else "vcd2wavedrom"}: lint: {w}', file=sys.stderr)
    return doc


def write_lint_json(path, obj, tool='vcd2wavedrom'):
    """--lint-json (here and mkhtml.py): obj as JSON into the file (- stdout)."""
    text = json.dumps(obj, ensure_ascii=False, indent=1) + '\n'
    if path == '-':
        sys.stdout.write(text)
        return
    try:
        with open(path, 'w', encoding='utf-8') as f:
            f.write(text)
    except OSError as e:
        sys.exit(f'{tool}: cannot write {path}: {e.strerror}')


def main():
    """The command line: options, conversion, the WaveJSON text to --out or stdout (--lint-json: the warnings as JSON, P-23)."""
    a = options()
    if a.lint_json == '-' and not a.out:
        sys.exit('vcd2wavedrom: --lint-json - writes on stdout, where the WaveJSON goes without --out: give --out, or a file')
    try:
        doc = convert(a)
    except WaveError as e:   # a script reading --lint-json gets an object on a failure too (the text on stderr, exit 1)
        if a.lint_json:
            msg = str(e)
            write_lint_json(a.lint_json, {'count': 0, 'warnings': [], 'error': msg if msg.startswith('vcd2wavedrom:') else f'vcd2wavedrom: {msg}'})
        raise
    if a.lint_json:
        write_lint_json(a.lint_json, {'count': len(a.lint), 'warnings': [lint_item(w) for w in a.lint]})
    text = wavejson.dumps(doc) + '\n'
    if a.out:
        with open(a.out, 'w', encoding='utf-8') as f:
            f.write(text)
        print(f'vcd2wavedrom: {wavejson.count(doc["signal"])} signals -> {a.out}', file=sys.stderr)
    else:
        sys.stdout.write(text)


if __name__ == '__main__':
    run_main(main, 'vcd2wavedrom')
