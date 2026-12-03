/* docs/guides/features.js — the site's first page (docs/guides/index.html): a live viewer per feature, each of the same AXI4 run
   (docs/axi4_waves.js, make demo) with what that feature does not need left out, built when its section comes near the screen and
   then set up by the page's commands (view.run, docs/USAGE.md § Commands) and the viewer's own buttons. */
(() => {
  const SRC = window.AXI4_WAVES && window.AXI4_WAVES.system;
  if (!SRC || !window.WaveLens) return;
  const D = window.FEATURE_WAVES = {};
  // a copy of the run per viewer with only its own feature on it — each section shows one thing, not the ones above it: the
  // bus ports as transactions and the channels' hues in the first only; the checks (and their panel), the bookmarks and the
  // expressions (by label; without "bus busy" the gaps keep around every change, as the config's idle says) where asked
  const strip = rows => rows.forEach(r => { if (Array.isArray(r)) strip(r.slice(1)); else if (r && typeof r === 'object') delete r.color; });
  const keep = (d, { bus = false, checks = false, marks = false, exprs = [] } = {}) => {
    if (!bus) { d.config.busDetect = false; strip(d.signal); }
    if (!marks) { d.bookmarks = []; d.arrows = []; }
    const x = (d.sva.exprs || []).filter(e => exprs.includes(e.label));
    d.sva = checks ? Object.assign({}, d.sva, { exprs: x }) : x.length ? { cycles: d.sva.cycles, exprs: x } : undefined;
    if (!d.sva) delete d.sva;
  };
  // the bookmarks in colours of their own (the channel or the error they are about), more arrows, each of another shape
  const BM_COLORS = { 1: '#1c7ed6', 2: '#e8590c', 3: '#1864ab', 4: '#2b8a3e', 5: '#c92a2a', 6: '#ae3ec9', 7: '#c92a2a', 8: '#7048e8' };
  const marks = d => {
    keep(d, { marks: true });
    d.bookmarks.forEach(b => { if (BM_COLORS[b.n]) b.color = BM_COLORS[b.n]; });
    d.arrows = [{ from: 1, to: 3, shape: '-|-', label: 'burst {dt}', color: '#1c7ed6' },
      { from: 3, to: 8, shape: '~', line: 'dashed', label: 'WLAST → single {dt}', color: '#7048e8' },
      { from: 6, to: 7, shape: '-|', line: 'dotted', head: '<>', label: 'IRQ → error {dt}', color: '#ae3ec9' }];
  };
  const VARIANTS = {
    bus: ['AXI4 · the ports read as transactions', d => keep(d, { bus: true })],
    sva: ['AXI4 · $stable, throughout, intersect: three checks of axi4.sva on the first burst', d => keep(d, { checks: true })],
    expr: ['AXI4 · the expressions single, burst, W stalled by the RAM, two measured',
      d => keep(d, { exprs: ['bus busy', 'single', 'burst', 'W stalled by the RAM'] })],
    gaps: ['AXI4 · the idle bus cut out', d => keep(d, { exprs: ['bus busy'] })],
    marks: ['AXI4 · bookmarks in their lanes, arrows, markers with a bound, a span', marks],
    find: ['AXI4 · find ready, Mask: the READY of every port', d => keep(d)],
  };
  // the waves' height: the expressions' list over them is open whole (index.html), their rows ƒ are at the top (I-05)
  const HIGH = { expr: '440px', marks: '720px' };
  for (const [k, [title, edit]] of Object.entries(VARIANTS)) {
    const d = structuredClone(SRC);
    d.head = Object.assign({}, d.head, { text: title });
    d.config = Object.assign({}, d.config, { maxHeight: HIGH[k] || '620px' });
    edit(d); D[k] = d;
  }
  const us = ps => (ps >= 1e6 ? `${+(ps / 1e6).toFixed(2)} µs` : `${+(ps / 1e3).toFixed(1)} ns`);   // 5.82 µs, as the viewer's head says it
  const press = (v, sel) => { const b = v.root.querySelector(sel); if (b) b.click(); return !!b; };
  const settle = () => new Promise(r => setTimeout(r, 0));

  const SETUP = {
    // the master's port open, the RAM's and the registers' folded with their ⇄ rows; the list of transfers open, a burst picked
    async bus(v) {
      const tw = v.root.querySelector('[data-t="tw"]');
      if (tw && tw.getAttribute('aria-expanded') !== 'true') tw.click();
    },
    // compact: three checks on the waves (the search's Mask) over the first write burst, their steps and arrows alone (the
    // master's signals hidden: Why in the panel has their values); an attempt of axi_aw_hold picked — $stable's arrow to the
    // cycle before —, the steps of throughout and intersect a cycle apart each
    async sva(v) {
      if (window.SVA && SVA.ready) await SVA.ready();
      const p = SVA.panels().find(q => q.v === v); if (!p) return;
      const at = n => n + '@axi4_tb.u_soc.u_cpu';
      await v.run([{ op: 'sva', filter: 'axi_aw_hold,axi_w_no_bubble,axi_w_burst_16', mask: true },
        { op: 'hide', signals: ['irq', 'err', 'u_soc.u_ram', 'u_soc.u_regs', 'axi4_tb.u_soc.u_cpu.*'] }, { op: 'gaps', view: false },
        { op: 'view', from: '35ns', to: '185ns' }]);
      const b = p.bindings.find(x => x.assert === 'axi_aw_hold'); if (b) p.select(b, 0);
      press(v, '[data-sv="tw"][aria-expanded="true"]');   // the panel folded: the waves first (its ▸ opens the table and Why)
      const r = await v.run([{ op: 'unfold', groups: [at('axi_w_no_bubble'), at('axi_w_burst_16')] }]);
      if (r[0] && r[0].error) console.warn('features.js sva', r[0].error);
    },
    // the list of expressions open, "single" picked, the cursor at its first match; "single" measured from match to match and
    // "W stalled by the RAM" over each stall, both counting aclk's rises: arrows over their rows ƒ
    async expr(v) {
      press(v, '[data-x="open"]');
      press(v, '[data-x="tw"][aria-expanded="false"]');
      await v.run([{ op: 'expr', id: 2, measure: 'next', count: 'aclk' }, { op: 'expr', id: 4, measure: 'each', count: 'aclk' },
        { op: 'expr_go', id: 2, n: 1 }]);
    },
    async gaps(v) { gapsButton(v); },
    // the master's port alone, less its ids, addresses, data and the READYs always up (every bookmark and marker in sight, I-05);
    // two markers at the two SLVERRs in the lanes of BRESP and RRESP, their Δ bound to 2 µs (red: over it); a span over the first
    // write burst
    async marks(v) {
      const bm = Object.fromEntries(v.bookmarks().map(b => [b.n, b.t]));
      const cpu = ['awid', 'awaddr', 'wdata', 'bid', 'bready', 'arid', 'araddr', 'rid', 'rdata', 'rready'].map(n => 'u_soc.u_cpu.m_axi_' + n);
      const cmds = [{ op: 'hide', signals: ['u_soc.u_ram', 'u_soc.u_regs', ...cpu] }];
      // a bookmark of no signal, on the time axis: the reset let go (its edge found by the edge command)
      const [, e] = await v.run([{ op: 'cursor', t: 0 }, { op: 'edge', dir: 1, signal: 'u_soc.u_cpu.aresetn' }]);
      if (e && e.t != null) cmds.push({ op: 'bookmark', n: 9, t: e.t, label: 'reset off', text: 'aresetn goes high: the master starts', color: '#495057' });
      if (bm[5] != null && bm[7] != null) {
        cmds.push({ op: 'marker', t: bm[5], label: 'write SLVERR', color: '#c92a2a', signal: 'u_soc.u_cpu.m_axi_bresp' },
          { op: 'marker', t: bm[7], label: 'read SLVERR', color: '#c92a2a', signal: 'u_soc.u_cpu.m_axi_rresp', lift: 'below' },
          { op: 'deltas', on: true, dmax: '2us' });
      }
      if (bm[1] != null && bm[3] != null) cmds.push({ op: 'span', from: bm[1] - 10000, to: bm[3] + 10000, label: 'write burst 1', color: '#a5d8ff' });
      cmds.push({ op: 'select', signal: null });   // (the edge command selected aresetn)
      const rs = await v.run(cmds);
      rs.forEach(r => { if (r && r.error) console.warn('features.js marks', r.op, r.error); });
    },
    // the find "ready" with Mask: the READY of every channel of the three ports and nothing else; the W channel's painted
    async find(v) {
      await v.run([{ op: 'unfold', all: true }, { op: 'find', query: 'ready', mask: true }, { op: 'paint', signals: '*_wready', color: '#d6336c' }]);
    },
  };

  // the gaps' button: the whole run, its axis linear, and the cut again (as docs/axi4.html's strip); the button and the line say
  // what the viewer shows, read from it (g v in the viewer turns the cut off too; B-17 of the review of 2026-12-02)
  function gapsButton(v) {
    const b = document.getElementById('gaps-btn'), t = document.getElementById('gaps-said');
    if (!b || !t) return;
    let on = true;
    const say = async () => {
      const [g] = await v.run([{ op: 'gaps' }]);
      const c = g && g.cut, f = us;
      on = !!(g && g.gaps && g.gaps.gaps && g.gaps.gapView && c && c.gaps);
      b.textContent = on ? 'Show the whole run' : 'Cut the idle time again';
      t.textContent = on ? `${c.gaps} cuts: the run of ${f(c.total)} shown in ${f(c.kept)}, the bus at work and a cycle or two around it` :
        'The whole run, its time axis linear';
    };
    b.addEventListener('click', async () => {
      await say();
      const rs = await v.run(on ? [{ op: 'gaps', view: false }] : [{ op: 'expr', id: 1, gap: true }, { op: 'gaps', view: true }]);
      if (rs.some(r => r && r.error)) console.warn('features.js gaps', rs);
      say();
    });
    v.root.addEventListener('wavelens:gaps', () => say());   // the cut made (or made again) after the viewer is built
    say();
  }

  const els = [...document.querySelectorAll('[data-demo]')];
  // the viewers keep nothing of a visit: what the viewer keeps in this browser of each (its bookmarks, markers, spans, rows,
  // paint, look, expressions: wavelens.<part>:<page>:<id>, as ⚙ File ▾ Forget finds them) is dropped before it is built and
  // when the page is left, and another tab's is not taken — each card opens as set up, the setup's markers and spans once
  // (B-16, B-17 of the review of 2026-12-02)
  const own = id => k => k && k.startsWith('wavelens.') && k.slice(k.indexOf(':') + 1) === location.pathname + ':' + id;
  const ours = k => els.some(el => own(el.id)(k));
  const forget = id => {
    try { const is = own(id), gone = [];
      for (let i = 0; i < localStorage.length; i++) if (is(localStorage.key(i))) gone.push(localStorage.key(i));
      gone.forEach(k => localStorage.removeItem(k)); } catch (e) { /* no storage */ }
  };
  addEventListener('storage', e => { if (ours(e.key)) e.stopImmediatePropagation(); }, true);
  addEventListener('pagehide', () => els.forEach(el => forget(el.id)));

  // a chip's #anchor (or the page opened at one): its heading kept where the jump put it while the cards around it are built and
  // grow, till the visitor scrolls or clicks (B-18; the placeholders, index.html, hold about the height of the built viewer)
  let pin = null;
  const pinTo = h => { pin = (h && h.length > 1 && document.getElementById(decodeURIComponent(h.slice(1)))) || null; if (pin) pin.scrollIntoView(); };
  ['wheel', 'touchstart', 'keydown', 'mousedown'].forEach(n => addEventListener(n, () => { pin = null; }, { capture: true, passive: true }));
  document.addEventListener('click', e => { const a = e.target.closest && e.target.closest('a[href^="#"]');
    if (a) requestAnimationFrame(() => pinTo(a.getAttribute('href'))); });
  const grown = 'ResizeObserver' in window && new ResizeObserver(() => { if (pin) pin.scrollIntoView(); });

  function build(el) {
    if (el.dataset.wave) return;
    const k = el.dataset.demo;
    forget(el.id);
    el.dataset.wave = 'FEATURE_WAVES.' + k; el.innerHTML = '';
    WaveLens.upgrade(el.parentNode);
    const v = el.waveView;
    if (!v) return;
    // the bar's tools folded (the viewer itself first); el.featureReady: set up (tests/smoke.py waits for it)
    el.featureReady = settle().then(() => v.run([{ op: 'layout', tools: 'fold' }])).then(() => SETUP[k] && SETUP[k](v))
      .catch(e => console.warn('features.js', k, e));
  }
  const facts = document.getElementById('facts');
  if (facts) {
    const m = SRC.meta;
    facts.innerHTML = [['WaveLens', WaveLens.version], ['Simulator', 'Verilator'], ['Dump', m.waves + ' · ' + us(m.to_ps - m.from_ps)],
      ['Design', 'master · crossbar · RAM · registers']].map(([k, v]) => `<div><b>${k}</b>${v}</div>`).join('');
  }
  if (grown) document.querySelectorAll('.demo').forEach(d => grown.observe(d));
  if (location.hash) requestAnimationFrame(() => { if (!pin) pinTo(location.hash); });
  if (!('IntersectionObserver' in window)) { els.forEach(build); return; }
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { io.unobserve(e.target); build(e.target); } }),
    { rootMargin: '400px 0px' });
  els.forEach(el => io.observe(el));

})();
