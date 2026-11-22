/* vscode/protocol.js — the messages between a tab's page (media/host.js, in the webview) and the extension (extension.js,
   on the host): the one definition of them (review 2026-11-05 runs, A-05). Pure: the extension requires it and checks
   every message of a page against it (an unknown type, a key missing: an error answered, not a throw); tests/smoke.py
   loads it in its page and its fake host answers by it; tests/unit/test_protocol.py walks every type of it through the
   real extension and every type the two sources name.
   PAGE: what the page sends -> { ask: its keys (k? may be left out), reply: the answers it gets (each a set of keys, ''
   none; null: no answer), ops: for runs, the same per its op }. Every answer may be { error } instead. A key of an answer
   ending in ? may be left out; the id of a request comes back in its answer.
   HOST: what the extension sends the page by itself -> its keys.
   check(m) -> null, or why the message is not one of PAGE; spec(m) -> its entry (runs: its op's); answers(m, r) -> whether
   r is one of the answers m may get. */
(function (root) {
  const PAGE = {
    page: { ask: '', reply: null },                                // a page starts (again: a tab moved to a window): the streams before closed
    source: { ask: '', reply: ['src name lazy store serial? fresh? lastState? note?'] },   // the dump's URI now (an FST: its VCD text; lazy: its header), its
    //   store; fresh: the tab's first page (a page made again takes no last state), lastState: the path of the state loaded last
    // serial: the number of the read the page's waves are of (the answer's): its values are read from that one, not from the one
    // served last (two runs asked one after the other: the page shows the later ask, review 2026-11-22 B-69)
    bytes: { ask: 'serial?', reply: ['data'] },                    // what source named, as bytes (a URI the webview could not fetch)
    codes: { ask: 'codes from? to? lod? keep? rid? serial?', reply: ['text'] },   // a lazy dump's signals by their id codes: sva vcd --codes;
    //   from, to (ps), lod, keep: a window of them (--from --to --lod --keep); rid: the page's number of this read (codes-stop)
    'codes-stop': { ask: 'rid', reply: null },                     // that read no longer wanted: its CLI killed, answered { error: 'stopped' }
    sva: { ask: 'files scope? asserts? ignore? passes? max? from? to? rid? serial?', reply: ['text'] },   // assertions over a lazy dump's FST: sva eval
    //   --cycle-runs --no-lane (files [{name, source}], passes false: --no-pass, max: --max-attempts, from, to (ps)); stopped as a codes read (rid)
    store: { ask: 'key value', reply: null },                      // a localStorage key of this dump (value null: removed)
    gstore: { ask: 'key value', reply: null },                     // the bar's, for every tab: key bar (wavelens.bar) or look (toolsHidden, toolsFolded)
    save: { ask: 'name b64', reply: ['path', 'cancel'] },          // a download: a save dialog on the host
    pick: { ask: 'accept multiple? state?', reply: ['files'] },    // a file picker: an open dialog on the host
    'state-kept': { ask: '', reply: null },                        // the state picked is loaded: Reload reads it
    'state-read': { ask: '', reply: ['name mtime b64'] },          // Reload (r): the last state read on the host
    reread: { ask: 'path', reply: ['name mtime b64'] },            // ⟳ of an assertion file: a file a pick of this workspace gave, read again
    forget: { ask: '', reply: null },                              // Forget the kept view: the last state of the workspace forgotten
    compare: { ask: 'signals? from? to? path? of? pick?', reply: ['result', 'path name', ''] },   // Compare…: pick: B picked (its dialog)
    //   -> path name; else A the waves shown (of: a run) with B (path: the one picked) over the window, sva diff --page ('' closed)
    // the Runs panel: sva runs. dir (open, set, rm, diff, compare): the directory the page listed — the host refuses run ids of
    // another (the runs' directory moved meanwhile: a ★ of another tab, the setting edited), and says so
    runs: { ask: 'op', ops: {
      list: { ask: '', reply: ['dir runs others? now? shown? dirOf?'] },   // dirOf {set, scope}: the setting wavelens.runsDir that names
      //   the directory (set '': none, .wavelens-runs beside the dump) and the settings that have it (workspace, user)
      dir: { ask: 'keep', reply: ['dir dirOf'] },                  // ★: that directory written to the setting (keep false: the setting cleared)
      open: { ask: 'run dir?', reply: ['src name lazy store? serial? note?'] },  // A: a run's waves served as the tab's (0: the dump of now)
      keep: { ask: 'name? tags? comment? cases? from? to? of?', reply: ['run'] },   // from, to: a slice of the waves of (a run; 0 the dump)
      cut: { ask: 'from to of?', reply: ['path', 'cancel'] },      // that window as an FST of its own (a save dialog), its times from 0
      set: { ask: 'run name? tags? comment? dir?', reply: ['run'] },
      rm: { ask: 'run dir?', reply: ['removed', 'cancelled'] },
      diff: { ask: 'signals from to case? against? dir?', reply: ['runs wavelens? version? unit? dump? dir? from? to? others? case? against? notes?'] },
      compare: { ask: 'run signals from to case? against? dir?', reply: ['result'] },   // A (against; none: the waves shown) with B (run)
      cancel: { ask: '', reply: ['ok'] },
    } },
    open: { ask: 'path', reply: ['ok'] },                          // a file opened with WaveLens in a tab of its own (a piece of waves)
    sources: { ask: '', reply: ['texts', 'types typesName texts'] },   // the workspace's .sv sources, or the types beside the dump
    config: { ask: '', reply: ['config'] },                        // your configuration now
    clip: { ask: 'text', reply: ['ok'] },                          // navigator.clipboard.writeText
    theme: { ask: '', reply: null },                               // the bar's ◐: VS Code's list of themes
    result: { ask: 'rid results', reply: null },                   // the answer to a host's run
    ready: { ask: 'title? name? shown? total? log? info?', reply: null },   // the page is up, the dump read
    loaded: { ask: 'name? shown? total? log? info?', reply: null },        // a dump read (again)
    dumperror: { ask: 'name? error? line? log?', reply: null },            // a dump not read
    log: { ask: 'text', reply: null },
    configerror: { ask: 'text', reply: null },                     // your configuration broke the viewer
    'es-open': { ask: 'sid url', reply: null },                    // the live link's EventSource (its events come as "es")
    'es-close': { ask: 'sid', reply: null },
    http: { ask: 'url method? body?', reply: ['status text', 'status'] },   // the live link's POST (sendBeacon: id 0, no answer)
  };
  const HOST = {
    laststate: 'path', changed: 'auto', reload: '', 'runs-panel': '', 'runs-changed': '', run: 'rid ops', es: 'sid event data?',
    live: 'link', theme: 'theme', keys: 'keysLeft', config: 'config', gstore: 'key value',
  };
  const words = s => String(s).split(' ').filter(Boolean);
  const need = s => words(s).filter(k => !k.endsWith('?'));
  const all = s => words(s).map(k => k.replace(/\?$/, ''));
  const own = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);
  const isObj = m => !!m && typeof m === 'object' && !Array.isArray(m);
  const spec = m => {
    const p = isObj(m) && typeof m.type === 'string' && own(PAGE, m.type) ? PAGE[m.type] : null;
    return p && p.ops ? (own(p.ops, m.op) ? p.ops[m.op] : null) : p;
  };
  function check(m) {
    if (!isObj(m) || typeof m.type !== 'string') return 'a message without a type';
    if (!own(PAGE, m.type)) return `no message ${m.type}`;
    const p = PAGE[m.type], gone = need(p.ask).filter(k => !own(m, k));
    if (gone.length) return `${m.type}: without ${gone.join(', ')}`;
    if (!p.ops) return null;
    if (!own(p.ops, m.op)) return `${m.type}: no operation ${m.op}`;
    const lack = need(p.ops[m.op].ask).filter(k => !own(m, k));
    return lack.length ? `${m.type} ${m.op}: without ${lack.join(', ')}` : null;
  }
  // r (an answer, its id aside) one of the answers m may get: an error, or every key of one of them there and no other
  function answers(m, r) {
    const p = spec(m);
    if (!p || !p.reply || !isObj(r)) return false;
    const keys = Object.keys(r).filter(k => k !== 'id' && r[k] !== undefined);
    if (keys.length === 1 && keys[0] === 'error' && typeof r.error === 'string') return true;
    return p.reply.some(s => need(s).every(k => keys.includes(k)) && keys.every(k => all(s).includes(k)));
  }
  const api = { PAGE, HOST, check, spec, answers, words, need, all };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.WaveLensProtocol = api;
})(typeof window !== 'undefined' ? window : this);
