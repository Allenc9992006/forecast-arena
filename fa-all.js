(() => {
  const pct0 = d3.format('.0%'), pct1 = d3.format('.1%'), spct1 = d3.format('+.1%'), f1 = d3.format('.1f');
  const px = (v) => (v == null || !isFinite(v) ? '—' : (v >= 1000 ? d3.format(',.0f') : v >= 100 ? d3.format(',.1f') : d3.format(',.2f'))(v));
  const rows = (id) => { const d = dash.data(id); return d.status === 'ok' ? d.data : null; };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const mark = (e, src, field, where) => { e.setAttribute('data-source', src); e.setAttribute('data-field', field); if (where) e.setAttribute('data-where', where); return e; };
  const enc = encodeURIComponent;
  const motionOK = window.matchMedia('(prefers-reduced-motion: no-preference)').matches;
  const favs = () => (rows('favorites') || []).map((r) => r.ticker || r.id).filter(Boolean);
  const current = () => window.faTicker || favs()[0] || '2330.TW';
  const nameOf = (t) => { const f = (rows('forecast') || []).find((x) => x.ticker === t); return f ? `${f.code} ${f.name || ''}` : t; };
  const C = { up: '#ff4d4f', dn: '#26c281', flat: '#8b9bb0', amber: '#f5a524', blue: '#6aa9ff', violet: '#b98cff', teal: '#2fd1c5', navy: '#3d5a80', fg: '#e6edf3' };
  const PANEL = ['st_title', 'st_fin', 'st_fin_note', 'st_drv', 'st_trend', 'st_trend_kv', 'st_mom', 'st_vol', 'st_level'];

  // ---------- open / close ----------
  const setOpen = (open) => {
    document.querySelectorAll('#all-panel').forEach((p) => { p.classList.toggle('is-open', open); p.setAttribute('aria-hidden', String(!open)); });
    document.querySelectorAll('#all-backdrop').forEach((b) => b.classList.toggle('is-open', open));
    document.querySelectorAll('#all-fab').forEach((b) => b.setAttribute('aria-expanded', String(open)));
    if (open) {
      PANEL.forEach((n) => dash.draw(n));
      document.querySelectorAll('#all-close').forEach((b) => b.focus());
    }
  };
  document.querySelectorAll('#all-fab').forEach((b) => b.addEventListener('click', () => setOpen(!b.matches('[aria-expanded="true"]'))));
  document.querySelectorAll('#all-close, #all-backdrop').forEach((b) => b.addEventListener('click', () => { setOpen(false); document.querySelectorAll('#all-fab').forEach((f) => f.focus()); }));
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && document.querySelector('#all-panel.is-open')) setOpen(false); });

  // ---------- technical indicators for every stock ----------
  dash.calc('tech_ind', {
    title: '每檔股票的技術指標',
    description: '用最近 20 個交易日收盤價算出 5、10、20 日均線、RSI(14)、5 日與 20 日漲跌、20 日高低點、布林通道位置與年化波動率',
    inputs: ['daily_hist'],
    fn: (daily_hist) => {
      const by = d3.group(daily_hist.filter((r) => +r.close > 0), (r) => r.ticker);
      const out = [];
      by.forEach((rs, ticker) => {
        const c = rs.slice().sort((a, b) => (a.date < b.date ? -1 : 1)).map((r) => +r.close);
        const n = c.length;
        if (n < 6) return;
        const last = c[n - 1];
        const ma = (k) => (n >= k ? d3.mean(c.slice(n - k)) : null);
        const ch = c.slice(1).map((v, i) => v - c[i]);
        const w = ch.slice(-14), gain = d3.sum(w, (d) => Math.max(0, d)), loss = d3.sum(w, (d) => Math.max(0, -d));
        const rsi14 = w.length >= 14 ? (gain + loss > 0 ? (100 * gain) / (gain + loss) : 50) : null;
        const lr = c.slice(1).map((v, i) => Math.log(v / c[i]));
        const win = c.slice(-20), m20 = d3.mean(win), sd20 = d3.deviation(win) || 0;
        const upper = m20 + 2 * sd20, lower = m20 - 2 * sd20;
        out.push({
          ticker, close: last, days: n,
          ma5: ma(5), ma10: ma(10), ma20: ma(20),
          ret5: n > 5 ? last / c[n - 6] - 1 : null, ret20: last / c[0] - 1,
          rsi14, hi20: d3.max(win), lo20: d3.min(win),
          bb_upper: upper, bb_lower: lower, pct_b: upper > lower ? (last - lower) / (upper - lower) : 0.5,
          vol_ann: lr.length > 2 ? d3.deviation(lr) * Math.sqrt(252) : null,
        });
      });
      return out;
    },
  });

  const ind = (t) => (rows('tech_ind') || []).find((r) => r.ticker === t);
  const W_ = (t) => `ticker=${enc(t)}`;
  const kv = (label, node, note, cls) => { const d = el('div', 'st-kv'); d.append(el('div', 'lbl', label), node); if (note) d.append(el('div', 'kpi-note ' + (cls || ''), note)); return d; };
  const val = (txt, src, field, t, cls) => mark(el('div', 'v num ' + (cls || ''), txt), src, field, W_(t));
  const empty = (box, msg) => { box.append(el('p', 'note', msg)); };

  dash.draw('st_title', (e) => { e.textContent = nameOf(current()); });

  // ---------- A1 financial metrics ----------
  const financial = (t) => {
    const d = dash.data('financials');
    if (d.status !== 'ok' || !d.data || !Array.isArray(d.data.rows)) return null;
    return d.data.rows.find((x) => x.code === String(t).split('.')[0]) || null;
  };
  const n1 = (v) => v == null || !isFinite(+v) ? '—' : d3.format(',.1f')(+v);
  const pct = (v) => v == null || !isFinite(+v) ? '—' : d3.format('+.1f')(+v) + '%';
  const pctPlain = (v) => v == null || !isFinite(+v) ? '—' : d3.format('.1f')(+v) + '%';
  dash.draw('st_fin', (box) => {
    box.replaceChildren();
    const d = dash.data('financials');
    if (d.status === 'loading') return;
    const t = current(), r = financial(t);
    if (!r) { empty(box, '目前只有上市公司財報資料，這檔股票尚未提供快照'); return; }
    box.append(
      kv('最新季度 EPS', mark(el('div', 'v num', n1(r.eps)), 'financials', 'eps', W_(t)), r.eps_period ? `資料期 ${r.eps_period}` : ''),
      kv('月營收年增', mark(el('div', 'v num ' + ((r.revenue_yoy_pct || 0) >= 0 ? 'up' : 'dn'), pct(r.revenue_yoy_pct)), 'financials', 'revenue_yoy_pct', W_(t)), r.revenue_month ? `資料月 ${r.revenue_month}` : ''),
      kv('最新季度毛利率', mark(el('div', 'v num', pctPlain((r.gross_margin || 0) * 100)), 'financials', 'gross_margin', W_(t)), r.gross_margin_period ? `資料期 ${r.gross_margin_period}` : ''),
      kv('營業利益率', mark(el('div', 'v num', pctPlain((r.operating_margin || 0) * 100)), 'financials', 'operating_margin', W_(t)), r.gross_margin_period ? `同一季別 ${r.gross_margin_period}` : ''),
      kv('稅後淨利率', mark(el('div', 'v num', pctPlain((r.net_margin || 0) * 100)), 'financials', 'net_margin', W_(t)), r.gross_margin_period ? `同一季別 ${r.gross_margin_period}` : ''),
      kv('季度 ROE', mark(el('div', 'v num', pctPlain((r.roe_quarterly || 0) * 100)), 'financials', 'roe_quarterly', W_(t)), r.balance_period ? `單季簡化值 ${r.balance_period}` : ''),
      kv('負債比', mark(el('div', 'v num', pctPlain((r.debt_ratio || 0) * 100)), 'financials', 'debt_ratio', W_(t)), r.balance_period ? `資產負債表 ${r.balance_period}` : ''),
      kv('流動比', mark(el('div', 'v num', r.current_ratio == null ? '—' : d3.format('.2f')(r.current_ratio) + 'x'), 'financials', 'current_ratio', W_(t)), r.balance_period ? `資產負債表 ${r.balance_period}` : ''),
      kv('本益比', mark(el('div', 'v num', n1(r.pe)), 'financials', 'pe', W_(t)), '依最新交易日資料'),
      kv('現金殖利率', mark(el('div', 'v num', pctPlain(r.dividend_yield_pct)), 'financials', 'dividend_yield_pct', W_(t)), '依最新交易日資料'),
    );
    const bars = el('div', 'st-fin-bars');
    [['毛利率', 'gross_margin', r.gross_margin, C.amber], ['營業利益率', 'operating_margin', r.operating_margin, C.blue], ['稅後淨利率', 'net_margin', r.net_margin, C.teal], ['負債比', 'debt_ratio', r.debt_ratio, C.violet]].forEach(([label, field, value, color]) => {
      const row = el('div', 'st-fin-bar'), track = el('div', 'st-fin-track'), fill = el('div', 'st-fin-fill');
      fill.style.background = color; fill.style.width = `${Math.max(0, Math.min(100, (+value || 0) * 100))}%`;
      row.append(el('span', 'lbl', label), track, mark(el('span', 'num', pctPlain((value || 0) * 100)), 'financials', field, W_(t)));
      track.append(fill); bars.append(row);
    });
    box.append(bars);
  });
  dash.draw('st_fin_note', (box) => {
    box.replaceChildren();
    const d = dash.data('financials');
    if (d.status === 'error') { box.textContent = '財報快照載入失敗，請稍後再試'; return; }
    if (d.status !== 'ok') return;
    const r = financial(current());
    box.textContent = r ? `來源：${r.source}；由 GitHub Actions 每日更新` : '來源：目前僅更新上市公司資料；上櫃資料待加入櫃買中心端點';
  });

  // ---------- A2 drivers ----------
  const PARTS = [['share_market', '台股大盤', C.amber], ['share_global', '全球股市', C.blue], ['share_macro', '總經', C.violet], ['share_industry', '產業', C.teal], ['share_specific', '公司自身', C.navy]];
  dash.draw('st_drv', (box) => {
    box.replaceChildren();
    const d = dash.data('attribution');
    if (d.status !== 'ok') { if (d.status === 'error') box.append(el('p', 'err', '資料載入失敗')); return; }
    const t = current(), r = d.data.find((x) => x.ticker === t);
    if (!r) { empty(box, '這檔上市不到半年或資料不足'); return; }
    const list = el('div', 'all-hbars');
    PARTS.forEach(([k, name, col]) => {
      const v = r[k] || 0, row = el('div', 'all-hrow'), track = el('div', 'all-htrack'), fill = el('div', 'all-hfill');
      fill.style.background = col; fill.style.width = motionOK ? '0%' : `${v * 100}%`;
      track.append(fill);
      row.append(el('span', 'all-hlabel', name), track, mark(el('span', 'num', pct1(v)), 'attribution', k, W_(t)));
      list.append(row);
      if (motionOK) requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.width = `${v * 100}%`; }));
    });
    box.append(list);
  });

  // ---------- B1 trend ----------
  dash.draw('st_trend', (box) => {
    box.replaceChildren();
    const d = dash.data('daily_hist');
    if (d.status !== 'ok') { if (d.status === 'error') box.append(el('p', 'err', '資料載入失敗')); return; }
    const t = current();
    const h = d.data.filter((r) => r.ticker === t && +r.close > 0).map((r) => ({ date: r.date, v: +r.close })).sort((a, b) => (a.date < b.date ? -1 : 1));
    if (h.length < 6) { empty(box, '這檔近期價格資料不足'); return; }
    const roll = (k) => h.map((p, i) => (i + 1 >= k ? { date: p.date, v: d3.mean(h.slice(i + 1 - k, i + 1), (q) => q.v) } : null)).filter(Boolean);
    const ma5 = roll(5), ma10 = roll(10);
    const W = Math.max(260, box.clientWidth), H = 210;
    const y = d3.scaleLinear().domain(d3.extent([...h, ...ma5, ...ma10], (p) => p.v)).nice();
    const svg = d3.select(box).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img').attr('aria-label', `${nameOf(t)} 最近 ${h.length} 個交易日收盤與 5 日、10 日均線`);
    const probe = svg.append('text').text(px(y.domain()[1])); const wl = probe.node().getComputedTextLength() || 40; probe.remove();
    const m = { l: wl + 10, r: 10, t: 10, b: 22 };
    const x = d3.scalePoint().domain(h.map((p) => p.date)).range([m.l, W - m.r]);
    y.range([H - m.b, m.t]);
    svg.append('g').selectAll('line').data(y.ticks(4)).join('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y).attr('y2', y).style('stroke', 'var(--cds-chart-grid)');
    svg.append('g').selectAll('text').data(y.ticks(4)).join('text').attr('x', m.l - 6).attr('y', y).attr('dy', '0.32em').attr('text-anchor', 'end').text(px);
    const every = Math.max(1, Math.ceil(h.length / Math.max(2, Math.floor((W - m.l) / 60))));
    svg.append('g').selectAll('text').data(h.filter((_, i) => i % every === 0)).join('text').attr('x', (p) => x(p.date)).attr('y', H - 5).attr('text-anchor', 'middle').text((p) => p.date.slice(5).replace('-', '/'));
    const line = d3.line().x((p) => x(p.date)).y((p) => y(p.v));
    [[ma10, C.blue, 1.6], [ma5, C.amber, 1.8], [h, C.fg, 2.4]].forEach(([s, col, wd]) => {
      const p = svg.append('path').datum(s).attr('d', line).attr('fill', 'none').attr('stroke-width', wd).style('stroke', col);
      if (motionOK) { const len = p.node().getTotalLength(); p.attr('stroke-dasharray', `${len} ${len}`).attr('stroke-dashoffset', len).transition().duration(1100).ease(d3.easeCubicOut).attr('stroke-dashoffset', 0); }
    });
    const tip = el('div', 'tip'); tip.hidden = true; box.append(tip);
    const rule = svg.append('line').attr('y1', m.t).attr('y2', H - m.b).style('stroke', 'var(--cds-chart-axis)').style('display', 'none');
    const dot = svg.append('circle').attr('r', 4.5).style('fill', 'var(--amber)').style('stroke', 'var(--color-panel)').attr('stroke-width', 2).style('display', 'none');
    const m5 = new Map(ma5.map((p) => [p.date, p.v])), m10 = new Map(ma10.map((p) => [p.date, p.v]));
    let pinnedDate = null;
    const renderPt = (p, isPinned) => {
      if (!p) { tip.hidden = true; tip.classList.remove('is-pinned'); rule.style('display', 'none'); dot.style('display', 'none'); return; }
      rule.style('display', null).attr('x1', x(p.date)).attr('x2', x(p.date));
      dot.style('display', null).attr('cx', x(p.date)).attr('cy', y(p.v));
      const lines = [p.date, `收盤 ${px(p.v)}`];
      if (m5.has(p.date)) lines.push(`5 日均線 ${px(m5.get(p.date))}`);
      if (m10.has(p.date)) lines.push(`10 日均線 ${px(m10.get(p.date))}`);
      const nodes = lines.map((l, i) => { const dd = el('div', null, l); if (!i) dd.style.fontWeight = '700'; return dd; });
      if (isPinned) nodes.push(el('div', 'tip-pin', '已點選鎖定（再點一下取消）'));
      tip.replaceChildren(...nodes);
      tip.classList.toggle('is-pinned', Boolean(isPinned));
      tip.hidden = false;
      tip.style.left = `${Math.min(Math.max(0, (x(p.date) / W) * box.clientWidth + 12), Math.max(0, box.clientWidth - tip.offsetWidth))}px`; tip.style.top = '6px';
    };
    const pickAt = (ev) => {
      const [mx] = d3.pointer(ev, svg.node());
      return h.reduce((a, b) => (Math.abs(x(b.date) - mx) < Math.abs(x(a.date) - mx) ? b : a));
    };
    svg.append('rect').attr('class', 'chart-hit').attr('x', m.l).attr('y', m.t).attr('width', W - m.l - m.r).attr('height', H - m.t - m.b).attr('fill', 'transparent')
      .on('pointermove', (ev) => {
        if (ev.pointerType === 'touch' || pinnedDate) return;
        renderPt(pickAt(ev), false);
      })
      .on('click', (ev) => {
        const p = pickAt(ev);
        if (pinnedDate === p.date) { pinnedDate = null; renderPt(null, false); }
        else { pinnedDate = p.date; renderPt(p, true); }
      })
      .on('pointerleave', () => { if (!pinnedDate) renderPt(null, false); });
  });
  dash.draw('st_trend_kv', (box) => {
    box.replaceChildren();
    const t = current(), r = ind(t);
    if (!r) return;
    const order = r.ma20 != null && r.close > r.ma5 && r.ma5 > r.ma10 && r.ma10 > r.ma20 ? ['多頭排列', 'up']
      : r.ma20 != null && r.close < r.ma5 && r.ma5 < r.ma10 && r.ma10 < r.ma20 ? ['空頭排列', 'dn'] : ['盤整', 'flat'];
    box.append(
      kv('均線狀態', el('div', 'v ' + order[1], order[0]), '收盤、5、10、20 日均線的排列'),
      kv('5 日均線', val(px(r.ma5), 'tech_ind', 'ma5', t), r.close >= r.ma5 ? '收盤在上方' : '收盤在下方', r.close >= r.ma5 ? 'up' : 'dn'),
      kv('10 日均線', val(px(r.ma10), 'tech_ind', 'ma10', t)),
      kv('20 日均線', r.ma20 != null ? val(px(r.ma20), 'tech_ind', 'ma20', t) : el('div', 'v', '—')),
    );
  });

  // ---------- B2 momentum ----------
  dash.draw('st_mom', (box) => {
    box.replaceChildren();
    const t = current(), r = ind(t);
    if (!r) { if (dash.data('tech_ind').status === 'ok') empty(box, '這檔近期價格資料不足'); return; }
    if (r.rsi14 != null) {
      const zone = r.rsi14 >= 70 ? ['過熱', 'up'] : r.rsi14 <= 30 ? ['超賣', 'dn'] : ['中性', 'flat'];
      const g = el('div', 'st-gauge'), bar = el('div', 'st-gtrack'), dot = el('div', 'st-gdot');
      ['st-gz st-gz-lo', 'st-gz st-gz-mid', 'st-gz st-gz-hi'].forEach((c) => bar.append(el('span', c)));
      dot.style.left = motionOK ? '50%' : `${r.rsi14}%`;
      bar.append(dot);
      const scale = el('div', 'st-gscale'); ['0', '30', '70', '100'].forEach((s) => scale.append(el('span', null, s)));
      g.append(bar, scale);
      const head = el('div', 'st-ghead');
      head.append(el('span', 'lbl', 'RSI(14)'), mark(el('span', 'num st-big', f1(r.rsi14)), 'tech_ind', 'rsi14', W_(t)), el('span', 'badge-s ' + zone[1], zone[0]));
      box.append(head, g);
      if (motionOK) requestAnimationFrame(() => requestAnimationFrame(() => { dot.style.left = `${r.rsi14}%`; }));
    }
    const k = el('div', 'st-kvs');
    k.append(
      kv('近 5 日漲跌', val(spct1(r.ret5), 'tech_ind', 'ret5', t, r.ret5 >= 0 ? 'up' : 'dn')),
      kv(`近 ${r.days} 日漲跌`, val(spct1(r.ret20), 'tech_ind', 'ret20', t, r.ret20 >= 0 ? 'up' : 'dn')),
    );
    box.append(k);
  });

  // ---------- B3 volatility ----------
  dash.draw('st_vol', (box) => {
    box.replaceChildren();
    const t = current(), r = ind(t);
    if (!r) return;
    const W = Math.max(260, box.clientWidth), H = 70, m = { l: 10, r: 10 };
    const lo = Math.min(r.bb_lower, r.close), hi = Math.max(r.bb_upper, r.close), pad = (hi - lo) * 0.08 || 1;
    const x = d3.scaleLinear().domain([lo - pad, hi + pad]).range([m.l, W - m.r]);
    const svg = d3.select(box).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img')
      .attr('aria-label', `布林通道 ${px(r.bb_lower)} 到 ${px(r.bb_upper)}，現價 ${px(r.close)}`);
    const band = svg.append('rect').attr('y', 22).attr('height', 16).attr('rx', 5).style('fill', 'var(--cds-chart-muted)').attr('x', x(r.ma20 != null ? r.ma20 : (r.bb_lower + r.bb_upper) / 2)).attr('width', 0);
    const to = { x: x(r.bb_lower), w: Math.max(1, x(r.bb_upper) - x(r.bb_lower)) };
    if (motionOK) band.transition().duration(800).ease(d3.easeCubicOut).attr('x', to.x).attr('width', to.w); else band.attr('x', to.x).attr('width', to.w);
    const mk = svg.append('line').attr('y1', 14).attr('y2', 46).attr('stroke-width', 3).style('stroke', C.amber).attr('x1', x((r.bb_lower + r.bb_upper) / 2)).attr('x2', x((r.bb_lower + r.bb_upper) / 2));
    if (motionOK) mk.transition().delay(300).duration(800).ease(d3.easeCubicOut).attr('x1', x(r.close)).attr('x2', x(r.close)); else mk.attr('x1', x(r.close)).attr('x2', x(r.close));
    const lab = (v, s, a) => svg.append('text').attr('x', x(v)).attr('y', 62).attr('text-anchor', a).text(s);
    lab(r.bb_lower, `下緣 ${px(r.bb_lower)}`, 'start'); lab(r.bb_upper, `上緣 ${px(r.bb_upper)}`, 'end');
    svg.append('text').attr('x', x(r.close)).attr('y', 10).attr('text-anchor', x(r.close) < 60 ? 'start' : x(r.close) > W - 60 ? 'end' : 'middle').text(`現價 ${px(r.close)}`);
    const k = el('div', 'st-kvs');
    const pos = r.pct_b > 1 ? ['突破上緣', 'up'] : r.pct_b < 0 ? ['跌破下緣', 'dn'] : r.pct_b > 0.8 ? ['靠近上緣', 'up'] : r.pct_b < 0.2 ? ['靠近下緣', 'dn'] : ['通道中段', 'flat'];
    k.append(
      kv('通道位置（%B）', val(pct0(r.pct_b), 'tech_ind', 'pct_b', t, pos[1]), pos[0]),
      kv('年化波動率', r.vol_ann != null ? val(pct0(r.vol_ann), 'tech_ind', 'vol_ann', t) : el('div', 'v', '—'), `用最近 ${r.days} 日估計`),
    );
    box.append(k);
  });

  // ---------- B4 price levels ----------
  dash.draw('st_level', (box) => {
    box.replaceChildren();
    const t = current(), r = ind(t), tc = (rows('touch') || []).find((x) => x.ticker === t);
    if (!r) return;
    const lv = [
      { k: 'lo20', label: `${r.days} 日低點`, v: r.lo20, src: 'tech_ind', col: C.dn },
      { k: 'hi20', label: `${r.days} 日高點`, v: r.hi20, src: 'tech_ind', col: C.up },
    ];
    if (tc) lv.push(
      { k: 'floor_price', label: '明日 90% 收盤底價', v: tc.floor_price, src: 'touch', col: C.teal },
      { k: 'buy70_price', label: '建議買點', v: tc.buy70_price, src: 'touch', col: C.blue },
      { k: 'sell_price', label: '90% 賣得掉價', v: tc.sell_price, src: 'touch', col: C.violet },
    );
    const all = [...lv.filter((d) => d.v > 0), { k: 'close', label: '現價', v: r.close, src: 'tech_ind', col: C.amber, now: true }].sort((a, b) => b.v - a.v);
    const list = el('div', 'st-ladder');
    all.forEach((d, i) => {
      const row = el('div', 'st-rung' + (d.now ? ' is-now' : ''));
      row.style.setProperty('--c', d.col);
      if (motionOK) row.style.animationDelay = `${i * 70}ms`;
      const diff = d.now ? '' : spct1(d.v / r.close - 1);
      row.append(el('span', 'st-dot'), el('span', 'st-rl', d.label), mark(el('span', 'num st-rv', px(d.v)), d.src, d.k, W_(t)), el('span', 'num st-rd ' + (d.now ? '' : d.v >= r.close ? 'up' : 'dn'), diff));
      list.append(row);
    });
    box.append(list);
  });
})();
