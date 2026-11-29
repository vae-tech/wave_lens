//! The FST parts of `sva vcd` (`--header`, `--counts`, `--codes` with its window, a cut) over any reader: the CLI
//! reads its file, the page's WebAssembly module (sva/fstwasm) reads a File of the browser through the page. Moved out
//! of sva/cli/src/vcd.rs as it was; `seed` stands for the CLI's `crate::fst::frame_at` of a path (`frame_at` here, of
//! a reader).

use std::collections::HashSet;
use std::io::{BufRead, Read, Seek, SeekFrom, Write};
use fst_reader::{FstFilter, FstHierarchyEntry, FstReader, FstScopeType, FstSignalValue, FstVarType, ReadSignalsError};

/// The values at the start of the block of changes holding a time, of some signals (handles from 0; None: every one): the
/// block's start and each one's bytes; None: read from the start (`frame_at`).
pub type Seed<'a> = dyn FnMut(u64, Option<&[usize]>) -> Frame + 'a;

/// A block's start and the bytes of some signals in its frame (`frame_at`); None: none to start from.
pub type Frame = Option<(u64, Vec<Vec<u8>>)>;

/// Whether an FST's first block is the header block fst-reader takes it for (type 0, 329 bytes, the endian test e): a
/// damaged one is an error here, said, where fst-reader asserts and panics (a trap in the page's WebAssembly: review
/// 2026-11-28 A-04). `r` at the file's start; left at its start.
pub fn fst_sane<R: Read + Seek>(r: &mut R) -> Result<(), String> {
    let mut b = [0u8; 33];
    let got = r.read(&mut b).and_then(|n| if n < b.len() { r.read_exact(&mut b[n..]).map(|_| ()) } else { Ok(()) });
    r.seek(SeekFrom::Start(0)).map_err(|e| e.to_string())?;
    let bad = |what: &str| Err(format!("not an FST the reader can read (damaged or cut short?): {what}"));
    if got.is_err() {
        return bad("shorter than its header");
    }
    if b[0] != 0 || u64::from_be_bytes(b[1..9].try_into().unwrap()) != 329 {
        return bad("no header block first");
    }
    let e: [u8; 8] = b[25..33].try_into().unwrap();
    if f64::from_le_bytes(e) != std::f64::consts::E && f64::from_be_bytes(e) != std::f64::consts::E {
        return bad("its header's endian test is not e");
    }
    Ok(())
}

/// The VCD id code of signal `index` (an FST handle less one): base 94 over the printable characters `!`..`~`, as
/// fst2vcd numbers its handles.
pub fn code(index: usize) -> String {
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
pub fn escape(s: &[u8]) -> String {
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
pub fn real(x: f64) -> String {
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
pub fn fst_timescale(exponent: i8) -> String {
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
pub fn index_of(code: &str) -> Option<usize> {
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
pub enum Part {
    All,
    Header,
    /// the header, the span and the values each variable takes (`--counts`: a large dump's reader, review 2026-11-21 I-05)
    Counts,
    Codes(HashSet<usize>),
    Lod(Lod),
}

/// A window of some variables, reduced where they change more than `keep` times (`fst_lod`).
pub struct Lod {
    pub want: HashSet<usize>,
    pub from: Option<u64>,
    pub to: Option<u64>,
    pub n: u64,
    pub keep: usize,
}

impl Part {
    /// The variables asked for, None for all of them.
    pub fn wanted(&self) -> Option<&HashSet<usize>> {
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
pub fn dumpvars(from: u64, state: &mut [Option<String>], widths: &[Option<u32>], o: &mut dyn Write) -> std::io::Result<()> {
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
/// `seed`: the values at the start of the block holding `from` (`frame_at`): a late cut read from there.
#[allow(clippy::too_many_arguments)]
fn fst_cut<R: BufRead + Seek>(r: &mut FstReader<R>, seed: &mut Seed, part: &Part, strings: &[bool], widths: &[Option<u32>], from: u64, to: u64,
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
    let seed = if from > 0 { seed(from, handles.as_deref()) } else { None };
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
fn fst_lod<R: BufRead + Seek>(r: &mut FstReader<R>, seed: &mut Seed, l: &Lod, strings: &[bool], widths: &[Option<u32>], from: u64, to: u64,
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
    let seed = if from > 0 { seed(from, Some(&handles)) } else { None };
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
        let rise = is_rise(&v, widths.get(h).copied().flatten());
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
                let r = matches!(&k.v, Val::Bytes(x) if x.as_slice() == b"1") && widths.get(h).copied().flatten() == Some(1);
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


/// An FST as VCD text: the header, the declarations, the value changes, the end time; of `part` only; `win`: a cut
/// of it (in the FST's time unit).
pub fn fst_text<R: BufRead + Seek>(r: &mut FstReader<R>, seed: &mut Seed, part: &Part, win: Option<(u64, u64)>, o: &mut impl Write) -> std::io::Result<()> {
    let h = r.get_header();
    if !h.date.trim().is_empty() {
        writeln!(o, "$date\n\t{}\n$end", h.date.trim())?;
    }
    if !h.version.trim().is_empty() {
        writeln!(o, "$version\n\t{}\n$end", h.version.trim())?;
    }
    writeln!(o, "$timescale\n\t{}\n$end", fst_timescale(h.timescale_exponent))?;
    // per handle, as long as the hierarchy's handles (not the header's count: a damaged header names any number, and a
    // vector of it aborted the CLI, review 2026-11-28 B-31); a writer numbers its handles in the order it declares them, so
    // one far past the variables declared (a damaged hierarchy) is an error, not a vector of its size
    let mut strings: Vec<bool> = Vec::new();
    let mut widths: Vec<Option<u32>> = Vec::new();
    let mut vars = 0usize;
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
            let i = handle.get_index();
            vars += 1;
            if i >= (1 << 20) && i / 4 >= vars {
                res = Err(std::io::Error::other(format!("not an FST the reader can read (damaged?): a variable of handle {} after {vars} declared", i + 1)));
                return;
            }
            if i >= widths.len() {
                widths.resize(i + 1, None);
                strings.resize(i + 1, false);
            }
            if let Some(w) = widths.get_mut(i) {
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
        return fst_lod(r, seed, l, &strings, &widths, from, to, o);
    }
    if let Some((from, to)) = win {
        // no clamp to the dump's start: a cut from before it has x until the first value, as a VCD's cut
        return fst_cut(r, seed, part, &strings, &widths, from, to.min(end).max(from), o);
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
            let mut n = vec![0u64; widths.len()];
            let mut last: Vec<Option<Vec<u8>>> = vec![None; widths.len()];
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


/// A time in ps in a dump's unit (ps per unit `ppu`, a power of 10 times 1, 10 or 100), floored: a cut's ends are the
/// unit's time at or before them (the value held at --from is the one of that time).
pub fn units(ps: u64, ppu: f64) -> u64 {
    if ppu >= 1.0 { ps / (ppu.round() as u64).max(1) } else { ps.saturating_mul((1.0 / ppu).round() as u64) }
}

// ------------------------------------------------------------------------------------------------- a block's frame

/// A varint (LEB128, as `varint` writes it) at the reader's place.
fn read_varint(r: &mut impl Read) -> Option<u64> {
    let mut v = 0u64;
    for k in 0..10 {
        let mut b = [0u8];
        r.read_exact(&mut b).ok()?;
        v |= u64::from(b[0] & 0x7f) << (7 * k);
        if b[0] & 0x80 == 0 {
            return Some(v);
        }
    }
    None
}

fn read_u64be(r: &mut impl Read) -> Option<u64> {
    let mut b = [0u8; 8];
    r.read_exact(&mut b).ok()?;
    Some(u64::from_be_bytes(b))
}

/// Bytes of a block, zlib packed unless the two lengths are one.
fn unpacked(r: &mut impl Read, raw: u64, packed: u64) -> Option<Vec<u8>> {
    let mut b = vec![0u8; usize::try_from(packed).ok()?];
    r.read_exact(&mut b).ok()?;
    if raw == packed {
        return Some(b);
    }
    miniz_oxide::inflate::decompress_to_vec_zlib_with_limit(&b, usize::try_from(raw).ok()?).ok().filter(|v| v.len() as u64 == raw)
}

/// The values at the start of the FST's block of changes holding time `t` (the dump's unit), of the signals `wanted`
/// (handles from 0; None: every one), each its bytes as the frame has them (a bit a character): the block's start and the values, for a reader that goes on
/// from that block (fst-reader reads a block's frame only when no change is at its start: the block a writer begins at the
/// time before, as fstapi and `sva fst`, has none). None: not an FST (or one packed whole), `t` in its first block (read
/// it from the start), a signal wanted that is a real or a string (no frame of its own here) or not in the file.
pub fn frame_at<R: Read + Seek>(mut f: &mut R, len: u64, t: u64, wanted: Option<&[usize]>) -> Option<(u64, Vec<Vec<u8>>)> {
    let (mut off, mut block, mut blocks, mut geom) = (0u64, None, 0usize, None);
    while off + 9 <= len {
        f.seek(SeekFrom::Start(off)).ok()?;
        let mut kind = [0u8];
        f.read_exact(&mut kind).ok()?;
        let size = read_u64be(&mut f)?;
        match kind[0] {
            1 | 5 | 8 => {
                let start = read_u64be(&mut f)?;
                blocks += 1;
                if start <= t {
                    block = Some((off + 1, start, blocks));
                }
            }
            3 => geom = Some(off + 1),
            254 => return None,   // the whole file packed: fst-reader unpacks it apart
            _ => {}
        }
        if size < 8 {
            return None;
        }
        off += 1 + size;
    }
    let (at, start, n) = block?;
    if n == 1 {
        return None;
    }
    // each signal's bytes in a frame: the geometry (0 a real's 8, u32::MAX a string's none, else its bits)
    f.seek(SeekFrom::Start(geom?)).ok()?;
    let size = read_u64be(&mut f)?;
    let raw = read_u64be(&mut f)?;
    let count = read_u64be(&mut f)?;
    let g = unpacked(&mut f, raw, size.checked_sub(24)?)?;
    let mut gr: &[u8] = &g;
    let mut lens = Vec::with_capacity(usize::try_from(count).ok()?);
    for _ in 0..count {
        lens.push(read_varint(&mut gr)?);
    }
    let every: Vec<usize> = (0..lens.len()).collect();
    let wanted = wanted.unwrap_or(&every);
    if wanted.iter().any(|&h| lens.get(h).is_none_or(|&l| l == 0 || l >= u64::from(u32::MAX))) {
        return None;
    }
    f.seek(SeekFrom::Start(at + 32)).ok()?;
    let raw = read_varint(&mut f)?;
    let packed = read_varint(&mut f)?;
    if read_varint(&mut f)? != count {
        return None;
    }
    let frame = unpacked(&mut f, raw, packed)?;
    let mut place = Vec::with_capacity(lens.len());
    let mut p = 0usize;
    for &l in &lens {
        place.push(p);
        p += match l {
            0 => 8,
            l if l >= u64::from(u32::MAX) => 0,
            l => usize::try_from(l).ok()?,
        };
    }
    if p > frame.len() {
        return None;
    }
    Some((start, wanted.iter().map(|&h| frame[place[h]..place[h] + lens[h] as usize].to_vec()).collect()))
}

#[cfg(test)]
mod tests {
    //! The crate's own rules (review 2026-11-28 A-04: it had no test; the CLI and the page are compared with each other
    //! over it, so a rule wrong here is wrong on both sides alike).
    use super::*;

    #[test]
    fn codes_are_fst2vcd_s_and_read_back() {
        assert_eq!((code(0), code(93), code(94), code(94 + 94 * 94)), ("!".into(), "~".into(), "!!".into(), "!!!".into()));
        for i in [0, 1, 93, 94, 95, 8835, 8836, 1 << 20, 123_456_789] {
            assert_eq!(index_of(&code(i)), Some(i), "{i}");
        }
        assert_eq!(index_of(""), None);
        assert_eq!(index_of("a b"), None);
        assert_eq!(index_of(&"~".repeat(40)), None);   // past usize: none, no overflow
    }

    #[test]
    fn strings_reals_and_timescales_as_fst2vcd_writes_them() {
        assert_eq!(escape(b"go on"), "go\\040on");
        assert_eq!(escape("é?\n".as_bytes()), "\\303\\251\\?\\n");
        assert_eq!((real(0.0), real(-0.0), real(1.5), real(f64::NAN), real(f64::NEG_INFINITY)),
                   ("0".into(), "-0".into(), "1.5".into(), "nan".into(), "-inf".into()));
        assert_eq!(real(1e16), "1e+16");
        assert_eq!((real(1e-5), real(0.1), real(1.0 / 3.0)), ("1e-05".into(), "0.1".into(), "0.3333333333333333".into()));
        assert_eq!((fst_timescale(-12), fst_timescale(-9), fst_timescale(-8)), ("1ps".into(), "1ns".into(), "10ns".into()));
        assert_eq!((units(1000, 1000.0), units(7, 1e-3), units(999, 1000.0)), (1, 7000, 0));
    }

    #[test]
    fn a_damaged_start_is_said_not_read() {
        let mut ok = vec![0u8; 338];
        ok[1..9].copy_from_slice(&329u64.to_be_bytes());
        ok[25..33].copy_from_slice(&std::f64::consts::E.to_le_bytes());
        assert!(fst_sane(&mut std::io::Cursor::new(ok.clone())).is_ok());
        let mut be = ok.clone();
        be[25..33].copy_from_slice(&std::f64::consts::E.to_be_bytes());
        assert!(fst_sane(&mut std::io::Cursor::new(be)).is_ok());
        for (k, mut b) in [ok[..20].to_vec(), ok.clone(), ok.clone(), ok.clone(), b"$date x $end".to_vec()].into_iter().enumerate() {
            if k == 1 { b[0] = 1; }
            if k == 2 { b[8] ^= 1; }
            if k == 3 { b[30] ^= 0x40; }
            let e = fst_sane(&mut std::io::Cursor::new(b)).unwrap_err();
            assert!(e.starts_with("not an FST the reader can read"), "{k}: {e}");
        }
    }
}
