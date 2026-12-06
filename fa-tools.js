(() => {
  const pct = d3.format('.1%'), pct0 = d3.format('.0%'), spct = d3.format('+.1%'), cnt = d3.format(',');
  const px = (v) => (v == null || !isFinite(v) ? '—' : (v >= 1000 ? d3.format(',.0f') : v >= 100 ? d3.format(',.1f') : d3.format(',.2f'))(v));
  const money = (v) => (v == null || !isFinite(v) ? '—' : d3.format(',.0f')(v));
  const dirCls = (x) => (x == null ? '' : x > 0.0005 ? 'up' : x < -0.0005 ? 'dn' : 'flat');
  const enc = encodeURIComponent;
  const rows = (id) => { const d = dash.data(id); return d.status === 'ok' ? d.data : null; };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const mark = (e, src, field, where) => { e.setAttribute('data-source', src); e.setAttribute('data-field', field); if (where) e.setAttribute('data-where', where); return e; };
  const favs = () => (rows('favorites') || []).map((r) => r.ticker || r.id).filter(Boolean);
  const current = () => window.faTicker || favs()[0] || '2330.TW';
  const nameOf = (t) => { const f = (rows('forecast') || []).find((x) => x.ticker === t); return f ? `${f.code} ${f.name || ''}` : t; };
  const find = (id, t) => (rows(id) || []).find((r) => r.ticker === t);
  const W_ = (t) => `ticker=${enc(t)}`;
  const kv = (label, node, note, cls) => { const d = el('div', 'st-kv'); d.append(el('div', 'lbl', label), node); if (note) d.append(el('div', 'kpi-note ' + (cls || ''), note)); return d; };
  const val = (txt, src, field, where, cls) => mark(el('div', 'v num ' + (cls || ''), txt), src, field, where);
  const note = (box, msg, cls) => box.append(el('p', 'note ' + (cls || ''), msg));
  const emptyRow = (tb, n, msg) => { const tr = el('tr'), td = el('td', 'sub', msg); td.colSpan = n; tr.append(td); tb.append(tr); };

  // ---------- tabs ----------
  const showTab = (k) => {
    document.querySelectorAll('#tools [data-tab]').forEach((b) => { const on = b.getAttribute('data-tab') === k; b.setAttribute('aria-selected', String(on)); b.classList.toggle('is-on', on); });
    document.querySelectorAll('#tools [data-pane]').forEach((p) => { p.hidden = p.getAttribute('data-pane') !== k; });
  };
  document.querySelectorAll('#tools [data-tab]').forEach((b) => b.addEventListener('click', () => showTab(b.getAttribute('data-tab'))));

  // ---------- calcs ----------
  dash.calc('net_returns', {
    title: '扣除交易成本後的預估報酬',
    description: '短、中、長期預估報酬減去買進與賣出手續費各 0.1425%、賣出證交稅 0.3%，合計 0.585%（未計券商折扣）',
    inputs: ['hold'],
    fn: (hold) => hold.map((r) => ({
      ticker: r.ticker, cost: 0.00585,
      short_gross: r.short_roi_from_buy, short_net: r.short_roi_from_buy - 0.00585,
      mid_gross: r.mid_roi_from_buy, mid_net: r.mid_roi_from_buy - 0.00585,
      long_gross: r.long_roi_from_buy, long_net: r.long_roi_from_buy - 0.00585,
    })),
  });

  dash.calc('pup_spread', {
    title: '上漲機率的分布',
    description: '全部股票的下月上漲機率各有幾檔，用來看模型能不能分出好壞',
    inputs: ['daily_stats'],
    fn: (daily_stats) => {
      const v = daily_stats.filter((r) => r.p_up != null);
      return d3.rollups(v, (g) => g.length, (r) => Math.round(r.p_up * 1000) / 1000)
        .map(([p_up, n]) => ({ p_up, n, share: n / v.length })).sort((a, b) => b.n - a.n);
    },
  });

  dash.calc('rec_perf', {
    title: '推薦後的實際表現',
    description: '每個推薦日的股票，從推薦日收盤到最新一個有收盤價的日子，平均報酬、扣成本後報酬、勝率，以及同期全部股票的中位數報酬',
    inputs: ['rec_history', 'daily_hist', 'openlog'],
    fn: (rec_history, daily_hist, openlog) => {
      const px = new Map();
      const put = (d, t, c) => { if (!(c > 0)) return; if (!px.has(d)) px.set(d, new Map()); px.get(d).set(t, c); };
      daily_hist.forEach((r) => put(String(r.date), r.ticker, +r.close));
      openlog.forEach((d) => String(d.actual || '').split(';').filter(Boolean).forEach((s) => { const p = s.split('|'); put(String(d.id), p[0], +p[4]); }));
      const dates = [...px.keys()].sort();
      return rec_history.map((rec) => {
        const D = String(rec.date), tick = String(rec.tickers || '').split(',').filter(Boolean), base = px.get(D);
        const later = dates.filter((x) => x > D);
        const row = { date: D, n: tick.length, days: later.length, end_date: null, measured: 0, avg_ret: null, net_ret: null, win_rate: null, mkt_ret: null, excess: null };
        if (!base || !later.length) return row;
        const E = later[later.length - 1], end = px.get(E);
        const rets = tick.map((t) => (base.get(t) && end.get(t) ? end.get(t) / base.get(t) - 1 : null)).filter((v) => v != null);
        const all = [...end.keys()].map((t) => (base.get(t) ? end.get(t) / base.get(t) - 1 : null)).filter((v) => v != null);
        if (!rets.length) return row;
        const avg = d3.mean(rets), mkt = d3.median(all);
        return { ...row, end_date: E, measured: rets.length, avg_ret: avg, net_ret: avg - 0.00585, win_rate: d3.mean(rets, (v) => (v > 0 ? 1 : 0)), mkt_ret: mkt, excess: mkt == null ? null : avg - mkt };
      }).sort((a, b) => (a.date < b.date ? 1 : -1));
    },
  });

  dash.calc('calib', {
    title: '上漲機率的校準',
    description: '鎖定預測當天記下每檔的上漲機率，21 個交易日後看實際有沒有漲，按機率分組比較預測與實際上漲比例',
    inputs: ['openlog'],
    fn: (openlog) => {
      const docs = openlog.slice().sort((a, b) => (a.id < b.id ? -1 : 1));
      const actDates = docs.filter((d) => d.actual).map((d) => String(d.id));
      const closeOn = new Map(docs.filter((d) => d.actual).map((d) => [String(d.id), new Map(String(d.actual).split(';').filter(Boolean).map((s) => { const p = s.split('|'); return [p[0], +p[4]]; }))]));
      const obs = [];
      docs.forEach((d) => {
        if (!d.pups || !d.preds || !d.as_of) return;
        const after = actDates.filter((x) => x > String(d.as_of));
        if (after.length < 21) return;
        const end = closeOn.get(after[20]);
        const base = new Map(String(d.preds).split(';').filter(Boolean).map((s) => { const p = s.split('|'); return [p[0], +p[2]]; }));
        String(d.pups).split(';').filter(Boolean).forEach((s) => {
          const [t, p] = s.split('|'), b = base.get(t), e = end.get(t);
          if (b > 0 && e > 0) obs.push({ p: +p, up: e > b ? 1 : 0 });
        });
      });
      return d3.rollups(obs, (g) => ({ n: g.length, avg_p: d3.mean(g, (o) => o.p), up_rate: d3.mean(g, (o) => o.up) }), (o) => Math.floor(o.p * 20) / 20)
        .map(([bin, s]) => ({ bin, ...s })).sort((a, b) => a.bin - b.bin);
    },
  });

  dash.calc('risk_plan', {
    title: '每檔股票的停損與最壞情況',
    description: '停損價＝建議買點往下 5 個交易日兩個標準差（至少 3%）；一個月最壞情況是未來 21 日路徑 P10 的最低點；近期最大回撤用最近 20 日收盤計算',
    inputs: ['hold', 'touch', 'tech_ind', 'daily_path', 'daily_hist'],
    fn: (hold, touch, tech_ind, daily_path, daily_hist) => {
      const tm = new Map(touch.map((r) => [r.ticker, r])), im = new Map(tech_ind.map((r) => [r.ticker, r]));
      const worst = d3.rollup(daily_path, (g) => d3.min(g, (r) => +r.p10), (r) => r.ticker);
      const hist = d3.group(daily_hist.filter((r) => +r.close > 0), (r) => r.ticker);
      return hold.map((h) => {
        const t = h.ticker, tc = tm.get(t), ti = im.get(t);
        const buy = tc && tc.buy70_price > 0 ? tc.buy70_price : h.buy_point;
        const volD = ti && ti.vol_ann != null ? ti.vol_ann / Math.sqrt(252) : null;
        const k = volD != null ? Math.max(0.03, 2 * volD * Math.sqrt(5)) : 0.05;
        const c = (hist.get(t) || []).slice().sort((a, b) => (a.date < b.date ? -1 : 1)).map((r) => +r.close);
        let peak = -Infinity, mdd = 0;
        c.forEach((v) => { peak = Math.max(peak, v); mdd = Math.min(mdd, v / peak - 1); });
        const w = worst.get(t);
        return { ticker: t, close: h.close, buy, stop: buy * (1 - k), stop_pct: -k, risk_per_share: buy * k, worst_month: w > 0 && h.close > 0 ? w / h.close - 1 : null, worst_price: w > 0 ? w : null, mdd20: c.length > 2 ? mdd : null };
      });
    },
  });

  dash.calc('liquidity', {
    title: '每檔股票的成交金額',
    description: '最近一個存了行情檔的交易日，每檔股票的成交金額；低於 5,000 萬元視為流動性不足',
    inputs: ['openlog'],
    fn: (openlog) => {
      const d = openlog.filter((x) => x.actual && String(x.actual).split(';').some((s) => s.split('|')[5])).sort((a, b) => (a.id < b.id ? 1 : -1))[0];
      if (!d) return [];
      return String(d.actual).split(';').filter(Boolean).map((s) => { const p = s.split('|'); return { ticker: p[0], date: String(d.id), value: p[5] ? +p[5] : null, thin: p[5] ? (+p[5] < 5e7 ? 1 : 0) : null }; }).filter((r) => r.value != null);
    },
  });

  dash.calc('holding_pnl', {
    title: '持股損益',
    description: '每筆持股用最新收盤價計算市值、未實現損益與占總市值的比例（1 張 = 1,000 股）',
    inputs: ['holdings', 'daily_stats'],
    fn: (holdings, daily_stats) => {
      const cm = new Map(daily_stats.map((r) => [r.ticker, r.close]));
      const rows = holdings.map((h) => {
        const close = cm.get(h.ticker), sh = +h.shares * 1000, cost = +h.cost;
        const value = close > 0 ? close * sh : null, basis = cost * sh;
        return { ticker: h.ticker, shares: +h.shares, cost, close: close || null, value, basis, pnl: value != null ? value - basis : null, pnl_pct: value != null && basis > 0 ? value / basis - 1 : null };
      });
      const total = d3.sum(rows, (r) => r.value || 0);
      return rows.map((r) => ({ ...r, weight: total > 0 && r.value != null ? r.value / total : null }));
    },
  });

  dash.calc('holding_corr', {
    title: '持股之間的連動程度',
    description: '兩兩持股最近 20 個交易日每日漲跌的相關係數，越接近 1 越會同漲同跌',
    inputs: ['holdings', 'daily_hist'],
    fn: (holdings, daily_hist) => {
      const ts = [...new Set(holdings.map((h) => h.ticker))];
      const ret = new Map(ts.map((t) => {
        const c = daily_hist.filter((r) => r.ticker === t && +r.close > 0).sort((a, b) => (a.date < b.date ? -1 : 1));
        return [t, new Map(c.slice(1).map((r, i) => [r.date, +r.close / +c[i].close - 1]))];
      }));
      const out = [];
      for (let i = 0; i < ts.length; i++) for (let j = i + 1; j < ts.length; j++) {
        const a = ret.get(ts[i]), b = ret.get(ts[j]), ds = [...a.keys()].filter((d) => b.has(d));
        if (ds.length < 8) continue;
        const x = ds.map((d) => a.get(d)), y = ds.map((d) => b.get(d)), mx = d3.mean(x), my = d3.mean(y);
        const sxy = d3.sum(x, (v, k) => (v - mx) * (y[k] - my)), sx = Math.sqrt(d3.sum(x, (v) => (v - mx) ** 2)), sy = Math.sqrt(d3.sum(y, (v) => (v - my) ** 2));
        if (sx > 0 && sy > 0) out.push({ pair: `${ts[i]}|${ts[j]}`, a: ts[i], b: ts[j], corr: sxy / (sx * sy), days: ds.length });
      }
      return out.sort((p, q) => q.corr - p.corr);
    },
  });

  // ---------- writing helpers ----------
  const say = (id, text, cls) => { window.faToolMsg = window.faToolMsg || {}; window.faToolMsg[id] = { text, cls: cls || '' }; dash.draw(id); };
  const msgDraw = (id) => dash.draw(id, (e) => { const m = (window.faToolMsg || {})[id]; e.textContent = m ? m.text : ''; e.className = 'note ' + (m ? m.cls : ''); });
  ['t_hold_msg', 't_alert_msg', 't_event_msg'].forEach(msgDraw);
  const num = (sel) => { let v = null; document.querySelectorAll(sel).forEach((i) => { const x = parseFloat(String(i.value).replace(/,/g, '')); if (isFinite(x)) v = x; }); return v; };
  const str = (sel) => { let v = ''; document.querySelectorAll(sel).forEach((i) => { v = i.value; }); return v; };
  const clear = (sel) => document.querySelectorAll(sel).forEach((i) => { i.value = ''; });
  async function dbu() { const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]); if (!db || !user) throw new Error('nodb'); return { db, uid: await user.id() }; }

  document.querySelectorAll('#t-hold-add').forEach((b) => b.addEventListener('click', async () => {
    const t = current(), shares = num('#t-hold-shares'), cost = num('#t-hold-cost');
    if (!(shares > 0) || !(cost > 0)) { say('t_hold_msg', '請輸入張數與成本價', 'warn'); return; }
    try { const { db, uid } = await dbu(); await db.doc(`data/users/${uid}/holdings/list/${t}`).set({ ticker: t, shares, cost, added_at: new Date().toISOString() }); clear('#t-hold-shares, #t-hold-cost'); say('t_hold_msg', `已加入 ${nameOf(t)}`, 'ok'); }
    catch { say('t_hold_msg', '沒有存成功，請先登入再試一次', 'bad'); }
  }));
  document.querySelectorAll('#t-alert-add').forEach((b) => b.addEventListener('click', async () => {
    const t = current(), price = num('#t-alert-price'), dir = str('#t-alert-dir') || 'below';
    if (!(price > 0)) { say('t_alert_msg', '請輸入提醒價格', 'warn'); return; }
    try { const { db, uid } = await dbu(); await db.collection(`data/users/${uid}/alerts/list`).add({ ticker: t, price, dir, added_at: new Date().toISOString() }); clear('#t-alert-price'); say('t_alert_msg', `已加入 ${nameOf(t)} 的提醒`, 'ok'); }
    catch { say('t_alert_msg', '沒有存成功，請先登入再試一次', 'bad'); }
  }));
  document.querySelectorAll('#t-event-add').forEach((b) => b.addEventListener('click', async () => {
    const t = current(), date = str('#t-event-date'), type = str('#t-event-type'), memo = str('#t-event-note').slice(0, 80);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { say('t_event_msg', '請選日期', 'warn'); return; }
    try { const db = await claude.use('db'); if (!db) throw new Error(); await db.collection('data/events/list').add({ ticker: t, date, type, note: memo, added_at: new Date().toISOString() }); clear('#t-event-note'); say('t_event_msg', `已加入 ${nameOf(t)} ${date} ${type}`, 'ok'); }
    catch { say('t_event_msg', '沒有存成功：只有能編輯這個儀表板的人可以新增事件', 'bad'); }
  }));
  async function removeDoc(path) { try { const db = await claude.use('db'); await db.doc(path).delete(); } catch { /* the list redraws either way */ } }
  document.querySelectorAll('#t-cap, #t-riskpct').forEach((i) => i.addEventListener('input', () => dash.draw('t_risk')));

  // ---------- current stock labels ----------
  dash.draw('t_name', (e) => { e.textContent = nameOf(current()); });

  // ---------- 1 recommendation track record ----------
  dash.draw('t_perf', (tb) => {
    const d = rows('rec_perf');
    tb.replaceChildren();
    if (!d) return;
    if (!d.length) { emptyRow(tb, 7, '還沒有推薦紀錄'); return; }
    d.forEach((r) => {
      const w = `date=${enc(r.date)}`, tr = el('tr');
      const c = (txt, f, cls) => (r[f] == null ? el('td', 'num', '—') : mark(el('td', 'num ' + (cls || ''), txt), 'rec_perf', f, w));
      tr.append(el('td', 'num', r.date), c(String(r.n), 'n'), c(`${r.days} 天`, 'days'),
        c(spct(r.avg_ret), 'avg_ret', dirCls(r.avg_ret)), c(spct(r.net_ret), 'net_ret', dirCls(r.net_ret)),
        c(pct0(r.win_rate), 'win_rate'), c(spct(r.excess), 'excess', dirCls(r.excess)));
      tb.append(tr);
    });
  });
  dash.draw('t_perf_note', (e) => {
    const d = rows('rec_perf');
    if (!d) { e.textContent = '—'; return; }
    const measured = d.filter((r) => r.avg_ret != null);
    e.textContent = measured.length ? `已有 ${measured.length} 個推薦日可以計算，最新算到 ${measured[0].end_date}` : '推薦日之後還沒有新的收盤價。每天在第 6 段存入行情檔後，這裡就會開始累積';
  });

  // ---------- 2 probability spread + calibration ----------
  dash.draw('t_spread', (box) => {
    box.replaceChildren();
    const d = rows('pup_spread');
    if (!d) return;
    if (!d.length) { note(box, '沒有上漲機率資料'); return; }
    const top = d.slice(0, 6), rest = d3.sum(d.slice(6), (r) => r.share);
    const head = el('p', 'lede');
    head.append(`全部股票只用了 ${d.length} 種不同的上漲機率，最常見的 ${top.length} 種就占了 ${pct0(d3.sum(top, (r) => r.share))}`);
    box.append(head);
    const list = el('div', 'all-hbars');
    top.forEach((r) => {
      const row = el('div', 'all-hrow'), track = el('div', 'all-htrack'), fill = el('div', 'all-hfill');
      fill.style.background = r.p_up > 0.5 ? 'var(--up)' : 'var(--dn)'; fill.style.width = `${r.share * 100}%`;
      track.append(fill);
      const v = el('span', 'num'); v.append(mark(el('span', null, cnt(r.n)), 'pup_spread', 'n', `p_up=${r.p_up}`), ` 檔`);
      row.append(el('span', 'all-hlabel num', pct(r.p_up)), track, v);
      list.append(row);
    });
    box.append(list);
    if (rest > 0) note(box, `其餘 ${d.length - top.length} 種合計 ${pct0(rest)}`);
    note(box, d.length <= 12 ? '機率分得太粗，同一檔位裡的股票分不出誰比較好。建議模型輸出連續的機率，或在同檔位內再用預期報酬排序' : '機率有足夠的區分度', d.length <= 12 ? 'warn' : 'ok');
  });
  dash.draw('t_calib', (tb) => {
    const d = rows('calib');
    tb.replaceChildren();
    if (!d) return;
    if (!d.length) { emptyRow(tb, 4, '需要累積 21 個交易日：每天按「鎖定預測」並存入行情檔，約一個月後開始出現'); return; }
    d.forEach((r) => {
      const w = `bin=${r.bin}`, tr = el('tr'), gap = r.up_rate - r.avg_p;
      tr.append(el('td', 'num', `${pct0(r.bin)}–${pct0(r.bin + 0.05)}`), mark(el('td', 'num'), 'calib', 'n', w), mark(el('td', 'num'), 'calib', 'avg_p', w), mark(el('td', 'num ' + (Math.abs(gap) > 0.05 ? 'warn' : 'ok')), 'calib', 'up_rate', w));
      tr.children[1].textContent = cnt(r.n); tr.children[2].textContent = pct(r.avg_p); tr.children[3].textContent = pct(r.up_rate);
      tb.append(tr);
    });
  });

  // ---------- 3 net of costs ----------
  dash.draw('t_cost', (tb) => {
    tb.replaceChildren();
    const t = current(), r = find('net_returns', t), h = find('hold', t), w = W_(t);
    if (!r || !h) { if (rows('net_returns')) emptyRow(tb, 4, '這檔不在預測範圍'); return; }
    [['short', '短期'], ['mid', '中期'], ['long', '長期']].forEach(([k, name]) => {
      const tr = el('tr'), net = r[k + '_net'];
      tr.append(el('td', null, `${name}（${h[k + '_days']} 天）`),
        mark(el('td', 'num ' + dirCls(r[k + '_gross']), spct(r[k + '_gross'])), 'net_returns', k + '_gross', w),
        mark(el('td', 'num ' + dirCls(net), spct(net)), 'net_returns', k + '_net', w),
        el('td', net > 0 ? 'ok' : 'bad', net > 0 ? '扣完成本仍有賺' : '不夠付成本'));
      tb.append(tr);
    });
  });

  // ---------- 4 stop loss & position size ----------
  dash.draw('t_risk', (box) => {
    box.replaceChildren();
    const t = current(), r = find('risk_plan', t), w = W_(t);
    if (!r) { if (rows('risk_plan')) note(box, '這檔不在預測範圍'); return; }
    const cap = num('#t-cap'), rp = num('#t-riskpct');
    const k = el('div', 'st-kvs');
    k.append(
      kv('建議買點', val(px(r.buy), 'risk_plan', 'buy', w)),
      kv('停損價', val(px(r.stop), 'risk_plan', 'stop', w, 'dn'), `買點往下 ${pct(-r.stop_pct)}`),
      kv('每股風險', val(px(r.risk_per_share), 'risk_plan', 'risk_per_share', w)),
    );
    if (cap > 0 && rp > 0) {
      const lots = Math.floor((cap * rp / 100) / (r.risk_per_share * 1000));
      const lotsByCash = Math.floor(cap / (r.buy * 1000));
      const n = Math.max(0, Math.min(lots, lotsByCash));
      k.append(kv('建議買進', el('div', 'v num', `${n} 張`), n === 0 ? '資金或可承受虧損太小，一張都不夠' : `停損時約虧 ${money(n * r.risk_per_share * 1000)} 元，占資金 ${pct(n * r.risk_per_share * 1000 / cap)}`));
    }
    box.append(k);
  });

  // ---------- 5 worst case ----------
  dash.draw('t_worst', (box) => {
    box.replaceChildren();
    const t = current(), r = find('risk_plan', t), w = W_(t);
    if (!r) return;
    const k = el('div', 'st-kvs');
    k.append(
      kv('一個月最壞情況', r.worst_month != null ? val(spct(r.worst_month), 'risk_plan', 'worst_month', w, 'dn') : el('div', 'v', '—'), r.worst_price != null ? `10% 機率跌到 ${px(r.worst_price)} 以下` : ''),
      kv('近 20 日最大回撤', r.mdd20 != null ? val(spct(r.mdd20), 'risk_plan', 'mdd20', w, 'dn') : el('div', 'v', '—'), '從近期高點最多跌了多少'),
    );
    box.append(k);
  });

  // ---------- 6 liquidity ----------
  dash.draw('t_liq', (box) => {
    box.replaceChildren();
    const d = rows('liquidity');
    if (!d) return;
    if (!d.length) { note(box, '需要成交金額：在第 6 段存入證交所或櫃買中心的每日收盤行情檔後就會出現'); return; }
    const t = current(), r = d.find((x) => x.ticker === t), w = W_(t);
    const recs = (rows('daily_stats') || []).filter((x) => x.view === '偏多' && x.p_up > 0.5).map((x) => x.ticker);
    const thinRecs = recs.filter((x) => { const q = d.find((y) => y.ticker === x); return q && q.thin; });
    const k = el('div', 'st-kvs');
    k.append(
      kv(`${nameOf(t)} 成交金額`, r ? val(`${d3.format(',.1f')(r.value / 1e8)} 億`, 'liquidity', 'value', w, r.thin ? 'warn' : '') : el('div', 'v', '—'), r ? (r.thin ? '低於 5,000 萬，大量買賣不易成交' : '流動性足夠') : '這檔沒有成交資料'),
      kv('推薦股中流動性不足', el('div', 'v num ' + (thinRecs.length ? 'warn' : 'ok'), `${thinRecs.length} 檔`), `資料日 ${d[0].date}`),
    );
    box.append(k);
  });

  // ---------- 7 holdings ----------
  dash.draw('t_hold', (tb) => {
    const d = rows('holding_pnl');
    tb.replaceChildren();
    if (!d) return;
    if (!d.length) { emptyRow(tb, 8, '還沒有持股。選好股票後，在下面輸入張數與成本價'); return; }
    d.forEach((r) => {
      const w = W_(r.ticker), tr = el('tr');
      const c = (txt, f, cls) => (r[f] == null ? el('td', 'num', '—') : mark(el('td', 'num ' + (cls || ''), txt), 'holding_pnl', f, w));
      const rm = el('button', 'chip', '刪除'); rm.type = 'button';
      rm.onclick = async () => { const user = await claude.use('user'); if (user) removeDoc(`data/users/${await user.id()}/holdings/list/${r.ticker}`); };
      const td = el('td'); td.append(rm);
      tr.append(el('td', null, nameOf(r.ticker)), c(String(r.shares), 'shares'), c(px(r.cost), 'cost'), c(px(r.close), 'close'), c(money(r.value), 'value'),
        c(`${r.pnl >= 0 ? '+' : ''}${money(r.pnl)}`, 'pnl', dirCls(r.pnl)), c(pct(r.weight), 'weight'), td);
      tb.append(tr);
    });
  });
  dash.draw('t_hold_total', (e) => {
    const d = rows('holding_pnl');
    if (!d || !d.length) { e.textContent = ''; return; }
    const v = d3.sum(d, (r) => r.value || 0), b = d3.sum(d, (r) => r.basis || 0);
    e.textContent = `總市值 ${money(v)} 元，未實現損益 ${v - b >= 0 ? '+' : ''}${money(v - b)} 元（${spct(b > 0 ? v / b - 1 : 0)}）`;
    e.className = 'lede ' + dirCls(v - b);
  });

  // ---------- 8 concentration ----------
  dash.draw('t_conc', (box) => {
    box.replaceChildren();
    const h = rows('holding_pnl'), c = rows('holding_corr');
    if (!h || !c) return;
    if (h.length < 2) { note(box, '至少要有 2 筆持股才能看集中度'); return; }
    const top = h.filter((r) => r.weight != null).sort((a, b) => b.weight - a.weight)[0];
    const hi = c.filter((p) => p.corr >= 0.7);
    const k = el('div', 'st-kvs');
    k.append(
      kv('最大單一持股', top ? mark(el('div', 'v num ' + (top.weight > 0.4 ? 'warn' : ''), pct(top.weight)), 'holding_pnl', 'weight', W_(top.ticker)) : el('div', 'v', '—'), top ? `${nameOf(top.ticker)}${top.weight > 0.4 ? '，超過 4 成偏集中' : ''}` : ''),
      kv('高度連動的組合', el('div', 'v num ' + (hi.length ? 'warn' : 'ok'), `${hi.length} 組`), '相關係數 0.7 以上，等於重複押注'),
    );
    box.append(k);
    if (c.length) {
      const list = el('div', 'all-hbars');
      c.slice(0, 6).forEach((p) => {
        const row = el('div', 'all-hrow t-pair'), track = el('div', 'all-htrack'), fill = el('div', 'all-hfill');
        fill.style.background = p.corr >= 0.7 ? 'var(--amber)' : 'var(--cds-chart-muted)'; fill.style.width = `${Math.max(0, p.corr) * 100}%`;
        track.append(fill);
        row.append(el('span', 'all-hlabel', `${nameOf(p.a).split(' ')[1] || p.a} × ${nameOf(p.b).split(' ')[1] || p.b}`), track, mark(el('span', 'num', d3.format('.2f')(p.corr)), 'holding_corr', 'corr', `pair=${enc(p.pair)}`));
        list.append(row);
      });
      box.append(list);
    }
  });

  // ---------- 11 events ----------
  dash.draw('t_events', (tb) => {
    const d = rows('events');
    tb.replaceChildren();
    if (!d) return;
    const today = new Date().toISOString().slice(0, 10);
    const mine = new Set([current(), ...favs(), ...(rows('holdings') || []).map((h) => h.ticker)]);
    const up = d.filter((e) => e.date >= today && mine.has(e.ticker)).sort((a, b) => (a.date < b.date ? -1 : 1));
    if (!up.length) { emptyRow(tb, 4, '目前這檔、我的最愛與持股都沒有即將到來的事件'); return; }
    up.forEach((e) => {
      const tr = el('tr'), w = `id=${enc(e.id)}`;
      tr.append(mark(el('td', 'num'), 'events', 'date', w), el('td', null, nameOf(e.ticker)), mark(el('td'), 'events', 'type', w), mark(el('td', 'sub'), 'events', 'note', w));
      tr.children[0].textContent = e.date; tr.children[2].textContent = e.type || ''; tr.children[3].textContent = e.note || '';
      tb.append(tr);
    });
  });

  // ---------- 12 alerts ----------
  dash.draw('t_alerts', (tb) => {
    const d = rows('alerts');
    tb.replaceChildren();
    if (!d) return;
    if (!d.length) { emptyRow(tb, 6, '還沒有提醒'); return; }
    const cm = new Map((rows('daily_stats') || []).map((r) => [r.ticker, r.close]));
    d.forEach((a) => {
      const close = cm.get(a.ticker), hit = close > 0 && (a.dir === 'above' ? close >= a.price : close <= a.price);
      const tr = el('tr', hit ? 't-hit' : ''), w = `id=${enc(a.id)}`;
      const rm = el('button', 'chip', '刪除'); rm.type = 'button';
      rm.onclick = async () => { const user = await claude.use('user'); if (user) removeDoc(`data/users/${await user.id()}/alerts/list/${a.id}`); };
      const td = el('td'); td.append(rm);
      tr.append(el('td', null, nameOf(a.ticker)), el('td', null, a.dir === 'above' ? '漲到' : '跌到'), mark(el('td', 'num'), 'alerts', 'price', w), el('td', 'num', px(close)), el('td', hit ? 'warn' : 'sub', hit ? '已到價' : '未到'));
      tr.children[2].textContent = px(a.price);
      tr.append(td);
      tb.append(tr);
    });
  });
})();
