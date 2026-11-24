'use strict';
/* wavelens for VS Code — the extension host's half. It runs where the files are (extensionKind "workspace": the Linux
   host of Remote-SSH or WSL); the tab's webview runs on the client (Windows). A dump (.vcd, .fst) opens in a custom
   editor: the wavelens viewer (media/, or ../wavelens in the repository) that fetches the dump through its webview URI (an
   FST turned into VCD text first by the bundled sva, kept in the extension's storage). media/host.js brings here what a
   browser would do itself: the downloads (a save dialog on the host), the file pickers, the clipboard, localStorage
   (this dump's store in workspaceState), the agent's live link (tools/wavemcp.py listens on the host's 127.0.0.1, which
   the client cannot reach: this side relays it), the theme (wavelens.theme). Nothing is installed on the host: node is VS Code's, sva is static. */
const vscode = require('vscode'), fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const http = require('http'), cp = require('child_process');

const VIEW = 'wavelens.waves';
const MEDIA = ['wavelens.css', 'wavelens.config.js', 'wavelens.js', 'sva.wasm.js', 'bus.js', 'sva.js'];
const TABS = new Set();
const PROTO = require('./protocol.js');   // the messages of a tab's page, checked as they come (A-05)
const EVENTS = new vscode.EventEmitter();   // {type, tab, …} from the webviews (ready, loaded): the tests listen
let CTX, OUT, DIAG;

const log = s => OUT && OUT.appendLine(`[${new Date().toISOString().slice(11, 19)}] ${s}`);
const exists = p => { try { fs.accessSync(p); return true; } catch (e) { return false; } };
const sha = s => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);
const cacheDir = () => path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'wavelens');

// where the viewer's files are: inside the package (make vsix), else the repository around vscode/ (development)
function roots() {
  const ext = CTX.extensionPath, inside = path.join(ext, 'media');
  return { host: inside, wavelens: exists(path.join(inside, 'wavelens.js')) ? inside : path.join(ext, '..', 'wavelens') };
}
// the CLI: wavelens.sva, else the package's (the .vsix carries bin/sva of Linux x86_64 and bin/sva.exe of Windows x86_64), else
// the repository's (make dist: bin/linux-x86_64/sva, bin/windows-x86_64/sva.exe), else sva on the PATH (none: noCli says so).
// The bundled ones only on the host they are built for: on macOS or Linux arm64 neither starts (B-67)
const OS_DIR = { linux: 'linux', win32: 'windows' };
const hostOf = () => `${process.platform} ${process.arch}`;
let SVA_AWAY = null;   // the setting wavelens.sva of another machine, said once
function svaBin() {
  const set = vscode.workspace.getConfiguration('wavelens').get('sva');
  // (a path of another machine — a Windows setting in a Remote-SSH / WSL window, and back: not there, the bundled one, said once;
  // review 2026-11-22 B-70)
  if (set && (!/[\\/]/.test(set) || exists(set))) return set;
  if (set && SVA_AWAY !== set) { SVA_AWAY = set; log(`wavelens.sva: ${set} is not on this host (${hostOf()}): the bundled sva, or the PATH's`); }
  if (!OS_DIR[process.platform] || process.arch !== 'x64') return 'sva';   // none bundled for this host: the PATH's
  const ext = CTX.extensionPath, exe = process.platform === 'win32' ? 'sva.exe' : 'sva';
  for (const p of [path.join(ext, 'bin', exe), path.join(ext, '..', 'bin', `${OS_DIR[process.platform]}-x86_64`, exe)]) {
    if (!exists(p)) continue;
    try { fs.accessSync(p, fs.constants.X_OK); } catch (e) { try { fs.chmodSync(p, 0o755); } catch (e2) { /* read-only */ } }   // a vsix keeps no mode
    return p;
  }
  return 'sva';   // on the PATH
}
// a CLI that did not start: none bundled for this host (the .vsix carries Linux and Windows x86_64 ones) and none on the PATH, or one
// that cannot run here (not executable, built for another system) -> wavelens.sva named
const cliGone = e => e.code === 'ENOENT' || e.code === 'EACCES' || e.code === 'ENOEXEC' || e.errno === -8;
const noCli = (bin, e) => { if (cliGone(e) && !e.probe) offerSva(); return e.code === 'ENOENT' ? `there is no sva CLI on this host (${bin}; none bundled for ` +
  `${hostOf()}): set wavelens.sva to its path (WaveLens: Set the sva program…; the repository builds one: make dist)` :
  cliGone(e) ? `${bin} cannot run on this host (${hostOf()}: ${e.code || e.message}; not executable, or built for another system): set wavelens.sva ` +
  'to an sva built for it (WaveLens: Set the sva program…; cargo build --release -p sva-cli in sva/ of the repository)' : `${bin}: ${e.message}`; };
// the first CLI of a session that did not start: VS Code offers the command that finds one (Set the sva program…)
let svaSaid = 0;
function offerSva(again = false) {   // again: said once more (a dump too large to read without it), not twice in a row
  if (svaSaid && (!again || Date.now() - svaSaid < 3000)) return;
  svaSaid = Date.now();
  const set = 'Set the sva program…', said = 'WaveLens: no sva program runs here: a large dump (read lazy), an FST, Compare and the runs kept ' +
    'need one. Pick one found on this machine, or its file';
  Promise.resolve(vscode.window.showWarningMessage(said, set)).then(a => { if (a === set) vscode.commands.executeCommand('wavelens.locateSva'); }, () => {});
}

/* ---------------- WaveLens: Set the sva program… — the ones found on this machine, each run once, or a file picked ---------------- */
// a program that answers --help with sva's usage in 5 s -> '' (it runs here), else why not
function svaCheck(bin) {
  return spawnRun(bin, ['--help'], { maxOut: 1 << 16, probe: true, timeout: 5000 })   // a kill is no answer: "no answer in 5 s" (review B-24)
    .then(r => (r.code === 0 && /usage: sva/.test(r.out + r.err) ? '' : r.late ? `no answer in 5 s` : r.code === -1 ? r.err || 'did not run' :
      `not sva (${r.err.split('\n')[0] || 'exit ' + r.code})`));
}
// the sva programs on this machine: the one set, inside the extension, the repository's, on the PATH, cargo's, the workspace's
// builds (make dist-*, cargo build in sva/, any sva of it), C:\Tools\wavelens -> [{path, from, why}] (why '': it runs here)
async function svaCandidates() {
  const win = process.platform === 'win32', exe = win ? 'sva.exe' : 'sva', seen = new Map();
  const add = (p, from) => { if (!p) return; const f = path.resolve(p), k = win ? f.toLowerCase() : f;
    try { if (!seen.has(k) && fs.statSync(f).isFile()) seen.set(k, { path: f, from }); } catch (e) { /* not there */ } };
  const set = vscode.workspace.getConfiguration('wavelens').get('sva');
  if (set && /[\\/]/.test(set)) add(set, 'set now');
  const ext = CTX.extensionPath;
  add(path.join(ext, 'bin', exe), 'inside the extension');
  for (const d of Object.values(OS_DIR)) add(path.join(ext, '..', 'bin', `${d}-x86_64`, d === 'windows' ? 'sva.exe' : 'sva'), 'the repository');
  for (const d of (process.env.PATH || process.env.Path || '').split(path.delimiter)) if (d) add(path.join(d, exe), 'on the PATH');
  add(path.join(os.homedir(), '.cargo', 'bin', exe), 'cargo install');
  const builds = ['bin/windows-x86_64/sva.exe', 'bin/linux-x86_64/sva', `sva/target/release/${exe}`, 'sva/target/x86_64-pc-windows-gnu/release/sva.exe',
    `out/sva-target/release/${exe}`, 'out/sva-target/x86_64-pc-windows-gnu/release/sva.exe'];
  for (const f of vscode.workspace.workspaceFolders || []) for (const b of builds) add(path.join(f.uri.fsPath, b), 'the workspace');
  try { for (const u of await vscode.workspace.findFiles(`**/${exe}`, '**/node_modules/**', 30) || []) add(u.fsPath, 'the workspace'); }
  catch (e) { /* no workspace */ }
  if (win) add('C:\\Tools\\wavelens\\sva.exe', 'C:\\Tools\\wavelens');
  const list = [...seen.values()];
  // a program of an untrusted workspace is not run to ask it (review 2026-11-22 B-77)
  const trusted = vscode.workspace.isTrusted !== false;
  await Promise.all(list.map(async c => { c.why = !trusted && c.from === 'the workspace' ? 'not tried: a file of an untrusted workspace' : await svaCheck(c.path); }));
  return list.sort((a, b) => (a.why ? 1 : 0) - (b.why ? 1 : 0));   // the ones that run first
}
// the setting where it is set: the workspace's when it has one, else the user's
const svaTarget = () => { const i = vscode.workspace.getConfiguration('wavelens').inspect('sva');
  return i && i.workspaceValue !== undefined ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global; };
async function setSva(bin) {
  await vscode.workspace.getConfiguration('wavelens').update('sva', bin || undefined, svaTarget());
  svaSaid = 0;
  log(bin ? `wavelens.sva: ${bin}` : 'wavelens.sva: the default (the bundled one on its host, else sva on the PATH)');
}
// the command: a pick of the ones found (✓ runs here, ⚠ why not), Browse…, the default; a program that does not run asked
// about first; the tabs read whole for want of one offered a read again (lazy now)
async function locateSva() {
  const now = vscode.workspace.getConfiguration('wavelens').get('sva') || '';
  const list = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'WaveLens: looking for sva programs' },
    () => svaCandidates());
  const items = list.map(c => ({ label: `${c.why ? '$(warning)' : '$(check)'} ${c.path}`, description: c.from + (now && path.resolve(now) === c.path ?
    ' · wavelens.sva now' : ''), detail: c.why ? `does not run here: ${c.why}` : 'runs here', c }));
  items.push({ label: '$(folder-opened) Browse…', detail: 'the sva program\'s file (Windows: sva.exe: make dist-windows, or cargo build --release ' +
    '-p sva-cli in sva/ of the repository)', browse: true });
  items.push({ label: '$(discard) The default', detail: `wavelens.sva empty: the one inside the extension on Linux x86_64, else sva on the PATH${now ?
    ' (now: ' + now + ')' : ''}`, clear: true });
  const got = await vscode.window.showQuickPick(items, { title: 'WaveLens: the sva program', matchOnDescription: true, matchOnDetail: true,
    placeHolder: list.length ? `${list.filter(c => !c.why).length} of ${list.length} found run here: large dumps, FST, Compare, the runs kept` :
      'none found on this machine: Browse… for its file' });
  if (!got) return;
  if (got.clear) { await setSva(''); vscode.window.showInformationMessage('WaveLens: wavelens.sva back to the default'); return; }
  let bin = got.c && got.c.path, why = got.c && got.c.why;
  if (got.browse) {
    const u = await vscode.window.showOpenDialog({ canSelectMany: false, title: 'WaveLens: the sva program', openLabel: 'Use this sva',
      filters: process.platform === 'win32' ? { programs: ['exe'], 'every file': ['*'] } : undefined });
    if (!u || !u[0]) return;
    bin = u[0].fsPath; why = await svaCheck(bin);
  }
  const ask = `WaveLens: ${bin} does not run here: ${why}. Set it all the same?`;
  if (why && await vscode.window.showWarningMessage(ask, { modal: true }, 'Set') !== 'Set') return;
  await setSva(bin);
  const whole = [...TABS].filter(t => t.whole), again = 'Read again';
  if (!why && whole.length) {
    const n = whole.length === 1 ? path.basename(whole[0].file) : `${whole.length} dumps`;
    if (await vscode.window.showInformationMessage(`WaveLens: sva set (${bin}). ${n} read whole for want of it: read again, lazy?`, again) === again)
      for (const t of whole) t.post({ type: 'reload' });
  } else vscode.window.showInformationMessage(`WaveLens: sva set: ${bin}`);
}
// the JSON the CLI wrote on stdout: where sva cannot put fd 1 aside (Windows) wellen's "WARN: …" lines stand before it
const cliJson = s => JSON.parse(s.slice(Math.max(0, s.search(/^[{[]/m))));

// The CLI run with what it reads on stdin -> {code, out, err} (code -1: it did not start; big: its output passed maxOut and it
// was killed; late: no end in `timeout` ms, killed). Its stdin guarded: a CLI that exits before node has written (sva runs
// list reads none) is no EPIPE thrown out of the extension. keep(p): the child, to kill with the tab or a newer ask. It
// always settles: an output too large for one string (V8: 512 MB) is `big`, not a throw in 'close' that left the page
// waiting for ever (a 1 GB dump's clock read whole)
function spawnRun(bin, args, { input = '', maxOut = Infinity, keep = p => p, probe = false, timeout = 0 } = {}) {
  return new Promise(ok => {
    let p;
    // a spawn that throws at once (a .cmd without a shell on Windows, a NUL in an argument): did not start, answered (review B-25)
    try { p = keep(cp.spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'] })); } catch (e) { ok({ code: -1, out: '', err: noCli(bin, Object.assign(e, { probe })) }); return; }
    const out = [], err = [];
    let size = 0, big = false, late = false;
    const t = timeout ? setTimeout(() => { late = true; p.kill(); }, timeout) : null;
    p.stdin.on('error', () => { /* it closed its stdin: what it says comes on stdout, stderr and its exit */ });
    p.stdout.on('data', d => { size += d.length; if (size > maxOut) { big = true; p.kill(); } else out.push(d); });
    p.stderr.on('data', d => err.push(d));
    p.on('error', e => { clearTimeout(t); ok({ code: -1, out: '', err: noCli(bin, Object.assign(e, { probe })) }); });   // probe: a check, no offer
    p.on('close', (code, sig) => {
      clearTimeout(t);
      const said = Buffer.concat(err).toString('utf8').trim().replace(/^sva: /, '');
      try {
        ok({ code: code == null ? -1 : code, sig, big, late, out: big ? '' : Buffer.concat(out).toString('utf8'),
          err: late ? `no answer in ${Math.round(timeout / 1000)} s` : said });
      } catch (e) { ok({ code: -1, sig, big: true, late, out: '', err: `the answer is too large to hold (${mb(size)}): ${e.message}` }); }
    });
    p.stdin.end(input);
  });
}

/* ---------------- an FST as VCD text: sva vcd, kept by path, size, time and the program ---------------- */
// A large dump is read as it is needed (wavelens.lazy; auto: an FST of 4 MB, a VCD of 64 MB or more): the tab gets the
// header of its FST (sva vcd --header: every module and signal, no value), then the signals it shows (sva vcd --codes);
// a VCD becomes an FST once (sva fst --no-types, kept as the text is)
const CONV = new Map();   // the conversions running: their output -> Promise
const LAZY_FST = 4 << 20, LAZY_VCD = 64 << 20;
// a VCD the CLI could not make lazy is read whole up to this size; a larger one would load the tab for minutes (a 1 GB text
// fetched and parsed in the webview): an error that names the fix instead (Set the sva program…)
const WHOLE_MAX = 256 << 20;
// a read of some signals (codes): at most this much text (a window or a summary is a few MB; past it, fewer signals at
// once), an answer in this time, this many CLIs of a tab at once (the rest wait their turn)
const CODES_MAX = 48 << 20, CODES_TIMEOUT = +process.env.WAVELENS_CODES_TIMEOUT || 120000, CODES_PROCS = 2;
// an evaluation of assertions over a large dump by the CLI (sva eval): an answer in this time
const SVA_TIMEOUT = +process.env.WAVELENS_SVA_TIMEOUT || 600000;
const mb = n => `${Math.round(n / (1 << 20))} MB`;
function lazyFor(file, size) {
  const set = vscode.workspace.getConfiguration('wavelens').get('lazy') || 'auto';
  if (/\.json$/i.test(file)) return false;   // a piece of waves (x.wavelens.json): read whole
  return set === 'always' || (set !== 'never' && size >= (/\.fst$/i.test(file) ? LAZY_FST : LAZY_VCD));
}
// more value changes in an FST than a tab reads whole (sva vcd --counts; a CLI that cannot: not known)
const FST_CHANGES = 3e6;
function fstLong(file) {
  return new Promise(ok => {
    const p = cp.spawn(svaBin(), ['vcd', file, '--counts'], { stdio: ['ignore', 'pipe', 'ignore'] });
    let n = 0, buf = '', on = false;
    p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1);
      if (l === '$comment wavelens counts') on = true; else if (l === '$end') on = false; else if (on) n += +(l.split(' ').pop()) || 0; } });
    p.on('error', () => ok(false)); p.on('close', code => ok(code === 0 && n > FST_CHANGES));
  });
}
const stamp = st => `${st.size}:${st.mtimeMs}`;   // a file's size and time: the same file, or written since
// the setting wavelens.runsDir as a directory (review 2026-11-18 V-07): ~ and ${userHome} your home, ${workspaceFolder} the dump's
// workspace folder (none: the dump's directory, base), a relative path under base; a Windows path (C:\runs) on a host of
// another system is no absolute path there: said once in the log, taken as relative
const DRIVE_SAID = new Set();
function runsPath(set, base) {
  const home = os.homedir();
  const s = String(set).replace(/^~(?=$|[\\/])/, home).replace(/\$\{userHome\}/g, home).replace(/\$\{workspaceFolder\}/g, base);
  if (process.platform !== 'win32' && /^[A-Za-z]:[\\/]/.test(s) && !DRIVE_SAID.has(s)) {
    DRIVE_SAID.add(s); log(`wavelens.runsDir ${set} is a Windows path: this host (${process.platform}) takes it as relative to ${base}`);
  }
  return path.isAbsolute(s) ? s : path.join(base, s);
}
const vcdOf = file => (/\.fst$/i.test(file) ? convert(file, 'vcd', 'VCD text', (bin, tmp) => ['vcd', file, '--out', tmp]) : Promise.resolve(file));
const fstOf = file => (/\.fst$/i.test(file) ? Promise.resolve(file) :
  convert(file, 'fst', 'FST', (bin, tmp) => ['fst', file, '--no-types', '--quiet', '--out', tmp]));
const headerOf = fst => convert(fst, 'head.vcd', 'its modules and signals', (bin, tmp) => ['vcd', fst, '--header', '--out', tmp]);
// the file sva makes of `file` (ext: vcd, fst, head.vcd), kept by the file's path, size, time and the program
async function convert(file, ext, what, args) {
  const st = await fs.promises.stat(file), bin = svaBin();
  let tag = bin; try { const b = fs.statSync(bin); tag += b.size + ':' + b.mtimeMs; } catch (e) { /* on the PATH */ }
  const dir = path.join(CTX.globalStorageUri.fsPath, 'fst'), key = sha(file);
  const out = path.join(dir, `${key}-${sha(`${st.size}:${st.mtimeMs}:${tag}`)}.${ext}`);
  if (exists(out)) return out;
  if (CONV.has(out)) return CONV.get(out);
  const job = (async () => {
    await fs.promises.mkdir(dir, { recursive: true });
    const tmp = `${out}.${process.pid}.${Date.now()}.part`;
    try {
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `WaveLens: ${path.basename(file)} → ${what}` }, () =>
        new Promise((ok, no) => {
          const p = cp.spawn(bin, args(bin, tmp), { stdio: ['ignore', 'ignore', 'pipe'] });
          let err = ''; p.stderr.on('data', d => { err += d; });
          p.on('error', e => no(new Error(noCli(bin, e))));
          p.on('close', code => (code === 0 ? ok() : no(new Error((err.trim() || `${bin} ${args(bin, tmp)[0]}: exit ${code}`) +
            (/I\/O operation|unexpected end|UnexpectedEof|failed to fill/i.test(err) && /\.fst$/i.test(file) ? ' (is it still being written?)' : '')))));
        }));
      await fs.promises.rename(tmp, out);   // a revision's file is whole or not there (other windows share the directory)
    } catch (e) { await fs.promises.unlink(tmp).catch(() => {}); throw e; }
    await evict(dir);
    return out;
  })().finally(() => CONV.delete(out));
  CONV.set(out, job);
  return job;
}

// the newest 16 conversions kept; one an open tab reads, or younger than ten minutes (another window's), stays
async function evict(dir) {
  const used = new Set([...TABS].flatMap(t => [t.src, t.fst, ...[...t.served.values()].flatMap(x => [x.src, x.fst])])), now = Date.now(), all = [];
  for (const f of await fs.promises.readdir(dir).catch(() => [])) {
    const p = path.join(dir, f);
    try { const st = await fs.promises.stat(p); if (/\.(vcd|fst)$/.test(f) || now - st.mtimeMs > 86400e3) all.push([p, st.mtimeMs]); } catch (e) { /* gone */ }
  }
  all.sort((a, b) => b[1] - a[1]);
  for (const [p, t] of all.slice(16)) if (!used.has(p) && now - t > 600e3) await fs.promises.unlink(p).catch(() => {});
  // the revisions of one file (a dump the simulation writes, read again each pause): the newest three, an older one gone a minute after it
  const by = new Map();   // the source's key and the kind of file
  for (const [p, t] of all) { const m = /^(.*?)-[^-]*(\.[^/\\]*)$/.exec(path.basename(p)), k = m ? m[1] + m[2] : p;
    if (!by.has(k)) by.set(k, []); by.get(k).push([p, t]); }
  for (const l of by.values()) for (const [p, t] of l.slice(3)) if (!used.has(p) && now - t > 60e3) await fs.promises.unlink(p).catch(() => {});
}

/* ---------------- a VCD as an FST beside it: sva fst (tb.vcd -> tb.fst, the FSM states of tb.types.json in it) ---------------- */
// From the explorer's menu of a .vcd, the menu of its tab, or the palette (the active tab's VCD). sva writes the FST whole
// or not at all (an older one stays when it fails); its notes (file:line, five of a kind, then their count) go to the log
// as they come, its last line too; a failure opens the log. opts {quiet}: no messages (the tests) -> {ok, fst, said, notes}
async function toFst(file, opts = {}) {
  if (!file || !/\.vcd$/i.test(file)) {
    if (!opts.quiet) vscode.window.showWarningMessage('WaveLens: an FST is made from a .vcd (the explorer\'s menu of one, or its tab)');
    return { ok: false, notes: [] };
  }
  const bin = svaBin(), fst = file.replace(/\.vcd$/i, '.fst'), notes = [];
  if (!opts.quiet && exists(fst)) {   // an FST made another way (GTKWave, the simulator) is not written over unasked (review 2026-11-22 B-77)
    const yes = 'Write over it', a = await vscode.window.showWarningMessage(`WaveLens: ${path.basename(fst)} is there already`, { modal: true }, yes);
    if (a !== yes) return { ok: false, notes: [] };
  }
  log(`${file} → ${path.basename(fst)}: ${bin} fst`);
  let said = '';
  // its lines of progress (sva: tb.vcd: progress: 40% …) in the log and the notification, not counted as notes; a run
  // stopped leaves its part (tb.fst.<pid>.part): removed here
  const run = (token, bar) => new Promise((ok, no) => {
    const p = cp.spawn(bin, ['fst', file], { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    const lines = d => { err += d; let i; while ((i = err.indexOf('\n')) >= 0) { const l = err.slice(0, i); err = err.slice(i + 1); if (!l) continue;
      log(l); const m = /^sva: .*?: progress: (.*)$/.exec(l); if (!m) notes.push(l); else if (bar) bar.report({ message: m[1] }); } };
    p.stdout.on('data', d => { said += d; });
    p.stderr.on('data', lines);
    if (token) token.onCancellationRequested(() => p.kill());
    p.on('error', e => no(new Error(noCli(bin, e))));
    p.on('close', (code, sig) => { if (err) lines('\n'); said = said.trim(); if (said) log(said);
      if (code !== 0 && p.pid) fs.unlink(`${fst}.${p.pid}.part`, () => {});
      if (code === 0) ok(); else no(new Error(sig ? 'stopped' : notes[notes.length - 1] || `${bin} fst: exit ${code}`)); });
  });
  try {
    if (opts.quiet) await run(null);
    else await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `WaveLens: ${path.basename(file)} → FST`,
      cancellable: true }, (bar, token) => run(token, bar));
  } catch (e) {
    log(`${path.basename(fst)} not written: ${e.message}`);
    if (!opts.quiet) { OUT.show(true); vscode.window.showErrorMessage(`WaveLens: ${e.message.replace(/^sva: /, '')}`); }
    return { ok: false, notes, error: e.message };
  }
  if (!opts.quiet) {
    const what = said.replace(/^.*?\.fst: /, '');
    vscode.window.showInformationMessage(`WaveLens: ${path.basename(fst)} written beside the VCD: ${what}` +
      (notes.length ? ` (${notes.length} note${notes.length === 1 ? '' : 's'} in the log)` : ''), 'Open', 'Show the log').then(a => {
      if (a === 'Open') vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(fst), VIEW);
      else if (a === 'Show the log') OUT.show(true);
    });
  }
  return { ok: true, fst, said, notes };
}

/* ---------------- the workspace's SystemVerilog sources (wavelens.sources) ---------------- */
// The files that declare an enum or a packed struct, and the files that use one of those types (a module's "p::state_t
// state;" with the typedef in a package): their texts for svTables in the tab. Each file's text is kept by its size and
// time (every tab and every read share it: a reload reads only what changed); a file above 8 MB is not read, at most 4000
// files and 64 MB are read (and kept) in all, 32 MB of texts go to a tab; what is left out is said. Calls while one runs
// share it.
const SRC = new Map();   // path -> {size, mtime, text}
const SRC_MAX_FILE = 8 << 20, SRC_MAX_READ = 64 << 20, SRC_MAX_ALL = 32 << 20, SRC_MAX_N = 4000;
const SRC_TYPES = [/\btypedef\s+enum\b[^{;]*\{[^}]*\}\s*(\w+)\s*;/g, /\btypedef\s+struct\s+packed\b[^{;]*\{[^}]*\}\s*(\w+)\s*;/g];
let SRC_JOB = null;
function workspaceSources() {
  if (!SRC_JOB) SRC_JOB = scanSources().finally(() => { SRC_JOB = null; });
  return SRC_JOB;
}
async function scanSources() {
  const globs = vscode.workspace.getConfiguration('wavelens').get('sources') || [];
  const out = { texts: [], files: 0, types: 0, left: 0, why: '' };
  if (!globs.length || !vscode.workspace.workspaceFolders) { SRC.clear(); return out; }
  const paths = new Set(); let many = false;
  for (const g of globs) for (const u of await vscode.workspace.findFiles(g, '**/{node_modules,.git}/**', SRC_MAX_N + 1)) {
    if (paths.size < SRC_MAX_N) paths.add(u.fsPath); else if (!paths.has(u.fsPath)) many = true; }
  const texts = new Map(), big = []; let read = 0, over = 0;
  for (const p of paths) {
    let st; try { st = await fs.promises.stat(p); } catch (e) { continue; }
    if (st.size > SRC_MAX_FILE) { big.push(path.basename(p)); continue; }
    if (read + st.size > SRC_MAX_READ) { over++; continue; }   // before reading it: the bytes in all stay bounded, the cache too
    read += st.size;
    let c = SRC.get(p);
    if (!c || c.size !== st.size || c.mtime !== st.mtimeMs) {
      try { c = { size: st.size, mtime: st.mtimeMs, text: await fs.promises.readFile(p, 'utf8') }; } catch (e) { continue; }
      SRC.set(p, c);
    }
    texts.set(p, c.text);
  }
  for (const p of [...SRC.keys()]) if (!texts.has(p)) SRC.delete(p);   // gone, or out of the globs now
  // the types declared, then every file that declares one or names one (or has an anonymous enum)
  const types = new Set();
  for (const t of texts.values()) for (const re of SRC_TYPES) for (const m of t.matchAll(re)) types.add(m[1]);
  const uses = types.size ? new RegExp(`\\b(?:${[...types].map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`) : null;
  let size = 0, cut = 0;
  for (const t of texts.values()) {
    if (!/\benum\b|\bstruct\s+packed\b/.test(t) && !(uses && uses.test(t))) continue;
    if (size + t.length > SRC_MAX_ALL) { cut++; continue; }
    out.texts.push(t); size += t.length;
  }
  Object.assign(out, { files: paths.size, types: types.size, left: big.length + over + cut + (many ? 1 : 0),
    why: [big.length ? `${big.length} above 8 MB: ${big.slice(0, 3).join(', ')}` : '', over ? `${over} past 64 MB read` : '',
      cut ? `${cut} past 32 MB sent` : '', many ? `more than ${SRC_MAX_N} files: the first ${SRC_MAX_N}` : ''].filter(Boolean).join('; ') });
  return out;
}

// the types file of a dump: its name with .types.json (tb.vcd, tb.fst -> tb.types.json)
const typesFile = f => f.replace(/\.(vcd|fst)$/i, '') + '.types.json';

/* ---------------- a tab: one dump in a webview ---------------- */
const LAST_STATE = 'lastState';   // workspaceState: the path of the state loaded last
const PICKED = 'picked';   // workspaceState: the files the tabs' picks gave (the .sv files of Load assertions…), the ones reread reads
const PICKED_MAX = 500;
const SERVED = 6;   // the reads a tab still reads values of (the page of an earlier one until it is replaced)
const GLOBAL_BAR = 'wavelens.bar';   // globalState: the bar of every tab {bar: the text of wavelens.bar, look: {toolsHidden, toolsFolded}}
class Tab {
  constructor(uri, panel) {
    this.uri = uri; this.file = uri.fsPath; this.panel = panel; this.wait = new Map(); this.rid = 0; this.streams = new Map(); this.procs = new Set();
    this.reads = new Map(); this.codesQ = []; this.codesN = 0;   // the reads of signals (codes): by rid, waiting, running
    this.storeKey = 'store:' + uri.toString(); this.changed = new Map();
    this.asks = 0; this.served = new Map();   // srcOf: its asks numbered, the reads served by their number (SERVED of them)
    // the tab's first page takes the last state when the dump has no view of its own; a page VS Code makes again later (the
    // tab moved to a window of its own: the html of when it opened) does not (source() says it, B-66)
    this.fresh = !Object.keys(this.storeNow()).length;
    const r = roots();
    panel.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.file(r.host), vscode.Uri.file(r.wavelens),
      vscode.Uri.file(path.dirname(this.file)), vscode.Uri.file(path.join(CTX.globalStorageUri.fsPath, 'fst'))] };
    panel.webview.onDidReceiveMessage(m => this.message(m).catch(e => { log(`${path.basename(this.file)}: ${e.stack || e}`);
      if (m && m.id) this.post({ id: m.id, error: e.message }); }));
    panel.onDidDispose(() => this.dispose());
    // the tab used last, for a link that names no dump (the one opened last went, another run's waves: check 2026-11-23 L-10)
    this.used = Date.now(); panel.onDidChangeViewState(() => { if (panel.active) this.used = Date.now(); });
    panel.webview.html = this.html(r);
    this.watch();
    TABS.add(this);
  }
  post(m) { return this.disposed ? Promise.resolve(false) : this.panel.webview.postMessage(m); }   // (a tab closed: nothing)
  html(r) {
    const w = this.panel.webview, nonce = crypto.randomBytes(16).toString('base64'), src = w.cspSource;
    const u = (root, f) => w.asWebviewUri(vscode.Uri.file(path.join(root, f))).toString();
    const name = path.basename(this.file), esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    const json = s => JSON.stringify(s).replace(/</g, '\\u003c');
    const folder = vscode.workspace.getWorkspaceFolder(this.uri), base = folder && folder.uri && folder.uri.fsPath;
    const rel = typeof base === 'string' && path.relative(base, this.file);
    const host = { name, path: this.file, link: rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel.split(path.sep).join('/') : name, store: this.storeNow(), autoReload: !!vscode.workspace.getConfiguration('wavelens').get('autoReload'),
      theme: themeOf(), build: buildOf(), keysLeft: vscode.workspace.getConfiguration('wavelens').get('keysToVSCode') || [],
      lastState: CTX.workspaceState.get(LAST_STATE) || null, openLastState: !!vscode.workspace.getConfiguration('wavelens').get('openLastState'),
      config: cfgNow(), global: CTX.globalState.get(GLOBAL_BAR) || {} };
    const scripts = MEDIA.filter(f => f.endsWith('.js')).map(f => `<script nonce="${nonce}" src="${u(r.wavelens, f)}"></script>`).join('\n');
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${src} blob: data:; style-src ${src} 'unsafe-inline';
  font-src ${src}; script-src 'nonce-${nonce}' 'wasm-unsafe-eval'; worker-src blob:; connect-src ${src} blob: data:;">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(name)}</title>
<link rel="stylesheet" href="${u(r.wavelens, 'wavelens.css')}">
<style>
  body { margin: 0; padding: 8px 10px; background: var(--bg); color: var(--fg); font-family: var(--font-body); }
</style>
</head>
<body>
<script type="application/json" id="wavelens-host">${json(host)}</script>
<script type="application/wavedrom" data-title="${esc(name)}">
{ "signal": [{ "name": "reading…", "wave": "x..." }], "head": { "text": ${json('reading ' + name + '…')} } }
</script>
<script nonce="${nonce}" src="${u(r.host, 'host.js')}"></script>
${scripts}
</body>
</html>`;
  }
  // the dump's store as it is now: the kept keys and this tab's changes not written yet. The page of a webview VS Code made
  // again (the tab moved to a window of its own) has the html of when the tab opened: source() gives it the keys of now
  storeNow() {
    const cur = Object.assign({}, CTX.workspaceState.get(this.storeKey) || {});
    for (const [k, v] of this.changed) if (v == null) delete cur[k]; else cur[k] = v;
    return cur;
  }
  // -> {src, name, lazy, store}: the URI the webview fetches now (an FST: its VCD text, converted when it changed; a large dump:
  // the header of its FST, lazy), the dump's store. The dump of now: a run shown (runs open) is A no more
  async source(ask = ++this.asks) {
    let o;
    try { o = await this.srcOf(this.file, path.basename(this.file), null, ask); } catch (e) { if (!e.superseded) this.report({ error: e.message }); throw e; }
    this.whole = !!o.note;   // read whole for want of the CLI: Set the sva program… offers a read again
    return Object.assign(o, { store: this.storeNow() });
  }
  // the file the tab shows (the dump, or a run kept) served: this.src the text the webview reads (bytes()), this.fst the FST
  // its signals are read from when lazy (codes()), this.fstAt its size and time when its header was read -> {src, name, lazy}
  // A large VCD the CLI cannot make lazy (no sva on this host: Windows without wavelens.sva; one that fails on it): read whole,
  // as before the lazy reading, the reason in the log and on the page (note) -> the waves shown, never an empty tab
  // The asks are numbered: one that ends after a later one was made changes nothing (the page shows the later ask's answer), and
  // each answer's number (serial) is what the page's reads of its values name: the file it shows, not the one served last (B-69)
  // ask: its number, taken when its message came (the order the page asked in, not the order the answers' reads got here)
  async srcOf(file, name, shown, ask) {
    const size = (await fs.promises.stat(file)).size;
    let lazy = lazyFor(file, size), fst = null, at = null, f = null, note = '';
    // a small FST of a long run is a large VCD text (105 kB of FST, 215 MB of it: review 2026-11-22 B-72): by its value changes
    if (!lazy && /\.fst$/i.test(file) && (vscode.workspace.getConfiguration('wavelens').get('lazy') || 'auto') === 'auto' && await fstLong(file)) lazy = true;
    if (lazy) {
      try {
        fst = await fstOf(file);
        at = stamp(await fs.promises.stat(fst));   // before the header: a file written meanwhile is "changed"
        f = await headerOf(fst);
      } catch (e) {
        if (/\.fst$/i.test(file)) throw e;   // an FST is read through the CLI only
        if (size > WHOLE_MAX) {
          offerSva(true);
          const cli = /no sva CLI|cannot run on this host|ENOENT/.test(e.message);   // (another reason — a broken VCD, a full disk — is not "no sva")
          throw new Error(`${name} is ${mb(size)}: too large to read whole (over ${mb(WHOLE_MAX)})` +
            `${cli ? ' and no sva to read it lazy' : ' and sva could not make it lazy'}: ${e.message.replace(/^sva: /, '')}`);
        }
        lazy = false; fst = null; at = null;
        note = `${name}: read whole (not lazy): ${e.message.replace(/^sva: /, '')}`;   // its fix: Set the sva program… (the tab's ⋯)
        log(note);
      }
    }
    if (!f) f = await vcdOf(file);
    if (ask !== this.asks) throw Object.assign(new Error(`${name}: another dump or run was asked meanwhile`), { superseded: true });
    this.fst = fst; this.fstAt = at; this.src = f; this.shown = shown;
    this.served.set(ask, { fst, at, src: f, name, whole: !!note });
    while (this.served.size > SERVED) this.served.delete(this.served.keys().next().value);
    if (lazy) log(`${name}: large: its modules and signals first, the values of the ones shown as they are needed`);
    return Object.assign({ src: this.panel.webview.asWebviewUri(vscode.Uri.file(f)).toString(), name, lazy, serial: ask }, note ? { note } : {});
  }
  // the read a page's values are asked of: its serial's (none: an older page's, the one served last) -> {fst, at, src} | {error}
  servedOf(serial) {
    if (serial == null) return { fst: this.fst, at: this.fstAt, src: this.src };
    return this.served.get(serial) || { error: 'the waves shown were read before the ones served now: ⟳ (R) reads them again' };
  }
  // the bytes of what source() named, for a webview that could not fetch its URI (a tab moved to a window of its own over a
  // remote connection: its resource loads answer 404) -> {data: Uint8Array}
  async bytes(serial) {
    const sv = this.servedOf(serial);
    if (sv.error) return { error: sv.error };
    if (!sv.src) return { error: 'no dump read yet' };
    const b = await fs.promises.readFile(sv.src);
    return { data: new Uint8Array(b.buffer, b.byteOffset, b.length) };
  }
  proc(p) { this.procs.add(p); p.on('close', () => this.procs.delete(p)); p.on('error', () => this.procs.delete(p)); return p; }   // killed with the tab
  // the VCD text of some signals of the large dump (their id codes in its header): sva vcd --codes of its FST -> {text}; the
  // FST another since its header was read (the user's .fst written over by a new run): an error, never another file's
  // signals under these codes (bughunt B-17); the page says it once, ⟳ (R) reads the dump again
  // win {from, to, lod, keep} (ps; any of them): a window of them, reduced where they change more than keep times (sva vcd
  // --codes --from --to --lod --keep); rid: the page's number of this read (codes-stop). At most CODES_PROCS at once, the
  // rest in turn; every read answered: its text, or why not (too large, too late, stopped, an older sva)
  async codes(list, win, rid, serial) {
    const bin = svaBin(), sv = this.servedOf(serial), fst = sv.fst;
    if (sv.error) return { error: sv.error };
    if (!fst) return { error: 'this dump is read whole' };
    // registered before the first await: a codes-stop that comes meanwhile finds it, and it never starts (review 2026-11-18 V-05)
    const job = { rid, stopped: false, p: null, started: false };
    if (rid != null) this.reads.set(rid, job);
    const r = await (async () => {
      const now = await fs.promises.stat(fst).then(stamp, () => 'gone');
      if (job.stopped) return { stopped: true };
      if (now !== sv.at) return { error: `${path.basename(this.file)} changed on the disk since it was read: ⟳ (R) reads it again` };
      const args = ['vcd', fst, '--codes', '-'];
      for (const [k, flag] of [['from', '--from'], ['to', '--to'], ['lod', '--lod'], ['keep', '--keep']]) {
        const v = win && win[k];
        if (v == null) continue;
        if (typeof v !== 'number' || !isFinite(v) || v < 0 || v > 2 ** 53 || Math.floor(v) !== v) return { error: `codes: ${k} ${v} is no time or count` };
        args.push(flag, String(v));
      }
      return new Promise(ok => {
        job.ok = ok;
        // started: its slot given back even when the spawn threw at once (no child kept; review 2026-11-18 V-02)
        job.go = () => { job.started = true; spawnRun(bin, args, { input: list.map(String).join('\n'), maxOut: CODES_MAX, timeout: CODES_TIMEOUT,
          keep: p => { job.p = p; return this.proc(p); } }).then(ok); };
        this.codesQ.push(job);
        this.codesNext();
      });
    })();
    if (job.started) { this.codesN--; this.codesNext(); }
    if (rid != null && this.reads.get(rid) === job) this.reads.delete(rid);
    if (r.error && !job.started) return { error: r.error };
    if (job.stopped || r.stopped) return { error: 'stopped' };
    if (r.big) return { error: `more than ${mb(CODES_MAX)} of changes at once: fewer signals, or a shorter window` };
    if (r.code === 0) return { text: r.out };
    if (/unknown option --(lod|keep)/.test(r.err)) {
      offerSva(true);
      return { error: `${bin} is older than the extension (no --lod): WaveLens: Set the sva program…` };
    }
    return { error: r.err || `${bin} vcd --codes: exit ${r.code}` };
  }
  // Assertions over the whole dump by the CLI (a large dump read by the window: a clock too busy to read whole in the page):
  // sva eval on its FST, the page's files written to a directory of their own (each under its name: the errors say it),
  // the names resolved as the page does (--resolve scope, its prefixes) -> {text: the results JSON} | {error}. passes false:
  // the failures listed alone (--no-pass), max: --max-attempts, from / to (ps): a window; stopped as a read (codes-stop rid)
  async svaEval(m) {
    const bin = svaBin(), sv = this.servedOf(m.serial), fst = sv.fst;
    if (sv.error) return { error: sv.error };
    if (!fst) return { error: 'this dump is read whole' };
    // registered before the first await (V-05); an evaluation, in its slot (codesNext: the reads go first, V-06)
    const job = { rid: m.rid, stopped: false, p: null, started: false, eval: true };
    if (m.rid != null) this.reads.set(m.rid, job);
    try { return await this.svaEvalJob(m, bin, fst, sv.at, job); } finally { if (m.rid != null && this.reads.get(m.rid) === job) this.reads.delete(m.rid); }
  }
  async svaEvalJob(m, bin, fst, at, job) {
    const now = await fs.promises.stat(fst).then(stamp, () => 'gone');
    if (job.stopped) return { error: 'stopped' };
    if (now !== at) return { error: `${path.basename(this.file)} changed on the disk since it was read: ⟳ (R) reads it again` };
    const files = (Array.isArray(m.files) ? m.files : []).filter(f => f && typeof f.name === 'string' && typeof f.source === 'string');
    if (!files.length) return { error: 'no SystemVerilog file to evaluate' };
    const n = (k, v) => (v == null ? null : typeof v !== 'number' || !isFinite(v) || v < 0 || v > 2 ** 53 || Math.floor(v) !== v ?
      `sva: ${k} ${v} is no time or count` : '');
    for (const k of ['max', 'from', 'to']) { const bad = n(k, m[k]); if (bad) return { error: bad }; }
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wavelens-sva-')), out = path.join(dir, 'results.json');
    const args = ['eval', '--waves', fst, '--resolve', 'scope', '--cycle-runs', '--no-lane', '--out', out];
    if (m.scope) args.push('--scope', String(m.scope));
    if (Array.isArray(m.ignore) && m.ignore.length) args.push('--ignore-prefix', m.ignore.map(String).join(','));
    for (const a of Array.isArray(m.asserts) ? m.asserts : []) args.push('--assert', String(a));
    if (m.passes === false) args.push('--no-pass');
    if (m.max != null) args.push('--max-attempts', String(m.max));
    if (m.from != null) args.push('--from', `${m.from}ps`);
    if (m.to != null) args.push('--to', `${m.to}ps`);
    try {
      for (const [i, f] of files.entries()) {
        const p = path.join(dir, String(i), path.basename(f.name.replace(/\\/g, '/')) || 'assertions.sv');
        await fs.promises.mkdir(path.dirname(p), { recursive: true });
        await fs.promises.writeFile(p, f.source);
        args.push('--sva', p);
      }
      if (job.stopped) return { error: 'stopped' };
      // in turn with the reads of signals: at most CODES_PROCS CLIs of a tab at once (an evaluation of a large dump: 0.5 GB),
      // the evaluations in one slot fewer (codesNext)
      const r = await new Promise(ok => { job.ok = ok;
        job.go = () => { job.started = true; spawnRun(bin, args, { timeout: SVA_TIMEOUT, keep: p => { job.p = p; return this.proc(p); } }).then(ok); };
        this.codesQ.push(job); this.codesNext(); });
      if (job.started) { this.codesN--; this.evalN--; this.codesNext(); }
      if (job.stopped || r.stopped) return { error: 'stopped' };
      if (r.code === 0 || r.code === 1) return { text: await fs.promises.readFile(out, 'utf8') };
      // 2 with its results written (a window with no clock edge, one assertion of several on a signal the dump lacks): those
      // results, each assertion's own state in them; an error only without a file
      if (r.code === 2) {
        const t = await fs.promises.readFile(out, 'utf8').catch(() => null);
        try { if (t && JSON.parse(t)) return { text: t }; } catch (e) { /* not a results file: the error below */ }
      }
      if (/unknown option --(no-pass|cycle-runs|max-attempts)/.test(r.err)) {
        offerSva(true);
        return { error: `${bin} is older than the extension (no --cycle-runs): WaveLens: Set the sva program…` };
      }
      return { error: r.err.split('\n').filter(l => !/^sva: \d+ assertions over/.test(l)).join('; ') || `${bin} eval: exit ${r.code}` };
    } finally {
      fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
  // the next CLIs of the queue, CODES_PROCS at once: a read of the waves before an evaluation that waits, and the evaluations
  // in CODES_PROCS - 1 slots, so a whole-dump evaluation never holds back every read of the waves (review 2026-11-18 V-06)
  codesNext() {
    if (this.disposed) return;
    while (this.codesN < CODES_PROCS && this.codesQ.length) {
      let i = this.codesQ.findIndex(j => !j.eval);
      if (i < 0) { if ((this.evalN || 0) >= Math.max(1, CODES_PROCS - 1)) return; i = 0; }
      const job = this.codesQ.splice(i, 1)[0];
      this.codesN++; if (job.eval) this.evalN = (this.evalN || 0) + 1;
      job.go();
    }
  }
  // a read the page no longer wants: out of the queue, or its CLI killed; answered 'stopped'
  codesStop(rid) {
    const job = this.reads.get(rid);
    if (!job) return;
    job.stopped = true;
    const i = this.codesQ.indexOf(job);
    if (i >= 0) { this.codesQ.splice(i, 1); job.ok({ stopped: true }); } else if (job.p) job.p.kill();
  }
  async message(m) {
    // vscode/protocol.js: a message that is none of the page's (its type unknown, a key it needs not there) is said in the
    // log and, asked with an id, answered with the error; nothing below sees it
    const bad = PROTO.check(m);
    if (bad) { log(`${path.basename(this.file)}: ${bad}`); if (m && typeof m === 'object' && m.id) this.post({ id: m.id, error: bad }); return; }
    const reply = o => this.post(Object.assign({ id: m.id }, o));
    switch (m.type) {
      case 'source': return reply(Object.assign(await this.source(), { fresh: this.fresh, lastState: CTX.workspaceState.get(LAST_STATE) || null }));
      case 'bytes': return reply(await this.bytes(m.serial));
      case 'codes': return reply(await this.codes(Array.isArray(m.codes) ? m.codes : [],
        { from: m.from, to: m.to, lod: m.lod, keep: m.keep }, m.rid, m.serial));
      case 'codes-stop': this.codesStop(m.rid); return;
      case 'sva': return reply(await this.svaEval(m));
      case 'store': {   // a localStorage key of this dump (null: removed), kept in the workspace: the keys changed, not a snapshot
        if (typeof m.key !== 'string') return;
        this.changed.set(m.key, m.value == null ? null : String(m.value));
        clearTimeout(this.storeT); this.storeT = setTimeout(() => this.flush(), 300);
        return;
      }
      case 'gstore': {   // the bar of every tab (its arrangement, the tools shown and folded): kept for VS Code, posted to the other tabs
        if (m.key !== 'bar' && m.key !== 'look') return;
        const g = Object.assign({}, CTX.globalState.get(GLOBAL_BAR) || {}), v = m.value == null ? null : String(m.value);
        if (m.key === 'bar') { if (v == null) delete g.bar; else g.bar = v; }
        else { let o = null; try { o = v == null ? null : JSON.parse(v); } catch (e) { o = null; }
          if (o && typeof o === 'object') g.look = o; else delete g.look; }
        await CTX.globalState.update(GLOBAL_BAR, g);
        for (const t of TABS) if (t !== this) t.post({ type: 'gstore', key: m.key, value: v });
        return;
      }
      case 'save': return reply(await this.save(String(m.name || 'wavelens.out'), Buffer.from(String(m.b64 || ''), 'base64')));
      case 'pick': return reply(await this.pick(String(m.accept || ''), !!m.multiple, !!m.state));
      case 'state-kept': return this.stateKept();
      case 'forget': return forgetLast();
      case 'state-read': return reply(await this.stateRead());
      case 'reread': return reply(await this.reread(String(m.path || '')));
      case 'compare': return reply(await this.compare(Array.isArray(m.signals) ? m.signals.map(String) : [], +m.from, +m.to,
        typeof m.path === 'string' && m.path ? m.path : null, m.of, !!m.pick));
      case 'runs':
        if (m.op === 'open') m.ask = ++this.asks;   // the ask's number where the message came: the page keeps the later ask
        return reply(await this.runs(m));
      case 'open': {   // a piece of waves Load… picked: in a tab of its own (the path is the host's dialog's, a .json only)
        const p = String(m.path || '');
        if (!/\.json$/i.test(p) || !fs.existsSync(p)) return reply({ error: `not a piece of waves: ${p}` });
        await vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(p), VIEW); return reply({ ok: true });
      }
      case 'sources': return reply(await this.sources());
      case 'config': return reply({ config: cfgNow() });   // the tab loaded: the configuration now (one saved since its HTML was made)
      case 'clip': await vscode.env.clipboard.writeText(String(m.text ?? '')); return reply({ ok: true });
      case 'theme': chooseTheme(); return;   // the bar's ◐: the list of themes, as the command
      case 'result': { const w = this.wait.get(m.rid); if (w) { this.wait.delete(m.rid); w(m.results); } return; }
      case 'ready': case 'loaded':
        this.info = { shown: m.shown, total: m.total, title: m.title };
        if (m.type === 'ready') { this.ready = true; this.fresh = false; liveTo(this); }
        if (m.type === 'loaded') this.report(m);
        EVENTS.fire(Object.assign({}, m, { tab: this }));
        return;
      case 'dumperror': this.report(m); EVENTS.fire(Object.assign({}, m, { tab: this })); return;
      case 'log': log(`${path.basename(this.file)}: ${m.text}`); return;
      case 'configerror':   // your configuration broke the viewer: the tab went back to the defaults
        log(`${path.basename(this.file)}: the configuration: ${m.text}`);
        vscode.window.showErrorMessage(`WaveLens: the configuration does not work in the viewer (${m.text}): the defaults are applied; ` +
          'WaveLens: Open the configuration to mend it, or Reset it', 'Open', 'Reset')
          .then(a => (a === 'Open' ? cfgOpen() : a === 'Reset' ? cfgReset() : null));
        return;
      case 'page': for (const x of this.streams.values()) x.close(); this.streams.clear(); this.stopAll(); return;   // a page (again): its own streams, reads
      case 'es-open': { const old = this.streams.get(m.sid); if (old) old.close(); return this.esOpen(m.sid, String(m.url)); }
      case 'es-close': { const s = this.streams.get(m.sid); this.streams.delete(m.sid); if (s) s.close(); return; }
      case 'http': return reply(await relay(this, String(m.url), m.body == null ? '' : String(m.body)));
    }
  }
  /* A read of the dump -> the output channel (its parameters, then each note as "path:line: level: text", a link there) and
     the Problems panel (a note on its line: a click opens the dump there). The notes of a text that is not the dump's own (an
     FST's VCD text, the header made of a large dump read lazy: bughunt B-23) are about that text: on the dump's first line, the
     line of that text with them. One it could not read: also a message with the way to the line. */
  report(m) {
    const fst = !!this.src && path.resolve(this.src) !== path.resolve(this.file), text = fst ? this.src : this.file, name = path.basename(this.file);
    if (this.shown) {   // a run kept read as the waves (A): said in the log; the Problems panel stays the dump's
      log(`${this.shown.name} (${path.basename(this.shown.file)}) shown in ${name}'s tab` +
        (m.info ? `: ${dumpInfo(m.info, m.shown)}` : m.error ? `: ${m.error}` : ''));
      return;
    }
    const notes = (m.log || []).concat(m.error ? [{ level: 'error', text: m.error, line: m.line }] : []);
    if (m.info) this.timescale = m.info.timescale || null;   // a log's time with no unit is in these units (L-05)
    if (m.info) log(`${name}: ${dumpInfo(m.info, m.shown)}`);
    else if (m.error) log(`${name}: not read`);
    for (const x of notes) OUT.appendLine(`  ${text}${x.line ? ':' + x.line : ''}: ${x.level}: ${x.text}`);
    const SEV = { error: vscode.DiagnosticSeverity.Error, warning: vscode.DiagnosticSeverity.Warning, info: vscode.DiagnosticSeverity.Information };
    DIAG.set(this.uri, notes.map(x => {
      const at = x.line && !fst ? x.line - 1 : 0, d = new vscode.Diagnostic(new vscode.Range(at, 0, at, 4096),
        x.text + (fst && x.line ? ` (line ${x.line} of the VCD text read)` : ''), SEV[x.level] ?? vscode.DiagnosticSeverity.Warning);
      d.source = 'WaveLens';
      if (fst && x.line) d.relatedInformation = [new vscode.DiagnosticRelatedInformation(
        new vscode.Location(vscode.Uri.file(this.src), new vscode.Position(x.line - 1, 0)), 'the line in the VCD text read')];
      return d;
    }));
    if (!m.error) { this.lastErr = null; return; }
    if (m.error === this.lastErr) return;   // the same error again (autoReload of a dump written broken again): the log and Problems say it
    this.lastErr = m.error;
    const go = m.line ? 'Open at the line' : null;
    vscode.window.showErrorMessage(`WaveLens: ${name}: ${m.error}`, ...[go, 'Show the log'].filter(Boolean)).then(c => {
      if (c === 'Show the log') OUT.show(true);
      else if (c === go) vscode.window.showTextDocument(vscode.Uri.file(text), { selection: new vscode.Range(m.line - 1, 0, m.line - 1, 0) });
    });
  }
  flush() {   // the keys this tab changed onto what is kept now (another window of the workspace may have written others)
    clearTimeout(this.storeT); this.storeT = null;
    if (!this.changed.size) return;
    const cur = Object.assign({}, CTX.workspaceState.get(this.storeKey) || {});
    for (const [k, v] of this.changed) if (v == null) delete cur[k]; else cur[k] = v;
    this.changed.clear();
    Promise.resolve(CTX.workspaceState.update(this.storeKey, cur)).catch(e => log(`the store of ${this.file}: ${e.message}`));
  }
  async save(name, data) {
    const to = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(path.join(path.dirname(this.file), path.basename(name))),
      saveLabel: 'Save', title: `WaveLens: save ${name} on ${vscode.env.remoteName ? 'the host' : 'this machine'}` });
    if (!to) return { cancel: true };
    await vscode.workspace.fs.writeFile(to, data);
    return { path: to.fsPath };
  }
  // the last state of this workspace, whichever dump it was loaded on: Load… opens there, Reload (r) reads it, a new dump takes it
  stateUri() {
    const p = CTX.workspaceState.get(LAST_STATE);
    for (const x of p ? [p, path.dirname(p)] : []) if (fs.existsSync(x)) return vscode.Uri.file(x);
    return vscode.Uri.file(path.dirname(this.file));
  }
  async stateKept() {   // the file picked is loaded
    if (!this.picked) return;
    await CTX.workspaceState.update(LAST_STATE, this.picked);
    for (const tab of TABS) tab.post({ type: 'laststate', path: this.picked });
  }
  async stateRead() {
    const p = CTX.workspaceState.get(LAST_STATE);
    if (!p) return { error: 'no state loaded yet' };
    try { const st = await fs.promises.stat(p);
      return { name: path.basename(p), mtime: st.mtimeMs, b64: (await fs.promises.readFile(p)).toString('base64') }; }
    catch (e) { return { error: e.message }; }
  }
  // ⟳ of an assertion file (and ⟳ of the bar): a file a pick of this workspace gave, read again (no other path: the page asks
  // by a path it was given)
  async reread(p) {
    if (!(CTX.workspaceState.get(PICKED) || []).includes(p)) return { error: `${path.basename(p)}: not a file picked here: pick it again` };
    try { const st = await fs.promises.stat(p);
      return { name: path.basename(p), mtime: st.mtimeMs, b64: (await fs.promises.readFile(p)).toString('base64') }; }
    catch (e) { return { error: e.message }; }
  }
  async pick(accept, multiple, state = false) {
    const exts = [...new Set(accept.split(',').map(s => s.trim()).filter(s => s.startsWith('.')).map(s => s.slice(1)))];
    if (exts.includes('vcd')) exts.push('fst');
    const got = await vscode.window.showOpenDialog({ defaultUri: state ? this.stateUri() : vscode.Uri.file(path.dirname(this.file)), canSelectMany: multiple,
      filters: exts.length ? { [exts.join(', ')]: [...new Set(exts)], 'every file': ['*'] } : undefined });
    if (!got || !got.length) return { files: [] };
    if (state) this.picked = got[0].fsPath;
    if (exts.includes('fst') && /\.fst\b/.test(accept)) {   // Open… a dump: a tab of its own
      for (const u of got) await vscode.commands.executeCommand('vscode.openWith', u, VIEW);
      return { files: [] };
    }
    const files = [];
    for (const u of got) {
      const f = await vcdOf(u.fsPath), st = await fs.promises.stat(u.fsPath);
      files.push({ name: path.basename(u.fsPath), path: u.fsPath, mtime: st.mtimeMs, b64: (await fs.promises.readFile(f)).toString('base64') });
    }
    if (!state) {   // the page reads them again by their paths (reread), this tab and the next one of the dump
      const was = (CTX.workspaceState.get(PICKED) || []).filter(x => !files.some(f => f.path === x));
      await CTX.workspaceState.update(PICKED, was.concat(files.map(f => f.path)).slice(-PICKED_MAX));
    }
    return { files };
  }
  // Compare…: a second dump picked on the host, sva diff of this one and it over the tab's signals and window (neither read
  // here: the CLI streams both) -> {result}: the WaveJSON extension "compare" the viewer takes (compareResult), as the
  // build makes it of a config's "compare" (tools/svabuild.py compare)
  // Compare…: A the waves the page shows (of: a run kept, 0 or none the dump), B a file picked — or path, the one picked
  // before (the page compares it again with a new A)
  // pick: the dialog only -> {path, name} (Compare… picks B; the page's Compare then compares it over the window in sight)
  async compare(signals, from, to, path0, of, pick = false) {
    const pickB = async () => {   // the dialog: before A is looked for (a pick needs none; review 2026-11-18 V-07)
      const got = await vscode.window.showOpenDialog({ defaultUri: vscode.Uri.file(path.dirname(this.file)), canSelectMany: false,
        title: `Compare ${this.shown ? this.shown.name : path.basename(this.file)} with`, filters: { 'vcd, fst': ['vcd', 'fst'], 'every file': ['*'] } });
      return got && got.length ? got[0].fsPath : null;
    };
    let b = path0;
    if (!b && pick) { b = await pickB(); return b ? { path: b, name: path.basename(b) } : {}; }
    const rec = await this.recordOf(of);
    let a = rec && rec.file;
    if (!a) return { error: `compare: no run #${of}` };
    // a slice as A is read at its place in the file (a whole one, from 0): B's time is A's plus the slice's start (runs.rs prep)
    const sl = rec.run && rec.run.slice, off = sl ? Math.round(+sl.from || 0) : 0;
    if (!b) { b = await pickB(); if (!b) return {}; }
    // a large VCD read lazy has its FST made already (the tab reads it): that is A, read by the window, not the text scanned up to
    // it; a large VCD as B made an FST once too (kept, as the tab's are) — review 2026-11-18 V-04
    if (!rec.run && !this.shown && this.fst && this.fstAt && a === this.file && /\.vcd$/i.test(a)) {
      const now = await fs.promises.stat(this.fst).then(stamp, () => 'gone');
      if (now === this.fstAt) a = this.fst;
    }
    if (/\.vcd$/i.test(b)) {
      const size = await fs.promises.stat(b).then(st => st.size, () => 0);
      if (size >= LAZY_VCD) b = await fstOf(b).catch(e => { log(`${path.basename(b)}: compared as VCD text (${e.message})`); return b; });
    }
    const bin = svaBin();
    // sva diff --page: the compare as the tab takes it, the run's values of the signals that differ in it (at most 32 MiB:
    // else cutError says why), the same shape as a config's "compare" (tools/svabuild.py)
    const args = ['diff', a, b, '--page', '--quiet', '--signals-from', '-'];
    if (isFinite(from)) args.push('--from', `${Math.round(from)}ps`);
    if (isFinite(to)) args.push('--to', `${Math.round(to)}ps`);
    if (off) args.push('--offset', `${off}ps`);
    log(`${path.basename(this.file)}: compare ${path.basename(a)} with ${b}${off ? ` (B +${off / 1000} ns: a slice at its place)` : ''}`);
    // one at a time, as the runs' compares: a newer Compare (each pan) or runs cancel (✕, no B) stops the one before (V-03)
    const own = this.ownRun(), x = await spawnRun(bin, args, { input: signals.join('\n') + '\n', keep: p => this.proc(own(p)) });
    const r = x.code === 0 || x.code === 1 ? { text: x.out } : { error: x.sig ? 'stopped' : x.err || `${bin} diff: exit ${x.code}` };
    if (r.error) { log(`${path.basename(this.file)}: compare: ${r.error}`); return { error: `compare: ${r.error}` }; }
    let d;
    try { d = cliJson(r.text); } catch (e) { return { error: `compare: sva diff wrote no JSON (${e.message})` }; }
    if (d.cutError) log(`${path.basename(this.file)}: the values of ${path.basename(b)} are not in the tab: ${d.cutError}`);
    d.src = { path: path0 || b };   // what the page compares again when A moves (the file picked, not an FST made of it)
    return { result: d };
  }
  // the file of the waves the page names (of: a run kept, its FST; 0, none: the dump) -> its path, or null (no such run).
  // The page owns A: the extension's shown follows it for the log and the list only
  async fileOf(of) {
    const r = await this.recordOf(of);
    return r && r.file;
  }
  // the same with the run's record: {file, run} (run.slice when a slice; run null: the dump), or null (no such run)
  async recordOf(of) {
    const id = parseInt(of, 10);
    if (!(id > 0)) return { file: this.file, run: null };
    // the run shown (A): its own file, whichever directory the runs are in now (it moved under the tab: review 2026-11-18 V-01)
    if (this.shown && this.shown.id === id && this.shown.file) return { file: this.shown.file, run: this.shown.run || null };
    const dir = this.runsDir(), r = await this.sva(['runs', 'list', '--dir', dir, '--json']);
    let l = null; try { l = cliJson(r.out); } catch (e) { /* none */ }
    const run = l && (l.runs || []).find(x => x.id === id);
    return run ? { file: path.join(dir, run.file), run } : null;
  }
  // the runs kept of this dump (the Runs panel): sva runs over .wavelens-runs beside it (wavelens.runsDir: another directory).
  // list -> {dir, runs, others, now: the dump's {name, mtime, bytes}, shown: the run shown (0: the dump)}; keep {name, tags,
  // comment} -> {run} (the dump as it is on the disk, an FST in the directory); set {run, …}; rm {run} (asked first) ->
  // {removed | cancelled}; open {run} -> {src, name, lazy}: a run's FST served as the tab's waves (A; 0: the dump of now);
  // diff {signals, from, to, case, against} -> sva runs diff's JSON (each run against A); compare {run, signals, from, to, case,
  // against} -> {result}: A (against: a run's id, 0 the dump; none: the waves shown) with B (run; 0: the dump) over that window
  // only, B's values of the signals that differ there (sva runs diff --page). keep {cases}: the page's spans with a label,
  // the run's test cases (none sent: the marks beside the dump, sva runs keep); case: the window's name, a run's case of that
  // name compared, wherever it is in the run (B offset to it, the shorter length). dir {keep} -> {dir, dirOf}: the panel's ★ —
  // the directory of now written to the setting wavelens.runsDir (the workspace's settings when the dump is in a workspace
  // folder: relative to it when inside; else the user's, absolute), keep false: the setting in effect cleared
  // the settings of this dump's place: a workspace folder's own value of wavelens.runsDir too (several folders)
  runsCfg() { return vscode.workspace.getConfiguration('wavelens', vscode.Uri.file(this.file)); }
  runsDir() {
    const set = String(this.runsCfg().get('runsDir') || '');
    if (!set) return path.join(path.dirname(this.file), '.wavelens-runs');
    const ws = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(this.file));
    return runsPath(set, ws ? ws.uri.fsPath : path.dirname(this.file));
  }
  // where the runs' directory comes from: the setting wavelens.runsDir (set: its text; scope: the settings that have it in
  // effect — folder, a workspace folder's; workspace; user), or none (set '': .wavelens-runs beside the dump)
  runsDirOf() {
    const c = this.runsCfg(), set = String(c.get('runsDir') || ''), i = (c.inspect && c.inspect('runsDir')) || {};
    return { set, scope: !set ? '' : i.workspaceFolderValue !== undefined ? 'folder' : i.workspaceValue !== undefined ? 'workspace' : 'user' };
  }
  // a compare (or Δ all) asked while another runs: the older one's processes killed, its answer "stopped" — the runs' compares
  // and a file's Compare alike; runs cancel stops it (✕, no B)
  ownRun() {
    if (this.runsBusy) this.runsBusy.forEach(p => p.kill());
    const set = this.runsBusy = new Set();
    return p => { set.add(p); p.on('close', () => set.delete(p)); return p; };
  }
  // a window [from, to] of a dump as an FST of its own at out, its times from 0 (the runs' cut)
  cutOf(src, [from, to], out) { return this.sva(['fst', src, '--from', from, '--to', to, '--zero', '--out', out, '--quiet']); }
  sva(args, input, keep = p => p) { return spawnRun(svaBin(), args, { input: input || '', keep: p => this.proc(keep(p)) }); }
  async runs(m) {
    const dir = this.runsDir(), name = path.basename(this.file), json = r => { try { return cliJson(r.out); } catch (e) { return null; } };
    const fail = (r, what) => ({ error: r.err || `sva runs ${what}: exit ${r.code}` });
    const said = b => [...(typeof b.name === 'string' && b.name.trim() ? ['--name', b.name.trim()] : []),
      ...(Array.isArray(b.tags) ? ['--tags', b.tags.map(String).join(',')] : []), ...(typeof b.comment === 'string' ? ['--comment', b.comment] : [])];
    // a window of the page (ps): from before to -> ['Nps', 'Nps'], else null
    const win = x => (isFinite(x.from) && isFinite(x.to) && Math.round(x.from) >= 0 && Math.round(x.to) > Math.round(x.from) ?
      [`${Math.round(x.from)}ps`, `${Math.round(x.to)}ps`] : null);
    const id = String(parseInt(m.run, 10)), nowOr = x => (x === 'now' || !(parseInt(x, 10) > 0) ? 'now' : String(parseInt(x, 10)));
    // A: the run asked (against), else the one shown
    const against = () => (m.against != null ? nowOr(m.against) : 'now');   // the page sends its A (a shell's ask: the dump)
    this.watchRuns(dir);
    const own = () => this.ownRun();
    // the runs' numbers the page sends are of the directory it listed (dir): another now (a ★ in another tab, the setting
    // edited) — refused, the list read again, never another run of the same number (review 2026-11-18 V-01)
    if (['open', 'set', 'rm', 'diff', 'compare'].includes(m.op) && typeof m.dir === 'string' && m.dir && path.resolve(m.dir) !== path.resolve(dir)) {
      this.post({ type: 'runs-changed' });
      return { error: `the runs' directory moved (${m.dir} → ${dir}): the list read again` };
    }
    // A a run shown of the directory of before: its number is another run's here
    const aGone = () => !!this.shown && against() === String(this.shown.id) && !!this.shown.dir && path.resolve(this.shown.dir) !== path.resolve(dir);
    if ((m.op === 'diff' || m.op === 'compare') && aGone()) {
      return { error: `A ${this.shown.name} is a run of ${this.shown.dir}; the runs' directory is now ${dir}: ]w to now, or show a run of it` };
    }
    switch (m.op) {
      case 'list': {   // this dump's runs (by its file name), the ones of other dumps counted
        const r = await this.sva(['runs', 'list', this.file, '--dir', dir, '--json']), d = json(r);
        let st = null; try { st = await fs.promises.stat(this.file); } catch (e) { /* gone meanwhile */ }
        const now = { name, mtime: st ? st.mtimeMs : null, bytes: st ? st.size : null };
        return r.code === 0 && d ? { dir, dirOf: this.runsDirOf(), runs: d.runs || [], others: d.others || 0, now, shown: this.shown ? this.shown.id : 0 }
          : fail(r, 'list');
      }
      case 'dir': {   // ★: this directory for every dump (the setting written), or the setting in effect cleared
        const c = this.runsCfg(), T = vscode.ConfigurationTarget;
        const ws = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(this.file)), i = (c.inspect && c.inspect('runsDir')) || {};
        // a workspace folder's own value is the one in effect: written and cleared there (else a lit ★ no click clears; V-07)
        const folder = i.workspaceFolderValue !== undefined;
        try {
          if (m.keep) {   // inside the workspace folder: relative to it (the folder moved or cloned: still its runs; sva runs reads it so);
            // several folders (a .code-workspace): a relative one would be each folder's own, so the path whole
            const rel = ws ? path.relative(ws.uri.fsPath, dir) : '', wf = vscode.workspace.workspaceFolders, one = !(Array.isArray(wf) && wf.length > 1);
            const inside = (one || folder) && !!rel && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
            await c.update('runsDir', inside ? rel.split(path.sep).join('/') : dir, folder ? T.WorkspaceFolder : ws ? T.Workspace : T.Global);
          } else await c.update('runsDir', undefined, folder ? T.WorkspaceFolder : i.workspaceValue !== undefined ? T.Workspace : T.Global);
        } catch (e) { return { error: `the setting wavelens.runsDir is not written: ${e.message}` }; }
        const now = this.runsDir(), of = this.runsDirOf();
        log(`${name}: wavelens.runsDir ${of.set ? `= ${of.set} (the ${of.scope}'s settings)` : 'cleared'}: the runs in ${now}`);
        this.watchRuns(now);
        return { dir: now, dirOf: of };
      }
      case 'open': {   // A: a run's waves served as the dump's are (converted once: its FST does not change); 0 the dump of now
        const ask = m.ask || ++this.asks;   // taken where the message came (message())
        if (!(parseInt(m.run, 10) > 0)) return this.source(ask);
        const l = json(await this.sva(['runs', 'list', '--dir', dir, '--json'])), run = l && (l.runs || []).find(x => String(x.id) === id);
        if (!run) return { error: `no run #${id} in ${dir}` };
        const file = path.join(dir, run.file), nm = `#${run.id} ${run.name}`;
        // its file and directory: A stays this file if the directory moves; shown with the file served (srcOf), never before or after
        const shown = { id: run.id, file, name: nm, run, dir };
        let o; try { o = await this.srcOf(file, nm, shown, ask); } catch (e) { return { error: e.superseded ? e.message : `${nm}: ${e.message}` }; }
        log(`${name}: ${nm} (${run.file}) shown in the tab`);
        return o;
      }
      case 'cancel': if (this.runsBusy) this.runsBusy.forEach(p => p.kill()); return { ok: true };
      case 'keep': {   // the dump of now; with from, to: a slice of the waves shown (the dump or a run), its times from 0
        const sl = win(m), src = sl ? await this.fileOf(m.of) : this.file;
        if (!src) return { error: `no run #${m.of}` };
        if (!sl && (m.from != null || m.to != null)) return { error: 'a slice: from and to, from before to' };
        log(`${name}: ${sl ? `a slice ${sl.join(' … ')} of ${src === this.file ? 'the dump' : path.basename(src)}` : 'the dump'} kept as a run in ${dir}`);
        const cases = !sl && Array.isArray(m.cases) && m.cases.length ? m.cases.filter(c => c && typeof c.label === 'string' && isFinite(c.from) &&
          isFinite(c.to)).map(c => ({ label: c.label, from: Math.round(c.from), to: Math.round(c.to) })) : null;
        const r = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification,
          title: `WaveLens: keeping ${sl ? 'a slice of ' : ''}${name} as a run…` },
        () => this.sva(['runs', 'keep', src, '--dir', dir, ...said(m), ...(sl ? ['--from', sl[0], '--to', sl[1]] : []), ...(cases ? ['--cases', '-'] : []),
          '--json'], cases ? JSON.stringify(cases) : '')), d = json(r);
        return r.code === 0 && d ? { run: d } : fail(r, 'keep');
      }
      case 'cut': {   // a window of the waves shown as an FST of its own, its times from 0, where the save dialog says
        const sl = win(m); if (!sl) return { error: 'cut: from and to, from before to' };
        const src = await this.fileOf(m.of), stem = path.basename(this.file).replace(/\.[^.]*$/, '');
        if (!src) return { error: `no run #${m.of}` };
        const nm = `${stem}.${sl.map(t => t.replace(/ps$/, '')).join('-')}ps.fst`;
        const to = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(path.join(path.dirname(this.file), nm)), saveLabel: 'Save',
          filters: { FST: ['fst'] }, title: `WaveLens: the window ${sl.join(' … ')} as an FST (its times from 0)` });
        if (!to) return { cancel: true };
        const r = await this.cutOf(src, sl, to.fsPath);
        if (r.code !== 0) return fail(r, 'fst');
        log(`${name}: ${sl.join(' … ')} saved as ${to.fsPath}`);
        return { path: to.fsPath };
      }
      case 'set': {
        const r = await this.sva(['runs', 'set', id, '--dir', dir, ...said(m), '--json']), d = json(r);
        return r.code === 0 && d ? { run: d } : fail(r, 'set');
      }
      case 'rm': {
        const l = json(await this.sva(['runs', 'list', '--dir', dir, '--json'])), run = l && (l.runs || []).find(x => String(x.id) === id);
        if (!run) return { error: `no run #${id}` };
        const yes = await vscode.window.showWarningMessage(`Remove the run #${id} ${run.name} and its file ${run.file}?`, { modal: true }, 'Remove');
        if (yes !== 'Remove') return { cancelled: true };
        const r = await this.sva(['runs', 'rm', id, '--dir', dir, '--json']);
        return r.code === 0 ? { removed: run } : fail(r, 'rm');
      }
      case 'diff': {
        const args = ['runs', 'diff', this.file, '--dir', dir, '--json', '--against', against(), '--signals-from', '-'];
        if (isFinite(m.from)) args.push('--from', `${Math.round(m.from)}ps`);
        if (isFinite(m.to)) args.push('--to', `${Math.round(m.to)}ps`);
        if (typeof m.case === 'string' && m.case) args.push('--case', m.case);
        const r = await this.sva(args, (Array.isArray(m.signals) ? m.signals.map(String) : []).join('\n') + '\n', own()), d = json(r);
        return d && d.runs ? d : r.sig ? { error: 'stopped' } : fail(r, 'diff');
      }
      case 'compare': {   // A with B over the window in one sva runs diff --page (a case: B's of that name, offset to it)
        const b = nowOr(m.run), a = against();
        if (a === b) return { error: 'A and B are the same run' };
        const args = ['runs', 'diff', this.file, '--dir', dir, '--run', b, '--against', a, '--page', '--quiet', '--signals-from', '-'];
        if (isFinite(m.from)) args.push('--from', `${Math.round(m.from)}ps`);
        if (isFinite(m.to)) args.push('--to', `${Math.round(m.to)}ps`);
        if (typeof m.case === 'string' && m.case) args.push('--case', m.case);
        log(`${name}: compare ${a === 'now' ? 'the dump' : '#' + a} with ${b === 'now' ? 'the dump' : '#' + b}`);
        const r = await this.sva(args, (Array.isArray(m.signals) ? m.signals.map(String) : []).join('\n') + '\n', own());
        if (r.sig) return { error: 'stopped' };
        if (r.code !== 0 && r.code !== 1) return fail(r, 'diff --page');
        const d = json(r);
        if (!d) return { error: 'sva runs diff --page wrote no JSON' };
        if (d.cutError) log(`${name}: the values of B are not in the tab: ${d.cutError}`);
        return { result: d };
      }
    }
    return { error: `runs: no operation ${m.op}` };
  }
  // runs.json of the runs' directory watched once asked (a keep in a shell, an agent's wave_runs): the tab told (runs-changed)
  watchRuns(dir) {
    const f = path.join(dir, 'runs.json');
    if (this.runsWatched === f) return;
    if (this.runsWatched) fs.unwatchFile(this.runsWatched, this.onRuns);
    this.runsWatched = f;
    this.onRuns = (cur, prev) => { if (cur.mtimeMs !== prev.mtimeMs || cur.size !== prev.size) this.post({ type: 'runs-changed' }); };
    fs.watchFile(f, { interval: 1000 }, this.onRuns);
  }
  // the design's types beside the dump (tb.vcd -> tb.types.json: tools/questa/wavelens_types.tcl, svtypes.py verilator), by
  // path; without them the workspace's SystemVerilog sources (wavelens.sources): their enum names label a VCD's state buses
  async sources() {
    const tf = typesFile(this.file);
    let types = null;
    try { types = await fs.promises.readFile(tf, 'utf8'); } catch (e) { /* none */ }
    if (types != null) {
      const say = `the types of ${path.basename(tf)} (by path; wavelens.sources not used)`;
      if (say !== this.srcSaid) log(`${path.basename(this.file)}: ${say}`);
      this.srcSaid = say;
      return { types, typesName: path.basename(tf), texts: [] };
    }
    const s = await workspaceSources();
    const say = `${s.texts.length} of ${s.files} SystemVerilog sources: ${s.types} enum / packed-struct types` + (s.left ? `, ${s.left} left out (${s.why})` : '');
    if (say !== this.srcSaid) log(`${path.basename(this.file)}: ${say} (wavelens.sources)`);
    this.srcSaid = say;
    return { texts: s.texts };
  }
  // the dump changed on the disk: once its size and time have stood still for a second (the simulator done writing)
  watch() {
    let last = null;
    const quiet = cur => {   // the size and time as they were a moment ago: still writing when they moved
      clearTimeout(this.changeT);
      this.changeT = setTimeout(() => fs.stat(this.file, (err, now) => {
        if (err || !now.size) return;
        if (now.size !== cur.size || now.mtimeMs !== cur.mtimeMs) { quiet(now); return; }
        const sig = `${now.size}:${now.mtimeMs}`; if (sig === last) return; last = sig;
        this.post({ type: 'changed', auto: !!vscode.workspace.getConfiguration('wavelens').get('autoReload') });
      }), 1200);
    };
    this.onStat = (cur, prev) => { if (cur.mtimeMs !== prev.mtimeMs || cur.size !== prev.size) quiet(cur); };
    fs.watchFile(this.file, { interval: 1000 }, this.onStat);   // polling: NFS homes of a Remote-SSH host send no events
    this.onTypes = (cur, prev) => {   // the types beside it written (or made, or removed): a read again, as for the dump
      if (cur.mtimeMs === prev.mtimeMs && cur.size === prev.size) return;
      clearTimeout(this.typesT);
      this.typesT = setTimeout(() => this.post({ type: 'changed', auto: !!vscode.workspace.getConfiguration('wavelens').get('autoReload') }), 1200);
    };
    fs.watchFile(typesFile(this.file), { interval: 1000 }, this.onTypes);
  }
  run(ops, timeout = 20000) {   // the viewer's commands (view.run) -> their results (the tests; later the agent without a bridge)
    const rid = ++this.rid;
    return new Promise((ok, no) => {
      const t = setTimeout(() => { this.wait.delete(rid); no(new Error('the tab did not answer')); }, timeout);
      this.wait.set(rid, r => { clearTimeout(t); ok(r); });
      this.post({ type: 'run', rid, ops });
    });
  }
  // an EventSource of the page, opened here: its events posted to the page, reconnected as a browser does; only to the
  // bridge this tab was given (its port and key), only GET /events
  esOpen(sid, url) {
    if (!liveUrlOk(this, url, 'events')) { this.post({ type: 'es', sid, event: 'error' }); return; }
    const s = { closed: false, req: null, close() { this.closed = true; if (this.req) this.req.destroy(); } };
    this.streams.set(sid, s);
    const go = () => {
      if (s.closed) return;
      let done = false;
      const again = () => { if (done || s.closed) return; done = true; this.post({ type: 'es', sid, event: 'error' }); setTimeout(go, 2000); };
      s.req = http.get(url, { headers: { Accept: 'text/event-stream' } }, res => {
        if (res.statusCode !== 200) { res.resume(); again(); return; }
        this.post({ type: 'es', sid, event: 'open' });
        let buf = '', ev = 'message', data = [];
        res.setEncoding('utf8');
        res.on('data', chunk => {
          buf += chunk; let i;
          while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1);
            if (line === '') { if (data.length) this.post({ type: 'es', sid, event: ev, data: data.join('\n') }); ev = 'message'; data = []; }
            else if (line.startsWith('event:')) ev = line.slice(6).trim();
            else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
          }
          if (buf.length > 64 << 20) res.destroy();   // no line end in 64 MB: not the bridge
        });
        res.on('end', again); res.on('error', again); res.on('close', again); res.on('aborted', again);
      });
      s.req.on('error', again);
    };
    go();
  }
  dispose() {
    this.disposed = true; TABS.delete(this); fs.unwatchFile(this.file, this.onStat); fs.unwatchFile(typesFile(this.file), this.onTypes);
    if (this.runsWatched) fs.unwatchFile(this.runsWatched, this.onRuns);
    clearTimeout(this.changeT); clearTimeout(this.typesT);
    try { DIAG.delete(this.uri); } catch (e) { /* disposed: the window closes */ }
    this.flush();
    for (const s of this.streams.values()) s.close();
    this.streams.clear();
    this.stopAll();   // the reads waiting do not start after (review B-18)
  }
  // every read and evaluation of the tab: the ones waiting answered 'stopped', the running ones killed (the tab closed, its page
  // made again: the new page's numbers start from 1 again; review B-19)
  stopAll() {
    for (const job of this.codesQ.splice(0)) { job.stopped = true; job.ok({ stopped: true }); }
    for (const [, job] of this.reads) { job.stopped = true; if (job.p) job.p.kill(); }
    this.reads.clear();
    for (const p of this.procs) p.kill();
  }
}

// the parameters of a dump read: "12.4 MB · Icarus Verilog · 1ps · 0 … 1.2 ms · 3 scopes · 120 of 140 signals · 51 230 changes"
function dumpInfo(i, shown) {
  const mb = i.size >= 1 << 20 ? `${(i.size / (1 << 20)).toFixed(1)} MB` : `${Math.ceil(i.size / 1024)} kB`;
  const t = ps => { if (!ps) return '0'; const u = [['s', 1e12], ['ms', 1e9], ['us', 1e6], ['ns', 1e3], ['ps', 1], ['fs', 1e-3]].find(x => Math.abs(ps) >= x[1]) ||
    ['fs', 1e-3]; return `${+(ps / u[1]).toPrecision(4)} ${u[0]}`; };
  return [mb, i.version, i.date, i.timescale ? `timescale ${i.timescale}` : 'no $timescale (1 ps)', `${t(i.t0)} … ${t(i.t1)}`,
    `${i.scopes} scope${i.scopes === 1 ? '' : 's'}`, `${i.shown ?? shown} of ${i.signals} signals`, `${i.changes} value changes`].filter(Boolean).join(' · ');
}

/* ---------------- the theme: wavelens.theme, chosen with a preview on the open tabs ---------------- */
const THEMES = [
  ['auto', 'Follow VS Code', 'the viewer\'s light or dark by the kind of VS Code\'s theme'],
  ['vscode', 'VS Code\'s colours', 'the background, text, lines and accent of VS Code\'s theme'],
  ['light', 'Light', 'grey paper that does not glare'],
  ['white', 'White', 'pure white, black traces: for print and slides'],
  ['dark', 'Dark', 'the viewer\'s dark'],
];
const themeOf = () => vscode.workspace.getConfiguration('wavelens').get('theme') || 'auto';
// the build of this extension for the bar's version line (WAVELENS_BUILD): a VSIX's from its package.json (mkvsix.py),
// else its checkout's branch and commit (vscode/ of the repository, make vscode-e2e), asked once
let BUILD;
function buildOf() {
  if (BUILD !== undefined) return BUILD;
  const own = CTX.extension && CTX.extension.packageJSON && CTX.extension.packageJSON.wavelensBuild;
  if (own) return (BUILD = own);
  const git = a => { try { return cp.execFileSync('git', ['-C', CTX.extensionPath, ...a], { encoding: 'utf8', timeout: 5000,
    stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch (e) { return ''; } };
  const commit = git(['rev-parse', '--short', 'HEAD']);
  BUILD = commit ? { branch: git(['rev-parse', '--abbrev-ref', 'HEAD']), commit, dirty: !!git(['status', '--porcelain', '--untracked-files=no']),
    tag: git(['describe', '--tags', '--exact-match']) || undefined, by: 'the extension of the repository' } : null;
  return BUILD;
}
const themeAll = t => { for (const tab of TABS) tab.post({ type: 'theme', theme: t }); };
async function chooseTheme() {
  const now = themeOf(), qp = vscode.window.createQuickPick();
  qp.title = 'WaveLens: the theme of the waves'; qp.placeholder = 'the open tabs show it as you move';
  qp.items = THEMES.map(([id, label, detail]) => ({ id, label: label + (id === now ? '  ✓' : ''), detail }));
  qp.activeItems = qp.items.filter(i => i.id === now);
  let picked = null;
  qp.onDidChangeActive(a => a[0] && themeAll(a[0].id));
  qp.onDidAccept(() => { picked = qp.selectedItems[0] || qp.activeItems[0]; qp.hide(); });
  const hidden = new Promise(ok => qp.onDidHide(ok));
  qp.show();
  try { await hidden; } finally { qp.dispose(); }
  if (!picked) { themeAll(now); return; }   // Esc: as it was
  // the workspace's own setting when it has one, else the user's
  const inspect = vscode.workspace.getConfiguration('wavelens').inspect('theme');
  const where = inspect && inspect.workspaceValue !== undefined ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
  await vscode.workspace.getConfiguration('wavelens').update('theme', picked.id, where);
}

/* ---------------- the design's types through Verilator (vscode/svtypes.js): <dump>.types.json beside the dump ---------------- */
// The arguments Verilator takes (a .f file of the workspace, or typed: files, -f, +incdir+, +define+, -G…) and the top
// module (the dump's top scope by default), asked once per dump and kept; the file written next to the dump, which the
// tab reads at once (its watcher). opts {args, top}: no questions (the tests)
const SVT = require('./svtypes.js');
function topOf(file) {   // the dump's first $scope module (a VCD's head), '' for an FST
  try { const fd = fs.openSync(file, 'r'), b = Buffer.alloc(65536), n = fs.readSync(fd, b, 0, b.length, 0); fs.closeSync(fd);
    const m = /\$scope\s+module\s+(\S+)/.exec(b.toString('latin1', 0, n)); return m ? m[1] : ''; } catch (e) { return ''; }
}
async function verilatorTypes(tab, opts = {}) {
  if (!tab) { vscode.window.showInformationMessage('WaveLens: open a dump first (its types go beside it)'); return null; }
  const key = 'verilator:' + tab.file, was = CTX.workspaceState.get(key) || {};
  let args = opts.args, top = opts.top;
  if (!args) {
    const fl = (await vscode.workspace.findFiles('**/*.f', '**/node_modules/**', 50)).map(u => u.fsPath).sort();
    const items = [...(was.args ? [{ label: was.args.join(' '), description: 'as the last time', args: was.args }] : []),
      ...fl.map(f => ({ label: '-f ' + vscode.workspace.asRelativePath(f), description: 'a file list of the workspace', args: ['-f', f] })),
      { label: 'Type the arguments…', description: 'files, -f list.f, +incdir+…, +define+…, -GNAME=…', typed: true }];
    const pick = await vscode.window.showQuickPick(items, { title: 'WaveLens: the design for Verilator (its types by path)',
      placeHolder: 'the arguments you give Verilator for this design' });
    if (!pick) return null;
    if (pick.typed) {
      const t = await vscode.window.showInputBox({ title: 'WaveLens: the arguments for verilator --json-only', value: (was.args || []).join(' '),
        prompt: 'as on its command line: rtl/pkg.sv rtl/*.sv +incdir+rtl -GDEPTH=16 (paths from the workspace\'s folder; * ? in a file\'s name)' });
      if (!t || !t.trim()) return null;
      args = t.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g).map(x => x.replace(/^(["'])(.*)\1$/, '$2'));
    } else args = pick.args;
  }
  if (top == null) {
    top = await vscode.window.showInputBox({ title: 'WaveLens: the top module', value: was.top || topOf(tab.file),
      prompt: 'the module the dump starts at (verilator --top-module); empty: Verilator\'s choice' });
    if (top == null) return null;
  }
  await CTX.workspaceState.update(key, { args, top });
  const out = typesFile(tab.file), exe = vscode.workspace.getConfiguration('wavelens').get('verilator') || 'verilator';
  // Verilator runs in the workspace's folder: the paths of the arguments and of a .f file's lines are from there
  const cwd = (vscode.workspace.workspaceFolders || [])[0] ? vscode.workspace.workspaceFolders[0].uri.fsPath : path.dirname(tab.file);
  try {
    const doc = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification,
      title: `WaveLens: verilator --json-only (${path.basename(out)})` }, () => SVT.make(args, top || null, exe, undefined, cwd));
    fs.writeFileSync(out, SVT.text(doc));
    const ne = Object.values(doc.signals).filter(e => e.enum).length;
    log(`${path.basename(out)}: ${ne} enum and ${Object.keys(doc.signals).length - ne} struct signals (${doc.producer.tool})`);
    for (const n of doc.notes) log(`${path.basename(out)}: ${n}`);
    if (!opts.args) vscode.window.showInformationMessage(`WaveLens: ${path.basename(out)}: ${ne} enum and ${Object.keys(doc.signals).length - ne} struct ` +
      'signals by path; the tab reads it');
    tab.post({ type: 'changed', auto: true });   // read at once (asked for: whatever wavelens.autoReload says)
    return { out, signals: Object.keys(doc.signals).length, notes: doc.notes };
  } catch (e) { log(`verilator types: ${e.message}`); if (!opts.args) vscode.window.showErrorMessage('WaveLens: ' + e.message.split('\n')[0]); throw e; }
}

/* ---------------- the agent's live link (tools/wavemcp.py) ---------------- */
// The bridge of an agent's wavemcp.py listens on 127.0.0.1 of this host and writes ~/.cache/wavelens/live/<port>.json
// (port, pid, host) while it runs; the key is the user's ~/.cache/wavelens/live-token. A tab is given "port:key"
// (WaveLens.live): the newest bridge, or the one that asked to open it; its EventSource and POSTs to that bridge, and to
// nothing else, come here (media/host.js). view_live with a dump writes open-*.json there: the window that has the file
// in its folders opens it first, another after a few seconds; the request goes once its tab is open.
const LIVE_PATHS = { events: 'GET', hello: 'POST', ack: 'POST', reply: 'POST', bye: 'POST' };
const liveOn = () => !!vscode.workspace.getConfiguration('wavelens').get('live');
function liveUrlOk(tab, url, want) {
  try {
    const u = new URL(url), name = u.pathname.slice(1), [port, token] = (tab.link || '').split(/:(.*)/s);
    return liveOn() && u.protocol === 'http:' && /^(127\.0\.0\.1|localhost)$/.test(u.hostname) && !u.username && !u.password &&
      u.port === port && BRIDGES.has(+port) && u.searchParams.get('token') === token && LIVE_PATHS[name] && (!want || name === want);
  } catch (e) { return false; }
}
function relay(tab, url, body) {   // a POST of the page (hello, reply, bye) to its bridge -> {status, text}
  if (!liveUrlOk(tab, url) || LIVE_PATHS[new URL(url).pathname.slice(1)] !== 'POST') return Promise.resolve({ status: 0 });
  return new Promise(ok => {
    const data = Buffer.from(body, 'utf8');   // a length, not chunks: the bridge reads Content-Length
    const rq = http.request(url, { method: 'POST', headers: { 'Content-Type': 'text/plain', 'Content-Length': data.length } }, res => {
      let text = ''; res.setEncoding('utf8');
      res.on('data', d => { text += d; if (text.length > 1 << 20) res.destroy(); });
      res.on('end', () => ok({ status: res.statusCode, text })); res.on('error', () => ok({ status: 0 }));
    });
    rq.on('error', () => ok({ status: 0 })); rq.setTimeout(15000, () => rq.destroy());
    rq.end(data);
  });
}
let BRIDGES = new Map(), TOKEN = null, LIVE_NOW = null;   // port -> its note; the key; "port:key" of the newest
function liveScan() {   // the bridges of this user on this host that run
  const dir = path.join(cacheDir(), 'live'), got = new Map();
  if (liveOn()) {
    for (const f of (() => { try { return fs.readdirSync(dir); } catch (e) { return []; } })()) {
      if (!/^\d+\.json$/.test(f)) continue;
      try {
        const b = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
        if (b.host && b.host !== os.hostname()) continue;   // a home shared by several hosts
        process.kill(b.pid, 0);   // alive (else it throws)
        got.set(+b.port, b);
      } catch (e) { /* gone */ }
    }
  }
  BRIDGES = got;
  try { TOKEN = got.size ? fs.readFileSync(path.join(cacheDir(), 'live-token'), 'utf8').trim() || null : null; } catch (e) { TOKEN = null; }
  const best = [...got.values()].sort((a, b) => (b.started || 0) - (a.started || 0))[0];
  return best && TOKEN ? `${best.port}:${TOKEN}` : null;
}
function linkOf(tab) {   // the bridge that opened the tab while it runs, else the newest
  return tab.pin && BRIDGES.has(+tab.pin) && TOKEN ? `${tab.pin}:${TOKEN}` : LIVE_NOW;
}
function liveTo(tab) {
  const link = linkOf(tab);
  if (link === tab.link && tab.sent) return;
  tab.link = link; tab.sent = true;
  if (!link) for (const st of tab.streams.values()) st.close();
  tab.post({ type: 'live', link });
}
function liveCheck() {
  const now = liveScan();
  if (now !== LIVE_NOW) { LIVE_NOW = now; log(now ? `the agent's live link: 127.0.0.1:${now.split(':')[0]}` : 'no agent\'s live link'); }
  for (const t of TABS) if (t.ready) liveTo(t);
  if (liveOn()) liveOpens().catch(e => log('open: ' + e.message));
}
let OPENING = false;
async function liveOpens() {   // view_live {page: a dump, open: true}: the tab opened here
  if (OPENING) return;
  OPENING = true;
  try {
    const dir = path.join(cacheDir(), 'live');
    let fsx; try { fsx = fs.readdirSync(dir).filter(f => /^open-[\w.-]+\.json$/.test(f)); } catch (e) { return; }
    for (const f of fsx) {
      const p = path.join(dir, f);
      let req; try { req = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { continue; }
      if (!req || typeof req.path !== 'string') continue;
      const age = Date.now() - (req.at || 0);
      if (age > 120e3) { fs.unlink(p, () => {}); continue; }   // nobody took it
      if (req.host && req.host !== os.hostname()) continue;
      // (Windows: backslashes, a drive letter in either case — review 2026-11-22 B-76)
      const slash = p => { const x = p.replace(/\\/g, '/').replace(/\/?$/, '/'); return process.platform === 'win32' ? x.toLowerCase() : x; };
      const mine = (vscode.workspace.workspaceFolders || []).some(w => slash(req.path).startsWith(slash(w.uri.fsPath)));
      if (!mine && age < 4000) continue;   // a window with the file in its folders first
      const claimed = `${p}.${process.pid}`;
      try { fs.renameSync(p, claimed); } catch (e) { continue; }   // another window took it
      log(`the agent opens ${req.path}`);
      try {
        await vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(req.path), VIEW);
        const file = vscode.Uri.file(req.path).fsPath, tab = [...TABS].find(t => t.file === file);   // as the tab's (B-68)
        if (tab && req.port) { tab.pin = String(req.port); if (tab.ready) liveTo(tab); }
        fs.unlink(claimed, () => {});
      } catch (e) {
        log(`cannot open ${req.path}: ${e.message}`);
        fs.rename(claimed, p, () => {});   // for another window
      }
    }
  } finally { OPENING = false; }
}

/* ---------------- links from a log or the terminal (links.js): a time and a signal -> the dump's tab, goto ---------------- */
const LINKS = require('./links.js');

/* ---------------- your configuration of the viewer (userconfig.js): a JSONC file, checked and applied when saved ---------------- */
const UCFG = require('./userconfig.js');
const configFile = () => path.join(CTX.globalStorageUri.fsPath, 'wavelens.config.jsonc');
let cfgGood = null;   // the configuration the tabs have: the last one that read (a file that does not read leaves it)
// wavelens.config.js of the viewer the tabs load: its values (the defaults here) and its comments
function cfgDefaults() {
  const js = fs.readFileSync(path.join(roots().wavelens, 'wavelens.config.js'), 'utf8'), win = {};
  require('vm').runInNewContext(js, { window: win }, { timeout: 1000 });
  return { values: win.WAVELENS_CONFIG || {}, notes: UCFG.notesOf(js) };
}
// the file read and checked -> {config} (what applies) and the marks in the editor (Problems); a file that does not read: null
function cfgRead(text) {
  const d = cfgDefaults(), r = UCFG.parse(text), uri = vscode.Uri.file(configFile());
  const at = (line, col, len) => new vscode.Range(line, col, line, col + Math.max(1, len));
  if (r.error) {
    DIAG.set(uri, [Object.assign(new vscode.Diagnostic(at(r.line - 1, r.col - 1, 1), `not JSON: ${r.error} — not applied, the tabs keep the last one that read`,
      vscode.DiagnosticSeverity.Error), { source: 'WaveLens' })]);
    return null;
  }
  const c = UCFG.check(r.value, d.values);
  // a key's mark where the parser found it (the last of a key given twice: its value is the one read), not a comment naming it
  DIAG.set(uri, c.problems.map(p => { const k = p.key == null ? null : r.keys.filter(x => x.key === p.key).pop();
    const line = k ? k.line - 1 : 0, col = k ? k.col - 1 : 0;
    return Object.assign(new vscode.Diagnostic(at(line, col, p.key ? p.key.length + 2 : 1), `${p.message} — left out`, vscode.DiagnosticSeverity.Warning),
      { source: 'WaveLens' }); }));
  return { config: UCFG.effective(d.values, c.config), problems: c.problems, own: Object.keys(c.config).length };
}
// the configuration every tab starts with: the file's when it reads, else none (the viewer's own)
function cfgNow() {
  if (cfgGood) return cfgGood;
  try { const r = cfgRead(fs.readFileSync(configFile(), 'utf8')); if (r) cfgGood = r.config; } catch (e) { /* no file yet: the defaults */ }
  return cfgGood;
}
// saved: checked, applied to every tab (what is wrong said, the rest applied)
function cfgApply(text, quiet = false) {
  let r;
  try { r = cfgRead(text); } catch (e) {
    log(`the configuration: ${e.message}`); vscode.window.showErrorMessage(`WaveLens: the configuration: ${e.message}`); return; }
  if (!r) { if (!quiet) vscode.window.showErrorMessage('WaveLens: the configuration is not JSON (see the mark in it): not applied, the tabs keep the last one');
    return; }
  cfgGood = r.config;
  for (const tab of TABS) tab.post({ type: 'config', config: r.config });
  const said = `WaveLens: the configuration applied to ${TABS.size} tab${TABS.size === 1 ? '' : 's'} (${r.own} of your values)` +
    (r.problems.length ? `; ${r.problems.length} left out: ${r.problems.map(p => p.key || 'the file').join(', ')} (marked in the file)` : '');
  log(said.replace(/^WaveLens: /, ''));
  if (!quiet) (r.problems.length ? vscode.window.showWarningMessage : vscode.window.showInformationMessage)(said);
}
// Open the configuration: the file (made of the defaults the first time) in an editor beside the tab
async function cfgOpen() {
  const f = configFile();
  if (!exists(f)) {
    const d = cfgDefaults(); await fs.promises.mkdir(path.dirname(f), { recursive: true }); await fs.promises.writeFile(f, UCFG.template(d.values, d.notes)); }
  const doc = await vscode.workspace.openTextDocument(f);
  await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside, preview: false });
  try { cfgRead(doc.getText()); } catch (e) { /* marks only */ }
}
// Reset to the defaults: the file written anew (asked first), applied
// the last state of the workspace forgotten (Forget the kept view of a tab, the command): no tab reloads it, no new dump takes it
async function forgetLast() {
  await CTX.workspaceState.update(LAST_STATE, undefined);
  for (const t of TABS) t.post({ type: 'laststate', path: null });
}
// WaveLens: Forget the kept views — every dump's store of this workspace (its rows, paint, marks, look …) and the last state; the
// tabs open are made again from their dumps
async function forgetViews() {
  const yes = 'Forget';
  const ask = 'WaveLens: forget the kept view of every dump of this workspace (rows, paint, bookmarks, markers, look) and the state loaded last? ' +
    'The bar\'s arrangement stays.';
  if (await vscode.window.showWarningMessage(ask, { modal: true }, yes) !== yes) return;
  const keys = CTX.workspaceState.keys().filter(k => k.startsWith('store:'));
  for (const k of keys) await CTX.workspaceState.update(k, undefined);
  await CTX.workspaceState.update(LAST_STATE, undefined);
  const r = roots();
  for (const t of TABS) { clearTimeout(t.storeT); t.storeT = null; t.changed.clear(); t.fresh = true; t.panel.webview.html = t.html(r); }
  log(`forgot the kept views of ${keys.length} dump${keys.length === 1 ? '' : 's'} and the last state`);
  vscode.window.showInformationMessage(`WaveLens: the kept views of ${keys.length} dump${keys.length === 1 ? '' : 's'} forgotten, and the last state`);
}
async function cfgReset() {
  const yes = 'Reset';
  const ask = 'WaveLens: the configuration back to the defaults? Your values in it are lost.';
  if (await vscode.window.showWarningMessage(ask, { modal: true }, yes) !== yes) return;
  const d = cfgDefaults(), text = UCFG.template(d.values, d.notes), f = configFile();
  await fs.promises.mkdir(path.dirname(f), { recursive: true }); await fs.promises.writeFile(f, text);
  cfgApply(text, true);
  vscode.window.showInformationMessage('WaveLens: the configuration is the defaults again (applied to every tab)');
}
let linksSaid = '';   // the bad patterns of wavelens.logLinks said once (again when they change)
const ownLinks = () => { const l = vscode.workspace.getConfiguration('wavelens').get('logLinks'), list = Array.isArray(l) ? l : [];
  const bad = LINKS.badPatterns(list), key = bad.join('\n');
  if (key && key !== linksSaid) log(`wavelens.logLinks: left out: ${bad.join('; ')}`);
  linksSaid = key; return list; };
// ps -> its ns, every digit (12 digits dropped the ps from 1e12 ps: check 2026-11-23 L-11)
const nsText = ps => { if (ps % 1 !== 0) return String(+(ps / 1000).toPrecision(16));
  const d = String(Math.abs(ps)).padStart(4, '0'), f = d.slice(-3).replace(/0+$/, ''); return `${ps < 0 ? '-' : ''}${d.slice(0, -3)}${f ? '.' + f : ''}`; };
const linkTip = l => (l.hash ? `WaveLens: open ${path.basename(l.dump)} at ${l.hash}` : l.ps == null ?
  `WaveLens: go to ${l.n} (in the dump's time units: its $timescale, or wavelens.logTimeUnit)${l.sig ? ' · ' + l.sig : ''}` :
  `WaveLens: go to ${nsText(l.ps)} ns${l.sig ? ' · ' + l.sig : ''}`);
// the ps of a log's time with no unit in this tab: wavelens.logTimeUnit, else ("auto") the dump's $timescale, else 1 ps
const timeUnit = t => { const u = vscode.workspace.getConfiguration('wavelens').get('logTimeUnit');
  return LINKS.unitPs(u && u !== 'auto' ? (/^\d/.test(u) ? u : '1' + u) : t && t.timescale) || 1; };
// the tab a link goes to: the dump it names (opened if it is not), else the tab in sight, else the one used last, else one of the
// dumps opened in this workspace before, picked
async function linkTab(l, base) {
  // a dump that takes long to open (a large FST: its header first) is waited for, then said (it was dropped without a word after 10 s: B-74)
  const wait = async file => { for (let i = 0; i < 1200; i++) { const t = [...TABS].find(x => x.file === file); if (t && t.ready) return t;
    if (i === 100) vscode.window.setStatusBarMessage(`WaveLens: waiting for ${path.basename(file)} to open…`, 20000);
    if (i > 100 && i % 100 === 0 && ![...TABS].some(x => x.file === file)) break;   // the tab closed meanwhile
    await new Promise(r => setTimeout(r, 100)); }
    vscode.window.showWarningMessage(`WaveLens: ${path.basename(file)} did not open: the link was not followed`); return null; };
  let file = l.dump ? (path.isAbsolute(l.dump) ? l.dump : path.resolve(base || ((vscode.workspace.workspaceFolders || [])[0] || { uri: { fsPath: os.homedir() } }).uri.fsPath, l.dump)) : null;
  // a dump named as its tab names it (Copy link: the name, or its path from the workspace), not beside the file the link stands in: the
  // open tab of that dump, by its path's end (review 2026-11-22 B-73)
  if (file && !fs.existsSync(file)) {
    const tail = l.dump.replace(/\\/g, '/').replace(/^\.\//, '');
    const named = [...TABS].filter(x => { const p = x.file.replace(/\\/g, '/'); return p === tail || p.endsWith('/' + tail); });
    if (named.length === 1) return wait(named[0].file);
  }
  if (file && !fs.existsSync(file)) { const w = (vscode.workspace.workspaceFolders || []).map(f => path.join(f.uri.fsPath, l.dump)).find(f => fs.existsSync(f));
    if (!w) { vscode.window.showWarningMessage(`WaveLens: no dump ${l.dump}`); return null; } file = w; }
  if (file) file = vscode.Uri.file(file).fsPath;   // as a tab's (its URI's): on Windows the drive letter lower case (B-68)
  if (!file) {
    const t = [...TABS].find(x => x.panel.active) || [...TABS].find(x => x.panel.visible);
    if (t) return t;
    // none in sight: the one used last when it is the only one; several: asked, the one used last first
    const open = [...TABS].sort((a, b) => (b.used || 0) - (a.used || 0));
    if (open.length === 1) return open[0];
    if (open.length > 1) { const pick = await vscode.window.showQuickPick(open.map(x => path.basename(x.file)),
      { placeHolder: `${linkTip(l).slice(10)}: in which dump's tab?` }); return pick ? open.find(x => path.basename(x.file) === pick) : null; }
    const seen = CTX.workspaceState.keys().filter(k => k.startsWith('store:')).map(k => vscode.Uri.parse(k.slice(6)).fsPath).filter(f => fs.existsSync(f));
    if (!seen.length) { vscode.window.showInformationMessage('WaveLens: no dump open: open one in WaveLens first'); return null; }
    file = seen.length === 1 ? seen[0] : await vscode.window.showQuickPick(seen, { placeHolder: `Open which dump at ${linkTip(l).slice(10)}?` });
    if (!file) return null;
  }
  const open = [...TABS].find(x => x.file === file);
  if (!open) await vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(file), VIEW);
  return wait(file);
}
async function followLink(l, base) {
  const t = await linkTab(l, base); if (!t) return;
  t.panel.reveal();
  // the page's answer: the results of its ops, or {error} (no viewer, the ops refused); a tab that does not answer: said (B-69)
  let res; try { res = await t.run([{ op: 'goto', ...LINKS.gotoOf(l, timeUnit(t)) }]); } catch (e) { res = { error: e.message }; }
  const r = (Array.isArray(res) ? res[0] : res) || {};
  if (r.error) vscode.window.showWarningMessage(`WaveLens: ${r.error}`);
  else if (r.note) vscode.window.setStatusBarMessage(`WaveLens: ${r.note}: the time gone to, the selection as it was`, 8000);   // (L-01)
}

/* ---------------- activation ---------------- */
function activate(ctx) {
  CTX = ctx; OUT = vscode.window.createOutputChannel('WaveLens'); DIAG = vscode.languages.createDiagnosticCollection('wavelens');
  ctx.subscriptions.push(OUT, EVENTS, DIAG);
  ctx.subscriptions.push(vscode.window.registerCustomEditorProvider(VIEW, {
    openCustomDocument: uri => ({ uri, dispose() {} }),
    resolveCustomEditor: (doc, panel) => { new Tab(doc.uri, panel); },
  }, { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: false }));
  const active = () => [...TABS].find(t => t.panel.active) || [...TABS].find(t => t.panel.visible);
  ctx.subscriptions.push(
    vscode.commands.registerCommand('wavelens.open', uri => {
      uri = uri || (vscode.window.activeTextEditor && vscode.window.activeTextEditor.document.uri);
      if (uri) return vscode.commands.executeCommand('vscode.openWith', uri, VIEW);
      return vscode.window.showOpenDialog({ filters: { dumps: ['vcd', 'fst'], 'pieces of waves': ['wavelens.json'] } })
        .then(u => u && u[0] && vscode.commands.executeCommand('vscode.openWith', u[0], VIEW));
    }),
    vscode.commands.registerCommand('wavelens.reload', () => { const t = active(); if (t) t.post({ type: 'reload' }); }),
    vscode.commands.registerCommand('wavelens.runs', () => { const t = active(); if (t) t.post({ type: 'runs-panel' });
      else vscode.window.showInformationMessage('WaveLens: open a dump first (its tab has the runs kept of it)'); }),
    vscode.commands.registerCommand('wavelens.theme', chooseTheme),
    vscode.commands.registerCommand('wavelens.log', () => OUT.show(true)),
    vscode.commands.registerCommand('wavelens.openConfig', cfgOpen),
    vscode.commands.registerCommand('wavelens.resetConfig', cfgReset),
    vscode.commands.registerCommand('wavelens.forgetViews', forgetViews),
    vscode.commands.registerCommand('wavelens.locateSva', locateSva),
    vscode.workspace.onDidSaveTextDocument(doc => { if (CTX && doc.uri.fsPath === configFile()) cfgApply(doc.getText()); }),
    vscode.commands.registerCommand('wavelens.verilatorTypes', opts => verilatorTypes(active(), opts || {})),
    vscode.commands.registerCommand('wavelens.toFst', (uri, opts) => {   // the explorer's file, else the active tab's dump
      const t = active();
      return toFst(uri && uri.fsPath ? uri.fsPath : t && t.file, opts || {});
    }),
    vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('wavelens.theme')) themeAll(themeOf());
      // the runs' directory moved (a tab's ★, the settings edited): every tab reads its list again, watches the new runs.json
      if (e.affectsConfiguration('wavelens.runsDir')) for (const tab of TABS) { if (tab.runsWatched) tab.watchRuns(tab.runsDir());
        tab.post({ type: 'runs-changed' }); }
      if (e.affectsConfiguration('wavelens.keysToVSCode')) {
        const keysLeft = vscode.workspace.getConfiguration('wavelens').get('keysToVSCode') || [];
        for (const tab of TABS) tab.post({ type: 'keys', keysLeft }); } }),
    vscode.commands.registerCommand('wavelens.goto', (l, base) => (l ? followLink(l, base) : null)),
    vscode.window.registerTerminalLinkProvider({
      provideTerminalLinks: c => LINKS.linksOf(c.line, ownLinks()).map(l => ({ startIndex: l.start, length: l.end - l.start, tooltip: linkTip(l), data: l })),
      handleTerminalLink: link => followLink(link.data),
    }),
    vscode.languages.registerDocumentLinkProvider([{ scheme: 'file', pattern: '**/*.{log,txt,out}' }, { language: 'log' }], {
      provideDocumentLinks: doc => {
        const out = [], own = ownLinks(), base = path.dirname(doc.uri.fsPath);
        for (let i = 0; i < Math.min(doc.lineCount, 200000); i++) {
          for (const l of LINKS.linksOf(doc.lineAt(i).text, own)) {
            const a = vscode.Uri.parse(`command:wavelens.goto?${encodeURIComponent(JSON.stringify([l, base]))}`);
            const d = new vscode.DocumentLink(new vscode.Range(i, l.start, i, l.end), a); d.tooltip = linkTip(l); out.push(d);
          }
        }
        return out;
      },
    }),
    vscode.commands.registerCommand('wavelens.live', () => {
      liveCheck(); const t = active();
      if (!liveOn()) vscode.window.showInformationMessage('WaveLens: the setting wavelens.live is off');
      else if (!LIVE_NOW) vscode.window.showInformationMessage('WaveLens: no agent\'s live link on this host (the agent starts it with view_live)');
      else if (t) { t.sent = false; liveTo(t); }
    }));
  // the stores of dumps that are no more (each dump opened keeps one in the workspace's state)
  // the kept view of a dump that is not on the disk (make clean, then make sim) stays 30 days from when it was first missed (it was
  // deleted at the next start of the window: review 2026-11-22)
  const gone = Object.assign({}, ctx.workspaceState.get('storesGone') || {}), now = Date.now(); let changed = false;
  for (const k of ctx.workspaceState.keys()) { if (!k.startsWith('store:')) continue;
    try { if (fs.existsSync(vscode.Uri.parse(k.slice(6)).fsPath)) { if (gone[k]) { delete gone[k]; changed = true; } continue; }
      if (!gone[k]) { gone[k] = now; changed = true; } else if (now - gone[k] > 30 * 86400e3) { ctx.workspaceState.update(k, undefined); delete gone[k]; changed = true; }
    } catch (e) { log(`the store of ${k}: ${e.message}`); } }
  if (changed) ctx.workspaceState.update('storesGone', gone);
  const timer = setInterval(liveCheck, 1500); ctx.subscriptions.push({ dispose: () => clearInterval(timer) });
  liveCheck();
  return { events: EVENTS.event, tabs: () => [...TABS], vcdOf, problems: uri => DIAG.get(uri) || [], svaCandidates, locateSva };   // for the tests (vscode/test)
}
function deactivate() { for (const t of TABS) t.dispose(); }
module.exports = { activate, deactivate };
