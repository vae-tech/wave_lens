"""Global review 2026-11-22, the VS Code extension (area VC): vscode/extension.js run in node over the fake vscode
(tests/unit/vscode_fake.js). Each test catches a bug of the review's report and is an expected failure until it is fixed."""
import glob, json, os, shutil, subprocess, unittest

from . import helpers as H

NODE = os.environ.get('WAVELENS_NODE') or shutil.which('node') or next(iter(sorted(glob.glob(os.path.expanduser('~/.vscode-server/bin/*/node')))), None)
FAKE = os.path.join(H.ROOT, 'tests', 'unit', 'vscode_fake.js')
EXT = os.path.join(H.ROOT, 'vscode', 'extension.js')
SVA = os.path.join(H.ROOT, 'bin', 'linux-x86_64', 'sva')

# VC-02: run #2 seen before (its header kept), then #1 and at once #2 asked: the page keeps the later ask, the host the later answer
RACE = r'''
const fs = require('fs'), path = require('path'), cp = require('child_process');
const [F, ext, dir, sva] = process.argv.slice(1).map((x, i) => (i ? x : require(x)));
const dump = path.join(dir, 'tb.vcd'), store = path.join(dir, 'gs'); fs.mkdirSync(store);
const vcd = mul => { let s = '$timescale 1ns $end\n$scope module tb $end\n$var wire 8 " cnt [7:0] $end\n$upscope $end\n$enddefinitions $end\n#0\nb0 "\n';
  for (let c = 1; c < 200; c++) s += `#${c * 10}\nb${((c * mul) & 255).toString(2)} "\n`; return s; };
for (const [mul, name] of [[1, 'one'], [3, 'three']]) { fs.writeFileSync(dump, vcd(mul)); cp.execFileSync(sva, ['runs', 'keep', dump, '--name', name]); }
const h = F.host({ ext, dir: store, config: { lazy: 'always', sva }, workspaceState: new Map(), vscode: { ProgressLocation: { Notification: 15 } },
  window: { withProgress: (o, f) => f({ report() {} }, { onCancellationRequested() {} }) } });
F.run(async () => {
  const T = await h.tab(dump), rdir = path.join(dir, '.wavelens-runs');
  await T.send({ type: 'source', id: 1 });
  await T.send({ type: 'runs', op: 'open', id: 2, run: 2, dir: rdir });
  await T.send({ type: 'runs', op: 'open', id: 3, run: 0 });
  await Promise.all([T.send({ type: 'runs', op: 'open', id: 4, run: 1, dir: rdir }), T.send({ type: 'runs', op: 'open', id: 5, run: 2, dir: rdir })]);
  await T.send({ type: 'codes', id: 6, codes: ['!'], rid: 1, from: 0, to: 60000, lod: 1000 });
  const vals = t => String(t || '').split('\n').filter(l => /^b/.test(l)).slice(1, 4);
  const file = JSON.parse(cp.execFileSync(sva, ['runs', 'list', '--dir', rdir, '--json'], { encoding: 'utf8' })).runs.find(r => r.id === 2).file;
  const want = cp.execFileSync(sva, ['vcd', path.join(rdir, file), '--codes', '-', '--from', '0', '--to', '60000', '--lod', '1000'], { input: '!', encoding: 'utf8' });
  return { pageShows: T.reply(5).name, got: vals(T.reply(6).text), want: vals(want), error: T.reply(6).error || null };
});
'''

# VC-07: Copy link of a tab gives the dump's name ("tb.vcd#t=…"); followed from a file that is not beside the dump, its tab open
LINK = r'''
const fs = require('fs'), path = require('path');
const [F, ext, dir] = process.argv.slice(1).map((x, i) => (i ? x : require(x)));
const L = require(path.join(path.dirname(ext), 'links.js')), dump = path.join(dir, 'sim', 'out', 'tb.vcd'), cmds = {}, msgs = [];
fs.mkdirSync(path.dirname(dump), { recursive: true }); fs.writeFileSync(dump, '$enddefinitions $end\n#0\n');
const h = F.host({ ext, dir, workspaceState: new Map(), workspace: { workspaceFolders: [{ uri: { fsPath: dir } }] },
  window: { showWarningMessage: async m => { msgs.push(m); } },
  vscode: { commands: { registerCommand: (id, f) => { cmds[id] = f; return { dispose() {} }; }, executeCommand: async () => {} } } });
F.run(async () => {
  const T = await h.tab(dump); let ran = 0;
  await T.send({ type: 'ready', shown: 1, total: 1 });
  const t = setInterval(() => { for (const m of T.said.splice(0)) if (m.type === 'run') { ran++; T.send({ type: 'result', rid: m.rid, results: [{ op: 'goto', t: 5000 }] }); } }, 20);
  await cmds['wavelens.goto'](L.linksOf('see tb.vcd#t=5ns')[0], dir);
  clearInterval(t); T.close();
  return { ran, msgs };
});
'''

# VC-01, VC-04 (B-70, B-72): wavelens.sva of another machine, and a small FST of a long run
SVA_LAZY = r'''
const fs = require('fs'), path = require('path'), cp = require('child_process');
const [F, ext, dir, sva, setting] = process.argv.slice(1).map((x, i) => (i ? x : require(x)));
let s = '$timescale 1ns $end\n$scope module tb $end\n$var wire 1 ! clk $end\n$upscope $end\n$enddefinitions $end\n#0\n0!\n';
const N = setting === 'long' ? 3200000 : 400, parts = [s];
for (let c = 1; c < N; c++) parts.push(`#${c}\n${c & 1}!\n`);
fs.writeFileSync(path.join(dir, 'tb.vcd'), parts.join(''));
cp.execFileSync(sva, ['fst', path.join(dir, 'tb.vcd'), '--no-types', '--quiet']);
const fst = path.join(dir, 'tb.fst'), h = F.host({ ext, dir, extensionPath: path.dirname(ext), config: { sva: setting === 'away' ? 'C:\\tools\\sva.exe' : sva },
  workspaceState: new Map(), vscode: { ProgressLocation: { Notification: 15 } },
  window: { withProgress: (o, f) => f({ report() {} }, { onCancellationRequested() {} }) } });
F.run(async () => {
  const T = await h.tab(fst);
  await T.send({ type: 'source', id: 1 });
  const r = T.reply(1);
  return { size: fs.statSync(fst).size, lazy: !!r.lazy, error: r.error || null, text: (r.text || r.url || r.src) != null };
});
'''

# VC-09 (B-77): what of a log is a link
LOG = r'''
const [F, ext] = process.argv.slice(1).map((x, i) => (i ? x : require(x)));
const L = require(require('path').join(require('path').dirname(ext), 'links.js'));
F.run(async () => ['Elapsed time: 3.2 s', 'CPU time: 1.1 s', 'speed 301.2 ns/s', 'time: 5 ns', '@ 1234 ns',
  '"my sims/out/tb.vcd"#t=5ns', 'проект/tb.fst#t=1us'].map(t => L.linksOf(t).map(l => l.dump || l.ps)));
'''

# the kept view of a dump that is gone (make clean): 30 days
STORES = r'''
const path = require('path');
const [F, ext, dir] = process.argv.slice(1).map((x, i) => (i ? x : require(x)));
const key = 'store:file://' + path.join(dir, 'gone.vcd'), old = 'store:file://' + path.join(dir, 'old.vcd');
const st = new Map([[key, { a: 1 }], [old, { a: 2 }], ['storesGone', { [old]: Date.now() - 31 * 86400e3 }]]);
const h = F.host({ ext, dir, workspaceState: st });
F.run(async () => { await new Promise(r => setTimeout(r, 50)); return { gone: !!st.get(key), old: !!st.get(old) }; });
'''


class Review(unittest.TestCase):
    def node(self, script, d, *more):
        r = subprocess.run([NODE, '-e', script, FAKE, EXT, d, *more], capture_output=True, text=True, timeout=120)
        self.assertEqual(r.returncode, 0, r.stderr)
        return json.loads(next(x for x in r.stdout.splitlines() if x.startswith('RESULT'))[6:])

    @H.needs(NODE, 'node (or VS Code\'s, ~/.vscode-server/bin/*/node)')
    @H.needs(os.path.isfile(SVA), 'bin/linux-x86_64/sva')
    # fixed: B-69
    def test_two_runs_asked_at_once_read_the_run_shown(self):
        """VC-02: the reads of signals come from the run the page shows, not from the one whose answer came last."""
        with H.tmp() as d:
            o = self.node(RACE, d, SVA)
            self.assertEqual(o['pageShows'], '#2 three')
            self.assertEqual(o['got'], o['want'], 'the values of run #2 (or an error that says the waves are another file\'s)')

    @H.needs(NODE, 'node (or VS Code\'s, ~/.vscode-server/bin/*/node)')
    # fixed: B-73
    def test_copy_link_goes_to_its_open_tab(self):
        """VC-07: "tb.vcd#t=5ns" (Copy link of the tab of sim/out/tb.vcd) in a file of the workspace's root goes to that tab."""
        with H.tmp() as d:
            o = self.node(LINK, d)
            self.assertEqual(o['msgs'], [])
            self.assertEqual(o['ran'], 1, 'the goto reached the tab')

    @H.needs(NODE, 'node (or VS Code\'s, ~/.vscode-server/bin/*/node)')
    @H.needs(os.path.isfile(SVA), 'bin/linux-x86_64/sva')
    def test_the_sva_of_another_machine_and_a_small_fst_of_a_long_run(self):
        """B-70: wavelens.sva a Windows path on a Linux host: the bundled one. B-72: an FST under the size limit of 3.2 million
        changes is read as it is needed, a short one whole."""
        for setting, lazy in (('away', False), ('long', True), ('short', False)):
            with self.subTest(setting), H.tmp() as d:
                o = self.node(SVA_LAZY, d, SVA, setting)
                self.assertLess(o['size'], 4 << 20)
                self.assertEqual((o['error'], o['lazy'], o['text']), (None, lazy, True), o)

    @H.needs(NODE, 'node (or VS Code\'s, ~/.vscode-server/bin/*/node)')
    def test_the_links_of_a_log(self):
        """B-73, B-77: no link of an elapsed time or a speed; a dump's path in quotes, or with letters of another script."""
        with H.tmp() as d:
            self.assertEqual(self.node(LOG, d), [[], [], [], [5000], [1234000], ['my sims/out/tb.vcd'], ['проект/tb.fst']])

    @H.needs(NODE, 'node (or VS Code\'s, ~/.vscode-server/bin/*/node)')
    def test_the_kept_view_of_a_dump_that_is_gone(self):
        """B-77: kept 30 days from when the dump was first missed."""
        with H.tmp() as d:
            self.assertEqual(self.node(STORES, d), {'gone': True, 'old': False})
