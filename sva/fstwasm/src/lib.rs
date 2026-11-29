//! The FST parts of `sva vcd` for the page (`wavelens/fst.wasm.js`, read by `wavelens/src/big.js`): what the VS Code tab
//! gets from the CLI (`--header`, `--codes` with its window) made of a File of the browser, read through the page.
//!
//! The page gives `env.fst_read(offset, len, dst) -> got`: `len` bytes of the File from `offset` copied to `dst` (a Web
//! Worker reads them with FileReaderSync). JS: `fst_header(size)` or `fst_codes(size, p, n, from, to, lod, keep)` (the
//! codes as text at `p`, from `fst_alloc(n)`; from / to in ps, -1: none; lod 0: no window), then `fst_result_len()`
//! bytes at the pointer returned: the VCD text, or a text that starts with `\0` and says what went wrong.

use std::alloc::{alloc, dealloc, Layout};
use std::cell::RefCell;
use std::collections::HashSet;
use std::io::{BufReader, Read, Seek, SeekFrom};
use fst_reader::FstReader;
use sva_fstpart::{fst_sane, fst_text, frame_at, index_of, Lod, Part};

#[cfg(target_arch = "wasm32")]
#[link(wasm_import_module = "env")]
extern "C" {
    fn fst_read(off: f64, len: u32, dst: *mut u8) -> u32;
}
#[cfg(not(target_arch = "wasm32"))]
thread_local! {
    /// A host build (the tests): the bytes of the "File" that `fst_read` reads, as the page's Worker reads its File.
    static HOST: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}
#[cfg(not(target_arch = "wasm32"))]
unsafe fn fst_read(off: f64, len: u32, dst: *mut u8) -> u32 {
    HOST.with(|h| {
        let h = h.borrow();
        let a = (off as usize).min(h.len());
        let b = a.saturating_add(len as usize).min(h.len());
        std::ptr::copy_nonoverlapping(h[a..b].as_ptr(), dst, b - a);
        (b - a) as u32
    })
}

thread_local! {
    static OUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

/// The File of the page, as a reader: its bytes through `fst_read`.
struct Page {
    pos: u64,
    len: u64,
}

impl Read for Page {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        if self.pos >= self.len || buf.is_empty() {
            return Ok(0);
        }
        let n = buf.len().min((self.len - self.pos).min(u64::from(u32::MAX)) as usize);
        let got = unsafe { fst_read(self.pos as f64, n as u32, buf.as_mut_ptr()) } as usize;
        self.pos += got as u64;
        Ok(got)
    }
}

impl Seek for Page {
    fn seek(&mut self, to: SeekFrom) -> std::io::Result<u64> {
        let p = match to {
            SeekFrom::Start(p) => Some(p),
            SeekFrom::End(d) => self.len.checked_add_signed(d),
            SeekFrom::Current(d) => self.pos.checked_add_signed(d),
        };
        self.pos = p.ok_or_else(|| std::io::Error::other("seek before the start"))?;
        Ok(self.pos)
    }
}

fn layout(len: usize) -> Layout {
    Layout::from_size_align(len.max(1), 1).unwrap()
}

#[no_mangle]
pub extern "C" fn fst_alloc(len: usize) -> *mut u8 {
    unsafe { alloc(layout(len)) }
}

/// # Safety
/// `ptr` must come from `fst_alloc(len)` and not be freed twice.
#[no_mangle]
pub unsafe extern "C" fn fst_free(ptr: *mut u8, len: usize) {
    dealloc(ptr, layout(len))
}

#[no_mangle]
pub extern "C" fn fst_result_len() -> usize {
    OUT.with(|o| o.borrow().len())
}

fn answer(r: Result<Vec<u8>, String>) -> *const u8 {
    let bytes = r.unwrap_or_else(|e| format!("\0{e}").into_bytes());
    OUT.with(|o| {
        *o.borrow_mut() = bytes;
        o.borrow().as_ptr()
    })
}

/// A part of an FST of `len` bytes read by `open` (a new reader at its start each time it is called) as VCD text, as the
/// CLI's `sva vcd` writes it: opened without its table of times unless its header has no span (`open_fst` of the CLI).
pub fn part<R: Read + Seek, F: Fn() -> R>(open: F, len: u64, part: &Part) -> Result<Vec<u8>, String> {
    fst_sane(&mut open())?;
    let light = FstReader::open(BufReader::with_capacity(1 << 16, open())).map_err(|e| e.to_string())?;
    let h = light.get_header();
    let mut r = if h.end_time > h.start_time { light } else {
        FstReader::open_and_read_time_table(BufReader::with_capacity(1 << 16, open())).map_err(|e| e.to_string())?
    };
    let mut seed = |t: u64, wanted: Option<&[usize]>| frame_at(&mut BufReader::with_capacity(1 << 16, open()), len, t, wanted);
    let mut o = Vec::new();
    fst_text(&mut r, &mut seed, part, None, &mut o).map_err(|e| e.to_string())?;
    Ok(o)
}

/// The header of the File (`sva vcd --header`): its declarations, its first and last times.
#[no_mangle]
pub extern "C" fn fst_header(len: f64) -> *const u8 {
    let len = len as u64;
    answer(part(|| Page { pos: 0, len }, len, &Part::Header))
}

/// The variables of some id codes (`sva vcd --codes`), a window of them when `lod` is above 0 (`--from --to --lod
/// --keep`, the times in ps; below 0: none).
///
/// # Safety
/// `codes .. codes + n` must be text written by the caller into memory from `fst_alloc`.
#[no_mangle]
pub unsafe extern "C" fn fst_codes(len: f64, codes: *const u8, n: usize, from: f64, to: f64, lod: u32, keep: u32) -> *const u8 {
    let len = len as u64;
    let text = String::from_utf8_lossy(std::slice::from_raw_parts(codes, n)).into_owned();
    let want: HashSet<usize> = text.split_whitespace().filter_map(index_of).collect();
    let ps = |x: f64| (x >= 0.0).then_some(x as u64);
    let p = if lod > 0 {
        Part::Lod(Lod { want, from: ps(from), to: ps(to), n: u64::from(lod), keep: if keep > 0 { keep as usize } else { 16384 } })
    } else {
        Part::Codes(want)
    };
    answer(part(|| Page { pos: 0, len }, len, &p))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The parts of an FST made by `sva fst` read from its bytes: the same text as `sva vcd --header` / `--codes` of the file
    /// (when the CLI was built: $BUILD/sva-target/release/sva, else skipped).
    #[test]
    fn parts_as_the_cli_writes_them() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let build = std::env::var("BUILD").map(std::path::PathBuf::from).unwrap_or_else(|_| root.join("out"));
        let exe = build.join("sva-target/release/sva");
        if !exe.exists() {
            // (make check builds it first and sets WAVELENS_STRICT: there a missing CLI is a failure, not a skip)
            assert!(std::env::var_os("WAVELENS_STRICT").is_none(), "no {}: make sva-build", exe.display());
            eprintln!("no {}: skipped", exe.display());
            return;
        }
        let dir = std::env::temp_dir().join(format!("sva-fstwasm-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (vcd, fst) = (dir.join("a.vcd"), dir.join("a.fst"));
        let mut t = String::from("$timescale 1ns $end\n$scope module tb $end\n$var wire 1 ! clk $end\n$var wire 8 \" d [7:0] $end\n");
        t += "$var real 64 # r $end\n$upscope $end\n$enddefinitions $end\n#0\n0!\nb0 \"\nr0 #\n";
        for i in 1..4000u32 {
            t += &format!("#{}\n{}!\n", i * 5, i % 2);
            if i % 7 == 0 {
                t += &format!("b{:b} \"\nr{}.5 #\n", i % 256, i);
            }
        }
        std::fs::write(&vcd, t).unwrap();
        let run = |args: &[&str], input: &str| {
            use std::io::Write as _;
            let mut c = std::process::Command::new(&exe).args(args).stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped())
                .spawn().unwrap();
            c.stdin.take().unwrap().write_all(input.as_bytes()).unwrap();
            c.wait_with_output().unwrap().stdout
        };
        run(&["fst", vcd.to_str().unwrap(), "--no-types", "-q", "--out", fst.to_str().unwrap()], "");
        let bytes = std::fs::read(&fst).unwrap();
        let len = bytes.len() as u64;
        let open = || std::io::Cursor::new(bytes.clone());
        let f = fst.to_str().unwrap();
        assert_eq!(part(open, len, &Part::Header).unwrap(), run(&["vcd", f, "--header"], ""));
        let codes: HashSet<usize> = ["!", "\"", "#"].iter().filter_map(|c| index_of(c)).collect();
        assert_eq!(part(open, len, &Part::Codes(codes.clone())).unwrap(), run(&["vcd", f, "--codes", "-"], "! \" #"));
        let lod = Lod { want: codes.clone(), from: Some(5_000_000), to: Some(12_000_000), n: 64, keep: 100 };
        assert_eq!(part(open, len, &Part::Lod(lod)).unwrap(),
            run(&["vcd", f, "--codes", "-", "--from", "5000000", "--to", "12000000", "--lod", "64", "--keep", "100"], "! \" #"));
        // the same through the C ABI the page calls (fst_alloc, fst_codes, fst_result_len; fst_read from HOST): the codes as
        // text, -1 for no time, lod 0 for no window, keep 0 for the default (review 2026-11-28 A-04)
        assert_eq!(abi(&bytes, None), run(&["vcd", f, "--header"], ""));
        assert_eq!(abi(&bytes, Some(("! \" #", -1.0, -1.0, 0, 0))), run(&["vcd", f, "--codes", "-"], "! \" #"));
        assert_eq!(abi(&bytes, Some(("! \" #", 5_000_000.0, 12_000_000.0, 64, 100))),
            run(&["vcd", f, "--codes", "-", "--from", "5000000", "--to", "12000000", "--lod", "64", "--keep", "100"], "! \" #"));
        assert_eq!(abi(&bytes, Some(("\"", -1.0, -1.0, 32, 0))),
            run(&["vcd", f, "--codes", "-", "--lod", "32"], "\""));
        // damaged FSTs (cut short anywhere, a byte of its header block changed): an answer or an error, never a panic (in the
        // page panic = "abort": a trap, the Worker's reader lost). A byte changed deeper (a block of values) can still panic
        // in fst-reader 0.17.1 (reader.rs:818, an index out of bounds): the CLI says it (catch_unwind in main), the page
        // says a trap as a damaged FST and makes a new reader (big.js bigFstWorker); not this test's to hold.
        let mut cases: Vec<Vec<u8>> = [0, 1, 8, 32, 100, 200, 330, bytes.len() / 4, bytes.len() / 2, bytes.len() - 1].iter()
            .map(|&n| bytes[..n.min(bytes.len())].to_vec()).collect();
        for i in (0..338.min(bytes.len())).step_by(3) {
            let mut b = bytes.clone();
            b[i] ^= 0xa5;
            cases.push(b);
        }
        let mut bad = Vec::new();
        // (each case's panic said below, not as it comes; FSTWASM_SAY=1: as it comes, where it is)
        std::panic::set_hook(Box::new(|i| if std::env::var_os("FSTWASM_SAY").is_some() { eprintln!("{i}") }));
        for (k, b) in cases.iter().enumerate() {
            let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                let open = || std::io::Cursor::new(b.clone());
                let _ = part(open, b.len() as u64, &Part::Header);
                let _ = part(open, b.len() as u64, &Part::Codes(codes.clone()));
            }));
            if r.is_err() {
                bad.push(k);
            }
        }
        let _ = std::panic::take_hook();
        assert!(bad.is_empty(), "damaged cases that panic: {bad:?} of {}", cases.len());
        std::fs::remove_dir_all(&dir).ok();
    }

    /// An answer of the C ABI over `bytes` as the File: the header (None), or the codes with from, to, lod, keep.
    fn abi(bytes: &[u8], codes: Option<(&str, f64, f64, u32, u32)>) -> Vec<u8> {
        HOST.with(|h| *h.borrow_mut() = bytes.to_vec());
        let len = bytes.len() as f64;
        let p = match codes {
            None => fst_header(len),
            Some((c, from, to, lod, keep)) => unsafe {
                let q = fst_alloc(c.len());
                std::ptr::copy_nonoverlapping(c.as_ptr(), q, c.len());
                let r = fst_codes(len, q, c.len(), from, to, lod, keep);
                fst_free(q, c.len());
                r
            },
        };
        unsafe { std::slice::from_raw_parts(p, fst_result_len()).to_vec() }
    }
}
