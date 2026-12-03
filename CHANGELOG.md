# Changelog

Versions have two numbers, `MAJOR.MINOR`. A version is a merge into `dev` (tagged `dev/vMAJOR.MINOR` there),
published as one commit of the public branch `master` tagged `vMAJOR.MINOR`; the work in between lives on a branch. The version is in `VERSION`, in `wavelens.js` (`WaveLens.version`) and in what the `sva` CLI writes
into a report; `make unit` checks that they agree with the top entry here (DEVELOPMENT.md § Versions). The tags of
0.1–0.8 were put on the commits that ended those stages, after the fact.

## 0.74 — 3 December 2026

The review of 2026-12-02 (the last week's features, the measures first) fixed: 18 bugs, the API / MCP items, the docs and
their pictures, the tests (docs/reviews/review-2026-12-02-global).

- The measures: a live page's measures reach an agent in ns (`view_edit`), as everything else; a bus counted through x / z
  values counts every change; a count with a line break is refused in words (a state holding one keeps the other
  expressions); a large dump's counted signal is read before the command answers, and one too busy to read whole says why
  (`count_error`, `⚠ count:`), not "?" for good — two such counts each in turn; compared with B shown, a signal B has not
  got is said, not counted as 0; the mean keeps its fraction (`12.5 ps`); a string, a real or a data row counts its changes;
  **ƒ row** off turns a measure off; a kept count that no longer resolves lets the rest change; the markers, Δ and bookmarks on
  a row ƒ follow its text; a last match that holds at the dump's end is drawn but left out of the numbers; arrows too short
  to draw are said in the lane; Highlight dims the arrows with their row; a mark's label goes under a lane of arrows.
- `wave_find` measured: a stretch the window cuts is listed, left out of the numbers and named (`measures.cut`); its pages go
  by `measures_next_from` (a stretch never split); past the engine's million matches `measures.truncated`; `measure` /
  `count` with `signal` refused; a select counted is named with its bits.
- The commands: a row ƒ (`ƒ <text>`) is a signal of `select`, `hide`, `paint`, `marker`, `bookmark`; `rows` leaves out a
  plugin's rows (a bus decoder's ports were "modules"); `limit`, `offset` and `own` of a wrong kind are refused (page, file
  and MCP); a list of names and signal sets together; `view_get`'s `scope` without `rows` refused; the MCP refuses `sva_bin`
  from an agent (the program it runs is its own). The file's twin counts by the dump's path and refuses `0` as the page does.
- The site's cards: a reload keeps no visitor's change and adds no marker twice, the Gaps button says what is shown, a chip
  lands on its card. The tools take the newer of the built and the committed `sva` CLI.
- A data value in hex ("0x40") between the two cursors changes by its difference (`+0x10`), not "+0"; the static SVG leaves
  out a gap's text the one before leaves no room for, as the page does; a long toast no longer covers the title.
- Docs: the measures in the README and the guides, the bar as it is (File ▾, the strip), `exprs`' keys, the count's lookup
  and its x / z rule, the MCP's arguments; the pictures made again.

## 0.73 — 1 December 2026

Measures on the expressions (roadmap 8, its first part): an arrow over an expression's row from match to match, or over
each, its time and the edges of a signal counted in it, in the page, the commands, the file's twin and the MCP.

- ⟷ on a line of the list of expressions measures it: an arrow in a lane of its own over its row ƒ (drawn) from each match to
  the next one's start, or over each match (**Measure** in the editor), its time on it; **Count** names a signal (offered as
  you type) whose edges each arrow counts in (start, end] — rise ↑, fall ↓, edge ↕ (either) or change × (a bus: its changes):
  `40 ns · 4↑aclk`, a shorter text on a short arrow. The line says how many, the shortest, the longest, the mean and the
  count's least and most; ≡ lists each match with its own. The times are the dump's: with the gaps on the waves an arrow is cut
  where the waves are, its time and its count stay whole. The saved picture and the static SVG draw them too.
- The command `expr` takes `measure` (`next`, `each`) and `count` (`"clk"`, `"clk:fall"`, `{signal, edge}`), answers `measures`
  {n, min, max, mean, count}; `expr_matches` lists the arrows (`measures`, `measures_total`); `tools/viewedit.py` (and the MCP's
  `view_edit`) keeps and checks them on a file; the state and a config's `"exprs"` keep them.
- The MCP's `wave_find` measures an expression in the dump itself: `measure`, `count` → `measures`, `measure_rows`
  [from, to, dt, count] (its matches as stretches: cycles one after another one stretch).
- The site's expressions demo measures two of them (`single` to the next, the RAM's stalls each), counting aclk.

## 0.72 — 1 December 2026

The review of 2026-12-01 fixed whole — the Modules panel (a node (top), the tree drawn in sight only), the MCP's and the
page's API for scopes and signals, Compare's signals only in B —, and the site's first page made a live viewer per
feature, the site light grey.

The MCP and the Python tools on a dump's scopes and signals (review 2026-12-01: B-23 … B-39 but B-29, M-01 … M-04, M-09).

- One tree of scopes from the reader's own `$scope` nesting (`dumpscan.py` `Dump.tree()`, a VCD and its FST alike): an
  escaped scope (`\gen.blk[0]`) is one scope in `wave_info`, `wave_signals` and a page of `mkhtml.py` (it was three trees),
  an empty scope is a scope, an unpacked array a scope of kind `array`.
- A `scope` the dump has not got is an error in every tool that takes one, its hint the scopes near it (or "X is a signal
  of the scope Y"), never signals; a dot at its end is dropped. A `*` / `?` pattern in `signals` stays under its `scope`
  (it answered every match of the dump; high), and the 200 it may stand for are counted there.
- New tool `wave_scopes`: the scopes under a scope with their kind, own and all signals, child scopes and changes; sort,
  depth, pattern, kind, paging. `dumpscan.py --scopes [SCOPE]` / `--signals [SCOPE]` print the same rows from a shell.
- `wave_signals` takes `own`, `of` (a signal: its scope's signals), `sort` (name, width, kind, changes, activity in a
  window), `desc`, `width`, `kind`, `aliases`, `from` / `to`, `count`. **Answers changed**: with a scope the answer also
  has `own`, `all`, `scopes`; `depth` counts the dump's scope levels (an array's element and an escaped name with a dot
  are their scope's own; `depth: 0` is refused, it answered `total: 0`); a list too long for one answer is cut where it
  fits (`next_offset`, `cut`) instead of refused; a bit of a vector declared bit by bit finds its vector.
- `wave_info` **answers changed**: its scopes breadth first over three levels (a wide third level hid second-level
  scopes), empty scopes listed, `scopes_total`, `depth`, `scopes_hidden`; `signals` without the events (`events: n`
  apart), `changes` a net under several paths once (`aliases: n`).
- `wave_find` / `wave_events`: a `signal` pattern of several is refused in words (a ValueError); `signals: "b [1]"` (the
  dump's own spelling of a bit) is one name.
- `dumpscan.py`: the rate "per µs" was 1000 times too small for a 1 ns dump (the page's log took it); a header cut off
  names the file; `b0001` then `b1` is no change (as the dump's FST says).

The review of 2026-12-01, the page's side: the Modules panel as commands, an API and a part of the state.

- The command `modules` (and its twin in `tools/viewedit.py`): the panel opened or closed, a module focused, its filters,
  the pane's order, its picked (`"all"`: past the 500 drawn) added to Picked; it answers what the pane lists, each row
  marked (picked, hidden, out of Only, missing, ≠, not read yet). `view.scopeTree()` and `view.scopeSignals()` give the
  tree and a module's list to a script.
- The state has a new key `"modules"` (`{open, module, filter, signals, submodules, sort?}`, `null`: closed): Save page,
  Load… and the page's edits open the panel so; ⟳, types applied and Forget keep the panel whole, its picked too.
- A signal set as an object wherever a command takes signals: `{"exact": [paths]}` or
  `{"scope", "own", "pattern", "width"}`.
- **Answers that changed shape**: `rows` calls a packed struct or union `"struct"` / `"union"`, no longer `"module"`;
  `rows` takes `scope`, `own`, `kind`, `sort`, and `view` (each row's place last: `"hidden"`, `"out"`, `"folded"`, and
  `in_view`); `view_get`'s `rows` always asks `view` (a fourth element on rows not in sight, and `in_view` at the top);
  `view_get`'s summary has `only`, `fsm` and `modules`; `select` and `goto` of a signal out of the view answer a `note`;
  a state's `only`, `fsm` or `modules` of another kind is refused, `only.modules` as a text is a list.
- Fixed: a second window from the pane took the first one's Picked (each window stores its view under a name of its own);
  Home / End in the pane's list; Only after a run that had none of its modules; Add to waves (a hidden or folded Picked, its
  counts, a divider named Picked, a name that is a module's too or holds a `*`); a window of a picked struct, or under Only
  with your groups by module; a picture of no signal; the commands' names by Maps and Sets (a list of thousands).

The rest of the review of 2026-12-01 (B-05, B-09, B-15, B-20, B-42; B-38 by design) and its tests T-02, T-04.

- Hide of a signal named as the module beside it (`tb.u0` both) hides that signal alone: the state's `hidden` keeps it as
  `"=tb.u0"` (`"tb.u0"` stays the module), in the page and in `tools/viewedit.py` alike.
- The Modules panel has a node **(top)** for the signals above every module, and opens on a dump with no scope at all (it
  said "no modules on these waves"); Only refuses it in words.
- The panel's tree draws only the rows in sight (a key in a filter of a 100 000-signal dump: 82–98 ms → 2–12 ms, ↓ in the
  tree 108 → 7 ms); a change of the signals pane draws the pane alone; a pick marks its rows without drawing the list again.
- Fixed: a double click on a signal of the pane did nothing (its first click drew the list again under the pointer, so no
  click and no double click came).
- Compare says what only B has ("· N only in B" in its toast and the ≠ button's tooltip, their paths in the log, `onlyB` in
  the answer of the command) when these waves are their dump whole (opened in a page, the VS Code tab); a page made of a
  dump by the tools is a view, a pick of its signals: there it says nothing of B's others.
- The AXI4 demo says over its viewer that the time axis is cut (gaps), with a button for the whole run and back.
- `sva fst` writes a `$var port` as the wire of its width, by design (an FST's port is an extended VCD's 3n+2 bits): a test
  says so instead of an expected failure.

The site's first page, a live viewer per feature; the site light grey.

- `docs/guides/index.html` shows what WaveLens does best, a section each — bus transactions, assertions, expressions, gaps,
  bookmarks and measures, find and highlight — with what to try, its guide, and a viewer of the same AXI4 run with that
  feature alone on it (`docs/guides/features.js`: built when it comes into sight; the ports as transactions and the
  channels' hues in the first only; the transactions listed; three checks on the first burst, compact, their steps and
  `$stable`'s arrow; the expressions' list; the gaps with a button for the whole run; nine bookmarks in colours, three
  arrows, two markers with a bound on their Δ, a span; the find `ready` masked and painted); then the guides.
- The guides are light grey, the viewer's light theme, whatever the system's scheme (`data-theme="light"` on every
  guide, `guide.css`); `data-theme="dark"` still makes them dark.

## 0.71 — 29 November 2026

The large dumps of the page tested in the gate and their structure made one: the review of 2026-11-28's tests and
architecture.

- One set of VCD rules for the page's two readers (the whole one and the one that reads a large dump as it is needed):
  the copies had gone apart seven times. The page refuses `#1e1` / `#1.5` as the tools do. The first and last time of a
  large dump are guessed cheaply and set by the walk, the axis moved and said when a guess was wrong.
- An opened dump is one object on its viewer (its File, its walk, its FST reader), handed to the next viewer of the same
  dump and released when another replaces it; the window of the waves says when the window it came from shows another
  dump or was closed (Follow then off).
- `sva vcd` of a VCD reads through an FST of it what wellen reads otherwise: a `$var port`, a shortreal, escaped UTF-8
  strings. A damaged FST header is an error in the CLI and the page, not a panic.
- Tests: the review's checks are smoke sections; new fixtures; `dump_picker` (Open… with a handle, a dump changed on
  disk); the guides' pictures in `make check` (twelve were stale: made again); `make browsers` runs the page in Firefox
  and WebKit (Firefox passes; not in the gate); the pictures wait for the fonts.

## 0.70 — 29 November 2026

Large dumps in the browser: a VCD and an FST opened in a page are read as they are needed, by the page itself; the Modules
panel lists the signals of a module; the waves open in a window of their own. Then a review of all three (38 bugs), fixed.

- A VCD of `lazyOpen` (64) MB or more opened in a page — Open…, dropped, `wavelens/viewer.html`, the site — shows every module
  and signal at once; one walk in the background cuts it into pieces and notes which signals change in each; a signal is read
  from its pieces only, a busy one as a summary that turns exact as you zoom in (the answers the VS Code tab gets from the
  CLI). An FST the same way in `wavelens/viewer.html`: the CLI's FST reader as WebAssembly (`sva/fstwasm` over `sva/fstpart`)
  in a Worker, reading the blocks it needs.
- The Modules panel: the signals of the module picked, a filter, Add to waves (your group Picked), Show / Hide, Window; the
  setting `modulesOpen` (`large`: open for a dump read as it is needed).
- File ▾ / Export ▸ **Open in a new window**: the waves in a second window, their time and cursor following both ways (its
  Follow box); a large dump goes with its File and the notes of its walk. The window takes the viewer's settings, keeps its
  bookmarks and view to itself, has no Save page; each window its own Follow; a window of a window reads the same file.
- The review's fixes: Questa's vectors glued to their code read by the rule of the whole reader (they went to the wrong
  signal); a window asked during the walk walks the file itself (it showed the waves cut short); a refused Open… leaves the
  dump on the screen and its walk as they were; a dump opened over a large one stops its walk and frees its pieces; a file
  that is no VCD is said at once; a file changed on disk is said with what to do; UTF-8 strings; `$dumpoff … $end` at the
  end; a long `$comment` at the end; `as` / `zs`; `#1.5`; a `$end` glued to a word; a dump far past 2^53 ps said (the tab hung);
  the analog scale over the whole dump; Follow without echo; a damaged FST said, not "unreachable", and no abort of the CLI;
  `.fst` in Chrome's picker; the site's links to `.md` files go to GitHub; the fonts' stylesheet holds no page.

## 0.69 — 28 November 2026

A demo for the project's site: an AXI4 system, live in the page, and the guides open with it.

- `examples/axi4`: a master, a crossbar, a RAM (single beats and bursts, AWREADY late, stalls) and a register block (SLVERR,
  an interrupt); sixteen transactions with idle bus between them. `axi4.sva`: ten checks and two covers bound to the master —
  single beats and bursts, `throughout`, `intersect`, `within` — one failing on purpose. The config puts eight bookmarks at
  their events in lanes over and under their signals, colours the channels in two close hues (writes blue, reads green), marks
  the expressions "single" and "burst" and cuts the gaps to "bus busy".
- `docs/axi4.html`, its page on the site (light grey whatever the system's scheme); `docs/guides/index.html` opens with the
  same viewer, then the guides; `index.html` at the top sends the site's root there.

## 0.68 — 24 November 2026

The times of a simulator's log on large dumps, checked on a 1 GB dump of a random APB / AXI4-Lite testbench (every print against
the exact time): the links, the page and the CLI gave no wrong time or value; what led to "the wrong place" is fixed, and one
wrong value of the MCP server.

- MCP: a time given as a plain number of ns at a large time was a hair before the dump's edge (the values before it, its `t`
  looking right); a text of 16 digits lost the last one; `wave_cut` refused such numbers; `wave_info` failed on a dump whose
  clock has more changes than the server holds (now its period estimated from its count); `wave_explain`'s window by the
  time asked.
- Log links in VS Code: every digit kept (16 of them); `1,234,500 ps` one time; a length after `period`, `timeout`, `by` … or in
  a line with an `@` / `at` / `time=` time is a duration, no link; `@ 1234:` with no unit in the dump's `$timescale` (the
  setting `wavelens.logTimeUnit`); Questa's `/tb/dut/u` a signal; a link with no dump goes to the tab used last, or asks.
- The page: a link whose signal is none goes to its time all the same, said; on a large dump a link onto a busy signal zooms
  in until its value is read; the cursor on a change shows the value before it in the column's title (what a `$display` at
  that edge printed), the value underlined dotted; a time typed past the waves is said with its unit, `@ 1234 ns` pasted taken.

## 0.67 — 23 November 2026

The gaps reviewed from one complaint, "I press Gap and nothing happens": every way of turning them on now says what came of
it, or why nothing is cut; their clock is found where it was missed; 28 bugs fixed.

- What came of it: ✂ on an expression, its "gaps", the bar's Gaps and `gv` say the gaps and the time kept, or why there are
  none — idle in cycles of the clock and as a time, the longest stretch (`no gaps (✂ 1): nothing idle for 16 PCLK (160 ns),
  the longest is 50 ns — idle on the bar`), or keep with no room; the band under the axis, the readout, the panel's head and
  the commands' `cut.why` say it too; zoomed with no gap in sight, `f shows them`; a jump to a match or a difference inside a
  gap is said.
- Their clock: on a large dump (VS Code) a clock by its name before it is read, and one held in part by its summary (none was
  found: a cycle was a fortieth of the dump); a clock ticks — an enable named `clk_en` is none, a signal that ticks though
  not named so (`ck`) is one; a clock stopped through a stretch cuts it; no clock: a cycle is the middle step between the
  changes, the same on every page.
- ✂ on a line never true or with an error turns nothing on and says so (an error's ✂ cannot be pressed); turning the gaps off
  (`gv`, the bar's ✕ and Gaps, an expression followed off or deleted) goes back to what they were before, the pictures' too;
  ✂ ended by a change of the gaps is one step of undo; rows whose read failed cut nothing.
- A compare's B shown values the expressions on its rows; its differences are never in a gap. WaveDrom of a cut that starts with
  a gap keeps the clock's `p`; a static figure of a window cuts as the viewer; idle or keep as a time on waves with no time is
  refused; keep 0 without a clock keeps an instant between two gaps; the panel's head says the bookmarks kept beside the matches.
- The `gaps` and `expr` commands answer the same live, in a file and over MCP: `view: true` turns them on, `keep: [2, 4]`,
  `missing` in a file, `reset` a boolean, a clock by its name only; `view_get` says `follow` as the command; the pages
  `wave_around` and `wave_events` write keep exactly the windows of their answer for matches of one cycle.

## 0.66 — 22 November 2026

The project reviewed as its user meets it: 85 bugs found, 84 fixed — wrong answers shown as right first; the MCP tool
`wave_events` gives every occurrence of events with the cycles round each; the gaps keep another number of cycles before
than after; an FST is read by its parts.

- Compare: `sva diff --from --to` (VS Code's Compare over the window, `wave_diff`) said "equal" for a window that differs
  throughout when nothing changes inside it; with `--segment --align` a longer case of B hid A's later cases. The window is
  `[from, to)`, as the page's; the longer run's tail is said; the page refuses a B with no value change, as the CLI.
- Assertions and expressions: a bus, a select or a `{…}` wider than 64 bits is an error where it stands (it was valued on its low
  64 bits); a select by the declared range (`[0:7]`); a checker's parameter takes the instance's value (`sva eval --param NAME=V`); a
  clock-sampled view's Evaluate and Apply sample just before the edge (passes turned into failures); a real or a string refused; a
  packed struct and its fields by their names (`pkt.crc`); an enum label: the error says the number; attempts of a window's view
  start after what `$past` looks back over.
- Buses: a signal that never changes is read on a built page too (writes with `PWRITE` tied high were listed as reads); a packet's
  beats; a vector `psel`; an APB access begun before the dump; AHB BUSY; an Avalon burst write; a clock of another name.
- The page: typed times with a unit exact (`1.005us`), the cursor's field to its last digit; a rebuilt page's bookmarks against this
  browser's, yours kept; an edit of `viewedit.py` or an agent changes only what it names (it wiped what you did since); bits in
  a group, undo after ⟳, two tabs of one page; a VCD and its state dropped together; a WaveDrom export says the changes it has no
  cell for; `dumpBudget` leaves out the busiest signal, not the rest; times finer than 1 ps; strings without VCD escapes.
- Readers: a VCD cut off at its end (the simulation still writes it) is read up to the cut by `sva` too; what its reader refuses
  or misreads (`$timezero`, two widths of a code) goes through an FST, said; a fs timescale.
- Tools: cocotb marks of several test modules in one file (only the last one's were kept), `@wl.test()` over
  `@cocotb.parametrize`; `mkconfig --update --map` renames everywhere; `viewedit --config` knows the signals; lint
  `view-past-dump` and `marks-other-run`.
- MCP: `wave_page` writes over no file but a page of its own and keeps the person's marks; a live page acknowledges a command,
  else the edit goes to its file; `*` patterns in `signals`; either words for an edge; memory bounded (`WAVELENS_MCP_CHANGES`).
- VS Code: two runs opened one after the other (one shown, the values of the other); a `wavelens.sva` of another machine passed
  over; "changed on the disk" stays lit; a small FST of a long run read as it is needed; Copy link leads to the dump's tab; a
  dump's kept view stays 30 days after a `make clean`.
- MCP `wave_events`: every occurrence of events over the whole dump in one call (expressions, a signal's edges or values,
  assertions' results), each with a window of clock cycles round it, a string per signal; the shapes of the windows counted;
  `cursor`, `pick`, `out` a `.json` of every window or a page cut to them.
- The gaps: `gapKeep` `"before:after"` (`"2:4"`), the Gaps submenu's check box *before and after apart*.
- An FST by its parts: `sva vcd --counts`; the Python tools read its declarations, its counts and the signals asked, not the whole
  text (a 100 MB VCD's FST: `wave_info` in 5 s, the VCD 26 s).
- The gaps and the expressions, reviewed 21 November: 31 bugs fixed (a cut list of matches said; `wave_around`'s window edges, `end` and
  clock; keep 0 without a clock; follow's undo, its commas and its names); `wave_events`' own review: 16.

## 0.65 — 19 November 2026

One ⟳ reads everything again: the dump and every assertion file, changed or not, VS Code too; the gaps follow an
expression of the list as they follow a signal; the MCP tool `wave_around` tells how the other signals behave round
an expression's matches.

- Reload all (asked 2026-11-19): the bar's ⟳ and the key `R` read the dump again (the view kept), then every assertion file
  loaded, changed or not (edits on the page replaced by the file), and say it in one line (`view.reloadAll()`; a plugin adds
  its files to `view.extraReload`). In VS Code an assertion file picked through the host was a copy in memory, so ⟳ always
  said "no change": the tab now keeps the path of each file picked and the extension reads it again there (the message
  `reread`, only a path its own dialog gave).
- Gaps by an expression (asked 2026-11-19): **gaps** on a line of the Expressions list (the key `g`, or **Gaps by this signal**
  on its ƒ row) draws it as a row and cuts the gaps by its changes as by a signal's: idle and keep as set, the pictures,
  SVG, PNG and WaveDrom cut the same, a static SVG through `"gapSignals": ["ƒ <text>"]`; ✂ (its matches only) and gaps
  exclude each other. The command `expr {…, follow: true}`, on a page and in a file (`viewedit`); `view_get` says `follow`.
- MCP `wave_around`: an expression's matches (their start, end or both) with `before` / `after` cycles round them; the
  windows that touch merged, the rest gaps; per window the values and changes of the signals asked, per signal in how many
  windows it changed, its latency after the match in cycles (as `##n`), how long it held before, its values at the match;
  `out` writes a page with the expression's row and the gaps on the waves.

## 0.64 — 18 November 2026

Assertions edited where you look at them: ⟳ reads a file again from where Load file… read it, with no dialog; the
selected attempt shows what $past, $stable, $rose … read from earlier cycles, named on a line of its own over the row;
Edit the assertion… on its rows opens it in a box over the waves that stays open while you try.

- SVA, ⟳ from where the file came (asked 2026-11-18): **Load file…** keeps each file's handle (Chrome / Edge, the File System Access
  API; in IndexedDB per page) or, elsewhere, the File it read, so an assertion's ⟳ and Watch read it again with no dialog; a file built
  into the page, or one never loaded, is picked the first time as before (`SVA.pickFiles`, `SVA.source(name)`).
- SVA, the past on the waves (asked 2026-11-18): on the selected attempt (a static SVG: its focused one) a step's `$past(x[, n])`,
  `$stable`, `$changed`, `$rose`, `$fell` mark the cycle they read — a ring there and a dashed arc to the step's circle, up through a line
  of its own over the row (a lane, as a lifted bookmark's: `view.extraLanes`, a figure's `lanes`) where it is named (`$stable`, `$past 2`),
  on the step's row, the rows of the signals read and their copies; nested calls add up (`$rose($past(r))`: 2 back), a
  gated `$past` or a count that is no number is left out (`SVA.backCalls`). The step's tooltip says the cycle; **Why** shows the
  cycles before the attempt that they read as columns of their own (in italics).
- SVA, a floating editor (asked 2026-11-18): the right button on any row of an assertion's group on the waves — **Edit the assertion…**
  — opens its statement in a box over the waves, dragged by its head; **Apply** (ctrl+Enter) evaluates it again and keeps the box open
  (a bad text said there, the focus kept), its bindings with their counts, Evaluate / Unbind / Bind…, ⟳, Revert, **In the list**; the
  list follows at once; Esc closes it. **⧉ Float** in the editor under a line moves it there.

## 0.63 — 18 November 2026

Finding assertions: a search in the Assertions panel by name, signal, instance and state, the waves masked to what
it finds; three new guides (Runs, Large dumps in VS Code, Keys); the review of 2026-11-18 fixed: a compare carries its
A and its window, the runs' directory moved under a tab, the engine's list cut while it runs, your order per namesake.

- Finding assertions (asked 2026-11-18): the field ⌕ in the Assertions panel's head finds them by label (`apb_*`), by signal
  (`@PREADY`, `@*.u_apb.p*`: its name in the source or the full path it was bound to, no read of the dump), by instance
  (`in:*.u_dma*`) and by state (`is:fail pass vacuous cover assert assume unbound error capped running`), `a,b` either, `!x`
  not; the list, its Table and Failures show the matches (`3 of 14 match`), a word not understood is said under the field,
  results still missing say "still evaluating". **Mask** draws only the matches on the waves (over `svaShow`, a static SVG
  too); `]a [a` and Enter walk them; `/` in the panel, Esc; the right button on a signal: **Assertions on this signal**.
  Kept in this browser and in the saved state (`svaFilter`), the setting `svaFilter`, the command `sva {filter, mask}`
  (the matches; `tools/viewedit.py` writes it into a page, `view_edit` of the MCP); `svaShow` takes the same words as one text.
- New guides (review 2026-11-18): **Runs: keep, browse, compare, slice** (`docs/guides/runs.html`, N-01) — its pictures
  made by `tests/guide_shots.py` in a faked VS Code tab whose host is the real `sva runs` (`Tab`, `--only runs`);
  **Large dumps in VS Code** (`docs/guides/large.html`, N-02) — a 24 MB dump of a 100 MHz clock generated there, read
  by the window with the real `sva vcd --codes` and `sva eval` (`--only large`); **Keys, menus and the bar**
  (`docs/guides/keys.html`, N-03: the boxes after `z` and `]`, the menu's Range ▸, `--only keys`; viewer.html links to it,
  its own keys section not yet shortened). The three in every guide's top line.

- Your order of the rows (review 2026-11-18): a row's key is its name, the second of one name in a module `"valid#2"` —
  namesakes no longer torn apart or stuck (B-04, A-03; a 0.62 state with a name twice reads the second so); the command
  `order` moves a row of the dump, `sort` answers `orderDropped` (M-05); the order is of its sort: another sort,
  prefixes, a state of another sort with no order, another `groupOrder` drop it, said, and that sort again brings it
  back, kept in this browser meanwhile (B-21, B-22); `viewedit.py --from-page` takes the order (M-04).
- The scroll bar under the waves: on the screen when the viewer's own box goes on under it (B-18); the thumb's place
  maps the window's start onto the track left for it, flush right only at the end (B-19); the strip lets the last row
  have its clicks, the right button and the wheel, the track is its lowest 4 px (B-20); `layout` with `scrollbar`, kept
  in the state (M-07).
- Commands: `compare {off, mask}` keeps the mask; `view_get` says the mask and the scroll bar off (M-07); a rename of no
  group, a rename or a label that is an object refused; `viewedit.py set_state` keeps the runs' mode and window, the run
  shown and the order as the page does (M-08).
- Tests: the scroll bar's click at the track's middle and end, the strip, the scroll, the least thumb, `pointercancel`,
  the gaps, its own box, its setting from a config (T-01, T-07, T-08); `yi yI zz` (T-05); the moves' branches and a
  twin of the page and `viewedit.py` (T-09); three self-comparing checks of the Runs list (T-11); `nap` scales the waits
  for nothing to happen by `SMOKE_TIME_SCALE` (T-12).
- Docs: alt+↑ ↓ any row (D-09), a state's keys (D-11), **File ▾** and **⚙ ▾** for the old groups (D-08), the methods
  `moveOwn`, `renameGroup`, `setScrollbar`, `compareMask`, `compareOff`, `runsPickA/B`, the scroll bar in the help (D-16).

Review of 2026-11-18, the compare, the Runs panel and the VS Code extension:

- A compare carries what it is of (A-01): the window asked (B-01: Compare no longer lit right after a compare of a window
  the host rounds or B does not cover), its A (B-02: a saved compare of another A not drawn; a given one dropped by ⟳,
  said), whether it can be made again (M-02: a compare given whole lights no Compare, and Compare says why).
- The picks are one object (A-02): the later B wins, file or run (B-08); a failed compare keeps the pick (B-03); a failed
  open of A leaves no compare for the next ⟳ and A picked (B-09); a click on a B only picked keeps the compare (B-11); the
  run compared picked as A says there is no B (B-12); `]r [r` step past the A picked (B-13); the bar says `A: … ✕` with only
  A picked, ⟳ keeps A picked, a span of a state in a page without a host is not compared over, a state's Open mode says
  the compare it dropped, `d` `D` `]d` `gb` name Compare when B is picked (B-23).
- The page's `compare()` of a large dump reads A's rows exact over the window first (B-14).
- VS Code: the runs' directory moved under a tab — the tab drops its run compared, picks and Δ, shows now; the host keeps A
  the file shown and refuses ids of the directory before (V-01); a spawn that throws gives its slot back (V-02); a file's
  Compare is one at a time and stopped by ✕ (V-03); a lazy VCD compared by its FST, a large VCD as B made an FST (V-04); a
  read stopped before it is queued never starts (V-05); evaluations leave a slot to the reads (V-06); `runsDir` takes `~`,
  `${workspaceFolder}`, a workspace folder's value (said and cleared there), Compare…'s pick needs no A (V-07).
- MCP / API: `view_get` and `compare` answer the window compared, `from` `to` (and `asked`) (M-01); `compare {go, from?,
  to?}` (the bar's Compare), `compare {dump, from, to}` over a window, `off` drops the picks, `result` leaves none (M-03);
  `view_get full`: a compare's `first`, `shift`, `asked` and stretches in ns (M-06).
- Tests: T-02, T-03 (`compare {pick}` in test_protocol), T-04 (the fake's settings at three levels, its config event, a tab
  closed), T-10, T-11; docs D-01 … D-07, D-10, D-14, D-15.

Review of 2026-11-18, the assertions engine, the CLI and the bus plugin:

- B-05 (review 2026-11-18): `sva eval --max-attempts N` cuts while the dump is evaluated (`Options.max_listed`): a failure on
  every cycle of 5 M holds 20 000 traces, not 5 M (4.8 s and 550 MB, was 15 s and 4.9 GB); `listed.first_fail`.
- B-06: `sva diff --results` of a cut list compares up to its last listed start, said on a line (`compared_to`, `partial`).
- B-10: the report of a cut list: no latency, the first failure of all, "Failures (N of M listed)", JUnit says so.
- B-07: a large dump's window asked is narrowed to `SVA.cli.passes` cycles: its passes are not cut, a pan inside it shows
  them all; one cut all the same is asked again past its last listed start.
- B-15: results dropped by an edit while a window is asked are not put back; an edit after Bind drops the old results.
- B-16: a window whose evaluation failed is asked again after `SVA.cli.retry` (10 s).
- B-17: the bus decoder of a large dump reads its ports one by one: one that cannot be read leaves the others decoded.
- D-12, D-13, D-17: `sva --help` (`--max-attempts`, the cut of `sva fst`, `runs keep`'s flags), `--large-bytes`, `--tag`,
  `results.schema.json`'s attempts and lane.
- T-06: tests of the 11-13 fixes B-05, B-06, B-17, B-20, B-21, B-23, B-24, B-26.

Review of 2026-11-18, the guides and the docs:

- G-02: the guides' pictures made again (47: the panel head with its search field, the bar's prefixes group, the scroll
  bar, the compare group, the help box, the menu's Assertions on this signal, the gaps' bookmark lane).
- G-03: `make guide-shots-check` (not in make check): the guides' pictures made again into BUILD/guide-img and compared
  with docs/guides/img; `tests/pngdiff.py --skip` (a picture made by hand), `--made` (ONLY=), `--how`.
- G-06: `pages-head.png`'s "Generated" time and version frozen by `tests/guide_shots.py`.
- G-07 … G-12: viewer.html (File ▾ → Compare with…, the compare group, the scroll bar, the keys table), compare.html
  (File ▾, the bar), vscode.html (Linux and Windows hosts, a large dump: a short section; no CLI: 256 MB at most),
  sva.html (`--no-pass`, `--max-attempts`, `--cycle-runs`, `--json`, `--no-lane`, `listed`; the 500 failures listed).
- N-06: compare.html "The window compared" (compare-picked, compare-window, compare-nomask); viewer.html "The order of
  the rows" (viewer-order), the scroll bar (viewer-scrollbar), the bookmark's label box, a group renamed; sva.html "A
  large dump" (sva-large: a faked VS Code host, sva eval of the whole dump and of the window in sight); compare.html's
  runs and vscode.html's large dump in short, linking to runs.html and large.html.
- D-16, D-18: USAGE the Runs list's `a` and `k`, `view_get`'s `order`, `expr_markers` `goto` `bus_list` only in a page;
  DEVELOPMENT.md `resdiff.rs`; commands.html `compare {mask, go, off}`, `order`, the page-only list; the hints that
  named "Compare… in the bar" say File ▾ → Compare with… (the page, `viewedit.py`).

## 0.62 — 18 November 2026

A compare is asked for: picking A and B does nothing, Compare compares them over the window in sight; the red mask on and
off; any row of the dump moved with alt+↑ ↓; a renamed group shown at once; a scroll bar under the waves.

- **Compare** (the bar, the Runs panel, `c` in its list, `g=`): choosing only picks. **Compare…** (`gC`) picks a dump as B
  (the bar says `B: b.vcd ✕`); in the Runs panel a click, Enter, ↑ ↓ or `]r [r` pick a run as B and `w` one as A — their
  letters in dashed boxes, nothing read or compared. Compare opens a picked A first (the view kept), then compares A and B
  over **the window in sight** (or the span chosen) only. Zoom or pan afterwards and nothing is compared again: the compare
  stays the one of its window, the time outside it shaded, Compare shown in the bar until it is pressed again. A dump read
  in the page is read once: Compare again over another window only compares. When A moves (a run shown, the dump read again)
  its compare goes and B stays picked. VS Code: the host's Compare… dialog only picks (`compare {pick}`).
- **▒** in the compare group (`gb`, the command `compare` with `mask`, the setting `compareMask`) turns the red mask over the
  differences off and on: off, `d` flips between A and B with nothing over them; ≠ and `]d [d` still find them.
- **alt+↑ / alt+↓** move any signal or module of the dump among the rows of its module (a run of selected rows as one block,
  a module with its rows; alt+shift: its module), from the names or the waves, and Move up / down in **Your groups ▸** of its
  menu. The state keeps it as `"order"` (Save, this browser, undo); another Sort drops it (said; ctrl+Z brings it back);
  `tools/viewedit.py` orders its rows the same way.
- A **renamed group** says its new name at once in the names (it kept the old one until something else of the row changed).
- **The scroll bar** at the foot of the waves in sight (setting `scrollbar`): zoomed in, all of the waves with the window as
  its thumb; drag it (the window's ends, rounded, over it while held) or click the track; `l` goes back.

## 0.61 — 17 November 2026

The Runs panel browsed without A and B, a run's comment readable, a slice's span on the waves, the runs' directory kept;
pictures of selected rows with their lanes, a bookmark's label asked, your groups renamed, the key box at the pointer.

- **The Runs panel** (VS Code, `gu`): a mode **Compare | Open** (`o`): in Open a row chosen opens its waves here, nothing
  compared (↑ ↓ open the row they stop on); kept with the view (`runsMode`). A run's **comment** is first on its second
  line, in the text's colour, what the run is after it, muted (it was cut off at the end); a name that is only the dump's
  muted; each **tag** a colour of its own; A / B clearer at rest. A slice's **↔** (`s`): the waves shown open on the
  slice's start and end, the range set to it (Range ▸ Keep as a slice keeps the same piece of these waves at once; a slice shown as A:
  its time mapped). The runs' **directory** at the panel's foot, selectable, **Copy**; **★** makes it the setting
  `wavelens.runsDir` (the workspace's, else the user's; clicked again: cleared).
- **Copy image** (Export) of the selected or highlighted rows: the Δ arrows on a signal's line, the markers' texts and
  the lifted bookmarks stay on their signals (they fell onto the line over the rows).
- A new bookmark (`b`, **+ Bookmark**, **Bookmark here**) asks its **label**, the short text by the circle; its text in the
  list.
- **Your groups renamed**: a double-click on the name in the names (or F2 there), the **✎** of its line in the ctrl+G list
  (or F2), the right button's **Rename this group…** (a divider's too).
- The box of a key sequence (`g z y [ ]`) opens **under the mouse pointer** (on its left, above it where the window ends;
  the corner before the mouse has moved on the page).

## 0.60 — 13 November 2026

Assertions on a large dump by the CLI over the whole dump, the review of 2026-11-13 fixed, the keys on any layout.

- **Assertions on a large dump** (VS Code, read by the window) whose clock or signal changes more than `lazyWhole`
  times (a 12 MHz clock over a long test: 3.5 M changes; refused in 0.58–0.59): evaluated by the CLI over the whole dump,
  `sva eval` on its FST — the counts, every failure and the attempts without verdict listed (on the waves, *Go to first
  failure*, `]f` / `[f`); the passes counted, listed for the time shown once it is 20 000 cycles or fewer (an `sva eval` of
  that window). The binding's line says so.
- `sva eval --no-pass` (the failures listed alone, the passes counted), `--max-attempts N`, `--cycle-runs` (the cycles'
  times as runs `[first, step, count]`: a 5 M-cycle dump's results 2 MB, not 180); the engine's option `passes`.
- A large dump: a window's answer that came after the signal was read whole (an assertion, the FSM panel) made it a
  window again with no summary to go back to: an error on the next frame (0.58).
- The review of 2026-11-13 (`docs/reviews/review-2026-11-13/report.md`):
  - the CLI's assertions: a window lists its failures too past the 20 000 listed (they were dropped: a green lane where the
    dump fails), the cut keeps the failures first; one `sva eval` of a window for every binding of a module, in turn with
    the reads (two CLIs of a tab at once); a window that failed is not asked again on every frame; *Why* reads the signals
    over the attempt; a saved state finds its attempt by its cycles; an assertion edited while it is evaluated is
    evaluated again; an `sva eval` that exits 2 with its results (a window with no clock edge, one signal missing) gives
    them;
  - the results of a partial list say so (`listed`: the passes counted only, how many there were, the longest attempt and
    the last failure of all): the report's Last failure and Longest are the dump's, not the list's; `sva diff --results`
    reads a `--cycle-runs` file; `sva eval` of a large dump holds no record of a pass or a vacuous attempt it does not list
    and cuts each assertion's list at once (5 M cycles: 0.69 GB and 7 s, was 1.31 GB and 12 s);
  - the readers of a busy signal of a large dump: the bus decoder ("no transfers" before), a struct of the `.sv` types
    (never filled), WaveDrom (made of a summary), a struct of the dump's scopes (its value shown exact), the analog form
    (a summary drawn as a curve), a feature over a signal whose read failed (it computed over nothing), the cycles and
    the gaps (one whole read of a clock per change of the data); the window read's last stretch of an fs dump;
  - the extension: a closed tab starts no read waiting, a page made again stops the old one's reads, a spawn that throws
    is answered, a candidate `sva` that hangs on `--help` is not "runs here";
  - the keys work by their place on another layout (Russian: `ш` is `i`, `ъ` `а` is `]f`); `yi` / `yI` copy an image of
    the range (else the window) / of all rows, `zz` zooms to the range; the bookmark box takes the keys back when its row
    comes back in sight, sits at the cursor with the gaps on; tips name `gO`, `R`, `gC`, `gc`.

## 0.59 — 13 November 2026

A picture of every row (PNG or SVG), a bookmark's text asked where it goes, the gaps of a large dump fixed.

- **Copy image of all rows** (the right button's Export ▸ while the screen has not all of them, the bar's *Copy image ▾*): the
  picture of every row of the list top to bottom, the ones scrolled out of the window too — the signals of the open modules,
  a folded module as its one line, the hidden ones left out; a tall PNG drawn at less than twice the size, one over 16384 px
  refused by the picture's own height (names, bookmarks' texts, gaps' rows); **Save image of all rows as SVG** beside it,
  no height limit. A large dump: the rows read first, the busy ones as exact over the picture's time as on the screen
  (picRead, held until the picture is made), a toast while they are read and the rows not read named.

- **+ Bookmark**, `b`, `gB`: the bookmark's text asked over the waves where it goes (Enter adds it with the text, Esc: none),
  as `m` a marker's label and the right button's Bookmark here; the list below the waves no longer takes the focus. A
  click elsewhere keeps a text typed; the selected row out of sight is brought in, the box follows it as the waves scroll.

- The gaps on a large dump (VS Code, read by the window): a busy signal held as a summary (over `lazyWhole` changes) made
  the whole dump one gap, a line and nothing else (0.58); now its dense stretches count as busy throughout, its other
  changes as they are, and a busy clock's cycles go by its period: the gaps of the whole dump, their ends within a bucket.

## 0.58 — 13 November 2026

A large dump read by the visible window: the 1 GB / 200 ms VCD that hung the VS Code tab opens in seconds.

A large dump read by the visible window (stage 2; the 1 GB / 200 ms dump that hung the VS Code tab):
- `sva vcd --header` and `--codes` read no table of times: that dump's header in 0.03 s and 3 MB (was 1.35 s, 626 MB).
- `sva vcd --codes FILE --from T --to T --lod N [--keep K]`: a window of some signals, one that changes more than K times
  there reduced to N buckets (a bucket of one or two changes whole, of more its last change), a `$comment sva window …`
  line naming them; its 9 busiest signals over 200 ms: 0.7 MB in 3.3 s, a 1 ms window in 0.34 s.
- VS Code: a read of signals always gets an answer (at most 48 MB, 120 s, two at once, stoppable: `codes-stop`); 0.57
  waited for ever on an answer past 512 MB.
- The page reads a large dump's rows as a summary of the whole dump (32 rows a read, one at a time): a signal over
  `lazyKeep` (16384) changes as `lazyBuckets` (2048) buckets, a part row (`r.part`, `r.sum`) whose dense spans are bars
  (hatched when zoomed in past them) and whose value there is `…`; that dump's 9 top rows in 2.8 s and 17 MB of heap. A row
  the answer leaves out, or a failed read: `not read: …` on it, not asked again. Settings `lazyBuckets`, `lazyKeep`,
  `lazyWhole`, `lazyHeld`.
- Zoomed in on a large dump, the busy rows on the screen are read again for the view (150 ms after the zoom or scroll
  stops, one read a burst, a stale one stopped), exact once narrow enough; scrolled out: their summary at once. That dump:
  a 20 µs view exact (4000 clock edges, as `sva vcd` cuts them) 0.3 s after the read starts. The narrowest view is at most
  1 ns (was a millionth of the dump: 200 ns on 200 ms).
- What needs every change of a busy row (FSM panel, fsm_stats / fsm_go, cycles, gaps, assertions, expressions, Save as
  WaveLens) reads it whole up to `lazyWhole` (1 M) changes, else says why (needWhole); the edge search, the range counts,
  the cycles between two times and the tooltip only where the row is held exactly (zoom in). A compare's B carries no
  part. A dense run is drawn from its spans (the summary keeps one change of a dense bucket, often equal to the one before
  it and dropped), hatched when its buckets are wider than 3 px; a row whose window no longer covers the view is drawn from
  its summary in the same frame.

## 0.57 — 12 November 2026

VS Code on Windows: the sva CLI inside the package; a VCD read whole without one only up to 256 MB.

- VS Code: the package carries the `sva` CLI of Windows too (`bin/sva.exe`, beside Linux's `bin/sva`; one package for every
  platform, no TargetPlatform): VS Code on Windows reads a large dump lazy, converts FSTs, compares and keeps runs with
  nothing to set.
- VS Code: a VCD the CLI cannot make lazy is read whole up to 256 MB only; a larger one (a 1 GB text read whole kept the
  tab loading for minutes) is an error that names the fix (*Set the sva program…*, offered again).
- `make dist` builds both CLIs (`bin/linux-x86_64/sva`, `bin/windows-x86_64/sva.exe`, now committed) and then the package;
  `dist-linux` is the same (its old name). mingw-w64 is found on the PATH or in `~/.local/mingw-w64` (`make mingw-local`:
  Ubuntu's packages unpacked there, no sudo). `make unit` holds `sva.exe`'s FST and evaluation to the Linux CLI's (in WSL).

## 0.56 — 12 November 2026

VS Code: the sva program found and set from VS Code (Windows has none bundled).

- VS Code: *WaveLens: Set the sva program…* (the palette, the tab's ⋯ menu; offered by VS Code the first time no sva runs):
  the sva programs found on the machine (the PATH, `~/.cargo/bin`, the workspace's builds, `C:\Tools\wavelens`), each tried
  with `--help`, or Browse… for a file; the one picked set in `wavelens.sva`, a dump read whole for want of it read again.

## 0.55 — 12 November 2026

VS Code on Windows: a large VCD opens without the sva CLI.

- VS Code: a large VCD (`wavelens.lazy`, 64 MB and more) on a host with no `sva` CLI (Windows without `wavelens.sva`: the
  package carries the Linux one only) gave an empty tab, "there is no sva CLI on this host": it is read whole now, as before
  the lazy reading, the reason said in the tab and the log. An FST still needs the CLI.

## 0.54 — 12 November 2026

The bar arranged anywhere: a group placed on a grid in its line, the strip over the time axis a line of it (the find, the marks,
the cursor and the edges by default), the sort prefixes a group of their own.

**The bar arranged anywhere; the strip a line of it.** ⚙ ▾ → Arrange the bar… places a group in the free room of a line where it is
dropped, on a grid of 16 px (dotted in the mode; `toolAt`, 0 .. 1 of the room; a line too narrow for its places: in the flow
alone), and the strip over the time axis is a line of it too: any group dragged in (a box of its own) or out; the keys' dialog lists
the strip last (alt+→ past the last line). The strip is a band of its own under the bar's lines (the waves' colour, a line over
it) and holds by default the **find** (with all its options) and the **marks** at the left, the cursor and the edges at the right
(`stripGroups`); one 🔒, a ⠿ on each box (it snaps to the grid, the edges, the middle, the names' edge), a box dragged over others:
they move a place each, Esc: all back; too narrow: the find's rarer controls behind ⋯, then rows of boxes, never one over another;
`/` types in the find with the tools folded; ⚙ ▾ Strip over the axis. 0.53's `cursorStrip`, `cursorStripAt` (now 1: the right) still
work; the `layout` command's `stripGroups`, `at`; the API's `setStripGroups`, `setToolAt`, `placeTool`.
The sort prefixes (`i_,o_`) are a group of the bar of their own too (**prefixes**, beside the list; ⚙ keeps its field, the two
the same), to arrange as any other.

## 0.53 — 12 November 2026

The bar in a new order (File ▾, ⚙ ▾, the short form) and arranged by you; the cursor and the edges in a strip over the time
axis; a state of other waves never empties the viewer (VS Code's last state, the assertions), and Forget the kept view.

**A state of other waves.** VS Code's last state taken by a new dump (`wavelens.openLastState`) is applied only when it fits the
dump: at least half of the signals and modules it names are there, and one module of its Only (`stateFit`); else it is not
applied, the bar and the log say why, `r` applies it anyway. Before, a state of another design gave an Only of no module (an
empty viewer), its folding and rows, and the dump kept that as its own view. A state loaded by hand: an Only none of whose modules
is here is no Only, a folding of modules not here leaves the folding as it is. **File ▾ → Forget the kept view…** (asked first):
what this browser (VS Code: the workspace) keeps of the view — rows, paint, bookmarks and markers, look, page's edits, assertions
bound — and the state loaded last go, the waves come back as they came; the bar's tools shown and folded stay. VS Code: the
command *WaveLens: Forget the kept views*, for every dump of the workspace (the tabs open made again).
The assertions too: a state's bindings count in `stateFit` (an assertion not loaded, or its signals not in its module here: not
attached); loaded, a state none of whose bindings attaches here leaves the bindings of the dump as they are (before, they were
replaced by ones that could not be drawn, and the page's own assertions were taken off for good), the ones left out said. A
plugin's rows, a row's drawing, an overlay, its marks or values that throw are left out and said in the log: the waves are drawn
without them, never an empty viewer.

**The cursor over the time axis.** The **cursor** group (time, unit, span) and the **edges** stand by default in a slim strip over
the time axis, above the waves' column, out of the bar's lines (seen with the tools folded too). Its **🔒** unlocks it: **⠿** drags
it along the waves, snapping to the left, the middle and the right (← → Home End on ⠿), 🔒 locks it again. New settings
`cursorStrip` (true; ⚙ ▾ → **Cursor over the axis**) and `cursorStripAt` (0 .. 1, `"left"`, `"center"`, `"right"`), kept in this
browser for every viewer (`wavelens.bar`; VS Code: every tab), in a saved state, undo, the `layout` command's `strip` and `stripAt`
(and `tools/viewedit.py`, the MCP).

**Arranging the bar yourself** (stage 2 of `docs/reviews/toolbar-2026-11-11/`): **⚙ ▾ → Arrange the bar…** — whole groups
dragged by their labels within a line, to another, to a new one (an accent bar where they land; Esc during a drag: back; touch
too), a strip Full | Compact | Mine · Reset · Keys… · Done, and a dialog for the keys (alt+↑ ↓ within the line, alt+← → to the
line before / after, Space shows / hides; a live line says each step). **⚙ Reset the bar**. The new setting `toolLayout` (lines of
group labels; null: the default order) is kept in this browser for every viewer of every page (`localStorage` `wavelens.bar`,
with the short form `toolsCompact` and Mine; the page's other viewers follow at once, other pages by the storage event); a saved
state, Save page, undo, the `layout` command's `bar` (and `tools/viewedit.py`, the MCP) carry it for one viewer. A plugin's group
added again goes to its place of the arrangement (T-04). VS Code: the arrangement, the short form, the groups shown and the fold
are the extension's global store, the same in every tab, a change in one shown in the others (T-05). The filters of a narrow
head fold into "N filters ▾" too, so its height does not change with them. At rest the bar is what it was (no pixel of the mode).

**The bar in a new order** (`docs/reviews/toolbar-2026-11-11/`, Variant 2; stage 1 of 2, the arranging comes next): three tool
rows from a 1175 px bar up, as high with the filters, a compare and a find as without (it was 3–5 rows at 1175–1400 and grew
by a row with them); under 900 px of bar a short form (no group labels, the rarer controls behind each group's **⋯**) gives 3
rows at 874 px (was 6–7) and leaves nothing out of reach at 500 px (6–13 controls were cut). Every `data-act` kept its name and
what it does; the groups' names of before still read in `toolsHidden` (`state`, `dump`: `file`; `style`: no group now).

| was | is |
|---|---|
| cursor: time, unit, **Set**; span, unit, **Show** | cursor: time, unit; span (its own unit or the cursor's): Enter does what Set and Show did; Esc: the value back |
| view: − + Fit | − + Fit, **Last** (`l`), **⊙** (`c`), **⇔** (the range, else the two cursors), **\|◀ ▶\|** (Home / End) |
| edges: ◀ kind ▶, **+ Mark** | edges: ◀ kind ▶; **marks**: **+ Bookmark** (the same `data-act=mark`, `b`), **+ Marker** (`m`), ◀ ▶ through both, **Marks…** (`gm`) |
| go to: the page's jumps and ≤ 6 assertion failures | go to: the page's jumps (cut to 12 letters); the failures: **SVA ◀ ✕ N ▶ ▾** (`[f ]f`, any number, by name in the ▾) |
| find: … colour, hex, **Paint**, Unpaint …; its count in a box after the field | find: … **Paint ▾** (the colour, its hex, Paint, Unpaint); the count at the field's right end |
| list: Sort, the prefix field, Expand, Collapse, Modules, FSMs, the chips | list: Sort, **⊞ ⊟**, Modules, FSMs; the prefixes in ⚙; **the chips** (Highlight, Hidden, Only, FSMs) **in the title line** |
| style: the edge style list | ⚙ ▾ → Edge style |
| state: Save, Load…, Reload, Save page; dump: Open…, ⟳, Compare…, ≠ N ✕, A B A+B, Runs…, Sources…; assertions: Load file… | **file**: **File ▾** (Open dump…, Compare with…, Sources…, Runs…, Save view…, Load view…, Reload view, Save page, Load assertions…, each with its `g` key), ⟳, **Copy image ▾** (PNG to the clipboard; Save PNG, SVG, WaveDrom); **compare** (only while comparing): A B A+B, ◀ ▶ (`[d ]d`), ≠ N ✕ |
| title line: ◐, **Scroll: window / page**, ↶ ↷, ▴, ? | ↶ ↷, **⚙ ▾** (Theme ▸, Scroll in the window ✓, Edge style, Sort prefixes, Snap to edges ✓, Tools in the bar ▸, Short form ▸), ▴, ? |
| — | **signal**: the radix of the selected signals, **Cycles**, **Gaps** (`gv`, its idle / keep beside it) |

The right button on the bar opens ⚙ at the pointer; its menus go by the keys (↑ ↓ → ← Enter Esc). New setting `toolsCompact`
(`'auto'` | `true` | `false`; kept in this browser, the saved state, undo, the `layout` command's `compact` and `viewedit.py`).
The bugs of the review: groups wrap inside themselves, nothing is cut by a narrow viewer (T-01); typing in the find no longer
moves the waves (T-02); the chips and the compare controls no longer add a row (T-03); `/` on a folded bar opens the tools
without keeping it (T-06); Esc in the cursor, span and prefix fields, a bad time says why (T-07); ↶ ↷ leave the focus on the
waves (T-08); the titles and the tips from one source (Fit: `f`, T-09); the floated find under a sticky bar (T-10); the
placeholder and the pressed buttons readable, ≥ 4.5:1 (T-11); a group ticked on a folded bar opens it (T-12); no Scroll button
changing width (T-13); Paint's controls no longer out of line (T-14); no separator at a wrapped row's end, the labels in one
column (T-15); a pill's corners by its members shown (T-16); "+ Mark" is "+ Bookmark" (T-17); no room after an empty expression
position (T-18); a line whose only group floats takes no row (T-19). T-20 rejected (Theme ▸ is there only on pages without a
theme button of their own); T-04, T-05 belong to the arranging; T-21 is a task of its own.

## 0.52 — 11 November 2026

The right button's menu in submenus, its keys and its 19 bugs (`docs/reviews/menus-2026-11-11/`).

**The right button's menu in submenus** (`docs/reviews/menus-2026-11-11/`): the menu had grown to 27–45 rows and scrolled on
every row at 600 px; now a bus fits in 15 rows (385 px), a range on a bus in 19, a range, a span, two cursors and marks on a
bus in 22 (571 px). At one click stay the blocks of what was clicked and the frequent things; the rest moved, each item in one
place, its name and its `data-m` kept (`menu(clientX, clientY, row?, t?)` and the commands do not change):

| at the top | moved into |
|---|---|
| Zoom to the range, Clear the range (from the bottom of the menu) | **Range ▸**: Bookmarks at its ends, Copy Δ, Keep as span…, Keep as a slice (Runs), Save as FST… (Slice ▸ is gone) |
| Colour, Its own colour, Radix, Highlight, Duplicate, Remove the copy, Hide, Copy the path | **Show as ▸**: Analog, Bits, Duplicate bits…, Type… · **Your groups ▸** (was Groups ▸): Move up / down, To the top / bottom, Fold this group, and its items |
| Copy image | **Export ▸**: Save image as PNG / SVG, Save as WaveDrom, Copy WaveDrom, Save as WaveLens (JSON) |
| — | **Here ▸**, the time clicked on its header, now on the axis, a marker and a Δ too: Bookmark here, Marker here, Second cursor here, Clear the second cursor, Copy A · B · Δ, Copy link to here, Markers…, Clear bookmarks and markers |
| — | **Modules ▸** (Rows ▸ with no modules): Fold this / its module, Fold / Open every module, Show the hidden, Modules…, Locate, Only, State machines…, Clear the FSM layer |

One submenu is open at a time, beside the menu, measured before it is placed (by the right edge: on the left, the first
time); in a window too narrow for both it opens inside the menu under its header. The pointer opens one at once, another
after 180 ms on its header (the way into the open one crosses others), a plain item rested on closes it, a click toggles.
**The keys**: ↑ ↓ Home End through the items, → Enter Space open a submenu (its first item), ← Esc close it, Esc again the
menu; the bar's tools menu and the ctrl+G list share the helper. Items are 2 px lower; the focused item is marked once a key is
used. Every item has a tip (the nine with none, the submenus' headers).

The bugs of the menu (M-01…M-19 of the review): ctrl+Z with the menu open closes it first — its items acted on the marker
or span numbers of before (M-02); Type… only on a signal (M-01); a row of your group whose signal is highlighted reads
Remove the highlight (M-05); many rows counted by the shown signals of the highlight — a module alone is its signals, a
hidden row is not counted, "1 signal" (M-06); no group items on a bit row, a group refused is said (M-07); Copy link to here
links the time clicked (M-08); the colour's hex code whole (M-10); labels by the kind of row — Hide this group, Delete this
divider, no Fold on a divider, Fold its module on a row of your group folds its module, not your group (M-11); Radix and the
forms for many rows from a module's header, Copy the path copies every path (M-12); no Duplicate of a slice (M-13);
`contextMenu: false` holds after an alt+drag box (M-14); the Menu key / shift+F10 on the waves (M-15); the gaps' lines wrap
in their box (M-16); after a right drag no span block of where it began (M-17); the top line's colour takes the markers with no signal drawn on it (M-18); the keys, the placing, the
tips and the open header (M-03, M-04, M-09, M-19).

## 0.51 — 11 November 2026

The range follows the signal you select (walk the names, read each one's edges or changes in the same range), the bar's
Paint colour goes on at once, the review of 0.50, the cl_gev report of 2026-11-07 (WL-011, P-22/23/25/26), and the bug
hunt of 2026-11-10 (`docs/reviews/bughunt-2026-11-10/`): 96 bugs closed — the SVA engine's goto ranges and empty
matches (verdicts and cover counts change), the `sva` CLI's cuts and names, lazy dumps, the sets of selection, the
page / `viewedit.py` / MCP parity, runs and compare races, odd times, the small things of the page and the tools.

**The range follows the signal you select** (`docs/reviews/feature-2026-11-10-range-steps/`): a range measured with
ctrl+drag or the right button stays when you click another name, shift+click, or step with ↑ ↓ (j k) on the waves or in
the names, and its readout (the tag on the axis, the line in the bar, the menu's head, the picture) counts that signal now:
its rising edges or its changes in the same range. One with none in it says so (`· 0 ↑ PSEL`, `· 0 changes of PADDR
(1 value)`; the bookmarks' arrow keeps the Δ alone). `wavelens:range` carries the `signal`; the state's `range.signal`
follows (`viewedit.py` `select` too); a lazy row read later is counted again. The readout stays on one line (cut with …,
the whole in its tooltip), so a longer text does not move the waves.

**The bar's Paint colour goes on at once**: picking the colour next to Paint (or typing its hex) recolours the found,
highlighted (ctrl+click, the ○) and shift+click selected signals as you pick it — none of them: the selected one —, as the
right button's colour does; with none at all it is only kept for Paint.

The review of 0.50 (`docs/reviews/review-2026-11-06-bugs-tests/`): slices on the remaining paths, `]w` past a run that
does not open, a piece's Δ, the state's keys on the file side.

- **Compare… with a file while a slice is A** (B-01): the file is read at the slice's place (`sva diff --offset` its
  start), as the runs' compare does since 0.50 — identical waves said "differ" from 0 ps; the redo when A moves too.
- **The Runs panel's window goes with a slice** (B-02, B-03): a span chosen as the compare window was dropped without a
  word when a slice became A (the spans moved, the window did not), and lost on the way back; a slice shown said "it ends at
  … (the window reached …)" when the window fitted it. A span chosen and gone while the panel was closed is said.
- **`]w` past a run that does not open** (B-04): the next `]w` goes on to the run after it instead of asking it again.
- **A slice keeps its test cases** (B-06): `sva runs keep --from --to --cases FILE` (and `runs set --cases` on a slice)
  keeps the cases inside the window, their times from 0, the others said; none inside: refused. `--cases` was dropped.
- `wave_runs diff`: a run's `offset` in ns as every other time (B-05); a piece of waves: a marker's Δ to one cut out goes
  with it, the others renumbered (B-07); `viewedit.py` keeps the Runs panel's window (`runsOver`) of a state (B-08).
- Tests: the smoke's fake host serves a slice of its own length; every time of `wave_runs` checked against the CLI's; the
  page's state keys and `viewedit.STATE_KEYS` one set; `vscode_e2e` keeps and compares a slice (by hand, as before); the
  smoke prints its slowest sections and `--list` the last time of each.
- **`wave_cut` writes the format its `out` names** (WL-011 of `bug_report/2026-11-07-cl_gev_eval_offload`): an `out`
  ending in `.fst` got VCD text under that name, which no tool then read ("no $enddefinitions: not a VCD"); now it is an
  FST (`sva fst`, which takes `--signals` / `--signals-from` for it), a name neither `.vcd` nor `.fst` is refused before
  anything is written. `zero`: the cut's times from 0, as `sva fst --zero` (P-22).
- **`wave_find` with `values`** (P-25): the values of some signals at each match, as a table, in the same call (an
  expression's at its last cycle, sampled as it is; an edge's or a value's at its time) — the pair wave_find + wave_values
  per match in one.
- **`sva_check` with `per`** (P-26): a verdict a window in one pass, the tests of a marks file (`per: "tests"`, `marks`)
  or a list of windows: each window's failed assertions with their counts, and a failed assertion's `in`, its windows.
- **`vcd2wavedrom.py --lint-json FILE`** (P-23): the lint warnings as JSON, the fields `mkhtml.py --lint-json` gives.

The bug hunt of 2026-11-10 (`docs/reviews/bughunt-2026-11-10/`), the MCP tools over `sva` and the Makefile:
**`sva_check` times an assertion at its own clock's edges** (B-53: one on another clock than the first got the first's
times, so wrong failure times, first covers and `per` windows); **`wave_page` `compare.offset` as a number is ns** as every
other time of the server (B-56: it went to `sva diff` as ps; an agent that sent ps sends `"…ps"` now); `wave_cut`,
`wave_diff`, `wave_runs diff` refuse a bit-select in `signals` instead of taking the whole bus (B-57); `wave_runs keep`
refuses a window outside the dump (B-58); `wave_find` rows have the four cells of its `columns` (B-59); `wave_diff`'s
`rank` has no `after_first_ps` (B-55); `per` names the key a window lacks (B-60). The cocotb marks of a design without
`TEST_CASE` name no signal (`"signal": null`), and a page of marks whose test or step signal the dump lacks is made, with a
line (B-54). `make diff-results` takes `REF= NEW=` (B-90: `B=` replaced the Makefile's own build directory, the engine
was built and `wavelens/sva.wasm.js` packed into a directory named after the results file; `A= B=` is refused).

The SVA engine (the bug hunt's WP2; **verdicts and cover counts change**, all checked against a brute-force matcher over
random sequences and traces, `sva/core/tests/reference.rs`): **`a |-> b[->1:2] ##1 c` fails where it fails** (B-01:
the rest of a goto range matched empty at every cycle after a hit, so `c` was checked at cycles with no hit and the
assertion passed); **`##n` into an empty operand** (`##2 b[*0] ##1 c`, `x[*DLY]` with `DLY = 0`) is `##(n-1) 1`, as
ENGINE.md says (B-02: it never matched for n ≥ 2), also `s ##[1:2] empty`; `first_match` of a sequence that can match
empty, `and` / `intersect` of two such operands and `within` with an empty left side (B-07) no longer add matches;
**`cover sequence` counts each (start, end) once** (B-04: two threads reaching one end counted twice, the listed matches
too). Macro arguments and declarations with `[*`, `[->`, `[=`, `'(` split at the right commas (B-03: the rest of the
file was lost); unsized `'hx` / `'bz` are x in every bit (B-06); the CLI's "first fail" is the first found, by
`failed_at`, as the report and JUnit (B-05); Why and a step's shown value give `a + b` at its compare's width (B-08:
`0 == 256 → true`). The vacuity of `always [m:n]` / `eventually` is written down in ENGINE.md as it is (D-2).

The `sva` CLI's cuts, diff and FST (the bug hunt's WP3): **a cut of an FST knows its signals by the names `sva diff` gives
them** (B-09: the bits of a vector declared apart, `err[0]` `err[1]`, are `tb.err`, a lone `bit[5]` is `tb.blk.bit`; the
FST's cut knew only its own names, so `sva diff --page` / `sva runs diff --page` of FSTs — every run — had no values of B
for them: Runs and Compare showed bands only); the FST's own names still cut it, a lone bit of a VCD is cut by its
declared name too, and a name of B the page's cut does not find is a note, not a failed cut. **A cut's `--from` / `--to`
are floored to the dump's unit** (B-10: rounded, a 10 ns dump cut at 15 ns started with the value of 20 ns, and a dump
differed from its own slice); a slice kept records the window it holds (`slice.from` 10 ns there; slices kept before
are read as they are). An FST's cut from before its first time is x until its first value, as a VCD's (B-11: it started
at the first time, 10 ns apart). `sva vcd DUMP --out DUMP` is refused (B-12: the dump was emptied); `--out` is written
as a part and renamed when complete. `sva diff --from` of an FST read from a later block: the time steps of one ps are
one (B-13: a 1 fs dump against its FST "differed"), the block's values are read as before the window (B-14: they were
counted as changes at its start). `sva fst` writes a vector of other characters (`b0002`, `?`) as x with a note (B-15:
the FST did not read). A time past 2^63 ps is not read as a negative one (B-16).

Lazy dumps on the page and in the VS Code tab (the bug hunt's WP4): **a large FST rewritten by a new run under an open
tab is not read under the old header** (B-17: the signals opened later were read from the new file by the old id codes,
another signal's values; the tab says "changed on the disk since it was read: ⟳ (R)"). **A clock read late counts its
cycles** (B-18: its rises were cached empty: no cycles band, every count of cycles 0) and the value column fills when
the signals come (B-19); a read that fails is said once, not run again on every draw (B-20); the answer of a viewer
replaced on its element does not reach the new one (B-21); a row read while a compare shows B keeps A's values for A
(B-22). The notes of a large VCD (the header made of it) are on its first line with the line of that text (B-23: they
were put on the VCD's own lines).

The sets of selection on the page (the bug hunt's WP5): **Hide, a bus's bits folded, the find's Mask and a state loaded take
the rows they leave out of the shift+click run, its anchor and the range's signal** (B-24: the menu said "Hide the 57
selected" of 39 shown, Duplicate copied hidden signals; a hidden signal is no longer followed by the range, `viewedit.py`
`hide` too). **A group of yours deleted, a row out of it or a copy removed leaves the highlight** (B-25: every row stayed
dimmed, "Highlight: 1 ✕" with nothing lit). A highlighted bit of a bus shown bit by bit is kept by Load… and undo (B-26), and
two of them take the menu's colour and Paint (B-27: "0 signals"); a state's `select` ends the run (B-28) and selects your
group's row of it when the module is folded (B-29). Removing a slice puts a bookmark, marker or span of its bit 2 on the
bus's bit `lsb + 2` (B-30: on bit 2), page and `viewedit.py`; a copy's bits' colours, radix and plot go with it (B-31:
the next copy of that name came back painted; old ones in the browser are dropped on load); a hidden group of yours
deleted leaves Hidden, renamed stays hidden under its name (B-32), `viewedit.py` too.

The range after the selection (the bug hunt's WP6): **a signal folded away is not selected** — the `select` command answers
`null` and the range stays on its signal (B-33: it moved onto a row that ended up unselected). `viewedit.py`: a group's
`go` moves the range to its first signal, Only and a state with Only drop a range's signal they leave out, a bookmark's
`go` moves it (B-34); on the page a bookmark's go moves it too, and a bus's bits folded put it on the bus (B-37: it stayed on
the hidden bit). A followed bit is named with its bus, `PADDR[0]` (B-38). **`wavelens:range` fires once per real change
wherever it happens** — a click or alt+click on the waves, Esc, a state, undo, the range's signal hidden (B-39: none), and
not for your group's row of the same signal or the same range again (B-40): a plugin that listens gets more events, each
a change; a range cleared takes its signal with it. **The readout on a narrow bar** (under about 960 px, a VS Code side tab)
goes under the title and the buttons, a line for each of its parts, each cut on its own: the range's text is no longer cut
to "cursor 0 ns · view 80 ns · cu…" (B-35), and the waves still never move as you walk the signals; the short messages sit
by the readout again (B-36: beside the title), at the right of its first line when narrow; print cuts nothing. A `range`
whose ends are one time, or that only touches the waves, is an error (B-42: it cleared the range and said ok), page and
`viewedit.py`. The Paint colour's words (B-41): it goes on to the found, highlighted and shift+click selected signals, the
selected one only when there are none of those.

The commands three times, the page, `viewedit.py` on its file and the MCP (the bug hunt's WP7): **`wave_page` names the
rows of signals of one last name in several scopes by as much of their path as tells them apart** (`apb_tb.PSEL`,
`u_master.PSEL`, `u_regs.PSEL`; said in `notes`); B-43: three rows "PSEL", and `viewedit.py` took the first of them where
the page said "one signal, not 3" — now it says so too. On a file the cursor, cursor 2 and the window are within the waves
and the window `minSpan` long at least, as on the page, a file's out-of-range ones too (B-44: −5 ns, a bookmark there).
**A state with a key of another kind** (`"hidden": "PSEL"`, `radix` as a list, a cursor as a text) **is applied in
nothing**, said by its key, page and file (B-45: the page threw half-way, the file stored it); a state's `config.fold` is
the folding (B-46). `hide` leaves a divider on a file too (B-47); `paint` checks its colour before `clear` clears (B-48);
`gaps` checks its values: `on` / `only` / `view` true or false, `idle` / `keep` cycles or a time, `count` one of its kinds,
`signals` / `aux` names (B-49: `"yes"` and `"bogus"` were taken); `rows` takes a fractional `limit` / `offset` whole
(B-50). `view_get full` gives the runs' window (`runsOver`) and a compare's `from` / `to` in ns as the other times, and
`set_state` takes them back so (B-51). A live page that took the commands and answers after 10 s is no longer dropped and
the commands are not run again on its file: `view_edit` says they were applied there, the results unknown (B-52).

Runs, compare and the VS Code extension's small things (the bug hunt's WP8): **two runs asked to be A one after the other
show the one asked last, and it is A** (B-61: the answer that came last won, and A was "now" over a run's waves). The slice
shown as A removed (Delete, or a shell, then ⟳) brings the dump of now back at the same moments (B-62: 5 ns early by the
slice's start, markers too); Keep this dump… while a slice is A keeps your spans as cases in the dump's time (B-65). A run
compare still pending when B is dropped (no B, the bar's ✕, compare off) or replaced (Compare…, another result) is not
taken when it comes, and the extension stops its `sva` (`runs cancel`, B-63, B-64); a Compare… pending when B is dropped
neither. A tab moved to a window of its own takes the last state again no more, and Reload reads the state loaded last,
not the one of when the tab opened (B-66: from the code, a real VS Code not run). The bundled `sva` (Linux x86_64) is used
on Linux x86_64 only; elsewhere `wavelens.sva`, else `sva` on the PATH, and a CLI that cannot run says to set
`wavelens.sva` (B-67: macOS and Linux arm64 started it and failed with ENOEXEC). A log's link to a dump open in a tab
reaches it by the tab's spelling of the path (B-68: on Windows an upper-case drive letter never did; not run on Windows);
a link the page answers with an error, or does not answer, says so (B-69). The protocol's `runs diff` answer has the
`notes` `sva runs diff --json` writes (B-70).

Odd times on the page (the bug hunt's WP9): **a marker, a jump or a cursor that is no time is left out and said in the log**
(B-71: a "→ m" button set the window to NaN; B-72: `cursor: "abc"` read "cursor NaN µs"); a cursor outside the waves, a
jump past their end and `goto` (a link's `#t=`) before their start put the cursor at their end (B-72, B-74). **Untimed
waves count a length in cycles**: `Δ 10 cycles`, a bookmark's `+20 cycles`, the WaveDrom foot's cells and gaps (B-73: with
`head.tick` 100 they read "Δ cycle 110.00"); the cursor field counts as the axis does (B-79). AU-WL-007's unit name stays
"cycles": the untimed texts go through one formatter, where a setting would name it. `picture` with `to` not after `from`
is an error, a static WaveSVG puts reversed ends in order and gets 80 px of waves at least (B-75, B-76: NaN or negative
widths, a 1.9 MB figure); `data-from` ≥ `data-to` opens on the whole waves with a log line, not a 10 ps sliver (B-80). With
the gaps on the waves `view` answers the window shown (B-77) and a picture with an end in a gap keeps that gap's column
as the waves show it, the gaps before the first change and after the last of a whole window too (B-78). The time axis leaves out a label over another (B-81: far from 0 in a narrow window); a click far from 0 gives a
round time (B-82: 7102436724999.999). USAGE.md says that a declared `[0:7]` or `[15:8]` shows as `[7:0]` (D-1) and
that ps is the finest resolution (D-4).

Small things of the page (the bug hunt's WP10): **the right button's menu taller than the window scrolls** (B-83: on
1366×768 "Clear the range", "Modules…", "State machines…" were off the screen), its submenus beside it, whole. N or
shift+Enter right after a search goes to the last match, not the one before it (B-84); a plain number typed over "0 ps" in a
bookmark's or a marker's time is in ps, not fs (B-85); `1e+3ns` is a time on the page and in the tools (B-87, `parseT`,
`common.parse_time`, the cursor field). **A colour word that is none (`blu`) is an error** of `paint` and the other colour
commands, the same in `tools/viewedit.py`; a saved state's one is left out with a log line (B-86). `data-fit="false"` does
not fit (B-88); `dim: 0`, `traceWidth: 0`, `busWidth: 0` are taken (no line; a size of 0 or less: its default) (B-89).

The small Python tools (WP11): a file a tool cannot read or write (an `--out` in a directory not there or not writable,
an input that is a directory or not UTF-8) is one line with its path, exit 1, not a traceback (B-92: `mkconfig`, `embed`,
`mkhtml`, `vcd2wavedrom`, `gtkw`, `svtypes`, `svabuild`, `svaverify`); a marks file made by hand is checked test by test,
the texts and lists left out filled (B-91: a traceback of `mkhtml --marks`); `embed.py --var` takes a JavaScript name only
(B-93); `svabuild.py --waves` of a dump not there is an error, not an empty result (B-94); the `--help` of `mkhtml.py` and
`vcd2wavedrom.py` and USAGE.md say how their `--lint-json` differ (B-95). **A sequence's or property's default that names a
formal before it takes that formal's actual** (B-96: `sequence s(r, q = r[*2])` as `s(x)` was `r[*2]` of a signal `r`).

## 0.50 — 6 November 2026

The review of 0.46–0.49 (`docs/reviews/review-2026-11-06-latest/`): a slice compared with the dump at its place, the page
owns A, the snapshot fills the rows a run lacks, a piece of waves carries its own state only.

- **A slice against the dump or a whole run is read at its place** (B-01): a slice made A with now as B (or the dump A, a
  slice B) compared the slice's 0 with the dump's 0 — identical waves said "differ". Now B is offset by the slice's start
  (`sva runs diff`: `(B −20 ns)`, JSON `offset`; the page's status: `B's … : a slice at its place`); two slices still
  compare from their first samples. While a slice is A the view moves by its start only between a slice and a whole one.
- **Edits on a run that lacks a row stay** (A-03): the view taken for the next run filled the missing rows by replacing
  every row's colour, radix, groups with the snapshot's; now only the rows the waves lack are taken from it.
- **The page names A** (A-05, B-04): Compare…, keep with a window, Save as FST… and the runs' compares send the run shown;
  the extension no longer guesses it from its own `shown` (a read that failed left the two apart: a slice of the wrong
  file). A file of Compare… is compared again with a new A (B-03: dropped without a word before).
- **now among the Bs while A is a run** (B-06, B-07): `sva runs diff --against RUN` and Δ all list it, `]r` reaches it;
  Δ all's numbers survive ⟳ (B-08); a slice of a run records its dump's size, time and file name (B-02).
- **A piece of waves** (A-07, B-05): its state is its rows' look and your marks (`PIECE_KEYS`) — no longer the saver's
  style, tools, find, FSM layer applied to whoever opens it; `r` reads a piece Load… opened; Load… of a piece in a VS Code
  tab opens it in a tab of its own instead of replacing the tab's dump.
- The hex fields of the colour pickers without a `MutationObserver` on the viewer (A-06). New checks for each of the above,
  the hex fields, the chord markers' edge snap, the `--zero` writer and the enum tables of slices.

## 0.49 — 6 November 2026

Slices: a range of the waves kept as a run of its own whose times start at 0, or saved as an FST; pieces compared with each
other from their first sample.

- **Slice ▸ in the right button's menu over a range** (VS Code). **Keep as a slice (Runs)** keeps the range of the waves
  shown (the dump, or the run that is A) as a run of its own, every signal, its times from 0: its first sample is 0. Two
  slices (two bursts of one dump, or of two runs) compared as A and B line up on their first samples; `]w` walks through
  them in one window. The row says `slice 120 ns … 145 ns, from 0`, the name by default `tb.vcd 120 ns–145 ns`. While a
  slice is A the view's times (the window, the cursor, your markers, bookmarks, spans) go with its start, and back on now.
  **Save as FST…** writes the range as an FST file of its own, its times from 0, where the save dialog says.
- **The CLI**: `sva vcd --zero` (a cut's times from 0), `sva fst DUMP --from T --to T [--zero] --out PIECE.fst` (a window of a
  VCD or an FST as an FST, the enum tables and the types file's FSM states kept), `sva runs keep DUMP --from T --to T` (a
  slice: `slice {from, to}` in `runs.json`; a run's FST as DUMP: a slice of that run, of its dump at its time there);
  `wave_runs` `keep` takes `from`, `to`. The extension's runs ops: `keep` with `from`, `to`, and `cut`.

## 0.48 — 6 November 2026

Markers at once, with the mouse: the left button clicked while the right one draws a range.

- **A marker at each click of the left button while the right one is down**, asking nothing: its label the next of `M1`,
  `M2` …, its time as the cursor's (on an edge of the signal there; alt: not). On a signal's row its text goes on the line
  over that row, or under it when over it something is drawn there already (a text, a bookmark, a Δ), so the texts do not
  overlap (both taken: over it); on such a line, on it; on the axis, at the top. The right button released then opens no
  menu (the range stays); the labels, colours and Δ bounds are filled in the Markers list. Each marker is one step of undo.

## 0.47 — 6 November 2026

Colours as hex codes beside their pickers; a piece of the waves saved as `x.wavelens.json` and opened on its own.

- **Every colour picker has its hex code beside it** (Paint, the menus, the lists of bookmarks, markers and groups): the
  code of the colour shown (`#c2255c`), to copy; a code typed or pasted in is applied as soon as it is one (`#c25` too), a
  text that is not one is marked and not applied, Esc puts the picker's code back.
- **Save as WaveLens (JSON)** in the menu of a box selected on the waves (the right button): the selected signals' exact
  changes over the box (the value at its start and every change in it), their colours, radix, enums and groups, and the
  markers, bookmarks, spans and arrows inside it, as `name.wavelens.json`. It opens on its own: Open…, a drop or Load… in a
  page; in VS Code *Open in WaveLens* (or as the editor of `*.wavelens.json`), read whole, never lazy.
- `wavelenscat --check` (in `make check`) catches a name declared at the top of two sources: `wavelens.js` is the sources
  in one scope, and one such name stopped every viewer.

## 0.46 — 6 November 2026

Who is compared with whom: the runs kept, A and B on the list; a walk through the runs (review 2026-11-06, the run pick).

- **The Runs panel names A and B.** The list holds the dump of now (the row `now`: its time and size on the disk) and the
  runs; two rows carry a letter, lit where it is and a button on every row: **A**, the waves shown in the tab, and **B**, the
  run compared with A. The two names stand on the time axis (`A · #3 golden`, also with bands only, B-05) and in the status
  (`A #3 golden ≠ B #1 golden: 4 of 40 signals differ over …`). With three runs kept the list read `#3 tb.vcd · tb.vcd`
  three times under `A · tb.vcd` and nothing said which was compared (A-01, U-01, U-02); a run's second line now says when
  it was kept, the dump's time when it was written earlier ("of a dump of 12:03", `source_mtime`), its size.
- **A: a run's waves shown in the tab** (`w` on a row, its `A`; `]w` `[w` anywhere: now, then the runs, wrapping). The run's
  FST is read on the host as the dump is (converted once; a large one lazy), the view kept — the window, the rows, hidden,
  radix, paint, groups, Only, markers, spans, the panels — and B, if any, compared with the new A: two runs kept are compared
  with each other. With no B (`x`, *no B*) `]w` is the walk through the runs, each one's waves in the same window, nothing
  compared. A run that has not got a row of yours says which, and the row is back on the next run that has it (the view
  taken on now and on each run that had every row of it). ⟳ and a new simulation read the dump of now: A is now again.
- **B is the compare's** (B-01, B-02, B-03): the bar's ✕, `compare off` and Compare… with a file dropped the compare but left
  the run "compared" — its row lit, ⟳ in the panel and a new simulation compared with it again; a saved state did not
  carry it; `]r` `[r` lit one row and left the focus on another. B is now read from the compare (`compare.run` in the saved
  state, the window `runsOver` too) and `]r` moves the focus with it.
- **One compare made by the CLI.** The extension compares A with B by one `sva runs diff DUMP --run B --against A --page`
  (the test-case arithmetic was written twice, in the extension and in the CLI: A-02); `sva runs diff --against RUN` (every
  run, or the ones of `--run`, against a run kept; `--run now` the dump itself), `wave_runs` `against`; Δ all is against A.
- The panel lists once on a reload (B-06); a run asked by its number that the list has not yet is read again (B-07).

## 0.45 — 6 November 2026

A late window of a run read from its block, a run compared by test case, one compare made by the CLI; the leftovers of the
review of the runs (the page ↔ extension protocol in one table, the tests that hold the parts together, what breaks for a
reason other than a code change); a VS Code tab moved to a window of its own reads its dump, a VCD whose codes start with
`s` is read to its end.

- **VS Code: a tab moved to a window of its own reads its dump.** VS Code makes a moved tab's webview again, with the page
  of when the tab opened; over a remote connection (SSH, WSL) its loads from the dump's folder or the converted FST then
  answered 404 ("cannot read x.vcd"). The page now takes the dump from the extension as bytes when its URI does not come
  (said in the log), and the dump's store (the rows, the markers, the look) as it is now, not as it was when the tab opened.

- **The Modules panel's "Your groups whole" is a step of undo with no Only set too**: ctrl+Z undid the change before it.

- **A menu closes when the window loses the focus.** Its listener read the blur's target, the window, as a node: "Failed to
  execute 'contains' on 'Node'" in VS Code's log each time the focus left a tab with a menu open, the menu left open.

- **A VCD whose id codes start with `s` (or `b`, `r`) is cut to its end.** `sva vcd --signals`, `--from`, `sva diff` and
  the runs took the last `#time` of such a VCD for an id code (`b101 s0` then `#50`: `s0` read as a string's value) and
  stopped at its first time; the tail is now read forwards from a line's start, the header's codes no times.

- **`wavelenscat --check` finds a name declared nowhere** (A-09 of the review of the runs): a name read in `wavelens.js`,
  the plugins or the extension's files that nothing declares and no browser or node has (`tools/jsnames.py`, no eslint).

- **One compare, made by the CLI** (A-01, A-02, A-03 of the review of the runs). `sva diff --page` writes the compare in the
  shape a page takes, B's values of the signals that differ in it (at most 32 MiB, else `cutError`): a config's `"compare"`
  (svabuild), VS Code's Compare… and the Runs panel are one call each, the shape and the cut made in one place (the panel's
  compare now carries the notes and segments a config's has). `sva runs` calls the comparison and the FST writer as
  functions, not through argument lists (the signals read once, a case's window set on the options). `sva runs` and
  `wave_runs` find VS Code's `wavelens.runsDir` in the workspace's `.vscode/settings.json` above the dump: the shell, an
  agent and the panel keep and list the same directory.

- **A run compared by test case** (F-02 of the review of the runs, the phase 2 of the runs kept). A run keeps its test cases,
  a name and a window each: cocotb's `wavelens.marks.json` beside the dump (not older than it by ten minutes), `--cases FILE`
  (marks, a list, spans) or, in VS Code, your spans with a label when Keep this dump… keeps it. A span whose name is a case of a
  run (`TC3 ` and ` · PASS` left out, as cocotb's spans are labelled) is compared with that case of the run, wherever it is in
  the run: B offset to it, over the shorter of the two — a click, `]r [r`, Δ all; the window's choice says "· a case", a run's
  row its cases. `sva runs diff DUMP --case NAME` (`--from/--to` the dump's window, else its cases), `sva runs set RUN --cases`,
  `wave_runs` `case` and `cases`; a run without the case is an error on its row.

- **A late window of a run as fast as an early one** (F-01 of the review of the runs). `sva diff --from` and `sva vcd
  --from` read an FST written in several blocks from the block that holds the window on, with every signal's value at that
  block's start (the blocks before it not unpacked; fst-reader skips that frame, so `sva` reads it); `sva runs keep` writes
  a VCD's FST in blocks of 1 MiB (+0.2 %). A window at 1.9 ms of a 2 ms run of a 37 MB VCD: 0.12 s, not 1.3 s, 10 MB, not
  27. `sva diff --json` says `read_from` for each dump. A VCD is still read from its start; so is an FST when a real or a
  string is among the signals (no frame of theirs) or with `--segment`.

- **Tests that hold the readers together** (A-05 part, A-08, A-09 of the review of the runs). One table of times
  (`tests/unit/times.json`) run against the seven readers of a time (the tools, the page's `parseT`, `links.js`, the cocotb
  library, the CLI), each one's own rule for a plain number or a sign written in the table; `wl.measure` refuses a bound
  of `inf` / `nan` / `1e400ns` (taken before: a number NaN went into the marks as JSON's NaN, a text one judged nothing). The extension's unit tests share one fake `vscode`
  (`tests/unit/vscode_fake.js`). `wavelenscat --check` (so `make check`) fails on a key of `WaveView.prototype` defined twice.
- **One rule of naming a signal** (A-07 of the review of the runs). A name means the same row in the viewer's commands (the
  page and `viewedit.py`), a config's `signals` (`vcd2wavedrom.py`, under `--scope` first) and an agent's `wave_*` tools:
  the full path, the row's name, the end of a path, a longer path ending with one, a bit, of several the one nearest the
  top (`tools/common.py` `pick`). Where they differed: a config takes the end of a path (`fifo.count`), a bit (`data[3]`)
  and the nearest of one net (`clk`), and refuses bits a bus has not got; the commands take an array element either way
  (`mem[1]`, `mem.[1]`); an agent takes a longer path ending with one. `wavemcp.py`'s live link is `tools/wavelive.py`,
  `viewedit.py`'s page and config files `tools/wavepage.py` (A-10; every name where it was).
- **One table of the messages between a VS Code tab and the extension** (A-05, T-03, T-05, T-09 of the review of the runs).
  `vscode/protocol.js`: each message of the page, the keys it sends and the answers it gets (the Runs panel's per
  operation). The extension answers a message none of it (an unknown type, a key missing) with an error and goes on; the
  smoke's fake host answers by the table and fails on a message or an answer it does not name; a unit test walks every
  type through the real extension and the CLI. The smoke drives the Runs panel's keys (`k` `e` `a` Delete, Esc in the form
  and in the list, ⟳), the host's errors and a removal not confirmed, each runs message read back with its keys; a run step
  in `vscode/test/e2e.js`; your groups under Only with a copy and a bus's bits in them, the panel's box undone and redone.

- **What breaks for a reason other than a code change** (T-04, T-06, T-07, T-08 of the review of the runs). A flag the
  tools or the extension give `sva diff` / `runs` / `vcd` / `fst` that the CLI's usage does not name fails `make unit`
  (`test_cli_flags.py`). The VS Code extension on a Windows host runs `bin/windows-x86_64/sva.exe` (`make dist-windows`) and,
  with none, says to set `wavelens.sva`; it and `wave_diff` / `wave_runs` read the CLI's JSON after wellen's `WARN:` lines
  (Windows, where sva cannot put them aside). The CLI's lines of progress come from one function (`sva diff --large-bytes`
  shows them on a small dump, for the tests); the next `sva fst` / `sva vcd` removes the part or temporary FST a killed run
  left (its process gone, 10 minutes old). `make unit` says its 10 slowest tests and every skip with its reason; under
  `make check` (or `STRICT=1`) a skip fails unless it is of a program the gate does not build. The smoke's last line counts
  the pages a section opens and says "FAILED: n skipped with --strict" or "all checks passed, n skipped"; `--only` skips
  only the pages its sections read. `rows` after `bits` has its unit test.

## 0.44 — 6 November 2026

The runs kept of a dump: keep a run by hand, compare the run of now with it over one window, in VS Code, the shell and for an
agent; and the fixes of the review of the runs.

- **The runs kept of a dump.** A simulator writes its dump over the last one; now you keep the runs you want to look back at,
  by hand, and compare the run of now with them over one window. In VS Code **Runs…** (`gu`, *WaveLens: The runs kept of this
  dump*): **Keep this dump…** with a name, tags and a comment — the dump as an FST in `.wavelens-runs` beside it (`runs.json`,
  a `.gitignore` of its own; `wavelens.runsDir` elsewhere); a click on a run (↑ ↓, `]r` `[r` anywhere) compares these waves
  with it over the waves in sight or a span of yours, only that window of the run read (`sva diff`, then its values of the
  signals that differ there): the compare's bands, ≠, `]d [d`, A / B / A+B, the view kept from run to run; **Δ all**: every
  run's differences in the window on its row. In the shell `sva runs keep | list | set | rm | path | diff` (a line per run:
  how many signals differ, the first difference); for an agent `wave_runs`.
- **The fixes of the review of the runs** (`docs/reviews/review-2026-11-05-runs`). B-01: `sva runs diff` holds the first
  difference of a run, not every one (`sva diff --limit` bounds the differences held; `only_a`, `only_b` whole whatever it
  is): its memory is `sva diff`'s. B-02: VS Code's tab no longer throws EPIPE when the CLI exits before reading its input (one
  way to run it, its stdin guarded). B-03: a `.gitignore` of `*` only in a directory of runs of its own; a folder of yours gets
  one of the runs' files. B-04: `rm` finds every run first. B-05 … B-12, B-19 … B-21: the panel follows your span by what it is,
  comes back with the dump read again and compares with the run again, lists the runs of this dump (the others counted; `--all`),
  reads the list again for `]r [r` and when `runs.json` changes, compares once the list's keys stop (the compare before
  stopped), says equal or why the run's values are not shown, drops the compare of a run removed, keeps ✎ ✕ in reach of a long
  name, greys Δ numbers of another window. B-10, B-13 … B-18, B-22, B-23: `sva runs` takes DUMP for set, rm, path, keeps a
  run's FST kept again in its directory, checks `runs.json` (a file a plain name, a newer version refused), refuses an empty
  name and the options of another verb, takes `--opt=value`, says a wrong window once, a run that does not cover the window
  "not in this window", the signals of one side and a kind change in its text; old `.part` files swept; `wave_runs` `rm` in ns.
- **onlyGroups and 0.43's leftovers** (the same review). B-08: `]d [d` step to the differences of a group's row that Only keeps
  whole (the rows drawn, not the model's). B-30: `viewedit.py` sets the next Only set's `groups` from a state's `only` as the
  page does. B-24: an array element declared in its own scope (`$scope module ptr` + `$var … [0]`) is `top.ptr.[0]`, found as
  `ptr[0]`, `ptr.[0]`, `top.ptr[0]` by `wave_signals`, `wave_values` and `sva vcd --signals` (one `glued()` rule in the tools
  and the CLI). B-25: a window whose clock starts inside it numbers its first edge 0, as `wave_sample`; the period count with
  `cycleZero` before the window only for a clock running at its start. B-26: `mkhtml --lint-json` of a build that fails in a
  later view keeps the warnings of the views built. B-27: a marks file with a BOM is read (`--marks`, `wave_tests`). B-28: the
  lint `measure-empty` for a measure whose two ends are one time. B-29: a pattern spelling of a row (`wl.note(signal="*PSEL")`)
  at one moment shares that row's lanes.

## 0.43 — 5 November 2026

Your groups whole under Only, and the fixes of the review of 5 November: measures and cycles in a cut window, array
elements either way, the VS Code configuration, the tools of a test run and `viewedit.py` as the page.

- **Your groups whole under Only.** Only (the Modules panel's box, the command `only`) keeps your groups with every signal of
  them, whatever module it is of, folded or open as you left them: a group of signals of several modules stays in full while
  Only keeps a few modules. **Your groups whole** in the panel (the setting `onlyGroups`, true; `only {groups}`) turns it off:
  a group keeps the signals of the modules Only keeps, as before. In the saved state when not the page's setting.
- **The fixes of the review of 5 November** (`docs/reviews/review-2026-11-05`). B-04: `cycleZero` before the clock's
  first edge counts the edges before it at the clock's period only in a window cut out of a dump (the waves begin after the
  zero); a whole dump whose clock starts late numbers its first edge 0 again, as 0.41 and `wave_sample`. B-01: a measure's
  event on a signal that is no row builds (the signal read). B-16: a measure's ends in order; an event that never happens is
  the lint `measure-no-match` (a `to`: an open pair; a `from`: no measure), not a stopped build. B-06: `wave_signals` takes
  `[` as it is (`q[0]`, `q.[0]`, `top.q[*`). B-07: a view's signals, bookmarks and spans name an array element either way,
  two-dimensional ones too (`m[1].[2]`). B-12: a live `goto`'s `t` in ns. shift+← → never leaves the cursor inside a gap
  on the waves (B-16 of 3 November, half). B-20: `rows` lists the bits of a bus shown bit by bit, `["PADDR[7]", 1, "bit"]`.
  The VS Code configuration: a key takes every kind its comment names (`"log": false`, `"gapIdle": "2us"`), a colour taken
  out goes back, a configuration that breaks the viewer keeps VS Code's theme and keys, a file with a BOM is read, a save
  while a tab opens wins, a mark lands on its key's line (B-05, B-08, B-09, B-10). The tools of a test run: `--lint-json`
  prints `{"error"}` on a failed build (B-13); `wave_tests` of a directory reads every marks file by its content and names
  the files skipped (B-14); `wl.check` texts of dicts, sets and ranges in one radix (B-15); two spellings of one row at
  one time are one moment (B-17); a `marksColors` word that is no theme token or CSS colour and a `marksPhases` that is no
  boolean are refused (B-18); `with wl.checks()` with no check writes no bookmark (B-22). `viewedit.py` as the page: slice
  copies in `rows`, deleted with their signal's copies, what stood on one goes to its bus (B-02, B-03); the id answered is
  the new span's, marker's, expression's (B-11); times in refusals as the page writes them (B-21); `style name: null` the
  settings' style (B-23 of 3 November); `find` says the plugins' rows are not counted, and a plugin's group folded during a
  search stays folded in the state (B-19).

## 0.42 — 4 November 2026

Your configuration in VS Code, and the fixes and small requests of the cl_gev_eval_offload and au_psi5 reports: the cycles
of a window, the FSM panel by a command, checks in one radix, array elements under one name.

- **Your configuration in VS Code.** *WaveLens: Open the configuration* (⚙ in the tab's title): a JSONC file of the viewer's defaults,
  every key with its comment; saved, it is checked (not JSON, a wrong kind, a key that is none: marked in the file) and applied to every tab
  at once; one that breaks the viewer gives the defaults back; *Reset the configuration to the defaults*.
- **The bugs of the cl_gev_eval_offload report of 3 November.** WL-008: a check's list is in one radix, short or long
  (`expected [0x10000000]`, not `[268435456]`). WL-009: an element of an unpacked array has one name for every tool:
  `sva vcd --signals`, `sva diff --signals`, `wave_cut` and the `wave_` tools take `mem[1]` (Verilator's FST) and
  `mem.[1]` (what `wave_signals` lists) of an FST, a VCD and a cut. WL-010: a span's `signals` find their rows by the
  rule of the bookmarks (a row's name, a config's name, the dump's path), no `span-signal-missing` for a phase begun in
  ReadOnly.
- **The small requests of the cl_gev_eval_offload report.** `with wl.checks("…")`: one bookmark for the checks inside, "188 checks
  passed" (P-05b). A view's `"measures"` by events, as a span's ends (P-21). `mkhtml.py --lint-json`: the warnings with their fields
  and the rows they may mean (P-20). `wave_tests` of a directory: a regression in one answer, the failures first (P-19).
  `--marks-phases` / `"marksPhases"`: a marker at each phase; a config's marker at a time, `{"t", "label"}` (P-14). The marks of one
  time take a lane each, the rest one circle `+k` (P-15). A bookmark's `signal` by pattern, `wl.note(text, signal="*full")` (P-10).
  `"marksColors"`: the colours of the marks, hex or the theme's tokens (P-13).
- **The au_psi5 report of 4 November.** AU-WL-001: a window cut out of a long dump with `cycleZero` before it numbers its
  cycles as the whole dump does (the edges before it counted at the clock's period), not from 0. AU-WL-006: an FSM row with a
  `path` of its own in a group has its name in the FSM panel, not a slice of its path. AU-WL-005: the command
  `fsm_panel {signal?, tab?, off?}` opens the panel on an FSM's States, Changes or Diagram. AU-WL-002: a bookmark's text field
  shows the whole text on hover. AU-WL-003: every tool run as `python3 -I` writes no `tools/__pycache__` into the checkout.
- **Paint on the rows of your groups.** Paint (the find bar) and the menu's colour take every row selected with
  shift+click or highlighted with ctrl+click in your groups, not only the current one.

## 0.41 — 3 November 2026

Measurements, links to a moment, your own keys, tools for CI, and the fixes of the review of all of them.

- **Measurements.** The matches of an expression as markers; the Δ between markers in cycles and against a bound
  (`dmin` / `dmax`, a time or `"3 cycles"`; red when it is not kept, `? no clock` when it cannot be counted); the
  `measures` table (`view_get`, `viewedit.py --measure [--csv]`); `wl.measure` in a cocotb test, its pairs on the page
  (a rebuilt page shows its new ones, yours kept); `sharedMarkers` on a page of a view per test.
- **Links.** `page.html#t=…&sel=…&view=…&bm=…`, Copy link, `yl`, the `goto` command; times in a VS Code log or terminal
  as links to the dump's tab (`wavelens.logLinks`).
- **The page.** A config's view keeps its look (`"state"`, `viewedit.py --config`, `--from-page`); the library of
  expressions (`exprLibrary`); the transfers of the buses as a list (CSV, `bus_list`); a slice of a bus as a row
  (`duplicate bits`), the values at two cursors with the change in the row's radix (Copy A · B · Δ); undo of
  expressions and bindings; a filter in the menus' lists, Keep as span, a divider among your groups; the dump's
  statistics in the log; your own keys (`keys`, `data-keys`).
- **Tools.** `sva diff --results [--rank]` (two runs' assertion results), `mkhtml.py --junit --png [--png-width]`
  (`make html PNG= JUNIT=`), `wave_explain` (an expression's match, an assertion's failure, a difference, a time),
  `tools/fsmstats.py` / `wave_fsm` (`make fsm-stats`), `mkconfig.py --gtkw` (a GTKWave save file), `dumpscan.py --stats`,
  `make diff-results`.
- **The review of stages 16–28** (`docs/reviews/review-2026-11-03/stages-16-28/`): a check that did not run is no pass in
  the JUnit; a cover that stops matching fails `sva diff --results`; a refused command leaves nothing; what the SVG
  draws (a divider), what GTKWave writes (nested groups, aliases, marker names), the keys' corners.

## 0.40 — 3 November 2026

Keys that say what can follow them, and the bugs of an independent review fixed. `R` reads the dump again; a moment after `g` a box lists the menu.

- **The box of what can follow.** A moment after the first key of a sequence (`g`, `z`, `y`, `[`, `]`) a box lists what can come next, as LazyVim
  does: press the key or click it; it waits as long as it is open; Esc closes it and only it. Typed fast it never shows. `keyHints` sets the moment
  (200 ms; `false`: never). A key it does not list does nothing and says so; another first key starts its own box.
- **`g` is a menu of nearly everything**, listing what the page can do now: go to (`gg gl gt gT`), the markers and bookmarks (`gm`, `gM` a marker,
  `gB` a bookmark, `gd` the Δ on / off, `gc` clear them), the state (`gs gL gr`), the dump (`gO gR gC`), `gv`, `gp`. `yn` and `yt` copy the
  selected signal's name and the cursor's time. Help has a section Menus.
- **`r` the state again, `R` the dump again** (⟳). With a second dump compared, ⟳ reads it again too and shows the run it showed.
- **From the review of 2026-11-03** (`docs/reviews` on dev): a view key that is no name (`my-view`) builds a page that opens; a highlight of more
  than six rows keeps its colours through a state; Esc in the expression editor's fields no longer resets the viewer; Clear all leaves the page's
  own bookmarks for the next load; a marker on a signal not in these waves goes to the top and is said; no "Δ 0"; Set on the cursor field as it
  shows the cursor keeps it exact; a copy gone takes its hidden bits.
- **A time outside the waves is refused** for a bookmark, a marker or a span's end (from 0 when the waves start later), in the page and in
  `viewedit.py`; going to a bookmark made for other waves stops at their end.
- **`viewedit.py` answers as the page:** colours the page refuses are refused, `set_state` takes a state's keys only, `rows` gives the hidden rows
  where they would be (they came last), `view span / at` keeps the window within the waves, texts and numbers as the page reads them. The smoke
  test now compares the two sides' answers command by command.
- **`wavemcp.py`:** spans and the Δ of `deltas` in ns, as every other time. **`dumpscan.py`:** a byte order mark before `$timescale` no longer
  loses the unit; a scope with no name. **`wavelens_cocotb`:** a label or colour that is no text no longer takes the test's verdict; a test awaited
  inside another is a part of it.

## 0.39 — 2 November 2026

One signal in two forms, markers that measure, and marks that ask less of a test. Two keys changed: `b` is a bookmark now and the bits are on `B`.

- **Duplicate.** The right button on a name or on the waves shows a signal again in a row under it, `PADDR #2`, with its own radix, analog form and colour: a bus in hex
  and as a step plot at once, an enum's numbers beside its names. **Remove the copy** leaves its bookmarks and markers on the signal. Kept in a state, a reload, your groups and undo; `data#2` names it in
  the commands, and the command `duplicate` works on a page that is not open too.
- **Keys.** `m` a marker at the cursor, with its label asked; `b` a bookmark; `B` a bus bit by bit (it was `b`). `]b [b` step through the bookmarks, `]m [m` through the markers (`]m` was the bookmarks).
- **The time between markers.** **Δ between markers** in the head of their list draws an arrow with the time in its middle on a line of its own over the rows. Drag it up and
  down to the line over or under a signal. Each marker's arrow goes to the next in time or to any other, through the ones between: the **→** choice in the list, or the dot at its
  far end dragged to a marker. One arrow per marker: A → C takes the place of A → B, and the last marker can go back. The command `deltas`.
- **Colour on the lines between the rows.** The right button there paints what is on the line: Δ arrows, markers' texts, bookmarks, an arrow's label. On a Δ arrow: its colour.
- **Hidden markers.** **hidden** keeps a marker in its list, off the waves, the pictures and `]m [m`; the Δ goes through it.
- **Clear all** in the Markers list, **Clear bookmarks and markers** in the right button's menu: every bookmark, arrow and marker of yours; undo brings them back.
- **Cocotb marks.** `@wl.test(signals=[...])` adds a test's rows to its view (the view key `"also"`, a missing name is a lint warning, not an error); `wl.step` is a phase in one line; every
  check is counted, in a loop too; the docstring's first paragraph is the test's line and all of it is in the first bookmark; a long value is short by its circle and whole in the list, and two lists say
  where they part; `check(why=)` is read only on a failure; `Marks(hide=)` and `__tracebackhide__` pass a project's own check functions. A marker with `"on"` keeps its `"color"`.
  The attribute `step` of the marks is `step_name` now: `step` is the method. Old marks files still read.
- **The docs' fallback** for a run without the library failed on `@wl.test(signals=...)`: fixed, and a test runs what the docs print.

## 0.38 — 2 November 2026

The bugs found by moving 42 cocotb benches to the marks: a description no longer fails a test, a row keeps its name, and names find rows by one rule.

- **A phase in `ReadOnly`** no longer fails a correct test. It keeps its exact time: begun there it is a span on the `TEST_STEP` row, ended there the row goes
  back at the test's next call. No task writes later: one primed in `ReadOnly` and cancelled at the test's end crashes Verilator 5.
- **A row's name** no longer depends on the waves of another row: the first of two rows with equal transitions took its full path as its name. Every row of a
  view without `"hierarchy"` says where it is in the dump in a new key `"abs"`, which names nothing; `"same"` finds its net by it.
- **Paths of the dump find rows.** An expression by a path below the scope or a full path, an alias too; `cycleClock`, `gapClock`, `gapSignals`, `gapAux`.
- **Marks and bookmarks in a group.** A bookmark's `signal` as the config said it, or the path in the dump, lands on its row, in a group too.
- **A view's `"exprs"`** stay on the page without a `"bind"`.
- **Lint says what was silent:** `expr-name-missing`, `exprs-no-engine`, `gap-view-off` (`gapView` needs `gaps`, USAGE says so now), `setting-signal-missing`.
  A config that built with `--strict` may stop on one of them.

## 0.37 — 2 November 2026

The last state stays at hand, and every build gives the VS Code package.

- **The last state.** Load… remembers what it loaded: **Reload** in the bar and the key `r` read that file again with no dialog, after a dump
  opened in the viewer too; Load… opens in its folder. Where the browser keeps a file's handle (Chrome, Edge) it stays for the next page.
- **In VS Code** the state loaded last is the workspace's, whichever dump it was: Load… opens on that file, Reload works in every tab, and a dump seen for
  the first time takes it at once (`wavelens.openLastState`, on by default; ctrl+Z undoes it). A dump with a view of its own keeps it.
- **The package with every build.** `make check` builds `out/wavelens.vsix`; `make dist-linux` ends with `bin/wavelens.vsix`, committed with a version, so a clone
  installs the extension with nothing built. `mkvsix.py --plain` leaves out the checkout's commit: the tree alone decides the package's bytes, and `publish.py`
  refuses a version whose package is not the build of its tree.
- **cocotb: fixed.** After a run through a symlink a test's failure named `wavelens_cocotb.py` instead of the test's line: cocotb's assertion rewriting caches a
  compile with the path it was made under.

## 0.36 — 2 November 2026

A cocotb test marks up its own waves, on Verilator and on Questa, and each test can stand apart on the page.

- **Marks from a cocotb test.** `python/wavelens_cocotb.py`: `@wl.test()` writes each test's number into the testbench's `TEST_CASE`,
  `wl.phase` its phase's into `TEST_STEP`, `wl.note` and `wl.check` leave bookmarks, warnings and errors of the logs too. The run leaves a
  marks file beside the dump. A test's result is what cocotb says of it, `expect_fail` and `expect_error` counted the same way.
- **The page of a run.** `mkhtml.py --marks` (the config's `"marks"`): a span per test in the colour of its result, bookmarks at its start and
  end, PASS or FAIL with the expected value and the line of the test, names on `TEST_CASE` and `TEST_STEP`, jumps made of the changes of
  `TEST_CASE` in the dump. The window goes past the last test, so a failure where the dump ends stays in sight.
- **Each test apart.** `--marks-views` (`"marksViews"`): `whole`, all the tests on one waveform; `tests`, a view of each with a button per test
  and its result, one shown at a time, `page.html#tc3` opens that one; `both`, that and the whole run.
- **Without WaveLens.** `WAVELENS_MARKS=off` is plain cocotb; a tree without the library takes the same calls from a few lines under
  `except ImportError`. Either way `note` and `phase` do nothing and `check` still compares and fails the test.
- **Verilator and Questa.** `examples/cocotb_apb`: an APB3 slave under five tests, one finding a deliberate bug. `run.py [--sim questa]` (`make cocotb
  [SIM=questa]`) runs them and builds the page; its directory can be copied to a design of your own. Over the example the marks of the two
  simulators are identical (Verilator 5.046, Questa 2021.1).
- **MCP.** `wave_tests` reads a marks file: which tests failed, their windows, what they expected. `wave_page` takes `marks` and `marks_views`.
- **Docs.** The guide *cocotb tests*, with USAGE, the README, DEVELOPMENT, the reference and the MCP guide.

## 0.35 — 1 November 2026

The expressions as a list like the assertions', the waves cut to what they find, and the docs read against the code.

- **Expressions as a list.** The one-line field of the bar is gone: **ƒ Expressions** (`gx`) opens a panel under the bar. An editor
  of several lines offers the names as you type and checks the text. Each line says what it found (matches, the share of the time,
  first, last, shortest, longest), goes through its matches (a click, ◀ ▶, `]x [x`, `]X [X`, the keys of the list) and has a tick, a
  colour, a label, how it marks (band, line, strip) and **ƒ row**. On the waves every expression has a strip of its own at the top
  of the rows and a band or a line over them, in a saved picture and the static SVG too. Names also resolve in the one module at
  the top of a dump; a lazy dump reads what an expression needs first.
- **The waves cut to the expressions.** ✂ on one line or several has the gaps on the waves keep what those expressions find in
  place of the changes of signals: what lies between two matches for idle or longer goes, from keep after one to keep before the
  next, with the ends before the first and after the last. The gaps' frame, texts, jumps, ranges, saved pictures and WaveDrom all
  follow; your own gap settings come back with the last ✂ off.
- **API and MCP.** The commands `expr`, `expr_go`, `expr_matches` in the page and `view_edit`, `expr` in `viewedit.py`; `expr` takes
  `gap` and answers with `cut`, `gaps` answers with `gapBy`, `view_get` lists the expressions and says `gaps.by`. The setting
  `exprsOpen`. `"exprs"` keeps working: a text alone, or an object without `"row"`, still draws its row; new keys `label`, `color`,
  `on`, `row`, `mark`, `gap`.
- **The docs against the code.** USAGE, the guides, the reference, DEVELOPMENT, the SVA documents, the README and the tools' texts
  corrected: keys, labels, menus, sizes, stale statements; the parameters of the MCP tools and the tools' options described.
- **Fixes.** Every time in an MCP answer is in ns (`bookmark` go, `fsm_go`, `fsm_stats`, `compare`); a span is undone with the rest;
  `view_get rows` takes the `offset` its `next_offset` names; ≠ stays on a bus whose width wraps out of sight.

## 0.34 — 1 November 2026

The texts of markers on the lines of signals: dragged by the mouse, pale until a colour is picked, in the API and MCP.

- **A marker's text on any line.** Dragged onto a signal it sits on the thin line over that row (the upper half) or under it (the
  lower half), the line lifted bookmarks use. The drag also moves it along the time, on the edges of that signal; straight up or
  down, or with alt, the time stays. Up to the axis it is back at the top of the rows. A marker without a text is taken by the top
  of its dashed line and has a dot on the line.
- **Colour.** Pale by default, as before. The right button on a text: **Its text…**, **Colour**, **Pale again**, **Delete the
  marker**. A click puts the cursor on it with its label ready in the list; the list has its signal, ↥ ↧ and **pale** too.
- **API and MCP.** The command `marker` takes `signal` and `lift` (`signal: null`: the top, `color: null`: pale) in the page, in
  `viewedit.py` and in `view_edit`; `view_get` says them. A document's `markers` take `color`, `signal` and `lift`, the picture and
  the static SVG draw the line.

## 0.33 — 1 November 2026

The gaps on the waves: the viewer's own waves cut by the gap settings, tuned live, scrolled and measured through.

- **Gaps on the waves.** **Gaps ▸ on the waves** (`gv`, the setting `gapView`) cuts the waves in the viewer, not only the
  pictures: a change of idle, keep or the signals followed shows at once, also with idle and keep on the bar while it is on. A
  long dump pans at the same scale from gap to gap, up to the ends, and zooms at the pointer. The window, the cursor, the
  bookmarks and every jump stay in real time. A band under the axis says what each gap leaves out, a signal counted gets a tag
  over the gap, and a picture or WaveDrom saved cuts where the waves do.
- **Measuring through gaps.** A range or the cursors count the hidden time and clocks. With gaps on the waves a range says the
  cycles of their clock on any row, and an end on a gap's column takes the side of the gap nearer (alt: inside it), so a drag
  over a column measures that gap.
- **API and MCP.** `view.gapParts()` says what the waves keep; the command `gaps` takes `view` and answers with `cut`, `view_edit`
  gives it in ns, `view_get` tells the gaps' settings and, on a live page, `cut`.

## 0.32 — 31 October 2026

The fixes of the global review of 0.31: the gate catches what it missed, compare agrees with `sva diff` at its edges, the
tools say when the data is not there, the viewer holds 20 000 rows, every table of the docs is checked against the code.

- **Compare.** A result from anywhere (a saved state, an agent, another window) is cut to the page's time, and `]d` stays on
  the waves. The bits of a bus compare by their own values: bands, ≠, `]d`, overlay, B's view. The static SVG names the run it
  draws. A row of another width or kind is empty in B's view and is not the first difference, as in `sva diff`. A dump with
  no signal in common compares nothing and keeps the compare before it.
- **`sva`.** wellen's warning goes to stderr on Unix, so `--json -` and a cut stay clean (on Windows `svabuild.py` reads past it).
  A cut of a VCD with a last step over 64 KB ends at its time, not at 2^64−1. `--align` counts B's segments past A's last.
  `sva eval` with a window without an edge exits 2: it was a green run that checked nothing. `--from` / `--to` take any case,
  `µs` and an exponent, as the tools do. One line for a dump that does not read; "1 bit".
- **Tools.** `svtypes.py` checks a types file on load, `check` no longer falls over an entry without labels. One table of time units
  and one `parse_time`, so a config's `"100NS"` or `"0.1µs"` reads. `mkconfig.py --update` says when a scope looks renamed, `--map
  OLD=NEW` keeps its settings. A page whose edits block was edited by hand is refused with what to do. Python ≥ 3.9 is what the
  docs say now: it was what the tools needed.
- **MCP.** `wave_diff` and `wave_cut` take a tail of a path as the other tools. A time outside the dump is said in `notes`, a window
  wholly outside it is an error. `side` and `radix` are checked. `wave_signals` rows have one length, with `extra`. `view_edit`'s
  list marks what runs live only. `view_live rotate` makes a new key. `save` writes the file the agent named, not the one the
  page says; `Access-Control-Allow-Origin` is the allowed Origin, not `*`.
- **The viewer.** Above 4000 rows the names column holds those near the view: a find keystroke on 20 000 signals goes from 1.2 s
  to 54–159 ms. A group's name is text in the menu, a colour is checked before it goes into a style. A day of Open… leaves no
  listeners behind, and of two at once the later one stays. The open log appends a row. `picture` refuses above 5000 rows, a PNG
  above 16384 px. Sort is undone. A selection no longer rebuilds the column on a page with bookmark lanes. The keys come back to
  the waves after a click outside a menu. `view.js` is split into `bar.js`, `names.js`, `menu.js`, `look.js`.
- **VS Code.** A tab's `sva` processes go with it; the store of a dump that no longer exists goes at the next start.
- **Tests.** `make unit` holds `bits`, `compare.show`, the options of `sva diff` and the commands without a browser;
  `tests/unit/golden/api.txt` pins the public names. The budgets of smoke come from what it measures. The mutations that survived
  the review are all caught. cargo 312, unit 335, smoke 805.

## 0.31 — 31 October 2026

Two runs compared by looking at them: a key that flips the waves between the two, both over each other, the run shown
named all the time.

- **A, B, A+B** (the bar, once a dump is compared): **B** puts the second dump's values on these rows in place, so the
  cursor's values, the edges, the find, the FSM panel and the picture are of B and only what differs moves (the
  assertions stay A's, the time B does not cover is shaded); **A+B** draws both on the stretches that differ, a bit's B
  over its A in B's colour, a bus's row in two lanes with both values, `1 ≠ 0` in the value column.
- **Keys:** `d` flips A and B, `D` the overlay and back; `]d [d` work in all three. The time axis names the run shown, in
  its colour (`--wave-run-b`), and so does the picture.
- **Commands and agents:** the command `compare` takes `show` (`a`, `b`, `overlay`), alone or with `result` or `dump`, in
  `viewedit.py` and `view_edit`, live too; `compareView()` and the event `wavelens:compare` on a viewer; the config's
  `"compare": {"dump": "b.vcd", "show": "overlay"}` opens that way, the static SVG draws it; `"compareShow"` in the saved state.
- **B's values on the page:** only of the signals that differ, as the result's `"vcd"` and `"shift"` (at most 32 MB, none
  with `--align`: then bands only), read at its first use; the VS Code tab gets them too. An agent's view of a state
  leaves them out and says their size. **`sva vcd --signals-from FILE`** (`-`: stdin): a list too long for a command line.

## 0.30 — 30 October 2026

Two runs of one test compared without a page and without either dump in memory, the result on a page, and what a
Questa VCD leaves out of the design said.

- **`sva diff A B`** (`make diff REF= WAVES=`): two dumps (VCD or FST) compared change by change, each streamed by a
  thread of its own and merged by time — two VCDs of 214 MB in 7 s, 1.5 MB of heap. Values as Compare… compares them;
  `--map` renames a scope or a signal of A for B (one top each, named apart: paired by themselves); `--from --to`,
  `--offset`; `--segment tb_test` the counts per test case, `--align` case k of B on case k of A; text, `--json`,
  `--junit` (a test case per segment); exit 0 equal, 1 they differ, 2 a usage error. **`sva vcd --from --to
  --signals`** cuts a window: the values at `--from` as `$dumpvars`, the changes to `--to`.
- **MCP:** `wave_diff` and `wave_cut`; `wave_page` takes `compare`.
- **On the page:** a compare result as the WaveJSON extension `"compare"` (made by the build from the config's
  `"compare": {"dump": "b.vcd", "map", "offset"}`): the page opens with its bands, the static SVG draws them; the command
  `compare` (`result`, `off`; `dump` in `viewedit.py` and `view_edit`, live too); the compare is in the saved state
  (Save page, Save, Load…); `rows` and `view_get` say it. **Compare…** reads B once, only what the page shows (13 MB of
  2000 signals in 0.6 s), its progress said, ≠ … ✕ stops it; in VS Code through `sva diff` on the host.
- **`"spans": [{"every": "tb_test", "label": "case {value}"}]`**: a span per test case.
- **What the dump lacks:** the types declare every signal (`wavelens_types.tcl`: arrays and parameters too); the ones
  the dump has not got are counted by why — unpacked arrays, under generate scopes (`vcd add` without `-r`), other scopes,
  not dumped — by `svtypes.py check`, `mkconfig.py`, `wave_info` and the viewer's log. USAGE § What a Questa VCD lacks:
  what Questa 2021.1 writes, and a module of wires for an array.

## 0.29 — 28 October 2026

A bus read bit by bit, and the gaps' marks and counts where they were lost.

- **Bus widths on the names** (`PADDR [7:0]`; a packed struct's field its `[msb:lsb]`), in the viewer and the static
  SVG; `showWidth: false` leaves them out. In a narrow names column the name stays whole, the width whole or not at all.
- **A bus bit by bit:** a click on the width, `b`, or the menu's **Bits: N rows** — a row per bit under the bus
  (`PADDR[7]` … `PADDR[0]`), a signal like any other (selected, its edges, a bookmark, the picture); kept in the browser,
  the saved state (`bits`), undo and a page's edits; the command `bits` in the page and in `tools/viewedit.py`.
- **Gaps:** the marks `//`, `↑`, `+` are the row's, between the name and the value (a bus's width or a long name hid
  them); a signal marked `+` is counted with the default texts too (**time, cycles, +**; before only with **+ changes
  in a gap**), **Count its changes in a gap** turns the texts on; `gapCount` `rise` / `fall` / `any` draw their counts;
  the count over a gap more legible.

## 0.28 — 27 October 2026

What an agent missed while it built an annotated page of a real test (six views, 32 bookmarks, 19 assertions): times
found in the dump instead of by hand, markup on the waves, warnings for what the page would not show, a page a third
of the size, and tools to see and keep its work.

- **A bookmark at an event.** In a config `"at"` instead of `"t"`: `"posedge X"`, `{"signal", "value"}` (an enum label,
  a number), `{"expr", "clock"}` (an SV expression, the sva engine), `{"assert", "result"}` (an attempt of a binding),
  with `nth`, `from`, `to`; a marker `"on"` the same. The build finds the time; no match is an error naming the bookmark.
  One resolver with the MCP `wave_find` (`tools/wavefind.py`).
- **Markup on the waves** (the viewer and the static SVG): `"lift": "below"` (a lane under the signal), a bookmark's
  `"label"` by its circle, `{dt}` / `{cycles}` / `{cycles:CLK}` in arrow labels (filled where they are drawn), `"spans"`:
  coloured stretches of time over every row or some, their ends a time, an event or a bookmark (the `span` command);
  a bookmark's `"link"` opens another view of the page.
- **Lint** at every build (`mkhtml.py --lint`, `--strict`): a bookmark outside its window or on no row, arrows to no
  bookmark, markers that match nothing, bindings to no assertion, `svaShow` names of none, overlapping circles, unknown
  keys, hex enum fills in a theme that may be dark.
- **Assertions:** the sampled times once per view and clock (`sva.cycles`): six windows with 19 bindings 6.8 → 2.8 MB;
  a top-level `"report"` puts bindings into the printable section only. The panel says how many `svaShow` draws.
- **Agents:** MCP enum labels from the types file beside the dump, argument synonyms, an unknown argument an error;
  `view_edit {config}` (a rebuild keeps the marks); `view_get` with `picture` on a page's file through
  `tools/pageshot.py` (headless Chromium: PNGs of a page's views; the one tool outside the standard library, optional);
  `wavemcp.py --lean` (a third fewer characters per request).
- **Questa:** `wavelens_types` before `run` (a batch vsim ends at `$finish`), `wavelens_vcd FILE [ROOT]`.
- The APB example shows the new keys; README and guide pictures made again.

## 0.27 — 27 October 2026

A Questa 2023 VCD as the user's simulation writes it: its enums at their own width, and the dump cut off at its end.

- **A glued vector of any declared code.** Questa writes an enum declared `reg [2:0]` in 32 digits glued to its code
  all the same: read as the digits before a declared code, cut to its width (0.26 took only the code of that width).
- **A dump cut off at its end** (the simulator still writing it) is read up to the cut: a last value without its code,
  or a last time cut short (`#1` after `#10`), is left out with a note — the page, the tools and `sva fst`, which wrote
  no FST of it before (the VS Code tab had nothing). A time that goes back before the end stays an error.
- `tests/unit/vcd/cut.vcd`, `cut_time.vcd`; `glued.vcd` with an enum at its own width.

## 0.26 — 27 October 2026

The values of a Questa 2023 VCD's integers: written without their `b`, glued to their id codes.

- **A vector glued to its code.** Questa 2023.3 writes the value of an integer (an enum variable's code) as its digits
  glued to its id code, `00000000000000000000000000000001A&`, no `b`, no space; every reader left it out as a bit of a
  code no `$var` declares, and the FSMs of such a dump stayed `x`. The page, the tools and `sva fst` now read it as the
  digits of a code declared that wide (a note says it once); `sva eval` and `sva vcd`, which read a VCD through
  wellen (it stops at the first one), read an FST of it written in the temporary directory.
- `tests/unit/vcd/glued.vcd`: such a VCD.

## 0.25 — 27 October 2026

The FSMs of a Questa 2023 VCD by name: an enum the simulator wrote as `integer 32`.

- **An enum on an integer of the dump.** Questa 2023.3 dumps a variable of an enum type as `integer 32`, its code the
  value (2021.1 writes `reg [2:0]`); every FSM of such a VCD was left a number ("32 bits in the dump, 3 in the types").
  An integer wider than the enum its types give it now takes the enum's labels by the codes and is an FSM — in the
  viewer and the VS Code tab, `svtypes.py check`, `make html` and `sva fst` (its enum table on the integer's width). A
  `reg` of another width stays a number. The log says how many, a value that is no code of the enum (a number then),
  and only `x` in the dump (a VCD of `wlf2vcd`, which loses the values of enums); **Type…** says it of a signal.
- **No note for a real of the design** (`Floating point type`: an analog model's parameters, hundreds of notes).
- `tests/unit/types/int_enum.vcd` with its types: such a VCD to try it on.

## 0.24 — 27 October 2026

A log under the waves: what the page read and did, and what went wrong, a JSON file's error at its line and column.

- **The log** (the setting `log`): a strip under the viewer, at the window's foot while it is in sight, folded to its
  last entry with the errors and warnings counted, opened by a click or by an error; **Problems**, **Copy**, **Clear**.
  A dump read (signals, timescale, time; the reader's notes with their lines), the types or sources taken (typed paths,
  notes, signals left as numbers for another width, another run), Load… / Save / Save page, Compare…, the signals of a
  large dump read later. A dump opened again or Sources… keep it; in VS Code its errors go to *WaveLens: Show the log*.
- **A file that is not JSON says where**: a types file or a saved state, `name:line:column`, the line and a caret under
  the column; an empty file said so. `svtypes.py` and `mkconfig.py` say the same on the terminal. In VS Code a types
  file beside the dump that is not JSON was a toast only.

## 0.23 — 25 October 2026

A large dump opens at once in VS Code: every module and signal, the values of the ones you open read then.

- **A large dump read as it is needed** (VS Code, `wavelens.lazy`; auto: an FST of 4 MB, a VCD of 64 MB and more): the
  tab gets the header of the dump's FST — every module and signal, the top level open, its modules folded — and reads
  the signals on the screen from it as you open them (`reading…` for a moment); a VCD is made an FST once. A dump of
  643 MB: its modules in 0.3 s instead of its whole text read twice and cut to `dumpBudget` (which left modules out of
  the tree). Assertions, the FSM panel and `fsm_stats`, edge search, pictures read what they need first; the values
  are the ones the whole dump gives.
- **`sva vcd --header`, `--codes FILE`**: of an FST its declarations only, or the variables of some id codes with
  their changes.

## 0.22 — 25 October 2026

A VCD as an FST of our own with its FSM states kept, bookmarks that bring back the screen where they were made, the
markers and bookmarks in a list to step through.

- **`sva fst`: a VCD as an FST** beside it (`tb.vcd` → `tb.fst`), the way GTKWave's `vcd2fst` writes it, and with what
  `vcd2fst` drops: the enum tables of FSM states and their references, the other attributes, the header's comments,
  VHDL's 1-bit values; the FSM states of the design's types file (`tb.types.json`) written as the FST's enum tables, so
  GTKWave and Surfer show the state names. VCD and FST give one WaveJSON: no `$timescale` is 1 ps, an id code at another
  width a signal of its own, a `$var port` a wire. A log at the line (`tb.vcd:120: …`, five of a kind then a count,
  progress on large dumps), a part file of each run's own. VS Code **Convert to FST** (the explorer's menu, the tab),
  the MCP tool `wave_to_fst`, `make fst WAVES=…`. Tested against `vcd2fst` on generated VCDs and every fixture.
- **A bookmark keeps the screen.** Made with `m`, **Bookmark here** or a range, it remembers the row at the top of the
  waves; going to it (`1`–`9`, `]m [m`, the list, the command's `go`) scrolls that row to the top again (the way to it
  and to its signal opened), its time `bookmarkLeft` (0.2) from the left, the span you have; the list's cursor button
  takes the screen of now.
- **gm / Markers…** lists the markers and the bookmarks over the waves: ↑ ↓ step through them, the waves follow.
  **Bookmark here / Marker here** ask their text in a small box where you clicked; the FSM panel's details take the keys.
- **CI on this machine:** `.github/workflows/check.yml` runs `make check` on a self-hosted runner.
- **Review 2026-10-25** (Codex Astra, Fable, a verdict): its findings closed before this version
  (`docs/reviews/review-2026-10-25`).

## 0.21 — 24 October 2026

The panels and the scroll made firm, and the tests of review VI: what the gate checks now fails when the code is wrong.

- **The panels.** Modules and State machines keep the keys wherever you click in them (↑ ↓ Home End go on in the
  tree from a button too); any edge or corner sizes them, never past the window; they open again where they were, at
  their size, also after Sources… or ⟳; the narrow screen's drawer keeps its own size.
- **The time axis stays in sight.** With the page, down to the last rows under the sticky bar; in the rows' own box,
  the box is no taller than the window under the bar (120 px at least) and its end does not scroll the page on; the
  wheel over the rows brings the bar back when the page is past the viewer's top; shift+wheel is a pan only.
- **make vsix** writes `wavelens.vsix` (the same install line each time) and its copy `wavelens-<version>.vsix`.
- **Tests.** `svaverify.py` fails on an assertion left out beyond each example's list; the page's assertions against
  `sva eval` attempt by attempt; 40 generated VCDs against a model and the tools, read in byte pieces and cut at
  every byte; a contract of the types for the Python and page twins and 200 generated cases (it found Python taking
  an enum whose keys do not fit the width: fixed); the FSM panel's `fsm_go` and its Only / Add / undo / Save
  sequence; `make shots-check` fails on a picture that changed or was not committed (`tests/pngdiff.py`, the visual
  set `tests/visual`); time and memory budgets; `make unit-shuffle`; the VS Code e2e takes the results of its own run
  only, every check named.
- **Docs.** The FSM panel on docs/index.html and in the VS Code README, the guides' pictures made again (their bar had
  no Sources…).

## 0.20 — 24 October 2026

FSM states and structs of a VCD from the design's own types (Questa or Verilator), the state machines panel with each
FSM's states, changes and diagram; the theme and the version in the bar; tests that hold the bytes the tools write.

- **Types by path.** `<dump>.types.json` beside a VCD — Questa's `describe` (`tools/questa/wavelens_types.tcl`,
  `make questa`) or `verilator --json-only` (`svtypes.py verilator`; in VS Code **Make the types with Verilator**, no
  Python needed) — gives each signal the enum or struct of its own path, only where the width fits: packages,
  includes, arrays, nested structs, enums up to 64 bits. `mkconfig.py --types` (`--update` follows the file),
  `svtypes.py check`, a `"map"` of roots (`--types-map`, `--map`), the run's fingerprint (a file of another day, an
  instance the dump does not have). **Type…** on a name says where its labels come from.
- **State machines.** A panel of the FSMs in the tree of their modules with the state at the cursor: go to one, Only
  FSMs or add them to the view; its details — the states (entries, time held, never reached, values not in the
  table), the changes, a diagram — and a click takes the cursor to the next entry (shift: the previous); the right
  button and a box to pick them; the commands `fsm`, `fsm_stats`, `fsm_go`, `types`.
- **The bar.** ◐ switches the theme (in VS Code: its list of themes); the version with the branch and the commit the
  page was made from. VS Code keeps ctrl+G (`wavelens.keysToVSCode`); `gl` opens the groups list.
- **Big dumps.** Open… and Compare… read a VCD in pieces, never all of it in memory; `vcd2wavedrom.py` and
  `mkhtml.py` take less time and half the memory on a big dump, the bytes the same.
- **Tests.** Goldens of the bytes the converter writes (`make unit-bless`); `make check` builds the examples before
  the engine's tests and fails on a missing dump, and checks that the committed `sva.wasm.js` and
  `bin/linux-x86_64/sva` are the build of `sva/`; the VSIX's files; the reload in VS Code by its new values.
- **Fixes.** A `$comment` naming `$enddefinitions` in a header, 64-bit enum tables of an FST, labels that look like
  numbers in an FSM's states, a types file's own labels kept before the file's (and said so), `rtl/*.sv` typed in VS
  Code expanded, a bad `"map"` an error in the page as in Python.

## 0.19 — 24 October 2026

The waves in VS Code in its theme and with the dump's log, the names' own menu, state names of a VCD from the
SystemVerilog sources; fixes in the assertions' results, the bus decoders and the tools.

- **VS Code.** `wavelens.theme`: auto, vscode (the colours and fonts of VS Code's theme), light, white, dark, picked
  with a preview on the open tabs (**Choose the theme of the waves**). The dump's log: what the reader noticed (a code
  no `$var` declares, more bits than the variable has, a scope left open, the cut of `dumpBudget` …) by its line in
  the output channel WaveLens and in the Problems panel; an error it cannot read past says its line.
- **State names from the sources.** A VCD has no enum tables (Questa writes none): **Sources…** in the bar's dump
  group reads `typedef enum` / `typedef struct packed` from `.sv` files and names the state buses and the struct
  fields; in VS Code the workspace's sources do it at each read (`wavelens.sources`). No guesses: scoped
  declarations, a table only where its values fit the width.
- An integer / int / shortint / longint / byte variable without an enum table reads as signed decimal (Questa writes
  an enum on int as `integer`).
- **The names' menu.** The right button on a name opens the row's menu, as on the waves; a row of your groups moves
  up, down, to the top or the bottom of its group, a group's header among yours.
- **Fixes.** The assertions' results kept in the browser are of the waves they were evaluated on; AXI3 bursts by
  WID, APB / Wishbone transfers that do not end, an ack in its request's cycle; a failing FST converter is an error;
  MCP extrema by the radix's numbers; a slow Open… no longer lands over a later one, a compare that fails says which
  one stays, a width that is not a number of bits is 1; `make check` builds the fixtures before the unit tests.

## 0.18 — 23 October 2026

The project renamed to WaveLens; the guides for the first public release.

- **WaveLens.** The folder `wavelens/` (`wavelens.js`, `wavelens.css`, `wavelens.config.js`), the JS global `WaveLens`,
  `WAVELENS_*`, the localStorage keys `wavelens.*`, the saved state's marker `{"wavelens": "state"}`, the VS Code
  extension `vae-tech.wavelens` (commands and settings `wavelens.*`), the MCP server `wavelens`. No aliases: a page made
  before is refused by `viewedit.py` (make it again), a saved `.view.json` needs its marker renamed, the MCP client and
  the extension are registered again (uninstall the old `wavefw.wavefw`).
- **Guides.** New: [Modules](docs/guides/modules.html), [Compare two runs](docs/guides/compare.html),
  [Commands and scripts](docs/guides/commands.html), [VS Code](docs/guides/vscode.html). The viewer guide shows the
  bar's tools menu, the find's Mask and Select, the newer menu items and keys; every picture made again. The README
  for a first visit: what it does, a minute to try it, what each part needs.
- **Fixes in the docs.** The edge keys are `[e ]e` (or shift+Tab / Tab), not `[ ]`; the keys that ctrl or alt keep
  (ctrl+G, undo, alt+↑ ↓); a measured range is ctrl+drag; the edge style is in the style group; what a page needs for
  assertions and bus transactions (`sva.wasm.js`, `sva.js`, `bus.js`); the `sva` CLI's path in the repository; the VS
  Code settings' defaults.
- The FSM example reads its FST also without GTKWave's `fst2vcd` (through the `sva` CLI), so its states have names.
- `tools/publish.py`: a version as one commit of the public branch `master`, without the internal `prompts/` and
  `docs/reviews/` (DEVELOPMENT.md § Versions).

## 0.17 — 23 October 2026

The Modules panel (a click goes to a module, a box keeps Only the ones you pick), the waves in VS Code over
Remote-SSH / WSL, the bar's tools to taste, the find's Mask and Select.

- **Modules (`t`).** The modules as a tree over the viewer, without signals: per module its own signals and with its
  submodules, ● at the selected signal's module, a fuzzy filter, its own folding; moved by its header, sized by its
  corner, a drawer on a narrow screen. A click (Enter) goes to a module: opened, shown again when hidden, its first
  signal in the middle.
- **Only.** A box over names (ctrl+click / Space, shift+click, Only matches) keeps only those modules on the waves,
  with their submodules; the modules between them stay as headers, every other module goes. The modules the box
  names open (the nested ones too), the ones under them keep their folding. **Only: N modules ‖** in the bar pauses it,
  ▶ resumes, ✕ clears; a click on a module outside it pauses it. A layer over Hide: the find counts what it leaves
  out, the picture, WaveDrom, Paint, `]d` and the assertions' steps take only what is in the view; in the saved state,
  Save page and undo. The command `only modules? on? clear? open?` (page, `viewedit.py`, MCP `view_edit`).
- Designed and reviewed with Codex in six rounds.
- **VS Code over Remote-SSH / WSL** (`vscode/`, `make vsix`): a `.vcd` / `.fst` on the Linux host opens in a tab with
  the viewer (Open in WaveLens / Open With); nothing installed on the host (the static sva turns an FST into VCD text).
  Saving and picking files on the host, the view kept per dump, ⟳ after a new simulation (or at once), VS Code's
  theme, the viewer's keys kept from VS Code, the clipboard; an agent's `wavemcp.py` connects the tabs, `view_live`
  with a dump opens it in VS Code. The page's VCD reader reads the FST enum tables (FSM states by name). Tested in a
  real VS Code of Windows connected to WSL (`make vscode-e2e`); the plan reviewed with Codex.
- **The bar's tools to taste.** The right button on the bar: its tool groups (cursor, find, expression, list …) with
  a tick each, **Show all**, **Hide all**; a line with none left goes, `/` still floats the find (`toolsHidden`, kept
  in this browser and in the state).
- **Find: Mask and Select.** **Mask** keeps only the found rows on the waves with the modules on the way (`findMask`;
  the command `find … mask?`); **Select** selects the found signals (ctrl+click: adds them), so the right button takes
  them all (a new group, colour, radix, hide). The second background of neighbouring modules is 40% lighter. In VS
  Code the keys in a tooltip are readable again (its webview gave `kbd` and `code` its own colours).

## 0.16 — 22 October 2026

Fixes from the third review with Codex: the dumps read as a simulator wrote them, the SVA core, the viewer at scale, MCP.

- **Dump readers.** A value change on an indented line, after a tab or on the next line is no longer lost; `realtime`,
  `shortreal` and `real_parameter` are reals; a vector declared in parts (`data [7:0]` + `data [15:8]`, bit selects)
  is one vector merged bit by bit; two bits under one id code both follow it.
- **FST as fst2vcd writes it.** `sva vcd` reads an FST with fst-reader: the FST's names (bit selects glued, ranges
  apart, escaped names), every time of its table to the end of the dump, strings escaped as fstapi does. A VCD and
  its FST give the same WaveJSON again.
- **SVA:** `$past(e)` and `$sampled(e)` take the width of their argument, as a simulator does (`$past(a + b)` of two
  8-bit signals no longer keeps the carry).
- **Viewer:** compare, analog and the ≠ marks fast on thousands of signals and million-toggle clocks; Clear of the
  bookmarks keeps your markers; a batch of commands lays out what it hid before a picture; `cycleZero` a time.
- **MCP and tools:** `wavemcp.py` answers every request and checks the arguments against the schemas; a bus select
  has its own edges; pagination keeps every change; `view_get` → `set_state` keeps the times. A value saying
  `<!--<script>` no longer swallows the page.

## 0.15 — 21 October 2026

Five features from a review by Codex, each reviewed again by it: cycles, undo, your order, a page to send, two runs side by side.

- **Clock cycles.** The right button's **Cycles ▸**: a clock's rising edges numbered from cycle 0 in a band under the time
  axis; the cursor's cycle in the title (`cycle 147 ↑clk`), the second cursor's Δ in that clock, `c147` in the cursor
  field; cycle 0 at any edge. Settings `cycles`, `cycleClock`, `cycleZero`; the command `cycles`; drawn in the pictures.
- **Undo and redo** of what you edit — bookmarks, arrows, markers, groups, colours, radix, analog, hidden rows,
  highlight, gaps, cycles: **ctrl+Z**, **ctrl+shift+Z** / **ctrl+Y** (ctrl+Я on a Russian layout), **↶ ↷** in the
  bar's title line. A step is one action (a batch of commands, a drag, a field left); the cursor and the window are not
  steps.
- **Your groups in your order**: **alt+↑ / alt+↓** move a signal in its group (alt+shift: the group), a drag in the
  names moves signals and groups; `group … move`.
- **Save page**: the page as one file with your view in it (every viewer's state in its edits, the live link left
  out): whoever opens it sees what you saw. On a page that is all in itself (`make html`); setting `savePage`.
- **Compare two runs**: **Compare…** reads a second VCD over the waves; where it differs a red band and ≠, a signal it
  lacks struck; **]d / [d** to the differences.

## 0.14 — 21 October 2026

Fixes from a review by Codex: what a page shows is what the dump holds.

- **Known bits among x / z are kept.** A bus value whose nibble mixes x / z with known bits (`10x1`) was x in the
  page: its fields, radix `bin`, the page's assertions (which could disagree with `sva eval`) lost bit 0. It is now
  written in `tv` as `'b` and its bits; every other value stays hex, so the pages of clean dumps are unchanged. The
  value search and `wave_find` take a four-state literal bit for bit (`'b10x1`, `8'hx5`, `4'bx1`).
- **Save / Copy WaveDrom** keep at most 2048 cycles and say where they stop (head, foot, toast; `view.run`'s `cut`).
- **Steps on long runs** (edges, bookmarks, values) no longer skip events next to the cursor: the rounding step was
  1 ps at 1 ms of simulated time.
- **Signals left out of a page are named**: `meta.omitted` lists the dump's signals the config hid (`"show": false`) or
  the `dumpBudget` of a VCD opened in the page cut; the find says `no match · 1 not in the page` and how to add them.

## 0.13 — 21 October 2026

Where the rows scroll, switched on the fly; your groups one key away.

- **Scroll: window / page** in the bar's title line: the rows in a window of their own, or with the page — then the
  bar sticks to the top while its rows go by, the time axis under it; **▴** folds the tools to the title line (setting
  `toolsFolded`). Both kept in this browser, in the saved state, and the command `layout` (`view.run`, `viewedit.py`,
  `view_edit`).
- Your groups: the right button's **Groups ▸** (into a group, a new one, out, delete, go to one); **ctrl+G** lists them
  and goes to one (opened, in the middle, its first signal selected); `group … go` does it by command.
- A name of several signals takes the one nearest the top when that is one (as the MCP tools); switching the scroll no
  longer resets the sort.

## 0.12 — 21 October 2026

The viewer's commands: what its buttons do, a script, a file or an AI agent does by name — live in an open page.

- `view.run([{op, …}])` (`wavelens/src/edit.js`): bookmarks with their texts, arrows, markers, your groups, highlight,
  paint, selection, hidden and folded rows, radix, analog, cursors, window, range, order, style, find, gaps, edges;
  read: state, rows, a picture. Names by path, name, path tail or `*`; a bad command says why, the rest run.
- Your markers (a dashed line with a label) and your groups (a folder of signals at the top of the names) in the menu,
  the lists under the waves and the saved state (version 3).
- `tools/viewedit.py`: the same commands on a page's edits (a revision the viewer applies when it opens) or a
  `.view.json`; the smoke test holds the two to the same state.
- `tools/wavemcp.py`: `view_edit`, `view_get` (a PNG of the screen too), `view_live` — a page connected on 127.0.0.1
  shows the agent's edits at once and the person's go back to the agent; a closed page: its file.

## 0.11 — 21 October 2026

An MCP server: the tools of WaveLens for an AI agent.

- `tools/wavemcp.py` (standard library, stdio): `wave_info`, `wave_signals`, `wave_values`, `wave_changes`,
  `wave_sample` (a row per clock cycle, sampled as SVA samples), `wave_find` (an SV expression or sequence per cycle
  through the sva engine, or a signal's edges and values), `wave_stats`, `sva_check` (failures with their cycles and
  times), `wave_page` (a viewer page or WaveJSON to show a person); names by a tail of the path, times in ns, answers
  cut at a limit with how to go on; `--call TOOL JSON` from the shell. Claude Code: `claude mcp add wavelens -- python3
  -I tools/wavemcp.py`; Codex: `codex mcp add …`.
- `tests/mcp_bench.py`, `make mcp-bench`: eight tasks with known answers (the APB and FSM examples, a generated 3.5 MB
  dump) solved through the tools by a script (in `make check`), or by `claude -p` / `codex exec` agents with the server
  and without it, tokens counted: Claude Code (Sonnet 5.5) −24 % tokens and −28 % cost with the server, every answer
  right; Codex +33 % through MCP (it defers MCP tools), −3 % through `wavemcp.py --call` in its shell; the big savings
  on assertions and FST dumps, none on one number a short parser gets.

## 0.10 — 21 October 2026

Gaps: a long range of rare transfers as its transfers side by side.

- The pictures (PNG / SVG) and WaveDrom saved from the viewer's menu, and static SVGs, leave out the idle stretches
  where no signal but a clock changes (`gaps`, `gapIdle`, `gapKeep`; the signals they follow, the clock they count,
  the signals counted in a gap, the texts and the line of a break: `gapSignals`, `gapClock`, `gapAux`, `gapOnly`,
  `gapCount`, `gapLine`); the menu's **Gaps ▸** submenu; kept in the browser and the saved state.
- `vcd2wavedrom.py --auto-gap IDLE[:KEEP]`: the same cut in `--clock` mode, one `|` cell per gap.
- A measured range and the second cursor show the frequency of a period that long (`Δ 40 ns / 25 MHz`);
  `menuTipDelay`.

## 0.9 — 20 October 2026

The second global review and its cycle (stage 12): 71 of its 75 findings fixed.

- Gates that hold: a failing smoke section is a FAIL with a picture, not a traceback; `make shots` deterministic and
  `shots-check` in `make check`; the Windows CLI described as it is.
- The Python tools: one VCD reader rule for the tools and the page (time order, duplicate paths, escaped names, VHDL
  values, `$comment` in the body, real / string / event variables); `WaveError` instead of tracebacks; settings
  validated; 117 unit tests (`make unit`).
- The SVA engine: no panic on any input (UTF-8 lexer, a fuzz test, a macro budget), clock edges as IEEE 1800 9.4.2
  per time step, nullable repetition, checked requests, the term arena collected; `engine.rs` and `parse.rs` split;
  evaluation goldens; an error outside the subset names `docs/sva/LANGUAGE.md`; `sva report -h`.
- The viewer: listeners per viewer, Tab leaves the canvas, the second cursor by an edge index (draw 8 → 0.9 ms on
  400 000 clock changes), exact fixed point, the saved state checked and complete, the plugin API (`moveTo`, `fold`,
  `registerDefaults`) used by `bus.js` and `sva.js`, one `isEdge` and `stepTo`, ranges and Δ in the SVG; JS lines
  ≤ 160 columns.
- Tests: a smoke table of 206 unit cases (`WaveLens.internal`), `make sva-verify` (the examples' checkers in Verilator
  `--assert` against `sva eval`: 26 assertions agree).
- Docs: the SVA subset's skipped, accepted and limited constructs; ENGINE.md by the code; prerequisites; licences.
- `VERSION` and this changelog; `WaveLens.version` follows the project (it counted 1.x on its own before).

## 0.8 — 18 October 2026

The viewer as a wave window (`wavelens.js` 1.9 at the time): find options (Aa, Full, `.*`), ctrl+F, the menu on the
highlighted rows; the bar's tools one line per kind of work and a grey light theme; Save as WaveDrom; a run of
signals and a box of time and signals; a second cursor, value and X / Z search, float and fixed-point radixes, enum
colours; the analog style; packed structs as rows; a VCD opened in the page (Open…, drop, ⟳) and `wavelens/viewer.html`.

## 0.7 — 18 October 2026

Bus transactions (stage 11): AXI4, AXI4-Lite, AXI-Stream, APB, AHB, Avalon-MM / ST, Wishbone, OBI decoded from the
dump and drawn as rows. The viewer's state saved to a file and loaded; highlight tones; keys as in Questa's wave window
(vim for the lists); the edge style in the bar and a cursor that snaps to edges; a measured range and the right
button's menu (picture, radix, hide, fold, bookmark); tooltips with the keys on every control and a ? box.

## 0.6 — 18 October 2026

Expressions and Why (stage 10): an expression in the bar finds the times it becomes true and draws as a row (ƒ); the
selected attempt of an assertion taken apart into its booleans, cycle by cycle. Assertions edited in the page (✎) and
read again from the disk (⟳, Watch); the assertions as a table with attempts as brackets; build products in `out/`
and the prebuilt `sva` CLI in `bin/` (`make dist`).

## 0.5 — 18 October 2026

The first refactoring cycle (stage 9.1, 9.4) after the first global review: repository hygiene, LICENSE,
`make check / clean-all / fmt / lint`; smoke with skip accounting, `--strict`, `--only` and a synthetic big page;
conformance against stock WaveDrom; the SystemVerilog style guide; README split into USAGE and DEVELOPMENT;
`wavelens.js` split into `src/*.js`; the viewer's plugin API (tokens, tools, events) with `sva.js` on it only.

## 0.4 — 18 October 2026

SystemVerilog assertions (stages 3–8): a Rust engine for a subset of IEEE 1800 SVA (parser, expansion, evaluation by
threads, results JSON with a schema), the `sva` CLI (`sva parse`, `sva eval`, `sva report` with Markdown, HTML, JUnit),
the same engine as WebAssembly in the page: the assertion list, binding to instances, evaluation on demand, attempts,
steps and failures drawn on the waves, statistics, the failure list, reports; two reviews and their hardening.

## 0.3 — 17 October 2026

The project's shape (stages 1–2): `wavelens/ tools/ examples/ docs/ tests/ work/`; the APB, AXI-Lite and FSM examples
with Verilator testbenches (`make examples`); README with screenshots (`make shots`); colours per group.

## 0.2 — 17 October 2026

An interactive viewer: highlight of instances, expand / collapse, edge search, bookmarks with notes and arrows (in
lanes), FST dumps and FSM enum labels, the built-in dump reader (wavepeek optional), modules shaded, fuzzy find with
highlight / open / paint, Esc everywhere, the cursor group (a time, a span around it).

## 0.1 — 17 October 2026

The first version: `wavelens.js`, a WaveDrom-format canvas viewer and static SVG, the VCD → WaveJSON tools and config
files.
