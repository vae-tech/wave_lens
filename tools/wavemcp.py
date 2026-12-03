#!/usr/bin/env python3
"""wavemcp.py — the WaveLens tools as an MCP server (Model Context Protocol, JSON-RPC over stdio) for an AI agent.

An agent asks questions of a dump (VCD, or FST read by the sva CLI by its parts, else through fst2vcd) and gets short
answers instead of reading the dump: the scopes and their signals (wave_scopes, wave_signals), values at a time, changes in a window, a clock-sampled table, searches by an SV expression or sequence
(the sva engine), aggregates, SystemVerilog assertions checked over the dump with their first failures, two dumps
compared change by change (wave_diff: sva diff, streamed) or a window of one cut out (wave_cut), and a viewer
page (or the WaveJSON) of a window for a person. The dump is read once per server (the declarations and the change counts); a
signal's transitions when a tool first needs it, then kept. The agent marks a page up for the person with the viewer's
commands (view_edit: bookmarks with a text, arrows, markers, expressions, groups, highlight, colours, cursor, window; tools/viewedit.py
has them) and reads what is there (view_get): live in their browser once view_live has connected the page (an HTTP
server of this process on 127.0.0.1, from port 8742 or WAVELENS_LIVE_PORT on, its key in ~/.cache/wavelens/live-token),
else in the page's file (a live page that does not take a command in 4 s too). The server holds at most 4 million value changes
(WAVELENS_MCP_CHANGES), the dump asked longest ago goes first. A .vcd / .fst open in VS Code (the extension in vscode/ connects its tabs to the link that
~/.cache/wavelens/live/<port>.json announces, and opens a dump that view_live asks for) is live only. Times are ns in and out (a number), or a text with a unit as the viewer reads one
("2.5us", "100NS"); signal names are full paths, paths under "scope", or a unique tail of a path ("PSEL", "u_regs.PSEL").
Enum labels come from the dump and from the types file beside it (tb.vcd -> tb.types.json; "types", "no_types"). An
argument a tool does not take is an error; a sibling tool's name is taken for its own ("signal" for "signals", "times" for
"at", "text" for "source").
A request or an argument of a wrong shape gets an error answer and the session goes on; the programs the server starts
get /dev/null as stdin (stdin and stdout are the protocol).

  claude mcp add wavelens -- python3 -I /path/to/wavelens/tools/wavemcp.py      # Claude Code
  codex mcp add wavelens -- python3 -I /path/to/wavelens/tools/wavemcp.py       # Codex CLI
  claude mcp add wavelens -- python3 -I /path/to/wavelens/tools/wavemcp.py --lean   # the short tool list (a third fewer characters)
  wavemcp.py --list                                     # the tools and their input schemas
  wavemcp.py --call wave_info '{"dump": "out/examples/apb/apb.vcd"}'   # one tool from the shell (tests, the benchmark)

Standard library only; the sva CLI as svabuild.py finds it ($WAVELENS_SVA, the build, bin/<os>/sva, PATH).
docs/USAGE.md § "AI agents (MCP)" has the tools; tests/mcp_bench.py measures what they save.
"""
import argparse, atexit, bisect, collections, contextlib, fnmatch, hmac, http.server, io, json, os, queue, re, secrets, shutil, socket, statistics
import subprocess, sys, tempfile, threading, time, traceback, urllib.parse

sys.dont_write_bytecode = True   # a shared checkout stays as it is: -I ignores PYTHONDONTWRITEBYTECODE (AU-WL-003)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))   # -I drops the script dir from sys.path
import dumpscan, svabuild, svtypes, testmarks, vcd2wavedrom, viewedit, wavefind  # noqa: E402
from common import ROOT, WaveError, version  # noqa: E402
import wavelive  # noqa: E402
from wavelive import (BRIDGE, CID_RE, DUMP_RE, LIVE_PORT, LIVE_TIMEOUT, MAX_BODY, Bridge, LiveGone, LiveHandler, LiveLate, bridge, cache_dir,  # noqa: E402,F401
                      has_live_block, live_page, live_token, live_view, open_browser, page_arg, same_file, target, vscode_open)

PROTOCOLS = ('2025-06-18', '2025-03-26', '2024-11-05')
MAX_TEXT = 60000   # characters of one answer: above it the agent is asked to narrow the request
CLOCK_RE = re.compile(r'clk|clock', re.I)
RESET_RE = re.compile(r'rst|reset', re.I)
INSTRUCTIONS = (
    'Waveform (VCD/FST) analysis. Times are ns (numbers) unless a unit is given ("2.5us"). Signal names: full path, '
    'path under "scope", or a unique tail ("PSEL"). Start with wave_info; walk the hierarchy with wave_scopes (a scope\'s '
    'children with their counts, sorted, paged), list a scope\'s signals with wave_signals (own, of a signal, sorted by name / width / '
    'changes / activity in a window, paged); a "scope" the dump has not got is an error that names the scopes near it. A pattern '
    '(* ? any case) in "signals" stays under "scope" and stands for 200 signals at most; ask for '
    'values (wave_values, wave_changes, wave_sample), search with wave_find (an SV expression or sequence on a clock, '
    'or a value / edge of one signal), count with wave_stats, check SystemVerilog assertions with sva_check, compare two runs with wave_diff, see what the other signals do round an expression\'s matches with wave_around. Sampled '
    'values are the ones just before the clock edge, as SVA samples; cycle numbers are the clock\'s rising edges from '
    'the start of the dump (the same as sva_check\'s). Long answers are cut at "limit" ("more", "next_from" / '
    '"next_offset" say how to go on; wave_events: "truncated.next.cursor"). A large VCD (past 64 MB, the answer says so): wave_to_fst once, then the .fst as "dump" (read several times faster). '
    'wave_events finds every occurrence of conditions with N cycles before / after each and their shapes, in one call. wave_tests says which tests of a cocotb run failed, when, and what they expected. wave_page writes a viewer page to show a person; view_edit marks it up for them '
    '(bookmarks with a text, arrows, markers, expressions, groups, highlight, colours, cursor, window), live in their browser after '
    'view_live, else in the page\'s file (they reload it); view_get reads what is there, their own edits too.')


# ---------------- times ----------------
def ps_of(v, what='time'):
    """A time from the agent: a number (ns) or a text with a unit, as the viewer reads one (viewedit.parse_time) -> ps."""
    if v is None or v == '':
        return None
    t = viewedit.parse_time(v, 1000) if isinstance(v, (str, int, float)) else None
    if t is None or not viewedit.finite(t):
        raise WaveError(f'bad {what} {json.dumps(v, ensure_ascii=False)}: a finite number of ns or a text with a unit ("250ns", "2.5us")')
    return float(t)


def ns(ps):
    """ps -> ns as a short number (integers stay integers)."""
    v = round(ps / 1000, 6)
    return int(v) if v == int(v) else v


# ---------------- one dump ----------------
class Wave(vcd2wavedrom.Builtin):
    """A dump read once: the declarations, change counts, start and end; the transitions of a signal read (one pass for
    all the missing ones) when a tool first needs them and kept. stream(), edges() are the converter's built-in reader."""

    def __init__(self, path, types=None):
        if not os.path.isfile(path):
            raise WaveError(f'no such dump: {path}')
        if not dumpscan.available(path):
            raise WaveError(f'{os.path.basename(path)}: an FST is read through fst2vcd (GTKWave) or the sva CLI, and neither is there')
        self.waves, self.scope, self.streams = path, '', {}
        self.stamp = (os.path.getmtime(path), os.path.getsize(path))
        self.decl = dumpscan.read(path, 'count')
        self.t_start, self.t_end = self.decl.t_start, self.decl.t_end
        self.d = dumpscan.Dump()
        self.d.unit_ps, self.have, self.lru = self.decl.unit_ps, set(), collections.OrderedDict()   # lru: the codes held, the latest used last
        self._clocks = None
        self.types, self.type_notes, self.typed = types, [], set()
        if types:
            self.apply_types(types)

    def apply_types(self, path):
        """The enum labels of a types file (tb.types.json beside tb.vcd: Questa's wavelens_types, svtypes.py verilator)
        onto the dump's variables, as mkconfig.py does: a path's entry of the variable's width, or an enum on a wider integer
        (Questa's int enums); the dump's own tables (an FST's) stay."""
        t = svtypes.load(path)
        sigs = [{'path': p, 'width': v.width, 'kind': v.kind, 'enum': v.enum} for p, v in self.decl.vars.items() if v.kind != 'event']
        ne, _, notes, given = svtypes.apply(t, sigs)
        for s in sigs:
            if s['path'] in given and s.get('enum') and not self.decl.vars[s['path']].enum:
                self.decl.vars[s['path']] = self.decl.vars[s['path']]._replace(enum=s['enum'])   # (a namedtuple)
                self.typed.add(s['path'])
        miss = svtypes.missing(t, list(self.decl.vars), set(getattr(self.decl, 'modules', ())) | set(getattr(self.decl, 'scopes', {})))
        self.type_notes = [f'types {os.path.basename(path)}: {n}' for n in t['notes'] + notes +
                           svtypes.fingerprint(t, getattr(self.decl, 'date', None), getattr(self.decl, 'modules', ())) + svtypes.missing_notes(t, miss)]
        self.type_notes.append(f'types {os.path.basename(path)}: labels for {len(self.typed)} signals')

    def held(self):
        return sum(len(self.d.trans.get(c) or ()) for c in self.have)

    def drop(self, keep=(), room=0):
        """The changes held given back, the least used first, until room fits under MAX_CHANGES (keep: these codes stay)."""
        for c in [c for c in self.lru if c not in keep]:
            if self.held() + room <= MAX_CHANGES:
                break
            self.lru.pop(c, None)
            self.have.discard(c)
            self.d.trans.pop(c, None)
            self.streams.clear()

    def load(self, paths):
        want = {c for p in paths for c, _ in self.decl.vars[p].members}
        codes = want - self.have
        if codes:
            # the changes about to be read (the counts read with the header): a server holds a bounded number, the least used go,
            # a request past it is refused with what to do (review 2026-11-22 B-60: 3.8 GB on a 200 MB dump)
            per = {}
            for p in paths:
                for c, _ in self.decl.vars[p].members:
                    if c in codes:
                        per[c] = max(per.get(c, 0), (self.decl.changes.get(p) or 0))
            est = sum(per.values())
            if est > MAX_CHANGES:
                raise WaveError(f'{", ".join(paths[:4])}{" …" if len(paths) > 4 else ""}: {est / 1e6:.1f} M value changes, more than the {MAX_CHANGES / 1e6:g} M the '
                                'server holds: fewer signals, or wave_cut a window (from, to) of the dump into an .fst and ask that')
            for w in list(WAVES.values()):
                if w is not self and w.held() + self.held() + est > MAX_CHANGES:
                    w.lru.clear()
                    w.have.clear()
                    w.d.trans.clear()
                    w.streams.clear()
            self.drop(want, est)
            got = dumpscan.read(self.waves, 'collect', codes)
            self.d.trans.update(got.trans)
            self.have |= codes
        for c in want:
            self.lru.pop(c, None)
            self.lru[c] = None

    def find(self, name, scope=''):
        """A signal by its path, its path under scope, the end of a path, a [msb:lsb] or [bit] select of one (the rule of
        common.pick: vcd2wavedrom.Builtin.find) -> (path, select or None); the shallowest of several said in the answer."""
        return super().find(name, scope, NOTES.append)

    def width(self, path, sl):
        return sl[0] - sl[1] + 1 if sl else self.decl.vars[path].width

    def stream(self, path, sl=None):
        """The converter's stream with a value that did not change left out: a select of a bus changes when its bits do,
        not when the others do (and a dump that writes a value again has no change there)."""
        key = ('wavemcp', path, sl)
        if key not in self.streams:
            out = []
            for t, v in super().stream(path, sl):
                if not out or out[-1][1] != v:
                    out.append((t, v))
            self.streams.pop((path, sl), None)   # (the converter's own copy: one of them kept)
            self.streams[key] = out
        return self.streams[key]

    def edges(self, path, kind, t0, t1, sl=None):
        """The times of the edges (posedge negedge edge) or changes of a signal or a select of it in [t0, t1]."""
        return wavefind.edge_times(self.stream(path, sl), kind, t0, t1)

    def snap(self, t):
        """A time given (ns, rounded) -> the dump's own time when it is one (within a millionth of a step): a page of an
        answer goes on exactly where the last one stopped."""
        u = self.decl.unit_ps
        if t is None or not u:
            return t
        k = round(t / u)   # (a millionth of a step, or the last digits of a double at a large time: check 2026-11-23 M-01)
        return k * u if abs(t - k * u) <= max(u * 1e-6, abs(t) * 4e-16) else t

    def text(self, path, sl, v, radix=None):
        """A normalised value (stream()) -> what the agent reads: 0 1 x z for a bit, the label of a bus (enum, radix)."""
        if v is None:
            return None
        var = self.decl.vars[path]
        if var.kind in dumpscan.TEXT_KINDS or self.width(path, sl) == 1:
            return v
        return vcd2wavedrom.label(v, self.width(path, sl), None if sl else var.enum, radix)

    def expand(self, names, scope=''):
        """A * or ? pattern among the names -> every signal under the scope (the dump's own $scope chain, check_scope) it matches
        (its full path, or its path under the scope; no scope: a full path or the end of one), in the dump's order; none: an
        error; more than PATTERN_MAX: an error that says so (review 2026-11-22 B-66). A pattern never leaves its scope (review
        2026-12-01 B-23: "*clk*" under top.al1 answered every clock of the dump)."""
        out, G = [], dumpscan.glued
        sc = None
        for n in names:
            if not isinstance(n, str) or not re.search(r'[*?]', n):
                out.append(n)
                continue
            if scope and sc is None:
                sc = check_scope(self, scope)
            rx = [re.compile(''.join('.*' if c == '*' else '.' if c == '?' else re.escape(c) for c in G(p)) + r'\Z', re.I | re.S)
                  for p in ((n,) if sc else (n, f'*.{n}'))]
            pool = self.decl.under(sc) if sc else self.decl.vars
            cut = len(sc.path) + 1 if sc else 0
            hit = [p for p in pool if self.decl.vars[p].kind != 'event' and any(x.match(G(p)) or cut and x.match(G(p[cut:])) for x in rx)]
            if not hit:
                raise WaveError(f'"{n}": no signal matches' + (f' under {sc.path}' if sc else ''))
            if len(hit) > PATTERN_MAX:
                raise WaveError(f'"{n}" matches {len(hit)} signals' + (f' under {sc.path}' if sc else '') +
                                f', at most {PATTERN_MAX}: a narrower pattern, or a scope (wave_signals lists them in pages)')
            out += hit
        return list(dict.fromkeys(out))

    def signals(self, names, scope=''):
        """The signals asked for (a list, or a text with commas) -> (the names as given, [(path, select)]), loaded. Of
        several, one not found is left out and named in the answer's "missing" (all of them not found: the error). In a
        text, a [ after a space belongs to the name before it ("b [1]": the dump's own spelling of a bit, review 2026-12-01
        B-39)."""
        if isinstance(names, str):
            names = [n for n in re.split(r'\s*,\s*|\s+(?!\[)', names.strip()) if n]
        names = [re.sub(r'\s+\[', '[', n.strip()) if isinstance(n, str) else n for n in (names if isinstance(names, list) else [names])]
        if not names:
            raise WaveError('no signals given')
        names = self.expand(names, scope)
        got, errs = [], []
        for n in names:
            try:
                p, sl = self.find(n, scope)
                if self.decl.vars[p].kind == 'event':
                    raise WaveError(f'"{n}" is an event: it has no value')
                got.append((n, (p, sl)))
            except WaveError as e:
                errs.append(str(e))
        if errs and (len(names) == 1 or not got):
            raise WaveError('; '.join(errs))
        MISSING.extend(errs)
        self.load([p for _, (p, _) in got])
        return [n for n, _ in got], [r for _, r in got]

    def one(self, name, scope=''):
        """One signal ("signal" of wave_find, of an event) -> (path, select), loaded; a pattern of several is refused in words
        (review 2026-12-01 B-33: a ValueError of an unpacking)."""
        _, res = self.signals([name], scope)
        if len(res) != 1:
            shown = ', '.join(p for p, _ in res[:6]) + (f' … (+{len(res) - 6})' if len(res) > 6 else '')
            raise WaveError(f'"{name}" is {len(res)} signals ({shown}): "signal" is one, by its name or a pattern of one')
        return res[0]

    def clocks(self):
        """[(path, period ps, first rising edge ps, rising edges)] of the 1-bit *clk* / *clock* signals that toggle, one
        per net: the same id code in several scopes (one net) is listed once, at its shortest path; two clocks with edges
        alike are two."""
        if self._clocks is None:
            cand = [p for p, v in self.decl.vars.items() if v.width == 1 and v.kind != 'event' and CLOCK_RE.search(p.rsplit('.', 1)[-1])
                    and (self.decl.changes.get(p) or 0) >= 3]
            cand.sort(key=lambda p: (-(self.decl.changes.get(p) or 0), p.count('.'), p))
            cand = cand[:24]
            # a clock past what the server holds (a dump of a gigabyte): its period from its count over the dump's time, not read
            # (wave_info refused the whole dump: check 2026-11-23 M-04); the others read as many at once as fit
            big = {p for p in cand if (self.decl.changes.get(p) or 0) > MAX_CHANGES // 4}
            small = [p for p in cand if p not in big]
            try:
                self.load(small)
            except WaveError:
                small = [p for p in small if not self._try_load(p)]
                big |= set(small)
            self.estimated = set()
            seen, out = {}, []
            for p in sorted(cand, key=lambda p: (p.count('.'), p)):
                key = tuple(self.decl.vars[p].members)   # the dump's id codes: an alias is the same net
                if p in big:
                    if key in seen:
                        continue
                    seen[key] = p
                    n = (self.decl.changes.get(p) or 0) // 2
                    out.append((p, (self.t_end - self.t_start) / n if n else 0, None, n))
                    self.estimated.add(p)
                    continue
                rises = self.edges(p, 'posedge', float('-inf'), float('inf'))
                if len(rises) < 2:
                    continue
                if key in seen:
                    continue
                seen[key] = p
                out.append((p, statistics.median(b - a for a, b in zip(rises, rises[1:])), rises[0], len(rises)))
            self._clocks = out
        return self._clocks

    def _try_load(self, p):
        """Read one signal if the server can hold it -> whether it is read."""
        try:
            self.load([p])
            return True
        except WaveError:
            return False

    def clock_for(self, clock, scope, near=()):
        """The clock to sample on: the one named, else the clock nearest to the signals (the longest common scope)."""
        if clock:
            p, sl = self.find(clock, scope)
            if sl or self.decl.vars[p].width != 1:
                raise WaveError(f'the clock "{clock}" is not a 1-bit signal')
            self.load([p])
            return p
        cl = self.clocks()
        if not cl:
            raise WaveError('no clock found (a 1-bit *clk* / *clock* that toggles): give "clock"')
        def common(a, b):
            n = 0
            for x, y in zip(a.split('.'), b.split('.')):
                if x != y:
                    break
                n += 1
            return n
        ref = list(near) or ([scope] if scope else [])
        return max(cl, key=lambda c: (sum(common(c[0], r) for r in ref), c[3]))[0]

    def at(self, st, t, before=False):
        """The value of a stream at t: after the changes at t, or (before) the one just before them."""
        i = (bisect.bisect_left(st, (t, '')) if before else bisect.bisect_right(st, (t, '\uffff'))) - 1
        return st[i][1] if i >= 0 else None


WAVES = {}
PATTERN_MAX = 200   # the signals one pattern of "signals" may stand for
MAX_CHANGES = int(os.environ.get('WAVELENS_MCP_CHANGES') or 4_000_000)   # the value changes the server holds, of all its dumps
MAX_WAVES = 6   # the dumps it holds the headers of
NOTES = []   # the names a tool resolved by a guess (the shallowest of several): said in its answer
MISSING = []   # the names of several that were not found: said in the answer, the others answered


def stamp(p):
    return (os.path.getmtime(p), os.path.getsize(p)) if p and os.path.isfile(p) else (None, None)


def wave(path, a=None):
    """The cached Wave of a dump (read again when the file or its types file changed). The enum labels of the types file
    beside it (tb.vcd -> tb.types.json, svtypes.beside) are applied as mkconfig.py does: "types" another file, "no_types"
    none."""
    if not path:
        raise WaveError('"dump" is required: the path of a VCD or FST')
    key = os.path.abspath(os.path.expanduser(str(path)))
    a = a or {}
    types = None if a.get('no_types') else os.path.abspath(os.path.expanduser(str(a['types']))) if a.get('types') else svtypes.beside(key)
    if types and not os.path.isfile(types):
        raise WaveError(f'"types": no such file: {types}')
    w = WAVES.pop((key, types), None)
    if w is None or w.stamp != stamp(key) or w.tstamp != stamp(types):
        w = Wave(key, types)
        w.tstamp = stamp(types)
    WAVES[(key, types)] = w   # the latest used last
    while len(WAVES) > MAX_WAVES:
        WAVES.pop(next(iter(WAVES)))
    big_vcd(key)
    if isinstance(a.get('scope'), str) and a['scope']:   # every tool's "scope": one the dump has (review 2026-12-01 B-24), its dot at the end dropped (B-34)
        a['scope'] = check_scope(w, a['scope']).path
    return w


def check_scope(w, scope):
    """A "scope" -> its dumpscan.Scope (None: none given), from the dump's own $scope chain (an escaped scope one part, an
    empty one a scope too); one the dump has not got: an error that names what is near it (dumpscan.check_scope)."""
    try:
        return dumpscan.check_scope(w.decl, scope)
    except WaveError as e:
        if ' is a signal' in str(e):   # (B-26: the hint named the path asked as what there is)
            raise WaveError(f'{e} (wave_signals "of": "{str(scope).rstrip(".")}" lists the signals of its scope)') from None
        raise


BIG_VCD = 64 << 20   # a VCD past this: its FST is said, once a call (the tools read an FST's counts natively, and only the signals asked)


def big_vcd(path):
    """A large VCD: the FST beside it (newer) said to be used instead, or wave_to_fst to make one (review 2026-11-21 I-05)."""
    if not path.lower().endswith('.vcd') or os.path.getsize(path) < BIG_VCD:
        return
    base = os.path.splitext(path)[0]   # its FST beside it in either case (UP.VCD, UP.FST: review B-16)
    fst = next((x for x in (base + '.fst', base + '.FST') if os.path.isfile(x)), base + '.fst')
    size = f'{os.path.getsize(path) >> 20} MB'
    if os.path.isfile(fst) and os.path.getmtime(fst) >= os.path.getmtime(path):
        NOTES.append(f'{os.path.basename(path)} is a large VCD ({size}): give its FST ({os.path.basename(fst)}, beside it) as "dump", read several times faster')
    else:
        NOTES.append(f'{os.path.basename(path)} is a large VCD ({size}): wave_to_fst makes its FST once, then give that as "dump" '
                     '(read several times faster: its counts natively, only the signals asked)')


def window(w, a):
    t0 = w.snap(ps_of(a.get('from'), 'from'))
    t1 = w.snap(ps_of(a.get('to'), 'to'))
    t0 = w.t_start if t0 is None else t0
    t1 = w.t_end if t1 is None else t1
    if t1 < t0:
        raise WaveError(f'"to" ({ns(t1)}) is before "from" ({ns(t0)})')
    if t0 > w.t_end or t1 < w.t_start:
        raise WaveError(f'the window {ns(t0)} … {ns(t1)} ns is outside the dump ({ns(w.t_start)} … {ns(w.t_end)} ns)')
    return t0, t1


def offset(a):
    """A listing's "offset": 0 or more (a negative one was 0 without a word: review 2026-12-02 M-10)."""
    n = a.get('offset')
    if n is not None and (not isinstance(n, int) or isinstance(n, bool) or n < 0):
        raise WaveError('"offset" is a whole number, 0 or more')
    return n or 0


def limit(a, default, top=10000):
    n = a.get('limit', default)
    if not isinstance(n, int) or isinstance(n, bool) or n < 1:
        raise WaveError('"limit" is a positive number')
    return min(n, top)


# ---------------- the tools ----------------
INFO_SCOPES = 40   # the scopes wave_info lists at most (three levels, breadth first); wave_scopes lists the rest
ACTIVE_MAX = 400   # the signals whose changes in a window wave_signals counts at most (each one read; wave_events' bound)


def info_scopes(d):
    """wave_info's scopes: the levels 1, 2, 3 of the tree breadth first while 40 rows hold them (review 2026-12-01 B-27: one
    sort by name let a wide third level hide second-level scopes), listed in the tree's order as [path, its signals with the
    scopes under]; -> (rows, {path: its child scopes not listed}). Empty scopes too, an escaped scope as the reader read it
    (B-28)."""
    tree = d.tree()
    level = {}
    for x in tree:
        level.setdefault(len(x.parts), []).append(x)
    keep = set()
    for n in (1, 2, 3):
        for x in level.get(n, ()):
            if len(keep) >= INFO_SCOPES:
                break
            if n == 1 or x.parent in keep:
                keep.add(x.path)
    shown = collections.Counter(x.parent for x in tree if x.path in keep)
    rows = [[x.path, x.all] for x in tree if x.path in keep]
    hidden = {x.path: x.scopes - shown[x.path] for x in tree if x.path in keep and x.scopes > shown[x.path]}
    return rows, hidden


def t_info(a):
    w = wave(a.get('dump'), a)
    d = w.decl
    tree = d.tree()
    rows, hidden = info_scopes(d)
    left = len(tree) - len(rows)
    sig = [p for p, v in d.vars.items() if v.kind != 'event']
    al = dumpscan.nets(d)
    out = {'file': os.path.basename(w.waves), 'unit': 'ns', 'resolution_ns': ns(d.unit_ps),
           'start': ns(w.t_start), 'end': ns(w.t_end), 'signals': len(sig),
           # a net under several paths counted once (review 2026-12-01 B-35: a clock under three paths was three times its changes)
           'changes': sum(d.changes.get(p) or 0 for p in sig if p not in al),
           **({'events': len(d.vars) - len(sig)} if len(sig) < len(d.vars) else {}),
           **({'aliases': sum(1 for p in sig if p in al)} if any(p in al for p in sig) else {}),
           'scopes': rows + ([['…', left]] if left else []),
           'scopes_total': len(tree), 'depth': max((len(x.parts) for x in tree), default=0),
           **({'scopes_hidden': hidden} if hidden else {}),
           'clocks': [{'name': p, 'period': ns(per), 'mhz': round(1e6 / per, 3) if per else None, 'first_rise': ns(t0) if t0 is not None else None,
                       'rises': n, **({'estimated': 'from its count over the dump (too many changes to read here: wave_cut a window)'}
                                      if p in getattr(w, 'estimated', ()) else {})}
                      for p, per, t0, n in w.clocks()[:8]],
           'resets': sorted((p for p, v in d.vars.items() if v.width == 1 and v.kind != 'event' and RESET_RE.search(p.rsplit('.', 1)[-1])),
                            key=lambda p: (p.count('.'), p))[:6]}
    if left:
        NOTES.append(f'scopes: {len(rows)} of {len(tree)} listed (three levels, breadth first): wave_scopes lists the others, '
                     '"scopes_hidden" says under which')
    if w.types:
        out['types'] = os.path.basename(w.types)
        NOTES.extend(w.type_notes)
    return out


def fit(out, key, rows, off, n):
    """out[key] = the rows from off on, at most n and no more than one answer holds (MAX_TEXT less 2000 for its notes); the
    rest said by "next_offset", and "cut" when the size stopped it (review 2026-12-01 B-25: a page too long was refused whole)."""
    room = MAX_TEXT - 2000 - len(compact(out)) - len(key) - 80   # (and next_offset, cut)
    page, size = [], 0
    for r in rows[off:off + n]:
        size += len(compact(r)) + 1
        if size > room and page:
            break
        page.append(r)
    out[key] = page
    if off + len(page) < len(rows):
        out['next_offset'] = off + len(page)
        if len(page) < n:
            out['cut'] = "the answer's size"
    return out


def t_scopes(a):
    """wave_scopes: the scopes under a scope (none: the top ones), level by level (review 2026-12-01 M-02)."""
    w = wave(a.get('dump'), a)
    d = w.decl
    sc = check_scope(w, a.get('scope'))
    pat = a.get('pattern')
    sort = a.get('sort') or 'decl'
    rows = dumpscan.scope_rows(d, sc, a.get('depth', None if pat else 1), pat, a.get('kind'), sort, a.get('desc'), a.get('empty') is not False)
    h = dumpscan.scope_head(d, sc)
    out = {'scope': sc.path if sc else None, **({'kind': sc.kind} if sc else {}), 'own': h['own'], 'all': h['all'], 'changes': h['changes'],
           **({'events': h['events']} if h['events'] else {}), 'parents': ['.'.join(sc.parts[:i]) for i in range(1, len(sc.parts))] if sc else [],
           **({'sort': sort} if sort != 'decl' else {}), 'total': len(rows), 'columns': ['path', 'kind', 'own', 'all', 'scopes', 'changes']}
    return fit(out, 'scopes', [[rel, x.kind, x.own, x.all, x.scopes, x.changes] for rel, x in rows], offset(a), limit(a, 200))


def window_counts(w, paths, a):
    """The changes of each path within "from" … "to" (after the changes at "from", up to and with "to": wave_changes' count),
    read for ACTIVE_MAX signals at most -> ({path: count}, [from, to] in ns)."""
    t0, t1 = window(w, a)
    sig = [p for p in paths if w.decl.vars[p].kind != 'event']
    if len(sig) > ACTIVE_MAX:
        raise WaveError(f'{len(sig)} signals to count the changes of in a window, at most {ACTIVE_MAX} (each one is read): narrow them '
                        '("own", "pattern", "width", "kind", a scope further down), or no "from" / "to" (the whole dump\'s counts)')
    w.load(sig)
    out = {}
    for p in sig:
        st = w.stream(p)
        out[p] = bisect.bisect_right(st, (t1, '￿')) - bisect.bisect_right(st, (t0, '￿'))
    return out, [ns(t0), ns(t1)]


def t_signals(a):
    w = wave(a.get('dump'), a)
    d = w.decl
    sc = check_scope(w, a.get('scope'))
    of, own = a.get('of'), a.get('own')
    if of:   # a base signal -> its own scope's signals (review 2026-12-01 M-03): an alias's is its own path's, not its net's first
        p, _ = w.find(str(of), sc.path if sc else '')
        up = d.vars[p].scope
        sc, of = (d.scope('.'.join(up)) if up else None), p
        own = True if own is None else own
    sort = a.get('sort') or 'decl'
    paths = dumpscan.select_signals(d, sc, bool(own), a.get('depth'), a.get('pattern'), a.get('width'), a.get('kind'), a.get('aliases') or 'all')
    win = a.get('from') is not None or a.get('to') is not None
    counts, span = window_counts(w, paths, a) if win else (None, None)
    if a.get('active'):   # the ones that change (in the window when one is given)
        paths = [p for p in paths if (counts.get(p) if win else d.changes.get(p))]
    out = {'total': len(paths), 'scope': sc.path if sc else None}
    if of:
        out['of'] = of
    if sc:   # the scope's own counts whatever the filters: what is below is seen without another call
        h = dumpscan.scope_head(d, sc)
        out.update(own=h['own'], all=h['all'], scopes=h['scopes'])
    if a.get('count'):
        return out
    if sort != 'decl':
        out['sort'] = sort
    if span:
        out['window'] = span
    out['columns'] = ['path', 'width', 'changes', 'extra']
    rows = dumpscan.signal_rows(d, paths, sc, sort, a.get('desc'), counts, a.get('aliases') == 'mark')
    return fit(out, 'signals', rows, offset(a), limit(a, 200))


def check_radix(radix):
    if radix is not None and radix not in viewedit.RADIX and not re.fullmatch(r's?q\d+', str(radix)):
        raise WaveError(f'"radix": {", ".join(viewedit.RADIX)} or q8 / sq15 (fixed point), not {json.dumps(radix)[:40]}')


def t_values(a):
    w = wave(a.get('dump'), a)
    scope, radix = a.get('scope') or '', a.get('radix')
    at = a.get('at')
    times = at if isinstance(at, list) else [at]
    if not times or times == [None]:
        raise WaveError('"at" is required: a time or a list of times')
    if len(times) > 200:
        raise WaveError('"at": 200 times at most (wave_sample gives a value per clock cycle)')
    check_radix(radix)
    if a.get('side') not in (None, 'before', 'after'):
        raise WaveError(f'"side": before or after, not {json.dumps(a["side"])[:40]}')
    names, res = w.signals(a.get('signals'), scope)
    before = a.get('side') == 'before'
    rows, out = [], []
    for t in times:
        tp = w.snap(ps_of(t))
        rows.append([ns(tp)] + [w.text(p, sl, w.at(w.stream(p, sl), tp, before), radix) for p, sl in res])
        if not w.t_start <= tp <= w.t_end:
            out.append(ns(tp))
    d = {'unit': 'ns', 'side': 'before' if before else 'after', 'columns': ['t'] + list(names), 'rows': rows}
    if out:
        d['notes'] = [f'{", ".join(map(str, out[:5]))}{" …" if len(out) > 5 else ""} ns: outside the dump ({ns(w.t_start)} … {ns(w.t_end)} ns): '
                      'nothing there, past its end the last value held']
    return d


def t_changes(a):
    w = wave(a.get('dump'), a)
    scope, radix = a.get('scope') or '', a.get('radix')
    check_radix(radix)
    t0, t1 = window(w, a)
    n = limit(a, 50)
    names, res = w.signals(a.get('signals'), scope)
    out = {'unit': 'ns', 'from': ns(t0), 'to': ns(t1), 'signals': {}}
    for name, (p, sl) in zip(names, res):
        st = w.stream(p, sl)
        lo, hi = bisect.bisect_right(st, (t0, '\uffff')), bisect.bisect_right(st, (t1, '\uffff'))
        ch = st[lo:hi]
        e = {'initial': w.text(p, sl, w.at(st, t0), radix), 'count': len(ch),
             'changes': [[ns(t), w.text(p, sl, v, radix)] for t, v in ch[:n]]}
        if len(ch) > n:   # "from" is the value after the changes at that time: the next page from the last change given
            e['more'] = len(ch) - n
            e['next_from'] = ns(ch[n - 1][0])
        out['signals'][name] = e
    return out


def t_sample(a):
    w = wave(a.get('dump'), a)
    scope, radix = a.get('scope') or '', a.get('radix')
    t0, t1 = window(w, a)
    n = limit(a, 100)
    names, res = w.signals(a.get('signals'), scope)
    clk = w.clock_for(a.get('clock'), scope, [p for p, _ in res])
    edge = CLK_EDGE.get(a.get('edge'), a.get('edge') or 'posedge')
    if edge not in ('posedge', 'negedge', 'edge'):
        raise WaveError('"edge" is posedge, negedge or edge')
    allt = w.edges(clk, edge, float('-inf'), float('inf'))
    lo, hi = bisect.bisect_left(allt, t0), bisect.bisect_right(allt, t1)
    only = a.get('only_changes', True)
    sts = [w.stream(p, sl) for p, sl in res]
    rows, prev, kept, nxt = [], None, 0, None
    for c in range(lo, hi):
        t = allt[c]
        vals = [w.text(p, sl, w.at(st, t, True), radix) for (p, sl), st in zip(res, sts)]
        if only and vals == prev:
            continue
        prev = vals
        kept += 1
        if len(rows) < n:
            rows.append([c, ns(t)] + vals)
        elif nxt is None:
            nxt = t   # the first row left out: the next page starts with it (it differs from the row before it)
    out = {'unit': 'ns', 'clock': clk, 'edge': edge, 'sampled': 'just before the edge', 'cycles': hi - lo,
           'first_cycle': lo, 'columns': ['cycle', 't'] + list(names), 'rows': rows}
    if only:
        out['only_changes'] = True
    if kept > len(rows):
        out['more'] = kept - len(rows)
        out['next_from'] = ns(nxt)
    return out


bits_value = wavefind.bits_value   # (tests, the bench)


def find_values(w, a, scope):
    """wave_find's values (P-25): the signals whose values each match's row carries -> (their names, the value at t:
    before, as a clock samples them, or after the changes at t)."""
    if not a.get('values'):
        return [], None
    names, res = w.signals(a['values'], scope)
    sts = [w.stream(p, sl) for p, sl in res]
    return list(names), lambda t, before: [w.text(p, sl, w.at(st, t, before), a.get('radix')) for (p, sl), st in zip(res, sts)]


def t_find(a):
    w = wave(a.get('dump'), a)
    scope = a.get('scope') or ''
    t0, t1 = window(w, a)
    n = limit(a, 20)
    if a.get('expr'):
        meas = a.get('measure') is not None or a.get('count') is not None
        out = find_expr(w, a, scope, t0, t1, MAX_MATCHES if meas else n)   # measured: every match (the stretches they make)
        hits, cyc = out.pop('_hits'), out.pop('_cyc', None)
        if meas:
            out['rows'] = out['rows'][:n]
            out.pop('more', None)
            out.pop('next_from', None)
            if out['matches'] > len(out['rows']):
                out['more'] = out['matches'] - len(out['rows'])
                if out['rows']:
                    out['next_from'] = f'{hits[len(out["rows"]) - 1][1] + 1:.0f}ps'
            trunc = None
            if out['matches'] > len(hits):   # the engine listed the first MAX_MATCHES: the measures are of them (B-09)
                trunc = {'matches': len(hits), 'of': out['matches'], 'to': ns(hits[-1][3]) if hits else None}
                NOTES.append(f'measures: of the first {len(hits)} of {out["matches"]} matches (to {trunc["to"]} ns): narrow from / to')
            out.update(expr_measures(w, a, out.get('scope') or scope, hits, cyc, t0, t1, n, trunc))
        return out
    if a.get('measure') is not None or a.get('count') is not None:   # (dropped without a word: review 2026-12-02 M-01)
        raise WaveError('"measure" and "count" measure an expression\'s matches: give "expr", not "signal"')
    if not a.get('signal'):
        raise WaveError('give "expr" (an SV expression or sequence, sampled on a clock) or "signal" with "edge" or "value"')
    p, sl = w.one(a['signal'], scope)
    st, width = w.stream(p, sl), w.width(p, sl)
    vnames, vals = find_values(w, a, scope)   # at t, after its changes: as the cursor there shows them
    if a.get('value') is not None:
        want = str(a['value'])
        hits = wavefind.value_times(st, want, width, t0, t1, lambda v: w.text(p, sl, v, a.get('radix')))   # the rules of a bookmark "at"
        rows = []
        for t in hits[:n]:
            j = bisect.bisect_right(st, (t, '\uffff'))
            end = st[j][0] if j < len(st) else None
            rows.append([ns(t), ns(end - t) if end is not None else None] + (vals(t, False) if vals else []))
        out = {'unit': 'ns', 'signal': a['signal'], 'value': want, 'matches': len(hits), 'columns': ['t', 'lasts'] + vnames, 'rows': rows}
    else:
        edge = wavefind.EDGES.get(a.get('edge') or 'change')
        if not edge:
            raise WaveError('"edge" is rise, fall or change')
        ts = w.edges(p, edge, t0, t1, sl)
        out = {'unit': 'ns', 'signal': a['signal'], 'edge': a.get('edge') or 'change', 'matches': len(ts)}
        if vals:   # a table: a row per edge with the values at it
            out.update(columns=['t'] + vnames, rows=[[ns(t)] + vals(t, False) for t in ts[:n]])
        else:
            out['times'] = [ns(t) for t in ts[:n]]
        hits = ts
    if len(hits) > n:
        out['more'] = len(hits) - n
    return out


def run_sva(w, files, extra, scope, a, t0=None, t1=None, args=()):
    """sva eval of the files (+ a text) in scope, args more of its options -> (results dict or None, stderr lines)."""
    exe = svabuild.find_bin(a.get('sva_bin'))
    if not exe:
        raise WaveError('no sva CLI (make sva-build, or bin/<os>-x86_64/sva): the assertions need it')
    with tempfile.TemporaryDirectory(prefix='wavemcp-') as d:
        srcs = []
        for f in files:
            f = os.path.expanduser(str(f))
            if not os.path.isfile(f):
                raise WaveError(f'no such file: {f}')
            srcs.append(f)
        if extra:
            q = os.path.join(d, 'inline.sv')
            with open(q, 'w', encoding='utf-8') as fh:
                fh.write(extra if extra.endswith('\n') else extra + '\n')
            srcs.append(q)
        if not srcs:
            raise WaveError('give "files" (SystemVerilog files with assertions) or "source" (assertions as text)')
        out = os.path.join(d, 'r.json')
        cmd = [exe, 'eval', '--waves', w.waves, '--out', out]
        if scope:
            cmd += ['--scope', scope]
        for s in srcs:
            cmd += ['--sva', s]
        if t0 is not None and t0 > w.t_start:
            cmd += ['--from', f'{ns(t0)}ns']
        if t1 is not None and t1 < w.t_end:
            cmd += ['--to', f'{ns(t1)}ns']
        defs = a.get('defines') or {}
        for k, v in defs.items() if isinstance(defs, dict) else [(d, None) for d in defs]:   # {"X": 1} or ["X=1", "Y"]
            cmd += ['-D', f'{k}={v}' if v not in (None, '') else str(k)]
        if a.get('resolve'):
            cmd += ['--resolve', a['resolve']]
        r = subprocess.run(cmd + list(args), capture_output=True, text=True, stdin=subprocess.DEVNULL)   # stdin is the protocol
        msgs = [l.replace(d + os.sep, '') for l in r.stderr.splitlines() if l.strip() and not re.match(r'sva: \d+ assertions over', l)]
        res = None
        if os.path.isfile(out):
            with open(out, encoding='utf-8') as fh:
                res = json.load(fh)
        return res, msgs


def default_scope(w, near=()):
    """The scope for SVA names: the common scope of the signals given, else the top module."""
    paths = [list(w.decl.vars[p].scope) if p in w.decl.vars else svabuild.split_path(p)[:-1] for p in near]   # the dump's own chain
    if paths:
        common = paths[0]
        for q in paths[1:]:
            common = [x for x, y in zip(common, q) if x == y][:len(common)]
        if common:
            return '.'.join(common)
    tops = sorted({svabuild.split_path(p)[0] for p in w.decl.vars})
    return tops[0] if len(tops) == 1 else ''


FIND_EDGES = ('posedge', 'negedge', 'edge')
MAX_MATCHES = 10 ** 6   # an expression's matches listed by sva eval at most (all counted): what a window of them reads


def find_expr(w, a, scope, t0, t1, n):
    """An expression's matches (sva eval of a cover) -> wave_find's answer; its "_hits" (start cycle, start ps, end
    cycle, end ps) of the first n, in ps (the callers' windows: a time in ns read back shifts an edge, review 2026-11-21
    B-06), popped by the callers that answer something else."""
    expr = str(a['expr']).strip().rstrip(';')
    if a.get('signal') is not None:
        raise WaveError('"expr" or "signal", not both (a signal\'s edges or value: "signal"; an expression: "expr")')
    edge = CLK_EDGE.get(a.get('edge'), a.get('edge') or 'posedge')
    if edge not in FIND_EDGES:
        raise WaveError(f'"edge" of an expression\'s clock: {", ".join(FIND_EDGES)}, not {edge!r}')
    near, labels = [], []   # the clock nearest the expression's own signals (as wave_sample picks one), not the busiest (B-16)
    for x in dict.fromkeys(EXPLAIN_SIGS.findall(re.sub(r'\$\w+|\d+\'[sS]?[bBhHdDoO][0-9a-fA-FxXzZ_]+', ' ', expr))):
        try:
            near.append(w.find(x, scope)[0])
        except WaveError:
            labels.append(x)
    # a name that is no signal but a state of one (state == DATA): its code, as the answers print and wave_find "value"
    # takes it — of the expression's signals' enums, else of any in the dump when one code only (B-13)
    consts = {}
    for x in labels:
        codes = {c for p in near for c, lb in (w.decl.vars[p].enum or {}).items() if lb == x}
        codes = codes or {c for v in w.decl.vars.values() for c, lb in (v.enum or {}).items() if lb == x}
        if len(codes) == 1:
            consts[x] = int(next(iter(codes)))
    clk = w.clock_for(a.get('clock'), scope, near)
    if not scope:   # the expression's own signals' scope (the clock may be above it: named by its path), else the clock's
        scope = default_scope(w, near or [clk])
    cname = clk[len(scope) + 1:] if scope and clk.startswith(scope + '.') else clk
    exe = svabuild.find_bin(a.get('sva_bin'))
    if not exe:
        raise WaveError('no sva CLI (make sva-build, or bin/<os>-x86_64/sva): the assertions need it')
    defs = a.get('defines') or {}
    args = [x for k, v in (defs.items() if isinstance(defs, dict) else [(d, None) for d in defs]) for x in ('-D', f'{k}={v}' if v not in (None, '') else str(k))]
    args += ['--resolve', a['resolve']] if a.get('resolve') else []
    res, msgs = wavefind.cover(exe, w.waves, expr, cname, scope, t0, t1, edge, args, w.t_start, w.t_end,
                               max_matches=min(n, MAX_MATCHES), consts=consts)   # the rules of a bookmark "at"
    hits, r, res = wavefind.cover_hits(res, msgs, scope)
    # what sva eval said of a match that evaluated (a timescale under 1 ps, a note of the engine): into the answer's notes,
    # not dropped (review 2026-11-22 B-56, A-08)
    NOTES.extend(m[5:] if m.startswith('sva: ') else m for m in msgs)
    NOTES.extend(f'{expr}: {x}' for x in r.get('notes', []))
    cyc = [t for t in wavefind.cycle_ps(r, res) if t0 <= t <= t1]   # the clock's cycles in the window, not the dump's (B-15)
    vnames, vals = find_values(w, a, scope)
    if vals:   # the values at the match's last cycle, sampled as the expression is: end_cycle, end_t always there
        rows = [[c, ns(t), e, ns(te)] + vals(te, True) for c, t, e, te in hits[:n]]
    else:
        rows = [[c, ns(t), e, ns(te)] for c, t, e, te in hits[:n]]   # four cells, as the columns say, a match of one cycle too (B-59)
    total = r.get('stats', {}).get('matches', len(hits))
    out = {'unit': 'ns', 'expr': expr, 'clock': clk, 'scope': scope or None, 'sampled': 'just before the edge',
           **({'edge': edge} if edge != 'posedge' else {}), 'cycles': len(cyc), 'matches': total,
           'columns': ['cycle', 't', 'end_cycle', 'end_t'] + vnames, 'rows': rows}
    if total > len(rows):   # all counted: the ones not listed, and where the next page starts (B-01, B-14)
        out['more'] = total - len(rows)
        if rows:
            out['next_from'] = f'{hits[len(rows) - 1][1] + 1:.0f}ps'
    out['_hits'] = hits[:n]
    out['_cyc'] = wavefind.cycle_ps(r, res)   # the engine's cycles (all of them): an index into them is a clock edge's number
    return out


MEASURE_KINDS = ('next', 'each')   # wavelens/sva.js MEASURE_KINDS
COUNT_EDGES = {'rise': 'posedge', 'fall': 'negedge', 'edge': 'edge', 'change': 'change'}   # sva.js COUNT_EDGES -> the edges of edge_times


def expr_measures(w, a, scope, hits, cyc, t0, t1, n, truncated=None):
    """wave_find's measures of an expression (the page's measure and count, sva.js measureOf): its matches as stretches (the
    cycles of matches one after another one stretch, as the page's list of expressions shows them, from the first's edge to
    the edge after the last), an arrow from each to the next one's start (measure "next") or over each (each), its time and,
    with count, the edges of that signal in (start, end] -> measures {kind, n, min, max, mean, count, cut?, truncated?}, measure_rows.
    A stretch the window cuts (it may start before "from": the cycle before it is outside; it may go on after "to", the dump's
    end or the last match listed) is measured and listed, but left out of min / max / mean and the count's numbers: measures.cut
    names it (review 2026-12-02 B-03, B-09). measures_next_from: where the next page of the measures starts — the edge after the
    last stretch listed, where the expression is false (B-04)."""
    kind = a.get('measure')
    if kind is None:
        kind = 'next'
    if kind not in MEASURE_KINDS:
        raise WaveError(f'"measure": next (from each stretch of matches to the next one\'s start) or each (over each stretch), not {kind!r}')
    st = []   # [start ps, end ps, last cycle, first cycle]
    for c, t, e, _ in hits:
        if st and c <= st[-1][2] + 1:
            st[-1][2] = max(st[-1][2], e)
        else:
            st.append([t, None, e, c])
    for x in st:
        x[1] = cyc[x[2] + 1] if cyc and x[2] + 1 < len(cyc) and cyc[x[2] + 1] <= t1 else t1
    cut_start = bool(st) and st[0][3] > 0 and (st[0][3] - 1 >= len(cyc) or cyc[st[0][3] - 1] < t0)   # held before "from"?
    cut_end = bool(st) and (truncated is not None or not (cyc and st[-1][2] + 1 < len(cyc) and cyc[st[-1][2] + 1] <= t1))
    if kind == 'next':
        iv = [(st[i][0], st[i + 1][0]) for i in range(len(st) - 1)]
        cut = ['start' if i == 0 and cut_start else None for i in range(len(iv))]
    else:
        iv = [(x[0], x[1]) for x in st]
        cut = [('start' if i == 0 and cut_start else None) or ('end' if i == len(iv) - 1 and cut_end else None) for i in range(len(iv))]
    counts, cnt, cname = None, a.get('count'), None
    if cnt is not None:
        m = re.fullmatch(r'\s*([^\n]*?)\s*(?::\s*(rise|fall|edge|change))?\s*', cnt) if isinstance(cnt, str) else None
        sig, edge = (m.group(1), m.group(2)) if m else (cnt.get('signal'), cnt.get('edge')) if isinstance(cnt, dict) else (None, None)
        if not sig or not isinstance(sig, str):
            raise WaveError('"count": a signal whose edges each measure counts ("clk", "clk:fall") or {signal, edge}')
        p, sl = w.one(sig, scope)
        sel = re.search(r'(\[[^\]]*\])\s*$', sig) if sl else None
        cname = p + (sel.group(1).replace(' ', '') if sel else '')   # a select counted by its own bits: named so (M-11)
        width = w.width(p, sl)
        edge = edge or ('change' if width > 1 or dumpscan.TEXT_KINDS.get(w.decl.vars[p].kind) else 'rise')   # a value, not a bit (B-11)
        if edge not in COUNT_EDGES:
            raise WaveError(f'"count": its edge is {", ".join(COUNT_EDGES)}, not {edge!r}')
        if width > 1 and edge != 'change':
            raise WaveError(f'"count": {sig} is a bus ({width} bits): it counts its changes (change), not {edge}')
        if dumpscan.TEXT_KINDS.get(w.decl.vars[p].kind) and edge != 'change':
            raise WaveError(f'"count": {sig} is a {dumpscan.TEXT_KINDS[w.decl.vars[p].kind]} (a value, not a bit): it counts its changes (change), not {edge}')
        ts = w.edges(p, COUNT_EDGES[edge], min((x[0] for x in iv), default=0), max((x[1] for x in iv), default=0), sl) if iv else []
        counts = [bisect.bisect_right(ts, q) - bisect.bisect_right(ts, p0) for p0, q in iv]
    whole = [i for i in range(len(iv)) if not cut[i]]
    d = [iv[i][1] - iv[i][0] for i in whole]
    ms = {'kind': kind, 'n': len(iv), **({'min': ns(min(d)), 'max': ns(max(d)), 'mean': ns(sum(d) / len(d))} if d else {})}
    if counts is not None:
        c = [counts[i] for i in whole]
        ms['count'] = {'signal': cname, 'edge': edge, **({'min': min(c), 'max': max(c), 'total': sum(c)} if c else {})}
    if any(cut):
        ms['cut'] = [{'from': ns(iv[i][0]), 'to': ns(iv[i][1]), 'at': cut[i]} for i in range(len(iv)) if cut[i]]
    if truncated is not None:
        ms['truncated'] = truncated
    rows = [[ns(p0), ns(q), ns(q - p0)] + ([counts[i]] if counts is not None else []) for i, (p0, q) in enumerate(iv[:n])]
    out = {'measures': ms, 'measure_columns': ['from', 'to', 'dt'] + (['count'] if counts is not None else []), 'measure_rows': rows}
    if len(iv) > n:
        out['measures_more'] = len(iv) - n
        # the next page's first row starts at stretch n: from the edge after the stretch before it (false there, B-04)
        out['measures_next_from'] = f'{st[n - 1][1]:.0f}ps'
    return out


def t_fsm(a):
    """wave_fsm: an FSM's states in a dump (tools/fsmstats.py, the rule of the page's FSM panel) -> its states, never, invalid, changes in ns."""
    import fsmstats
    w = wave(a.get('dump'), a)
    if not a.get('signal'):
        raise WaveError('"signal": the FSM\'s state signal')
    enum = None
    if a.get('enum') is not None:
        e = a['enum']
        try:
            enum = {int(k, 0) if isinstance(k, str) else int(k): str(x) for k, x in (e.items() if isinstance(e, dict) else [])}
        except ValueError:
            raise WaveError('"enum": {code: label}, the codes numbers ("0", "0x2")') from None
        if not enum:
            raise WaveError('"enum": {code: label} of its states')
    t0, t1 = window(w, a)
    p, s = fsmstats.of_dump(w, a['signal'], enum, t0, t1, a.get('scope') or '')
    t = lambda v: None if v is None else ns(v)
    for x in s['states'] + s['invalid']:
        x['first'], x['time'] = t(x['first']), t(x['time'])
    for c in s['changes']:
        c['first'] = t(c['first'])
    return {'signal': p, 'unit': 'ns', 'from': ns(t0), 'to': ns(t1), **s}


EXPLAIN_SIGS = re.compile(r'(?<![\w$.\'])([A-Za-z_][\w$]*(?:\.[A-Za-z_][\w$]*)*)')


def t_explain(a):
    """wave_explain: a moment to look at — an expression's nth match, an assertion's nth failure (assert "name@scope" with its sva files), the
    first difference of two dumps (b), or a time t — with its signals -> its window (before / after cycles of the clock; an assertion's from
    the start of the attempt), the values there (wave_sample's table), and with out a page marked there."""
    if a.get('out') and not str(a['out']).lower().endswith('.html'):
        raise WaveError(f'"out": a .html page (the window marked there), not {a["out"]}')
    w = wave(a.get('dump'), a)
    scope = a.get('scope') or ''
    kinds = [k for k in ('expr', 'assert', 'b', 't') if a.get(k) is not None]
    if len(kinds) != 1:
        raise WaveError('one of "expr" (its match), "assert" (its failure), "b" (the first difference with that dump) or "t" (a time)' +
                        (f', not {" and ".join(kinds)}' if kinds else ''))
    kind, nth, at_ps = kinds[0], a.get('nth', 1), None
    if not (isinstance(nth, int) and not isinstance(nth, bool) and nth >= 1):
        raise WaveError('"nth": 1, 2 …')
    sigs, why = list(a.get('signals') or []) if not isinstance(a.get('signals'), str) else [x for x in re.split(r'[,\s]+', a['signals']) if x], {}
    if kind == 'expr':
        r = find_expr(w, {**a, 'limit': nth}, scope, w.t_start, w.t_end, nth)
        hits, _ = r.pop('_hits'), r.pop('_cyc')
        if len(hits) < nth:
            raise WaveError(f'"{r["expr"]}" matches {r["matches"]} time{"s" if r["matches"] != 1 else ""} in the dump: no match {nth}')
        at, at_ps = r['rows'][nth - 1][1], hits[nth - 1][1]   # the edge in ps, not read back from ns (B-06)
        why = {'expr': r['expr'], 'match': nth, 'matches': r['matches'], 'clock': r['clock']}
        scope = scope or r.get('scope') or ''
        if not sigs:   # its own signals, each once (B-19)
            sigs = expr_names(w, r['expr'], scope)
    elif kind == 'assert':   # its nth failed attempt (sva_check): from its start to where it failed
        name, _, sc = str(a['assert']).partition('@')
        sc = sc or scope
        files = a.get('sva') or a.get('files')
        if not files:
            raise WaveError('"assert" needs "sva": its assertion files (packages first)')
        r = t_sva({'dump': a.get('dump'), 'types': a.get('types'), 'no_types': a.get('no_types'), 'files': files, 'scope': sc, 'assertions': [name],
                   'max_failures': nth, 'sva_bin': a.get('sva_bin')})
        x = next((f for f in r.get('failed') or [] if f.get('name') == name), None)
        if x is None or len(x.get('failures') or []) < nth:
            raise WaveError(f'{name}@{sc}: no failure {nth}' + (f' (it fails {x["stats"]["fail"]} times)' if x else ' (it does not fail here)'))
        cyc, at, c0, t_start, note = x['failures'][nth - 1][:5]
        why = {'assert': name, 'scope': sc or None, 'failure': nth, 'failures': x['stats'].get('fail'), 'start': t_start, 'note': note,
               'text': x.get('text'), 'clock': r.get('clock')}
        scope = sc
        if not sigs:   # its own signals, each once (B-19)
            sigs = expr_names(w, x.get('text') or '', scope)
    elif kind == 'b':
        d = t_diff({('a' if k == 'dump' else k): a[k] for k in ('dump', 'b', 'map', 'offset', 'scope', 'sva_bin') if a.get(k) is not None})
        if d.get('first') is None:
            raise WaveError('the two dumps do not differ: nothing to explain')
        at = d['first']['t']
        why = {'first': d['first'], 'rank': d.get('rank', [])}
        sigs = sigs or [x['signal'] for x in d.get('rank', [])][:8] or [d['first']['signal']]
    else:
        at_ps = ps_of(a['t'], 't')   # the time asked in ps, not read back from its ns (a window a cycle wider: check 2026-11-23 M-05)
        at = ns(at_ps)
        if not sigs:
            raise WaveError('"t" needs "signals": the ones to look at')
    if not sigs:
        raise WaveError('no signals found to look at: give "signals"')
    names, res = w.signals(sigs, scope)
    clk = w.clock_for(a.get('clock') or why.get('clock'), scope, [p for p, _ in res])
    rises = w.edges(clk, 'posedge', float('-inf'), float('inf'))
    t_at = ps_of(at, 't') if at_ps is None else at_ps
    i = bisect.bisect_left(rises, t_at)
    before, after = a.get('before', 2), a.get('after', 2 if kind != 'expr' else 4)
    for k, v in (('before', before), ('after', after)):
        if not (isinstance(v, int) and v >= 0):
            raise WaveError(f'"{k}": a number of cycles')
    if kind == 'assert':   # the attempt's start: the window opens before it
        i = bisect.bisect_left(rises, ps_of(why['start'], 'start'))
    i0 = i if i < len(rises) and rises[i] == (ps_of(why['start'], 'start') if kind == 'assert' else t_at) else i - 1   # the last edge at or before it
    lo = rises[max(0, i0 - before)] if rises else w.t_start
    if kind == 'assert':
        i = bisect.bisect_left(rises, t_at)
    hi = rises[i + after] if i + after < len(rises) else w.t_end
    table = t_sample({'dump': a.get('dump'), 'types': a.get('types'), 'no_types': a.get('no_types'), 'signals': names, 'scope': scope, 'clock': clk,
                      'from': f'{lo}ps', 'to': f'{hi}ps', 'limit': a.get('limit') or 40})
    out = {'kind': {'expr': 'match', 'assert': 'assertion', 'b': 'difference', 't': 'time'}[kind], 'at': at, 'unit': 'ns', 'window': {'from': ns(lo), 'to': ns(hi)},
           'clock': clk, 'signals': names, **why, 'table': table}
    if kind == 'b':   # the other run's values in the same window, its clock's cycles (the same names after map)
        bmap = {x: y for x, y in (a.get('map') or {}).items()}
        out['table_b'] = t_sample({'dump': a['b'], 'types': a.get('types'), 'no_types': a.get('no_types'), 'clock': bmap.get(clk, clk),
                                   'signals': [bmap.get(n, n) for n in names], 'scope': scope, 'from': f'{lo}ps', 'to': f'{hi}ps',
                                   'limit': a.get('limit') or 40})
    if a.get('out'):
        page = t_page({'dump': a.get('dump'), 'types': a.get('types'), 'no_types': a.get('no_types'), 'signals': names, 'scope': scope,
                       'from': f'{lo}ps', 'to': f'{hi}ps', 'out': a['out'], 'title': a.get('title') or f'{out["kind"]} at {at} ns'}, MINE)
        label = {'expr': f'match {nth}', 'assert': f'{why.get("assert")} fails', 'b': 'first difference', 't': 'here'}[kind]
        viewedit.edit_page(page['page'], [{'op': 'marker', 't': f'{at}ns', 'label': label, 'color': '#e03131'}, {'op': 'cursor', 't': f'{at}ns'}])
        out['page'] = page['page']
    return out



def expr_names(w, expr, scope):
    """The signals an expression names that the dump has (wave_explain's rule): the default signals to look at."""
    out = []
    for n in EXPLAIN_SIGS.findall(re.sub(r'\$\w+|\d+\'[sS]?[bBhHdDoO][0-9a-fA-FxXzZ_]+', ' ', expr)):
        try:
            w.find(n, scope)
            if n not in out:
                out.append(n)
        except WaveError:
            pass
    return out


AROUND_AT = ('start', 'end', 'both')
SEQ_OPS = re.compile(r'##|\[\*|\[=|\[->|\|->|\|=>|\b(?:throughout|within|intersect|first_match|until|s_until|until_with)\b')


def is_sequence(expr):
    """An expression with a sequence's operators (##, [*n], |->, throughout …): the page's list of expressions takes none."""
    return SEQ_OPS.search(re.sub(r'"[^"]*"', '', expr)) is not None


def t_around(a):
    """wave_around: an expression's matches as the viewer's gaps keep them — each stretch of cycles where it holds, a window of
    before / after cycles round its start (at "end": its end; "both": round each of its changes, as the gaps that follow it on
    the waves), windows that touch merged into one part, the rest of the dump the gaps — and what the signals did there: per
    part their value at its start and their changes; per signal a summary over every match (in how many parts it changed, the
    cycles from the match to its first change after and from its last change before, its values at the match)."""
    w = wave(a.get('dump'), a)
    scope, radix = a.get('scope') or '', a.get('radix')
    check_radix(radix)
    if not a.get('expr'):
        raise WaveError('"expr": the SV expression whose matches the windows are round (sampled on a clock, as wave_find)')
    at = a.get('at') or 'start'
    if at not in AROUND_AT:
        raise WaveError('"at": start (round the start of each match), end, or both (round each change of it)')
    if a.get('out') and not str(a['out']).lower().endswith('.html'):
        raise WaveError(f'"out": a .html page, not {a["out"]}')
    t0, t1 = window(w, a)
    n = limit(a, 10)
    r = find_expr(w, {k: v for k, v in a.items() if k not in ('values', 'limit')}, scope, t0, t1, MAX_MATCHES)
    hits, _ = r.pop('_hits'), r.pop('_cyc')
    scope, clk = scope or r.get('scope') or '', r['clock']
    edge = r.get('edge', 'posedge')
    rises = w.edges(clk, 'posedge', float('-inf'), float('inf'))
    if not rises:
        raise WaveError(f'{clk}: no rising edge to count cycles on')
    before, after = a.get('before', 2), a.get('after', 4)
    for k, v in (('before', before), ('after', after)):
        if not (isinstance(v, int) and not isinstance(v, bool) and v >= 0):
            raise WaveError(f'"{k}": a number of cycles of {clk}, 0 or more')
    # the stretches: matches of consecutive cycles together (a sequence's: its first cycle to its last); [first, last cycle
    # of the expression's own, the time of the first, of the last] in ps, as the engine gave them (B-06)
    spans = []
    for c, t, e, te in sorted(hits):
        if spans and c <= spans[-1][1] + 1:
            if e >= spans[-1][1]:
                spans[-1][1], spans[-1][3] = e, te
        else:
            spans.append([c, e, t, te])
    cyc_t = lambda i: rises[min(max(i, 0), len(rises) - 1)]
    idx = lambda t: max(0, bisect.bisect_right(rises, t) - 1)   # the rising edge of the clock at or before t (its index)
    hi_of = lambda i: min(t1, rises[i] if i < len(rises) else w.t_end)
    stretches, marks = [], []   # marks: (the edge a window is round, its stretch)
    for _, _, t, te in spans:
        x = {'from': t, 'to': te}
        x['i0'], x['i1'] = idx(x['from']), idx(x['to'])
        stretches.append(x)
        if at in ('start', 'both'):
            marks.append((x['i0'], x))
        if at in ('end', 'both'):
            marks.append((x['i1'] + 1 if at == 'both' else x['i1'], x))   # both: where it stops holding, the edge after its last
    # the windows, those less than two cycles apart merged: the page never cuts a gap shorter (model.js gapLens min), its parts
    # are these (review 2026-11-23 B-26: the answer said 3 parts, its page showed one)
    parts = []
    for i, x in sorted(marks, key=lambda m: m[0]):
        lo, hi = max(t0, cyc_t(i - before)), hi_of(i + after)
        if parts and (lo <= parts[-1]['hi'] or i - before < parts[-1]['hi_i'] + 2):
            parts[-1]['hi'] = max(parts[-1]['hi'], hi)
            parts[-1]['hi_i'] = max(parts[-1]['hi_i'], i + after)
            if x not in parts[-1]['spans']:
                parts[-1]['spans'].append(x)
        else:
            parts.append({'lo': lo, 'hi': hi, 'hi_i': i + after, 'spans': [x]})
    sigs = a.get('signals')
    sigs = ([x for x in re.split(r'[,\s]+', sigs) if x] if isinstance(sigs, str) else list(sigs or [])) or expr_names(w, r['expr'], scope)
    if not sigs:
        raise WaveError('no signals to look at: give "signals"')
    names, res = w.signals(sigs, scope)
    sts = [w.stream(p, sl) for p, sl in res]
    # a window [lo, hi): its samples are the edges from lo on, each seeing the value just before it — a change at lo is
    # in the window (its old value the initial one), a change at hi is not (B-07); a stream's first entry is its value
    # at the dump's start, no change
    between = lambda st, lo, hi: st[max(1, bisect.bisect_left(st, (lo, ''))):bisect.bisect_left(st, (hi, ''))]
    def initial(p, sl, st, lo):
        v = w.at(st, lo, True)
        return w.text(p, sl, st[0][1] if v is None and st else v, radix)
    out = {'unit': 'ns', 'expr': r['expr'], 'clock': clk, 'scope': scope or None, 'at': at, 'before': before, 'after': after,
           'matches': r['matches'], 'stretches': len(spans), 'cycles_matched': sum(x[1] - x[0] + 1 for x in spans), 'parts': len(parts),
           'gaps': max(0, len(parts) - 1), 'kept': ns(sum(x['hi'] - x['lo'] for x in parts)), 'total': ns(t1 - t0), 'signals': {}, 'windows': []}
    if r['matches'] > len(hits):   # more than the engine lists: the summary is of the first ones (B-01)
        out['listed'] = len(hits)
        out['note'] = f'the first {len(hits)} of {r["matches"]} matches: the windows and the summary are of those'
    per = a.get('changes', 6)   # the changes listed per signal and window
    if not (isinstance(per, int) and not isinstance(per, bool) and per >= 0):
        raise WaveError('"changes": how many changes of each signal a window lists (0: none, its summary only)')
    for x in parts[:n]:
        e = {'from': ns(x['lo']), 'to': ns(x['hi']), 'matches': [[ns(s['from']), ns(s['to'])] for s in x['spans']], 'signals': {}}
        for name, (p, sl), st in zip(names, res, sts):
            ch, o = between(st, x['lo'], x['hi']), {'initial': initial(p, sl, st, x['lo'])}
            if ch and per:
                o['changes'] = [[ns(t), w.text(p, sl, v, radix)] for t, v in ch[:per]]
            if len(ch) > per:
                o['more'] = len(ch) - per
            e['signals'][name] = o
        out['windows'].append(e)
    if len(parts) > n:
        out['more'] = len(parts) - n
        out['next_from'] = f'{parts[n]["lo"]:.0f}ps'   # the next windows: "from" there (the windows, not the matches, B-14)
    # per signal over every match: the windows it changed in; the cycles from the match's edge to its first change at or
    # after it, as ##n says (a change at that edge or before the next: 1, the next edge sees it), and from its last change
    # before it (1: since the edge before), within after / before; its values at the match, as the expression samples them
    # (just before the edge). The edge: the match's start, at "end" its last cycle (B-08; "both": its start)
    out['measured'] = 'end' if at == 'end' else 'start'
    for name, (p, sl), st in zip(names, res, sts):
        o, lat, ago, vals = {'changed_in': sum(1 for x in parts if between(st, x['lo'], x['hi'])), 'of': len(parts)}, [], [], {}
        for x in stretches:
            ts, i0 = (x['to'], x['i1']) if at == 'end' else (x['from'], x['i0'])
            j = max(1, bisect.bisect_left(st, (ts, '')))
            if j < len(st) and bisect.bisect_right(rises, st[j][0]) - i0 <= after:
                lat.append(bisect.bisect_right(rises, st[j][0]) - i0)
            jb = bisect.bisect_left(st, (ts, '')) - 1   # (its first entry is its value at the start, no change)
            if jb >= 1 and st[jb][0] >= cyc_t(i0 - before):
                ago.append(i0 - idx(st[jb][0]))
            v = w.text(p, sl, w.at(st, ts, True), radix)
            vals[v] = vals.get(v, 0) + 1
        if lat:
            o['after'] = {'n': len(lat), 'min': min(lat), 'max': max(lat)}
        if ago:
            o['before'] = {'n': len(ago), 'min': min(ago), 'max': max(ago)}
        o['at_match'] = dict(sorted(vals.items(), key=lambda kv: -kv[1])[:5])
        out['signals'][name] = o
    if a.get('out'):
        out.update(around_page(w, a, r, scope, clk, edge, names, at, before, after, parts))
    return out


def around_page(w, a, r, scope, clk, edge, names, at, before, after, parts):
    """wave_around's "out": a page of the signals asked, the expression's own and the clock (each once, B-02, B-03), the
    expression a row sampled on the clock as the tool samples it (B-04), its gaps on the waves: keep the larger of before
    and after on both sides (the page keeps one number), idle 1 (a gap wherever the windows do not touch). A sequence is
    no line of the page's list: its windows are spans there, the gaps not cut (B-05)."""
    sigs, seen = [], set()
    for x in names + expr_names(w, r['expr'], scope) + [clk]:
        try:
            k = repr(w.find(x, scope))
        except WaveError:
            continue
        if k not in seen:
            seen.add(k)
            sigs.append(x)
    pg = t_page({'dump': a.get('dump'), 'types': a.get('types'), 'no_types': a.get('no_types'), 'signals': sigs, 'scope': scope,
                 'from': a.get('from'), 'to': a.get('to'), 'out': a['out'], 'title': a.get('title') or f'round {r["expr"]}'}, MINE)
    # ✂ keeps a stretch from before cycles ahead of its first cycle to keep-after past its last; a window here ends after cycles
    # from the edge it is round (the cycle of that edge one of them): the same for a stretch of one cycle with after − 1
    # (one number on both sides was kept, the larger: B-26)
    keep = f'{before}:{max(after - 1, 0)}'
    if is_sequence(r['expr']):
        ops = [{'op': 'span', 'from': f'{x["lo"]:.0f}ps', 'to': f'{x["hi"]:.0f}ps', 'label': f'match {k + 1}'} for k, x in enumerate(parts[:50])]
        said = {'page_note': 'a sequence is no line of the page\'s expressions: its windows are spans' +
                (f' (the first 50 of {len(parts)})' if len(parts) > 50 else '') + ', the waves not cut'}
    else:
        ops = [{'op': 'expr', 'text': f'@({edge} {clk}) {r["expr"]}', 'scope': scope or None, 'row': True,
                **({'follow': True} if at == 'both' else {'gap': True})},
               {'op': 'gaps', 'on': True, 'view': True, 'keep': keep, 'idle': '1', 'clock': clk}]
        said = {'page_gaps': {'keep': keep, 'idle': 1, 'clock': clk}}
        if at == 'both':
            said['page_note'] = 'the page\'s gaps follow the expression\'s changes, keep round each of them'
        elif any(x['i1'] > x['i0'] for p in parts for x in p['spans']):
            said['page_note'] = 'the page keeps each stretch whole: one longer than its window is kept to its last cycle'
    res, _, _ = viewedit.edit_page(pg['page'], ops)
    bad = [x['error'] for x in res if x.get('error')]
    if bad:   # what the page did not take is the tool's error, not a page answered (B-18)
        raise WaveError(f'{pg["page"]}: ' + '; '.join(bad))
    return {'page': pg['page'], **said}


EVENTS_AT = ('start', 'end', 'span')
EVENTS_FORMATS = ('wave', 'table', 'changes', 'none')
EVENTS_COLS = 24          # the signals of a window at most (the rest: signals_left)
EVENTS_BYTES = 16000      # an answer past this is cut at a window's end, never refused
EVENTS_SHAPE_MAX = 100000  # the matches the shapes are counted over at most (more: an even sample, said)
EVENTS_ACTIVE_MAX = 400   # the signals under a scope "active" looks at, at most
EVENT_KEYS = {'expr': ('expr',), 'signal': ('signal', 'edge', 'value'), 'assert': ('assert', 'result')}
EVENT_EDGES = {'rise': '$rose', 'fall': '$fell', 'change': '$changed'}
# one vocabulary or the other (rise fall change / posedge negedge edge), in every tool that takes an edge (review 2026-11-22 B-67)
CLK_EDGE = {'rise': 'posedge', 'fall': 'negedge', 'change': 'edge', 'any': 'edge'}
SIG_EDGE = {'posedge': 'rise', 'negedge': 'fall', 'edge': 'change', 'any': 'change'}


def event_specs(a):
    """The events of wave_events as written -> [{name, kind, …}]: "events" a list of {"expr"} / {"signal", "edge" | "value"} /
    {"assert": "name@scope", "result"}, each with an optional "name"; a text is an expression; "expr" alone is one event."""
    ev = a.get('events')
    if ev is None and a.get('expr') is not None:
        ev = [{'expr': a['expr']}]
    elif a.get('expr') is not None:
        raise WaveError('"events" or "expr" (one event), not both')
    if isinstance(ev, (str, dict)):
        ev = [ev]
    forms = ('"events": [{"expr": "req && !ack"} | {"signal": "irq", "edge": "rise" | "value": 3} | {"assert": "a_x@tb.dut", '
             '"result": "fail"}], each with a "name" of your own (or "expr" alone)')
    if not isinstance(ev, list) or not ev:
        raise WaveError(forms)
    out, names = [], set()
    for i, e in enumerate(ev):
        if isinstance(e, str):
            e = {'expr': e}
        if not isinstance(e, dict):
            raise WaveError(f'an event is an object, not {json.dumps(e, ensure_ascii=False)[:60]}: {forms}')
        if e.get('edge') in SIG_EDGE:
            e = {**e, 'edge': SIG_EDGE[e['edge']]}
        kinds = [k for k in EVENT_KEYS if k in e]
        if len(kinds) != 1:
            raise WaveError(f'an event has one of "expr", "signal", "assert"' + (f', not {" and ".join(kinds)}' if kinds else '') + f': {forms}')
        k = kinds[0]
        bad = sorted(set(e) - set(EVENT_KEYS[k]) - {'name'})
        if bad:
            raise WaveError(f'an event {{"{k}"}} takes {", ".join(EVENT_KEYS[k] + ("name",))}, not {", ".join(bad)}')
        name = str(e.get('name') or (f'e{i + 1}' if len(ev) > 1 else 'e'))
        if name in names:
            raise WaveError(f'two events named "{name}": a name each')
        names.add(name)
        x = {'name': name, 'kind': k, **{q: e[q] for q in EVENT_KEYS[k] if q in e}}
        if k == 'expr' and not str(e['expr']).strip():
            raise WaveError('an event {"expr"}: an SV expression or sequence ("req && !ack", "req ##[1:3] ack")')
        if k == 'signal':
            if ('value' in e) == ('edge' in e):
                raise WaveError('an event {"signal"} has "edge" (rise, fall, change) or "value"')
            if 'edge' in e and e['edge'] not in EVENT_EDGES:
                raise WaveError(f'an event\'s "edge": rise, fall or change, not {json.dumps(e["edge"])}')
        if k == 'assert':
            x['result'] = e.get('result', 'fail')
            if x['result'] not in ('fail', 'pass'):
                raise WaveError(f'an event\'s "result": fail or pass, not {json.dumps(x["result"])}')
        out.append(x)
    return out


def event_hits(w, a, e, scope, clk, edge, ups, t0, t1):
    """One event's occurrences on the clock's edges ups -> ([(first cycle, last cycle, time ps)], all there are, info):
    an expression's matches (sva eval of a cover: its first and last cycle, the time of its first edge), a signal's edge or
    value (the edge that first sees it: the one after it, values being sampled just before an edge), an assertion's
    attempts of that result (from its start to where it failed, or its end)."""
    after = lambda t: bisect.bisect_right(ups, t)      # the first edge that sees a change at t
    at_or_before = lambda t: max(0, bisect.bisect_right(ups, t) - 1)
    if e['kind'] == 'expr':
        r = find_expr(w, {'expr': e['expr'], 'clock': clk, 'edge': edge, **{k: a[k] for k in ('defines', 'resolve', 'sva_bin') if a.get(k)}},
                      e.get('_scope', scope), t0, t1, MAX_MATCHES)
        hits, cyc = r.pop('_hits'), r.pop('_cyc')
        # the engine's own cycle is the clock's edge (review 2026-11-22 B-57: found again from a time rounded to ps, a dump finer than
        # that put it on the edge before)
        same = 0 < len(cyc) <= len(ups) and abs(cyc[0] - ups[0]) <= 1 and abs(cyc[-1] - ups[len(cyc) - 1]) <= 1
        out = [(c0, c1, t) if same else (at_or_before(t), at_or_before(te), t) for c0, t, c1, te in hits]
        e['scope'] = r.get('scope') or scope   # its own (no scope given: its signals'), the page's expression is read in it
        info = {'expr': r['expr'], **({'scope': e['scope']} if e['scope'] != scope else {})}
        if a.get('join', True) and not is_sequence(r['expr']):   # a condition true for cycles on end: one occurrence of them
            j = []
            for c0, c1, t in sorted(out):
                if j and c0 <= j[-1][1] + 1:
                    j[-1] = (j[-1][0], max(j[-1][1], c1), j[-1][2])
                else:
                    j.append((c0, c1, t))
            info['cycles'] = r['matches']   # the cycles it holds on (the engine's matches)
            if len(out) < r['matches']:
                return j, None, {**info, 'cycles_listed': len(out)}   # more than listed: how many occurrences is not known
            return j, len(j), info
        return out, r['matches'], info
    if e['kind'] == 'signal':
        p, sl = w.one(e['signal'], scope)
        st = w.stream(p, sl)
        if 'edge' in e:
            ts = w.edges(p, wavefind.EDGES[e['edge']], t0, t1, sl)
            info = {'signal': p + (f'[{sl[0]}:{sl[1]}]' if sl and sl[0] != sl[1] else f'[{sl[0]}]' if sl else ''), 'edge': e['edge']}
        else:
            ts = wavefind.value_times(st, e['value'], w.width(p, sl), t0, t1, lambda v: w.text(p, sl, v, a.get('radix')))
            info = {'signal': p, 'value': e['value']}
        out = [(after(t), after(t), t) for t in ts if after(t) < len(ups)]
        if len(out) < len(ts):   # after the clock's last edge: no edge samples them, said (review B-10)
            info['unseen'] = len(ts) - len(out)
            info['unseen_why'] = 'after the clock\'s last edge (no cycle samples them)'
        return out, len(out), info
    name, _, sc = str(e['assert']).partition('@')
    sc = sc or scope
    files = a.get('sva')
    if not files:
        raise WaveError(f'an event {{"assert": "{e["assert"]}"}} needs "sva": its assertion files (packages first)')
    res, msgs = run_sva(w, files if isinstance(files, list) else [files], '', sc, a, t0, t1,
                        args=['--assert', name] + (['--no-pass'] if e['result'] == 'fail' else []))
    o = next((x for x in (res or {}).get('assertions') or [] if x.get('name') == name), None)
    if o is None:
        raise WaveError(f'{name}@{sc or "(top)"}: not evaluated: ' + ' | '.join(msgs[:4]))
    if o.get('missing'):
        raise WaveError(f'{name}@{sc or "(top)"}: no {", ".join(o["missing"])} in the dump')
    cyc = wavefind.cycle_ps(o, res)
    tm = lambda c: cyc[c] if c is not None and 0 <= c < len(cyc) else None
    out = []
    for x in o.get('attempts') or []:
        if x.get('result') != e['result']:
            continue
        ts, te = tm(x.get('start')), tm(x.get('failed_at', x.get('end')))
        if ts is not None:
            out.append((at_or_before(ts), at_or_before(te if te is not None else ts), ts))
    total = (o.get('stats') or {}).get(e['result'], len(out))
    return out, total, {'assert': name, 'scope': sc or None, 'result': e['result'], 'text': o.get('text')}


def events_signals(w, a, scope, specs, ups, wins, clk=None):
    """The signals of the windows: names and * patterns, and {"scope": S, "active": n} (the n signals under S that change in
    most of the windows, clocks aside); default the events' own -> (names, [(path, select)], left out)."""
    want = a.get('signals')
    want = [x for x in re.split(r'[,\s]+', want) if x] if isinstance(want, str) else list(want or [])
    if not want:
        for e in specs:
            if e['kind'] == 'expr':
                want += expr_names(w, e['expr'], scope)
            elif e['kind'] == 'signal':
                want.append(e['signal'])
    names, seen = [], set()
    def add(n):
        try:
            k = w.find(n, scope)
        except WaveError as err:
            MISSING.append(str(err))
            return
        if k not in seen:
            seen.add(k)
            names.append(n)
    for x in want:
        if isinstance(x, dict):
            sc, n = str(x.get('scope') or scope or '').rstrip('.'), x.get('active')
            if not isinstance(n, int) or isinstance(n, bool) or n < 1 or set(x) - {'scope', 'active'}:
                raise WaveError('"signals": {"scope": "tb.dut", "active": 6} — the 6 signals under it that change in most windows')
            under = w.decl.under(check_scope(w, sc)) if sc else w.decl.vars   # its own $scope chain (review 2026-12-01 B-24, B-28)
            cand = [p for p in under for v in (w.decl.vars[p],) if v.kind != 'event'
                    and (w.decl.changes.get(p) or 0) > 0 and not (v.width == 1 and CLOCK_RE.search(p.rsplit('.', 1)[-1]))]
            cand.sort(key=lambda p: -(w.decl.changes.get(p) or 0))
            cand = cand[:EVENTS_ACTIVE_MAX]
            if not cand:   # review B-11: "no signals to look at" said nothing of why
                MISSING.append(f'no signal that changes under scope "{sc}"' if sc else 'no signal that changes')
            w.load(cand)
            sample = wins[::max(1, len(wins) // 2000)]   # 2000 windows at most looked at
            score = []
            for p in cand:
                st = w.stream(p)
                hit = sum(1 for lo, hi in sample if bisect.bisect_left(st, (ups[lo], '')) < bisect.bisect_left(st, (ups[min(hi, len(ups) - 1)], '')))
                score.append((-hit, p))
            for _, p in sorted(score)[:n]:
                add(p)
        elif any(c in str(x) for c in '*?'):
            rx = re.compile(''.join('.*' if c == '*' else '.' if c == '?' else re.escape(c) for c in str(x)))
            root = (scope + '.') if scope else ''
            clock = lambda p, v: v.width == 1 and CLOCK_RE.search(p.rsplit('.', 1)[-1])   # a pattern takes no clock (sampled at its edge: 0)
            hits = [p for p, v in w.decl.vars.items() if v.kind != 'event' and not clock(p, v) and
                    (rx.fullmatch(p) or (root and p.startswith(root) and rx.fullmatch(p[len(root):])))]
            if not hits:
                MISSING.append(f'no signal matches "{x}"')
            for p in sorted(hits, key=lambda p: (p.count('.'), p)):
                add(p)
        else:
            add(str(x))
    if not names:
        raise WaveError('no signals to look at' + (f' ({"; ".join(MISSING[-3:])})' if MISSING else '') + ': give "signals"')
    left = names[EVENTS_COLS:]
    names = names[:EVENTS_COLS]
    got, res = w.signals(names, scope)
    return got, res, left


def wave_string(vals, marks, bit):
    """A signal's values over a window's cycles -> its text: a bit a character per cycle (0 1 x z, - none), a bus its values
    run-length (v*n), runs apart by a space; a | before each cycle of marks."""
    segs, cur = [], []
    for i, v in enumerate(vals):
        if i in marks:
            segs.append(cur)
            cur = []
        # a text with the marks' characters in it (a string signal, a label) in quotes, never read as runs (review B-11)
        cur.append('-' if v is None else json.dumps(str(v), ensure_ascii=False) if re.search(r'[\s*|"]', str(v)) else str(v))
    segs.append(cur)
    if bit:
        return '|'.join(''.join(s) for s in segs)
    def runs(s):
        out = []
        for v in s:
            if out and out[-1][0] == v:
                out[-1][1] += 1
            else:
                out.append([v, 1])
        return ' '.join(v if n == 1 else f'{v}*{n}' for v, n in out)
    return '|'.join(runs(s) for s in segs)


def t_events(a):
    """wave_events: the occurrences of events (expressions, a signal's edges or values, assertion failures) over the whole dump,
    each a window of before / after cycles of the clock, what the signals did there (a string per signal), the shapes the
    windows take over every occurrence, cut at a window's end with the way on said."""
    w = wave(a.get('dump'), a)
    scope, radix = a.get('scope') or '', a.get('radix')
    check_radix(radix)
    specs = event_specs(a)
    at = a.get('at') or 'start'
    if at not in EVENTS_AT:
        raise WaveError(f'"at": start (round each occurrence\'s first cycle), end (its last) or span (from before its first to after its last)')
    fmt = a.get('format') or 'wave'
    if fmt not in EVENTS_FORMATS:
        raise WaveError(f'"format": wave (a string per signal), table (a row per cycle), changes (the times of the changes) or none (counts and shapes)')
    before, after = a.get('before', 2), a.get('after', 4)
    for k, v in (('before', before), ('after', after)):
        if not (isinstance(v, int) and not isinstance(v, bool) and 0 <= v <= 1000):
            raise WaveError(f'"{k}": cycles of the clock, 0 … 1000')
    edge = CLK_EDGE.get(a.get('edge'), a.get('edge') or 'posedge')
    if edge not in FIND_EDGES:
        raise WaveError(f'"edge" of the clock: {", ".join(FIND_EDGES)}, not {edge!r}')
    if a.get('out') and not str(a['out']).lower().endswith(('.html', '.json')):
        raise WaveError(f'"out": a .html page (the windows on the waves) or a .json file (the whole answer), not {a["out"]}')
    n = limit(a, 10)
    t0, t1 = window(w, a)
    # the clock: the one given, else an expression's (nearest its signals, as wave_find), else the nearest the events' signals;
    # the scope: the one given, else the first expression's signals' (with a clock given too, as wave_find: review B-03)
    clk, own = a.get('clock'), not scope
    first = next((e for e in specs if e['kind'] == 'expr'), None)
    for e in specs:
        if e['kind'] == 'expr' and own:
            e['_scope'] = ''   # no scope given: each expression its own signals' (B-09), the first's the answer's
    if first and (not clk or not scope):
        r0 = find_expr(w, {'expr': first['expr'], 'edge': edge, 'limit': 1, **({'clock': clk} if clk else {}),
                           **{k: a[k] for k in ('defines', 'resolve', 'sva_bin') if a.get(k)}}, scope, t0, t1, 1)
        r0.pop('_hits')
        r0.pop('_cyc')
        clk, scope = r0['clock'], scope or r0.get('scope') or ''   # its scope: its signals' (the clock may be above them)
    elif not clk:
        near = [w.find(e['signal'], scope)[0] for e in specs if e['kind'] == 'signal']
        clk = w.clock_for(None, scope, near)
    else:
        clk = w.clock_for(clk, scope)
    if not scope:
        scope = default_scope(w, [clk])
    ups = w.edges(clk, edge, float('-inf'), float('inf'))
    if len(ups) < 2:
        raise WaveError(f'{clk}: fewer than two {edge}s to count cycles on')
    occ, ev_out, complete = [], {}, True
    for e in specs:
        hits, total, info = event_hits(w, a, e, scope, clk, edge, ups, t0, t1)
        if total is None:
            info.update(occurrences_at_least=len(hits))
            complete = False
        else:
            info.update(occurrences=total)
            if total > len(hits):
                info['listed'] = len(hits)
                complete = False
        ev_out[e['name']] = info
        occ += [(c0, c1, t, e['name']) for c0, c1, t in hits]
    occ.sort(key=lambda x: (x[0], x[1], x[3]))
    last = len(ups) - 1
    def win(o):
        ref0 = o[1] if at == 'end' else o[0]
        ref1 = o[1] if at in ('end', 'span') else o[0]
        lo, hi = max(0, ref0 - before), min(last, ref1 + after)
        marks = {ref0 - lo} | ({o[1] + 1 - lo} if at == 'span' and o[1] + 1 <= hi else set())
        return lo, hi, marks
    wins = [win(o) for o in occ]
    names, res, left = events_signals(w, a, scope, specs, ups, [(lo, hi) for lo, hi, _ in wins], clk)
    sts = [w.stream(p, sl) for p, sl in res]
    bits = [w.width(p, sl) == 1 and w.decl.vars[p].kind not in dumpscan.TEXT_KINDS for p, sl in res]
    hexed = radix is None
    cache = {}
    def txt(i, v):
        key = (i, v)
        if key not in cache:
            p, sl = res[i]
            # no radix: hex, a narrow bus too (the auto radix writes 6 bits or fewer in decimal, under a legend saying hex:
            # review 2026-11-21-wave-events B-01); an enum keeps its labels (label() reads them first)
            s = w.text(p, sl, v, radix or 'hex')
            # hex without 0x and its leading zeros (CAFE0001, 4, 0) of a value of known bits only: one with x / z nibbles is
            # written as it is ("0x12" of 0000 xxxx 0001 0010: its digits 0 and x are bits, not the prefix: B-02)
            if hexed and isinstance(s, str) and s.startswith('0x') and isinstance(v, str) and re.fullmatch('[0-9a-f]+', v):
                s = s[2:].lstrip('0') or '0'
            cache[key] = s
        return cache[key]
    def sample(i, cycles):
        """The signal i's values just before the edges of these cycles (sorted): one walk of its changes."""
        st, out = sts[i], {}
        j = bisect.bisect_left(st, (ups[cycles[0]], '')) if cycles else 0   # from the first cycle's, not each time from 0 (review B-08)
        for c in cycles:
            t = ups[c]
            while j < len(st) and st[j][0] < t:
                j += 1
            out[c] = txt(i, st[j - 1][1]) if j else None
        return out
    # the shapes: the strings of the 1-bit and enum signals (or "shapes": {"by": […]}) over every occurrence (an even sample past
    # EVENTS_SHAPE_MAX), the windows of one shape alike in what they say of control
    sh = a.get('shapes', True)
    if sh not in (True, False) and not isinstance(sh, dict):
        raise WaveError('"shapes": true, false, or {"by": [signals], "top": 8}')
    by_names = (sh.get('by') if isinstance(sh, dict) else None) or [nm for nm, (p, sl), b in zip(names, res, bits) if b or (not sl and w.decl.vars[p].enum)]
    by = [names.index(x) for x in by_names if x in names] if sh else []
    if isinstance(sh, dict) and sh.get('by') and len(by) != len(sh['by']):
        raise WaveError(f'"shapes" "by": signals of the windows ({", ".join(names)}), not {", ".join(x for x in sh["by"] if x not in names)}')
    top = sh.get('top', 8) if isinstance(sh, dict) else 8
    if isinstance(sh, dict) and (set(sh) - {'by', 'top'} or not isinstance(top, int) or isinstance(top, bool) or top < 1
                                 or not isinstance(sh.get('by') or [], list)):   # review B-11: a bare TypeError, more of fewer
        raise WaveError('"shapes": true, false, or {"by": [signals], "top": 8} (top: a count, 1 or more)')
    step = max(1, -(-len(occ) // EVENTS_SHAPE_MAX))
    pool = list(range(0, len(occ), step))
    shape_of, shapes = {}, {}
    if by and occ:
        need = sorted({c for k in pool for c in range(wins[k][0], wins[k][1] + 1)})
        cols = {i: sample(i, need) for i in by}
        for k in pool:
            lo, hi, mk = wins[k]
            key = tuple(wave_string([cols[i][c] for c in range(lo, hi + 1)], mk, bits[i]) for i in by)
            shape_of[k] = key
            s = shapes.setdefault(key, [0, k, k])
            s[0] += 1
            s[2] = k
    ranked = sorted(shapes.items(), key=lambda kv: (-kv[1][0], kv[1][1]))
    sid = {key: j + 1 for j, (key, _) in enumerate(ranked)}
    # which occurrences: pick {"shape": k} / {"n": […]}, from the cursor on
    chosen = list(range(len(occ)))
    pick = a.get('pick')
    if pick is not None:
        if not isinstance(pick, dict) or len(pick) != 1 or not ({'shape', 'n'} & set(pick)):
            raise WaveError('"pick": {"shape": k} (the windows of that shape) or {"n": [5, 17]} (those occurrences)')
        if 'shape' in pick:
            if not by:
                raise WaveError('"pick" "shape": no shapes (no 1-bit or enum signal among the windows\', or "shapes": false)')
            if step > 1:
                raise WaveError(f'"pick" "shape": the shapes are of a sample (every {step}th of {len(occ)}): narrow "from" / "to"')
            if not isinstance(pick['shape'], int) or isinstance(pick['shape'], bool) or not 1 <= pick['shape'] <= len(ranked):
                raise WaveError(f'"pick" "shape": a shape\'s number, 1 … {len(ranked)} (the "shape" column), not {json.dumps(pick["shape"])}')
            chosen = [k for k in chosen if sid.get(shape_of.get(k)) == pick['shape']]
        else:
            want = pick['n'] if isinstance(pick['n'], list) else [pick['n']]
            if not want or any(not isinstance(x, int) or isinstance(x, bool) or x < 1 for x in want):
                raise WaveError(f'"pick" "n": occurrences\' numbers (the "n" column, from 1), not {json.dumps(pick["n"])}')
            want = set(want)
            chosen = [k for k in chosen if k + 1 in want]
    cur = a.get('cursor') or 'c:0'
    m = re.fullmatch(r'c:(\d+)', str(cur))
    if not m:
        raise WaveError(f'"cursor": the "next" of a cut answer ("c:10"), not {json.dumps(cur)}')
    off = int(m.group(1))
    if off > len(chosen):   # a cursor of another call (other events, pick, from / to): said, not an empty end (review B-11)
        raise WaveError(f'"cursor" {cur}: past the {len(chosen)} windows of this call — the "next" of the same call (same events, pick, from / to)')
    # the parts the windows keep together (as the page's gaps would)
    parts = []
    for lo, hi, _ in sorted(wins):
        if parts and lo <= parts[-1][1] + 2:   # less than two cycles between: one part, as the page cuts no shorter gap (B-26)
            parts[-1][1] = max(parts[-1][1], hi)
        else:
            parts.append([lo, hi])
    c_lo, c_hi = bisect.bisect_left(ups, t0), bisect.bisect_right(ups, t1)
    many = len(specs) > 1
    legend = {'wave': 'a string per signal: a bit a character per cycle (0 1 x z, - no value yet), a bus its values ' +
              ('in hex ' if hexed else '') + 'run-length (v*n: n cycles), runs apart by a space; | before the occurrence\'s ' +
              ('last cycle' if at == 'end' else 'first cycle' + (' and after its last' if at == 'span' else '')),
              'table': 'per window a row per cycle: [cycle, value…] (bus values ' + ('in hex' if hexed else 'as radix') + ')',
              'changes': 'per window and signal: [the value at its first edge\'s sample, [[t, value] the changes in the window]]',
              'none': 'no windows: the counts and the shapes'}[fmt]
    out = {'unit': 'ns', 'clock': clk, 'edge': edge, 'scope': scope or None, 'sampled': 'just before the edge',
           'events': ev_out, 'occurrences': len(occ), 'searched': {'from': ns(t0), 'to': ns(t1), 'cycles': c_hi - c_lo},
           'complete': complete, 'window': {'before': before, 'after': after, 'at': at, fmt: legend},
           'kept': {'parts': len(parts), 'cycles': sum(hi - lo + 1 for lo, hi in parts), 'of': len(ups)}}
    if by:
        shape_rows = [[s[0], occ[s[1]][0], occ[s[2]][0]] + list(key) for key, s in ranked[:top]]
        out['shapes'] = {'by': [names[i] for i in by], 'n': len(ranked), 'columns': ['count', 'first_cycle', 'last_cycle'] + [names[i] for i in by],
                         'rows': shape_rows}
        if len(ranked) > top:
            out['shapes']['more'] = len(ranked) - top
        if step > 1:
            out['shapes']['of'] = len(pool)
            out['shapes']['sampled'] = f'every {step}th occurrence'
    if left:
        out['signals_left'] = left
    if pick is not None:
        out['picked'] = len(chosen)
    head = ['n'] + (['event'] if many else []) + ['cycle', 't', 'len'] + (['shape'] if by else [])
    out['columns'] = head + (names if fmt == 'wave' else ['table'] if fmt == 'table' else ['changes'] if fmt == 'changes' else [])
    if fmt == 'table':
        out['table_columns'] = ['cycle'] + names
    out['windows'] = []
    def row(k):
        lo, hi, mk = wins[k]
        c0, c1, t, name = occ[k]
        r = [k + 1] + ([name] if many else []) + [c0, ns(t), c1 - c0 + 1] + ([sid.get(shape_of.get(k))] if by else [])
        cyc = list(range(lo, hi + 1))
        if fmt == 'wave':
            for i in range(len(res)):
                col = sample(i, cyc)
                r.append(wave_string([col[c] for c in cyc], mk, bits[i]))
        elif fmt == 'table':
            cols = [sample(i, cyc) for i in range(len(res))]
            r.append([[c] + [col[c] for col in cols] for c in cyc])
        elif fmt == 'changes':
            lo_t, hi_t = ups[lo], ups[hi]
            d = {}
            for i, (nm, st) in enumerate(zip(names, sts)):
                # the value its first edge samples (none yet: null, its first value a change in the window: review B-05)
                j0 = bisect.bisect_left(st, (lo_t, ''))
                v0 = w.at(st, lo_t, True)
                d[nm] = [txt(i, v0), [[ns(tt), txt(i, v)] for tt, v in st[j0:bisect.bisect_left(st, (hi_t, ''))][:64]]]
            r.append(d)
        return r
    budget = None if str(a.get('out') or '').lower().endswith('.json') else EVENTS_BYTES
    given, why = 0, None
    if fmt != 'none':
        size = len(compact(out))
        for k in chosen[off:]:
            if budget is None or given < n:
                x = row(k)
                size += len(compact(x)) + 1
                if budget is not None and size > budget and given:
                    why = 'bytes'
                    break
                if budget is not None and size > MAX_TEXT - 2000:   # one window alone past what an answer takes (review B-11)
                    raise WaveError(f'one window is {len(compact(x))} characters: lower "before" / "after", give fewer "signals", '
                                    'or "format": "changes" / "none" (or "out": a .json file takes any)')
                out['windows'].append(x)
                given += 1
            else:
                why = 'limit'
                break
    else:
        out.pop('windows')
    left_w = len(chosen) - off - given if fmt != 'none' else 0
    if left_w > 0:
        out['complete'] = False
        out['truncated'] = {'why': why or 'limit', 'windows_given': given, 'windows_left': left_w, 'next': {'cursor': f'c:{off + given}'}}
    if not complete:
        out['truncated'] = {**out.get('truncated', {}), 'matches': 'an event has more occurrences than were listed (events.*.listed): narrow from / to'}
    if a.get('out'):
        p = os.path.abspath(os.path.expanduser(str(a['out'])))
        if not os.path.isdir(os.path.dirname(p)):   # said, not a bare FileNotFoundError (review B-11)
            raise WaveError(f'"out" {a["out"]}: no folder {os.path.dirname(p)}')
        if p.lower().endswith('.json'):
            with open(p, 'w', encoding='utf-8') as f:
                json.dump(out, f, ensure_ascii=False)
            out = {k: v for k, v in out.items() if k != 'windows'}
            out.update(out=p, windows_written=given)
        else:
            out.update(events_page(w, a, specs, ev_out, scope, clk, edge, names, before, after, [occ[k] for k in chosen], ups))
    return out


def events_page(w, a, specs, ev_out, scope, clk, edge, names, before, after, occ, ups):
    """wave_events' page: the signals of the windows, the events' own and the clock (each once), each event a line of the
    expressions sampled on the clock with ✂ (an expression; a signal's edge as $rose / $fell / $changed of it), the gaps on
    the waves keeping before : after cycles round each match (gapKeep "B:A") and cutting the rest (idle 1); a sequence, a
    value, an assertion: spans, the waves not cut by them."""
    sigs, seen = [], set()
    own = [x for e in specs for x in (expr_names(w, e['expr'], scope) if e['kind'] == 'expr' else [e['signal']] if e['kind'] == 'signal' else [])]
    for x in names + own + [clk]:
        try:
            k = repr(w.find(x, scope))
        except WaveError:
            continue
        if k not in seen:
            seen.add(k)
            sigs.append(x)
    pg = t_page({'dump': a.get('dump'), 'types': a.get('types'), 'no_types': a.get('no_types'), 'signals': sigs, 'scope': scope,
                 'from': a.get('from'), 'to': a.get('to'), 'out': a['out'], 'title': a.get('title') or 'events'}, MINE)
    ops, spans, notes = [], [], []
    for e in specs:
        text = (e['expr'] if e['kind'] == 'expr' and not is_sequence(e['expr']) else
                f'{EVENT_EDGES[e["edge"]]}({e["signal"]})' if e['kind'] == 'signal' and 'edge' in e else None)
        if text:
            ops.append({'op': 'expr', 'text': f'@({edge} {clk}) {text}', 'scope': e.get('scope') or scope or None, 'row': True, 'gap': True,
                        'label': e['name']})
        else:
            spans.append(e['name'])
    lines = bool(ops)
    if ops:
        ops.append({'op': 'gaps', 'on': True, 'view': True, 'keep': f'{before}:{after}', 'idle': '1', 'clock': clk})
    if spans:
        k = 0
        for c0, c1, t, name in occ:
            if name in spans and k < 50:
                lo, hi = max(0, c0 - before), min(len(ups) - 1, c1 + after)
                ops.append({'op': 'span', 'from': f'{ups[lo]:.0f}ps', 'to': f'{ups[hi]:.0f}ps', 'label': f'{name} {k + 1}'})
                k += 1
        notes.append(f'{", ".join(spans)}: no line of the page\'s expressions (a sequence, a value, an assertion): spans, the first 50')
    res, _, _ = viewedit.edit_page(pg['page'], ops)
    bad = [x['error'] for x in res if x.get('error')]
    if bad:
        raise WaveError(f'{pg["page"]}: ' + '; '.join(bad))
    out = {'page': pg['page']}
    if lines:   # the gaps written (a line of an expression or an edge), not said of a page of spans only (review B-06)
        out['page_gaps'] = {'keep': f'{before}:{after}', 'idle': 1, 'clock': clk,
                            'kept': 'each match from before cycles ahead of its first cycle to after cycles past its last'}
    if notes:
        out['page_note'] = '; '.join(notes)
    return out


def t_stats(a):
    w = wave(a.get('dump'), a)
    scope, radix = a.get('scope') or '', a.get('radix')
    t0, t1 = window(w, a)
    names, res = w.signals(a.get('signals'), scope)
    out = {'unit': 'ns', 'from': ns(t0), 'to': ns(t1), 'signals': {}}
    span = max(t1 - t0, 1e-9)
    for name, (p, sl) in zip(names, res):
        st = w.stream(p, sl)
        segs = []   # (value, start, end) clipped to the window
        cur, start = w.at(st, t0), t0
        for t, v in st[bisect.bisect_right(st, (t0, '\uffff')):]:
            if t > t1:
                break
            if v != cur:
                segs.append((cur, start, t))
                cur, start = v, t
        segs.append((cur, start, t1))
        changes = len(segs) - 1
        e = {'changes': changes}
        if w.width(p, sl) == 1 and w.decl.vars[p].kind not in dumpscan.TEXT_KINDS:
            # an edge at the window's start is the value already there, not a change in it (review 2026-11-22 B-64)
            rises = [t for t in w.edges(p, 'posedge', t0, t1, sl) if t > t0]
            falls = [t for t in w.edges(p, 'negedge', t0, t1, sl) if t > t0]
            dur = collections.Counter()
            for v, s, t in segs:
                dur[v] += t - s
            e.update(rises=len(rises), falls=len(falls), high_pct=round(100 * dur['1'] / span, 2))
            if dur['x'] or dur['z'] or dur[None]:
                e['unknown_pct'] = round(100 * (dur['x'] + dur['z'] + dur[None]) / span, 2)
            for lvl, key in (('1', 'high'), ('0', 'low')):
                full = [t - s for v, s, t in segs[1:-1] if v == lvl]   # whole pulses: not cut by the window
                if full:
                    e[key] = {'min': ns(min(full)), 'max': ns(max(full)), 'count': len(full)}
            if len(rises) > 1:
                gaps = [b - x for x, b in zip(rises, rises[1:])]
                e['period'] = {'median': ns(statistics.median(gaps)), 'min': ns(min(gaps)), 'max': ns(max(gaps))}
        else:
            by = collections.defaultdict(lambda: [0, 0.0])
            for v, s, t in segs:
                by[v][0] += 1
                by[v][1] += t - s
            top = sorted(by.items(), key=lambda kv: -kv[1][1])
            e['distinct'] = len(by)
            e['values'] = [[w.text(p, sl, v, radix), c, round(100 * d / span, 2)] for v, (c, d) in top[:10]]
            e['values_columns'] = ['value', 'times', 'pct_of_time']
            nums = [int(v, 16) for v in by if v and re.fullmatch('[0-9a-f]+', v)]
            if nums and w.decl.vars[p].kind not in dumpscan.TEXT_KINDS:
                wd = w.width(p, sl)
                hx = lambda n: format(n, 'x').rjust((wd + 3) // 4, '0')
                key = {n: vcd2wavedrom.order_key(n, wd, radix) for n in nums}   # by the number the radix reads (signed: 80 is -128)
                nums = [n for n in nums if key[n] is not None]
                if nums:
                    e['min'], e['max'] = w.text(p, sl, hx(min(nums, key=key.get)), radix), w.text(p, sl, hx(max(nums, key=key.get)), radix)
        out['signals'][name] = e
    return out


def sva_windows(a, w):
    """sva_check's per (P-26): the windows a verdict is given for -> [(name, from ps, to ps)]: the tests of the marks file
    ("tests"), or a list of {name, from, to}."""
    per = a.get('per')
    if per == 'tests':
        tests = testmarks.load(marks_file(a)).get('tests') or []
        if not tests:
            raise WaveError(f'"per": "tests": no test in {a.get("marks")}')
        return [(t['name'], t['from'], w.t_end if t['to'] is None else t['to']) for t in tests]
    if isinstance(per, list) and per and all(isinstance(x, dict) for x in per):
        out = []
        for i, x in enumerate(per):
            f, t = ps_of(x.get('from'), 'from'), ps_of(x.get('to'), 'to')
            for k, v in (('from', f), ('to', t)):   # the key missing named (B-60)
                if v is None:
                    raise WaveError(f'"per"[{i}]: no "{k}": a window is {{name, from, to}} (ns)')
            if t < f:
                raise WaveError(f'"per"[{i}]: "to" before "from" ({ns(t)} < {ns(f)} ns)')
            out.append((str(x.get('name') or i + 1), f, t))
        return out
    raise WaveError('"per": "tests" (the tests of "marks", a cocotb marks file) or a list of windows [{name, from, to}] (ns)')


def per_window(r, wins, at, end):
    """An assertion's attempts by the window each starts in (an end of a window is the next one's start, the dump's end
    its own) -> [[failures, passes]] a window."""
    n = [[0, 0] for _ in wins]
    for x in r.get('attempts', []):
        t = at(x.get('start'))
        if t is None or x.get('result') not in ('fail', 'pass'):
            continue
        for i, (_, f, e) in enumerate(wins):
            if f <= t < e or t == e >= end:
                n[i][x['result'] == 'pass'] += 1
    return n


def t_sva(a):
    w = wave(a.get('dump'), a)
    t0, t1 = window(w, a)
    wins = sva_windows(a, w) if a.get('per') is not None else []
    scope = a.get('scope') or default_scope(w)
    files = a.get('files') or []
    files = [files] if isinstance(files, str) else files
    pats = a.get('assertions') or []
    pats = [pats] if isinstance(pats, str) else pats
    code = [x for x in pats if re.search(r'\bproperty\b|\|[-=]>|##|\(', x)]
    if code:   # assertion text where the names to report go: evaluated as source (and every result reported)
        a = dict(a, source='\n'.join(filter(None, [a.get('source')] + [x if ':' in x.split('(')[0] or not x.lstrip().startswith(
            ('assert', 'cover', 'assume')) else f'wavemcp_{i}: {x}' for i, x in enumerate(code)])))
        pats = [x for x in pats if x not in code]
    res, msgs = run_sva(w, files, a.get('source'), scope, a, t0, t1)
    if not res:
        raise WaveError('nothing evaluated: ' + ' | '.join(msgs[:10]))
    cyc = res.get('cycles') or []
    per = [{'name': n, 'from': ns(f), 'to': ns(e), 'failed': [], 'passed': 0} for n, f, e in wins]
    mf = max(0, a.get('max_failures') if a.get('max_failures') is not None else 3)
    out = {'unit': 'ns', 'scope': scope or None, 'clock': res.get('clock'), 'cycles': len(cyc), 'failed': [], 'passed': [],
           'vacuous': [], 'not_evaluated': [], 'covered': [], 'not_covered': []}
    for r in res.get('assertions', []):
        if pats and not any(fnmatch.fnmatchcase(r['name'], p) for p in pats):
            continue
        s = r.get('stats', {})
        own = wavefind.cycle_ps(r, res)   # its own clock's edges, not the first assertion's (B-53)
        at = lambda c, own=own: own[c] if isinstance(c, int) and 0 <= c < len(own) else None
        tm = lambda c, at=at: None if at(c) is None else ns(at(c))
        counts = per_window(r, wins, at, w.t_end) if wins and not r.get('missing') and r.get('kind') != 'cover' else []
        for row, (nf, np) in zip(per, counts):
            if nf:
                row['failed'].append([r['name'], nf])
            elif np:
                row['passed'] += 1
        if r.get('missing'):
            out['not_evaluated'].append([r['name'], 'no ' + ', '.join(r['missing'])])
        elif r.get('kind') == 'cover':
            m = s.get('matches', s.get('pass', 0))
            first = next((x['start'] for x in r.get('attempts', []) if x.get('result') == 'pass'), None)
            (out['covered'] if m else out['not_covered']).append([r['name'], m, tm(first)] if m else r['name'])
        elif s.get('fail'):
            fails = [x for x in r.get('attempts', []) if x.get('result') == 'fail']
            e = {'name': r['name'], 'line': r.get('line'), 'text': r.get('text'),
                 'stats': {k: s[k] for k in ('attempts', 'pass', 'fail', 'vacuous') if k in s},
                 'failures': [[x.get('failed_at', x['end']), tm(x.get('failed_at', x['end'])), x['start'], tm(x['start']), x.get('note')]
                              for x in fails[:mf]],
                 'columns': ['cycle', 't', 'start_cycle', 'start_t', 'note']}
            if len(fails) > mf:
                e['more'] = len(fails) - mf
            if wins:   # the windows it fails in: "test 14 and test 25 only"
                e['in'] = [n for (n, _, _), (nf, _) in zip(wins, counts) if nf]
            out['failed'].append(e)
        elif s.get('pass'):
            out['passed'].append([r['name'], s.get('pass'), s.get('vacuous', 0)] if a.get('details') else r['name'])
        else:
            out['vacuous'].append(r['name'])
        for k in ('active', 'capped'):
            if s.get(k):
                out.setdefault('no_verdict', []).append([r['name'], k, s[k]])
    for k in [k for k, v in out.items() if v == []]:
        del out[k]
    if per:   # a verdict a window: failed [[assertion, failures]], passed: how many passed there (the others vacuous)
        out['per'] = [{k: v for k, v in row.items() if v != []} for row in per]
    if msgs:
        out['messages'] = msgs[:12] + ([f'… {len(msgs) - 12} more'] if len(msgs) > 12 else [])
    return out


def telling_names(res):
    """The rows of signals of one last name in several scopes (tb.PSEL, tb.u_regs.PSEL): named by as much of the end of their
    path as tells them apart ("tb.PSEL", "u_regs.PSEL"), the same length for each of them -> {path: name} of those (B-43: rows
    alike, a name of the page or of viewedit took one of them, or none)."""
    parts = {p: svabuild.split_path(p) or [p] for p, _ in res}
    by = collections.defaultdict(list)
    for p, sl in res:
        by[(parts[p][-1], sl)].append(p)
    out = {}
    for ps in by.values():
        ps = list(dict.fromkeys(ps))
        if len(ps) < 2:
            continue
        for n in range(2, max(len(parts[p]) for p in ps) + 1):
            names = ['.'.join(parts[p][-n:]) for p in ps]
            if len(set(names)) == len(ps):
                out.update(zip(ps, names))
                break
    return out


def converter_args(w, a, scope, notes=None):
    _, res = w.signals(a.get('signals'), scope)
    alias = {} if a.get('hierarchy') else telling_names(res)   # (with the hierarchy their rows are in their scopes' groups)
    sl_text = lambda sl: f'[{sl[0]}:{sl[1]}]' if sl else ''
    argv = ['--waves', w.waves, '--signals', ','.join(p + sl_text(sl) + (f'={alias[p]}{sl_text(sl)}' if p in alias else '') for p, sl in res)]
    if alias and notes is not None:
        notes.append('signals of one name in several scopes, their rows named by more of their path: ' + ', '.join(dict.fromkeys(alias.values())))
    for p, sl in res:   # the labels of the types file (the converter reads the dump's own tables itself)
        e = w.decl.vars[p].enum if p in w.typed and not sl else None
        if e and not any(c in str(x) for x in e.values() for c in ',:='):
            argv += ['--enum', f'{p}=' + ','.join(f'{k}:{x}' for k, x in e.items())]
    clk = a.get('clock')
    if clk is True or clk == 'auto':
        clk = w.clock_for(None, scope, [p for p, _ in res])
    elif clk:
        clk = w.clock_for(clk, scope)
    argv += ['--clock', clk] if clk else ['--exact']
    t0, t1 = window(w, a)
    t0, t1 = max(t0, w.t_start), min(t1, w.t_end)   # a window past the dump's ends: the dump's
    argv += [f'--from={ns(t0)}ns', f'--to={ns(t1)}ns']   # with "=": a time below 0 is not an option
    if a.get('auto_gap') and clk:
        argv += ['--auto-gap', str(a['auto_gap'])]
    if a.get('hierarchy'):
        argv += ['--hierarchy']
    return argv


def marks_file(a):
    p = os.path.abspath(os.path.expanduser(str(a.get('marks') or '')))
    if not a.get('marks') or not os.path.isfile(p):
        raise WaveError(f'"marks": no such file {a.get("marks")!r} (what a cocotb test with wavelens_cocotb leaves: WAVELENS_MARKS, default wavelens.marks.json)')
    return p


MARKS_MAX = 64 << 20   # a .json of a directory read to know a marks file: larger ones are skipped (and named)


def marks_files(d):
    """The marks files under a directory (any depth, in name order) -> [(path, its JSON)], the notes on the .json files skipped. A file is one
    by what it holds ("wavelens": "marks"), wherever its keys are (B-14: a file written with sorted keys was skipped by its first bytes)."""
    out, skipped = [], {}
    for root, dirs, files in os.walk(d):
        dirs[:] = sorted(x for x in dirs if not x.startswith('.'))
        for f in sorted(files):
            if not f.endswith('.json'):
                continue
            p = os.path.join(root, f)
            why = None
            try:
                if os.path.getsize(p) > MARKS_MAX:
                    why = f'over {MARKS_MAX >> 20} MB'
                else:
                    with open(p, encoding='utf-8-sig') as fh:   # a BOM: as testmarks.load (B-27)
                        doc = json.load(fh)
            except OSError as e:
                why = e.strerror or 'not readable'
            except ValueError:   # (a UnicodeDecodeError too)
                why = 'not JSON'
            if why is None and not (isinstance(doc, dict) and doc.get('wavelens') == 'marks'):
                why = 'no marks file'
            if why:
                skipped.setdefault(why, []).append(os.path.relpath(p, d))
            else:
                out.append((p, doc))
    notes = [f'skipped, {why}: {", ".join(names[:20])}' + (f' and {len(names) - 20} more' if len(names) > 20 else '') for why, names in skipped.items()]
    return out, notes


def regression(a, d):
    """wave_tests of a directory: every marks file under it as one answer: the totals, the failures first (file, test, message, where), each
    file's line, the failed ones first."""
    if a.get('test') is not None or a.get('steps'):
        raise WaveError('"test" / "steps" are of one marks file; "marks" is a directory here (its failures: the "failures" of this answer)')
    found, notes = marks_files(d)
    if not found:
        raise WaveError(f'"marks": no marks file under {d} (a .json with "wavelens": "marks", what wavelens_cocotb writes)'
                        + (f'; {"; ".join(notes)}' if notes else ''))
    files, fails, tot = [], [], dict.fromkeys(('tests', 'pass', 'fail', 'xfail', 'run', 'checks', 'failed_checks'), 0)
    for p, doc in found:
        try:
            testmarks.check(doc, p)
        except WaveError as e:
            notes.append(str(e))
            continue
        rel, tests = os.path.relpath(p, d), doc.get('tests') or []
        bad = [t for t in tests if t['result'] in ('fail', 'run')]
        for t in tests:
            n, b = testmarks.checks_of(t)
            tot['tests'] += 1
            tot[t['result']] = tot.get(t['result'], 0) + 1
            tot['checks'] += n
            tot['failed_checks'] += b
        fails += [{'file': rel, 'n': t['n'], 'name': t['name'], 'result': t['result'], 'from': ns(t['from']),
                   **{k: t[k] for k in ('message', 'where') if t.get(k)}} for t in bad]
        files.append({'file': rel, 'summary': testmarks.summary(doc), 'tests': len(tests), 'failed': len(bad)})
    files.sort(key=lambda f: (-f['failed'], f['file']))
    limit = a.get('limit') or 50
    out = {'dir': d, 'files': len(files), 'totals': tot,
           'summary': f'{len(files)} file{"s" * (len(files) != 1)}, {tot["tests"]} tests: {tot["pass"]} passed, {tot["fail"]} failed'
                      + (f', {tot["xfail"]} failed as expected' if tot['xfail'] else '') + (f', {tot["run"]} not finished' if tot['run'] else ''),
           'failures': fails[:limit], 'runs': files}
    if len(fails) > limit:
        out['more_failures'] = len(fails) - limit
    if notes:
        out['notes'] = notes
    return out


def t_tests(a):
    """The tests of a cocotb run, from its marks file: what ran when and how it ended; `test`: one, with its phases and marks; a directory: every
    marks file under it (regression)."""
    d = os.path.abspath(os.path.expanduser(str(a.get('marks') or '')))
    if a.get('marks') and os.path.isdir(d):
        return regression(a, d)
    if a.get('steps') and a.get('test') is None:
        raise WaveError('"steps": of one test: give "test" (a number or a name); every test\'s slowest steps: "slowest" in the summary')
    doc = testmarks.load(marks_file(a))
    tests = doc.get('tests') or []
    def row(t):
        n, bad = testmarks.checks_of(t)
        out = {'n': t['n'], 'name': t['name'], 'result': t['result'], 'from': ns(t['from']), 'to': None if t['to'] is None else ns(t['to']), 'checks': n, 'failed_checks': bad}
        k, off = testmarks.measures(t)
        if k:
            out.update(measures=[measure(m) for m in t['measures']], measures_failed=off)
        return {**out, **{k: t[k] for k in ('doc', 'message', 'where') if t.get(k)}}
    def measure(m):   # ns; the bound as the test wrote it; ok: null for a bound in cycles (the page counts them)
        dt = None if m.get('to') is None else ns(m['to'] - m['from'])
        return {'label': m['label'], 'from': ns(m['from']), 'to': None if m.get('to') is None else ns(m['to']), 'dt': dt,
                **{k: m[k] for k in ('min', 'max', 'signal') if m.get(k) is not None}, 'ok': m.get('ok')}
    step = lambda p, t=None: {**({'test': t['name']} if t else {}), 'step': p['label'], 'from': ns(p['from']), 'to': ns(p['to']), 'dt': ns(p['dt'])}
    every = [m for t in tests for m in t.get('measures') or []]
    head = {'summary': testmarks.summary(doc), 'signal': doc.get('signal'), 'step': doc.get('step')}
    if every:
        head.update(measures=len(every), measures_failed=sum(m.get('ok') is False for m in every))
    slow = sorted(((p, t) for t in tests for p in testmarks.steps(t)), key=lambda x: -x[0]['dt'])[:5]
    if slow:
        head['slowest'] = [step(p, t) for p, t in slow]
    if a.get('test') is None:
        return {**head, 'tests': [row(t) for t in tests]}
    t = next((t for t in tests if a['test'] in (t['n'], t['name'], str(t['n']))), None)
    if t is None:
        raise WaveError(f'"test": no test {a["test"]!r} (have: {", ".join(t["name"] for t in tests)})')
    st = testmarks.steps(t)
    took = {'steps': [step(p) for p in st], 'total': ns(sum(p['dt'] for p in st)), 'longest': st[0]['label']} if st else {'steps': []}
    if a.get('steps'):   # the steps' table alone
        return {'test': {'n': t['n'], 'name': t['name'], **took}}
    limit = a.get('limit') or 50
    marks = [{**m, 't': ns(m['t']), **({'from': ns(m['from'])} if m.get('from') is not None else {})} for m in t.get('marks') or []]   # (wl.checks: its first)
    phases = [{**p, 'from': ns(p['from']), 'to': ns(p['to'])} for p in t.get('phases') or []]
    return {**head, 'test': {**row(t), **{k: t[k] for k in ('text', 'signals') if t.get(k)}, 'phases': phases, **took, 'marks': marks[:limit],
                             **({'more': len(marks) - limit} if len(marks) > limit else {})}}


def marks_page(a, argv, out):
    """wave_page with the marks of a cocotb run: a config of one view through mkhtml.py, which puts the tests on it."""
    for k in ('compare', 'auto_gap'):
        if a.get(k):
            raise WaveError(f'"{k}" does not go with "marks": a page with marks has the view mkhtml.py makes of them')
    if out.lower().endswith('.json'):
        raise WaveError('"marks" makes a page: "out" is an .html')
    opt = vcd2wavedrom.parser().parse_args(argv)
    paths = [x for chunk in opt.signals for x in chunk.split(',')]
    view = {'signals': [f'{p}={vcd2wavedrom.svabuild.split_path(p)[-1]}' if '[' not in p else p for p in paths], 'title': a.get('title') or 'The whole run', **({'clock': opt.clock} if opt.clock else {'exact': True})}
    view.update({k: f'{ps_of(a[k], k)}ps' for k in ('from', 'to') if a.get(k) is not None})   # (else the marks' own: past the last test)
    cfg = {'waves': opt.waves, 'views': {'view': view}}
    enum = {}
    for e in opt.enum or []:
        p, _, body = e.partition('=')
        enum[p] = dict(x.split(':', 1) for x in body.split(','))
    if enum:
        cfg['enum'] = enum
    for key, name in (('sva', 'sva'), ('bind', 'bind')):
        if a.get(name):
            cfg[key] = [a[name]] if isinstance(a[name], str) else a[name]
    with tempfile.TemporaryDirectory(prefix='wavemcp-') as d:
        c = os.path.join(d, 'page.config.json')
        with open(c, 'w', encoding='utf-8') as f:
            json.dump(cfg, f)
        cmd = [sys.executable, '-I', os.path.join(ROOT, 'tools', 'mkhtml.py'), '--config', c, '--marks', marks_file(a), '--out', out]
        if a.get('marks_views'):
            cmd += ['--marks-views', str(a['marks_views'])]
        if a.get('title'):
            cmd += ['--title', a['title']]
        r = subprocess.run(cmd, capture_output=True, text=True, stdin=subprocess.DEVNULL)
    if r.returncode:
        raise WaveError('mkhtml: ' + r.stderr.strip()[-400:])
    notes = [x.split('lint: ', 1)[1] for x in r.stderr.splitlines() if 'lint: ' in x and 'bookmarks-close' not in x]
    notes += [x.split('marks: ', 1)[1] for x in r.stderr.splitlines() if 'marks: no signal' in x]   # (B-54: a test signal not in the dump)
    return {'page': out, 'bytes': os.path.getsize(out), 'summary': testmarks.summary(testmarks.load(marks_file(a))), **({'notes': notes} if notes else {})}


def page_out(out, dump):
    """wave_page's "out": a new .html / .json, or one of its own to write again (a WaveLens page, a WaveJSON); never over a dump, a text
    or a file of something else (review 2026-11-22 B-58) -> (path, the edits the page there carries: the person's saved marks,
    an earlier view_edit; {} none)."""
    out = os.path.abspath(os.path.expanduser(str(out)))
    low = out.lower()
    if not low.endswith(('.html', '.htm', '.json')):
        raise WaveError(f'"out": an .html page or a .json, not {os.path.basename(out)}')
    if not os.path.isdir(os.path.dirname(out)):
        raise WaveError(f'"out": no such directory {os.path.dirname(out)}')
    if dump and os.path.exists(out) and os.path.samefile(out, dump):
        raise WaveError(f'"out": {out} is the dump itself')
    if not os.path.exists(out):
        return out, {}
    if low.endswith('.json'):
        try:
            with open(out, encoding='utf-8-sig') as f:
                old = json.load(f)
        except (OSError, ValueError):
            old = None
        if not (isinstance(old, dict) and isinstance(old.get('signal'), list)):
            raise WaveError(f'"out": {out} exists and is no WaveJSON: not written over')
        return out, {}
    try:
        old = viewedit.Page(out)
    except WaveError:
        raise WaveError(f'"out": {out} exists and is no page of WaveLens: not written over') from None
    return out, old.edits.get('views') or {}


def t_page(a, only=None):   # only: the keys of the page there kept when it is written again (a tool's own page: MINE)
    w = wave(a.get('dump'), a)
    out = a.get('out')
    if not out:
        raise WaveError('"out" is required: the HTML page (or .json: the WaveJSON) to write')
    out, edits = page_out(out, w.waves)
    said = []
    argv = converter_args(w, a, a.get('scope') or '', said)
    if a.get('marks'):
        r = keep_edits(out, edits, marks_page(a, argv, out), only)
        return dict(r, notes=said + r.get('notes', [])) if said else r
    for f in [a['sva']] if isinstance(a.get('sva'), str) else a.get('sva') or []:
        argv += ['--sva', f]
    for b in [a['bind']] if isinstance(a.get('bind'), str) else a.get('bind') or []:
        argv += ['--bind', b]
    if a.get('title'):
        argv += ['--title', a['title']]
    try:
        o = vcd2wavedrom.options(argv)
        c = a.get('compare')   # the config's "compare": sva diff with that dump, the page opens with its bands
        if c is not None:
            c = {'dump': c} if isinstance(c, str) else c
            if not isinstance(c, dict) or not c.get('dump'):
                raise WaveError('"compare": a dump ("b.vcd"), or {"dump", "map"?, "offset"?, "segment"?, "align"?}')
            o.compare = dict(c, dump=os.path.abspath(os.path.expanduser(str(c['dump']))), **offset_arg(c))
        doc = vcd2wavedrom.convert(o)
    except SystemExit as e:   # argparse of the converter in this process: its message is on stderr, the server goes on
        raise WaveError(f'the converter refused its arguments ({e.code}): {" ".join(argv[2:])}') from None
    if out.lower().endswith('.json'):   # the WaveJSON itself (WaveDrom, mkhtml.py, embed.py)
        with open(out, 'w', encoding='utf-8') as f:
            json.dump(doc, f, ensure_ascii=False)
        return {'wavejson': out, 'bytes': os.path.getsize(out), **({'notes': said} if said else {})}
    with tempfile.TemporaryDirectory(prefix='wavemcp-') as d:
        j = os.path.join(d, 'view.json')
        with open(j, 'w', encoding='utf-8') as f:
            json.dump(doc, f)
        cmd = [sys.executable, '-I', os.path.join(ROOT, 'tools', 'mkhtml.py'), f'view={j}', '--out', out]
        if a.get('title'):
            cmd += ['--title', a['title']]
        r = subprocess.run(cmd, capture_output=True, text=True, stdin=subprocess.DEVNULL)
    if r.returncode:
        raise WaveError('mkhtml: ' + r.stderr.strip()[-400:])
    return keep_edits(out, edits, {'page': out, 'bytes': os.path.getsize(out), **({'notes': said} if said else {})}, only)


# what a page the tool writes its own marks, expressions, gaps and window into keeps of the page there before
MINE = ('bookmarks', 'arrows', 'groups', 'paint', 'radix', 'analog', 'hidden', 'order', 'dups', 'bits')


def keep_edits(out, edits, answer, only=None):
    """A page written again keeps the edits the page there had of the views it still has (the person's saved marks, view_edit's),
    said; the ones of a view it no longer has are dropped, said. only: the keys of the state kept (a tool's own page)."""
    if edits:
        p = viewedit.Page(out)
        mine = {}
        for k, e in edits.items():
            if k in p.waves:
                st = {x: y for x, y in (e.get('state') or {}).items() if only is None or x in only}
                if st:
                    mine[k] = e if only is None else {'rev': e.get('rev'), 'state': st}
        edits = {k: e for k, e in edits.items() if k in p.waves and k in mine or k not in p.waves}
        lost = [k for k in edits if k not in p.waves]
        if mine:
            if only is None:
                p.edits['views'] = mine
            else:
                for k, e in mine.items():
                    p.edits['views'][k] = {'rev': e['rev']}
                    p.put(k, e['state'])
            p.save()
            answer = dict(answer, bytes=os.path.getsize(out))
        said = ([f'the saved marks and edits the page had are kept ({", ".join(mine)})'] if mine else []) + \
            ([f'its edits of {", ".join(lost)} are dropped: the page has no such view'] if lost else [])
        answer = dict(answer, notes=answer.get('notes', []) + said)
    return answer


# ---------------- the views a person looks at: their edits and the live link ----------------
# view_edit runs the viewer's commands (wavelens/src/edit.js, tools/viewedit.py) on a page: live, when the page is open in a
# browser and connected (view_live), else on the page's file (the edits it carries; the viewer applies them when it is
# opened or reloaded). The live link: an HTTP server of this process on 127.0.0.1 that a page connects to (EventSource);
# it needs the token of this user (~/.cache/wavelens/live-token), which view_live writes into the page; it is
# tools/wavelive.py (Bridge, LiveHandler, target …: imported above under the names it had here).


def ops_in(ops, timed):
    """The agent's commands for a viewer: a time given as a number (ns) as a text in ns for timed waves; the times of a
    state given back (set_state: what view_get full gave, in ns) in the viewer's ps."""
    if isinstance(ops, dict):
        ops = [ops]
    if not isinstance(ops, list) or not ops:
        raise WaveError('"ops": a list of commands, each {"op": name, …} (the list is in the tool\'s description)')
    out = []
    for o in ops:
        if isinstance(o, dict) and timed:
            o = dict(o)
            for k in viewedit.TIME_ARGS.get(o.get('op'), ()):
                if isinstance(o.get(k), (int, float)) and not isinstance(o.get(k), bool):
                    o[k] = f'{o[k]}ns'
            if o.get('op') == 'set_state' and isinstance(o.get('state'), dict):
                o['state'] = state_ps(o['state'])
        out.append(o)
    return out


EXPR_TIMES = ('time', 'first', 'last', 'min', 'max')   # what the expr commands give in the viewer's times
# the commands whose answers ns_out converts (a key, a branch) and the ones whose answers hold no time: every command of the
# page is in one of them, a new one fails a unit test until someone says which (a new answer key in ps went unseen three
# times: review 2026-11-05 B-12, 2026-11-22 B-62, 2026-12-02 B-01 / A-08)
TIMED_ANSWERS = {'cursor', 'cursor2', 'edge', 'view', 'fit', 'expr_go', 'expr', 'expr_matches', 'bookmark', 'fsm_go', 'compare', 'goto',
                 'range', 'state', 'bus_list', 'measures', 'expr_markers', 'deltas', 'cycles', 'gaps', 'fsm_stats'}
UNTIMED_ANSWERS = {'analog', 'arrow', 'bits', 'duplicate', 'find', 'fold', 'fsm', 'fsm_panel', 'group', 'hide', 'highlight', 'layout',
                   'marker', 'modules', 'only', 'order', 'paint', 'picture', 'radix', 'reset', 'rows', 'select', 'set_state', 'show', 'sort',
                   'span', 'style', 'sva', 'types', 'unfold'}


def ns_out(results, timed):
    """The results of the commands with the viewer's model times (ps) as ns: per command, the keys that are times."""
    if not timed or not isinstance(results, list):
        return results
    t = lambda v: ns(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else v
    keys = {'cursor': ('t',), 'cursor2': ('t',), 'edge': ('t',), 'view': ('from', 'to'), 'fit': ('from', 'to'), 'expr_go': ('t',),
            'expr': EXPR_TIMES, 'expr_matches': EXPR_TIMES, 'bookmark': ('t', 'from'), 'fsm_go': ('t',), 'compare': ('first', 'from', 'to'),
            'goto': ('t',)}   # (review 2026-11-05 B-12)
    out = []
    for r in results:
        if isinstance(r, dict) and isinstance(r.get('error'), str):   # the viewer's words in ps: the agent's times are ns (review 2026-11-22 B-62)
            r = dict(r, error=r['error'].replace('a number in ps', 'a number in ns'))
        if isinstance(r, dict) and 'error' not in r:
            r = dict(r)
            for k in keys.get(r.get('op'), ()):
                if k in r:
                    r[k] = t(r[k])
            if r.get('op') == 'range' and isinstance(r.get('range'), list):
                r['range'] = [t(x) for x in r['range']]
            if r.get('op') == 'state' and isinstance(r.get('state'), dict):
                r['state'] = state_ns(r['state'])
            if r.get('op') == 'bus_list' and isinstance(r.get('transactions'), list):
                r['transactions'] = [dict(x, t0=t(x.get('t0')), t1=t(x.get('t1'))) for x in r['transactions']]
            if r.get('op') == 'measures' and isinstance(r.get('measures'), list):
                r['measures'] = measures_out(r['measures'], t)
            if r.get('op') == 'expr_markers':
                for k in ('from', 'to'):
                    if k in r:
                        r[k] = t(r[k])
            if r.get('op') == 'deltas' and isinstance(r.get('deltas'), list):
                r['deltas'] = [dict(x, dt=t(x.get('dt'))) if isinstance(x, dict) else x for x in r['deltas']]
            if r.get('op') == 'cycles' and isinstance(r.get('cycles'), dict):
                r['cycles'] = dict(r['cycles'], cycleZero=t(r['cycles'].get('cycleZero')))
            if r.get('op') == 'expr' and isinstance(r.get('measures'), dict):   # its measures' stats (review 2026-12-02 B-01)
                r['measures'] = expr_measures_ns(r['measures'], t)
            if r.get('op') == 'expr_matches':
                if isinstance(r.get('matches'), list):
                    r['matches'] = [[t(a), t(b)] for a, b in r['matches']]
                if isinstance(r.get('measures'), list):   # [from, to, dt(, count)]: the count is edges, not a time
                    r['measures'] = [[t(x) for x in m[:3]] + list(m[3:]) if isinstance(m, list) else m for m in r['measures']]
                elif isinstance(r.get('measures'), dict):
                    r['measures'] = expr_measures_ns(r['measures'], t)
                if isinstance(r.get('exprs'), list):
                    r['exprs'] = [{k: t(v) if k in EXPR_TIMES else expr_measures_ns(v, t) if k == 'measures' and isinstance(v, dict) else v
                                   for k, v in x.items()} if isinstance(x, dict) else x for x in r['exprs']]
            if r.get('op') in ('gaps', 'expr') and isinstance(r.get('cut'), dict):
                r['cut'] = cut_ns(r['cut'], t)
            if r.get('op') == 'fsm_stats':
                for k, ts in (('states', ('first', 'time')), ('invalid', ('first', 'time')), ('changes', ('first',))):
                    if isinstance(r.get(k), list):
                        r[k] = [{f: t(v) if f in ts else v for f, v in x.items()} for x in r[k]]
        out.append(r)
    return out


def expr_measures_ns(ms, t):
    """An expression's measures {n, min, max, mean, count} with its times through t (the count's numbers are edges)."""
    return {k: t(v) if k in ('min', 'max', 'mean') else v for k, v in ms.items()}


def cut_ns(cut, t):
    """What the gaps on the waves leave (the gaps command's cut) with its times through t."""
    return dict(cut, kept=t(cut.get('kept')), total=t(cut.get('total')), parts=[[t(p), t(q)] for p, q in cut.get('parts') or []])


def state_conv(st, f):
    """A state with f applied to each of its times (cursor, cursor2, window, range, bookmarks, markers, the cycles' zero)
    that is there and not null."""
    t = lambda v: v if v is None or isinstance(v, bool) else f(v)
    st = dict(st)
    for k in ('cursor', 'cursor2', 'from', 'to'):
        if k in st:
            st[k] = t(st[k])
    if isinstance(st.get('range'), dict):
        st['range'] = dict(st['range'], **{k: t(st['range'][k]) for k in ('from', 'to') if k in st['range']})
    num = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool)   # a span's end may be {"bookmark": n}, a bound {"cycles": n}
    for k in ('bookmarks', 'markers'):
        if isinstance(st.get(k), list):
            st[k] = [dict(x, t=t(x['t']), **{b: t(x[b]) for b in ('dmin', 'dmax') if num(x.get(b))}) if isinstance(x, dict) and 't' in x else x
                     for x in st[k]]
    if isinstance(st.get('spans'), list):
        st['spans'] = [dict(x, **{e: t(x[e]) for e in ('from', 'to') if num(x.get(e))}) if isinstance(x, dict) else x for x in st['spans']]
    if isinstance(st.get('config'), dict) and st['config'].get('cycleZero') is not None:
        st['config'] = dict(st['config'], cycleZero=t(st['config']['cycleZero']))
    for k in ('runsOver', 'compare'):   # the window the runs are compared over, the compare's (B-51)
        if isinstance(st.get(k), dict):
            st[k] = dict(st[k], **{e: t(st[k][e]) for e in ('from', 'to') if num(st[k].get(e))})
    c = st.get('compare')
    if isinstance(c, dict):   # its other times too: the first difference, B's offset, the window asked, the stretches (review 2026-11-18 M-06)
        c = dict(c, **{e: t(c[e]) for e in ('first', 'shift') if num(c.get(e))})
        if isinstance(c.get('asked'), dict):
            c['asked'] = dict(c['asked'], **{e: t(c['asked'][e]) for e in ('from', 'to') if num(c['asked'].get(e))})
        if isinstance(c.get('signals'), dict):
            c['signals'] = {p: dict(x, spans=[[t(a), t(b)] if num(a) and num(b) else [a, b] for a, b in x['spans']])
                            if isinstance(x, dict) and isinstance(x.get('spans'), list) and all(isinstance(s, list) and len(s) == 2 for s in x['spans']) else x
                            for p, x in c['signals'].items()}
        st['compare'] = c
    return st


def state_ns(st):
    """A state's times as ns (view_get, the state command); a compare's cut of the second dump left out, its size said."""
    st = state_conv(st, lambda v: ns(v) if isinstance(v, (int, float)) else v)
    c = st.get('compare')
    if isinstance(c, dict) and isinstance(c.get('vcd'), str):
        st = dict(st, compare={**{k: x for k, x in c.items() if k != 'vcd'}, 'vcd_bytes': len(c['vcd'])})
    return st


def state_ps(st):
    """A state from the agent (set_state), its times ns or a text with a unit -> the viewer's ps (a text it cannot read: as it is)."""
    def ps(v):
        try:
            return round(ps_of(v), 3) if isinstance(v, (int, float, str)) else v
        except WaveError:
            return v
    return state_conv(st, ps)


def measures_out(rows, t):
    """The measurements (viewedit.measure_list, the measures command) with their times through t."""
    tb = lambda b: t(b) if isinstance(b, (int, float)) and not isinstance(b, bool) else b
    return [dict(r, **{'from': dict(r['from'], t=t(r['from']['t'])), 'to': dict(r['to'], t=t(r['to']['t'])), 'dt': t(r['dt'])},
                 **{k: tb(r[k]) for k in ('dmin', 'dmax') if k in r}) for r in rows]


def summary(st, timed, base=None):
    """A viewer's state (a page's edits over its own, or a live viewer's) as the agent reads it: times in ns, what is
    empty or default left out."""
    ed = base or viewedit.Editor(viewedit.Model(), st)
    t = (lambda v: ns(v) if isinstance(v, (int, float)) else v) if timed else (lambda v: v)
    out, c = {}, st.get('config') or {}
    if st.get('cursor') is not None:
        out['cursor'] = t(st['cursor'])
    if st.get('from') is not None and st.get('to') is not None:
        out['window'] = [t(st['from']), t(st['to'])]
    if st.get('cursor2') is not None:
        out['cursor2'] = t(st['cursor2'])
    if st.get('range'):
        out['range'] = [t(st['range'].get('from')), t(st['range'].get('to'))] + ([st['range']['signal']] if st['range'].get('signal') else [])
    bms = viewedit.bm_list(ed.bms())
    if bms:
        out['bookmarks'] = [dict(b, t=t(b['t'])) for b in bms]
    ars = viewedit.ar_list(ed.ars())
    if ars:
        out['arrows'] = [dict(a, id=i + 1) for i, a in enumerate(ars)]
    ms = st.get('markers') or []
    tb = lambda b: t(b) if isinstance(b, (int, float)) and not isinstance(b, bool) else b   # a bound: a time, or {"cycles": n}
    if ms:
        out['markers'] = [dict(m, id=i + 1, t=t(m.get('t')), **{k: tb(m[k]) for k in ('dmin', 'dmax') if k in m}) for i, m in enumerate(ms)]
    mk = ed.marks()   # the state's markers, else the page's own (its "measures": a cocotb test's wl.measure pairs)
    if mk and 'markers' not in st:
        out['markers'] = [dict({k: v for k, v in m.items() if v is not None and v is not False}, id=i + 1, t=t(m['t']), page=True,
                               **{k: tb(m[k]) for k in ('dmin', 'dmax') if m.get(k) is not None}) for i, m in enumerate(mk)]
    me = measures_out(viewedit.measure_list(mk), t)
    if me:
        out['measures'] = me
    ss = viewedit.span_list(ed.spans())
    if ss:
        out['spans'] = [dict(x, id=i + 1, **{'from': t(x['from']), 'to': t(x['to'])}) for i, x in enumerate(ss)]
    xs = ed.exprs()
    if xs:
        # the gaps that follow an expression: its row ƒ among them, the gaps on, on the waves (as the page's expr command answers:
        # its path kept with the gaps off is no following, review 2026-11-23 B-23)
        go = ed.gap_opt()
        fl = go['gapSignals'] if go['gaps'] and go['gapView'] else []
        out['exprs'] = [dict({'expr': e} if isinstance(e, str) else e, id=i + 1, **({'follow': True} if 'ƒ ' + x['text'] in fl else {}))
                        for i, (x, e) in enumerate(zip(xs, map(viewedit.expr_json, xs)))]
    if st.get('groups'):
        out['groups'] = st['groups']
    hl = ed.highlight()
    if hl:
        out['highlight'] = hl
    for k in ('paint', 'radix', 'analog'):
        if st.get(k):
            out[k] = st[k]
    for k in ('hidden', 'order', 'dups', 'deltas', 'bits'):
        if st.get(k):
            out[k] = st[k]
    fold = ed.fold()
    if fold:
        out['folded'] = fold
    # the layers that take rows out of the view: Only (the Modules panel's box), the FSM layer (B-29, M-08: an agent that set
    # them reads them back); the Modules panel open on a module
    for k in ('only', 'fsm', 'modules'):
        if isinstance(st.get(k), dict):
            out[k] = st[k]
    for k in ('select', 'find'):
        if st.get(k):
            out[k] = st[k]
    if c.get('sort') not in (None, 'none'):
        out['sort'] = c['sort']
    if c.get('style') not in (None, 'auto'):
        out['style'] = c['style']
    for k in ('compareMask', 'scrollbar'):   # (M-07) off: said; on is the default
        if c.get(k) is False:
            out[k] = False
    if c.get('cycles'):
        out['cycles'] = {'clock': c.get('cycleClock'), 'zero': t(c['cycleZero']) if c.get('cycleZero') is not None else None}
    g = ed.gap_opt()
    if g['gaps']:   # with the gaps command's names; view: on the waves
        out['gaps'] = {'idle': g['gapIdle'], 'keep': g['gapKeep'], 'view': g['gapView'], **{n: g[k] for n, k in (('signals', 'gapSignals'), ('clock', 'gapClock'),
                       ('aux', 'gapAux'), ('only', 'gapOnly'), ('by', 'gapBy')) if g.get(k)}}
    cmp = st['compare'] if 'compare' in st else ed.compare() if ed.m.doc else None
    if isinstance(cmp, dict):
        # the window compared with it (review 2026-11-18 M-01): "differ 0" is of from … to, not of the runs
        s = viewedit.compare_summary(cmp)
        out['compare'] = dict(s, **{k: t(s[k]) if s.get(k) is not None else None for k in ('first', 'from', 'to')},
                              **({'asked': {k: t(x) if x is not None else None for k, x in s['asked'].items()}} if s.get('asked') else {}),
                              show=st.get('compareShow') or cmp.get('show') or 'a')
    return out


def t_view_live(a):
    b = bridge()
    if a.get('rotate'):
        b.token = live_token(new=True)
    out = {'link': f'http://127.0.0.1:{b.port}'}
    path = page_arg(a)
    if path and DUMP_RE.search(path):
        if not os.path.isfile(path):
            raise WaveError(f'no such dump: {path}')
        out['page'] = path
        if a.get('off'):
            out['note'] = 'a dump in VS Code: close its tab, or turn the setting wavelens.live off there'
        else:
            if a.get('open'):
                out['opened'] = vscode_open(path, b.port)
            wait = a.get('wait', 10 if a.get('open') else max(0.0, 5 - (time.monotonic() - b.started)))
            wait = min(max(float(wait), 0.0), 30.0) if viewedit.finite(wait) else 0.0
            got = live_page({'page': path}, wait=wait)
            out['note'] = ('its tab in VS Code is connected' if got else
                           'not connected: the person opens it in VS Code with the WaveLens extension (open: true asks VS Code to)')
    elif path:
        pg = viewedit.Page(path)
        text = viewedit.put_block(pg.text, 'live', None if a.get('off') else {'port': b.port, 'token': b.token})
        if text != pg.text:
            viewedit.write_text(path, text)
        out['page'] = path
        if a.get('off'):
            out['note'] = 'the page no longer connects (reload it); a copy made while it carried the key still has it: rotate makes a new one'
        else:
            url = 'file://' + urllib.parse.quote(path)
            out['note'] = ('the page connects when opened or reloaded (it carries the key of this link: view_live off before you send it '
                           'to anyone)')
            if a.get('open'):
                out['opened'] = open_browser(path)
            wait = a.get('wait', 3 if a.get('open') else 0)
            wait = min(max(float(wait), 0.0), 30.0) if viewedit.finite(wait) else 0.0
            got = live_page({'page': path}, wait=wait)
            out['url'] = url
            if not got:
                out['note'] += '; not connected yet: ask the person to open or reload it'
    out['pages'] = [{'page': c['path'], 'title': c['title'], 'views': [v.get('key') for v in c['views']]} for c in b.pages()]
    return out


def t_to_fst(a):
    """sva fst: the VCD as an FST beside it (tb.vcd -> tb.fst) or at "out", the FSM states of its types file in it."""
    src = os.path.abspath(os.path.expanduser(str(a.get('dump') or '')))
    if not os.path.isfile(src):
        raise WaveError(f'no such file: {src}')
    exe = svabuild.find_bin(a.get('sva_bin'))
    if not exe:
        raise WaveError('no sva CLI (make sva-build, or bin/<os>-x86_64/sva): the conversion needs it')
    cmd = [exe, 'fst', src]
    if a.get('out'):
        cmd += ['--out', os.path.abspath(os.path.expanduser(str(a['out'])))]
    if a.get('types'):
        cmd += ['--types', os.path.abspath(os.path.expanduser(str(a['types'])))]
    if a.get('no_types'):
        cmd.append('--no-types')
    r = subprocess.run(cmd, capture_output=True, text=True, stdin=subprocess.DEVNULL)   # stdin is the protocol
    notes = fst_notes(r.stderr)
    if r.returncode:
        raise WaveError('; '.join(notes) or f'sva fst: exit {r.returncode}')
    # the FST as the CLI names it (out, else the dump with .fst): its last line is "<that>: N variables …"
    fst = cmd[cmd.index('--out') + 1] if '--out' in cmd else os.path.splitext(src)[0] + '.fst'
    said = r.stdout.strip().splitlines()[-1] if r.stdout.strip() else ''
    out = {'fst': fst, 'written': said[len(fst) + 2:] if said.startswith(fst + ': ') else said,
           'bytes': os.path.getsize(fst) if os.path.isfile(fst) else None}
    if notes:
        out['notes'] = notes
    return out


PROGRESS = ': progress: '   # the CLI's lines of how far it is, all of one function (main.rs progress): "sva: <what>: progress: <how far>"


def fst_notes(err):
    """The CLI's notes on stderr, without "sva: "; its lines of progress (PROGRESS: `sva fst`'s "tb.vcd: progress: 40% (line …)",
    `sva diff`'s "a.vcd ~ b.fst: progress: 3/10 (…)"; test_wavemcp pins both as the CLI writes them) are not notes."""
    return [l.removeprefix('sva: ') for l in err.splitlines() if l.strip() and not (l.startswith('sva: ') and PROGRESS in l)]


def cli_json(out):
    """The JSON the CLI wrote on stdout. Where sva cannot put fd 1 aside (Windows: main.rs stdout_aside) wellen's warnings
    ("WARN: time decreased …") stand before it: the text from the first line that opens a JSON value on (svabuild.compare)."""
    m = re.search(r'^[{\[]', out, re.M)
    return json.loads(out[m.start():] if m else out)


def dump_path(a, key='dump'):
    if not a.get(key):
        raise WaveError(f'"{key}" is required: the path of a VCD or FST')
    p = os.path.abspath(os.path.expanduser(str(a.get(key) or '')))
    if not os.path.isfile(p):
        raise WaveError(f'no such file: {p}' + (f' ("{key}")' if key != 'dump' else ''))
    return p


def sva_exe(a, what):
    exe = svabuild.find_bin(a.get('sva_bin'))
    if not exe:
        raise WaveError(f'no sva CLI (make sva-build, or bin/<os>-x86_64/sva): {what} needs it')
    return exe


def cli_time(a, k):
    """A time argument of the agent (ns, or a text with a unit) as the CLI takes it: ps, with a sign."""
    t = ps_of(a.get(k), k)
    if t is not None and abs(t - round(t)) > 1e-6:   # the CLI's times are whole ps: said, not compared somewhere else (review 2026-11-22 B-65)
        raise WaveError(f'"{k}": {json.dumps(a.get(k))} is finer than 1 ps ({t:g} ps): sva compares and cuts at whole picoseconds')
    return None if t is None else f'{round(t)}ps'


def offset_arg(c):
    """A compare's "offset" of the agent as sva diff takes it -> {"offset": "<ps>ps"}, {} without one: a number is ns, as every
    other time of the server (B-56: it went to the CLI bare, as ps), a text with a unit as it says."""
    t = ps_of(c.get('offset'), 'compare offset')
    return {} if t is None else {'offset': f'{round(t)}ps'}


def names_arg(v):
    return ','.join(v) if isinstance(v, list) else str(v)


def cli_names(path, names, scope=''):
    """The agent's signals of dump path, by the rules of the wave_ tools (a path, under scope, a unique tail), as the CLI
    takes them: full paths, a * ? pattern as it is."""
    w = wave(path, {})
    items = names if isinstance(names, list) else [x for x in str(names).split(',') if x.strip()]
    out = []
    for x in items:
        if re.search(r'[*?]', x):
            out.append(x.strip())
            continue
        p, sl = w.signals([x], scope)[1][0]
        if sl is not None:   # B-57: the CLI compares and cuts whole signals; the bus was taken in silence
            raise WaveError(f'"{x}": a part of {json.dumps(p)}; this tool takes whole signals: give "{p}"')
        out.append(p)
    return ','.join(out)


def bits_text(v):
    """A value of sva diff as an agent reads it: a bus of known bits in hex (as the CLI's text), the rest as it is."""
    return f'0x{int(v, 2):0{(len(v) + 3) // 4}x}' if len(v) > 4 and set(v) <= {'0', '1'} else v


def t_diff(a):
    """sva diff: two dumps compared change by change (streamed: neither read here) -> its JSON with the times in ns, the
    signals listed those that differ."""
    if a.get('results_a') or a.get('results_b'):   # the assertions' results of two runs: new, gone, moved failures
        if a.get('a') or a.get('b'):
            raise WaveError('"results_a" / "results_b" or "a" / "b" (dumps): one or the other')
        ra, rb = (os.path.abspath(os.path.expanduser(str(a.get(k) or ''))) for k in ('results_a', 'results_b'))
        for f in (ra, rb):
            if not os.path.isfile(f):
                raise WaveError(f'no such results JSON {f} (sva eval --json, sva_check)')
        cmd = [sva_exe(a, 'wave_diff'), 'diff', '--results', ra, rb, '--json', '-', '--limit', str(limit(a, 20))]
        for x, y in (a.get('map') or {}).items():
            cmd += ['--map', f'{x}={y}']
        r = subprocess.run(cmd, capture_output=True, text=True, stdin=subprocess.DEVNULL)
        if r.returncode not in (0, 1):
            raise WaveError(r.stderr.strip() or f'sva diff --results: exit {r.returncode}')
        d = cli_json(r.stdout)
        tf = lambda f: {k: ns(v) for k, v in f.items()}
        for x in d.get('assertions', []):
            x['new'], x['gone'] = [tf(f) for f in x.get('new', [])], [tf(f) for f in x.get('gone', [])]
            x['moved'] = [{'a': tf(m['a']), 'b': tf(m['b'])} for m in x.get('moved', [])]
            if x.get('first_new') is not None:
                x['first_new'] = ns(x['first_new'])
        d['assertions'] = [x for x in d.get('assertions', []) if x['new'] or x['gone'] or x['moved'] or x.get('lost') or x.get('found')]
        d.update(unit='ns', same=r.returncode == 0)
        d.pop('wavelens', None)
        d.pop('version', None)
        return d
    da, db = dump_path(a, 'a'), dump_path(a, 'b')
    cmd = [sva_exe(a, 'wave_diff'), 'diff', da, db, '--json', '-', '--quiet', '--limit', str(limit(a, 20)), '--rank', '5']
    for k, flag in (('from', '--from'), ('to', '--to'), ('offset', '--offset')):   # the flags written out: test_cli_flags reads them
        t = cli_time(a, k)
        if t is not None:
            cmd += [flag, t]
    if a.get('signals'):
        cmd += ['--signals', cli_names(da, a['signals'], a.get('scope') or '')]
    elif a.get('scope'):
        cmd += ['--scope', a['scope']]
    for x, y in (a.get('map') or {}).items():
        cmd += ['--map', f'{x}={y}']
    if a.get('segment'):
        cmd += ['--segment', a['segment']]
    if a.get('align'):
        cmd.append('--align')
    if a.get('spans'):
        cmd += ['--spans', str(a['spans'])]
    r = subprocess.run(cmd, capture_output=True, text=True, stdin=subprocess.DEVNULL)   # stdin is the protocol
    if r.returncode not in (0, 1):
        raise WaveError('; '.join(fst_notes(r.stderr)) or f'sva diff: exit {r.returncode}')
    d = cli_json(r.stdout)
    t = lambda v: None if v is None else ns(v)
    first = lambda f: f and {**f, 't': ns(f['t']), 'a': bits_text(f['a']), 'b': bits_text(f['b'])}
    for side in ('a', 'b'):
        d[side] = {**d[side], 'start': t(d[side].get('start')), 'end': t(d[side].get('end'))}
    d.update(unit='ns', equal=r.returncode == 0, **{k: t(d.get(k)) for k in ('from', 'to', 'offset')})
    d['first'] = first(d.get('first'))
    d['differences'] = [first(x) for x in d.get('differences', [])]
    n = limit(a, 20)
    sigs = [x for x in d.get('signals', []) if x.get('differ') or x.get('other')]
    for x in sigs:
        x['first'] = first(x.get('first'))
        if 'spans' in x:
            x['spans'] = [[ns(u), ns(v)] for u, v in x['spans']]
    d['signals'] = sigs[:n]
    if len(sigs) > n:
        d['signals_more'] = len(sigs) - n
    d['rank'] = [{**{k: v for k, v in x.items() if k != 'after_first_ps'}, 't': ns(x['t']), 'after_first': ns(x['after_first_ps']),   # ns only (B-55)
                  'a': bits_text(x['a']), 'b': bits_text(x['b'])} for x in d.get('rank', [])]
    for g in d.get('segments', []):
        for k in ('from', 'to', 'b_from', 'compared_to'):
            if k in g:
                g[k] = t(g[k])
        g['first'] = first(g.get('first'))
    if not d.get('notes'):
        d.pop('notes', None)
    d.pop('wavelens', None)
    d.pop('version', None)
    return d


RUN_ACTIONS = ('list', 'keep', 'set', 'rm', 'diff')


def t_runs(a):
    """sva runs: the runs kept of a dump (.wavelens-runs beside it, as the VS Code Runs panel keeps them) -> list: dir, runs
    (newest first); keep: the run kept; set: the run changed; rm: removed; diff: the dump against each run (or "run") over a
    window, times in ns (a run's "offset" too: a slice read at its place in a whole one); "case" NAME: each run over its test case of that name against the dump's (cocotb's marks);
    "against" RUN: that run is A instead of the dump (run "now": the dump as a B), the answer's "against" names it."""
    act = a.get('action') or 'list'
    if act not in RUN_ACTIONS:
        raise WaveError(f'"action": one of {", ".join(RUN_ACTIONS)}')
    exe = sva_exe(a, 'wave_runs')
    cmd = [exe, 'runs', act]
    d = os.path.abspath(os.path.expanduser(str(a['dir']))) if a.get('dir') else None
    dump = dump_path(a) if act in ('keep', 'diff') or (a.get('dump') and not d) else None
    if not d and not dump:
        raise WaveError('"dump" (the runs beside it) or "dir" (the directory of runs)')
    # no dir: the CLI's rule, as the VS Code panel's (the workspace's wavelens.runsDir, else .wavelens-runs beside the dump)
    if act in ('set', 'rm') and a.get('run') in (None, ''):
        raise WaveError('"run": its number or name')
    runs = a.get('run') if isinstance(a.get('run'), list) else [] if a.get('run') in (None, '') else [a['run']]
    if act in ('keep', 'diff') or (act == 'list' and dump):
        cmd.append(dump)
    if act in ('set', 'rm'):
        cmd += [str(x) for x in runs]
    if act in ('set', 'rm', 'path') and dump and not d:
        cmd.append(dump)
    cmd += (['--dir', d] if d else []) + (['--json'] if act != 'path' else [])
    if a.get('all') and act in ('list', 'diff'):
        cmd.append('--all')
    if act in ('keep', 'set'):
        if a.get('name'):
            cmd += ['--name', str(a['name'])]
        if a.get('tags') is not None:
            tags = a['tags'] if isinstance(a['tags'], list) else str(a['tags']).split(',')
            cmd += ['--tags', ','.join(str(t).strip() for t in tags)]
        if a.get('comment') is not None:
            cmd += ['--comment', str(a['comment'])]
    if act == 'keep':   # from and to: a slice, that window alone, its times from 0
        if dump and (a.get('from') is not None or a.get('to') is not None):
            window(wave(dump, {}), a)   # a window outside the dump: refused, not kept as an empty run (B-58)
        for k, flag in (('from', '--from'), ('to', '--to')):
            t = cli_time(a, k)
            if t is not None:
                cmd += [flag, t]
    # cases: a file (a marks file, a list), "none", or a list [{name, from, to}] (times in ns or with a unit) on stdin
    feed = None
    cases = a.get('cases')
    if cases is not None and act in ('keep', 'set', 'diff'):
        if isinstance(cases, list):
            ps = lambda v: v * 1000 if isinstance(v, (int, float)) and not isinstance(v, bool) else v
            feed = json.dumps([{**c, 'from': ps(c.get('from')), 'to': ps(c.get('to'))} for c in cases if isinstance(c, dict)])
            cmd += ['--cases', '-']
        else:
            cmd += ['--cases', str(cases) if str(cases) == 'none' else os.path.abspath(os.path.expanduser(str(cases)))]
    if act == 'diff' and a.get('case'):
        cmd += ['--case', str(a['case'])]
    if act == 'diff':
        if a.get('against') not in (None, ''):
            cmd += ['--against', str(a['against'])]
        for x in runs:
            cmd += ['--run', str(x)]
        for k, flag in (('from', '--from'), ('to', '--to')):
            t = cli_time(a, k)
            if t is not None:
                cmd += [flag, t]
        if a.get('signals'):
            cmd += ['--signals', cli_names(dump, a['signals'], a.get('scope') or '')]
        elif a.get('scope'):
            cmd += ['--scope', a['scope']]
        for x, y in (a.get('map') or {}).items():
            cmd += ['--map', f'{x}={y}']
        cmd += ['--limit', str(limit(a, 20))]
    r = subprocess.run(cmd, capture_output=True, text=True, **({'input': feed} if feed is not None else {'stdin': subprocess.DEVNULL}))
    try:
        out = cli_json(r.stdout) if r.stdout.strip() else None
    except ValueError:
        out = None
    if out is None or (r.returncode not in (0, 1) and act != 'diff'):
        raise WaveError('; '.join(fst_notes(r.stderr)) or f'sva runs {act}: exit {r.returncode}')
    t = lambda v: None if v is None else ns(v)
    case = lambda c: c and {**c, 'from': t(c.get('from')), 'to': t(c.get('to')), **({'offset': t(c['offset'])} if 'offset' in c else {})}
    run = lambda x: {**x, 'start': t(x.get('start')), 'end': t(x.get('end')), **({'cases': [case(c) for c in x['cases']]} if x.get('cases') else {}),
                     **({'slice': {'from': t(x['slice'].get('from')), 'to': t(x['slice'].get('to'))}} if x.get('slice') else {})} \
        if 'start' in x else x
    if act == 'list':
        return {'dir': out.get('dir', d), 'unit': 'ns', 'runs': [run(x) for x in reversed(out.get('runs', []))], 'others': out.get('others', 0)}
    if act in ('keep', 'set'):
        return {'unit': 'ns', **run(out)}
    if act == 'rm':
        return {'unit': 'ns', 'removed': [run(x) for x in out.get('removed', [])]}
    first = lambda f: f and {**f, 't': ns(f['t']), 'a': bits_text(f['a']), 'b': bits_text(f['b'])}
    for x in out.get('runs', []):
        for k in ('from', 'to', 'offset'):   # offset: a slice at its place (B's time is A's plus it)
            if k in x:
                x[k] = t(x[k])
        if 'first' in x:
            x['first'] = first(x['first'])
        for s in x.get('signals', []):
            s['first'] = first(s.get('first'))
        if x.get('case'):
            x['case'] = case(x['case'])
    if out.get('case'):
        out['case'] = case(out['case'])
    if out.get('against'):   # A, a run: {id, name, file} (null: the dump)
        out['against'] = run(out['against'])
    out.update(unit='ns', **{k: t(out.get(k)) for k in ('from', 'to')})
    out.pop('wavelens', None)
    out.pop('version', None)
    return out


def t_cut(a):
    """sva vcd (out *.vcd) or sva fst (out *.fst) --from --to --signals [--zero]: a window of a dump as a small dump of its own
    (the values at "from" first), in the format its name says: the tools read a dump by its name."""
    src = dump_path(a)
    out = os.path.abspath(os.path.expanduser(str(a.get('out') or '')))
    if not a.get('out') or out == src:
        raise WaveError('"out": the dump to write, x.vcd or x.fst (not the dump itself)')
    fst = out.lower().endswith('.fst')
    if not fst and not out.lower().endswith('.vcd'):
        raise WaveError(f'"out": {os.path.basename(out)}: a .vcd or a .fst name (the cut is written in the format its name says)')
    exe = sva_exe(a, 'wave_cut')
    cmd = [exe, 'fst' if fst else 'vcd', src, '--out', out]   # the same keys either way (sva fst's line on stdout: not read)
    base = len(cmd)
    window(wave(src, {}), a)
    for k, flag in (('from', '--from'), ('to', '--to')):
        t = cli_time(a, k)
        if t is not None:
            cmd += [flag, t]
    if a.get('signals'):
        cmd += ['--signals', cli_names(src, a['signals'])]
    if a.get('zero'):
        cmd.append('--zero')
    if fst and len(cmd) == base:   # nothing to cut: sva fst copies a VCD, an FST is cut from its start
        cmd += ['--from', '0ps']
    r = subprocess.run(cmd, capture_output=True, text=True, stdin=subprocess.DEVNULL)
    if r.returncode:
        raise WaveError('; '.join(fst_notes(r.stderr)) or f'sva {cmd[1]}: exit {r.returncode}')
    # what the cut holds: its declarations and its first and last time, read off its text
    head, times, nvar = True, [], 0
    if fst:   # its declarations and its first and last times, as text
        h = subprocess.run([exe, 'vcd', out, '--header'], capture_output=True, text=True, stdin=subprocess.DEVNULL)
        if h.returncode:
            raise WaveError('; '.join(fst_notes(h.stderr)) or f'sva vcd --header: exit {h.returncode}')
    with (io.StringIO(h.stdout) if fst else open(out, encoding='utf-8', errors='replace')) as f:
        for line in f:
            if head:
                nvar += line.lstrip().startswith('$var ')
                head = '$enddefinitions' not in line
            elif line.startswith('#'):
                times.append(line[1:].strip())
    d = dumpscan.read(out, body=None)
    unit = d.unit_ps if d else None
    res = {'out': out, 'bytes': os.path.getsize(out), 'variables': nvar}
    if times and unit:
        res.update(unit='ns', **{'from': ns(int(times[0]) * unit), 'to': ns(int(times[-1]) * unit)})
    return res


def t_view_edit(a):
    if a.get('config'):   # the config file a page is built from: the marks a rebuild keeps
        if a.get('page') or a.get('save'):
            raise WaveError('"config" or "page": one of them (a config: its views\' bookmarks, arrows, spans)')
        path = os.path.abspath(os.path.expanduser(str(a['config'])))
        fp = a.get('from_page')
        keys = a.get('keys') if isinstance(a.get('keys'), list) or a.get('keys') is None else str(a['keys']).split(',')
        res, key, changed = viewedit.edit_config(path, ops_in(a.get('ops') or [], True) if a.get('ops') or not fp else [], a.get('view'),
                                                 os.path.abspath(os.path.expanduser(str(fp))) if fp else None, keys)
        errs = sum(1 for r in res if 'error' in r)
        out = {'config': path, 'view': key, 'results': res, 'changed': changed,
               'note': 'nothing written: a command failed' if errs else 'written into the config: mkhtml.py builds the page with them' if changed else
               'nothing changed'}
        if errs:
            out['errors'] = errs
        return out
    if a.get('save') and page_arg(a) and DUMP_RE.search(page_arg(a)):   # before anything is done: no edit twice on a retry
        raise WaveError('save: a dump has no page file to write into (VS Code keeps the view of its tab; Save in the tab writes a .view.json)')
    mode, where, v = target(a)
    note = ''
    if mode == 'live':
        try:
            return live_edit(a, where, v)
        except LiveLate as e:   # the page took them: never done again on the file, the page runs them (B-52)
            return {'live': where['path'], 'view': v.get('key'), 'results': None, 'note': f'{e}: applied there, the results unknown '
                    '(view_get reads the state when it is done)'}
        except LiveGone as e:   # the tab went before it answered the edit: the file, when there is one
            if not page_arg(a) or DUMP_RE.search(page_arg(a)):
                raise
            where, note = page_arg(a), f' ({e})'
    pg = viewedit.Page(where)
    key = pg.view(a.get('view'))
    timed = 'time' in pg.waves[key]
    res, key, rev = viewedit.edit_page(where, ops_in(a.get('ops'), timed), key)
    out = {'page': where, 'view': key, 'results': ns_out(res, timed),
           'note': ('written into the page: the person sees it when they open or reload it' if rev else 'nothing changed') + note +
                   (f' — {pg.old_note()}' if pg.old_note() else '')}
    errs = sum(1 for r in out['results'] if isinstance(r, dict) and 'error' in r)
    if errs:
        out['errors'] = errs
    return out


def live_compare(op, where, v, a):
    """compare {dump} for a live viewer (it reads no file by itself): sva diff here, the page gets {result}. The page's file
    gives the rows and the dump beside it; a dump's tab in VS Code is that dump, every signal of it."""
    if not (isinstance(op, dict) and op.get('op') == 'compare' and op.get('dump') and op.get('result') is None):
        return op
    path = page_arg(a) or (where['path'] if os.path.isfile(where['path']) else None)
    args = {**{k: x for k, x in op.items() if k != 'op'}, **offset_arg(op)}
    if path and DUMP_RE.search(path):
        exe = svabuild.find_bin(a.get('sva_bin'))
        if not exe:
            raise WaveError('compare dump: needs the sva CLI (make sva-build, or bin/<os>-x86_64/sva)')
        b = os.path.join(os.path.dirname(path), os.path.expanduser(str(args['dump'])))
        win = viewedit.window_of(args)   # from … to: that window only (review 2026-11-18 M-03)
        res = svabuild.compare(exe, args.get('a') or path, b, None, win and win[0], win and win[1], args.get('map'), args.get('offset'))
        if win:
            res['asked'] = {'from': win[0], 'to': win[1]}
    elif path:
        pg = viewedit.Page(path)
        res = viewedit.compare_dump(pg.model(pg.view(v.get('key'))), os.path.dirname(os.path.abspath(path)), args)
    else:
        raise WaveError('compare dump: the live page has no file here to find its dump beside: give "page", or "a" with the dump of its waves')
    return {'op': 'compare', 'result': res, **{k: op[k] for k in ('show', 'mask') if op.get(k) is not None}}


def live_edit(a, where, v):
    ops = [live_compare(o, where, v, a) for o in ops_in(a.get('ops'), v.get('timed'))]   # before any is sent: none done twice
    res = BRIDGE[0].send(where['cid'], v.get('key'), ops)
    out = {'live': where['path'], 'view': v.get('key'), 'results': ns_out(res, v.get('timed'))}
    if a.get('save'):   # the page answered: the edit is done there; never done again on the file (the person's own would go)
        try:
            path = page_arg(a)   # the file the agent named, the page's word for its path checked against it: a page does not choose what is written
            if not path or not same_file(path, where['path']):
                raise WaveError('give "page", the file of this page' if not path else f'{path} is not this page ({where["path"]})')
            st = BRIDGE[0].send(where['cid'], v.get('key'), [{'op': 'state'}])[0]
            st = st.get('state') if isinstance(st, dict) else None
            if not isinstance(st, dict):
                raise WaveError(f'the live page gave no state ({json.dumps(st)[:100]})')
        except WaveError as e:
            out['saved'] = None
            out['note'] = f'applied live, not saved into the page\'s file: {e}'
        else:
            pg = viewedit.Page(path)
            key = pg.view(v.get('key'))
            pg.put(key, {k: x for k, x in st.items() if k not in ('wavelens', 'version', 'title')})
            pg.save()
            out['saved'] = pg.path
    errs = sum(1 for r in out['results'] if isinstance(r, dict) and 'error' in r)
    if errs:
        out['errors'] = errs
    return out


def t_view_get(a):
    if a.get('rows') is None and any(a.get(k) is not None for k in ('scope', 'own', 'kind', 'sort')):   # (taken silently: M-10)
        raise WaveError('"scope", "own", "kind" and "sort" are of "rows": give rows ("" all)')
    mode, where, v = target(a)
    if mode == 'live':
        try:
            return live_get(a, where, v)
        except LiveGone:
            if not page_arg(a) or DUMP_RE.search(page_arg(a)):
                raise
            where = page_arg(a)
    pg = viewedit.Page(where)
    key = pg.view(a.get('view'))
    m = pg.model(key)
    ed = viewedit.Editor(m, pg.state(key))
    out = {'page': where, 'view': key, 'views': list(pg.waves), 'edits': pg.rev(key)}
    out.update((state_ns(ed.st) if m.timed else ed.st) if a.get('full') else summary(ed.st, m.timed, ed))
    if a.get('rows') is not None:
        out['rows'] = ed.c_rows(rows_op(a))
        if 'in_view' in out['rows']:
            out['in_view'] = out['rows']['in_view']
    if a.get('modules'):   # the Modules panel as the page opens with it (M-06; its picked are the live page's)
        out['modules'] = ed.c_modules({})
    if a.get('picture'):   # the page's file in a headless Chromium (tools/pageshot.py, playwright: optional)
        png, why = page_picture(where, key)
        if png:
            return Image(png, out)
        out['note'] = f'no picture: {why}; live: view_live'
    return out


def page_picture(path, key, theme='dark'):
    """A PNG (base64) of one view of a page's file, made by tools/pageshot.py -> (png | None, why not)."""
    import base64
    exe = [sys.executable, os.path.join(ROOT, 'tools', 'pageshot.py')]
    with tempfile.TemporaryDirectory(prefix='wavemcp-shot-') as d:
        env = dict(os.environ, PYTHONDONTWRITEBYTECODE='1')
        try:
            r = subprocess.run(exe + [path, '--view', key, '--theme', theme, '--out', d], capture_output=True, text=True, stdin=subprocess.DEVNULL,
                               timeout=120, env=env)
        except subprocess.TimeoutExpired:
            return None, 'pageshot.py took more than 2 minutes'
        try:
            made = json.loads(r.stdout or '[]')
        except json.JSONDecodeError:
            made = []
        if r.returncode == 2 or not made:
            return None, (r.stderr.strip().splitlines() or ['pageshot.py failed'])[-1].replace('pageshot: ', '')
        with open(made[0]['path'], 'rb') as f:
            return base64.b64encode(f.read()).decode(), None


def rows_op(a):
    """view_get's rows: the command rows with each row's state in the view (M-07: hidden, out, folded) and its count, in_view;
    scope, own, kind, sort passed on when given."""
    op = {'op': 'rows', 'pattern': a['rows'] or '', 'limit': limit(a, 200), 'offset': offset(a), 'view': True}
    op.update({k: a[k] for k in ('scope', 'own', 'kind', 'sort') if a.get(k) is not None})
    return op


def live_get(a, where, v):
    ops = [{'op': 'state'}]
    if a.get('rows') is not None:
        ops.append(rows_op(a))
    if a.get('modules'):
        ops.append({'op': 'modules'})
    res = BRIDGE[0].send(where['cid'], v.get('key'), ops)
    got = lambda r, k: r[k] if isinstance(r, dict) and isinstance(r.get(k), (dict, str)) else fail_live(r)
    st = got(res[0], 'state')
    out = {'live': where['path'], 'view': v.get('key'), 'views': [x.get('key') for x in where['views']]}
    out.update((state_ns(st) if v.get('timed') else st) if a.get('full') else summary(st, v.get('timed')))
    plain = lambda r: {k: x for k, x in r.items() if k != 'op'} if isinstance(r, dict) and 'error' not in r else fail_live(r)
    if a.get('rows') is not None:
        out['rows'] = plain(res[1])
        if 'in_view' in out['rows']:
            out['in_view'] = out['rows']['in_view']
    if a.get('modules'):
        out['modules'] = plain(res[-1])
    if (out.get('gaps') or {}).get('view'):   # the gaps on the waves: what they leave
        cut = ns_out(BRIDGE[0].send(where['cid'], v.get('key'), [{'op': 'gaps'}]), v.get('timed'))[0]
        if isinstance(cut, dict) and isinstance(cut.get('cut'), dict):
            out['gaps'] = dict(out['gaps'], cut=cut['cut'])
    if a.get('picture'):
        pic = BRIDGE[0].send(where['cid'], v.get('key'), [{'op': 'picture', 'format': 'png'}])[0]
        return Image(got(pic, 'png'), out)
    return out


def fail_live(r):
    raise WaveError(str(r['error']) if isinstance(r, dict) and r.get('error') else f'the live page answered {json.dumps(r)[:200]}')


class Image:
    """A tool's answer with a picture (MCP image content) and its JSON."""

    def __init__(self, png, data):
        self.png, self.data = png, data


# ---------------- the tool list ----------------
# The schemas go into the agent's context on every request: short, the conventions (names, times, sampling) once in
# INSTRUCTIONS; a parameter described only where its name does not say it (tests/mcp_bench.py measures the cost).
S, N, B = {'type': 'string'}, {'type': 'integer'}, {'type': 'boolean'}
L = {'type': 'array', 'items': S}
T = {'type': ['number', 'string']}
CLOCK_EDGE = {'type': 'string', 'enum': ['posedge', 'negedge', 'edge', 'rise', 'fall', 'change'], 'description': 'of the clock: posedge (rise), negedge (fall), edge (change)'}
ANY_EDGE = {'type': 'string', 'enum': ['rise', 'fall', 'change', 'any', 'posedge', 'negedge', 'edge'],
            'description': 'a signal\'s: rise fall change; an expr\'s clock: posedge negedge edge (either word of a pair)'}
COMMON = {'dump': S, 'signals': L, 'scope': S, 'from': T, 'to': T, 'radix': {'type': 'string', 'description': 'hex dec signed bin …; default: a bus of 6 bits or fewer in decimal, wider in hex (0x…)'},
          'limit': N, 'types': {'type': 'string', 'description': 'types file (default: <dump>.types.json beside it)'}, 'no_types': B}


def tool(name, fn, desc, props, required=('dump',), ro=True):
    """readOnlyHint: a client may call the tool without asking (codex exec calls no other tool without approval)."""
    props = {k: COMMON.get(k, v) if v is None else v for k, v in props.items()}
    return {'name': name, 'fn': fn, 'description': desc,
            'inputSchema': {'type': 'object', 'properties': props, 'required': list(required)},
            'annotations': {'readOnlyHint': True} if ro else {'readOnlyHint': False, 'destructiveHint': False}}


TOOLS = [
    tool('wave_info', t_info, 'A dump at a glance: time span, signal count, scopes, clocks with period, resets. scopes: [path, its signals with '
         'the scopes under], three levels breadth first, 40 at most ("scopes_hidden": the child scopes not listed, by parent; wave_scopes '
         'lists every one); signals: events apart; changes: a net under several paths once; a struct\'s members count each.',
         {'dump': None, 'types': None, 'no_types': None}),
    tool('wave_scopes', t_scopes, 'The scopes under a scope (none: the top ones) -> [path, kind, own, all, scopes, changes]: walk the '
         'hierarchy with it, then wave_signals for a scope\'s signals. own: its own signals; all: with the scopes under; scopes: its child '
         'scopes (0: a leaf); changes: of all. depth: levels (default 1; with pattern every level); pattern: substring or glob (* ?) of '
         'the path or name, any case; kind: module interface struct union task function begin fork generate package array (an '
         'unpacked array) …; sort: decl (default) name signals own changes (the last three largest first; desc reverses); empty: false leaves out the ones with no '
         'signal; limit 200 (10000 at most), offset: the last answer\'s next_offset (an answer too long is cut to fit).',
         {'dump': None, 'scope': None, 'depth': N, 'pattern': S, 'kind': {'type': ['string', 'array'], 'items': S},
          'sort': {'type': 'string', 'enum': list(dumpscan.SCOPE_SORTS)}, 'desc': B, 'empty': B, 'limit': None, 'offset': N}),
    tool('wave_signals', t_signals, 'Find signals -> [path, width, changes, extra], in the dump\'s order. With a scope (or "of") the answer '
         'has its own / all / scopes counts too. pattern: substring or glob (* ?) of the path, the path under scope or the name, any case, '
         'never a regex; own: the scope\'s own signals only (depth: levels of scopes under it, 1 = own); of: a signal -> the signals of its '
         'scope; sort: decl name width kind changes activity (width changes activity largest first; desc reverses); width: 8 ">1" ">=32" '
         '"8..16"; kind: wire reg logic integer real string parameter event enum …; aliases: all | first (a net once) | mark (extra '
         '"=<its first path>"); from / to: the changes counted in that window (400 signals at most after the filters), active: the ones '
         'that change (there); count: the totals only. limit 200 (10000 at most), offset: the last answer\'s next_offset (an answer '
         'too long is cut to fit, "cut").',
         {'dump': None, 'pattern': S, 'scope': None, 'of': S, 'own': B, 'depth': N, 'active': B,
          'sort': {'type': 'string', 'enum': list(dumpscan.SIGNAL_SORTS)},
          'desc': B, 'width': {'type': ['integer', 'string']}, 'kind': {'type': ['string', 'array'], 'items': S},
          'aliases': {'type': 'string', 'enum': ['all', 'first', 'mark']}, 'from': None, 'to': None, 'count': B, 'limit': None, 'offset': N}),
    tool('wave_values', t_values, 'Values of signals at one or more times (side "before": just before the changes at that time).',
         {'dump': None, 'types': None, 'no_types': None, 'signals': None, 'at': {'type': ['number', 'string', 'array'], 'items': T}, 'side': S, 'scope': None, 'radix': None},
         ('dump', 'signals', 'at')),
    tool('wave_changes', t_changes, 'Value changes of signals in a window: value at "from", then [t, value], limit per signal.',
         {'dump': None, 'types': None, 'no_types': None, 'signals': None, 'from': None, 'to': None, 'scope': None, 'radix': None, 'limit': None}, ('dump', 'signals')),
    tool('wave_sample', t_sample, 'Table per clock cycle [cycle, t, values], sampled before the edge; only_changes (default true) '
         'drops rows equal to the one before; clock: default the nearest.',
         {'dump': None, 'types': None, 'no_types': None, 'signals': None, 'clock': S, 'edge': CLOCK_EDGE, 'only_changes': B, 'from': None, 'to': None, 'scope': None,
          'radix': None, 'limit': None}, ('dump', 'signals')),
    tool('wave_find', t_find, 'Search -> match count and first matches. expr: SV expression or sequence per clock cycle (sva engine; '
         '"req && !ack", "req ##[1:3] ack", "$rose(x)"; names under scope). Or signal + edge (rise fall change) or value: exact times. '
         'values: signals whose values each match\'s row carries (a table in one call: an expr\'s at its last cycle, sampled as it is; '
         'an edge\'s or a value\'s at its time, after the changes there). An expr measured (the page\'s ⟷): measure next (from each '
         'stretch of matches — cycles of matches one after another — to the next one\'s start) or each (over each stretch), count a signal '
         'whose edges each counts in (start, end] ("clk", "clk:fall" or {signal, edge: rise fall edge change}; a bus: change) -> '
         'measures {kind, n, min, max, mean, count {signal, edge, min, max, total}, cut?, truncated?}, measure_rows [from, to, dt, count], '
         'ns; measures_next_from: the from of the next page of them; a stretch cut by the window (measures.cut) is left out of the numbers.',
         {'dump': None, 'types': None, 'no_types': None, 'expr': S, 'clock': S, 'signal': S, 'edge': ANY_EDGE, 'value': T, 'from': None, 'to': None, 'scope': None,
          'limit': None, 'radix': None, 'values': COMMON['signals'], 'defines': {'type': ['object', 'array'], 'items': S},
          'measure': {'type': 'string', 'enum': list(MEASURE_KINDS)}, 'count': {'type': ['string', 'object']}}),
    tool('wave_explain', t_explain, 'One call from a moment to what to look at: expr (its nth match), assert ("name@scope" with sva: its files; its '
         'nth failure, the window from the attempt\'s start), b (the first difference with that dump, '
         'and who differed next) or t (a time, with signals) -> at, its window (before / after cycles of the clock), its signals and their values '
         'there (a wave_sample table; with b, table_b: the other run\'s); out (.html): a page of that window with a marker and the cursor there.',
         {'dump': None, 'types': None, 'no_types': None, 'expr': S, 'assert': S, 'sva': L, 'clock': S, 'nth': N, 'b': S, 'map': {'type': 'object'}, 'offset': T, 't': T,
          'signals': None, 'scope': None, 'before': N, 'after': N, 'limit': None, 'out': S, 'title': S}, ('dump',), ro=False),
    tool('wave_around', t_around, 'What the signals do round an expression\'s matches: each stretch of matches '
         '(its cycles together) a window of before / after cycles of the clock round its start (at end: its end; both: each change of '
         'it, the gaps that follow it), windows that touch one part, the rest left out -> matches, stretches, parts, gaps, kept of total; windows '
         '[from, to, matches, per signal initial and its first changes]; per signal changed_in (windows), after / before {n, min, max}: the '
         'cycles from a match to its first change after it and from its last change before it, at_match: its values there. signals: '
         'default the expression\'s; out (.html): the page, the expression a row and its gaps on the waves (keep: the larger of before and after).',
         {'dump': None, 'types': None, 'no_types': None, 'expr': S, 'clock': S, 'signals': None, 'at': {'type': 'string', 'enum': list(AROUND_AT)},
          'before': N, 'after': N, 'changes': N, 'from': None, 'to': None, 'scope': None, 'limit': None, 'radix': None, 'out': S, 'title': S,
          'defines': {'type': ['object', 'array'], 'items': S}}, ('dump', 'expr'), ro=False),
    tool('wave_events', t_events, 'Every occurrence of events over the dump in one call, each a window of before (2) / after (4) clock '
         'cycles round it: events [{expr} | {signal, edge rise/fall/change | value} | {assert "name@scope", result fail/pass, with sva: its '
         'files}], each with a name (expr alone: one event; "A then B within N": expr "A ##[1:N] B"). at: start, end, span. join (true): '
         'the cycles an expression holds in a row one occurrence. signals: names, * patterns, {scope, active: n} (the n that change in most '
         'windows); default the events\' own (an assertion\'s: give them). -> events (each one\'s true count), shapes (the windows\' 1-bit / '
         'enum strings counted over every occurrence, the distinct behaviours first; false, or {by, top: 8}), windows [n, cycle (the '
         'occurrence\'s first, the edge that samples it), t (ns: that edge; of a signal event its change), len (cycles), shape, a string per '
         'signal] (format wave; table, changes, none), complete; cut at limit (10) or 16 kB: truncated.next.cursor, given to the same call. '
         'pick {shape: k} | {n: [...]} (the windows listed); out .html (a page cut to every match) or .json (every window into a file).',
         {'dump': None, 'types': None, 'no_types': None, 'events': {'type': ['array', 'object', 'string'], 'items': {'type': ['object', 'string']}},
          'expr': S, 'clock': S, 'edge': CLOCK_EDGE, 'scope': None, 'from': None, 'to': None, 'before': N, 'after': N,
          'at': {'type': 'string', 'enum': list(EVENTS_AT)}, 'signals': {'type': ['array', 'string'], 'items': {'type': ['string', 'object']}},
          'format': {'type': 'string', 'enum': list(EVENTS_FORMATS)}, 'shapes': {'type': ['boolean', 'object']}, 'limit': None, 'cursor': S,
          'pick': {'type': 'object'}, 'join': B, 'radix': None, 'out': S, 'title': S, 'sva': L,
          'defines': {'type': ['object', 'array'], 'items': S}},
         ('dump',), ro=False),
    tool('wave_fsm', t_fsm, 'An FSM\'s states in a dump: each state\'s entries, first entry, time held and share, the states never reached, '
         'the values of no state (x, z, a code without a label), its changes by count. Its table: the dump\'s (FST), the types file, or enum {code: label}.',
         {'dump': None, 'types': None, 'no_types': None, 'signal': S, 'enum': {'type': 'object'}, 'from': None, 'to': None, 'scope': None}, ('dump', 'signal')),
    tool('wave_stats', t_stats, 'Aggregates over a window. Bit: rises, falls, high %, pulse widths, period. Bus: changes, distinct, '
         'longest-held values, min, max.', {'dump': None, 'types': None, 'no_types': None, 'signals': None, 'from': None, 'to': None, 'scope': None, 'radix': None},
         ('dump', 'signals')),
    tool('sva_check', t_sva, 'Evaluate SystemVerilog assertions (files, packages first, and/or source text) over the dump in scope -> '
         'failed with first failures [cycle, t, start_cycle, start_t, note], passed, vacuous, not_evaluated, covers. per: a verdict a '
         'window in the same pass, "tests" (the tests of marks, the cocotb marks file) or [{name, from, to}] -> per [{name, from, to, '
         'failed [[assertion, failures]], passed}] and each failed one\'s "in" (its windows); an attempt counts where it starts.',
         {'dump': None, 'files': L, 'source': S, 'scope': None, 'assertions': L, 'from': None, 'to': None, 'max_failures': N,
          'per': {'type': ['string', 'array'], 'items': {'type': 'object'}}, 'marks': S,
          'details': B, 'defines': {'type': ['object', 'array'], 'items': S}}),
    tool('wave_page', t_page, 'Write a WaveLens viewer page (out .html) or WaveJSON (out .json) of signals to show a person; clock '
         '(name or "auto"): a cell per cycle, auto_gap "16:2" folds idle cycles; sva files + bind ["name@scope"]; compare: a second dump '
         '(or {dump, map, offset, segment, align, show}: offset B later by that much, ns as every time; show the run it opens with, a, b '
         'or overlay) whose differences the page shows; signals of one name in several scopes: rows named by the end of their path that '
         'tells them apart (notes); '
         'marks: the marks file of a cocotb run, its tests as spans and bookmarks (marks_views "tests": each test apart, "both": and the whole run).',
         {'dump': None, 'types': None, 'no_types': None, 'signals': None, 'out': S, 'clock': S, 'from': None, 'to': None, 'scope': None, 'auto_gap': S, 'sva': L,
          'bind': L, 'title': S, 'compare': {'type': ['string', 'object']}, 'marks': S, 'marks_views': {'type': 'string', 'enum': list(testmarks.SPLITS)}},
         ('dump', 'signals', 'out'), ro=False),
    tool('wave_tests', t_tests, 'The tests of a cocotb run from the marks file it left (wavelens_cocotb, the same times as its dump) -> summary, '
         'tests [n, name, result pass/fail/xfail/run, from, to, checks, failed_checks, message, where]; test (a number or name): one, with '
         'its whole docstring (text), its own rows (signals), phases and marks, each check with got and expected (got_all, expected_all, at where a long value was cut); '
         'its steps by length, the longest first (steps, total, longest; steps: true: only them). A test\'s measures (wl.measure: label, from, to, dt, min, max, ok; '
         'ok null: a bound in cycles), measures_failed; slowest: the five longest steps of the run. from / to are a test\'s window for wave_changes, wave_find, wave_sample. '
         'marks a directory: a regression, every marks file under it -> summary, totals, failures first [file, n, name, result, from, message, where], '
         'runs [file, summary, tests, failed] the failed first.',
         {'marks': S, 'test': {'type': ['integer', 'string']}, 'limit': None, 'steps': B}, ('marks',)),
    tool('wave_to_fst', t_to_fst, 'Convert a VCD to an FST beside it (tb.vcd -> tb.fst; out: another file), as GTKWave\'s vcd2fst, '
         'keeping the enum tables (FSM states) and attributes; the states of tb.types.json beside it go in too (types: another file, '
         'no_types: none) -> fst, what was written, notes (file:line).',
         {'dump': None, 'out': S, 'types': S, 'no_types': B}, ('dump',), ro=False),
    tool('wave_diff', t_diff, 'Compare two dumps a and b (VCD/FST, streamed: hundreds of MB) change by change, as the viewer\'s Compare… '
         'does -> compared, differ, first [t, signal, a, b], the signals that differ, only_a, only_b, segments. map {"tb_a.if": "tb_b.if"}: '
         'a\'s scope or path -> b\'s; offset: b later by that much; segment: a signal (a test case number), counts per value; align: '
         'segment k of b on segment k of a; rank: the first five signals by their first difference (who differed first, what followed); '
         'signals: whole ones (a bit-select is refused, the CLI compares a bus whole). '
         'results_a, results_b (instead of a, b): the assertions\' results of two runs (sva eval --json) -> new, gone, moved failures per assertion.',
         {'a': S, 'b': S, 'signals': None, 'scope': None, 'from': None, 'to': None, 'offset': T, 'map': {'type': 'object'}, 'segment': S,
          'align': B, 'limit': None, 'spans': N, 'results_a': S, 'results_b': S}, ()),
    tool('wave_runs', t_runs, 'The runs kept of a dump (.wavelens-runs beside it, FSTs with a name, tags, a comment: the ones the VS Code '
         'Runs panel keeps) -> action list: dir, runs of this dump [id, name, tags, comment, kept, dump, start, end] newest first '
         '(others: of other dumps, all: true lists them); keep: the dump as a '
         'run (name, tags, comment); set: a run\'s name, tags, comment; rm: runs removed; diff: the dump against each run (run: a number, '
         'a name or a list of them) over a window (from, to; signals, scope, map) -> per run signals_compared, signals_differ, first '
         '[t, signal, a, b], the signals that differ (limit). Which run before broke it: diff over the test\'s window. '
         'Test cases: keep stores a run\'s cases (cocotb\'s wavelens.marks.json beside the dump, or cases: a file, "none", or '
         '[{name, from, to}]; set changes them); diff case: NAME compares each run\'s case NAME with the dump\'s (from/to: the '
         'dump\'s window of it, else its cases), wherever it is in the run (case.offset), over the shorter. '
         'keep from, to: a slice, that window of the dump alone as a run, its times from 0 (slice: its window in the dump), so slices '
         'compare with each other from their first sample (diff against: one slice, run: another); a slice and a whole one: at its '
         'place (the run\'s offset: B\'s time is A\'s plus it). Every time in ns. '
         'diff against: a run (number or name) compared with the others instead of the dump (run: "now" adds the dump), '
         'the window in its time, the answer\'s against: {id, name, file}. '
         'Then wave_diff with b = dir/file of a run for the details.',
         {'action': {'type': 'string', 'enum': list(RUN_ACTIONS)}, 'dump': S, 'dir': S, 'run': {'type': ['integer', 'string', 'array'], 'items': {'type': ['integer', 'string']}},
          'all': B, 'name': S, 'tags': {'type': ['string', 'array'], 'items': S}, 'comment': S, 'from': None, 'to': None, 'signals': None, 'scope': None,
          'map': {'type': 'object'}, 'limit': None, 'case': S, 'against': {'type': ['integer', 'string']},
          'cases': {'type': ['string', 'array'], 'items': {'type': 'object'}}}, (), ro=False),
    tool('wave_cut', t_cut, 'Cut a window (and some signals) out of a dump into a small dump (out: x.vcd a VCD, x.fst an FST; another name '
         'is refused): the values at "from" first, then the changes up to "to"; zero: its times from 0 (from is 0, a page needs no offset) '
         '-> out, bytes, variables, from, to; signals: whole ones (a bit-select is refused). For Compare… on a page, a fixture, a report, '
         'sending one test case.',
         {'dump': None, 'out': S, 'from': None, 'to': None, 'signals': None, 'zero': B}, ('dump', 'out'), ro=False),
    tool('view_edit', t_view_edit, 'Mark up a WaveLens page for a person (live in their browser when connected by view_live, else in the '
         'page file: they reload it). ops in order, each {op, …}: ' +
         ' '.join(f'{k}({v})' + ('·live' if k in viewedit.LIVE_ONLY else '') for k, v in viewedit.COMMANDS.items()
                  if k not in ('state', 'set_state', 'rows', 'picture')) +
         ' (·live: in a connected page only). t/from/to in ns; signals: path, name, path tail or * pattern; bookmark: a numbered circle with a text (no signal: on the time '
         'axis); arrow from/to: bookmark numbers; group: a folder of signals at the top; only: just these modules on the waves (with their '
         'submodules); edge: the cursor to the next edge. config (instead of page): a mkhtml config file, bookmark / arrow / span '
         'on its view, kept by a rebuild (a bookmark\'s "at" event stays until a t replaces it), the rest of its look (group, radix, marker, '
         'deltas, hide, paint, expr …) its "state" the page opens with, view its window; from_page: a page\'s whole view into it (keys: some). '
         'gaps with on and view true: the waves themselves '
         'with the idle stretches cut out, as the person scrolls them (live: its answer has cut, what is left). marker: pale unless it has a '
         'color (null: pale again), its label at the top of the rows, with signal in a thin line over that row (lift "below": under it, the lines '
         'lifted bookmarks use; signal null: at the top again); the person drags it from line to line. expr: a condition in the page\'s list '
         '(text), marked band, line or strip, gap: the waves cut to its matches with the others that have it, measure next|each: arrows over '
         'its row from each match to the next or over each, count "clk" / "clk:fall": a signal\'s edges in each (wave_find measures them in '
         'the dump), answers n, time, share, first, last, min, max, measures, on a file only id. sva: the Assertions panel\'s search, filter "apb_* @PREADY in:*.u_dut is:fail" (* ? masks, '
         'a,b either, !x not), mask: the waves only its matches; live it answers them [{assert, scope, signals, state, counts}], a file '
         'the query\'s errors. A live page that took the ops and answers after 10 s: results null, applied there, '
         'never again on the file.',
         {'page': S, 'config': S, 'view': S, 'ops': {'type': 'array', 'items': {'type': 'object'}}, 'save': B, 'from_page': S,
          'keys': {'type': 'array', 'items': S}}, (), ro=False),
    tool('view_get', t_view_get, 'What a page shows: bookmarks, arrows, markers (measures: the Δ between them, ok of a bound), expressions, groups, highlight, colours, hidden, cursor, window (live: '
         'with the person\'s own edits), the gaps (live, on the waves: cut, the gaps and the parts kept), Only, the Modules panel. rows: list its '
         'signals (a pattern, "" all; limit, offset; scope: a module\'s rows, own: not the modules under, kind: signal | module | group | struct, '
         'sort: view | name | width), each row not in sight with its place last (hidden, out, folded) and in_view; modules: what the Modules '
         'panel shows (its module, filters, the pane\'s list); full: the whole state; picture: a PNG of the view (live: the screen; a file: '
         'made in a headless Chromium, tools/pageshot.py).',
         {'page': S, 'view': S, 'rows': S, 'limit': N, 'offset': N, 'scope': S, 'own': B, 'kind': S, 'sort': S, 'modules': B,
          'picture': B, 'full': B}, ()),
    tool('view_live', t_view_live, 'Connect a page to this server: it is written into the page (open or reload it), then view_edit and '
         'view_get work on it live; open: open it in the browser; off: disconnect; rotate: a new key, so a copy of a page that carried '
         'the old one no longer connects (the pages linked before need view_live again). page a .vcd / .fst: its tab in VS Code (the '
         'WaveLens extension connects by itself; open: VS Code opens it). Without page: the pages connected.',
         {'page': S, 'open': B, 'off': B, 'rotate': B}, (), ro=False),
]
BY_NAME = {t['name']: t for t in TOOLS}


LEAN = [False]   # --lean: the short tool list


def listing(lean=None):
    """The tools as the protocol lists them. lean (--lean): each description its first sentence, the properties without
    theirs, types / no_types not listed (still taken), view_edit without its list of commands: a third fewer characters,
    sent with every request; the same tools and answers."""
    out = [{k: v for k, v in t.items() if k != 'fn'} for t in TOOLS]
    if not (LEAN[0] if lean is None else lean):
        return out
    short = []
    for t in json.loads(json.dumps(out)):
        t['description'] = ("Mark up a WaveLens page (or its config) for a person: ops [{op, …}] of the viewer's commands (wavemcp.py --list: their "
                            'arguments).' if t['name'] == 'view_edit' else re.split(r'(?<=\.)\s', t['description'])[0])
        props = t['inputSchema']['properties']
        for k in [k for k in ('types', 'no_types') if t['name'] != 'wave_to_fst' and k in props]:   # the types file beside the dump: taken anyway
            del props[k]
        for p in props.values():
            p.pop('description', None)
        short.append(t)
    return short


def compact(obj):
    return json.dumps(obj, separators=(',', ':'), ensure_ascii=False, allow_nan=False)


def fits(v, sch):
    """A value against a property's schema (the types of TOOLS: string, integer, number, boolean, array, object); an
    array takes one item alone too ("signals": "PSEL"), an integer 5.0."""
    for ty in sch['type'] if isinstance(sch['type'], list) else [sch['type']]:
        if ty == 'string' and isinstance(v, str) or ty == 'boolean' and isinstance(v, bool) or ty == 'object' and isinstance(v, dict):
            return True
        if ty in ('number', 'integer') and isinstance(v, (int, float)) and not isinstance(v, bool) and viewedit.finite(v) and (
                ty == 'number' or float(v).is_integer()):
            return True
        if ty == 'array' and (all(fits(x, sch['items']) for x in v) if isinstance(v, list) else fits(v, sch['items'])):
            return True
    return False


# another name an agent gives an argument (the one of a sibling tool): taken for the schema's own, one way
SYNONYMS = {'signals': ('signal',), 'signal': ('signals',), 'at': ('times', 't'), 'source': ('text',), 'a': ('dump',), 'of': ('signal', 'base')}
HIDDEN = {'sva_bin', 'resolve', 'wait', 'hierarchy'}   # for the tests and the VS Code extension: not in the schemas
# of them, the ones an agent's call may not give: the program the server runs is its own ($WAVELENS_SVA, the build, bin/,
# PATH), never one an agent names (review 2026-12-02 M-08); a test calls call() itself and may
LOCAL_ONLY = {'sva_bin'}


def check_args(t, a):
    """A tool's arguments against its schema -> them (an integer as an int); one of a wrong kind, one the tool does not
    take, a synonym (SYNONYMS: "signal" for "signals", "times" for "at", "text" for "source") given with its own name and
    another value are errors that say what it takes."""
    props, a = t['inputSchema']['properties'], dict(a)
    for main, alts in SYNONYMS.items():
        for alt in alts:
            if main not in props or alt in props or alt not in a:
                continue
            v = a.pop(alt)
            if main == 'signal':   # wave_find: one signal
                if isinstance(v, list) and len(v) == 1:
                    v = v[0]
                elif isinstance(v, list):
                    raise WaveError(f'{t["name"]} searches one "signal", not {len(v)} ({json.dumps(v, ensure_ascii=False)[:80]})')
            if a.get(main) is not None and a[main] != v:
                raise WaveError(f'"{alt}" is "{main}" here, and both are given with other values')
            a[main] = v
    bad = [k for k in a if k not in props and k not in HIDDEN]
    if bad:
        raise WaveError(f'{t["name"]}: no argument {", ".join(json.dumps(k) for k in bad)} (it takes: {", ".join(props)})')
    out = dict(a)
    for k, v in a.items():
        sch = props.get(k)
        if sch is None or v is None:
            continue
        if not fits(v, sch):
            want = '/'.join(sch['type'] if isinstance(sch['type'], list) else [sch['type']])
            want += f' of {sch["items"]["type"] if isinstance(sch["items"]["type"], str) else "/".join(sch["items"]["type"])}' if 'items' in sch else ''
            raise WaveError(f'"{k}": {"an" if want[0] in "aeiou" else "a"} {want}, not {json.dumps(v, ensure_ascii=False)[:80]}')
        if sch.get('type') == 'integer':
            out[k] = int(v)
    return out


wavelive.note = NOTES.append


def call(name, args, images=None, agent=False):
    """A tool by name -> (text, is error); a picture it gives goes to images (a list; none: left out). Everything the
    libraries print goes to stderr (stdout is the protocol). agent: the call came over the protocol (LOCAL_ONLY refused)."""
    t = BY_NAME.get(name) if isinstance(name, str) else None
    if not t:
        return f'unknown tool {json.dumps(name, ensure_ascii=False)[:80]}; the tools: {", ".join(BY_NAME)}', True
    if args is not None and not isinstance(args, dict):
        return f'the arguments of {name} are an object ({{"dump": …}}), not {json.dumps(args, ensure_ascii=False)[:80]}', True
    if agent and args and LOCAL_ONLY & set(args):
        return (f'{name}: no argument {", ".join(json.dumps(k) for k in sorted(LOCAL_ONLY & set(args)))} — the sva program is the '
                'server\'s own ($WAVELENS_SVA, the build, bin/ or PATH)'), True
    NOTES.clear()
    MISSING.clear()
    try:
        with contextlib.redirect_stdout(sys.stderr):
            got = t['fn'](check_args(t, args or {}))
            if isinstance(got, Image):
                if images is not None:
                    images.append(got.png)
                got = got.data
            if NOTES and isinstance(got, dict):   # the tool's own notes first, then the ones said on the way
                own = got.get('notes') if isinstance(got.get('notes'), list) else []
                got['notes'] = own + [n for n in sorted(set(NOTES)) if n not in own]
            if MISSING and isinstance(got, dict):
                got['missing'] = MISSING[:]
            text = compact(got)
    except WaveError as e:
        return str(e), True
    except SystemExit as e:   # a library that meant to end a program of its own: this tool's error, the server goes on
        return f'{name} stopped ({e.code})', True
    except Exception as e:   # noqa: BLE001 — anything else: this call's error (and its trace in the agent's log), not the session's end
        print(f'wavemcp: {name}: ' + ''.join(traceback.format_exception(type(e), e, e.__traceback__)).rstrip(), file=sys.stderr)
        return f'{type(e).__name__}: {e}', True
    if len(text) > MAX_TEXT:
        return (f'the answer is {len(text)} characters (more than {MAX_TEXT}): narrow the window (from / to), the signals, '
                'or lower "limit"'), True
    return text, False


# ---------------- JSON-RPC over stdio ----------------
def rpc_error(mid, code, message):
    return {'jsonrpc': '2.0', 'id': mid, 'error': {'code': code, 'message': message}}


def handle(msg):
    """One JSON-RPC message -> the response dict, or None for a notification. A message of a wrong shape gets its error
    (-32600 invalid request, -32602 invalid params), anything that goes wrong in it -32603: the session goes on."""
    if not isinstance(msg, dict) or msg.get('jsonrpc') != '2.0':
        return rpc_error(None, -32600, 'invalid request: a JSON-RPC 2.0 object')
    mid, method, p = msg.get('id'), msg.get('method'), msg.get('params')
    if mid is not None and (isinstance(mid, bool) or not isinstance(mid, (str, int, float))):
        return rpc_error(None, -32600, 'invalid request: "id" is a string or a number')
    if not isinstance(method, str):
        return rpc_error(mid, -32600, 'invalid request: "method" is a string')
    if mid is None:   # a notification (initialized, cancelled): nothing to answer
        return None
    if p is not None and not isinstance(p, dict):
        return rpc_error(mid, -32602, f'invalid params: an object, not {json.dumps(p)[:60]}')
    p = p or {}
    ok = lambda r: {'jsonrpc': '2.0', 'id': mid, 'result': r}
    try:
        if method == 'initialize':
            want = p.get('protocolVersion')
            return ok({'protocolVersion': want if isinstance(want, str) and want in PROTOCOLS else PROTOCOLS[0],
                       'capabilities': {'tools': {'listChanged': False}},
                       'serverInfo': {'name': 'wavelens', 'version': version()}, 'instructions': INSTRUCTIONS})
        if method == 'ping':
            return ok({})
        if method == 'tools/list':
            return ok({'tools': listing()})
        if method == 'tools/call':
            if not isinstance(p.get('name'), str):
                return rpc_error(mid, -32602, 'invalid params: "name", the tool, is a string')
            if p.get('arguments') is not None and not isinstance(p['arguments'], dict):
                return rpc_error(mid, -32602, f'invalid params: "arguments" is an object, not {json.dumps(p["arguments"])[:60]}')
            png = []
            text, err = call(p['name'], p.get('arguments'), png, agent=True)
            return ok({'content': [{'type': 'text', 'text': text}] + [{'type': 'image', 'data': x, 'mimeType': 'image/png'} for x in png],
                       'isError': err})
    except Exception as e:   # noqa: BLE001 — the request's error, not the server's end
        print('wavemcp: ' + ''.join(traceback.format_exception(type(e), e, e.__traceback__)).rstrip(), file=sys.stderr)
        return rpc_error(mid, -32603, f'internal error: {type(e).__name__}: {e}')
    return rpc_error(mid, -32601, f'method not found: {method}')


def respond(line):
    """One line of the protocol -> the text of its answer ('' for none)."""
    try:
        msg = json.loads(line)
    except (ValueError, RecursionError):
        return compact(rpc_error(None, -32700, 'parse error'))
    try:
        if isinstance(msg, list):
            resp = [r for r in map(handle, msg) if r] if msg else rpc_error(None, -32600, 'invalid request: an empty batch')
        else:
            resp = handle(msg)
        return compact(resp) if resp else ''
    except Exception as e:   # noqa: BLE001 — an answer that is not JSON (or anything not foreseen): said, the session goes on
        print(f'wavemcp: {type(e).__name__}: {e}', file=sys.stderr)
        mid = msg.get('id') if isinstance(msg, dict) and isinstance(msg.get('id'), (str, int)) else None
        return compact(rpc_error(mid, -32603, f'internal error: {type(e).__name__}: {e}'))


def serve(inp=None, out=None):
    inp = inp or sys.stdin
    out = out or sys.stdout
    for line in inp:
        if not line.strip():
            continue
        text = respond(line)
        if text:
            out.write(text + '\n')
            out.flush()


def protocol_streams():
    """stdin and stdout are the protocol: this process keeps them as its own, and the descriptors 0 and 1 every program
    it starts inherits become /dev/null and stderr (a browser, fst2vcd, the sva CLI never read a request or write into an
    answer) -> (input, output)."""
    inp = os.fdopen(os.dup(0), 'r', encoding='utf-8', errors='replace')
    out = os.fdopen(os.dup(1), 'w', encoding='utf-8')
    nul = os.open(os.devnull, os.O_RDONLY)
    os.dup2(nul, 0)
    os.close(nul)
    os.dup2(2, 1)
    return inp, out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--list', action='store_true', help='print the tools (name, description, input schema) and exit')
    ap.add_argument('--call', nargs=2, metavar=('TOOL', 'JSON'), help='run one tool with these arguments, print its answer and exit')
    ap.add_argument('--lean', action='store_true', help='the short tool list: first sentences, no property descriptions (a third fewer characters '
                    'with every request; the same tools and answers)')
    a = ap.parse_args()
    LEAN[0] = a.lean
    if a.list:
        print(json.dumps(listing(), indent=1, ensure_ascii=False))
        return 0
    if a.call:
        try:
            args = json.loads(a.call[1])
        except ValueError as e:
            sys.exit(f'wavemcp: the arguments are not JSON: {e}')
        text, err = call(a.call[0], args)
        print(text)
        return 1 if err else 0
    serve(*protocol_streams())
    return 0


if __name__ == '__main__':
    sys.exit(main())
