/* wavelens for VS Code — the webview's half, loaded before wavelens.js. The viewer stays as it is in a browser; what a
   browser does by itself and a webview cannot (or does on the wrong machine) goes to the extension host by postMessage:
   - localStorage: this dump's store, given in the page (#wavelens-host) and kept by the extension (workspaceState);
   - a download (an <a download> clicked: Save state, PNG, SVG, WaveDrom, the report) -> a save dialog on the host;
   - a file picker (an <input type=file> clicked: Load state, the .sv files, Open…) -> an open dialog on the host (Open…
     a dump: a tab of its own); no showOpenFilePicker (a handle of the client's disk); the files picked are kept by their
     path (in the dump's store), so ⟳ reads them again on the host (WAVELENS_REREAD: the File given is a copy in memory);
   - the last state loaded in this workspace: a handle over the host's file, for Reload (r) in every tab; a new dump takes it
     (wavelens.openLastState) when it fits the dump (stateFit: else said, r applies it); Forget the kept view: this dump's store
     emptied, the last state forgotten in every tab;
   - Compare… -> an open dialog on the host and sva diff there (the second dump, VCD or FST, never sent here): its result
     over the tab's waves (compareResult) — Compare… picks the file, Compare (g=) compares it over the window in sight;
   - the runs kept (WAVELENS_RUNS, the Runs panel): sva runs on the host (.wavelens-runs beside the dump), a run compared
     with A (the dump, or a run shown) over a window as Compare… compares; a run's waves shown in the tab (A: its FST read on
     the host as the dump is; ⟳ reads the dump of now);
   - navigator.clipboard.writeText -> the client's clipboard through VS Code;
   - the live link's EventSource / fetch / sendBeacon to 127.0.0.1 -> the host's 127.0.0.1 (the agent's wavemcp.py);
   - the theme: VS Code's light / dark, its own colours (wavelens.theme: vscode) or one of the viewer's;
   - a key the viewer took does not go on to VS Code (its webview forwards every keydown to the workbench);
   - the design's types beside the dump (tb.types.json: Questa, Verilator; by path), else the workspace's SystemVerilog sources
     (wavelens.sources): the enum names of a VCD's state buses (Sources… in the bar too);
   - what the reader noticed in the dump (wavelens:dump, wavelens:dumperror) -> the extension's log and Problems panel;
   - your configuration (WaveLens: Open the configuration, a JSONC file of the extension): at the start and each time it is saved;
     one that breaks the viewer: the defaults, the extension told.
   Then it opens the dump (fetched by its webview URI) in the viewer: ⟳ fetches it again, the view kept. */
(() => {
  'use strict';
  const vscode = acquireVsCodeApi(), G = window;
  const H = JSON.parse(document.getElementById('wavelens-host').textContent);
  G.WAVELENS_LINK = { name: H.name, link: H.link || H.name };   // Copy link of the dump's own waves: its path from the workspace (view.linkTo)
  G.WAVELENS_PATH = H.path;   // the page's path for the live link (edit.js liveHello): the dump's, as the agent names it
  // a page starts (the tab opened, or VS Code made its webview again: moved to a window of its own): the streams the page
  // before had opened are closed (this page numbers its own from 1 again)
  vscode.postMessage({ type: 'page' });

  /* ---- messages: a request and its answer by id, or a message of the host; each type, its keys and its answers in
     vscode/protocol.js (the extension answers one none of it with an error): a new one goes there first ---- */
  let seq = 0; const wait = new Map(), on = {};
  const call = (type, body) => new Promise(ok => { const id = ++seq; wait.set(id, ok); vscode.postMessage(Object.assign({}, body, { type, id })); });
  G.addEventListener('message', e => {
    const m = e.data || {};
    if (m.id && wait.has(m.id)) { const ok = wait.get(m.id); wait.delete(m.id); ok(m); return; }
    if (on[m.type]) on[m.type](m);
  });
  const view = () => (G.WaveLens ? WaveLens.views().find(v => v.root.isConnected) : null);
  const toast = s => { const v = view(); if (v) v.toast(s); };
  const b64 = buf => { const u = new Uint8Array(buf); let s = '';
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

  /* ---- localStorage: this dump's keys; the bar's, one for every tab (T-05 of docs/reviews/toolbar-2026-11-11) ---- */
  // the key wavelens.bar (the arrangement, the short form) and the tools' parts of a viewer's look (toolsHidden, toolsFolded) are
  // the extension's globalState: the same bar in every tab, a change posted to the others (gstore)
  const data = new Map(Object.entries(H.store || {}));
  const glob = { bar: null, look: {} }, GLOOK = ['toolsHidden', 'toolsFolded'];
  if (H.global && typeof H.global === 'object') { if (typeof H.global.bar === 'string') glob.bar = H.global.bar;
    if (H.global.look && typeof H.global.look === 'object') glob.look = H.global.look; }
  const isLook = k => k.startsWith('wavelens.look:');
  const parse = t => { try { const o = JSON.parse(t); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; } };
  const gput = (key, value) => vscode.postMessage({ type: 'gstore', key, value });
  const own = (k, v) => { if (v == null) { if (data.delete(k)) vscode.postMessage({ type: 'store', key: k, value: null }); return; }
    if (data.get(k) === v) return; data.set(k, v); vscode.postMessage({ type: 'store', key: k, value: v }); };
  const store = {
    getItem(k) {
      k = String(k); if (k === 'wavelens.bar') return glob.bar;
      if (!isLook(k)) return data.has(k) ? data.get(k) : null;
      const o = Object.assign(parse(data.get(k) || '{}'), glob.look); for (const x of GLOOK) if (!(x in glob.look)) delete o[x];
      return Object.keys(o).length ? JSON.stringify(o) : null;
    },
    setItem(k, v) {
      k = String(k); v = String(v);
      if (k === 'wavelens.bar') { if (glob.bar !== v) { glob.bar = v; gput('bar', v); } return; }
      if (!isLook(k)) { own(k, v); return; }
      const o = parse(v), g = {}; for (const x of GLOOK) if (x in o) { g[x] = o[x]; delete o[x]; }
      if (JSON.stringify(g) !== JSON.stringify(glob.look)) { glob.look = g; gput('look', JSON.stringify(g)); }
      own(k, Object.keys(o).length ? JSON.stringify(o) : null);
    },
    removeItem(k) {
      k = String(k);
      if (k === 'wavelens.bar') { if (glob.bar != null) { glob.bar = null; gput('bar', null); } return; }
      if (isLook(k) && Object.keys(glob.look).length) { glob.look = {}; gput('look', null); }
      own(k, null);
    },
    clear() { for (const k of [...data.keys()]) this.removeItem(k); },
    key: i => [...data.keys()][i] ?? null,
    get length() { return data.size; },
  };
  try { Object.defineProperty(G, 'localStorage', { value: store, configurable: true }); }
  catch (e) { vscode.postMessage({ type: 'log', text: 'localStorage: ' + e }); }
  try { Object.defineProperty(G, 'showOpenFilePicker', { value: undefined, configurable: true }); } catch (e) { /* none */ }

  /* ---- downloads ---- */
  const aclick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (!this.hasAttribute('download')) return aclick.call(this);
    const name = this.download || 'wavelens.out';
    fetch(this.href).then(r => r.arrayBuffer()).then(buf => call('save', { name, b64: b64(buf) }))
      .then(m => toast(m.path ? 'saved ' + m.path : m.error ? 'not saved: ' + m.error : 'not saved'), e => toast('not saved: ' + e.message));
  };

  /* ---- the last state: what Reload reads, whichever tab loaded it; the file is the extension's to name ---- */
  // a dump seen here before has a view of its own: a new one takes the last state. The html's word until the extension's: a
  // page VS Code made again (the tab moved to a window of its own) has the html of when the tab opened (B-66)
  let fresh = !data.size, lastPath = H.lastState || null;
  const lastState = p => ({ kind: 'file', name: p.replace(/^.*[\\/]/, ''), path: p, getFile: async () => { const m = await call('state-read', {});
    if (m.error) throw new Error(m.error);
    return new File([unb64(m.b64)], m.name, { lastModified: m.mtime }); } });
  on.laststate = m => { lastPath = m.path || null; const v = view(); if (!v) return;
    if (lastPath) v.keepState(lastState(lastPath)); else { v.root.wlState = null; v.stateShow(); } };
  // File ▾ Forget the kept view: every key of this dump's store goes (the viewer's own are gone already), the last state of the
  // workspace too (the extension tells every tab)
  document.addEventListener('wavelens:forget', () => { for (const k of [...data.keys()]) own(k, null); lastPath = null; picked.clear();
    vscode.postMessage({ type: 'forget' }); });

  /* ---- file pickers ---- */
  // the files a pick gave (the .sv files of Load assertions…): name -> path on the host, kept in the dump's store; ⟳ of the
  // assertions (sva.js) and ⟳ of the bar read them there again (reread: the extension reads only a file one of its picks gave)
  const PICKED = 'wavelens-host.picked', picked = new Map(Object.entries(parse(data.get(PICKED) || '{}')));
  G.WAVELENS_REREAD = name => { const p = picked.get(String(name)); if (!p) return null;
    return { kind: 'file', name: p.replace(/^.*[\\/]/, ''), path: p, getFile: async () => { const m = await call('reread', { path: p });
      if (m.error) throw new Error(m.error);
      return new File([unb64(m.b64)], m.name, { lastModified: m.mtime }); } }; };
  const iclick = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function () {
    if (this.type !== 'file') return iclick.call(this);
    if (this.classList.contains('cfile')) {   // Compare…: B picked on the host (its dialog); Compare then runs sva diff over the window
      const root = this.closest('.wv'), v = (root && root.waveView) || view(); if (!v) return;
      call('compare', { pick: true, of: v.runsA() }).then(m => {
        if (m.error) { toast(m.error); return; }
        if (m.path) v.comparePick({ name: m.name || m.path.replace(/^.*[\\/]/, ''), path: m.path });
      });
      return;
    }
    const state = this.classList.contains('sfile');
    call('pick', { accept: this.accept, multiple: this.multiple, state }).then(async m => {
      if (m.error) { toast(m.error); return; }
      if (!m.files || !m.files.length) return;
      if (state) { const f = m.files[0], v = view();
        if (v && await v.loadState(new File([unb64(f.b64)], f.name, { lastModified: f.mtime }), lastState(f.path))) vscode.postMessage({ type: 'state-kept' });
        return; }
      for (const f of m.files) if (f.path) picked.set(f.name, f.path);
      own(PICKED, picked.size ? JSON.stringify(Object.fromEntries(picked)) : null);
      const dt = new DataTransfer();
      for (const f of m.files) dt.items.add(new File([unb64(f.b64)], f.name, { lastModified: f.mtime }));
      this.files = dt.files; this.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };

  /* ---- the runs kept (the Runs panel, gu): sva runs on the host, in .wavelens-runs beside the dump ---- */
  G.WAVELENS_RUNS = {
    list: () => call('runs', { op: 'list' }),
    keep: b => call('runs', Object.assign({}, b, { op: 'keep' })),   // b.from, b.to: a slice of the waves shown
    cut: (from, to, of) => call('runs', { op: 'cut', from, to, of }),  // that window of the waves of (a run; 0 the dump) as an FST of its own
    // Compare… again: the file picked before (path) with the waves of now (of), over the view's signals and time
    compareFile: (path, signals, from, to, of) => call('compare', { path, signals, from, to, of }),
    // a run's number goes as "run" (the message's "id" is its answer's); dir: the runs' directory the page listed (the host
    // refuses the ids of another: it moved meanwhile)
    set: (run, b) => call('runs', Object.assign({}, b, { op: 'set', run })),
    rm: (run, dir) => call('runs', { op: 'rm', run, dir }),
    diff: b => call('runs', Object.assign({}, b, { op: 'diff' })),
    compare: b => call('runs', Object.assign({}, b, { op: 'compare', run: b.id, id: undefined })),
    cancel: () => call('runs', { op: 'cancel' }),   // the compare asked is not wanted any more (no B, ✕): its sva stopped
    // ★: the runs' directory the permanent one (keep false: no more): the setting wavelens.runsDir written -> {dir, dirOf}
    dir: keep => call('runs', { op: 'dir', keep: !!keep }),
    // A: a run's waves (0: the dump of now) as the dump's are served -> {file, handle}: ⟳ (the handle) reads the dump of now
    open: async (run, dir) => { const m = await call('runs', { op: 'open', run, dir });
      return m.error ? m : { file: await fileOf(m), handle, name: m.name }; },
  };

  // a file the page cannot show in this tab (a piece of waves Load… picked): opened in a tab of its own
  G.WAVELENS_OPEN = path => call('open', { path });

  /* ---- clipboard ---- */
  if (navigator.clipboard) {
    const writeText = text => call('clip', { text: String(text) }).then(m => { if (m.error) throw new Error(m.error); });
    try { Object.defineProperty(navigator.clipboard, 'writeText', { value: writeText, configurable: true }); } catch (e) { /* the browser's own */ }
  }

  /* ---- the live link: to the host's 127.0.0.1 ---- */
  const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//;
  const NativeES = G.EventSource, nativeFetch = G.fetch.bind(G), streams = new Map();
  class RelayedSource extends EventTarget {
    constructor(url) {
      super(); this.url = String(url); this.readyState = 0; this.sid = ++seq; streams.set(this.sid, this);
      vscode.postMessage({ type: 'es-open', sid: this.sid, url: this.url });
    }
    close() { this.readyState = 2; if (streams.delete(this.sid)) vscode.postMessage({ type: 'es-close', sid: this.sid }); }
  }
  G.EventSource = function (url, opts) { return LOCAL.test(String(url)) ? new RelayedSource(url) : new NativeES(url, opts); };
  on.es = m => {
    const s = streams.get(m.sid); if (!s) return;
    s.readyState = m.event === 'open' ? 1 : m.event === 'error' ? 0 : s.readyState;
    s.dispatchEvent(m.event === 'open' || m.event === 'error' ? new Event(m.event) : new MessageEvent(m.event, { data: m.data }));
  };
  G.fetch = (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (!LOCAL.test(url)) return nativeFetch(input, init);
    return call('http', { url, method: init.method || 'GET', body: init.body == null ? null : String(init.body) })
      .then(m => { if (!m.status) throw new TypeError('the agent\'s server is not there'); return new Response(m.text, { status: m.status }); });
  };
  if (navigator.sendBeacon) {
    const beacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = (url, body) => (LOCAL.test(String(url)) ? (vscode.postMessage({ type: 'http', id: 0, url: String(url), method: 'POST',
      body: body == null ? null : String(body) }), true) : beacon(url, body));
  }
  let link = null;
  on.live = m => { if (m.link === link || !G.WaveLens) return; link = m.link;
    try { WaveLens.live(link); } catch (e) { vscode.postMessage({ type: 'log', text: 'live: ' + e.message }); } };

  /* ---- the theme ---- */
  // wavelens.theme: auto (VS Code's light / dark), vscode (the colours of VS Code's theme over its kind), light, white, dark
  const VSC = document.createElement('style');
  VSC.textContent = `html.wl-vscode { --bg: var(--vscode-editor-background); --panel: var(--vscode-editor-background);
    --panel-2: var(--vscode-sideBar-background, var(--vscode-editor-background)); --fg: var(--vscode-editor-foreground);
    --muted: var(--vscode-descriptionForeground, var(--vscode-editor-foreground));
    --line: var(--vscode-panel-border, var(--vscode-editorGroup-border, var(--vscode-descriptionForeground)));
    --accent: var(--vscode-textLink-foreground, var(--vscode-focusBorder)); --accent-soft: var(--vscode-editor-selectionBackground);
    --wave-1: var(--vscode-editor-foreground); --wave-band: var(--vscode-sideBar-background, var(--vscode-editor-background)); --font-body: var(--vscode-font-family); --font-mono: var(--vscode-editor-font-family); }`;
  document.head.append(VSC);
  const looks = t => (['auto', 'vscode', 'light', 'white', 'dark'].includes(t) ? t : 'auto');
  let themeSet = looks(H.theme);
  const theme = () => { const c = document.body.classList, h = document.documentElement;
    const kind = c.contains('vscode-light') || c.contains('vscode-high-contrast-light') ? 'light' : 'dark';
    h.dataset.theme = themeSet === 'auto' || themeSet === 'vscode' ? kind : themeSet;
    h.classList.toggle('wl-vscode', themeSet === 'vscode'); };
  theme(); new MutationObserver(theme).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  on.theme = m => { themeSet = looks(m.theme); theme(); };
  on.keys = m => { H.keysLeft = m.keysLeft || []; if (G.WaveLens) WaveLens.configure({ keysLeft: H.keysLeft }); };
  // your configuration (WaveLens: Open the configuration): applied over wavelens.config.js; one that breaks the viewer: the defaults
  // again (its own wavelens.config.js) and the extension told. The theme and the keys left to VS Code are VS Code's (wavelens.theme,
  // wavelens.keysToVSCode): not in the defaults put back, set again after them. A colour you sent and took out: back to the page's
  // (applyLook sets only the names it is given, null takes one away)
  let cfgBase = null, cfgLast = null, colorsSent = new Set();
  const baseColors = () => (cfgBase.colors && typeof cfgBase.colors === 'object' ? cfgBase.colors : {});
  const colorsGone = names => Object.fromEntries([...names].map(n => [n, n in baseColors() ? baseColors()[n] : null]));
  const userConfig = (c, said) => {
    if (!G.WaveLens || !c) return;
    if (!cfgBase) { const { theme: t, keysLeft: k, ...rest } = G.WAVELENS_CONFIG || {}; cfgBase = rest; }
    cfgLast = c;
    const mine = c.colors && typeof c.colors === 'object' ? c.colors : {};
    const colors = Object.assign(colorsGone([...colorsSent].filter(n => !(n in mine))), mine);
    try {
      WaveLens.configure(Object.assign({}, c, { colors }));
      colorsSent = new Set(Object.keys(mine).filter(n => mine[n] != null && mine[n] !== ''));
      const v = view(); if (v) { v.draw(); if (said) v.toast('your configuration applied'); }
    } catch (e) {
      const nulls = Object.fromEntries(Object.keys(c).filter(k => k !== 'theme' && k !== 'keysLeft').map(k => [k, null]));
      const colorsBack = Object.assign(colorsGone(new Set([...colorsSent, ...Object.keys(mine)])), baseColors());
      try { WaveLens.configure(Object.assign(nulls, cfgBase, { colors: colorsBack })); } catch (e2) { /* the defaults: as they are */ }
      colorsSent = new Set();
      try { WaveLens.configure({ keysLeft: H.keysLeft || [] }); } catch (e2) { /* as they are */ }
      theme();
      vscode.postMessage({ type: 'configerror', text: String(e.message || e) }); toast('your configuration does not work here: the defaults are applied');
    }
  };
  on.config = m => userConfig(m.config, true);
  // another tab changed the bar: this one's viewers take it (nothing written back)
  on.gstore = m => { if (m.key === 'bar') glob.bar = m.value == null ? null : String(m.value); else if (m.key === 'look') glob.look = m.value == null ? {} :
    parse(m.value);
    if (G.WaveLens) for (const v of WaveLens.views()) if (v.root.isConnected && v.barReload) v.barReload(); };
  document.addEventListener('wavelens:theme', e => { e.preventDefault(); vscode.postMessage({ type: 'theme' }); }, true);   // the bar's ◐: VS Code's list
  if (H.build) G.WAVELENS_BUILD = H.build;   // the bar's version line: the extension's branch and commit

  /* ---- the dump ---- */
  // The dump's store comes with it: a webview VS Code made again (the tab moved to a window of its own) has the page of when
  // the tab opened, its store of then. The dump by its webview URI; one that does not come (a moved tab over a remote
  // connection: 404) through the extension, as bytes
  let noted = '', reads = 0;   // what the extension said of how it serves the dump (read whole: no sva CLI here), said once it is shown
  const fetchDump = async () => {
    const s = await call('source', {});
    if (s.error) throw new Error(s.error);
    if (s.store && typeof s.store === 'object') { data.clear(); for (const [k, v] of Object.entries(s.store)) data.set(k, String(v)); }
    if (typeof s.fresh === 'boolean') fresh = s.fresh;
    if (s.lastState !== undefined) lastPath = s.lastState;
    return fileOf(s);
  };
  // the File of what the extension serves ({src, name, lazy}: the dump of now, or a run shown): fetched by its URI, else its bytes
  // through the extension; a large one lazy (its header, the signals read as they are needed: codes of the file served)
  const fileOf = async s => {
    let blob = null, why = '';
    try { const r = await nativeFetch(s.src, { cache: 'no-store' }); if (r.ok) blob = await r.blob(); else why = `${r.status} ${r.statusText}`.trim(); }
    catch (e) { why = e.message; }
    if (!blob) {
      const b = await call('bytes', s.serial == null ? {} : { serial: s.serial });
      if (b.error || !(b.data instanceof ArrayBuffer || ArrayBuffer.isView(b.data))) throw new Error(`${s.name}: ${why}${b.error ? '; ' + b.error : ''}`);
      vscode.postMessage({ type: 'log', text: `${s.name}: the webview could not fetch it (${why}): read through the extension` });
      blob = new Blob([b.data]);
    }
    const f = new File([blob], s.name);
    noted = s.note || '';   // read whole, not lazy (no sva CLI here): said once the waves are shown
    const sr = s.serial == null ? {} : { serial: s.serial };   // its values are read from this read's file, whatever is served since (B-69)
    // a large dump: its header now, the signals the viewer shows read by the extension as they are needed; wlLoad(codes, win):
    // win {from, to, lod, keep} a window of them; the promise has stop() (codes-stop: its CLI killed, the read answers stopped)
    if (s.lazy) Object.assign(f, { wlLazy: true, wlLoad: (codes, win) => { const rid = ++reads;
      const p = call('codes', Object.assign({ codes, rid }, win || {}, sr)).then(x => {
        if (x.error) throw Object.assign(new Error(x.error), { stopped: x.error === 'stopped' });
        return x.text; });
      p.stop = () => vscode.postMessage({ type: 'codes-stop', rid });
      return p; },
    // wlEval(req): assertions over the dump by the CLI (sva eval on its FST: a clock too busy to read whole), the results JSON
    // text; stop() as a read's
    wlEval: req => { const rid = ++reads;
      const p = call('sva', Object.assign({ rid }, req, sr)).then(x => {
        if (x.error) throw Object.assign(new Error(x.error), { stopped: x.error === 'stopped' });
        return x.text; });
      p.stop = () => vscode.postMessage({ type: 'codes-stop', rid });
      return p; } });
    return f;
  };
  const handle = { kind: 'file', name: H.name, getFile: fetchDump };   // what reloadDump (⟳) reads again
  let last = {};   // the last dump read: {name, shown, total}
  // a read: its parameters and what the reader noticed go with it (the extension's log and Problems panel); one it could not
  // read: why, and the line
  document.addEventListener('wavelens:dump', e => { last = e.detail || {}; vscode.postMessage(Object.assign({ type: 'loaded' }, last));
    const bad = (last.log || []).filter(x => x.level !== 'info').length;
    if (noted) { toast(noted); noted = ''; return; }
    if (bad) toast(`${last.name}: ${last.shown} of ${last.total} signals · ${bad} warning${bad === 1 ? '' : 's'}: the Problems panel (ctrl+shift+M), ` +
      'WaveLens: Show the log'); }, true);   // capture: it does not bubble
  document.addEventListener('wavelens:dumperror', e => vscode.postMessage(Object.assign({ type: 'dumperror' }, e.detail)), true);
  // the viewer's log (the strip under the waves): its errors in the extension's log too, a JSON file's with its line and column
  document.addEventListener('wavelens:log', e => { if (e.detail.level === 'error') vscode.postMessage({ type: 'log', text: e.detail.plain }); }, true);
  // one read again at a time, of the viewer that is there then (the one before is gone once it read); one asked meanwhile: once more after
  // the workspace's SystemVerilog sources (wavelens.sources) before each read: their enum names on a VCD's state buses
  // (the workspace's set: none found clears it, the ones of Sources… stay); -> the viewer there after the wait
  // or the design's types beside the dump (tb.types.json, by path: then the sources are not read)
  const sources = async () => { const s = await call('sources', {}), v = view();
    let sv = s.texts && s.texts.length ? WaveLens.svTables(s.texts) : null;
    if (s.types != null) try { sv = WaveLens.svTypes(s.types, s.typesName); } catch (e) { if (v) { v.toast(e.message); v.logError(e); } sv = null; }
    if (v) v.useSources(sv, 'workspace');
    return v; };
  let busy = null, again = false;
  const reload = () => {
    if (busy) { again = true; return busy; }
    busy = (async () => { do { again = false; const v = await sources(); if (v) await RELOAD.call(v); } while (again); })()
      .finally(() => { busy = null; });
    return busy;
  };
  let RELOAD = null;
  on.changed = m => { const v = view(); if (!v) return;
    if (m.auto) { reload(); return; }
    // a state that stays (a toast of 1.6 s was missed with the tab hidden: review 2026-11-22 B-71): the bar's ⟳ lit, a line of the log
    v.toast(`${H.name} changed on the disk: ⟳ (or wavelens: Read the dump again) reads it, the view kept`);
    v.log('warning', `${H.name} changed on the disk since it was read: ⟳ (R) reads it again, the view kept`);
    if (v.reloadBtn) { v.reloadBtn.hidden = false; v.reloadBtn.classList.add('stale'); v.reloadBtn.title = `${H.name} changed on the disk: read it again (R)`; } };
  on.reload = () => reload();
  on['runs-panel'] = () => { const v = view(); if (v) v.runsPanel(true); };
  // runs.json changed (a keep in a shell, an agent's wave_runs, another tab): the list read again
  on['runs-changed'] = () => { const v = view(); if (!v || !v.runsL) return; if (v.runsP) v.runsP.load(); else v.runsList(true).catch(() => {}); };
  on.run = async m => { let results; const v = view();
    try { results = v ? await v.run(m.ops || []) : { error: 'no viewer' }; } catch (e) { results = { error: e.message }; }
    vscode.postMessage({ type: 'result', rid: m.rid, results }); };
  G.addEventListener('load', async () => {
    theme();   // again: wavelens.config.js (its "theme") came after
    // VS Code's webview sends every keydown that reaches its window to the workbench: a key the viewer took (preventDefault)
    // stops here, after the viewer's own listeners on the document; the ones of wavelens.keysToVSCode (ctrl+G: Go to Line)
    // the viewer leaves alone (keysLeft), so they reach VS Code (the viewer's ctrl keys do not look at shift: ctrl+shift+F
    // / G / C stay VS Code's, ctrl+shift+Z is the viewer's redo)
    WaveLens.configure({ keysLeft: H.keysLeft || [] });
    userConfig(H.config, false);   // your configuration, as the extension read it when it made this page
    // and as it is now: one saved while the tab loaded (its message before the viewer was there, or the baked copy after it) wins
    call('config', {}).then(m => { if (m && m.config && JSON.stringify(m.config) !== JSON.stringify(cfgLast)) userConfig(m.config, false); });
    document.addEventListener('keydown', e => {
      if (e.defaultPrevented && !((e.ctrlKey || e.metaKey) && e.shiftKey && e.code !== 'KeyZ')) e.stopPropagation(); });
    const P = WaveLens.WaveView.prototype; RELOAD = P.reloadDump; P.reloadDump = function () { return reload(); };   // ⟳ of the bar too
    const v = view(); let nv = v;
    try { await sources(); nv = await view().openDump(await fetchDump(), handle); }
    catch (e) { if (v) v.toast('cannot read ' + H.name + ': ' + e.message); vscode.postMessage({ type: 'log', text: String(e.stack || e) }); nv = null; }
    // (taken by itself only when it fits this dump: a state of other waves would leave rows or modules out, an Only of none)
    if (nv && lastPath) { nv.keepState(lastState(lastPath)); if (fresh && H.openLastState) await nv.reloadState({ fit: true }); }
    vscode.postMessage(Object.assign({ type: 'ready', title: nv && nv.opts.title }, last));
  });
  // a dump dropped on the tab would replace its waves under this tab's name, store and watcher: a tab of its own instead
  document.addEventListener('drop', e => {
    const fs = [...((e.dataTransfer && e.dataTransfer.files) || [])];
    if (!fs.some(f => /\.(vcd|fst)$|\.wavelens\.json$/i.test(f.name))) return;
    e.preventDefault(); e.stopPropagation(); toast('open a dump from the Explorer: Open in WaveLens (a tab of its own)');
  }, true);
  G.addEventListener('error', e => vscode.postMessage({ type: 'log', text: `${e.message} (${e.filename}:${e.lineno})` }));
})();
