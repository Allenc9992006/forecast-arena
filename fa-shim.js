/* Forecast Arena — standalone runtime.
 * Stands in for the Claude dashboard runtime so the same page code (fa-app.js, fa-verify.js,
 * fa-all.js, fa-tools.js) runs on any static host such as GitHub Pages.
 *  - dash.data / dash.calc / dash.draw / dash.onData / dash.params
 *  - claude.use('db') saved in this browser's localStorage (each visitor keeps their own)
 *  - claude.use('user'), claude.use('downloads')
 * Datasets come from data/manifest.json, written by the dashboard's "下載網站版" button.
 */
(function () {
  'use strict';
  const LS_PREFIX = 'fa-site:';
  const state = {};           // id -> {status, data}
  const calcs = {};           // id -> {inputs, fn}
  const draws = new Map();    // name -> fn | {mount, update, unmount}
  const dataHooks = [];
  const stores = {};          // collection path -> dataset id
  const files = {};           // dataset id -> file path
  let version = 0;
  const calcCache = {};       // id -> {v, res}

  // ---------- data ----------
  function dataOf(id) {
    if (calcs[id]) return calcOf(id);
    return state[id] || { status: 'loading', data: null };
  }
  function calcOf(id) {
    const c = calcCache[id];
    if (c && c.v === version) return c.res;
    const ins = calcs[id].inputs.map(dataOf);
    let res;
    if (ins.some((d) => d.status === 'error')) res = { status: 'error', data: null };
    else if (ins.some((d) => d.status !== 'ok')) res = { status: 'loading', data: null };
    else {
      try { res = { status: 'ok', data: calcs[id].fn(...ins.map((d) => d.data)) }; }
      catch (e) { console.error('[calc ' + id + ']', e); res = { status: 'error', data: null }; }
    }
    calcCache[id] = { v: version, res };
    return res;
  }
  function changed() { version += 1; scheduleAll(); }

  // ---------- drawing ----------
  let pending = null;
  const queue = new Set();
  function schedule(name) {
    if (name) queue.add(name); else draws.forEach((_, n) => queue.add(n));
    if (pending) return;
    pending = requestAnimationFrame(flush);
  }
  function scheduleAll() { schedule(null); }
  function flush() {
    pending = null;
    if (document.readyState === 'loading') { pending = requestAnimationFrame(flush); return; }
    const names = [...queue]; queue.clear();
    names.forEach(render);
    if (names.length === draws.size) dataHooks.forEach((f) => { try { f(); } catch (e) { console.error(e); } });
  }
  function render(name) {
    const def = draws.get(name);
    if (!def) return;
    document.querySelectorAll('[data-draw="' + name + '"]').forEach((el) => {
      if (el.closest('[hidden]')) return;
      try {
        if (typeof def === 'function') def(el);
        else {
          if (!el.__faMounted) { el.__faState = (def.mount && def.mount(el)) || {}; el.__faMounted = true; }
          if (def.update) def.update(el, el.__faState);
        }
      } catch (e) { console.error('[draw ' + name + ']', e); }
    });
  }

  window.dash = {
    data: dataOf,
    calc(id, spec) { calcs[id] = { inputs: spec.inputs || [], fn: spec.fn }; },
    draw(name, def) { if (def !== undefined) draws.set(name, def); schedule(name); },
    onData(fn) { dataHooks.push(fn); },
    reload(id) {
      const file = files[id];
      if (!file) return Promise.resolve(false);
      const sep = file.includes('?') ? '&' : '?';
      return fetch(file + sep + 't=' + Date.now(), { cache: 'no-store' })
        .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then((rows) => { state[id] = { status: 'ok', data: rows }; changed(); return true; })
        .catch((e) => { console.error('[reload ' + id + ']', e); return false; });
    },
    params() { return {}; },
    loader() {},
  };

  // redraw when something is shown (tabs, panels) or the window is resized
  const mo = new MutationObserver((list) => {
    if (list.some((m) => m.attributeName === 'hidden' && !m.target.hidden && !m.target.classList.contains('tip') && m.target.querySelector && m.target.querySelector('[data-draw]'))) {
      scheduleAll();
    }
  });
  document.addEventListener('DOMContentLoaded', () => {
    mo.observe(document.body, { attributes: true, attributeFilter: ['hidden'], subtree: true });
    scheduleAll();
  });
  let rt = null;
  window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(scheduleAll, 150); });
  // forms only go to the page's own listeners, never navigate
  document.addEventListener('submit', (e) => e.preventDefault(), true);

  // ---------- local store (stands in for db) ----------
  const lsGet = (col) => { try { return JSON.parse(localStorage.getItem(LS_PREFIX + col) || 'null'); } catch { return null; } };
  const lsSet = (col, obj) => { try { localStorage.setItem(LS_PREFIX + col, JSON.stringify(obj)); } catch (e) { console.warn('localStorage unavailable', e); } };
  const seeds = {};
  // published history (seed) plus this browser's own additions on top
  function colDocs(col) {
    const s = seeds[col] || {}, l = lsGet(col) || {}, out = {};
    new Set([...Object.keys(s), ...Object.keys(l)]).forEach((k) => {
      const sv = s[k], lv = l[k];
      if (sv && lv && typeof sv === 'object' && typeof lv === 'object' && !Array.isArray(sv) && !Array.isArray(lv)) {
        const merged = Object.assign({}, sv, lv);
        if (sv.preds && (!lv.preds || (sv.pred_count || 0) > (lv.pred_count || 0))) {
          merged.preds = sv.preds;
          if (sv.pred_count != null) merged.pred_count = sv.pred_count;
        }
        if (sv.actual && (!lv.actual || (sv.actual_count || 0) > (lv.actual_count || 0))) {
          merged.actual = sv.actual;
          if (sv.actual_count != null) merged.actual_count = sv.actual_count;
          if (sv.actual_at) merged.actual_at = sv.actual_at;
          if (sv.actual_source) merged.actual_source = sv.actual_source;
        }
        out[k] = merged;
      } else {
        out[k] = lv !== undefined ? lv : sv;
      }
    });
    return out;
  }
  function refreshStore(col) {
    const id = stores[col];
    if (!id) return;
    const docs = colDocs(col);
    state[id] = { status: 'ok', data: Object.keys(docs).sort().map((k) => Object.assign({ id: k }, docs[k])) };
    changed();
  }
  const split = (p) => { const i = p.lastIndexOf('/'); return [p.slice(0, i), p.slice(i + 1)]; };
  const snap = (id, d) => ({ id, exists: d != null, data: () => (d == null ? undefined : JSON.parse(JSON.stringify(d))), metadata: { fromCache: false, hasPendingWrites: false } });
  function docRef(path) {
    const [col, id] = split(path);
    const write = (fn) => { const docs = Object.assign({}, colDocs(col)); fn(docs); lsSet(col, docs); refreshStore(col); };
    return {
      id, path,
      async get() { return snap(id, colDocs(col)[id]); },
      async set(data) { write((d) => { d[id] = JSON.parse(JSON.stringify(data)); }); },
      async update(data) {
        if (!colDocs(col)[id]) { const e = new Error('missing'); e.code = 'invalid_argument'; throw e; }
        write((d) => { d[id] = Object.assign({}, d[id], JSON.parse(JSON.stringify(data))); });
      },
      async delete() { write((d) => { delete d[id]; }); },
      onSnapshot(next) { next(snap(id, colDocs(col)[id])); return () => {}; },
      collection(sub) { return colRef(path + '/' + sub); },
    };
  }
  function colRef(col) {
    const all = () => { const docs = colDocs(col); return Object.keys(docs).sort().map((k) => snap(k, docs[k])); };
    const qs = (docs) => ({ docs, size: docs.length, empty: !docs.length, docChanges: () => docs.map((d, i) => ({ type: 'added', doc: d, oldIndex: -1, newIndex: i })), metadata: { fromCache: false, hasPendingWrites: false } });
    const q = {
      path: col,
      doc(id) { return docRef(col + '/' + (id || Math.random().toString(36).slice(2, 12))); },
      async add(data) { const r = q.doc(); await r.set(data); return r; },
      where() { return q; }, orderBy() { return q; }, limit() { return q; },
      async get() { return qs(all()); },
      onSnapshot(next) { next(qs(all())); return () => {}; },
    };
    return q;
  }
  const db = Object.freeze({ doc: docRef, collection: colRef });
  const user = Object.freeze({ id: async () => 'me', can: async () => true, canEdit: async () => true, isOwner: async () => true });
  const downloads = Object.freeze({
    async save({ filename, data }) {
      const blob = data instanceof Blob ? data : new Blob([data]);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = filename;
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      return { status: 'saved' };
    },
  });
  const caps = { db, user, downloads };
  window.claude = { use: (name) => new Promise((r) => setTimeout(() => r(caps[name] || null), 0)) };

  // ---------- load datasets ----------
  fetch('data/manifest.json', { cache: 'no-cache' }).then((r) => r.json()).then((man) => {
    Object.entries(man.datasets).forEach(([id, d]) => {
      if (d.kind === 'store') {
        stores[d.path] = id;
        if (d.seed) {
          state[id] = { status: 'loading', data: null };
          fetch(d.seed, { cache: 'no-cache' }).then((r) => r.json()).then((s) => { seeds[d.path] = s; refreshStore(d.path); })
            .catch(() => refreshStore(d.path));
        } else refreshStore(d.path);
      } else {
        files[id] = d.file;
        state[id] = { status: 'loading', data: null };
        fetch(d.file, { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
          .then((rows) => { state[id] = { status: 'ok', data: rows }; changed(); })
          .catch((e) => { console.error('[data ' + id + ']', e); state[id] = { status: 'error', data: null }; changed(); });
      }
    });
    changed();
  }).catch((e) => console.error('data/manifest.json 讀取失敗', e));
})();
