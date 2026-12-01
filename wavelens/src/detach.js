/* wavelens/src/detach.js — the waves in a window of their own (File ▾ Open in a new window, the names' menu, the Modules
   panel): the same view, its time and its cursor following this one's while Follow is on, both ways. */

/* ---------------- a new window of the waves ---------------- */
// The window is written by this page (about:blank of its origin): the page's stylesheets and the WaveLens scripts (by their
// src, or their text when the page holds them: a page built by mkhtml.py, Save page), then the waves posted to it once it says
// it is ready: the WaveJSON of this view, or for a large VCD read as it is needed (big.js) its File and the walk's notes (no
// second walk: the File is posted, not copied), with this view's state; the rows asked (the selected ones, the Modules
// panel's picked) in your group Picked at its top. A VS Code tab's large dump is read by the extension: no window of it.
const WIN_SRC = /(^|\/)(wavelens\.config|wavelens|sva\.wasm|fst\.wasm|bus|sva)\.js([?#]|$)/;
// the windows this page opened: each stores its view under a name of its own (B-01 of 2026-12-01: two windows of one view
// took each other's Picked through one name); a counter of the page, not of a viewer (⟳ makes a new viewer, its windows stay)
let WIN_SEQ = 0;
const WIN_TEXT = new RegExp('^\\s*(/\\*\\s*(wavelens/)?(wavelens\\.config|wavelens|sva\\.wasm|fst\\.wasm|bus|sva)\\.js\\b|' +
  'window\\.(WAVELENS_CONFIG|WAVELENS_BUILD|SVA|WAVELENS_FST_WASM)\\s*=)');
// the walk and the FST reader of a viewer's dump (dumpSource: opts.dumpSrc), null when its dump has none (the window, the tests)
Object.defineProperty(WaveView.prototype, 'dumpBig', { get() { const s = this.opts.dumpSrc; return (s && s.big) || null; } });
Object.defineProperty(WaveView.prototype, 'dumpFst', { get() { const s = this.opts.dumpSrc; return (s && s.fst) || null; } });
Object.assign(WaveView.prototype, {
  // -> the window, or null (said: no window of this view, or the browser blocked it). Called in the click that asks for it:
  // a browser opens a window only then.
  openWindow(rows = null) {
    const src = this.opts.dumpSrc, big = this.dumpBig, fst = this.dumpFst;
    if (this.lazy && !big && !fst) { this.toast('a large dump read by VS Code: no window of it here (open the dump in a page)'); return null; }
    const w = G.open('', '_blank');
    if (!w) { this.toast('the browser blocked the new window: allow pop-ups for this page'); return null; }
    const esc2 = s => esc(s).replace(/<\/script/gi, '<\\/script');
    // (a stylesheet of another host, the fonts: in the way of nothing, as on the page — a host that does not answer holds no window)
    const later = e => (new URL(e.href, location.href).origin !== location.origin ? ' media="print" onload="this.media=\'all\'"' : '');
    const css = [...document.querySelectorAll('style, link[rel~="stylesheet"]')].map(e => (e.tagName === 'LINK' ?
      `<link rel="stylesheet" href="${esc(e.href)}"${later(e)}>` :
      `<style>${e.textContent.replace(/<\/style/gi, '<\\/style')}</style>`)).join('\n');
    const js = [...document.querySelectorAll('script')].map(s => (s.src ? (WIN_SRC.test(new URL(s.src).pathname) ?
      `<script src="${esc(s.src)}"></script>` : '') : !s.type && WIN_TEXT.test(s.textContent) ?
      `<script>${s.textContent.replace(/<\/script/gi, '<\\/script')}</script>` : '')).join('\n');
    const h = document.documentElement, title = String(this.opts.title || this.M.title || 'waves');
    w.document.write(`<!doctype html><html lang="en"${h.dataset.theme ? ` data-theme="${esc(h.dataset.theme)}"` : ''}><head><meta charset="utf-8">` +
      `<meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc2(title)} · WaveLens</title>${css}<style>html, body { margin: 0; } ` +
      'body { padding: 8px 12px 24px; background: var(--bg); color: var(--fg); font: 13px var(--font-body); } .wl-win { display: flex; gap: 12px; ' +
      'align-items: center; margin: 0 0 6px; color: var(--muted); } .wl-win label { display: flex; gap: 4px; align-items: center; }</style></head><body>' +
      '<div class="wl-win"><label title="This window\'s time and cursor follow the window it came from, and the other way"><input type="checkbox" ' +
      'class="wl-follow" checked> Follow the other window</label><span class="wl-said"></span></div><div class="wl-wave"></div>\n' + js +
      '\n<script>(function () { var o = window.opener; addEventListener("message", function (e) { if (e.source === o && e.data && e.data.wavelens === ' +
      '"window" && window.WaveLens) WaveLens.internal.windowTake(document.querySelector(".wl-wave"), e.data, o); }); if (o) o.postMessage({ wavelens: ' +
      '"window-ready" }, "*"); })();</script></body></html>');
    w.document.close();
    // the signals asked by their exact paths (a packed struct or union: the pane's one signal, its fields in the window: B-07)
    const pick = (rows || []).map(r => r.orig || r).filter(r => r.type === 'sig' || (r.type === 'group' && (r.kind === 'struct' || r.kind === 'union')))
      .map(r => r.full);
    // its own name to store its bookmarks and view under (not this one's, nor another window's: what is done there stays there)
    const st = this.state(), msg = { wavelens: 'window', title, state: st, pick, key: `${this.storeId}#window-${++WIN_SEQ}`, settings: winSettings(this) };
    // the File as it was picked (not the header the viewer reads: a window of a window reads the dump itself); the walk's
    // notes only once the walk is done (while it runs, the window walks the File itself: its notes so far are not the dump)
    if (big) { msg.file = src.file; const notes = src.notes(); if (notes) msg.big = notes; }
    else if (fst) msg.fst = src.file;
    else msg.doc = this.M.src;
    const root = this.root, ready = e => {
      if (e.source !== w || !e.data || e.data.wavelens !== 'window-ready') return;
      G.removeEventListener('message', ready);
      try { w.postMessage(msg, '*'); } catch (err) { w.postMessage(Object.assign(msg, { doc: JSON.parse(JSON.stringify(msg.doc)) }), '*'); }
      windowLink(root, w);
    };
    G.addEventListener('message', ready);
    this.toast(pick.length ? `a new window: ${pick.length} signal${pick.length === 1 ? '' : 's'} at its top, its time following this one` :
      'a new window of these waves, its time and cursor following this one (its Follow box)');
    return w;
  },
});
// a viewer's own settings that a window can take (B-28): the page's WaveLens.configure() (global: the window's scripts read
// the settings file again, not what the page set since), its element's data-* and options with the bar's own layer (opts)
function winSettings(v) {
  const take = (...from) => { const o = {};
    for (const k of Object.keys(DEFAULTS).concat('keys')) for (const l of from) {
      const x = l && l[k]; if (x == null || typeof x === 'function') continue;
      try { o[k] = structuredClone(x); } catch (e) { /* not posted */ } }
    return o; };
  return { global: take(GLOBAL), opts: take(v.opts, v.local) };
}
// in the new window: the waves posted to it -> its viewer, the state, the rows asked at the top, the link to the window it
// came from; what cannot be read said in the window (its line at the top, the toast, the log), not a "reading" for ever
async function windowTake(el, m, other) {
  // Save page: in the window it came from (this one holds a page written for the window, not the waves' page)
  PAGE.src = null; PAGE.why = 'a window of the waves: Save page in the window it came from';
  const ms = m.settings || {}; Object.assign(GLOBAL, ms.global);
  const said = document.querySelector('.wl-said'), o = Object.assign({}, ms.opts, { title: m.title, key: m.key }), src = m.file || m.fst;
  const fail = (v, why) => {
    const t = `${src ? src.name + ': ' : ''}not read: ${why}`;
    if (said) said.textContent = t;
    v.destroy(); el.innerHTML = '';
    const nv = new WaveView(el, { signal: [{ name: t, wave: 'x' }] }, o); nv.toast(t); nv.log('error', t); return nv;
  };
  let v;
  if (src) {
    v = new WaveView(el, { signal: [{ name: `reading ${src.name}…`, wave: 'x' }] }, o);
    let f;
    try { f = m.fst ? await bigFst(m.fst) : await bigVcd(m.file, m.big); } catch (e) { return fail(v, dumpErr(e, src, null)); }
    const nv = await v.openDump(f);
    if (nv === v) { dumpSource(f).release(); return fail(v, 'the log (☰) says why'); }
    v = nv;
  } else v = new WaveView(el, m.doc, o);
  await v.ready;
  if (m.state) { const st = Object.assign({}, m.state); delete st.title; delete st.modules;   // (the Modules panel: the opener's)
    try { await v.setState(st); } catch (e) { v.logError(e, 'the view: ' + e.message); } }
  if (m.pick && m.pick.length) {
    // Only with your groups by module (not whole): the signals asked would be left out of Picked; this window keeps them whole (B-12)
    const grp = v.only && !v.onlyGroups() ? [{ op: 'only', groups: true }] : [];
    // by their exact paths: a name that is also a module's or holds a * is that signal (M-05)
    await v.run([...grp, { op: 'group', name: 'Picked', signals: { exact: m.pick }, move: 'top' }]);
    if (grp.length) v.toast('Only: your groups whole in this window (the signals asked in sight)');
    v.collapseAll(); if (v.mods) v.mods.close();   // the window of some signals: they alone in sight, Picked open
    const ug = v.allRows().find(r => r.user && r.name === 'Picked');
    if (ug) { v.collapsed.delete(ug.id); v.foldTouched = true; v.renderNamesNow(); v.centerRow(ug); }
  }
  document.title = `${m.title} · WaveLens`;
  const box = document.querySelector('.wl-follow');
  // its top line says how the link stands: the other window showing another dump, or closed (review 2026-11-28 A-03)
  const link = windowLink(el, other, t => { if (said) said.textContent = t; }, () => { if (box) { box.checked = false; box.disabled = true; } });
  if (box) box.addEventListener('change', () => { link.on = box.checked; other.postMessage({ wavelens: 'follow', k: 'on', on: box.checked }, '*'); });
  return v;
}
// Two windows' viewers linked: the window moved or zoomed and the cursor moved, told to the other (wavelens:view, :cursor);
// what the other tells taken while Follow is on. A link of two elements, not of two viewers: the viewer an element shows
// now (⟳, Open…, Sources… make a new one) is the one that follows. One link per window (a view with two windows: two, each
// with its own Follow). What was taken from the other is not told back to it: no echo, two moves in flight settle. say(text):
// how the link stands ('' all well: the other window showing another dump; closed), gone(): the other window closed.
function windowLink(root, other, say = null, gone = null) {
  const link = { on: true, got: {} };
  const view = () => { const v = root.waveView; return v && VIEWS.has(v) ? v : null; };
  const dump = () => { const v = view(); return v ? (v.opts.dumpSrc && v.opts.dumpSrc.name) || v.opts.title || '' : ''; };
  const same = (a, b) => a && Object.keys(b).every(k => a[k] === b[k]);
  const send = (k, d) => {
    if (other.closed) { off(); return; }
    if (!link.on || !view()) return;
    if (same(link.got[k], d)) { link.got[k] = null; return; }   // the other's own move, taken here
    other.postMessage(Object.assign({ wavelens: 'follow', k, dump: dump() }, d), '*');
  };
  const onView = e => send('view', { t0: e.detail.t0, span: e.detail.span }), onCursor = e => send('cursor', { t: e.detail.t });
  const take = e => {
    const d = e.data;
    if (e.source !== other || !d || d.wavelens !== 'follow') return;
    if (d.k === 'on') { link.on = !!d.on; return; }
    const v = view(); if (!v) return;
    if (say && d.dump != null) say(d.dump !== dump() ? `the other window shows ${d.dump}, this one ${dump()}: their times may not match` : '');
    if (!link.on) return;
    if (d.k === 'view' && (v.t0 !== d.t0 || v.span !== d.span)) {
      v.span = Math.min(Math.max(d.span, v.minSpan), v.M.t1 - v.M.t0); v.t0 = v.clamp(d.t0);
      link.got.view = { t0: v.t0, span: v.span }; v.draw();
    } else if (d.k === 'cursor' && d.t != null && v.cursor !== d.t) {
      v.cursor = Math.min(Math.max(d.t, v.M.t0), v.M.t1); link.got.cursor = { t: v.cursor }; v.draw();
    }
  };
  const off = () => { root.removeEventListener('wavelens:view', onView); root.removeEventListener('wavelens:cursor', onCursor);
    G.removeEventListener('message', take); };
  root.addEventListener('wavelens:view', onView); root.addEventListener('wavelens:cursor', onCursor);
  G.addEventListener('message', take);
  if (gone) {
    const iv = setInterval(() => {
      if (!other.closed) return;
      clearInterval(iv); off(); if (say) say('the window it came from is closed: nothing to follow'); gone();
    }, 1000);
  }
  return link;
}
