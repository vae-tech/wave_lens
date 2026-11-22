//! `sva vcd`: a dump (FST, or a VCD) written out as VCD text, the way GTKWave's `fst2vcd -e` writes it, so a reader of
//! the text gets the same signals either way: tools/dumpscan.py reads an FST through it when fst2vcd is not installed,
//! and the WaveJSON is the same.
//!
//! An FST is read with fst-reader, as fst2vcd reads it with fstapi: the declarations in their order and with the names
//! the FST holds (`err[0]`, `data [7:0]`, `\e[1]`: no bit selects merged into a vector, no array scopes made), a
//! variable seen at several places under one id code, the enum tables as `$attrbegin misc 07 NAME COUNT LABEL…
//! VALUE… HANDLE $end` where the FST declares them, and a reference `$attrbegin misc 07 "" HANDLE $end` before each
//! variable of that type; then the value changes in time order, strings escaped as fstapi escapes them (`\040` for a
//! space, `\t`, `\n`, `\"`, `\\`), and the end time of the dump (`#10` after the last change at 5).
//!
//! Another dump (a VCD) goes through wellen: its adjacent bit selects of one vector are merged (`d[0]`, `d[1]` ->
//! `d [1:0]`), a lone one is written glued (`err[2]`), and the end time is the last change. Both are streamed, so a
//! large dump needs no more memory than its header.
//!
//! Of an FST also a part (a viewer that reads a large dump as it is needed: the VS Code tab): `--header` the
//! declarations and the dump's first and last times, no value; `--codes FILE` (`-`: stdin) the variables of those id
//! codes (as the whole text numbers them, apart by white space): their declarations in their scopes, their enum
//! tables, their changes. A reader of the parts gets what it gets of the whole text, those variables only. Neither reads
//! the FST's table of times (a large dump's 40 M times: a second and 600 MB): the first and last times are its header's.
//!
//! A window of some variables (`--codes FILE --from T --to T --lod N [--keep K]`: a viewer of a large dump asks what it
//! shows): each one's value at `from`, its changes up to `to`; one with more than K changes there reduced to N buckets of
//! the window, a bucket of one or two changes whole, of more its last change only, and the line
//! `$comment sva window FROM TO STEP INDEX=CHANGES:BUCKET*COUNT/RISES,... $end` names the reduced ones (`fst_lod`).
//!
//! Of any dump a cut (`--from`, `--to`: floored to the dump's unit; `--signals`: by the names `sva diff` gives, wellen's,
//! or as the dump declares them): the declarations of those signals only (their scopes, their enum tables), the value
//! of each of them at `from` under `#from` as `$dumpvars` (x when it has none yet), its changes after `from` up to
//! `to`, and `#to`, the end. A cut of a VCD and the cut of its FST give a reader the same signals.

use std::collections::{HashMap, HashSet};
use std::io::{BufRead, Read, Seek, Write};
use std::process::ExitCode;
use fst_reader::{FstFilter, FstHierarchyEntry, FstReader, FstScopeType, FstSignalValue, FstVarType, ReadSignalsError};
use wellen::stream::{self, Filter};
use wellen::{Hierarchy, ItemRef, LoadOptions, ScopeType, SignalRef, SignalValueRef, TimescaleUnit, VarRef, VarType};

const USAGE: &str = "usage: sva vcd [--waves] DUMP [--out FILE.vcd] [--header | --counts | --codes FILE [--lod N [--keep K]]] [--from T] [--to T] [--zero]
       [--signals PAT,...]
       [--signals-from FILE]
The dump (FST or VCD) as VCD text, to FILE or stdout, as GTKWave's fst2vcd -e writes it: the names as the FST holds
them, FST enum tables included, strings escaped as fstapi does (\\040 for a space), the end time of the dump kept.
Of an FST a part: --header the declarations and the first and last times only; --counts those and a comment
\"$comment wavelens counts\" of CODE COUNT lines, the values each variable takes (its first one too; a value written again
is no change, as the text counts), read with no text of them (a large dump's reader); --codes FILE (- stdin) the variables of those id codes (as the whole text numbers them,
apart by white space) with their changes.
A window of them (a viewer of a large dump): --codes FILE --from T --to T --lod N: each variable's value at --from under
#from as $dumpvars (none yet: no line), its changes after --from up to --to, #to. A variable with more than K changes
there (--keep, 16384) is reduced: the window in N buckets (each ceil((to - from) / N) of the dump's unit, the first
starts after --from), a bucket with one or two changes whole, of a bucket with more its last change only; the line
\"$comment sva window FROM TO STEP INDEX=CHANGES:BUCKET*COUNT/RISES,... $end\" after $enddefinitions names the window
(the dump's unit), the bucket and, per reduced variable (INDEX: its id code's number, from 0), its changes in the
window and each reduced bucket with its count and its changes to 1. --from and --to default to the dump's ends.
A cut: --from/--to a window (TIME: 100ns, 2.5us; ps without one; both floored to the dump's time unit): each
signal's value at --from as $dumpvars under #from (x when it has none yet), its changes up to --to, then #to (--zero:
the times from 0, #from is #0); --signals only those (paths, * ? patterns, or the one path that ends with a name; the
names sva diff gives, tb.err for the bits err[0] err[1] an FST declares apart, or as the dump declares them; an
element of an unpacked array either way, mem[1] or mem.[1], a [1] in the scope mem too); --signals-from FILE (-
stdin): the same, one a line (a name may hold a comma, and a list too long for a command line goes this way).
--out is never the dump; it is written whole or not at all.";

/// The VCD id code of signal `index` (an FST handle less one): base 94 over the printable characters `!`..`~`, as
/// fst2vcd numbers its handles.
fn code(index: usize) -> String {
    let mut n = index + 1;
    let mut out = Vec::new();
    while n > 0 {
        n -= 1;
        out.push(b'!' + (n % 94) as u8);
        n /= 94;
    }
    String::from_utf8(out).unwrap()
}

/// A string value as fstapi's `fstUtilityBinToEsc` writes it (what fst2vcd prints after `s`): the C escapes, the
/// printable characters but the space as they are, every other byte as three octal digits (`\040`, `\303\251`). A
/// value never holds a blank, so it stays one token of the VCD.
fn escape(s: &[u8]) -> String {
    let mut o = String::with_capacity(s.len());
    for &c in s {
        match c {
            0x07 => o.push_str("\\a"),
            0x08 => o.push_str("\\b"),
            0x0c => o.push_str("\\f"),
            b'\n' => o.push_str("\\n"),
            b'\r' => o.push_str("\\r"),
            b'\t' => o.push_str("\\t"),
            0x0b => o.push_str("\\v"),
            b'\'' | b'"' | b'\\' | b'?' => {
                o.push('\\');
                o.push(c as char);
            }
            b'!'..=b'~' => o.push(c as char),
            _ => o.push_str(&format!("\\{c:03o}")),
        }
    }
    o
}

/// A real as C's `%.16g` (what fst2vcd writes): 16 significant digits, the exponent form below 1e-4 and from 1e16.
pub(crate) fn real(x: f64) -> String {
    if !x.is_finite() {
        return if x.is_nan() { "nan".into() } else if x > 0.0 { "inf".into() } else { "-inf".into() };
    }
    if x == 0.0 {
        return if x.is_sign_negative() { "-0".into() } else { "0".into() };
    }
    // d.ddddddddddddddde±N: 16 significant digits, rounded as printf rounds; the largest double rounds up past itself (it
    // would read back as inf: review 2026-11-22 B-09): its 17 digits
    let mut e = format!("{x:.15e}");
    if e.parse::<f64>().is_ok_and(|v| v.is_infinite()) {
        e = format!("{x:.16e}");
    }
    let (mant, exp) = e.split_once('e').unwrap();
    let exp: i32 = exp.parse().unwrap();
    let trim = |s: &str| if s.contains('.') { s.trim_end_matches('0').trim_end_matches('.').to_string() } else { s.to_string() };
    if !(-4..16).contains(&exp) {
        return format!("{}e{}{:02}", trim(mant), if exp < 0 { '-' } else { '+' }, exp.abs());
    }
    trim(&format!("{x:.*}", (15 - exp).max(0) as usize))
}

// ---------------------------------------------------------------------------------------------------------------- FST

/// The time unit of an FST, 10^exponent s, as fst2vcd writes it: `100fs` for -13.
fn fst_timescale(exponent: i8) -> String {
    let e = i32::from(exponent).clamp(-21, 2);
    let u = e.div_euclid(3) * 3;
    let unit = match u {
        0 => "s",
        -3 => "ms",
        -6 => "us",
        -9 => "ns",
        -12 => "ps",
        -15 => "fs",
        -18 => "as",
        _ => "zs",
    };
    format!("{}{unit}", 10u32.pow((e - u) as u32))
}

/// A scope's type as fst2vcd names it.
fn fst_scope_word(t: FstScopeType) -> &'static str {
    use FstScopeType::*;
    match t {
        Task => "task",
        Function => "function",
        Begin => "begin",
        Fork => "fork",
        Generate => "generate",
        Struct => "struct",
        Union => "union",
        Class => "class",
        Interface => "interface",
        Package => "package",
        Program => "program",
        VhdlArchitecture => "vhdl_architecture",
        VhdlProcedure => "vhdl_procedure",
        VhdlFunction => "vhdl_function",
        VhdlRecord => "vhdl_record",
        VhdlProcess => "vhdl_process",
        VhdlBlock => "vhdl_block",
        VhdlForGenerate => "vhdl_for_generate",
        VhdlIfGenerate => "vhdl_if_generate",
        VhdlGenerate => "vhdl_generate",
        VhdlPackage => "vhdl_package",
        SvArray => "sv_array",
        _ => "module",
    }
}

/// A variable's type as fst2vcd names it.
fn fst_var_word(t: FstVarType) -> &'static str {
    use FstVarType::*;
    match t {
        Event => "event",
        Integer => "integer",
        Parameter => "parameter",
        Real => "real",
        RealParameter => "real_parameter",
        Reg => "reg",
        Supply0 => "supply0",
        Supply1 => "supply1",
        Time => "time",
        Tri => "tri",
        TriAnd => "triand",
        TriOr => "trior",
        TriReg => "trireg",
        Tri0 => "tri0",
        Tri1 => "tri1",
        Wand => "wand",
        Wire => "wire",
        Wor => "wor",
        Port => "port",
        SparseArray => "sparray",
        RealTime => "realtime",
        GenericString => "string",
        Bit => "bit",
        Logic => "logic",
        Int => "int",
        ShortInt => "shortint",
        LongInt => "longint",
        Byte => "byte",
        Enum => "enum",
        ShortReal => "shortreal",
    }
}

/// The index of a signal (its FST handle less one) from its VCD id code: `code` backwards; None for another word.
fn index_of(code: &str) -> Option<usize> {
    let mut n = 0usize;
    for &c in code.as_bytes().iter().rev() {
        if !(b'!'..=b'~').contains(&c) {
            return None;
        }
        n = n.checked_mul(94)?.checked_add((c - b'!') as usize + 1)?;
    }
    n.checked_sub(1)
}

/// What of an FST is written: every value, none (`--header`), the variables of some signals (`--codes`: their indices),
/// a window of them (`--codes --from --to --lod --keep`: ps, as given).
pub(crate) enum Part {
    All,
    Header,
    /// the header, the span and the values each variable takes (`--counts`: a large dump's reader, review 2026-11-21 I-05)
    Counts,
    Codes(HashSet<usize>),
    Lod(Lod),
}

/// A window of some variables, reduced where they change more than `keep` times (`fst_lod`).
pub(crate) struct Lod {
    pub want: HashSet<usize>,
    pub from: Option<u64>,
    pub to: Option<u64>,
    pub n: u64,
    pub keep: usize,
}

impl Part {
    /// The variables asked for, None for all of them.
    fn wanted(&self) -> Option<&HashSet<usize>> {
        match self {
            Part::Codes(w) => Some(w),
            Part::Lod(l) => Some(&l.want),
            _ => None,
        }
    }
}

/// One entry of an FST's hierarchy as declarations; `strings[handle]` marks the string variables.
fn fst_declare(e: FstHierarchyEntry, strings: &mut [bool], o: &mut impl Write) -> std::io::Result<()> {
    match e {
        FstHierarchyEntry::Scope { tpe, name, .. } => writeln!(o, "$scope {} {name} $end", fst_scope_word(tpe)),
        FstHierarchyEntry::UpScope => writeln!(o, "$upscope $end"),
        FstHierarchyEntry::Var { tpe, name, length, handle, .. } => {
            if tpe == FstVarType::GenericString {
                if let Some(s) = strings.get_mut(handle.get_index()) {
                    *s = true;
                }
            }
            // a real is 8 bytes in the FST; fst2vcd declares it with its bits, a shortreal too
            let length = match tpe {
                FstVarType::ShortReal => 32,
                t if t.is_real() => 64,
                _ => length,
            };
            writeln!(o, "$var {} {length} {} {name} $end", fst_var_word(tpe), code(handle.get_index()))
        }
        FstHierarchyEntry::EnumTable { name, handle, mapping } => {
            // the table as the FST holds it: NAME COUNT LABEL… VALUE… (mapping: (value, label))
            let mut words = vec![name, mapping.len().to_string()];
            words.extend(mapping.iter().map(|(_, l)| l.clone()));
            words.extend(mapping.iter().map(|(v, _)| v.clone()));
            writeln!(o, "$attrbegin misc 07 {} {handle} $end", words.join(" "))
        }
        FstHierarchyEntry::EnumTableRef { handle } => writeln!(o, "$attrbegin misc 07 \"\" {handle} $end"),
        FstHierarchyEntry::Comment { string } => writeln!(o, "$comment\n\t{string}\n$end"),
        _ => Ok(()),   // source locations, VHDL types: nothing a reader of the text uses
    }
}

/// A value change of an FST as a line of VCD text (`0!`, `b0101 "`, `r1.5 #`, `sHello $`).
fn fst_line(strings: &[bool], i: usize, v: FstSignalValue) -> String {
    let c = code(i);
    match v {
        FstSignalValue::Real(x) => format!("r{} {c}", real(x)),
        FstSignalValue::String(s) if strings.get(i) == Some(&true) => format!("s{} {c}", escape(s)),
        FstSignalValue::String(&[b]) => format!("{}{c}", b as char),
        FstSignalValue::String(s) => format!("b{} {c}", String::from_utf8_lossy(s)),
    }
}

/// The values at the start of a cut: `#from`, then `$dumpvars` with the value of each signal (`state`, by index), x
/// on every bit of a signal that has none yet (`widths`: a bit signal's; a real or a text with none is left out).
fn dumpvars(from: u64, state: &mut [Option<String>], widths: &[Option<u32>], o: &mut dyn Write) -> std::io::Result<()> {
    writeln!(o, "#{from}\n$dumpvars")?;
    for (i, s) in state.iter_mut().enumerate() {
        match (s.take(), widths.get(i).copied().flatten()) {
            (Some(l), _) => writeln!(o, "{l}")?,
            (None, Some(w)) if w <= 1 => writeln!(o, "x{}", code(i))?,
            (None, Some(w)) => writeln!(o, "b{} {}", "x".repeat(w as usize), code(i))?,
            _ => {}
        }
    }
    writeln!(o, "$end")
}

/// A cut of an FST, after its declarations: the values at `from` as `$dumpvars`, the changes after it up to `to`, `#to`.
/// `path`: the FST's file, a late cut read from the block holding `from` (its values at its start, `crate::fst::frame_at`).
#[allow(clippy::too_many_arguments)]
fn fst_cut<R: BufRead + Seek>(r: &mut FstReader<R>, path: Option<&str>, part: &Part, strings: &[bool], widths: &[Option<u32>], from: u64, to: u64,
    o: &mut impl Write) -> std::io::Result<()> {
    let handles: Option<Vec<usize>> = match part {
        Part::Codes(want) => {
            let mut v: Vec<usize> = want.iter().copied().filter(|&i| i < widths.len()).collect();
            v.sort_unstable();
            Some(v)
        }
        _ => None,
    };
    let include = handles.as_ref().map(|v| v.iter().map(|&i| fst_reader::FstSignalHandle::from_index(i)).collect());
    let mut state: Vec<Option<String>> = vec![None; widths.len()];
    let mut now: Option<u64> = None;
    // a late cut: the blocks before the one holding `from` not read
    let seed = path.filter(|_| from > 0).and_then(|p| crate::fst::frame_at(p, from, handles.as_deref()));
    let first = seed.as_ref().map(|s| s.0);
    if let Some((_, values)) = &seed {
        let every: Vec<usize> = (0..values.len()).collect();
        for (&h, b) in handles.as_ref().unwrap_or(&every).iter().zip(values) {
            // a bit as fst-reader gives a bit's change: lower case (a vector's bytes as they are, as its changes)
            let one = [b.first().map_or(b'x', u8::to_ascii_lowercase)];
            if let Some(s) = state.get_mut(h) {
                *s = Some(fst_line(strings, h, FstSignalValue::String(if b.len() == 1 { &one } else { b })));
            }
        }
    }
    let start = first.map_or(0, |f| f + 1);
    let res = r.read_signals(&FstFilter { start, end: Some(to), include }, |t, handle, v| -> std::io::Result<()> {
        if t > to || first.is_some_and(|f| t < f) {
            return Ok(());
        }
        let line = fst_line(strings, handle.get_index(), v);
        if t <= from {
            if let Some(s) = state.get_mut(handle.get_index()) {
                *s = Some(line);
            }
            return Ok(());
        }
        if now.is_none() {
            dumpvars(from, &mut state, widths, o)?;
            now = Some(from);
        }
        if now != Some(t) {
            writeln!(o, "#{t}")?;
            now = Some(t);
        }
        writeln!(o, "{line}")
    });
    match res {
        Ok(()) => {}
        Err(ReadSignalsError::CallbackError(e)) => return Err(e),
        Err(ReadSignalsError::ReadError(e)) => return Err(std::io::Error::other(e)),
    }
    if now.is_none() {
        dumpvars(from, &mut state, widths, o)?;
        now = Some(from);
    }
    if now.is_some_and(|n| n < to) {
        writeln!(o, "#{to}")?;
    }
    o.flush()
}

/// A value of an FST's change kept by `fst_lod`: its bytes (a bit, a vector, a string) or a real.
#[derive(Clone)]
enum Val {
    Bytes(Vec<u8>),
    Real(f64),
}

impl Val {
    fn of(v: FstSignalValue) -> Val {
        match v {
            FstSignalValue::Real(x) => Val::Real(x),
            FstSignalValue::String(b) => Val::Bytes(b.to_vec()),
        }
    }
    /// Overwritten by `v`, its buffer reused (a dense bucket's last change).
    fn set(&mut self, v: FstSignalValue) {
        match (self, v) {
            (Val::Bytes(b), FstSignalValue::String(x)) => {
                b.clear();
                b.extend_from_slice(x);
            }
            (me, v) => *me = Val::of(v),
        }
    }
    fn line(&self, strings: &[bool], i: usize) -> String {
        match self {
            Val::Bytes(b) => fst_line(strings, i, FstSignalValue::String(b)),
            Val::Real(x) => fst_line(strings, i, FstSignalValue::Real(*x)),
        }
    }
}

/// A change kept: its time, its place among the changes read (one time's changes in the order the FST gives them), its value.
struct Kept {
    t: u64,
    seq: u64,
    v: Val,
}

/// A bucket of a reduced variable: its index in the window, its changes and changes to 1, the ones kept (one or two
/// while it has no more; else the last only).
struct Bucket {
    i: u64,
    n: u64,
    rises: u64,
    kept: Vec<Kept>,
}

/// One variable of a window: its value at `from`, its changes in the window while they are at most `keep` (`exact`),
/// else its buckets.
#[derive(Default)]
struct LodSig {
    before: Option<Val>,
    n: u64,
    exact: Vec<Kept>,
    buckets: Option<Vec<Bucket>>,
}

impl LodSig {
    /// A change into its bucket: a bucket of one or two changes keeps them, of more its last one only.
    fn bucket(buckets: &mut Vec<Bucket>, i: u64, k: Kept, rise: bool) {
        if buckets.last().is_none_or(|b| b.i != i) {
            buckets.push(Bucket { i, n: 0, rises: 0, kept: Vec::new() });
        }
        let b = buckets.last_mut().unwrap();
        b.n += 1;
        b.rises += u64::from(rise);
        if b.n <= 2 {
            b.kept.push(k);
        } else {
            b.kept.truncate(1);
            b.kept[0] = k;
        }
    }
}

/// A change to 1 of a one-bit variable (a bucket's rises: the cycles of a clock).
fn is_rise(v: &FstSignalValue, width: Option<u32>) -> bool {
    matches!(v, FstSignalValue::String([b'1'])) && width == Some(1)
}

/// A window of some variables of an FST, after their declarations (`--codes --from --to --lod --keep`): the comment that
/// names the window and the reduced variables, each variable's value at `from` as `$dumpvars` (none yet: no line), its
/// changes after `from` up to `to` (one with more than `keep` of them reduced to buckets: `LodSig::bucket`), `#to`.
/// Memory: at most max(keep, 2 n) changes a variable, whatever the window.
#[allow(clippy::too_many_arguments)]
fn fst_lod<R: BufRead + Seek>(r: &mut FstReader<R>, path: Option<&str>, l: &Lod, strings: &[bool], widths: &[Option<u32>], from: u64, to: u64,
    o: &mut impl Write) -> std::io::Result<()> {
    let count = strings.len();
    let mut handles: Vec<usize> = l.want.iter().copied().filter(|&i| i < count).collect();
    handles.sort_unstable();
    let step = (to - from).div_ceil(l.n.max(1)).max(1);
    // by handle: a change's variable without a hash (70 M changes of a large dump's clocks)
    let mut sigs: Vec<Option<LodSig>> = (0..count).map(|_| None).collect();
    for &h in &handles {
        sigs[h] = Some(LodSig::default());
    }
    // a late window: the blocks before the one holding `from` not read (their values at its start)
    let seed = path.filter(|_| from > 0).and_then(|p| crate::fst::frame_at(p, from, Some(&handles)));
    let first = seed.as_ref().map(|s| s.0);
    if let Some((_, values)) = &seed {
        for (&h, b) in handles.iter().zip(values) {
            let one = [b.first().map_or(b'x', u8::to_ascii_lowercase)];
            if let Some(Some(s)) = sigs.get_mut(h) {
                s.before = Some(Val::Bytes(if b.len() == 1 { one.to_vec() } else { b.clone() }));
            }
        }
    }
    let include = Some(handles.iter().map(|&i| fst_reader::FstSignalHandle::from_index(i)).collect());
    let mut seq = 0u64;
    let keep = l.keep.max(1);
    let res = r.read_signals(&FstFilter { start: first.map_or(0, |f| f + 1), end: Some(to), include }, |t, handle, v| -> std::io::Result<()> {
        if t > to || first.is_some_and(|f| t < f) {
            return Ok(());
        }
        let h = handle.get_index();
        let Some(Some(s)) = sigs.get_mut(h) else { return Ok(()) };
        if t <= from {
            match &mut s.before {
                Some(b) => b.set(v),
                None => s.before = Some(Val::of(v)),
            }
            return Ok(());
        }
        seq += 1;
        s.n += 1;
        let rise = is_rise(&v, widths[h]);
        let i = (t - from - 1) / step;
        if let Some(b) = &mut s.buckets {
            // the dense bucket's last change overwritten in place
            if let Some(last) = b.last_mut().filter(|x| x.i == i && x.n >= 2) {
                last.n += 1;
                last.rises += u64::from(rise);
                last.kept.truncate(1);
                last.kept[0].t = t;
                last.kept[0].seq = seq;
                last.kept[0].v.set(v);
                return Ok(());
            }
            LodSig::bucket(b, i, Kept { t, seq, v: Val::of(v) }, rise);
            return Ok(());
        }
        s.exact.push(Kept { t, seq, v: Val::of(v) });
        if s.exact.len() > keep {
            // past keep: what is held into buckets, by the same rule
            let mut b = Vec::new();
            for k in s.exact.drain(..) {
                let r = matches!(&k.v, Val::Bytes(x) if x.as_slice() == b"1") && widths[h] == Some(1);
                LodSig::bucket(&mut b, (k.t - from - 1) / step, k, r);
            }
            s.buckets = Some(b);
        }
        Ok(())
    });
    match res {
        Ok(()) => {}
        Err(ReadSignalsError::CallbackError(e)) => return Err(e),
        Err(ReadSignalsError::ReadError(e)) => return Err(std::io::Error::other(e)),
    }
    // the comment: the window, the bucket, the reduced variables with their dense buckets
    let mut note = format!("$comment sva window {from} {to} {step}");
    for &h in &handles {
        let Some(s) = &sigs[h] else { continue };
        if let Some(b) = &s.buckets {
            let dense: Vec<String> = b.iter().filter(|x| x.n > 2).map(|x| format!("{}*{}/{}", x.i, x.n, x.rises)).collect();
            note += &format!(" {h}={}:{}", s.n, dense.join(","));
        }
    }
    writeln!(o, "{note} $end")?;
    writeln!(o, "#{from}\n$dumpvars")?;
    for &h in &handles {
        if let Some(v) = sigs[h].as_ref().and_then(|s| s.before.as_ref()) {
            writeln!(o, "{}", v.line(strings, h))?;
        }
    }
    writeln!(o, "$end")?;
    let mut all: Vec<(&Kept, usize)> = Vec::new();
    for &h in &handles {
        let Some(s) = &sigs[h] else { continue };
        match &s.buckets {
            Some(b) => all.extend(b.iter().flat_map(|x| x.kept.iter()).map(|k| (k, h))),
            None => all.extend(s.exact.iter().map(|k| (k, h))),
        }
    }
    all.sort_unstable_by_key(|(k, _)| (k.t, k.seq));
    let mut now = from;
    for (k, h) in all {
        if k.t != now {
            writeln!(o, "#{}", k.t)?;
            now = k.t;
        }
        writeln!(o, "{}", k.v.line(strings, h))?;
    }
    if now < to {
        writeln!(o, "#{to}")?;
    }
    o.flush()
}

/// An FST opened for a part: without its table of times when the part needs none (a header, codes, a window: the
/// header's first and last times), unless the header has no span (one time step, or an FST its writer did not finish:
/// its times then from the table).
fn open_fst(f: std::io::BufReader<std::fs::File>, path: &str, light: bool) -> Result<FstReader<std::io::BufReader<std::fs::File>>, String> {
    if light {
        let r = FstReader::open(f).map_err(|e| e.to_string())?;
        let h = r.get_header();
        if h.end_time > h.start_time {
            return Ok(r);
        }
        let f = std::io::BufReader::new(std::fs::File::open(path).map_err(|e| e.to_string())?);
        return FstReader::open_and_read_time_table(f).map_err(|e| e.to_string());
    }
    FstReader::open_and_read_time_table(f).map_err(|e| e.to_string())
}

/// An FST as VCD text: the header, the declarations, the value changes, the end time; of `part` only; `win`: a cut
/// of it (in the FST's time unit).
fn fst_text<R: BufRead + Seek>(r: &mut FstReader<R>, path: Option<&str>, part: &Part, win: Option<(u64, u64)>, o: &mut impl Write) -> std::io::Result<()> {
    let h = r.get_header();
    if !h.date.trim().is_empty() {
        writeln!(o, "$date\n\t{}\n$end", h.date.trim())?;
    }
    if !h.version.trim().is_empty() {
        writeln!(o, "$version\n\t{}\n$end", h.version.trim())?;
    }
    writeln!(o, "$timescale\n\t{}\n$end", fst_timescale(h.timescale_exponent))?;
    let mut strings = vec![false; h.max_handle as usize + 1];
    let mut widths: Vec<Option<u32>> = vec![None; h.max_handle as usize + 1];
    let mut res = Ok(());
    // --codes: a variable not asked for left out, the reference to its enum table with it (it comes just before it)
    let mut held: Option<FstHierarchyEntry> = None;
    r.read_hierarchy(|e| {
        if res.is_err() {
            return;
        }
        if let Some(want) = part.wanted() {
            match &e {
                FstHierarchyEntry::EnumTableRef { .. } => {
                    held = Some(e);
                    return;
                }
                FstHierarchyEntry::Var { handle, .. } if !want.contains(&handle.get_index()) => {
                    held = None;
                    return;
                }
                // the reference holds until its variable (a $comment between: dumpscan.py's pending)
                FstHierarchyEntry::Var { .. } => {
                    if let Some(x) = held.take() {
                        res = fst_declare(x, &mut strings, o);
                    }
                }
                _ => {}
            }
        }
        if let FstHierarchyEntry::Var { tpe, length, handle, .. } = &e {
            if let Some(w) = widths.get_mut(handle.get_index()) {
                *w = (!tpe.is_real() && *tpe != FstVarType::GenericString && *tpe != FstVarType::Event).then_some(*length);
            }
        }
        if res.is_ok() {
            res = fst_declare(e, &mut strings, o);
        }
    }).map_err(std::io::Error::other)?;
    res?;
    writeln!(o, "$enddefinitions $end")?;
    // a reader opened without the table of times (a header, codes, a window: `open_fst`) has the header's times
    let times = r.get_time_table().map(<[u64]>::to_vec).unwrap_or_default();
    let end = times.last().map_or(h.end_time, |&t| t.max(h.end_time));
    let start = times.first().map_or(h.start_time, |&t| t.min(h.start_time));
    if let Part::Lod(l) = part {
        let ppu = 10f64.powi(i32::from(h.timescale_exponent) + 12);
        let from = l.from.map_or(start, |t| units(t, ppu));
        let to = l.to.map_or(end, |t| units(t, ppu)).min(end).max(from);
        return fst_lod(r, path, l, &strings, &widths, from, to, o);
    }
    if let Some((from, to)) = win {
        // no clamp to the dump's start: a cut from before it has x until the first value, as a VCD's cut
        return fst_cut(r, path, part, &strings, &widths, from, to.min(end).max(from), o);
    }
    if let Part::Header | Part::Counts = part {
        // the span of the dump: its first and its last time, no value
        writeln!(o, "#{start}")?;
        if end > start {
            writeln!(o, "#{end}")?;
        }
        if let Part::Counts = part {
            // the values of each variable (its first one too), its blocks read, no text of them: a comment of "code count" lines;
            // a value written again is no change (dumpscan's text path, fst2vcd's text read so: review 2026-11-21 B-07 — a
            // simulator writing a register on every assignment, sva fst keeping each value written)
            let mut n = vec![0u64; h.max_handle as usize + 1];
            let mut last: Vec<Option<Vec<u8>>> = vec![None; h.max_handle as usize + 1];
            let r = r.read_signals(&FstFilter::all(), |_, handle, v| -> std::io::Result<()> {
                let i = handle.get_index();
                let now = match v {
                    FstSignalValue::Real(x) => x.to_bits().to_le_bytes().to_vec(),
                    FstSignalValue::String(s) => s.to_vec(),
                };
                if let (Some(x), Some(l)) = (n.get_mut(i), last.get_mut(i)) {
                    if l.as_deref() != Some(now.as_slice()) {
                        *x += 1;
                        *l = Some(now);
                    }
                }
                Ok(())
            });
            match r {
                Ok(()) => {}
                Err(ReadSignalsError::CallbackError(e)) => return Err(e),
                Err(ReadSignalsError::ReadError(e)) => return Err(std::io::Error::other(e)),
            }
            writeln!(o, "$comment wavelens counts")?;
            for (i, k) in n.iter().enumerate().filter(|(_, k)| **k > 0) {
                writeln!(o, "{} {k}", code(i))?;
            }
            writeln!(o, "$end")?;
        }
        return o.flush();
    }
    // every time of the dump is written, those without a change too (a `#6` of the VCD nothing changed at, the end),
    // as fst2vcd writes them: the times of the FST's blocks (8 bytes a time step) merged with the changes; of some
    // variables only their times, the first and the last
    let some = matches!(part, Part::Codes(_));
    let times = if some { vec![start] } else { times };
    let mut next = 0;
    let mut now: Option<u64> = None;
    let mut step = |t: u64, now: &mut Option<u64>, o: &mut dyn Write| -> std::io::Result<()> {
        while let Some(&x) = times.get(next) {
            if x >= t {
                break;
            }
            if now.is_none_or(|n| x > n) {
                writeln!(o, "#{x}")?;
            }
            next += 1;
        }
        writeln!(o, "#{t}")?;
        *now = Some(t);
        Ok(())
    };
    let filter = match part {
        Part::Codes(want) | Part::Lod(Lod { want, .. }) => {
            let mut v: Vec<usize> = want.iter().copied().filter(|&i| i < h.max_handle as usize).collect();
            v.sort_unstable();
            FstFilter { start: 0, end: None, include: Some(v.into_iter().map(fst_reader::FstSignalHandle::from_index).collect()) }
        }
        _ => FstFilter::all(),
    };
    let r = r.read_signals(&filter, |t, handle, v| -> std::io::Result<()> {
        if now != Some(t) {
            step(t, &mut now, o)?;
        }
        writeln!(o, "{}", fst_line(&strings, handle.get_index(), v))
    });
    match r {
        Ok(()) => {}
        Err(ReadSignalsError::CallbackError(e)) => return Err(e),
        Err(ReadSignalsError::ReadError(e)) => return Err(std::io::Error::other(e)),
    }
    // the times after the last change and the end of the dump: a final stretch without changes is part of the dump
    if now.is_none_or(|n| n < end) {
        step(end, &mut now, o)?;
    }
    o.flush()
}

// ------------------------------------------------------------------------------------------------------ other dumps

/// A scope's type as fst2vcd names it (FST's scope types; the others are modules).
fn scope_word(t: ScopeType) -> &'static str {
    match t {
        ScopeType::Task => "task",
        ScopeType::Function => "function",
        ScopeType::Begin => "begin",
        ScopeType::Fork => "fork",
        ScopeType::Generate => "generate",
        ScopeType::Struct => "struct",
        ScopeType::Union => "union",
        ScopeType::Class => "class",
        ScopeType::Interface => "interface",
        ScopeType::Package => "package",
        ScopeType::Program => "program",
        ScopeType::VhdlArchitecture => "vhdl_architecture",
        ScopeType::VhdlProcedure => "vhdl_procedure",
        ScopeType::VhdlFunction => "vhdl_function",
        ScopeType::VhdlRecord => "vhdl_record",
        ScopeType::VhdlProcess => "vhdl_process",
        ScopeType::VhdlBlock => "vhdl_block",
        ScopeType::VhdlForGenerate => "vhdl_for_generate",
        ScopeType::VhdlIfGenerate => "vhdl_if_generate",
        ScopeType::VhdlGenerate => "vhdl_generate",
        ScopeType::VhdlPackage => "vhdl_package",
        _ => "module",
    }
}

/// A variable's type as fst2vcd names it.
fn var_word(t: VarType) -> &'static str {
    match t {
        VarType::Event => "event",
        VarType::Integer => "integer",
        VarType::Parameter => "parameter",
        VarType::Real => "real",
        VarType::Reg => "reg",
        VarType::Supply0 => "supply0",
        VarType::Supply1 => "supply1",
        VarType::Time => "time",
        VarType::Tri => "tri",
        VarType::TriAnd => "triand",
        VarType::TriOr => "trior",
        VarType::TriReg => "trireg",
        VarType::Tri0 => "tri0",
        VarType::Tri1 => "tri1",
        VarType::WAnd => "wand",
        VarType::Wire => "wire",
        VarType::WOr => "wor",
        VarType::String => "string",
        VarType::Port => "port",
        VarType::SparseArray => "sparray",
        VarType::RealTime => "realtime",
        VarType::RealParameter => "real_parameter",
        VarType::Bit => "bit",
        VarType::Logic => "logic",
        VarType::Int => "int",
        VarType::ShortInt => "shortint",
        VarType::LongInt => "longint",
        VarType::Byte => "byte",
        VarType::Enum => "enum",
        VarType::ShortReal => "shortreal",
        VarType::EventParameter => "event",
        _ => "wire",   // VHDL's: their values are bits all the same
    }
}

fn unit_word(u: TimescaleUnit) -> &'static str {
    match u {
        TimescaleUnit::ZeptoSeconds => "zs",
        TimescaleUnit::AttoSeconds => "as",
        TimescaleUnit::FemtoSeconds => "fs",
        TimescaleUnit::PicoSeconds => "ps",
        TimescaleUnit::NanoSeconds => "ns",
        TimescaleUnit::MicroSeconds => "us",
        TimescaleUnit::MilliSeconds => "ms",
        TimescaleUnit::Seconds | TimescaleUnit::Unknown => "s",
    }
}

/// An enum table as fst2vcd writes it after `$attrbegin misc 07`, without its handle: NAME COUNT LABEL… VALUE….
fn table(name: &str, vals: &[(&str, &str)]) -> String {
    let labels: Vec<&str> = vals.iter().map(|(_, l)| *l).collect();
    let values: Vec<&str> = vals.iter().map(|(b, _)| *b).collect();
    format!("{} {} {} {}", if name.is_empty() { "\"\"" } else { name }, vals.len(), labels.join(" "), values.join(" "))
}

/// The declarations: the enum tables first, then every scope and variable in the order of the dump; `keep`: those
/// variables only, in the scopes that hold one of them.
fn header(h: &Hierarchy, keep: Option<&HashSet<VarRef>>, o: &mut impl Write) -> std::io::Result<()> {
    if !h.date().is_empty() {
        writeln!(o, "$date\n\t{}\n$end", h.date().trim())?;
    }
    if !h.version().is_empty() {
        writeln!(o, "$version\n\t{}\n$end", h.version().trim())?;
    }
    if let Some(ts) = h.timescale() {
        writeln!(o, "$timescale\n\t{}{}\n$end", ts.factor, unit_word(ts.unit))?;
    }
    // the enum tables, numbered in the order of their first variable
    let mut tables: HashMap<String, usize> = HashMap::new();
    let mut lines = Vec::new();
    let kept = |v: &VarRef| keep.is_none_or(|k| k.contains(v));
    for v in h.all_vars().filter(kept) {
        if let Some((name, vals)) = h[v].enum_type(h) {
            let line = table(name, &vals);
            if !tables.contains_key(&line) {
                tables.insert(line.clone(), tables.len() + 1);
                lines.push(line);
            }
        }
    }
    for (i, l) in lines.iter().enumerate() {
        writeln!(o, "$attrbegin misc 07 {l} {} $end", i + 1)?;
    }
    // pre: the names of the array scopes wellen made from an array element's name (`regs[0]` -> scope `regs`, variable
    // `[0]`), put back in front of the name, as the dump has it
    type Keep<'a> = Option<&'a HashSet<VarRef>>;
    fn holds(h: &Hierarchy, s: wellen::ScopeRef, keep: Keep) -> bool {
        keep.is_none_or(|k| h[s].items(h).any(|i| match i {
            ItemRef::Var(v) => k.contains(&v),
            ItemRef::Scope(c) => holds(h, c, keep),
        }))
    }
    fn items(h: &Hierarchy, it: &mut dyn Iterator<Item = ItemRef>, pre: &str, tables: &HashMap<String, usize>, keep: Keep, o: &mut dyn Write) -> std::io::Result<()> {
        for item in it {
            match item {
                ItemRef::Scope(s) if !holds(h, s, keep) => {}
                ItemRef::Scope(s) if h[s].scope_type() == ScopeType::VhdlArray => {
                    items(h, &mut h[s].items(h), &format!("{pre}{}", h[s].name(h)), tables, keep, o)?;
                }
                ItemRef::Scope(s) => {
                    let sc = &h[s];
                    writeln!(o, "$scope {} {pre}{} $end", scope_word(sc.scope_type()), sc.name(h))?;
                    items(h, &mut sc.items(h), "", tables, keep, o)?;
                    writeln!(o, "$upscope $end")?;
                }
                ItemRef::Var(v) if keep.is_some_and(|k| !k.contains(&v)) => {}
                ItemRef::Var(v) => {
                    let var = &h[v];
                    if let Some((name, vals)) = var.enum_type(h) {
                        writeln!(o, "$attrbegin misc 07 \"\" {} $end", tables[&table(name, &vals)])?;
                    }
                    let width = var.length(h).unwrap_or(if var.is_real(h) { 64 } else { 0 });
                    // one bit of a vector glued to its name (`err[2]`), as a simulator writes it; a range apart
                    let range = match var.index() {
                        Some(i) if i.msb() == i.lsb() && width == 1 => format!("[{}]", i.lsb()),
                        Some(i) => format!(" [{}:{}]", i.msb(), i.lsb()),
                        None => String::new(),
                    };
                    writeln!(o, "$var {} {width} {} {pre}{}{range} $end", var_word(var.var_type()), code(var.signal_ref().index()), var.name(h))?;
                }
            }
        }
        Ok(())
    }
    items(h, &mut h.items(), "", &tables, keep, o)?;
    writeln!(o, "$enddefinitions $end")
}

/// A value change as a line of VCD text (`0!`, `b0101 "`, `r1.5 #`, `sHello $`, `1"` for an event).
fn value_line(v: SignalValueRef, c: &str) -> String {
    match v {
        SignalValueRef::Event => format!("1{c}"),
        SignalValueRef::Real(x) => format!("r{} {c}", real(x)),
        SignalValueRef::String(x) => format!("s{} {c}", escape(x.as_bytes())),
        SignalValueRef::BitVec(_) => {
            let b = v.to_bit_string().unwrap_or_default();
            if b.len() == 1 { format!("{b}{c}") } else { format!("b{b} {c}") }
        }
    }
}

/// Why the stream of a cut stopped: past its end (not an error), or a write that failed.
enum Stop {
    Past,
    Io(std::io::Error),
}

/// A cut, after the declarations of `keep`: the values at `from` as `$dumpvars`, the changes after it up to `to` (the
/// dump's time unit), `#to`.
fn cut_body<R: BufRead + Seek>(w: &mut stream::StreamingWaveform<R>, keep: &HashSet<VarRef>, from: u64, to: u64, o: &mut impl Write) -> std::io::Result<()> {
    let h = w.hierarchy();
    let mut refs: Vec<SignalRef> = Vec::new();
    let mut width: HashMap<SignalRef, Option<u32>> = HashMap::new();
    for v in h.all_vars().filter(|v| keep.contains(v)) {
        let s = h[v].signal_ref();
        if let std::collections::hash_map::Entry::Vacant(e) = width.entry(s) {
            refs.push(s);
            e.insert(match h[v].signal_encoding(h) {
                wellen::SignalEncoding::BitVector(n) if !matches!(h[v].var_type(), VarType::Event | VarType::EventParameter) => Some(n),
                _ => None,
            });
        }
    }
    refs.sort_unstable_by_key(|s| s.index());
    // by the signal's index, as the codes number them
    let n = refs.last().map_or(0, |s| s.index() + 1);
    let mut widths: Vec<Option<u32>> = vec![None; n];
    for s in &refs {
        widths[s.index()] = width[s];
    }
    let mut state: Vec<Option<String>> = vec![None; n];
    let mut now: Option<u64> = None;
    let r = w.stream_changes(Filter::include_signals(&refs), |t, s, v| -> Result<(), Stop> {
        if t > to {
            return Err(Stop::Past);
        }
        let line = value_line(v, &code(s.index()));
        if t <= from {
            if !matches!(v, SignalValueRef::Event) {
                state[s.index()] = Some(line);
            }
            return Ok(());
        }
        if now.is_none() {
            dumpvars(from, &mut state, &widths, o).map_err(Stop::Io)?;
            now = Some(from);
        }
        if now != Some(t) {
            writeln!(o, "#{t}").map_err(Stop::Io)?;
            now = Some(t);
        }
        writeln!(o, "{line}").map_err(Stop::Io)
    });
    match r {
        Ok(()) | Err(stream::StreamError::Callback(Stop::Past)) => {}
        Err(stream::StreamError::Callback(Stop::Io(e))) => return Err(e),
        Err(stream::StreamError::Wellen(e)) => return Err(std::io::Error::other(e.to_string())),
    }
    if now.is_none() {
        dumpvars(from, &mut state, &widths, o)?;
        now = Some(from);
    }
    if now.is_some_and(|n| n < to) {
        writeln!(o, "#{to}")?;
    }
    o.flush()
}

/// The value changes in time order: `#time`, then one change per line (`0!`, `b0101 "`, `r1.5 #`, `sHello $`).
fn body<R: BufRead + Seek>(w: &mut stream::StreamingWaveform<R>, o: &mut impl Write) -> std::io::Result<()> {
    // the code of every signal a variable refers to (a signal no variable names is left out)
    let h = w.hierarchy();
    let codes: HashMap<SignalRef, String> = h.all_vars().map(|v| (h[v].signal_ref(), code(h[v].signal_ref().index()))).collect();
    let mut now: Option<u64> = None;
    let r = w.stream_changes(Filter::all(), |t, s, v| -> std::io::Result<()> {
        let Some(c) = codes.get(&s) else { return Ok(()) };
        if now != Some(t) {
            writeln!(o, "#{t}")?;
            now = Some(t);
        }
        writeln!(o, "{}", value_line(v, c))
    });
    r.map_err(|e| match e {
        stream::StreamError::Callback(e) => e,
        stream::StreamError::Wellen(e) => std::io::Error::other(e.to_string()),
    })?;
    o.flush()
}

/// A cut of a dump: a window (ps; none: from its start, to its end) and the signals (paths or * ? patterns; none: all).
pub(crate) struct Cut {
    pub from: Option<u64>,
    pub to: Option<u64>,
    pub signals: Vec<String>,
    /// the times from 0: the cut's first time (its first sample, `from`) is 0 (`--zero`; a slice of the runs)
    pub zero: bool,
    /// a name of `signals` the dump has not got is left out, not an error (`sva diff --page`: B's values)
    pub lenient: bool,
}

/// The cut's times from 0 (`Cut::zero`): the first time line `#t` after the declarations is the origin, each one `#(t -
/// origin)`; every other line as it is.
struct Zero<'a, W: Write> {
    o: &'a mut W,
    line: Vec<u8>,
    body: bool,
    origin: Option<u64>,
}

impl<W: Write> Zero<'_, W> {
    fn line_out(&mut self) -> std::io::Result<()> {
        let l = std::mem::take(&mut self.line);
        let text = l.strip_suffix(b"\n").unwrap_or(&l);
        let t = (self.body && text.len() > 1 && text[0] == b'#' && text[1..].iter().all(u8::is_ascii_digit))
            .then(|| std::str::from_utf8(&text[1..]).ok().and_then(|x| x.parse::<u64>().ok())).flatten();
        match t {
            Some(t) => {
                let o = *self.origin.get_or_insert(t);
                write!(self.o, "#{}", t.saturating_sub(o))?;
                if text.len() < l.len() {
                    self.o.write_all(b"\n")?;
                }
            }
            None => {
                if text.starts_with(b"$enddefinitions") {
                    self.body = true;
                }
                self.o.write_all(&l)?;
            }
        }
        Ok(())
    }
}

impl<W: Write> Write for Zero<'_, W> {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
        let mut rest = b;
        while let Some(k) = rest.iter().position(|&c| c == b'\n') {
            self.line.extend_from_slice(&rest[..=k]);
            self.line_out()?;
            rest = &rest[k + 1..];
        }
        self.line.extend_from_slice(rest);
        Ok(b.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        if !self.line.is_empty() {
            self.line_out()?;
        }
        self.o.flush()
    }
}

/// A cut of a dump as a VCD file (`sva fst --from --to`, a slice kept by `sva runs keep --from --to`).
pub(crate) fn cut_file(waves: &str, cut: &Cut, out: &std::path::Path) -> Result<(), String> {
    let f = std::fs::File::create(out).map_err(|e| format!("{}: {e}", out.display()))?;
    let mut o = std::io::BufWriter::with_capacity(1 << 20, f);
    convert(waves, &Part::All, Some(cut), &mut o)?;
    o.flush().map_err(|e| format!("{}: {e}", out.display()))
}

/// A path with an array element glued to its array: `mem.[1]` (wellen's array scope, the name WaveLens's readers give)
/// and `mem[1]` (the name in the dump, an FST's as Verilator writes it) are one signal, whichever reader has the dump.
/// Every dot before a `[` goes: an element in the scope form (`$scope module mem` + `$var … [1]`) is `mem..[1]` by
/// wellen. One rule with `glued()` of tools/dumpscan.py.
pub(crate) fn glued(p: &str) -> String {
    let mut out = String::with_capacity(p.len());
    for c in p.chars() {
        if c == '[' {
            while out.ends_with('.') {
                out.pop();
            }
        }
        out.push(c);
    }
    out
}

/// A `*` `?` pattern against a path, the path either way (`tb.ptr.*` and `tb.ptr*` both take `tb.ptr[0]`): as it is, glued,
/// or with its last name's element apart (`ptr[0]` -> `ptr.[0]`, as dumpscan.py names it).
pub(crate) fn glob_either(pat: &str, path: &str) -> bool {
    let g = glued(path);
    let (scope, leaf) = g.rsplit_once('.').map_or(("", g.as_str()), |(a, b)| (a, b));
    let apart = leaf.find('[').filter(|&i| i > 0).map(|i| format!("{scope}{}{}.{}", if scope.is_empty() { "" } else { "." }, &leaf[..i], &leaf[i..]));
    [Some(path.to_string()), Some(g.clone()), apart].into_iter().flatten().any(|q| crate::diff::glob(pat.as_bytes(), q.as_bytes()))
}

/// The paths a cut keeps, of (path, item) -> the items: a path, a `*` `?` pattern, or the one path that ends with the
/// name (`PSEL`, `u_regs.PSEL`); a name that keeps none, or a tail of several paths, is an error (`lenient`: one that
/// keeps none is left out, and listed). An array element by either name (`mem.[1]`, `mem[1]`). A path may name several
/// items (the bits of a vector an FST declares apart: `tb.err` is `err[0]` and `err[1]`).
fn chosen<T: Copy>(all: &[(String, T)], pats: &[String], lenient: bool) -> Result<(Vec<T>, Vec<String>), String> {
    if pats.is_empty() {
        return Ok((all.iter().map(|(_, x)| *x).collect(), Vec::new()));
    }
    let all: Vec<(String, T)> = all.iter().map(|(q, x)| (glued(q), *x)).collect();
    let (mut out, mut missing) = (Vec::new(), Vec::new());
    for p0 in pats {
        let p = &glued(p0);
        let n0 = out.len();
        out.extend(all.iter().filter(|(q, _)| if p.contains(['*', '?']) { glob_either(p0, q) } else { q == p }).map(|(_, x)| *x));
        if out.len() == n0 && !p.contains(['*', '?']) {
            let tail = format!(".{p}");
            let hits: Vec<&(String, T)> = all.iter().filter(|(q, _)| q.ends_with(&tail)).collect();
            let mut paths: Vec<&str> = hits.iter().map(|(q, _)| q.as_str()).collect();
            paths.dedup();
            if paths.len() > 1 {
                return Err(format!("{p0} is ambiguous: {} (give its path)", paths.iter().take(4).copied().collect::<Vec<_>>().join(", ")));
            }
            out.extend(hits.iter().map(|(_, x)| *x));
        }
        if out.len() == n0 {
            if !lenient {
                return Err(format!("no signal {p0} (--signals)"));
            }
            missing.push(p0.clone());
        }
    }
    Ok((out, missing))
}

/// A variable's name without the index of its bits, as wellen names it (and `sva diff`): `err[0]` of 1 bit -> `err`,
/// `x [3:0]` of 4 bits -> `x`; an index that is not the variable's width (`mem[1]` of 8 bits: an array element) stays.
fn bare(name: &str, length: u32) -> &str {
    let t = name.trim_end();
    let Some(body) = t.strip_suffix(']') else { return name };
    let Some(open) = body.rfind('[') else { return name };
    let num = |x: &str| x.trim().parse::<i64>().ok();
    let width = match body[open + 1..].split_once(':') {
        Some((m, l)) => num(m).zip(num(l)).map(|(m, l)| m.abs_diff(l) + 1),
        None => num(&body[open + 1..]).map(|_| 1),
    };
    let base = body[..open].trim_end();
    if base.is_empty() || width != Some(u64::from(length)) { name } else { base }
}

/// A time in ps in a dump's unit (ps per unit `ppu`, a power of 10 times 1, 10 or 100), floored: a cut's ends are the
/// unit's time at or before them (the value held at --from is the one of that time).
fn units(ps: u64, ppu: f64) -> u64 {
    if ppu >= 1.0 { ps / (ppu.round() as u64).max(1) } else { ps.saturating_mul((1.0 / ppu).round() as u64) }
}

/// A time of a dump's unit in ps, floored (`units` back).
fn back(t: u64, ppu: f64) -> u64 {
    if ppu >= 1.0 { t.saturating_mul(ppu.round() as u64) } else { t / ((1.0 / ppu).round() as u64).max(1) }
}

/// A writer into memory that stops past `cap` bytes.
struct Capped {
    buf: Vec<u8>,
    cap: usize,
    over: bool,
}

impl Write for Capped {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
        if self.buf.len() + b.len() > self.cap {
            self.over = true;
            return Err(std::io::Error::other("past the cap"));
        }
        self.buf.extend_from_slice(b);
        Ok(b.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// A cut of a dump as VCD text (`sva vcd --from --to --signals-from`), in memory, at most `cap` bytes (`sva diff --page`:
/// B's values of the signals that differ; a name the dump has not got left out) -> the text and the names left out, or
/// why there is none.
pub(crate) fn cut_text(waves: &str, from: u64, to: u64, signals: Vec<String>, cap: usize) -> Result<(String, Vec<String>), String> {
    let mut o = Capped { buf: Vec::new(), cap, over: false };
    let r = convert(waves, &Part::All, Some(&Cut { from: Some(from), to: Some(to), signals, zero: false, lenient: true }), &mut o);
    if o.over {
        return Err(format!("more than {} MB of changes of the signals that differ: compare fewer signals or a shorter window", cap >> 20));
    }
    let missing = r?;
    String::from_utf8(o.buf).map(|t| (t, missing)).map_err(|e| e.to_string())
}

/// The time unit of a dump in ps (an FST's by its header, another's by wellen's), 1 when it has none.
fn unit_ps(waves: &str) -> Result<f64, String> {
    let mut f = std::io::BufReader::new(std::fs::File::open(waves).map_err(|e| e.to_string())?);
    if fst_reader::is_fst_file(&mut f) {
        let r = FstReader::open(f).map_err(|e| e.to_string())?;
        return Ok(10f64.powi(i32::from(r.get_header().timescale_exponent) + 12));
    }
    match stream::read_from_file(waves, &LoadOptions::default()) {
        Ok(w) => Ok(ps_per_unit(w.hierarchy())),
        Err(e) => crate::fst::rescued_fst(waves).map_or(Err(crate::one_line(&e)), |t| unit_ps(&t.0.to_string_lossy())),
    }
}

fn ps_per_unit(h: &Hierarchy) -> f64 {
    h.timescale().and_then(|t| t.unit.to_exponent().map(|e| t.factor as f64 * 10f64.powi(e as i32 + 12))).unwrap_or(1.0)
}

/// A window in ps as a cut of the dump has it: its ends floored to the dump's unit (`sva runs keep --from --to`: the
/// slice's own window, its first sample).
pub(crate) fn cut_window(waves: &str, from: u64, to: u64) -> Result<(u64, u64), String> {
    let ppu = unit_ps(waves)?;
    Ok((back(units(from, ppu), ppu), back(units(to, ppu), ppu)))
}

/// The dump as VCD text into `o`: an FST by fst-reader, anything else by wellen; a part of an FST only; a cut of either
/// (its times from 0: `Cut::zero`) -> the names of the cut's signals left out (`Cut::lenient`).
fn convert(waves: &str, part: &Part, cut: Option<&Cut>, o: &mut impl Write) -> Result<Vec<String>, String> {
    if cut.is_some_and(|c| c.zero) {
        let mut z = Zero { o, line: Vec::new(), body: false, origin: None };
        let missing = convert_as(waves, part, cut, &mut z)?;
        z.flush().map_err(io_text)?;
        return Ok(missing);
    }
    convert_as(waves, part, cut, o)
}

fn convert_as(waves: &str, part: &Part, cut: Option<&Cut>, o: &mut impl Write) -> Result<Vec<String>, String> {
    // a VCD whose vectors are glued to their codes (Questa 2023's integers): wellen stops at one, its FST is read instead
    let glued = if matches!(part, Part::All) { crate::fst::glued_fst(waves)? } else { None };
    if let Some((_, what)) = glued.as_ref().filter(|g| !g.1.starts_with("values written without b")) {
        eprintln!("sva: {waves}: {what}: read through an FST of it");
    }
    let waves = glued.as_ref().map_or(waves.to_string(), |g| g.0.0.to_string_lossy().into_owned());
    let waves = waves.as_str();
    let mut f = std::io::BufReader::new(std::fs::File::open(waves).map_err(|e| e.to_string())?);
    if fst_reader::is_fst_file(&mut f) {
        let mut r = open_fst(f, waves, cut.is_none() && !matches!(part, Part::All))?;
        let Some(c) = cut else { return fst_text(&mut r, Some(waves), part, None, o).map(|_| Vec::new()).map_err(io_text) };
        let ppu = 10f64.powi(i32::from(r.get_header().timescale_exponent) + 12);
        let win = (units(c.from.unwrap_or(0), ppu), c.to.map_or(u64::MAX, |t| units(t, ppu)));
        if c.signals.is_empty() {
            return fst_text(&mut r, Some(waves), &Part::All, Some(win), o).map(|_| Vec::new()).map_err(io_text);
        }
        // the signals by their paths: the scopes' names and the variable's without the index of its bits, as wellen and
        // `sva diff` name them (`tb.err` the bits `err[0]` `err[1]`, `data [7:0]` `tb.data`), and as the FST declares it
        // (`tb.err[0]`)
        let mut all: Vec<(String, usize)> = Vec::new();
        let mut scopes: Vec<String> = Vec::new();
        r.read_hierarchy(|e| match e {
            FstHierarchyEntry::Scope { name, .. } => scopes.push(name),
            FstHierarchyEntry::UpScope => {
                scopes.pop();
            }
            FstHierarchyEntry::Var { name, handle, length, .. } => {
                let path = |n: &str| scopes.iter().map(String::as_str).chain([n]).collect::<Vec<_>>().join(".");
                let (own, wellen) = (name.split(' ').next().unwrap_or(&name), bare(&name, length));
                all.push((path(wellen), handle.get_index()));
                if own != wellen {
                    all.push((path(own), handle.get_index()));
                }
            }
            _ => {}
        }).map_err(|e| e.to_string())?;
        let (want, missing) = chosen(&all, &c.signals, c.lenient)?;
        if want.is_empty() {
            return Err(format!("none of the signals is in the dump: {}", missing.join(", ")));
        }
        fst_text(&mut r, Some(waves), &Part::Codes(want.into_iter().collect()), Some(win), o).map_err(io_text)?;
        return Ok(missing);
    }
    if !matches!(part, Part::All) {
        return Err("--header, --counts and --codes read an FST (sva fst makes one of a VCD)".into());
    }
    let mut w = match stream::read_from_file(waves, &LoadOptions::default()) {
        Ok(w) => w,
        // a dump cut short (still being written): by this reader's way, as the page and the tools read it (review 2026-11-22 B-02)
        Err(e) => return match crate::fst::rescued_fst(waves) {
            Some(t) => {
                eprintln!("sva: {waves}: {}: read through an FST of it, up to the cut (still being written?)", crate::one_line(&e));
                convert_as(&t.0.to_string_lossy(), part, cut, o)
            }
            None => Err(crate::one_line(&e)),
        },
    };
    let Some(c) = cut else { return header(w.hierarchy(), None, o).and_then(|_| body(&mut w, o)).map(|_| Vec::new()).map_err(io_text) };
    let h = w.hierarchy();
    let ppu = ps_per_unit(h);
    // the paths as wellen names them (`sva diff`), a lone bit of a vector also as the dump declares it (`bit[5]`)
    let mut all: Vec<(String, VarRef)> = Vec::new();
    for v in h.all_vars() {
        let p = h[v].full_name(h);
        if let Some(i) = h[v].index().filter(|i| i.msb() == i.lsb() && h[v].length(h) == Some(1)) {
            all.push((format!("{p}[{}]", i.lsb()), v));
        }
        all.push((p, v));
    }
    let (keep, missing) = chosen(&all, &c.signals, c.lenient)?;
    if keep.is_empty() {
        return Err(format!("none of the signals is in the dump: {}", missing.join(", ")));
    }
    let keep: HashSet<VarRef> = keep.into_iter().collect();
    // the end: the dump's last time, else --to as given (a dump with no time at all, no --to: nothing after --from)
    let end = crate::diff::end_time(waves);
    let from = units(c.from.unwrap_or(0), ppu);
    let to = c.to.map(|t| units(t, ppu)).map_or(end.unwrap_or(from), |t| end.map_or(t, |e| t.min(e))).max(from);
    header(h, Some(&keep), o).and_then(|_| cut_body(&mut w, &keep, from, to, o)).map_err(io_text)?;
    Ok(missing)
}

/// An I/O error as text; a closed pipe (`sva vcd x.fst | head`: the reader had enough) as the empty text.
fn io_text(e: std::io::Error) -> String {
    if e.kind() == std::io::ErrorKind::BrokenPipe { String::new() } else { e.to_string() }
}

/// `--signals PAT,...` or `--signals-from FILE` (- stdin: one a line, a name may hold a comma) of a cut (`sva vcd`, `sva fst`)
/// into `into` -> why it cannot be read.
pub(crate) fn signals_arg(flag: &str, v: Option<&String>, into: &mut Vec<String>) -> Result<(), String> {
    let Some(v) = v else { return Err(format!("{flag} needs {}", if flag == "--signals" { "the signals" } else { "a file" })) };
    if flag == "--signals" {
        into.extend(v.split(',').map(str::trim).filter(|s| !s.is_empty()).map(String::from));
        return Ok(());
    }
    let text = if v == "-" {
        let mut t = String::new();
        std::io::stdin().read_to_string(&mut t).map(|_| t)
    } else {
        std::fs::read_to_string(v)
    };
    let t = text.map_err(|e| format!("--signals-from {v}: {e}"))?;
    into.extend(t.lines().map(str::trim).filter(|s| !s.is_empty()).map(String::from));
    Ok(())
}

pub fn vcd_cmd(args: &[String]) -> ExitCode {
    let (mut waves, mut out, mut header, mut codes, mut counts) = (None::<String>, None::<String>, false, None::<String>, false);
    let (mut lod, mut keep) = (None::<String>, None::<String>);
    let mut cut = Cut { from: None, to: None, signals: Vec::new(), zero: false, lenient: false };
    let mut it = args.iter();
    while let Some(a) = it.next() {
        match a.as_str() {
            "--waves" => waves = it.next().cloned(),
            "--out" | "-o" => out = it.next().cloned(),
            "--header" => header = true,
            "--counts" => counts = true,
            "--zero" => cut.zero = true,
            "--codes" => codes = it.next().cloned(),
            "--lod" => lod = Some(it.next().cloned().unwrap_or_default()),
            "--keep" => keep = Some(it.next().cloned().unwrap_or_default()),
            "--from" | "--to" => {
                let t = match it.next().map(|v| crate::time(v)) {
                    Some(Ok(t)) => t,
                    Some(Err(e)) => {
                        eprintln!("sva: {a}: {e}");
                        return ExitCode::from(2);
                    }
                    None => {
                        eprintln!("sva: {a} needs a time\n{USAGE}");
                        return ExitCode::from(2);
                    }
                };
                if a == "--from" { cut.from = Some(t) } else { cut.to = Some(t) }
            }
            "--signals" | "--signals-from" => {
                if let Err(e) = signals_arg(a, it.next(), &mut cut.signals) {
                    eprintln!("sva: {e}\n{USAGE}");
                    return ExitCode::from(2);
                }
            }
            "-h" | "--help" => {
                crate::write_out(format_args!("{USAGE}"), true);
                return ExitCode::SUCCESS;
            }
            s if s.starts_with('-') => {
                eprintln!("unknown option {s}\n{USAGE}");
                return ExitCode::from(2);
            }
            s => waves = Some(s.into()),
        }
    }
    let Some(waves) = waves else {
        eprintln!("{USAGE}");
        return ExitCode::from(2);
    };
    if let Err(e) = std::fs::File::open(&waves) {
        eprintln!("sva: {waves}: {e}");
        return ExitCode::from(2);
    }
    // --lod N [--keep K]: a window of --codes (--from --to are its ends, not a cut)
    let number = |flag: &str, v: &Option<String>| -> Result<Option<u64>, String> {
        match v {
            None => Ok(None),
            Some(x) => x.parse::<u64>().ok().filter(|&n| n > 0).map(Some).ok_or_else(|| format!("{flag} needs a number above 0, not \"{x}\"")),
        }
    };
    let (lod, keep) = match (number("--lod", &lod), number("--keep", &keep)) {
        (Ok(a), Ok(b)) => (a, b),
        (Err(e), _) | (_, Err(e)) => {
            eprintln!("sva: {e}\n{USAGE}");
            return ExitCode::from(2);
        }
    };
    let why = if keep.is_some() && lod.is_none() {
        Some("--keep goes with --lod")
    } else if lod.is_some() && codes.is_none() {
        Some("--lod is a window of --codes FILE")
    } else if lod.is_some() && (header || cut.zero || !cut.signals.is_empty()) {
        Some("--lod and --header / --zero / --signals, not together")
    } else {
        None
    };
    if let Some(w) = why {
        eprintln!("sva: {w}\n{USAGE}");
        return ExitCode::from(2);
    }
    let cutting = lod.is_none() && (cut.from.is_some() || cut.to.is_some() || !cut.signals.is_empty() || cut.zero);
    if cutting && (header || codes.is_some()) {
        eprintln!("sva: --header / --codes and a cut (--from --to --signals), not together (a window of --codes: --lod)\n{USAGE}");
        return ExitCode::from(2);
    }
    if let (Some(f), Some(t)) = (cut.from, cut.to) {
        if t < f {
            eprintln!("sva: --to {} is before --from {}", crate::ns(t), crate::ns(f));
            return ExitCode::from(2);
        }
    }
    if counts && header {   // review 2026-11-21 B-16: taken silently as --counts
        eprintln!("sva: --header or --counts, not both (--counts has the header too)\n{USAGE}");
        return ExitCode::from(2);
    }
    if counts && (codes.is_some() || cutting || lod.is_some()) {
        eprintln!("sva: --counts is of the whole dump: not with --codes, --lod or a cut\n{USAGE}");
        return ExitCode::from(2);
    }
    let part_of = match (header || counts, codes) {
        (true, None) if counts => Part::Counts,
        (true, Some(_)) => {
            eprintln!("sva: --header or --codes, not both\n{USAGE}");
            return ExitCode::from(2);
        }
        (true, None) => Part::Header,
        (false, None) => Part::All,
        (false, Some(f)) => {
            let text = if f == "-" {
                let mut s = String::new();
                std::io::Read::read_to_string(&mut std::io::stdin(), &mut s).map(|_| s)
            } else {
                std::fs::read_to_string(&f)
            };
            let text = match text {
                Ok(t) => t,
                Err(e) => {
                    eprintln!("sva: {f}: {e}");
                    return ExitCode::from(2);
                }
            };
            let mut want = HashSet::new();
            for w in text.split_whitespace() {
                match index_of(w) {
                    Some(i) => {
                        want.insert(i);
                    }
                    None => {
                        eprintln!("sva: {f}: \"{w}\" is not an id code");
                        return ExitCode::from(2);
                    }
                }
            }
            match lod {
                Some(n) => Part::Lod(Lod { want, from: cut.from, to: cut.to, n, keep: keep.map_or(16384, |k| k as usize) }),
                None => Part::Codes(want),
            }
        }
    };
    // --out: never the dump itself (it would be emptied before it is read); written beside it as a part, renamed over it
    // when complete (a failed convert leaves no --out)
    let target = out.as_ref().map(std::path::PathBuf::from);
    if let Some(t) = &target {
        if t.canonicalize().ok().is_some_and(|t| std::path::Path::new(&waves).canonicalize().ok() == Some(t)) {
            eprintln!("sva: {waves}: --out is the dump: --out another file");
            return ExitCode::from(2);
        }
    }
    let part = target.as_ref().map(|t| {
        let name = t.file_name().map_or("out.vcd".into(), |n| n.to_string_lossy().into_owned());
        t.with_file_name(format!("{name}.{}.part", std::process::id()))
    });
    crate::reading(&waves);
    let sink: Box<dyn Write> = match &part {
        Some(p) => match std::fs::File::create(p) {
            Ok(f) => Box::new(f),
            Err(e) => {
                eprintln!("sva: {}: {e}", out.as_deref().unwrap_or(""));
                return ExitCode::from(2);
            }
        },
        None => crate::out_stream(),
    };
    let mut o = std::io::BufWriter::with_capacity(1 << 20, sink);
    let r = convert(&waves, &part_of, cutting.then_some(&cut), &mut o).and_then(|_| o.flush().map_err(io_text));
    drop(o);
    let r = match (r, &part, &target) {
        (Ok(()), Some(p), Some(t)) => std::fs::rename(p, t).map_err(|e| format!("{}: {e}", t.display())),
        (r, _, _) => r,
    };
    if let (Err(_), Some(p)) = (&r, &part) {
        let _ = std::fs::remove_file(p);
    }
    match r {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) if e.is_empty() => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("sva: {waves}: {e}");
            ExitCode::from(2)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// --zero: the first time line after the declarations is the origin; a time line before them (none is) and a line that
    /// only starts with # (a value of a string) stay; text split anywhere across writes reads the same
    #[test]
    fn zero_takes_the_first_time_as_the_origin() {
        let run = |chunks: &[&str]| {
            let mut buf = Vec::new();
            let mut z = Zero { o: &mut buf, line: Vec::new(), body: false, origin: None };
            for c in chunks {
                z.write_all(c.as_bytes()).unwrap();
            }
            z.flush().unwrap();
            String::from_utf8(buf).unwrap()
        };
        assert_eq!(run(&["$enddefinitions $end\n#5\n1!\n#7\n0!\n"]), "$enddefinitions $end\n#0\n1!\n#2\n0!\n");
        assert_eq!(run(&["#9\n$enddefinitions $end\n#9\n#12"]), "#9\n$enddefinitions $end\n#0\n#3");
        assert_eq!(run(&["$enddefin", "itions $end\n#1", "00\ns#1x ", "!\n#105\n"]), "$enddefinitions $end\n#0\ns#1x !\n#5\n");
    }

    #[test]
    fn strings_escape_as_fstapi_does() {
        assert_eq!(escape(b"a b"), "a\\040b");
        assert_eq!(escape(b"a\tb\nc\r"), "a\\tb\\nc\\r");
        assert_eq!(escape(b"q\"'?\\"), "q\\\"\\'\\?\\\\");
        assert_eq!(escape(b"\x01\x7f\xc3\xa9"), "\\001\\177\\303\\251");
        assert_eq!(escape(b"Hello!~"), "Hello!~");
        assert!(!escape(b" \t\n\x0b\x0c\r").bytes().any(|c| c.is_ascii_whitespace()), "one token, whatever the string");
    }

    #[test]
    fn timescales_as_fst2vcd_writes_them() {
        assert_eq!(fst_timescale(-9), "1ns");
        assert_eq!(fst_timescale(-13), "100fs");
        assert_eq!(fst_timescale(-10), "100ps");
        assert_eq!(fst_timescale(-12), "1ps");
        assert_eq!(fst_timescale(0), "1s");
        assert_eq!(fst_timescale(-2), "10ms");
    }

    #[test]
    fn id_codes_back_to_their_index() {
        for i in [0, 1, 93, 94, 95, 94 * 94 + 93, 1_000_000] {
            assert_eq!(index_of(&code(i)), Some(i), "{i}");
        }
        assert_eq!(index_of("a b"), None);
    }

    #[test]
    fn an_array_element_by_either_name() {
        let pick = |all: &[(String, i32)], pats: &[String]| chosen(all, pats, false).map(|x| x.0);
        let fst = [("tb.u.ptr[0]".to_string(), 1), ("tb.u.ptr[1]".to_string(), 2), ("tb.u.cnt".to_string(), 3)];
        let vcd = [("tb.u.ptr.[0]".to_string(), 1), ("tb.u.ptr.[1]".to_string(), 2), ("tb.u.cnt".to_string(), 3)];
        // the scope form ($scope module ptr + $var … [0]): wellen's path has two dots (review 2026-11-05 runs B-24)
        let scoped = [("tb.u.ptr..[0]".to_string(), 1), ("tb.u.ptr..[1]".to_string(), 2), ("tb.u.cnt".to_string(), 3)];
        assert_eq!(glued("tb.u.ptr..[0]"), "tb.u.ptr[0]");
        assert_eq!(glued("m.[1].[2]"), "m[1][2]");
        for all in [&fst[..], &vcd[..], &scoped[..]] {
            for p in ["tb.u.ptr[0]", "tb.u.ptr.[0]", "ptr[0]", "u.ptr.[0]"] {
                assert_eq!(pick(all, &[p.to_string()]), Ok(vec![1]), "{p}");
            }
            assert_eq!(pick(all, &["*ptr.[1]".to_string()]), Ok(vec![2]));
            assert_eq!(pick(all, &["tb.u.ptr*".to_string()]), Ok(vec![1, 2]));
            assert_eq!(pick(all, &["tb.u.ptr.*".to_string()]), Ok(vec![1, 2]));
            assert_eq!(pick(all, &["tb.u.*".to_string()]), Ok(vec![1, 2, 3]));
            assert_eq!(pick(all, &["tb.u.ptr.[7]".to_string()]), Err("no signal tb.u.ptr.[7] (--signals)".to_string()));
        }
    }

    /// bughunt B-09: an FST's variable by wellen's name too (the bits of a vector declared apart are one path); a name of
    /// several items is one path, not an ambiguity; lenient: a name not there left out and listed
    #[test]
    fn names_as_wellen_gives_them() {
        assert_eq!(bare("err[0]", 1), "err");
        assert_eq!(bare("x [3:0]", 4), "x");
        assert_eq!(bare("bit[5]", 1), "bit");
        assert_eq!(bare("ptr[0] [31:0]", 32), "ptr[0]");
        assert_eq!(bare("mem[1]", 8), "mem[1]", "an array element: the index is not its bits");
        assert_eq!(bare("d [-1:-4]", 4), "d");
        assert_eq!(bare("[3]", 1), "[3]");
        assert_eq!(bare("a[x]", 1), "a[x]");
        let all = [("tb.err".to_string(), 1), ("tb.err[0]".to_string(), 1), ("tb.err".to_string(), 2), ("tb.err[1]".to_string(), 2)];
        assert_eq!(chosen(&all, &["err".to_string()], false), Ok((vec![1, 2], vec![])));
        assert_eq!(chosen(&all, &["tb.err[1]".to_string()], false), Ok((vec![2], vec![])));
        assert_eq!(chosen(&all, &["tb.no".to_string(), "tb.err".to_string()], true), Ok((vec![1, 2], vec!["tb.no".to_string()])));
        assert!(chosen(&all, &["tb.no".to_string()], false).is_err());
    }

    #[test]
    fn id_codes_count_from_the_first_printable_character() {
        assert_eq!(code(0), "!");
        assert_eq!(code(93), "~");
        assert_eq!(code(94), "!!");
    }
}
