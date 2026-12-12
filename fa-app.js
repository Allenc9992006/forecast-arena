(() => {
  const pct = d3.format('.1%'), pct2 = d3.format('.2%'), spct = d3.format('+.1%'), spct2 = d3.format('+.2%');
  const px = (v) => (v == null || !isFinite(v) ? '—' : (v >= 1000 ? d3.format(',.0f') : v >= 100 ? d3.format(',.1f') : d3.format(',.2f'))(v));
  const dirCls = (x) => (x > 0.0005 ? 'up' : x < -0.0005 ? 'dn' : 'flat');
  const enc = encodeURIComponent;
  const num = (v) => (v === '' || v == null ? NaN : +v);
  const motionOK = window.matchMedia('(prefers-reduced-motion: no-preference)').matches;
  const ALL = ['hero', 'fav_chips', 's1_title', 's1_kv', 's3_title', 'buy_card', 'hold_body', 'mo_card', 'dp_title', 'dp_kpis', 'dp_chart', 'dp_table', 'at_title', 'at_chart', 'at_note', 'watch_body', 'rec_body', 'vf_one_name', 'vf_mine', 't_name', 't_cost', 't_risk', 't_worst', 't_liq', 't_events', 'st_title', 'st_fin', 'st_fin_note', 'st_drv', 'st_trend', 'st_trend_kv', 'st_mom', 'st_vol', 'st_level'];
  const TIER = { short: '短期', mid: '中期', long: '長期' };

  const rows = (id) => { const d = dash.data(id); return d.status === 'ok' ? d.data : null; };
  const find = (id, t) => { const r = rows(id); return r && t ? r.find((x) => x.ticker === t) : null; };
  const quoteOf = (t) => {
    const d = dash.data('quotes');
    if (d.status !== 'ok' || !d.data) return null;
    const list = Array.isArray(d.data) ? d.data : d.data.rows;
    if (!Array.isArray(list)) return null;
    const code = String(t).split('.')[0];
    return list.find((x) => x.ticker === t || x.code === code) || null;
  };
  const spx = (v) => (v == null || !isFinite(v) ? '—' : `${v > 0 ? '+' : v < 0 ? '-' : ''}${px(Math.abs(v))}`);
  const favs = () => (rows('favorites') || []).map((r) => r.ticker || r.id).filter(Boolean);
  window.faTicker = window.faTicker || null;
  window.faQuery = window.faQuery || '';
  const current = () => window.faTicker || favs()[0] || '2330.TW';
  const toHero = () => document.querySelectorAll('#hero').forEach((h) => h.scrollIntoView({ behavior: motionOK ? 'smooth' : 'auto', block: 'start' }));
  const select = (t) => { window.faTicker = t; ALL.forEach((n) => dash.draw(n)); };
  const mark = (e, src, field, where) => { e.setAttribute('data-source', src); e.setAttribute('data-field', field); if (where) e.setAttribute('data-where', where); return e; };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const nameOf = (t) => { const f = find('forecast', t); return f ? `${f.code} ${f.name || ''}` : t; };
  const kvCell = (label, valueEl, note, noteCls) => { const d = el('div'); d.append(el('div', 'lbl', label), valueEl); if (note) d.append(el('div', 'kpi-note ' + (noteCls || ''), note)); return d; };

  function countTo(node, value, fmt) {
    const prev = node.__v;
    node.__v = value;
    if (!motionOK || prev == null || !isFinite(prev) || !isFinite(value)) { node.textContent = fmt(value); return; }
    d3.select(node).interrupt().transition().duration(700).ease(d3.easeCubicOut)
      .tween('text', () => { const i = d3.interpolateNumber(prev, value); return (t) => { node.textContent = fmt(i(t)); }; })
      .on('end', () => { node.textContent = fmt(value); });
  }

  // ---------- header + tape ----------
  const sumField = (name, key) => dash.draw(name, (e) => { const s = rows('open_summary'); e.textContent = s && s.length ? s[0][key] : '—'; });
  sumField('asof', 'as_of'); sumField('opendate', 'open_date');

  dash.draw('tape', {
    mount(box) { box.replaceChildren(); return { sig: '' }; },
    update(box, st) {
      const m = rows('market');
      if (!m) return;
      const sig = m.map((r) => `${r.key}:${r.last}:${r.chg_pct}`).join('|');
      if (sig === st.sig && box.firstChild) return;
      st.sig = sig;
      const fmtL = (r) => (r.key === 'twd' ? d3.format('.3f') : r.key === 'us10y' || r.key === 'vix' ? d3.format('.2f') : d3.format(',.2f'))(r.last);
      const item = (r) => {
        const it = el('span', 'tape-item');
        it.append(el('span', 'nm', r.name), mark(el('span', 'px', fmtL(r)), 'market', 'last', `key=${r.key}`),
          el('span', 'ch ' + dirCls(r.chg_pct), `${r.chg_pct >= 0 ? '▲' : '▼'} ${pct2(Math.abs(r.chg_pct))}`));
        return it;
      };
      const track = el('div', 'tape-track');
      m.forEach((r) => track.append(item(r)));
      if (motionOK) m.forEach((r) => { const it = item(r); it.querySelectorAll('[data-source]').forEach((x) => x.removeAttribute('data-source')); it.setAttribute('aria-hidden', 'true'); track.append(it); });
      box.replaceChildren(track);
      if (motionOK) requestAnimationFrame(() => { track.style.animationDuration = `${Math.max(20, track.scrollWidth / 2 / 60).toFixed(1)}s`; track.classList.add('run'); });
    },
  });

  // ---------- search ----------
  dash.draw('fc_list', (dl) => { const r = rows('forecast') || []; dl.replaceChildren(...r.map((x) => new Option(`${x.code} ${x.name || ''}`.trim()))); });
  function resolve(q, r) {
    q = (q || '').trim();
    if (!q) return null;
    const code = q.split(/\s+/)[0].replace(/\.TWO?$/i, '');
    return r.find((x) => x.code === code) || r.find((x) => x.name && x.name === q)
      || r.find((x) => x.name && q.includes(x.name)) || r.find((x) => x.name && x.name.includes(q)) || null;
  }
  document.querySelectorAll('#lookup-form').forEach((f) => f.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const input = f.querySelector('#lookup-input');
    window.faQuery = input ? input.value : '';
    const hit = resolve(window.faQuery, rows('forecast') || []);
    window.faTicker = hit ? hit.ticker : '__none__';
    ALL.forEach((n) => dash.draw(n));
    toHero();
  }));

  // ---------- favourites ----------
  async function toggleFav(t) {
    let ok = true;
    try {
      const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]);
      const ref = db.doc(`data/users/${await user.id()}/watch/list/${t}`);
      if (favs().includes(t)) await ref.delete();
      else await ref.set({ ticker: t, added_at: new Date().toISOString() });
    } catch { ok = false; }
    document.querySelectorAll('#fav-unsaved').forEach((p) => { p.hidden = ok; });
  }
  dash.draw('fav_chips', (box) => {
    const list = favs();
    box.replaceChildren();
    if (!list.length) { box.append(el('span', 'sub', '還沒有最愛，查詢一檔股票後按 ☆ 加入')); return; }
    const cur = current();
    list.forEach((t) => {
      const o = find('open_pred', t);
      const b = el('button', 'chip'); b.type = 'button';
      b.setAttribute('aria-pressed', String(t === cur));
      b.append(el('span', null, `★ ${nameOf(t)}`));
      if (o) b.append(el('span', 'num ' + dirCls(o.pred_gap), spct(o.pred_gap)));
      b.onclick = () => select(t);
      box.append(b);
    });
  });

  // ---------- hero ----------
  dash.draw('hero', {
    mount(box) { box.replaceChildren(); return {}; },
    update(box) {
      const fd = dash.data('forecast');
      box.classList.toggle('dash-skeleton', fd.status === 'loading');
      if (fd.status === 'error') { box.replaceChildren(el('p', 'err', '資料載入失敗')); return; }
      if (fd.status !== 'ok') return;
      const t = current(), f = find('forecast', t);
      box.replaceChildren();
      if (!f) {
        const c = el('div', 'card');
        c.append(el('h2', null, `找不到「${window.faQuery}」`), el('p', 'note', '它不是目前上市或上櫃的普通股代號，ETF、權證、興櫃與已下市股票不在範圍內'));
        box.append(c); return;
      }
      const o = find('open_pred', t), ds = find('daily_stats', t), tc = find('touch', t), hd = find('hold', t);
      const ts = rows('touch_summary'), S = ts && ts.length ? ts[0] : null, w = `ticker=${enc(t)}`;
      const dpRows = rows('daily_path') || [];
      const dpDay1 = o ? dpRows.find((x) => x.ticker === t && (String(x.date) === String(o.open_date) || Number(x.h) === 1)) : null;
      const predClose50 = dpDay1 ? num(dpDay1.p50) : NaN;

      const L = el('div', 'card');
      const nm = el('div', 'hero-name');
      nm.append(el('span', 't', `${f.code} ${f.name || ''}`), el('span', 'm', f.market === 'TPEx' ? '上櫃' : '上市'));
      const star = el('button', 'star', favs().includes(t) ? '★' : '☆'); star.type = 'button';
      star.setAttribute('aria-pressed', String(favs().includes(t)));
      star.setAttribute('aria-label', favs().includes(t) ? '從我的最愛移除' : '加入我的最愛');
      star.onclick = () => toggleFav(t);
      nm.append(star);
      L.append(nm);

      // current stock price block
      const q = quoteOf(t);
      const qd = dash.data('quotes');
      const isSameDay = Boolean(q && o && q.quote_date && o.open_date && q.quote_date === o.open_date);
      const isClosedQuote = Boolean(q && q.price != null && (q.price_basis === 'official_close' || (q.quote_time && q.quote_time >= '13:30:00')));
      const isClosedToday = Boolean(isSameDay && isClosedQuote);
      const osList = rows('open_summary');
      const OS = osList && osList.length ? osList[0] : null;
      const overnightNote = OS && OS.overnight_status === 'pending_us_close'
        ? `基準預估（尚未計入今晚美股，明早 08:15 美股收盤後自動更新）`
        : (OS && OS.overnight_status === 'us_closed'
          ? `已計入最新美股收盤（${OS.us_close_date || ''}：S&P ${spct2(OS.spx_overnight)}／費半 ${spct2(OS.sox_overnight)}）`
          : null);
      const lq = el('div', 'live-quote');
      const lqh = el('div', 'lq-head'), lqhl = el('div', 'lq-head-l');
      lqhl.append(el('span', 'lbl', isClosedQuote && q.quote_date ? `最新收盤價（${q.quote_date}）` : '目前股價'));
      const basisMap = {
        trade: [isClosedQuote ? '當日收盤成交' : '最新成交快照', 'is-live'],
        bid_ask: ['最佳委買賣', 'is-live'],
        official_close: ['最新官方收盤', ''],
        prev_close: ['參考價／前收', ''],
      };
      const bInfo = q && basisMap[q.price_basis] ? basisMap[q.price_basis] : (qd.status === 'loading' ? ['載入中…', ''] : ['歷史快照', '']);
      lqhl.append(el('span', 'lq-badge ' + bInfo[1], bInfo[0]));
      const refBtn = el('button', 'lq-refresh', '↻ 重新整理');
      refBtn.type = 'button';
      refBtn.onclick = async () => {
        refBtn.disabled = true; refBtn.textContent = '更新中…';
        await (dash.reload ? dash.reload('quotes') : Promise.resolve());
        refBtn.disabled = false; refBtn.textContent = '↻ 重新整理';
      };
      lqh.append(lqhl, refBtn);
      lq.append(lqh);

      const lqm = el('div', 'lq-main');
      if (q && q.price != null) {
        const cls = q.change_pct != null ? dirCls(q.change_pct) : 'flat';
        lqm.append(mark(el('div', 'lq-px ' + cls, px(q.price)), 'quotes', 'price', w));
        if (q.change != null && q.change_pct != null) {
          const arrow = q.change > 0 ? '▲ ' : q.change < 0 ? '▼ ' : '';
          lqm.append(mark(el('div', 'lq-chg ' + cls, `${arrow}${spx(q.change)} (${spct2(q.change_pct)})`), 'quotes', 'change_pct', w));
        }
      } else if (q && (q.bid != null || q.ask != null)) {
        lqm.append(el('div', 'lq-px is-book', `委買 ${px(q.bid)} / 委賣 ${px(q.ask)}`));
        if (q.bid != null && q.ask != null && q.prev_close) {
          const mid = (q.bid + q.ask) / 2, pct = mid / q.prev_close - 1;
          lqm.append(el('div', 'lq-chg ' + dirCls(pct), `中價約 ${px(mid)} (${spct2(pct)})`));
        }
      } else {
        lqm.append(mark(el('div', 'lq-px', px(f.close)), 'forecast', 'close', w));
      }
      lq.append(lqm);

      if (q) {
        const meta = el('div', 'lq-meta');
        if (q.open != null) meta.append(el('span', null, `開 ${px(q.open)}`));
        if (q.high != null) meta.append(el('span', null, `高 ${px(q.high)}`));
        if (q.low != null) meta.append(el('span', null, `低 ${px(q.low)}`));
        if (q.prev_close != null) meta.append(el('span', null, `昨收 ${px(q.prev_close)}`));
        if (q.volume_lots != null) meta.append(el('span', null, `量 ${d3.format(',')(q.volume_lots)} 張`));
        if (meta.childNodes.length) lq.append(meta);
        if (isSameDay) {
          const cmpBox = el('div', 'lq-cmp-box');
          cmpBox.append(el('div', 'lq-cmp-title', `上交易日（${o.as_of}）預測 vs 今日（${q.quote_date}）${isClosedToday ? '實際收盤' : '盤中實際'}對照`));
          const tbl = el('table', 'lq-tbl');
          const thead = el('thead'), htr = el('tr');
          ['比較項目', '昨日預測', isClosedToday ? '今日實際' : '目前實際', '差距（實際 − 預測）'].forEach((h) => htr.append(el('th', null, h)));
          thead.append(htr);
          const tb = el('tbody');
          const addCmpRow = (label, predVal, actVal, tagTxt, tagCls) => {
            if (predVal == null || !isFinite(predVal)) return;
            const tr = el('tr');
            tr.append(el('td', null, label), el('td', 'num', px(predVal)), el('td', 'num', actVal != null && isFinite(actVal) ? px(actVal) : '—'));
            const diffTd = el('td', 'num');
            if (actVal != null && isFinite(actVal)) {
              const diff = actVal - predVal, pctDiff = actVal / predVal - 1;
              diffTd.className = 'num ' + dirCls(pctDiff);
              diffTd.append(document.createTextNode(`${spx(diff)} (${spct2(pctDiff)})`));
              if (tagTxt) diffTd.append(el('span', 'lq-tag ' + (tagCls || ''), tagTxt));
            } else {
              diffTd.textContent = '—';
            }
            tr.append(diffTd);
            tb.append(tr);
          };
          if (isFinite(predClose50)) {
            addCmpRow(isClosedToday ? '收盤價（中位數）' : '收盤預測（中位數）', predClose50, q.price, null, null);
          }
          if (tc && tc.floor_price != null) {
            const held = q.price != null ? q.price >= tc.floor_price : null;
            addCmpRow('90% 收盤底價', tc.floor_price, q.price, held == null ? null : (held ? '守住底價' : '跌破底價'), held ? 'ok' : 'warn');
          }
          if (o.pred_open != null) {
            const openHit = q.open != null ? Math.abs(o.pred_open / q.open - 1) <= 0.01 : null;
            addCmpRow('開盤價', o.pred_open, q.open, openHit == null ? null : (openHit ? '命中 ±1%' : '偏離 >1%'), openHit ? 'ok' : 'warn');
          }
          if (tb.childNodes.length) {
            tbl.append(thead, tb);
            cmpBox.append(tbl);
            lq.append(cmpBox);
          }
        }
        const tsTxt = [q.quote_date, q.quote_time].filter(Boolean).join(' ');
        lq.append(el('div', 'lq-foot', `報價時間：${tsTxt || '—'}（台北時間）· 來源：${q.source || '官方行情'} · 非可執行報價`));
      } else {
        lq.append(el('div', 'lq-foot', `尚未取得行情快照，暫以預測基準收盤價（${f.as_of}）顯示`));
      }
      L.append(lq);
      if (o && tc) {
        L.append(el('div', 'lbl', isSameDay ? `今日 90% 信心底價：${tc.open_date} 收盤不會低於（由 ${o.as_of} 預測）` : `明日 90% 信心價：${tc.open_date} 收盤不會低於`));
        const big = mark(el('div', 'big'), 'touch', 'floor_price', w);
        L.append(big);
        countTo(big, tc.floor_price, px);
        const conf = el('div', 'mid ' + (tc.floor_ok ? 'ok' : 'warn'));
        conf.append(el('span', null, '信心 '), S ? mark(el('span', null, pct(S.floor_elig)), 'touch_summary', 'floor_elig', `cal_period=${enc(S.cal_period)}`) : el('span', null, '—'));
        L.append(conf);
        L.append(el('div', 'kpi-note', `這檔過去一年命中 ${tc.floor_rate_1y != null ? pct(tc.floor_rate_1y) : '—'}` + (tc.floor_ok ? '' : '，近期波動偏大請保守看待')));
        const kv = el('div', 'kv');
        kv.append(
          kvCell(isSameDay ? `預測今日開盤（${o.open_date}）` : `最可能開盤（${o.open_date}）`, mark(el('div', 'v ' + dirCls(o.pred_gap), px(o.pred_open)), 'open_pred', 'pred_open', w), spct2(o.pred_gap), dirCls(o.pred_gap)),
          kvCell('建議買點', mark(el('div', 'v', px(tc.buy70_price)), 'touch', 'buy70_price', w), `約 7 成機率買到，比昨收 ${spct(tc.buy70_price / o.last_close - 1)}`),
          kvCell(`前交易日收盤（${o.as_of}）`, mark(el('div', 'v', px(o.last_close)), 'open_pred', 'last_close', w)),
        );
        L.append(kv);
        if (overnightNote) L.append(el('div', 'kpi-note', overnightNote));
      } else {
        L.append(el('p', 'note', `沒有明日預測：${f.reasons || '這檔近期資料不足'}`));
      }
      box.append(L);
      const R = buildOutlook(t, f);
      box.append(R);
      if (R.__draw) R.__draw();
    },
  });

  // ---------- next-month outlook card (in the hero, animated) ----------
  function buildOutlook(t, f) {
    const ds = find('daily_stats', t), hd = find('hold', t), w = `ticker=${enc(t)}`;
    const R = el('div', 'card ol');
    if (!ds) { R.append(el('div', 'lbl', '下個月看法'), el('p', 'note', `不在預測範圍：${(f && f.reasons) || '資料不足'}`)); return R; }
    const vcls = ds.view === '偏多' ? 'up' : ds.view === '偏空' ? 'dn' : 'flat';
    const col = vcls === 'up' ? 'var(--up)' : vcls === 'dn' ? 'var(--dn)' : 'var(--color-fg-muted)';
    const head = el('div', 'ol-head');
    head.append(el('div', 'lbl', '下個月看法（約 21 個交易日）'), mark(el('span', 'badge ' + vcls, ds.view), 'daily_stats', 'view', w));
    R.append(head);

    // probability gauge
    const top = el('div', 'ol-top');
    const gWrap = el('div', 'ol-gauge');
    const gNum = mark(el('div', 'ol-gnum num ' + vcls), 'daily_stats', 'p_up', w);
    gWrap.append(gNum, el('div', 'ol-glbl', '上漲機率'), el('div', 'kpi-note', `全體平均 ${pct(ds.p_up_base)}`));
    top.append(gWrap);

    // side metrics: beat index + long hold
    const side = el('div', 'ol-side');
    const meter = (label, valueEl, frac, color, note) => {
      const d = el('div', 'ol-meter'), bar = el('div', 'ol-mtrack'), fill = el('div', 'ol-mfill'), tick = el('span', 'ol-mtick');
      fill.style.background = color; fill.style.width = motionOK ? '0%' : `${frac * 100}%`; fill.dataset.to = String(frac * 100);
      bar.append(fill, tick);
      const row = el('div', 'ol-mrow'); row.append(el('span', 'lbl', label), valueEl);
      d.append(row, bar); if (note) d.append(el('div', 'kpi-note', note));
      return d;
    };
    const beat = mark(el('span', 'num ol-mv'), 'daily_stats', 'p_beat_twii', w);
    side.append(meter('勝過加權指數機率', beat, ds.p_beat_twii, 'var(--amber)', '中線是 50%'));
    let roi = null;
    if (hd) {
      roi = mark(el('span', 'num ol-mv ' + dirCls(hd.long_roi_from_buy)), 'hold', 'long_roi_from_buy', w);
      side.append(meter(`長期持有 ${hd.long_days} 天預估報酬`, roi, hd.long_p_profit, 'var(--up)', `條長是獲利機率 ${pct(hd.long_p_profit)}`));
    }
    top.append(side);
    R.append(top);

    // target range
    const tgtHead = el('div', 'ol-mrow');
    const tgt = mark(el('span', 'num ol-mv ' + dirCls(ds.target_p50 / ds.close - 1)), 'daily_stats', 'target_p50', w);
    tgtHead.append(el('span', 'lbl', '下月目標價'), tgt);
    const range = el('div', 'ol-range');
    R.append(tgtHead, range, el('div', 'kpi-note', `比昨收 ${spct(ds.target_p50 / ds.close - 1)}，灰色帶是偏空到偏多情境`));

    R.__draw = () => {
      countTo(gNum, ds.p_up, pct); countTo(beat, ds.p_beat_twii, pct); countTo(tgt, ds.target_p50, px);
      if (roi) countTo(roi, hd.long_roi_from_buy, spct);
      // gauge arc
      const S = 180, r = 76, th = 14, svg = d3.select(gWrap).insert('svg', ':first-child').attr('viewBox', `0 0 ${S} ${S / 2 + 8}`).attr('class', 'ol-gsvg')
        .attr('role', 'img').attr('aria-label', `上漲機率 ${pct(ds.p_up)}，全體平均 ${pct(ds.p_up_base)}`);
      const g = svg.append('g').attr('transform', `translate(${S / 2},${S / 2})`);
      const arc = d3.arc().innerRadius(r - th).outerRadius(r).cornerRadius(th / 2).startAngle(-Math.PI / 2);
      g.append('path').attr('d', arc({ endAngle: Math.PI / 2 })).style('fill', '#1a2533');
      const fg = g.append('path').style('fill', col);
      const ang = (p) => -Math.PI / 2 + Math.PI * Math.max(0, Math.min(1, p));
      if (motionOK) fg.transition().duration(1100).ease(d3.easeCubicOut).attrTween('d', () => { const i = d3.interpolate(-Math.PI / 2, ang(ds.p_up)); return (q) => arc({ endAngle: i(q) }); });
      else fg.attr('d', arc({ endAngle: ang(ds.p_up) }));
      const a = ang(ds.p_up_base);
      g.append('line').attr('x1', Math.sin(a) * (r - th - 4)).attr('y1', -Math.cos(a) * (r - th - 4)).attr('x2', Math.sin(a) * (r + 4)).attr('y2', -Math.cos(a) * (r + 4))
        .style('stroke', 'var(--color-fg)').attr('stroke-width', 2);
      // meters
      R.querySelectorAll('.ol-mfill').forEach((fl) => { if (motionOK) requestAnimationFrame(() => requestAnimationFrame(() => { fl.style.width = `${fl.dataset.to}%`; })); });
      // range
      const W = Math.max(240, range.clientWidth), H = 74, m = 10;
      const lo = Math.min(ds.target_p10, ds.close), hi = Math.max(ds.target_p90, ds.close), pad = (hi - lo) * 0.06;
      const x = d3.scaleLinear().domain([lo - pad, hi + pad]).range([m, W - m]);
      const rs = d3.select(range).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img')
        .attr('aria-label', `下月價格 ${px(ds.target_p10)} 到 ${px(ds.target_p90)}，目標 ${px(ds.target_p50)}，昨收 ${px(ds.close)}`);
      const yb = 34;
      const band = rs.append('rect').attr('y', yb - 9).attr('height', 18).attr('rx', 6).style('fill', 'var(--cds-chart-muted)');
      const bx = x(ds.target_p10), bw = Math.max(1, x(ds.target_p90) - x(ds.target_p10));
      if (motionOK) band.attr('x', x(ds.close)).attr('width', 0).transition().duration(800).ease(d3.easeCubicOut).attr('x', bx).attr('width', bw);
      else band.attr('x', bx).attr('width', bw);
      rs.append('line').attr('x1', x(ds.close)).attr('x2', x(ds.close)).attr('y1', yb - 15).attr('y2', yb + 15).style('stroke', 'var(--color-fg)').attr('stroke-width', 2).style('stroke-dasharray', '3 3');
      const tg = rs.append('g').attr('transform', `translate(${motionOK ? x(ds.close) : x(ds.target_p50)},0)`);
      tg.append('line').attr('y1', yb - 15).attr('y2', yb + 15).style('stroke', 'var(--amber)').attr('stroke-width', 3);
      tg.append('circle').attr('cy', yb - 18).attr('r', 4).style('fill', 'var(--amber)');
      if (motionOK) tg.transition().delay(350).duration(900).ease(d3.easeCubicOut).attr('transform', `translate(${x(ds.target_p50)},0)`);
      const lab = (v, s, y) => { const xx = x(v), an = xx < m + 50 ? 'start' : xx > W - m - 50 ? 'end' : 'middle'; rs.append('text').attr('x', xx).attr('y', y).attr('text-anchor', an).text(s); };
      lab(ds.target_p10, `偏空 ${px(ds.target_p10)}`, H - 2); lab(ds.target_p90, `偏多 ${px(ds.target_p90)}`, H - 2); lab(ds.close, `昨收 ${px(ds.close)}`, 10);
    };
    return R;
  }

  // ---------- recommendations ----------
  const REC_MIN_P_UP = 0.5;
  dash.calc('rec_counts', {
    title: '每檔股票被推薦的次數',
    description: '每日推薦紀錄裡，每檔股票出現的天數與最近一次被推薦的日期',
    inputs: ['rec_history'],
    fn: (rec_history) => {
      const m = new Map();
      rec_history.forEach((d) => String(d.tickers || '').split(',').filter(Boolean).forEach((t) => {
        const c = m.get(t) || { ticker: t, count: 0, last: '' };
        c.count += 1; if (String(d.date) > c.last) c.last = String(d.date);
        m.set(t, c);
      }));
      return [...m.values()];
    },
  });
  dash.draw('rec_status', (e) => {
    const d = rows('daily_stats'), h = rows('rec_history');
    if (!d) { e.textContent = '—'; return; }
    const n = d.filter((r) => r.view === '偏多' && r.p_up > REC_MIN_P_UP).length;
    e.textContent = `今天有 ${n} 檔符合，推薦紀錄累計 ${h ? h.length : 0} 個交易日`;
  });
  dash.draw('rec_body', (tb) => {
    const d = rows('daily_stats');
    tb.replaceChildren();
    if (!d) return;
    const cnt = new Map((rows('rec_counts') || []).map((r) => [r.ticker, r.count]));
    d.filter((r) => r.view === '偏多' && r.p_up > REC_MIN_P_UP).sort((a, b) => b.p_up - a.p_up || (cnt.get(b.ticker) || 0) - (cnt.get(a.ticker) || 0)).forEach((r) => {
      const t = r.ticker, hd = find('hold', t), tc = find('touch', t), w = `ticker=${enc(t)}`;
      const tr = el('tr', 'clickable');
      tr.onclick = () => { select(t); toHero(); };
      tr.append(el('td', null, nameOf(t)));
      tr.append(cnt.has(t) ? mark(el('td', 'num', String(cnt.get(t))), 'rec_counts', 'count', w) : el('td', 'num', '0'));
      tr.append(mark(el('td', 'num up', pct(r.p_up)), 'daily_stats', 'p_up', w));
      tr.append(mark(el('td', 'num', px(r.close)), 'daily_stats', 'close', w));
      tr.append(tc ? mark(el('td', 'num', px(tc.buy70_price)), 'touch', 'buy70_price', w) : el('td', 'num', '—'));
      tr.append(hd ? mark(el('td', 'num', `${hd.long_days} 天`), 'hold', 'long_days', w) : el('td', 'num', '—'));
      tr.append(hd ? mark(el('td', 'num ' + dirCls(hd.long_roi_from_buy), spct(hd.long_roi_from_buy)), 'hold', 'long_roi_from_buy', w) : el('td', 'num', '—'));
      tr.append(tc ? mark(el('td', 'num', px(tc.floor_price)), 'touch', 'floor_price', w) : el('td', 'num', '—'));
      const fav = el('td');
      const b = el('button', 'chip', favs().includes(t) ? '★' : '☆'); b.type = 'button';
      b.setAttribute('aria-label', favs().includes(t) ? '從我的最愛移除' : '加入我的最愛');
      b.onclick = (ev) => { ev.stopPropagation(); toggleFav(t); };
      fav.append(b); tr.append(fav);
      tb.append(tr);
    });
  });

  // ---------- 1. tomorrow ----------
  dash.draw('s1_title', (e) => {
    const o = find('open_pred', current());
    e.textContent = o && o.open_date ? `${nameOf(current())}（${o.open_date}）` : nameOf(current());
  });
  dash.draw('s1_kv', (box) => {
    const t = current(), o = find('open_pred', t), tc = find('touch', t), w = `ticker=${enc(t)}`;
    box.replaceChildren();
    if (!o || !tc) { box.append(el('p', 'note', '這檔沒有明日預測')); return; }
    box.append(
      kvCell('90% 信心收盤底價', mark(el('div', 'v', px(tc.floor_price)), 'touch', 'floor_price', w), `這檔過去一年 ${tc.floor_rate_1y != null ? pct(tc.floor_rate_1y) : '—'}`, tc.floor_ok ? 'ok' : 'warn'),
      kvCell('最可能開盤', mark(el('div', 'v ' + dirCls(o.pred_gap), px(o.pred_open)), 'open_pred', 'pred_open', w), spct2(o.pred_gap), dirCls(o.pred_gap)),
      kvCell('建議買點（約 7 成買到）', mark(el('div', 'v', px(tc.buy70_price)), 'touch', 'buy70_price', w), `這檔過去一年 ${tc.buy70_rate_1y != null ? pct(tc.buy70_rate_1y) : '—'}`),
      kvCell('90% 買得到價', mark(el('div', 'v', px(tc.buy_price)), 'touch', 'buy_price', w), `這檔過去一年 ${tc.buy_rate_1y != null ? pct(tc.buy_rate_1y) : '—'}`, tc.buy_ok ? 'ok' : 'warn'),
      kvCell('90% 賣得掉價', mark(el('div', 'v', px(tc.sell_price)), 'touch', 'sell_price', w), `這檔過去一年 ${tc.sell_rate_1y != null ? pct(tc.sell_rate_1y) : '—'}`, tc.sell_ok ? 'ok' : 'warn'),
    );
  });
  dash.draw('conf_body', (tb) => {
    const s = rows('touch_summary');
    if (!s || !s.length) { tb.replaceChildren(); return; }
    const S = s[0], wh = `cal_period=${enc(S.cal_period)}`;
    const row = (name, meaning, k, kw, goal) => {
      const tr = el('tr'), v = S[k], ok = v >= goal;
      tr.append(el('td', null, name), el('td', 'sub', meaning), mark(el('td', 'num ' + (ok ? 'ok' : 'warn'), pct(v)), 'touch_summary', k, wh),
        mark(el('td', 'num', pct(S[kw])), 'touch_summary', kw, wh), el('td', ok ? 'ok' : 'warn', ok ? `達到 ${pct(goal).replace('.0', '')}` : `未達 ${pct(goal).replace('.0', '')}`));
      return tr;
    };
    tb.replaceChildren(
      row('90% 信心收盤底價', '明天收盤不低於它', 'floor_elig', 'floor_worst_year', 0.9),
      row('90% 買得到價', '掛這個價以上的買單會成交', 'buy_elig', 'buy_worst_year', 0.9),
      row('90% 賣得掉價', '掛這個價以下的賣單會成交', 'sell_elig', 'sell_worst_year', 0.9),
      row('建議買點', '掛這個價的買單會成交', 'buy70_elig', 'buy70_worst_year', 0.7),
    );
  });
  dash.draw('op_acc', (tb) => {
    const s = rows('open_summary');
    if (!s || !s.length) { tb.replaceChildren(); return; }
    const S = s[0], wh = 'as_of=' + enc(S.as_of);
    const row = (name, mae, f05, f1, marks) => {
      const tr = el('tr');
      const cell = (v, fmt, markField) => (markField ? mark(el('td', 'num', fmt(v)), 'open_summary', markField, wh) : el('td', 'num', fmt(v)));
      tr.append(el('td', null, name), cell(mae, pct2, marks && marks[0]), cell(f05, pct, marks && marks[1]), cell(f1, pct, marks && marks[2]));
      return tr;
    };
    const noteRow = (text) => { const tr = el('tr'), td = el('td', 'sub', text); td.colSpan = 4; tr.append(td); return tr; };
    const fmtN = d3.format(',');
    // 歷史回測與即時驗證的樣本、期間不同，並列對照但不可直接比較。
    const kids = [
      row('本系統（歷史回測）', S.mae_model, S.in05_model, S.in1_model, ['mae_model', 'in05_model', 'in1_model']),
      row('直接猜開盤 = 昨收（歷史回測）', S.mae_naive, S.in05_naive, S.in1_naive, ['mae_naive', 'in05_naive', 'in1_naive']),
      noteRow(`歷史回測：${fmtN(S.eval_days)} 個交易日、${fmtN(S.eval_obs)} 筆；回測期間未載明。`),
    ];
    // 即時驗證：與 Section 6 校正建議同一樣本（自選檔），跳空超過 10.5% 的不算。
    const ev = rows('open_eval'), vc = rows('validation_config');
    if (ev && ev.length) {
      // validation_config.json 是單一物件而非列陣列，兩種形狀都接受。
      const favCodes = (((Array.isArray(vc) ? vc[0] : vc) || {}).favorite_codes || []).map((c) => String(c).trim()).filter(Boolean);
      const favSet = new Set(favCodes);
      const scoped = favSet.size ? ev.filter((r) => favSet.has(String(r.ticker || '').split('.')[0])) : ev;
      const v = scoped.filter((r) => !r.outlier);
      if (v.length) {
        const mean = (f) => v.reduce((a, r) => a + f(r), 0) / v.length;
        const days = new Set(v.map((r) => r.date)).size;
        const tag = `即時驗證・最近 ${days} 天 ${v.length} 筆${favSet.size ? '（自選）' : ''}`;
        kids.push(
          row(`本系統（${tag}）`, mean((r) => r.abs_err), mean((r) => (r.abs_err <= 0.005 ? 1 : 0)), mean((r) => (r.abs_err <= 0.01 ? 1 : 0)), null),
          row(`直接猜開盤 = 昨收（${tag}）`, mean((r) => r.naive_abs), mean((r) => (r.naive_abs <= 0.005 ? 1 : 0)), mean((r) => (r.naive_abs <= 0.01 ? 1 : 0)), null),
        );
      }
    }
    tb.replaceChildren(...kids);
  });

  // ---------- 3. buy point & holding ----------
  dash.draw('s3_title', (e) => { e.textContent = nameOf(current()); });
  dash.draw('buy_card', (box) => {
    const t = current(), hd = find('hold', t), tc = find('touch', t), w = `ticker=${enc(t)}`;
    box.replaceChildren();
    if (!hd) { const f = find('forecast', t); box.append(el('p', 'note', `不在預測範圍：${(f && f.reasons) || '資料不足'}`)); return; }
    const kv = el('div', 'kv');
    kv.append(
      kvCell('建議買點', mark(el('div', 'v', px(hd.buy_point)), 'hold', 'buy_point', w), `比昨收 ${spct(hd.buy_discount)}，這檔過去一年約 ${hd.buy_point_fill_1y != null ? pct(hd.buy_point_fill_1y) : '—'} 的日子買得到`),
      kvCell('昨收', mark(el('div', 'v', px(hd.close)), 'hold', 'close', w)),
    );
    if (tc) kv.append(kvCell('想確定買到', mark(el('div', 'v', px(tc.buy_price)), 'touch', 'buy_price', w), '掛這個價以上，約 9 成買得到'));
    box.append(kv);
  });
  dash.draw('hold_body', (tb) => {
    const t = current(), hd = find('hold', t), w = `ticker=${enc(t)}`;
    tb.replaceChildren();
    if (!hd) return;
    ['short', 'mid', 'long'].forEach((k) => {
      const tr = el('tr');
      tr.append(el('td', null, TIER[k]),
        mark(el('td', 'num', `${hd[k + '_days']} 個交易日`), 'hold', k + '_days', w),
        mark(el('td', 'num ' + dirCls(hd[k + '_roi_from_buy']), spct(hd[k + '_roi_from_buy'])), 'hold', k + '_roi_from_buy', w),
        mark(el('td', 'num ' + (hd[k + '_p_profit'] >= 0.5 ? 'up' : 'dn'), pct(hd[k + '_p_profit'])), 'hold', k + '_p_profit', w),
        mark(el('td', 'num', px(hd[k + '_target'])), 'hold', k + '_target', w));
      tb.append(tr);
    });
  });
  function band(host, r) {
    const W = Math.max(260, host.clientWidth), H = 100, m = { l: 12, r: 12 };
    const lo = Math.min(r.p10, r.close) * 0.97, hi = Math.max(r.p90, r.close) * 1.03;
    const x = d3.scaleLinear().domain([lo, hi]).range([m.l, W - m.r]);
    const svg = d3.select(host).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H)
      .attr('role', 'img').attr('aria-label', `下個月價格範圍 ${px(r.p10)} 到 ${px(r.p90)}，目標 ${px(r.p50)}，現價 ${px(r.close)}`);
    const yb = 50;
    svg.append('rect').attr('x', x(r.p10)).attr('width', Math.max(1, x(r.p90) - x(r.p10))).attr('y', yb - 10).attr('height', 20).attr('rx', 5).style('fill', 'var(--cds-chart-muted)');
    svg.append('line').attr('x1', x(r.close)).attr('x2', x(r.close)).attr('y1', yb - 16).attr('y2', yb + 16).style('stroke', 'var(--color-fg)').attr('stroke-width', 2).style('stroke-dasharray', '3 3');
    svg.append('line').attr('x1', x(r.p50)).attr('x2', x(r.p50)).attr('y1', yb - 16).attr('y2', yb + 16).style('stroke', 'var(--amber)').attr('stroke-width', 3);
    const tick = (v, label, y) => { const a = x(v) < m.l + 50 ? 'start' : x(v) > W - m.r - 50 ? 'end' : 'middle'; svg.append('text').attr('x', x(v)).attr('y', y).attr('text-anchor', a).text(label); };
    tick(r.p10, `偏空 ${px(r.p10)}`, yb + 34); tick(r.p90, `偏多 ${px(r.p90)}`, yb + 34); tick(r.p50, `目標 ${px(r.p50)}`, yb - 22);
  }
  dash.draw('mo_card', (box) => {
    const t = current(), ds = find('daily_stats', t), w = `ticker=${enc(t)}`;
    box.replaceChildren();
    if (!ds) return;
    box.append(el('h3', null, '下個月價格範圍'));
    const kv = el('div', 'kv');
    kv.append(
      kvCell('下月目標價', mark(el('div', 'v ' + dirCls(ds.target_p50 / ds.close - 1), px(ds.target_p50)), 'daily_stats', 'target_p50', w)),
      kvCell('偏空情境', mark(el('div', 'v dn', px(ds.target_p10)), 'daily_stats', 'target_p10', w)),
      kvCell('偏多情境', mark(el('div', 'v up', px(ds.target_p90)), 'daily_stats', 'target_p90', w)),
      kvCell('勝過加權指數機率', mark(el('div', 'v', pct(ds.p_beat_twii)), 'daily_stats', 'p_beat_twii', w)),
    );
    box.append(kv);
    const bh = el('div', 'lk-band'); box.append(bh);
    band(bh, { close: ds.close, p10: ds.target_p10, p50: ds.target_p50, p90: ds.target_p90 });
  });

  // ---------- 2. daily path ----------
  const parse = d3.utcParse('%Y-%m-%d'), md = d3.utcFormat('%m/%d');
  dash.draw('dp_title', (e) => { e.textContent = nameOf(current()); });
  function card(label, text, src, field, where, note, cls) {
    const b = el('div', 'card'), v = el('div', 'kpi-value ' + (cls || '')), s = el('span', null, text);
    if (src) mark(s, src, field, where);
    v.append(s); b.append(el('div', 'kpi-label', label), v);
    if (note) b.append(el('div', 'kpi-note', note));
    return b;
  }
  dash.draw('dp_kpis', (box) => {
    const t = current(), all = rows('daily_path'), path = all ? all.filter((r) => r.ticker === t) : null, st = find('daily_stats', t);
    box.classList.toggle('dash-skeleton', dash.data('daily_path').status === 'loading');
    box.replaceChildren();
    if (!path || !path.length) { box.append(el('p', 'note', '這檔沒有足夠的價格資料')); return; }
    const h1 = path.find((r) => +r.h === 1), h21 = path.find((r) => +r.h === 21), w = (h) => `ticker=${enc(t)}&h=${h}`;
    box.append(
      card('明天收盤落在 ±1% 內的機率', pct(num(h1.p_in1)), 'daily_path', 'p_in1', w(1)),
      card('一個月後落在 ±1% 內', pct(num(h21.p_in1)), 'daily_path', 'p_in1', w(21)),
      card('一個月後 80% 範圍', `±${pct(num(h21.band80_pct))}`, 'daily_path', 'band80_pct', w(21), `${px(num(h21.p10))} – ${px(num(h21.p90))}`),
    );
    if (st && st.track_cov80_1d != null) {
      const ok = st.track_cov80_1d >= 0.75;
      box.append(card('近 60 日隔日落在範圍內', pct(st.track_cov80_1d), 'daily_stats', 'track_cov80_1d', `ticker=${enc(t)}`, ok ? '範圍合理' : '近期波動偏大', ok ? 'ok' : 'bad'));
    }
  });
  dash.draw('dp_chart', {
    mount(box) { box.replaceChildren(); return { drawn: false }; },
    update(box, st) {
      const t = current(), pd_ = dash.data('daily_path'), hd = dash.data('daily_hist');
      box.classList.toggle('dash-skeleton', pd_.status === 'loading' || hd.status === 'loading');
      box.replaceChildren();
      if (pd_.status === 'error' || hd.status === 'error') { box.append(el('p', 'err', '資料載入失敗')); return; }
      if (pd_.status !== 'ok' || hd.status !== 'ok') return;
      const path = pd_.data.filter((r) => r.ticker === t).map((r) => ({ t: parse(r.date), h: +r.h, p10: num(r.p10), p50: num(r.p50), p90: num(r.p90), p1: num(r.p_in1) }));
      const hist = hd.data.filter((r) => r.ticker === t).map((r) => ({ t: parse(r.date), v: num(r.close) }));
      if (!path.length || !hist.length) return;
      const tc = find('touch', t);
      const last = hist[hist.length - 1], fan = [{ t: last.t, p10: last.v, p50: last.v, p90: last.v }, ...path];
      const W = Math.max(280, box.clientWidth), H = 320;
      const y = d3.scaleLinear().domain(d3.extent([...hist.map((d) => d.v), ...path.flatMap((d) => [d.p10, d.p90])].filter(Number.isFinite))).nice();
      const svg = d3.select(box).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img')
        .attr('aria-label', `最近 ${hist.length} 個交易日收盤，以及未來 21 個交易日的 80% 範圍與中位數路徑`);
      const probe = svg.append('text').text(px(y.domain()[1])); const wl = probe.node().getComputedTextLength() || 44; probe.remove();
      const m = { l: wl + 12, r: 14, t: 12, b: 26 };
      const x = d3.scaleUtc().domain([hist[0].t, path[path.length - 1].t]).range([m.l, W - m.r]);
      y.range([H - m.b, m.t]);
      svg.append('g').selectAll('line').data(y.ticks(5)).join('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y).attr('y2', y).style('stroke', 'var(--cds-chart-grid)');
      svg.append('g').selectAll('text').data(y.ticks(5)).join('text').attr('x', m.l - 6).attr('y', y).attr('dy', '0.32em').attr('text-anchor', 'end').text(px);
      svg.append('g').selectAll('text').data(x.ticks(Math.max(2, Math.floor((W - m.l) / 80)))).join('text').attr('x', x).attr('y', H - 6).attr('text-anchor', 'middle').text(md);
      svg.append('line').attr('x1', x(last.t)).attr('x2', x(last.t)).attr('y1', m.t).attr('y2', H - m.b).style('stroke', 'var(--cds-chart-axis)').style('stroke-dasharray', '2 3');
      const area = svg.append('path').datum(fan).attr('d', d3.area().x((d) => x(d.t)).y0((d) => y(d.p10)).y1((d) => y(d.p90))).style('fill', 'var(--cds-chart-muted)').style('opacity', 0.7);
      const med = svg.append('path').datum(fan).attr('d', d3.line().x((d) => x(d.t)).y((d) => y(d.p50))).attr('fill', 'none').attr('stroke-width', 2.2).style('stroke', 'var(--amber)');
      svg.append('path').datum(hist).attr('d', d3.line().x((d) => x(d.t)).y((d) => y(d.v))).attr('fill', 'none').attr('stroke-width', 2.4).style('stroke', 'var(--color-fg)');
      if (motionOK && !st.drawn) {
        const clip = svg.append('clipPath').attr('id', 'fa-dp-clip').append('rect').attr('x', x(last.t)).attr('y', 0).attr('width', 0).attr('height', H);
        area.attr('clip-path', 'url(#fa-dp-clip)'); med.attr('clip-path', 'url(#fa-dp-clip)');
        clip.transition().duration(1100).ease(d3.easeCubicOut).attr('width', W);
      }
      st.drawn = true;
      const tip = el('div', 'tip'); tip.hidden = true; box.append(tip);
      const rule = svg.append('line').attr('y1', m.t).attr('y2', H - m.b).style('stroke', 'var(--cds-chart-axis)').style('display', 'none');
      const dot = svg.append('circle').attr('r', 4.5).style('fill', 'var(--amber)').style('stroke', 'var(--color-panel)').attr('stroke-width', 2).style('display', 'none');
      const pts = [...hist.map((d) => ({ t: d.t, kind: 'h', d })), ...path.map((d) => ({ t: d.t, kind: 'f', d }))];
      const bis = d3.bisector((p) => p.t).center;
      let pinned = null;
      const syncRow = (p) => {
        const key = p && p.kind === 'f' ? `${enc(t)},${p.d.h}` : null;
        document.querySelectorAll('[data-draw="dp_table"] tr').forEach((tr) => tr.classList.toggle('t-hit', Boolean(key && tr.dataset.key === key)));
      };
      const renderPoint = (p, isPinned) => {
        if (!p) { tip.hidden = true; tip.classList.remove('is-pinned'); rule.style('display', 'none'); dot.style('display', 'none'); syncRow(null); return; }
        const py = p.kind === 'h' ? y(p.d.v) : y(p.d.p50);
        rule.style('display', null).attr('x1', x(p.t)).attr('x2', x(p.t));
        dot.style('display', null).attr('cx', x(p.t)).attr('cy', py).style('fill', p.kind === 'h' ? 'var(--color-fg)' : 'var(--amber)');
        tip.replaceChildren();
        const add = (txt, bold) => { const d = el('div', null, txt); if (bold) d.style.fontWeight = '700'; tip.append(d); };
        add(d3.utcFormat('%Y-%m-%d')(p.t), true);
        if (p.kind === 'h') add(`實際收盤 ${px(p.d.v)}`);
        else {
          add(`第 ${p.d.h} 個交易日`); add(`中位數 ${px(p.d.p50)}`); add(`80% 範圍 ${px(p.d.p10)} – ${px(p.d.p90)}`);
          if (p.d.h === 1 && tc) add(`90% 信心：收盤不低於 ${px(tc.floor_price)}`);
        }
        if (isPinned) tip.append(el('div', 'tip-pin', '已點選鎖定（再點一下取消）'));
        tip.classList.toggle('is-pinned', Boolean(isPinned));
        tip.hidden = false;
        const left = x(p.t) / W * box.clientWidth, tw = tip.offsetWidth;
        tip.style.left = `${Math.min(Math.max(0, left + 12), Math.max(0, box.clientWidth - tw))}px`; tip.style.top = '8px';
        syncRow(p);
      };
      const pickAt = (ev) => {
        const [mx] = d3.pointer(ev, svg.node());
        return pts[bis(pts, x.invert(mx))] || null;
      };
      svg.append('rect').attr('class', 'chart-hit').attr('x', m.l).attr('y', m.t).attr('width', W - m.l - m.r).attr('height', H - m.t - m.b).attr('fill', 'transparent')
        .on('pointermove', (ev) => {
          if (ev.pointerType === 'touch') return;
          if (pinned) return;
          renderPoint(pickAt(ev), false);
        })
        .on('click', (ev) => {
          const p = pickAt(ev);
          if (!p) return;
          if (pinned && pinned.t.getTime() === p.t.getTime()) { pinned = null; renderPoint(null, false); }
          else { pinned = p; renderPoint(p, true); }
        })
        .on('pointerleave', () => { if (!pinned) renderPoint(null, false); });
    },
  });
  dash.draw('dp_table', (tb) => {
    const t = current(), d = rows('daily_path');
    if (!d) { tb.replaceChildren(); return; }
    tb.replaceChildren(...d.filter((r) => r.ticker === t).map((r) => {
      const tr = el('tr'); tr.dataset.key = `${enc(t)},${r.h}`;
      [r.h, r.date, px(num(r.p10)), px(num(r.p50)), px(num(r.p90)), `±${pct(num(r.band80_pct))}`, pct(num(r.p_in1))].forEach((v) => tr.append(el('td', 'num', String(v))));
      return tr;
    }));
  });

  // ---------- 4. attribution ----------
  const PARTS = [['share_market', '台股大盤'], ['share_global', '全球股市'], ['share_macro', '總經'], ['share_industry', '產業'], ['share_specific', '公司自身']];
  const PCOL = ['#f5a524', '#6aa9ff', '#b98cff', '#2fd1c5', '#3d5a80'];
  dash.calc('attribution_avg', {
    title: '全體股票平均的價格變動來源',
    description: '每個來源占比在所有股票上的平均',
    inputs: ['attribution'],
    fn: (attribution) => {
      const keys = ['share_market', 'share_global', 'share_macro', 'share_industry', 'share_specific'];
      const row = { group: 'all' };
      keys.forEach((k) => { const v = attribution.map((r) => r[k]).filter((x) => x != null); row[k] = v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; });
      return [row];
    },
  });
  dash.draw('at_title', (e) => { e.textContent = nameOf(current()); });
  dash.draw('at_chart', (box) => {
    const d = dash.data('attribution'), avg = dash.data('attribution_avg');
    box.classList.toggle('dash-skeleton', d.status === 'loading');
    box.replaceChildren();
    if (d.status === 'error') { box.append(el('p', 'err', '資料載入失敗')); return; }
    if (d.status !== 'ok') return;
    const me = d.data.find((x) => x.ticker === current()), bars = [];
    if (me) bars.push({ label: '這檔', row: me });
    if (avg.status === 'ok' && avg.data.length) bars.push({ label: '全體平均', row: avg.data[0] });
    if (!bars.length) return;
    const W = Math.max(280, box.clientWidth), bh = 30, gap = 18, lw = 72, top = 6, H = top + bars.length * (bh + gap) + 26;
    const x = d3.scaleLinear().domain([0, 1]).range([lw, W - 8]);
    const svg = d3.select(box).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img')
      .attr('aria-label', '價格變動來源占比：' + bars.map((b) => b.label + ' ' + PARTS.map(([k, n]) => `${n} ${pct(b.row[k] || 0)}`).join('、')).join('；'));
    const tip = el('div', 'tip'); tip.hidden = true; box.append(tip);
    const avgRow = avg.status === 'ok' && avg.data.length ? avg.data[0] : null;
    let pinnedIdx = null;
    const segs = [];
    const showFactor = (j, cx, isPinned) => {
      if (j == null) {
        tip.hidden = true; tip.classList.remove('is-pinned');
        segs.forEach((s) => s.style('opacity', 1).style('stroke', 'none'));
        return;
      }
      const [k, name] = PARTS[j];
      segs.forEach((s) => {
        const on = Number(s.attr('data-idx')) === j;
        s.style('opacity', on ? 1 : 0.35).style('stroke', on ? '#fff' : 'none').attr('stroke-width', on ? 1.5 : 0);
      });
      tip.replaceChildren();
      const hd = el('div', null, name); hd.style.fontWeight = '700'; tip.append(hd);
      if (me) tip.append(el('div', null, `這檔：${pct(me[k] || 0)}`));
      if (avgRow) tip.append(el('div', null, `全體平均：${pct(avgRow[k] || 0)}`));
      if (isPinned) tip.append(el('div', 'tip-pin', '已點選鎖定（再點一下取消）'));
      tip.classList.toggle('is-pinned', Boolean(isPinned));
      tip.hidden = false;
      const left = (cx / W) * box.clientWidth;
      tip.style.left = `${Math.min(Math.max(0, left - tip.offsetWidth / 2), Math.max(0, box.clientWidth - tip.offsetWidth))}px`;
      tip.style.top = '0px';
    };
    bars.forEach((b, i) => {
      const yy = top + i * (bh + gap);
      svg.append('text').attr('x', 0).attr('y', yy + bh / 2).attr('dy', '0.32em').text(b.label);
      let acc = 0;
      PARTS.forEach(([k, name], j) => {
        const v = b.row[k] || 0;
        const sx = x(acc), sw = Math.max(0, x(acc + v) - sx), midX = sx + sw / 2;
        const rect = svg.append('rect').attr('class', 'chart-seg').attr('data-idx', j).attr('x', sx).attr('y', yy).attr('width', sw).attr('height', bh).style('fill', PCOL[j])
          .on('pointerenter', (ev) => { if (ev.pointerType !== 'touch' && pinnedIdx == null) showFactor(j, midX, false); })
          .on('pointerleave', () => { if (pinnedIdx == null) showFactor(null, 0, false); })
          .on('click', () => {
            if (pinnedIdx === j) { pinnedIdx = null; showFactor(null, 0, false); }
            else { pinnedIdx = j; showFactor(j, midX, true); }
          });
        segs.push(rect);
        if (sw > 40) svg.append('text').attr('x', sx + 5).attr('y', yy + bh / 2).attr('dy', '0.32em').style('fill', '#0a0e14').style('font-weight', '700').style('pointer-events', 'none').text(pct(v));
        acc += v;
      });
    });
    const lg = svg.append('g').attr('transform', `translate(${lw},${H - 8})`);
    let ox = 0;
    PARTS.forEach(([, n], j) => {
      const gItem = lg.append('g').attr('class', 'chart-seg').attr('transform', `translate(${ox},0)`);
      gItem.append('rect').attr('x', 0).attr('y', -10).attr('width', 11).attr('height', 11).style('fill', PCOL[j]);
      const tt = gItem.append('text').attr('x', 15).attr('y', 0).text(n);
      const itemW = 15 + (tt.node().getComputedTextLength() || 44);
      const midX = lw + ox + itemW / 2;
      gItem.on('pointerenter', (ev) => { if (ev.pointerType !== 'touch' && pinnedIdx == null) showFactor(j, midX, false); })
        .on('pointerleave', () => { if (pinnedIdx == null) showFactor(null, 0, false); })
        .on('click', () => {
          if (pinnedIdx === j) { pinnedIdx = null; showFactor(null, 0, false); }
          else { pinnedIdx = j; showFactor(j, midX, true); }
        });
      ox += itemW + 14;
    });
  });
  dash.draw('at_note', (e) => {
    const d = rows('attribution'), a = rows('attribution_avg');
    if (!d) { e.textContent = '—'; return; }
    const me = d.find((x) => x.ticker === current()), A = a && a.length ? a[0] : null;
    e.textContent = me ? `這檔有 ${pct(me.share_specific)} 的每日變動來自公司自己的消息，全體平均 ${A ? pct(A.share_specific) : '—'}` : '這檔上市不到半年或資料不足';
  });

  // ---------- watchlist ----------
  dash.draw('watch_body', (tb) => {
    const list = favs();
    tb.replaceChildren();
    if (!list.length) { const tr = el('tr'), td = el('td', 'sub', '還沒有最愛，查詢一檔股票後按 ☆ 加入'); td.colSpan = 10; tr.append(td); tb.append(tr); return; }
    list.forEach((t) => {
      const q = quoteOf(t), o = find('open_pred', t), ds = find('daily_stats', t), tc = find('touch', t), hd = find('hold', t), w = `ticker=${enc(t)}`;
      const tr = el('tr', 'clickable');
      tr.onclick = () => { select(t); toHero(); };
      const cell = (ok, txt, cls, src, field) => ok ? mark(el('td', 'num ' + (cls || ''), txt), src, field, w) : el('td', 'num', '—');
      const qCell = () => {
        if (q && q.price != null) {
          const txt = q.change_pct != null ? `${px(q.price)} (${spct(q.change_pct)})` : px(q.price);
          return mark(el('td', 'num ' + (q.change_pct != null ? dirCls(q.change_pct) : ''), txt), 'quotes', 'price', w);
        }
        if (q && (q.bid != null || q.ask != null)) return el('td', 'num', `${px(q.bid)}/${px(q.ask)}`);
        return el('td', 'num', '—');
      };
      tr.append(el('td', null, nameOf(t)),
        qCell(),
        cell(o, o && px(o.last_close), '', 'open_pred', 'last_close'),
        cell(o, o && px(o.pred_open), o && dirCls(o.pred_gap), 'open_pred', 'pred_open'),
        cell(tc, tc && px(tc.floor_price), '', 'touch', 'floor_price'),
        cell(tc, tc && px(tc.buy70_price), '', 'touch', 'buy70_price'),
        ds ? mark(el('td', ds.view === '偏多' ? 'up' : ds.view === '偏空' ? 'dn' : 'flat', ds.view), 'daily_stats', 'view', w) : el('td', null, '—'),
        cell(ds, ds && pct(ds.p_up), '', 'daily_stats', 'p_up'),
        cell(hd, hd && spct(hd.long_roi_from_buy), hd && dirCls(hd.long_roi_from_buy), 'hold', 'long_roi_from_buy'));
      const td = el('td'), rm = el('button', 'chip', '移除'); rm.type = 'button';
      rm.onclick = (ev) => { ev.stopPropagation(); toggleFav(t); };
      td.append(rm); tr.append(td);
      tb.append(tr);
    });
  });
})();
