# WaveLens — interactive waveforms in one HTML file

By [vae-tech](https://github.com/vae-tech) · MIT · [changes](CHANGELOG.md)

WaveLens opens a simulation dump (VCD or FST) or a [WaveDrom](https://wavedrom.com) diagram as an interactive wave
viewer, checks SystemVerilog assertions over it, and saves the lot as one self-contained HTML page that you can mail,
archive or attach to a review. The viewer is one JavaScript file and one stylesheet (the assertions and the bus
transactions are three plugin scripts more, inlined into a page): no build step, no server, the pages open from `file://`.

![The APB example in the dark theme: viewer bar, waves, numbered bookmarks and arrow labels in their own lanes](docs/img/hero.png)

**The demo**: [`docs/axi4.html`](docs/axi4.html), an AXI4 system (master, crossbar, RAM, registers) with its single accesses
and bursts read as transactions, assertions with `throughout` and `intersect`, bookmarks in lanes of their own and the gaps cut to where the
bus is busy. The guides' index, [`docs/guides/index.html`](docs/guides/index.html), shows each of these features on a
viewer of that example of its own, set up for it, with its guide; the [`index.html`](index.html) at the top sends a
reader there (the root of the project's site).

- **A wave window in the browser**: zoom, two cursors, measured ranges, fuzzy find, the hierarchy, bus widths and buses
  bit by bit, a signal twice in two forms (hex and a step plot), a Modules tree that keeps only the modules you pick, your groups and order, clock cycles, undo, bookmarks and
  arrows with notes (in a config at
  an event: `"at": {"signal": "state", "value": "ERROR"}`, the build finds the time); markers with the Δ between them
  measured, in time and cycles, against a bound (a latency requirement drawn red when it is not kept); a link to a moment
  (`page.html#t=…&sel=…`, and the times in a VS Code log or terminal as links); your own keys; a log
  under the waves of what was read and what went wrong (a JSON file's error at its line and column), the dump's busiest
  signals and the ones that never change.
- **SystemVerilog assertions** bound to instances, evaluated over the dump (in the page and by a CLI for CI), every
  attempt drawn on the waves, a failure taken apart step by step; found by name, signal, instance or state (`@PREADY is:fail`).
- **Expressions**: a list of conditions like the assertions', their matches marked on the waves and stepped through, the
  waves cut to them (✂), measured (⟷: arrows from match to match or over each, with their time and the edges of a
  signal counted in them, a clock's cycles).
- **FSM states by name on a Questa VCD**: the design's types from Questa (a Tcl script in `vsim`) or Verilator, by
  path, so every state bus has its own names and a packed struct its fields; the FSMs as a tree beside the waves, Only
  them or added to your view, each with its states, its changes and a diagram of them (a click: the next time it happens;
  [the guide](docs/guides/types.html)).
- **Bus transactions**: AXI, AXI-Stream, APB, AHB, Avalon, Wishbone and OBI ports found by their names and drawn as
  transfers, and a list of them (CSV); **two runs compared** signal by signal: the red bands, a key that flips the waves between the runs,
  both over each other; and their assertion results (`sva diff --results`: new, gone, moved failures, covers lost); **the runs
  kept** of a dump in VS Code (Runs…: keep this one with a name, tags, a comment; compare with one, or all, over the waves in
  sight or a span — a test case: the run's case of that name, wherever it is in it; only that window of the run read; or open
  them one after another, nothing compared; a slice's span put on other waves; `sva runs`, `wave_runs`).
- **Pictures for documents**: PNG, SVG and WaveDrom out of any window, long idle stretches cut out, a static
  WaveDrom-style SVG next to the viewer.
- **VS Code over Remote-SSH or WSL**: a dump on the Linux host opens in a tab, nothing else installed there
  ([installing it](#the-vs-code-extension)).
- **Scripts and AI agents**: whatever the buttons do, a command does by name — from the console, `tools/viewedit.py`
  or an MCP server, live in an open page, into the page's file or into its config (a rebuild keeps them); a PNG of each
  view without a browser open (`tools/pageshot.py`); warnings at the build for what the page would not show; one call from
  a moment to what to look at (`wave_explain`: a match, an assertion's failure, a difference); what the other signals do round
  an expression's matches (`wave_around`: a window of cycles before / after each, the cycles from a match to each signal's change, a page cut round them);
  every occurrence of events — expressions, a signal's edges or values, assertion failures — in one call (`wave_events`: N cycles before and M after
  each as a string per signal, the shapes the windows take over the whole dump, a cursor to go on, a page cut to them); an FSM's coverage in CI
  (`tools/fsmstats.py --strict`); a GTKWave save file as a view (`mkconfig.py --gtkw`); JUnit and PNGs from the build of a
  page (`mkhtml.py --junit --png`).

## Try it in a minute

Clone or download the repository; the commands run from its root.

1. **Nothing to install**: open [`wavelens/viewer.html`](wavelens/viewer.html) in a browser and drop a `.vcd` or an `.fst`
   on it (a large one is read as it is needed).
2. **A page to keep or send** (Python ≥ 3.9, standard library only):

   ```sh
   python3 -I tools/mkconfig.py work/my.vcd --out work/my.config.json   # every signal of the dump, a file you can edit
   python3 -I tools/mkhtml.py --config work/my.config.json --out work/my.html
   ```

   Open `work/my.html`: it is the whole viewer and the waves in one file. With `make`: `make html WAVES=work/my.vcd`.
3. **The examples** (Verilator ≥ 5): `make examples`, then open `out/examples/apb/apb.html` — an APB, an AXI-Lite and
   a UART FSM testbench with their assertions, one of them deliberately wrong.

A WaveDrom diagram in your own page needs the two files of `wavelens/` ([the WaveDrom guide](docs/guides/wavedrom.html)):

```html
<link rel="stylesheet" href="wavelens/wavelens.css">
<script src="wavelens/wavelens.js"></script>
<script type="application/wavedrom">
{ "signal": [ { "name": "clk", "wave": "p....." }, { "name": "d", "wave": "x.34.x", "data": ["A", "B"] } ] }
</script>
```

## The VS Code extension

For dumps on a Linux machine you reach from VS Code over **Remote-SSH** or **WSL** (VS Code ≥ 1.80 on your side, a
Linux x86-64 host). The extension is installed on the host; nothing else is needed there.

1. The package comes with the clone: `bin/wavelens.vsix`, the build of the version. To pack the tree as it is now (Python
   only, no node / npm):

   ```sh
   make vsix                       # -> out/wavelens.vsix (+ wavelens-<version>.vsix); without make: python3 -I tools/mkvsix.py
   ```

2. Connect VS Code to the host (*Remote-SSH: Connect to Host…* or *WSL: Connect to WSL*) and open the folder of
   your dumps.
3. In a terminal of that **remote** window (where the `.vsix` is, or copy it there):

   ```sh
   code --install-extension bin/wavelens.vsix --force   # --force: over an older version
   ```

   or Extensions → `…` → *Install from VSIX…* while connected. Then *Developer: Reload Window*.
4. Check: the Extensions view lists **WaveLens** under the host's name (*SSH: …* / *WSL: …*), not under *Local*.
   A right click on a `.vcd` / `.fst` in the Explorer → **Open in WaveLens**.

The extension of before the rename goes with `code --uninstall-extension wavefw.wavefw`. Settings, what the tab does
and an agent live in the tab: [the VS Code guide](docs/guides/vscode.html).

## Requirements

| To | You need |
|---|---|
| open a page, or a VCD / FST in `wavelens/viewer.html` | a browser from 2023 on (Chrome / Edge 111, Firefox 113, Safari 16.2) |
| make pages from dumps (`tools/*.py`) | Python ≥ 3.9, standard library only |
| read an FST with the tools | the `sva` CLI committed in `bin/linux-x86_64/` (static, any Linux x86-64; the tools find it; it reads the FST's parts, the signals asked), or GTKWave's `fst2vcd` (the whole text) |
| turn a VCD into an FST (FSM states kept) | the `sva` CLI: `sva fst tb.vcd` writes `tb.fst`; in VS Code *Convert to FST* on a `.vcd` |
| compare two runs in the shell or in CI, cut a window out of a dump | the `sva` CLI: `sva diff a.vcd b.vcd [--map …] [--segment tb_test] [--junit diff.xml]` (streamed: dumps of hundreds of MB), `sva vcd x.vcd --from T --to T --signals …`; the runs kept: `sva runs keep tb.vcd --name golden`, `sva runs diff tb.vcd --from T --to T` |
| check assertions from the tools or in CI (`mkhtml.py --sva`, `mkconfig.py --sva`, `sva eval`) | the `sva` CLI: `bin/linux-x86_64/sva`, on Windows `bin/windows-x86_64/sva.exe` (both in the VS Code package too). Without it a page still evaluates its assertions in the browser |
| build the examples | Make and Verilator ≥ 5 |
| state names on a VCD from the design's types | Questa (`tools/questa/wavelens_types.tcl` in `vsim`) or Verilator ≥ 5 (`tools/svtypes.py verilator`) |
| the VS Code extension | VS Code ≥ 1.80; the package (`bin/wavelens.vsix`) is for a Linux x86-64 host of Remote-SSH / WSL |
| change the code | [DEVELOPMENT.md](docs/DEVELOPMENT.md): Rust for the assertion engine, Playwright for the tests |

## Documentation

**Guides** with pictures (HTML: open [`docs/guides/index.html`](docs/guides/index.html) from a clone):

| Guide | |
|---|---|
| [From a dump to a page](docs/guides/pages.html) | `make html`, the generated config and what to edit in it, views, FSM names, structs, themes |
| [State names and structs](docs/guides/types.html) | a VCD's FSM states and structs from the design's types: Questa's `describe` or Verilator, by path |
| [The viewer](docs/guides/viewer.html) | the bar, zoom, cursors, edges, ranges, find, hierarchy, groups, cycles, bookmarks, undo, save |
| [Modules](docs/guides/modules.html) | the tree of the modules: go to one, keep Only the ones you pick |
| [Compare two runs](docs/guides/compare.html) | a second dump over the first: where they differ, step by step |
| [Gaps](docs/guides/gaps.html) | the idle stretches cut out of a picture, WaveDrom or the waves themselves, live |
| [Assertions (SVA)](docs/guides/sva.html) | bind, read the attempts, why one failed, find them by name, signal or state, edit and run again, reports for CI |
| [Bus transactions](docs/guides/buses.html) | the ports found by their names, drawn as transfers |
| [WaveDrom](docs/guides/wavedrom.html) | diagrams in your own page, the supported subset and the extensions |
| [VS Code](docs/guides/vscode.html) | the extension over Remote-SSH or WSL |
| [Runs](docs/guides/runs.html) | VS Code's Runs panel: runs kept by hand, shown in the tab, compared over a window, slices |
| [Large dumps in VS Code and in a browser](docs/guides/large.html) | a dump of gigabytes read by the window, in the VS Code tab or by a page itself: summaries, exact windows, assertions by the CLI, the sva program |
| [Keys, menus and the bar](docs/guides/keys.html) | where the keys go, the boxes after g z y [ ], the right button's menu, the bar, your own keys, VS Code, all the keys |
| [Commands and scripts](docs/guides/commands.html) | the viewer's commands from the console, a script or a live page |
| [cocotb tests](docs/guides/cocotb.html) | a test marks up its own waves on Verilator or Questa, each test apart, PASS or FAIL with the expected value |
| [AI agents (MCP)](docs/guides/mcp.html) | the MCP server: questions about a dump, a page marked up for a person |

**Reference**: [`docs/USAGE.md`](docs/USAGE.md) has every setting, key, option and format;
[`docs/index.html`](docs/index.html) the attributes, settings and API with live examples;
[`docs/sva/LANGUAGE.md`](docs/sva/LANGUAGE.md) and [`ENGINE.md`](docs/sva/ENGINE.md) the SVA subset and the evaluator;
[`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) the layout, the build and the tests.

## Examples

[`apb`](examples/apb), [`axi_lite`](examples/axi_lite), [`fsm`](examples/fsm) and [`axi4`](examples/axi4) each have a testbench, a
hand-written config, assertions (one deliberately wrong, so a failure trace shows) and a README; `make example EX=<ex>`
builds its VCD, FST and two pages: `<ex>.html` from the config and `<ex>_all.html` from the whole hierarchy.
[`demo`](examples/demo) is the Manchester transmitter behind [`docs/index.html`](docs/index.html) (`make demo`); `axi4` is
also the demo page [`docs/axi4.html`](docs/axi4.html).
[`cocotb_apb`](examples/cocotb_apb) is an APB3 slave under five cocotb tests on Verilator or Questa: each test marks up its own
waves, with `TEST_CASE` and `TEST_STEP` in the testbench and PASS or FAIL with the expected value on bookmarks (`make cocotb`,
`make cocotb SIM=questa`).
[`test_video`](examples/test_video) binds the checkers of a CoaXPress device IP
([CoaxPress-RTL-core](https://github.com/vae-tech/CoaxPress-RTL-core), its PyUVM test `test_stream_video`) to its
stream-video dump, which is not in git: with your `test_stream_video.fst` next to the config,
`make html WAVES=examples/test_video/test_stream_video.fst`.

## Building

`make` alone lists the targets; build products go to `BUILD` (default `out/`, git-ignored).

```sh
make wavelens        # wavelens/wavelens.js from wavelens/src/*.js (after editing them)
make sva-build       # the SVA engine: the native CLI, wavelens/sva.wasm.js and wavelens/fst.wasm.js
make vsix            # the VS Code extension: out/wavelens.vsix and wavelens-<version>.vsix (no node / npm needed)
make check           # the gate before a commit: the engine's tests, the unit tests, every page in a browser
```

## License

MIT. The third-party checkers in `tests/sva/third_party/` and stock WaveDrom in `tests/vendor/`
keep their own licences.
