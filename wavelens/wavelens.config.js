/* wavelens.config.js — global settings for every wave on a page. Load it before wavelens.js:
     <script src="wavelens.config.js"></script> <script src="wavelens.js"></script>
   The same keys work in a WaveJSON "config" object (one diagram), in data-config='{…}' on one element, in the
   "config" section of a vcd2wavedrom.py / mkhtml.py config file, and in WaveLens.configure({…}) at run time
   (null removes a key). Values here are the built-in defaults, except sortIgnore. Layers, later wins: these, the
   diagram's "config", the element's data-* / options, and one of the viewer's own: the edge style picked in its bar,
   kept in this browser for that viewer (the bar's "auto" gives the setting back). An unknown key is a console warning
   in the page and an error in the tools. */
window.WAVELENS_CONFIG = {
  theme: null,                  // 'light' | 'white' | 'dark'; null = auto (prefers-color-scheme)
  colors: {},                   // trace bus x xfill z bg header grid text muted accent page c3…c9 band, or any --css-var
  rowHeight: 26,                // px: signal row
  groupHeight: 22,              // px: group header row (static SVG default: 20)
  spaceHeight: 14,              // px: {} spacer row (static SVG default: 12)
  headerHeight: 24,             // px: time axis of the viewer
  nameWidth: 200,               // px: name column of the viewer
  fontSize: 11.5,               // px: signal names
  labelSize: 11,                // px: bus value labels
  fontMono: null,               // CSS font-family list for names/labels (default: IBM Plex Mono, …)
  fontBody: null,               // CSS font-family list for titles (default: IBM Plex Sans, …)
  traceWidth: 1.4,              // px: 1-bit traces and z lines
  busWidth: 1.2,                // px: bus outlines
  sort: 'none',                 // initial order: 'none' (file order) | 'asc' | 'desc'
  sortIgnore: ['i_', 'o_'],     // name prefixes skipped when sorting (i_valid sorts as "valid")
  compareMask: true,            // a dump compared: the red mask over the differences (▒ in the bar, gb); false: d flips between the runs alone
  scrollbar: true,              // the scroll bar at the foot of the waves: all of them, the window its thumb (held: the window's ends)
  sortButton: true,             // the bar's Sort button and the sort prefixes field (⚙ Sort prefixes)
  hint: true,                   // help line under the viewer
  style: 'auto',                // edges: 'auto' | 'wavedrom' (slanted) | 'questa' / 'square' (vertical, like a simulator)
  radix: 'auto',                // bus values: 'auto' (≤6 bits dec, else hex) | 'hex' | 'dec' | 'signed' | 'bin' | 'oct' | 'ascii' | 'float' | fixed point 'q8' / 'sq15'
  enumColors: null,             // the fill of a bus value by its label or number: {"ACCESS": "#d0ebff", "3": "c5"}
  fold: null,                   // groups folded at start: true | depth (number) | ['group.path', …]
  highlight: null,              // instances highlighted at start: ['tb.dut.u_tx', '*.irq'] (paths, names, * patterns)
  dim: 0.3,                     // opacity of the rows that are not highlighted
  groupColors: null,            // one colour per group: {aw: '#339af0', 'tb.dut.u_rx': '#37b24d', '*.fifo*': …} (path, name, * pattern)
  bookmarkLeft: 0.2,            // going to a bookmark (1–9, ]m [m, Markers…, its list): its time this far from the left of the waves (0 … 0.9)
  arrowLabels: 'lane',          // bookmark arrow labels: 'lane' (a thin row of their own between signals) | 'overlay' (on the arrow)
  laneHeight: 16,               // px per label in such a lane
  groupOrder: 'file',           // inside every group: 'last' = signals first, then the sub-groups (modules); 'first'; 'file' = as given
  onlyGroups: true,             // Only (the Modules panel's box): your groups stay whole, every signal of them; false: their signals by module
  findHighlight: true,          // fuzzy find: found rows in front, the rest dimmed
  findOpen: true,               // fuzzy find: every module folded except the ones with a match
  findMask: false,              // fuzzy find: the found rows only, with the modules on the way to them
  findCase: false,              // find options (Aa Full .* in the find group): the case matters,
  findWord: false,              //   a word is the whole name (a.b: the end of the full path),
  findRegex: false,             //   the query is a regular expression (grep -E, JavaScript RegExp; \< \> as in vim)
  wheel: 'scroll',              // the wheel scrolls the rows, ctrl+wheel zooms (as in Questa); 'zoom': the wheel zooms
  dumpBudget: 3000000,          // a VCD opened in the page (Open…, dropped): the signals nearest the top up to this many value changes
  modulesOpen: 'large',         // the Modules panel open with the waves: 'large' a dump read as it is needed (lazyOpen, the VS Code tab), true always
  lazyOpen: 64,                 // a VCD of this many MB or more opened in the page: read as it is needed (0: every one, false: none, read whole)
  lazyBuckets: 2048,            // a large dump read by the window (the VS Code tab, a lazyOpen VCD): a busy signal read as this many buckets of the window
  lazyKeep: 16384,              //   a signal with at most this many changes in a window read exactly (more: reduced to the buckets)
  lazyWhole: 1000000,           //   the most changes of one signal read whole for a feature that needs all of it (the FSM panel, gaps)
  lazyHeld: 2000000,            //   the changes held at most in the windows of the busy signals shown (the rest: their summary)
  svaOpen: false,               // sva.js: the assertion list open at start (false: folded, ▸ Assertions opens it)
  exprsOpen: false,             // sva.js: the list of expressions open at start (false: folded, ▸ Expressions opens it)
  busDetect: true,              // bus.js: the bus ports found by their signal names (AXI, AXI-Stream, APB, AHB, Avalon, Wishbone, OBI) drawn as transactions
  buses: null,                  // bus.js: ports of your own [{protocol, scope, prefix?, map?: {role: name}, clock?, name?}] (busDetect: false: only these)
  menuTipDelay: 2000,           // ms: the wait before a tooltip in that menu (the bar's: 350 ms)
  contextMenu: true,            // the right button on the waves (a range, the menu: Show as ▸, Here ▸, Export ▸ …) and on the names; false: the browser's
  exprLibrary: [],              // expressions of the project, offered to write: [{"text": "PSEL && !PREADY", "label": "wait"}] (or texts); the editor's completion, Library…
  sharedMarkers: false,         // your markers (and the Δ) the same in every viewer of the page of one dump (mkhtml.py --marks-views tests sets it)
  keys: {},                     // your keys: a key or a sequence -> the viewer's key it stands for, null: none; {"gx": "gm", "m": null, "ctrl+k": "ctrl+g"}
  keyHints: 200,                // ms after the first key of a sequence (g z y [ ]): a box says what can follow, to press or to click; false = never
  cursorSnap: 8,                // px: a click on the waves puts the cursor on an edge of that signal this near (alt+click: not); 0 = off (⚙ Snap to edges)
  showWidth: true,              // a bus's width after its name ([7:0], a field's [msb:lsb]; a click on it: the bus bit by bit); false: none
  moduleShading: true,          // signals of neighbouring modules on alternating backgrounds, a line where the module changes
  svaSignals: 'view',           // assertion groups (sva.js): the bound signals again under the steps: 'view' (viewers), true (also static SVGs), false
  svaShow: null,                // assertion groups drawn: null = all, or labels / * patterns ['apb_*'], or a search 'apb_* !is:cover'
  svaFilter: null,              // the Assertions panel's search at start: 'name* @signal in:scope is:fail', or {query, mask} (mask: the waves too)
  gaps: false,                  // the pictures and WaveDrom saved (menu of the right button; static SVGs too): stretches where no signal but a clock
                                //   changes left out, a break "|" in their place (the viewer's menu turns it on and off)
  gapIdle: 16,                  //   a gap where nothing changes this long: clock cycles (16) or a time ('2us')
  gapKeep: 2,                   //   kept after the last change and before the next one: cycles or a time; "2:4" two before, four after
  gapSignals: null,             //   the signals the gaps follow (paths, names, * patterns; the menu's "Gaps ▸ By this signal"); null: every one drawn
  gapClock: null,               //   the clock whose cycles gapIdle, gapKeep and the texts count ("Gaps ▸ Count in cycles of this clock"); null: the one found
  gapAux: null,                 //   the signals counted in a gap ("Gaps ▸ Count its changes in a gap"; any texts); null: with 'edges' every one but the
                                //   gapSignals and the clock
  gapOnly: false,               //   the viewer's picture and WaveDrom: only the gapSignals, the clock and the gapAux ("only them")
  gapCount: 'clock',            //   texts: 'clock' (under the axis the time left out and the clock cycles; under a gapAux signal its count),
                                //   'edges' (also a thin row under every signal when no gapAux: its rising / falling edges in the stretch
                                //   left out, a bus its changes), 'off'
  gapView: false,               //   the waves of the viewer with the gaps cut out, and live ("Gaps ▸ on the waves", gv); what you see is what you save
  gapLine: 'dashdot',           //   the line of a gap: 'dashdot' | 'wave' | 'waves' | 'zigzag' | 'double'
  maxHeight: null,              // e.g. '80vh' or 600: the rows scroll inside the viewer (the bar stays in view); null = page scroll
                                //   (the bar sticks to the top while its rows go by); ⚙ Scroll in the window switches on the fly
  toolsFolded: false,           // the bar's tools folded to its title line (▴ / ▾ in the bar)
  toolsHidden: [],              // the bar's tool groups left out: cursor, view, edges, marks, go to, find, expression, assertions, list,
                                //   prefixes, signal, file, compare (⚙ Tools in the bar, the right button on the bar; state, dump: file)
  toolsCompact: 'auto',         // the bar's short form (no group labels, the rarer controls behind each group's ⋯): 'auto' (a bar
                                //   narrower than 900 px), true / false: always / never (⚙ Short form)
  toolLayout: null,             // the bar's groups arranged: lines of their labels in order, e.g. [["find", "cursor", "view"],
                                //   ["edges", "marks"], ["list", "signal", "file"]] (a group not named: on its own line); null: the
                                //   default order. ⚙ Arrange the bar… makes one by dragging the groups (kept in this browser)
  stripGroups: ['find', 'marks', 'cursor', 'edges'],   // the bar's groups in the strip over the time axis, a band of its own under
                                //   its lines (seen with the tools folded too), each a box of its own; []: no strip (⚙ Strip over the
                                //   axis). ⚙ Arrange the bar… drags a group into it or out of it
  toolAt: null,                 // groups placed in their line or in the strip: {"marks": 0.5}, 0 (left) .. 1 (right) of the room the
                                //   line leaves them, or 'left' | 'center' | 'right'; a group not named: in the flow of its line (in the
                                //   strip: find, marks at the left, cursor, edges at the right). Arrange the bar… places one where it
                                //   is dropped (a grid of 16 px); the strip's 🔒 unlocked, a box's ⠿ drags it. Kept in this browser
  cursorStrip: true,            // false: the cursor and the edges not in the strip (as stripGroups without them)
  cursorStripAt: 1,             // the place of the cursor and the edges in the strip when toolAt has none (0.53's)
  // the clock cycles in a band under the time axis (the right button's Cycles ▸; kept in the browser, the saved state):
  cycles: false,                //   the band of cycle numbers on; the cursor's cycle in the title, Δ of the second cursor in them
  cycleClock: null,             //   the clock counted (a full path or a name); null: the clock found (a 1-bit *clk* / *clock*)
  cycleZero: null,              //   the time of cycle 0 (its rising edge at or after it); null: the clock's first rising edge;
                                //   before the waves begin (a window of a long dump): the edges before counted at the clock's period
                                //   (a clock that starts later than a period into the window: its first edge is cycle 0)
  log: 'auto',                  // the log under the viewer (what was done, what went wrong, a JSON file's error with its line): 'auto'
                                //   from the first thing done in the page (a dump read, Sources…, Load…), true / false: always / never
  savePage: true,               // the bar's Save page: this page as a file with your view in it (false: off; the page's text is kept for it)
  themeButton: 'auto',          // ⚙ Theme ▸ in the bar: auto, light, white, dark (in VS Code also its colours); 'auto': when the page
                                //   has no theme button of its own (viewer.html, the VS Code tab), true / false: always / never
  keysLeft: [],                 // keys the viewer leaves to its host, e.g. ['ctrl+G'] (the VS Code tab: wavelens.keysToVSCode, default
                                //   ctrl+G: Go to Line; the group list is gl then); ctrl+ is cmd+ too, a letter by its place
  version: true,                // the version in the bar's title line, and the build when the page has one (WAVELENS_BUILD: the branch
                                //   and commit mkhtml.py and the VS Code extension were made from)
};
