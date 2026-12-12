(() => {
  const pct = d3.format('.1%'), pct2 = d3.format('.2%'), spct2 = d3.format('+.2%'), fx = d3.format('.2f');
  const px = (v) => (v == null || !isFinite(v) ? '—' : (v >= 1000 ? d3.format(',.0f') : v >= 100 ? d3.format(',.1f') : d3.format(',.2f'))(v));
  const enc = encodeURIComponent;
  const LOG = 'data/openlog/days';
  const rows = (id) => { const d = dash.data(id); return d.status === 'ok' ? d.data : null; };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const mark = (e, src, field, where) => { e.setAttribute('data-source', src); e.setAttribute('data-field', field); if (where) e.setAttribute('data-where', where); return e; };
  const markRow0 = (e, src, field) => { e.setAttribute('data-source', src); e.setAttribute('data-field', field); e.setAttribute('data-row', '0'); return e; };
  const favs = () => (rows('favorites') || []).map((r) => r.ticker || r.id).filter(Boolean);
  const current = () => window.faTicker || favs()[0] || '2330.TW';
  const nameOf = (t) => { const f = (rows('forecast') || []).find((x) => x.ticker === t); return f ? `${f.code} ${f.name || ''}` : t; };
  const md = (s) => String(s || '').slice(5).replace('-', '/');
  const errCls = (e) => (e == null ? '' : Math.abs(e) <= 0.005 ? 'ok' : Math.abs(e) <= 0.01 ? 'warn' : 'bad');
  // validation_config.json 是單一物件 {favorite_codes:[...]}，不是列陣列；
  // 兩種形狀都接受，否則 favorite_codes 永遠讀不到、母體標示與校正範圍全錯。
  const cfgOf = (vc) => (Array.isArray(vc) ? vc[0] : vc) || {};
  const favCodesOf = (vc) => (cfgOf(vc).favorite_codes || []).map((c) => String(c).trim()).filter(Boolean);

  // ---------- calcs ----------
  dash.calc('open_eval', {
    title: '每檔股票每天的開盤預測誤差',
    description: '把鎖定的開盤預測對上當天實際的開盤、最低、收盤，算出誤差，以及 90% 收盤底價、建議買點有沒有命中',
    inputs: ['openlog'],
    fn: (openlog) => {
      const split = (s) => String(s || '').split(';').filter(Boolean).map((x) => x.split('|'));
      const n = (v) => (v === '' || v == null || !isFinite(+v) || +v <= 0 ? null : +v);
      const dir = (x) => (x > 0.0005 ? 1 : x < -0.0005 ? -1 : 0);
      const out = [];
      openlog.forEach((d) => {
        if (!d.preds || !d.actual) return;
        const act = new Map(split(d.actual).map((p) => [p[0], p]));
        split(d.preds).forEach(([ticker, po, lc, fl, b70]) => {
          const a = act.get(ticker);
          if (!a) return;
          const pred = n(po), last = n(lc), open = n(a[1]), low = n(a[3]), close = n(a[4]), floor = n(fl), buy70 = n(b70);
          if (!pred || !last || !open) return;
          const pred_gap = pred / last - 1, actual_gap = open / last - 1;
          out.push({
            date: d.id, ticker, pred_open: pred, last_close: last, actual_open: open, actual_close: close,
            err: pred / open - 1, abs_err: Math.abs(pred / open - 1), naive_abs: Math.abs(last / open - 1),
            pred_gap, actual_gap, dir_hit: dir(pred_gap) === dir(actual_gap) ? 1 : 0,
            floor, floor_hit: floor && close ? (close >= floor ? 1 : 0) : null,
            buy70, buy70_fill: buy70 && low ? (low <= buy70 ? 1 : 0) : null,
            outlier: Math.abs(actual_gap) > 0.105 ? 1 : 0,
          });
        });
      });
      return out;
    },
  });

  dash.calc('open_eval_daily', {
    title: '每天的開盤預測誤差摘要',
    description: '每個交易日全部股票的平均誤差、偏差、方向命中與底價命中率，跳空超過 10.5% 的（多半是除權息）不算；每列標示母體，全市場日與自選日分開',
    inputs: ['open_eval', 'validation_config'],
    fn: (open_eval, validation_config) => {
      const favSet = new Set(favCodesOf(validation_config));
      const codeOf = (t) => String(t || '').split('.')[0];
      return d3.rollups(open_eval, (all) => {
      const v = all.filter((r) => !r.outlier), fv = v.filter((r) => r.floor_hit != null), bv = v.filter((r) => r.buy70_fill != null);
      const fav_n = v.filter((r) => favSet.has(codeOf(r.ticker))).length;
      // 母體標示：全數為自選檔才算自選日；檔數夠多才算全市場日；
      // 設定檔讀不到時小樣本日標「部分樣本」，不可誤標全市場。
      const scope = favSet.size && fav_n === v.length ? 'favorites' : v.length >= 100 ? 'all' : 'partial';
      const scope_label = scope === 'favorites' ? `自選 ${fav_n} 檔` : scope === 'all' ? '全市場' : `部分樣本 ${v.length} 檔`;
      return {
        n: v.length, fav_n, scope, scope_label, excluded: all.length - v.length,
        mae_model: d3.mean(v, (r) => r.abs_err), mae_naive: d3.mean(v, (r) => r.naive_abs),
        bias: d3.mean(v, (r) => r.pred_gap - r.actual_gap), dir_hit: d3.mean(v, (r) => r.dir_hit),
        in05: d3.mean(v, (r) => (r.abs_err <= 0.005 ? 1 : 0)), in1: d3.mean(v, (r) => (r.abs_err <= 0.01 ? 1 : 0)),
        mkt_pred_gap: d3.median(v, (r) => r.pred_gap), mkt_actual_gap: d3.median(v, (r) => r.actual_gap),
        floor_hit: fv.length ? d3.mean(fv, (r) => r.floor_hit) : null, buy70_fill: bv.length ? d3.mean(bv, (r) => r.buy70_fill) : null,
      };
    }, (r) => r.date).map(([date, s]) => ({ date, ...s })).filter((r) => r.n > 0).sort((a, b) => (a.date < b.date ? -1 : 1));
    },
  });

  dash.calc('open_fix', {
    title: '開盤模型的校正建議',
    description: '只用自選檔的已比對資料，算出整體偏差、實際跳空對預測跳空的倍數（斜率）、校正後的誤差，以及誤差有多少來自大盤、多少來自個股；全市場日不參與校正，避免單日大樣本主導建議',
    inputs: ['open_eval', 'validation_config'],
    fn: (open_eval, validation_config) => {
      const favCodes = favCodesOf(validation_config);
      const favSet = new Set(favCodes);
      const codeOf = (t) => String(t || '').split('.')[0];
      // 校正只用自選檔：每日表格的全市場日（如 12-07 上線日回填的 1944 筆）母體不同，
      // 混進來會讓單日主導斜率。設定檔讀不到時只用小樣本日（每日 <100 筆），
      // 仍不可把全市場日混進來；若連小樣本日都沒有才退回全部並標示。
      let scoped = favSet.size ? open_eval.filter((r) => favSet.has(codeOf(r.ticker))) : null;
      if (!scoped) {
        const perDay = d3.rollup(open_eval, (rs) => rs.length, (r) => r.date);
        const small = open_eval.filter((r) => perDay.get(r.date) < 100);
        scoped = small.length ? small : open_eval;
      }
      const v = scoped.filter((r) => !r.outlier);
      if (!v.length) return [];
      const x = v.map((r) => r.pred_gap), y = v.map((r) => r.actual_gap), mx = d3.mean(x), my = d3.mean(y);
      const sxx = d3.sum(x, (xi) => (xi - mx) ** 2), sxy = d3.sum(x, (xi, i) => (xi - mx) * (y[i] - my));
      const slope = sxx > 0 ? sxy / sxx : 1, intercept = my - slope * mx;
      const bias = d3.mean(v, (r) => r.pred_gap - r.actual_gap);
      const mkt = [], stock = [];
      d3.group(v, (r) => r.date).forEach((rs) => {
        const e = d3.median(rs, (r) => r.pred_gap - r.actual_gap);
        mkt.push(Math.abs(e));
        rs.forEach((r) => stock.push(Math.abs(r.pred_gap - r.actual_gap - e)));
      });
      const fv = v.filter((r) => r.floor_hit != null);
      return [{
        days: new Set(v.map((r) => r.date)).size, obs: v.length, excluded: scoped.length - v.length,
        fav_only: favSet.size > 0, fav_codes: favCodes, scope_label: favSet.size ? `自選 ${favCodes.join('、')}` : '小樣本日（設定檔未載入）',
        mae_model: d3.mean(v, (r) => r.abs_err), mae_naive: d3.mean(v, (r) => r.naive_abs), bias, slope, intercept,
        mae_bias: d3.mean(v, (r) => Math.abs((1 + r.pred_gap - bias) * r.last_close / r.actual_open - 1)),
        mae_cal: d3.mean(v, (r) => Math.abs((1 + intercept + slope * r.pred_gap) * r.last_close / r.actual_open - 1)),
        mkt_err: d3.mean(mkt), stock_err: d3.mean(stock),
        floor_hit: fv.length ? d3.mean(fv, (r) => r.floor_hit) : null,
      }];
    },
  });

  // ---------- parsing the day's quotes ----------
  const COLS = {
    code: /^(證券代號|股票代號|代號|code|securitiescompanycode)$/i,
    open: /^(開盤價?|openingprice|open)$/i,
    high: /^(最高價?|highestprice|high)$/i,
    low: /^(最低價?|lowestprice|low)$/i,
    close: /^(收盤價?|closingprice|close)$/i,
    value: /^(成交金額.*|tradevalue)$/i,
  };
  function splitText(text) {
    const first = text.split(/\r?\n/).slice(0, 40).join('\n');
    const delim = (first.match(/\t/g) || []).length > (first.match(/,/g) || []).length ? '\t' : ',';
    const out = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"') q = true;
      else if (c === delim) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); out.push(row); row = []; cell = ''; }
      else cell += c;
    }
    if (cell || row.length) { row.push(cell); out.push(row); }
    return out;
  }
  function fromTable(table) {
    const found = [];
    for (let h = 0; h < table.length; h++) {
      const hdr = (table[h] || []).map((c) => String(c == null ? '' : c).replace(/\s/g, ''));
      const idx = {};
      Object.keys(COLS).forEach((k) => { idx[k] = hdr.findIndex((c) => COLS[k].test(c)); });
      if (idx.code < 0 || idx.open < 0) continue;
      for (let r = h + 1; r < table.length; r++) {
        const row = table[r] || [];
        if (row.length <= idx.open) continue;
        found.push({ code: row[idx.code], open: row[idx.open], high: idx.high >= 0 ? row[idx.high] : null, low: idx.low >= 0 ? row[idx.low] : null, close: idx.close >= 0 ? row[idx.close] : null, value: idx.value >= 0 ? row[idx.value] : null });
      }
    }
    return found;
  }
  function fromJson(obj) {
    if (Array.isArray(obj)) {
      if (obj.length && obj[0] && typeof obj[0] === 'object' && !Array.isArray(obj[0])) {
        const keys = Object.keys(obj[0]);
        return fromTable([keys, ...obj.map((o) => keys.map((k) => o[k]))]);
      }
      return obj.flatMap((x) => (x && typeof x === 'object' ? fromJson(x) : []));
    }
    if (!obj || typeof obj !== 'object') return [];
    let out = [];
    Object.keys(obj).forEach((k) => {
      const m = /^fields(\d*)$/.exec(k);
      if (m && Array.isArray(obj[k]) && Array.isArray(obj['data' + m[1]])) out = out.concat(fromTable([obj[k], ...obj['data' + m[1]]]));
      else if (obj[k] && typeof obj[k] === 'object') out = out.concat(fromJson(obj[k]));
    });
    return out;
  }
  function parseQuotes(text) {
    const t = text.replace(/^﻿/, '').trim();
    if (!t) return [];
    if (t[0] === '[' || t[0] === '{') { try { return fromJson(JSON.parse(t)); } catch { /* fall through to CSV */ } }
    return fromTable(splitText(t));
  }
  async function readFile(f) {
    const buf = await f.arrayBuffer();
    const utf = new TextDecoder('utf-8').decode(buf);
    if (!utf.includes('�')) return utf;
    try { return new TextDecoder('big5').decode(buf); } catch { return utf; }
  }
  const cleanNum = (v) => { const x = parseFloat(String(v == null ? '' : v).replace(/[,\s="]/g, '')); return isFinite(x) && x > 0 ? x : null; };
  const cleanCode = (v) => String(v == null ? '' : v).replace(/[="\s]/g, '').toUpperCase();

  // ---------- writing ----------
  const say = (text, cls) => { window.faVfMsg = { text, cls: cls || '' }; dash.draw('vf_status'); };
  let busy = false;
  const dayRow = (date) => (rows('openlog') || []).find((r) => r.id === date);
  async function writeDay(date, fields) {
    const db = await claude.use('db');
    if (!db) throw new Error('nodb');
    const ref = db.doc(`${LOG}/${date}`);
    if (dayRow(date)) await ref.update(fields);
    else await ref.set(fields);
  }
  function buildPreds() {
    const o = rows('open_pred');
    if (!o || !o.length) return null;
    const date = o[0].open_date;
    const tm = new Map((rows('touch') || []).filter((r) => r.open_date === date).map((r) => [r.ticker, r]));
    const items = o.filter((r) => r.open_date === date && +r.pred_open > 0 && +r.last_close > 0).map((r) => {
      const t = tm.get(r.ticker);
      return [r.ticker, +(+r.pred_open).toPrecision(7), +r.last_close, t && t.floor_price != null ? t.floor_price : '', t && t.buy70_price != null ? t.buy70_price : ''].join('|');
    });
    const pups = (rows('daily_stats') || []).filter((r) => r.p_up != null).map((r) => `${r.ticker}|${+(+r.p_up).toFixed(4)}`).join(';');
    return { date, fields: { preds: items.join(';'), pred_count: items.length, pups, as_of: o[0].as_of, locked_at: new Date().toISOString() } };
  }
  const pickDate = () => { let d = ''; document.querySelectorAll('#vf-date').forEach((i) => { if (i.value && i.validity.valid) d = i.value; }); return d; };
  const refusal = (e) => (String(e && e.message) === 'nodb' ? '沒有存成功：請先登入' : '沒有存成功：只有能編輯這個儀表板的人可以存');

  document.querySelectorAll('#vf-lock').forEach((b) => b.addEventListener('click', async () => {
    if (busy) return;
    const p = buildPreds();
    if (!p) { say('預測資料還沒載入好，稍等一下再按', 'warn'); return; }
    busy = true; say(`正在鎖定 ${p.date} 的預測…`);
    try { await writeDay(p.date, p.fields); say(`已鎖定 ${p.date} 的開盤預測，共 ${p.fields.pred_count} 檔`, 'ok'); }
    catch (e) { say(refusal(e), 'bad'); }
    busy = false;
  }));

  async function saveActual(date, map, label) {
    const existing = dayRow(date), merged = new Map();
    String((existing && existing.actual) || '').split(';').filter(Boolean).forEach((s) => merged.set(s.split('|')[0], s));
    map.forEach((v, t) => merged.set(t, v));
    const fields = { actual: [...merged.values()].join(';'), actual_count: merged.size, actual_at: new Date().toISOString(), actual_source: label };
    let lockedNow = false;
    if (!existing || !existing.preds) {
      const p = buildPreds();
      if (p && p.date === date) { Object.assign(fields, p.fields); lockedNow = true; }
    }
    await writeDay(date, fields);
    const predSet = new Set(String((existing && existing.preds) || fields.preds || '').split(';').filter(Boolean).map((s) => s.split('|')[0]));
    const matched = [...map.keys()].filter((t) => predSet.has(t)).length;
    if (!predSet.size) say(`已存 ${date} 的 ${map.size} 檔實際行情，但這天沒有鎖定的預測（資料已更新到別天），所以無法比對。之後請在資料更新前先按「鎖定預測」`, 'warn');
    else say(`已存 ${date} 的 ${map.size} 檔實際行情，其中 ${matched} 檔對得上預測${lockedNow ? '（同時鎖定了這天的預測）' : ''}`, 'ok');
  }

  document.querySelectorAll('#vf-save').forEach((b) => b.addEventListener('click', async () => {
    if (busy) return;
    const date = pickDate();
    if (!date) { say('請先選交易日', 'warn'); return; }
    const texts = [], names = [];
    try {
      for (const inp of document.querySelectorAll('#vf-file')) for (const f of inp.files || []) { texts.push(await readFile(f)); names.push(f.name); }
    } catch { say('檔案讀不出來，請改用貼上', 'bad'); return; }
    document.querySelectorAll('#vf-paste').forEach((t) => { if (t.value.trim()) { texts.push(t.value); names.push('貼上'); } });
    if (!texts.length) { say('請選行情檔或貼上內容', 'warn'); return; }
    const codeMap = new Map((rows('forecast') || []).map((r) => [String(r.code).toUpperCase(), r.ticker]));
    const map = new Map();
    let seen = 0;
    texts.forEach((t) => parseQuotes(t).forEach((r) => {
      seen++;
      const ticker = codeMap.get(cleanCode(r.code)), open = cleanNum(r.open);
      if (!ticker || !open) return;
      map.set(ticker, [ticker, open, cleanNum(r.high) || '', cleanNum(r.low) || '', cleanNum(r.close) || '', cleanNum(r.value) || ''].join('|'));
    }));
    if (!map.size) { say(seen ? '讀到資料，但找不到可用的股票代號與開盤價，請確認是當天的每日收盤行情' : '找不到「代號」和「開盤價」欄位，請確認檔案是每日收盤行情', 'bad'); return; }
    busy = true; say(`正在存 ${map.size} 檔…`);
    try {
      await saveActual(date, map, names.join('、'));
      document.querySelectorAll('#vf-file').forEach((i) => { i.value = ''; });
      document.querySelectorAll('#vf-paste').forEach((t) => { t.value = ''; });
    } catch (e) { say(refusal(e), 'bad'); }
    busy = false;
  }));

  document.querySelectorAll('#vf-one-save').forEach((b) => b.addEventListener('click', async () => {
    if (busy) return;
    const date = pickDate();
    if (!date) { say('請先選交易日', 'warn'); return; }
    let open = null, close = null;
    document.querySelectorAll('#vf-one-open').forEach((i) => { open = cleanNum(i.value); });
    document.querySelectorAll('#vf-one-close').forEach((i) => { close = cleanNum(i.value); });
    if (!open) { say('請輸入實際開盤價', 'warn'); return; }
    const t = current();
    busy = true;
    try {
      await saveActual(date, new Map([[t, [t, open, '', '', close || ''].join('|')]]), '手動輸入');
      document.querySelectorAll('#vf-one-open, #vf-one-close').forEach((i) => { i.value = ''; });
    } catch (e) { say(refusal(e), 'bad'); }
    busy = false;
  }));

  dash.onData(() => {
    const o = rows('open_pred');
    if (!o || !o.length) return;
    document.querySelectorAll('#vf-date').forEach((i) => { if (!i.value && document.activeElement !== i) i.value = o[0].open_date; });
  });

  // ---------- drawings ----------
  dash.draw('vf_status', (e) => { const m = window.faVfMsg; e.textContent = m ? m.text : ''; e.className = 'note ' + (m ? m.cls : ''); });
  dash.draw('vf_one_name', (e) => { e.textContent = nameOf(current()); });

  dash.draw('vf_lockinfo', (e) => {
    const o = rows('open_pred'), log = rows('openlog');
    e.replaceChildren();
    if (!o || !o.length || !log) { e.textContent = '—'; return; }
    const D = o[0].open_date, r = log.find((x) => x.id === D), withActual = log.filter((x) => x.actual).length;
    if (r && r.preds) e.append(`${D} 的開盤預測已鎖定，`, mark(el('span', 'num', String(r.pred_count)), 'openlog', 'pred_count', `id=${enc(D)}`), ' 檔。');
    else e.append(el('span', 'warn', `${D} 的開盤預測還沒鎖定，資料更新前請按「鎖定預測」。`));
    e.append(` 目前有 ${withActual} 個交易日存了實際行情。`);
  });

  const latestDay = () => { const d = rows('open_eval_daily'); return d && d.length ? d[d.length - 1] : null; };
  dash.draw('vf_day', (e) => { const L = latestDay(); e.textContent = L ? L.date : '還沒有比對結果'; });

  function kcard(label, text, src, field, where, note, cls) {
    const b = el('div', 'card'), v = el('div', 'kpi-value ' + (cls || '')), s = el('span', null, text);
    mark(s, src, field, where);
    v.append(s); b.append(el('div', 'kpi-label', label), v);
    if (note) b.append(el('div', 'kpi-note', note));
    return b;
  }
  dash.draw('vf_kpis', (box) => {
    const d = dash.data('open_eval_daily');
    box.replaceChildren();
    if (d.status !== 'ok') return;
    const L = latestDay();
    if (!L) { box.append(el('p', 'note', '還沒有實際行情。交易日收盤後，用上面的步驟存進來，這裡就會出現當天的誤差。')); return; }
    const w = `date=${enc(L.date)}`, better = L.mae_model <= L.mae_naive;
    box.append(
      kcard('本系統平均誤差', pct2(L.mae_model), 'open_eval_daily', 'mae_model', w, `${L.n} 檔`, better ? 'ok' : 'bad'),
      kcard('直接猜開盤 = 昨收', pct2(L.mae_naive), 'open_eval_daily', 'mae_naive', w, better ? '本系統比較準' : '本系統比較差'),
      kcard('整體偏差', spct2(L.bias), 'open_eval_daily', 'bias', w, L.bias > 0 ? '預測開太高' : '預測開太低', Math.abs(L.bias) > 0.002 ? 'warn' : ''),
      kcard('漲跌方向猜對', pct(L.dir_hit), 'open_eval_daily', 'dir_hit', w),
      kcard('大盤跳空：預測', spct2(L.mkt_pred_gap), 'open_eval_daily', 'mkt_pred_gap', w, '全部股票的中位數'),
      kcard('大盤跳空：實際', spct2(L.mkt_actual_gap), 'open_eval_daily', 'mkt_actual_gap', w, '全部股票的中位數'),
    );
    if (L.floor_hit != null) box.append(kcard('90% 收盤底價命中', pct(L.floor_hit), 'open_eval_daily', 'floor_hit', w, '目標 90%', L.floor_hit >= 0.9 ? 'ok' : 'warn'));
    if (L.buy70_fill != null) box.append(kcard('建議買點買到', pct(L.buy70_fill), 'open_eval_daily', 'buy70_fill', w, '目標 70%', L.buy70_fill >= 0.7 ? 'ok' : 'warn'));
  });

  dash.draw('vf_chart', (box) => {
    const d = dash.data('open_eval_daily');
    box.replaceChildren();
    if (d.status === 'error') { box.append(el('p', 'err', '資料載入失敗')); return; }
    if (d.status !== 'ok') return;
    const v = d.data;
    if (!v.length) { box.append(el('p', 'note', '累積第一個交易日後就會畫出來')); return; }
    const W = Math.max(280, box.clientWidth), H = 240, m = { l: 52, r: 14, t: 12, b: 26 };
    const x = d3.scalePoint().domain(v.map((r) => r.date)).range([m.l, W - m.r]).padding(0.5);
    const y = d3.scaleLinear().domain([0, (d3.max(v, (r) => Math.max(r.mae_model, r.mae_naive)) || 0.01) * 1.2]).nice().range([H - m.b, m.t]);
    const svg = d3.select(box).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img')
      .attr('aria-label', `每日平均開盤誤差，共 ${v.length} 個交易日，本系統與直接猜昨收的比較`);
    svg.append('g').selectAll('line').data(y.ticks(4)).join('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y).attr('y2', y).style('stroke', 'var(--cds-chart-grid)');
    svg.append('g').selectAll('text').data(y.ticks(4)).join('text').attr('x', m.l - 6).attr('y', y).attr('dy', '0.32em').attr('text-anchor', 'end').text(d3.format('.1%'));
    const every = Math.max(1, Math.ceil(v.length / Math.max(2, Math.floor((W - m.l) / 70))));
    svg.append('g').selectAll('text').data(v.filter((_, i) => i % every === 0)).join('text').attr('x', (r) => x(r.date)).attr('y', H - 6).attr('text-anchor', 'middle').text((r) => md(r.date));
    [['mae_naive', 'var(--color-fg-muted)'], ['mae_model', 'var(--amber)']].forEach(([k, c]) => {
      svg.append('path').datum(v).attr('d', d3.line().x((r) => x(r.date)).y((r) => y(r[k]))).attr('fill', 'none').attr('stroke-width', 2.2).style('stroke', c);
      svg.append('g').selectAll('circle').data(v).join('circle').attr('cx', (r) => x(r.date)).attr('cy', (r) => y(r[k])).attr('r', 3.5).style('fill', c);
    });
    const tip = el('div', 'tip'); tip.hidden = true; box.append(tip);
    const rule = svg.append('line').attr('y1', m.t).attr('y2', H - m.b).style('stroke', 'var(--cds-chart-axis)').style('display', 'none');
    const dotM = svg.append('circle').attr('r', 5.5).style('fill', 'var(--amber)').style('stroke', 'var(--color-panel)').attr('stroke-width', 2).style('display', 'none');
    const dotN = svg.append('circle').attr('r', 5.5).style('fill', 'var(--color-fg-muted)').style('stroke', 'var(--color-panel)').attr('stroke-width', 2).style('display', 'none');
    let pinnedDate = null;
    const renderDay = (r, isPinned) => {
      if (!r) { tip.hidden = true; tip.classList.remove('is-pinned'); rule.style('display', 'none'); dotM.style('display', 'none'); dotN.style('display', 'none'); return; }
      rule.style('display', null).attr('x1', x(r.date)).attr('x2', x(r.date));
      dotM.style('display', null).attr('cx', x(r.date)).attr('cy', y(r.mae_model));
      dotN.style('display', null).attr('cx', x(r.date)).attr('cy', y(r.mae_naive));
      const nodes = [
        el('div', null, `${r.date}（${r.n} 檔${r.scope_label ? '・' + r.scope_label : ''}）`),
        el('div', null, `本系統誤差 ${pct2(r.mae_model)}`),
        el('div', null, `猜昨收誤差 ${pct2(r.mae_naive)}`),
        el('div', null, `整體偏差 ${spct2(r.bias)}`),
      ];
      if (r.floor_hit != null) nodes.push(el('div', null, `90% 底價命中 ${pct(r.floor_hit)}`));
      if (isPinned) nodes.push(el('div', 'tip-pin', '已點選鎖定（再點一下取消）'));
      tip.replaceChildren(...nodes);
      tip.firstChild.style.fontWeight = '700';
      tip.classList.toggle('is-pinned', Boolean(isPinned));
      tip.hidden = false;
      const left = x(r.date) / W * box.clientWidth;
      tip.style.left = `${Math.min(Math.max(0, left + 12), Math.max(0, box.clientWidth - tip.offsetWidth))}px`; tip.style.top = '8px';
    };
    const pickAt = (ev) => {
      const [mx] = d3.pointer(ev, svg.node());
      return v.reduce((a, b) => (Math.abs(x(b.date) - mx) < Math.abs(x(a.date) - mx) ? b : a));
    };
    svg.append('rect').attr('class', 'chart-hit').attr('x', m.l).attr('y', m.t).attr('width', W - m.l - m.r).attr('height', H - m.t - m.b).attr('fill', 'transparent')
      .on('pointermove', (ev) => {
        if (ev.pointerType === 'touch' || pinnedDate) return;
        renderDay(pickAt(ev), false);
      })
      .on('click', (ev) => {
        const r = pickAt(ev);
        if (pinnedDate === r.date) { pinnedDate = null; renderDay(null, false); }
        else { pinnedDate = r.date; renderDay(r, true); }
      })
      .on('pointerleave', () => { if (!pinnedDate) renderDay(null, false); });
  });

  dash.draw('vf_days', (tb) => {
    const d = rows('open_eval_daily');
    tb.replaceChildren();
    if (!d) return;
    if (!d.length) { const tr = el('tr'), td = el('td', 'sub', '還沒有資料'); td.colSpan = 9; tr.append(td); tb.append(tr); return; }
    [...d].reverse().forEach((r) => {
      const w = `date=${enc(r.date)}`, tr = el('tr');
      const c = (txt, f, cls) => mark(el('td', 'num ' + (cls || ''), txt), 'open_eval_daily', f, w);
      // 檔數欄標示母體：12-07 為全市場日，其餘為自選日，避免不同母體的數字被直接比較。
      const nTxt = r.scope_label ? `${r.n}（${r.scope_label}）` : String(r.n);
      tr.append(el('td', 'num', r.date), c(nTxt, 'n'), c(pct2(r.mae_model), 'mae_model', r.mae_model <= r.mae_naive ? 'ok' : 'bad'), c(pct2(r.mae_naive), 'mae_naive'),
        c(spct2(r.bias), 'bias'), c(pct(r.dir_hit), 'dir_hit'), c(pct(r.in05), 'in05'),
        r.floor_hit != null ? c(pct(r.floor_hit), 'floor_hit', r.floor_hit >= 0.9 ? 'ok' : 'warn') : el('td', 'num', '—'),
        r.buy70_fill != null ? c(pct(r.buy70_fill), 'buy70_fill', r.buy70_fill >= 0.7 ? 'ok' : 'warn') : el('td', 'num', '—'));
      tb.append(tr);
    });
  });

  function evalRow(r) {
    const w = `date=${enc(r.date)}&ticker=${enc(r.ticker)}`, tr = el('tr', 'clickable');
    tr.onclick = () => { window.faTicker = r.ticker; ['vf_one_name', 'vf_mine'].forEach((n) => dash.draw(n)); };
    const c = (txt, f, cls) => mark(el('td', 'num ' + (cls || ''), txt), 'open_eval', f, w);
    const name = el('td', null, nameOf(r.ticker));
    if (r.outlier) name.append(el('span', 'tag', '疑似除權息'));
    tr.append(name, c(px(r.last_close), 'last_close'), c(px(r.pred_open), 'pred_open'), c(px(r.actual_open), 'actual_open'),
      c(spct2(r.err), 'err', errCls(r.err)), c(pct2(r.naive_abs), 'naive_abs'),
      r.actual_close != null ? c(px(r.actual_close), 'actual_close') : el('td', 'num', '—'),
      r.floor_hit != null ? c(r.floor_hit ? '命中' : '跌破', 'floor_hit', r.floor_hit ? 'ok' : 'bad') : el('td', 'num', '—'));
    return tr;
  }
  dash.draw('vf_mine', (tb) => {
    const ev = rows('open_eval');
    tb.replaceChildren();
    if (!ev) return;
    const L = latestDay(), list = [...new Set([current(), ...favs()])];
    const got = L ? list.map((t) => ev.find((r) => r.date === L.date && r.ticker === t)).filter(Boolean) : [];
    if (!got.length) { const tr = el('tr'), td = el('td', 'sub', L ? '這些股票在最近一個比對日沒有資料' : '還沒有資料'); td.colSpan = 8; tr.append(td); tb.append(tr); return; }
    got.forEach((r) => tb.append(evalRow(r)));
  });
  dash.draw('vf_miss', (tb) => {
    const ev = rows('open_eval');
    tb.replaceChildren();
    if (!ev) return;
    const L = latestDay();
    const top = L ? ev.filter((r) => r.date === L.date).sort((a, b) => b.abs_err - a.abs_err).slice(0, 10) : [];
    if (!top.length) { const tr = el('tr'), td = el('td', 'sub', '還沒有資料'); td.colSpan = 8; tr.append(td); tb.append(tr); return; }
    top.forEach((r) => tb.append(evalRow(r)));
  });

  dash.draw('vf_tips', (ol) => {
    const f = rows('open_fix'), os = rows('open_summary');
    ol.replaceChildren();
    if (!f) return;
    if (!f.length) { ol.append(el('li', null, '還沒有實際行情可以比對。存進第一個交易日後，這裡會依誤差告訴你模型該怎麼調。')); return; }
    const S = f[0], O = os && os.length ? os[0] : null;
    const n = (txt, field) => markRow0(el('b', 'num', txt), 'open_fix', field);
    const li = (...parts) => { const x = el('li'); x.append(...parts); ol.append(x); };
    li('校正建議只用', n(S.scope_label, 'scope_label'), '的比對計算；每日表格裡的全市場日數字不參與校正。');
    if (S.days < 20) li(el('span', 'warn', '樣本還少：'), '目前只有 ', n(String(S.days), 'days'), ' 個交易日、', n(d3.format(',')(S.obs), 'obs'), ' 筆比對，以下建議先觀察，累積 20 個交易日以上再改模型。');
    if (S.mae_model <= S.mae_naive) li('本系統平均誤差 ', n(pct2(S.mae_model), 'mae_model'), '，比「開盤 = 昨收」的 ', n(pct2(S.mae_naive), 'mae_naive'), ' 小，隔夜訊號有用，保留。');
    else li(el('span', 'bad', '本系統比直接猜昨收還差：'), '平均誤差 ', n(pct2(S.mae_model), 'mae_model'), '，猜昨收只有 ', n(pct2(S.mae_naive), 'mae_naive'), '。隔夜訊號放太大或方向錯，先照下面的倍數縮小預測跳空，若仍輸就暫停使用。');
    if (Math.abs(S.bias) >= 0.001) li('預測整體偏', S.bias > 0 ? '高 ' : '低 ', n(spct2(S.bias), 'bias'), '：每檔預測跳空', S.bias > 0 ? '減去' : '加上', '這個值（截距校正），只做這一步平均誤差會變成 ', n(pct2(S.mae_bias), 'mae_bias'), '。');
    else li('預測沒有明顯偏高或偏低（偏差 ', n(spct2(S.bias), 'bias'), '），不需要截距校正。');
    const coef = O ? [' 目前美股係數 ', markRow0(el('b', 'num', fx(O.coef_spx)), 'open_summary', 'coef_spx'), '、費半係數 ', markRow0(el('b', 'num', fx(O.coef_sox)), 'open_summary', 'coef_sox'), '。'] : [];
    if (S.slope < 0.8) li('實際跳空只有預測的 ', n(fx(S.slope), 'slope'), ' 倍，預測反應過度：把隔夜係數都乘上這個倍數。', ...coef);
    else if (S.slope > 1.2) li('實際跳空是預測的 ', n(fx(S.slope), 'slope'), ' 倍，預測反應不足：把隔夜係數乘上這個倍數，或加入更多隔夜訊號。', ...coef);
    else li('預測幅度大致正確（實際跳空是預測的 ', n(fx(S.slope), 'slope'), ' 倍），係數不用改。', ...coef);
    if (S.mkt_err >= S.stock_err) li('誤差主要來自大盤方向（大盤層 ', n(pct2(S.mkt_err), 'mkt_err'), '，個股層 ', n(pct2(S.stock_err), 'stock_err'), '）：除了美股、費半，加入台指期夜盤、台積電 ADR、日經與韓股開盤，這些最接近台股開盤時間。');
    else li('誤差主要來自個股（個股層 ', n(pct2(S.stock_err), 'stock_err'), '，大盤層 ', n(pct2(S.mkt_err), 'mkt_err'), '）：重估每檔股票跟大盤連動的程度，並把除權息、重大訊息、處置股標出來，這些日子改用參考價或昨收。');
    li('偏差與倍數一起套用（新的預測跳空 = ', n(spct2(S.intercept), 'intercept'), ' + ', n(fx(S.slope), 'slope'), ' × 原本的預測跳空），同一批資料平均誤差會從 ', n(pct2(S.mae_model), 'mae_model'), ' 降到 ', n(pct2(S.mae_cal), 'mae_cal'), '。這是用同一批資料算的，真正效果要看之後的交易日。');
    if (S.floor_hit != null) {
      if (S.floor_hit < 0.9) li('90% 收盤底價只命中 ', n(pct(S.floor_hit), 'floor_hit'), '，區間太窄：改用最近 20 日波動重算，或把底價再往下放。');
      else li('90% 收盤底價命中 ', n(pct(S.floor_hit), 'floor_hit'), '，區間合理。');
    }
    if (S.excluded > 0) li('有 ', n(String(S.excluded), 'excluded'), ' 筆跳空超過 10.5%，多半是除權息或資料錯誤，沒有算進誤差。之後模型應該用除權息參考價當昨收。');
  });
})();
