#!/usr/bin/env python3
"""Roll Forecast Arena daily predictions forward after Taiwan market close
and refresh overnight US-driven open predictions before the next market open.

Two idempotent phases determined automatically by market dates:
1. Post-close roll (when latest completed Taiwan close date > current as_of):
   - Appends actual Taiwan closes (official TWSE/TPEx OpenAPI + data/quotes.json)
     to data/daily_hist.json (rolling 20 trading days).
   - Updates per-stock volatility sigma_d via EWMA, re-anchors daily_stats.json,
     regenerates 21-trading-day daily_path.json starting on the next trading day,
     and updates forecast.json closes & targets.
2. Pre-open / overnight open-price calculation (always runs):
   - Fetches latest global market quotes (Yahoo Finance v8) into data/market.json.
   - Applies S&P 500 + SOX overnight shocks ONLY when US close date >= Taiwan as_of
     so prior-day US moves already priced into today's Taiwan close are never
     double-counted.
   - Recomputes open_pred.json, touch.json, hold.json, and open_summary.json.
"""

from __future__ import annotations

import json
import math
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"

PARAMS_PATH = DATA / "model_params.json"
OPEN_SUMMARY_PATH = DATA / "open_summary.json"
OPEN_PRED_PATH = DATA / "open_pred.json"
TOUCH_PATH = DATA / "touch.json"
DAILY_STATS_PATH = DATA / "daily_stats.json"
DAILY_PATH_PATH = DATA / "daily_path.json"
DAILY_HIST_PATH = DATA / "daily_hist.json"
HOLD_PATH = DATA / "hold.json"
FORECAST_PATH = DATA / "forecast.json"
MARKET_PATH = DATA / "market.json"
QUOTES_PATH = DATA / "quotes.json"
SEED_OPENLOG_PATH = DATA / "seed-openlog.json"

TWSE_OPENAPI_URL = "https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL"
TPEX_OPENAPI_URL = "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes"

MARKET_SYMBOLS = [
    ("twii", "加權指數", "^TWII"),
    ("sox", "費城半導體", "^SOX"),
    ("spx", "S&P 500", "^GSPC"),
    ("n225", "日經 225", "^N225"),
    ("sse", "上證", "000001.SS"),
    ("twd", "美元/新台幣", "TWD=X"),
    ("dxy", "美元指數", "DX-Y.NYB"),
    ("vix", "VIX", "^VIX"),
    ("us10y", "美 10 年殖利率", "^TNX"),
    ("oil", "原油", "CL=F"),
    ("copper", "銅", "HG=F"),
]

# Taiwan stock market fixed public holidays (2026-2027)
TW_HOLIDAYS = {
    "2026-01-01", "2026-02-16", "2026-02-17", "2026-02-18", "2026-02-19", "2026-02-20",
    "2026-02-27", "2026-02-28", "2026-04-03", "2026-04-04", "2026-04-06", "2026-05-01",
    "2026-06-19", "2026-09-25", "2026-09-28", "2026-10-09", "2026-10-10",
    "2026-10-26", "2026-12-25",
    "2027-01-01", "2027-02-05", "2027-02-08", "2027-02-09", "2027-02-10", "2027-02-11",
    "2027-02-12", "2027-02-28", "2027-03-01", "2027-04-05", "2027-05-01", "2027-06-09",
    "2027-04-06", "2027-04-30", "2027-09-15", "2027-09-28", "2027-10-10",
    "2027-10-11", "2027-10-25", "2027-12-24", "2027-12-31",
}

TZ_TAIPEI = timezone(timedelta(hours=8))


def load_json(path: Path, default):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else default


def write_json(path: Path, data, compact: bool = False) -> None:
    if compact:
        text = json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n"
    else:
        text = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    path.write_text(text, encoding="utf-8")


def num(v) -> float | None:
    if v in (None, "", "-", "--", "---"):
        return None
    try:
        x = float(str(v).replace(",", "").strip())
        return x if math.isfinite(x) and x > 0 else None
    except ValueError:
        return None


def parse_roc_date(raw: str | None) -> str | None:
    s = "".join(ch for ch in str(raw or "") if ch.isdigit())
    if len(s) == 7:
        return f"{int(s[:3]) + 1911:04d}-{s[3:5]}-{s[5:7]}"
    if len(s) == 8:
        return f"{s[:4]}-{s[4:6]}-{s[6:8]}"
    return None


def fetch_json(url: str, timeout: int = 25):
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (compatible; ForecastArena/1.0)",
            "Accept": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def next_tw_trading_days(start_after_iso: str, count: int) -> list[str]:
    d = date.fromisoformat(start_after_iso)
    out: list[str] = []
    while len(out) < count:
        d += timedelta(days=1)
        iso = d.isoformat()
        if d.weekday() < 5 and iso not in TW_HOLIDAYS:
            out.append(iso)
    return out


def fetch_global_markets(prev_rows: list[dict]) -> list[dict]:
    prev_map = {r.get("key"): r for r in prev_rows if isinstance(r, dict)}
    result: list[dict] = []
    for key, name, sym in MARKET_SYMBOLS:
        url = (
            f"https://query1.finance.yahoo.com/v8/finance/chart/"
            f"{urllib.parse.quote(sym)}?range=10d&interval=1d"
        )
        row = None
        try:
            payload = fetch_json(url, timeout=15)
            res = payload["chart"]["result"][0]
            ts_list = res.get("timestamp") or []
            closes = res["indicators"]["quote"][0].get("close") or []
            gmtoffset = int((res.get("meta") or {}).get("gmtoffset") or 0)
            tz_local = timezone(timedelta(seconds=gmtoffset))
            valid = [(t, c) for t, c in zip(ts_list, closes) if c is not None and math.isfinite(c)]
            # Deduplicate same local calendar day (Yahoo can emit intraday duplicate bar)
            by_day: dict[str, float] = {}
            for t, c in valid:
                d_str = datetime.fromtimestamp(t, tz_local).strftime("%Y-%m-%d")
                by_day[d_str] = float(c)
            days = sorted(by_day.items())
            if len(days) >= 2:
                d_last, c_last = days[-1]
                _, c_prev = days[-2]
                if c_prev > 0:
                    row = {
                        "key": key,
                        "name": name,
                        "date": d_last,
                        "last": c_last,
                        "chg": c_last - c_prev,
                        "chg_pct": c_last / c_prev - 1.0,
                    }
        except Exception:
            row = None
        if row is None and key in prev_map:
            row = prev_map[key]
        if row is not None:
            result.append(row)
    return result


def fetch_taiwan_closes(market_by_code: dict[str, str]) -> tuple[str | None, dict[str, float], str]:
    """Return (latest_close_date, close_by_code, source_label).

    Merges TWSE/TPEx OpenAPI with post-close data/quotes.json (TWSE MIS) per date
    and requires BOTH TWSE (>= 700 stocks) and TPEx (>= 500 stocks) close coverage
    for the same trading date before rolling, avoiding partial rolls when one
    exchange publishes its OpenAPI file hours before the other.
    """
    openapi_by_date: dict[str, dict[str, float]] = {}
    openapi_markets_by_date: dict[str, set[str]] = {}

    for market_name, url, code_key, close_key in (
        ("TWSE", TWSE_OPENAPI_URL, "Code", "ClosingPrice"),
        ("TPEx", TPEX_OPENAPI_URL, "SecuritiesCompanyCode", "Close"),
    ):
        try:
            rows = fetch_json(url, timeout=30)
            if not isinstance(rows, list):
                continue
            for r in rows:
                d_iso = parse_roc_date(r.get("Date"))
                code = str(r.get(code_key) or "").strip()
                c = num(r.get(close_key))
                if d_iso and code and c is not None:
                    openapi_by_date.setdefault(d_iso, {})[code] = c
                    openapi_markets_by_date.setdefault(d_iso, set()).add(market_name)
        except Exception:
            pass

    # Inspect data/quotes.json for completed same-day closes
    quotes_doc = load_json(QUOTES_PATH, {})
    gen_tpe = None
    raw_gen = quotes_doc.get("generated_at")
    if raw_gen:
        try:
            gen_tpe = datetime.fromisoformat(str(raw_gen).replace("Z", "+00:00")).astimezone(TZ_TAIPEI)
        except ValueError:
            gen_tpe = None

    quotes_by_date: dict[str, dict[str, float]] = {}
    for r in quotes_doc.get("rows") or []:
        d_iso = str(r.get("quote_date") or "").strip()
        code = str(r.get("code") or "").strip()
        c = num(r.get("price"))
        q_time = str(r.get("quote_time") or "")
        basis = str(r.get("price_basis") or "")
        if not (d_iso and code and c is not None):
            continue
        snapshot_after_close = False
        if gen_tpe is not None:
            gen_date = gen_tpe.strftime("%Y-%m-%d")
            snapshot_after_close = (gen_date > d_iso) or (
                gen_date == d_iso and gen_tpe.strftime("%H:%M") >= "13:35"
            )
        if basis == "official_close" or q_time >= "13:30:00" or snapshot_after_close:
            quotes_by_date.setdefault(d_iso, {})[code] = c

    candidate_dates = sorted(set(openapi_by_date.keys()) | set(quotes_by_date.keys()), reverse=True)
    for d_iso in candidate_dates:
        q_closes = quotes_by_date.get(d_iso, {})
        o_closes = openapi_by_date.get(d_iso, {})
        merged = dict(q_closes)
        merged.update(o_closes)
        twse_cnt = sum(1 for code in merged if market_by_code.get(code) == "TWSE")
        tpex_cnt = sum(1 for code in merged if market_by_code.get(code) == "TPEx")
        if twse_cnt >= 700 and tpex_cnt >= 500:
            omkts = openapi_markets_by_date.get(d_iso, set())
            if {"TWSE", "TPEx"}.issubset(omkts):
                src = "TWSE/TPEx OpenAPI"
            elif omkts and q_closes:
                src = f"TWSE MIS 收盤快照 + {'/'.join(sorted(omkts))} OpenAPI"
            else:
                src = "TWSE MIS 收盤快照（quotes.json）"
            return d_iso, merged, src

    return None, {}, "none"


def fmt_compact(v) -> str:
    x = num(v)
    return "" if x is None or x <= 0 else f"{x:.6g}"


def lock_predictions(open_pred, touch, open_date: str, as_of: str, overnight_status: str) -> int:
    """Auto-lock the open predictions for open_date into data/seed-openlog.json.

    Runs on every forecast refresh (16:10 post-close and 08:15 pre-open), so the
    final pre-open version is locked before the 09:00 Taiwan open without any
    manual step. Existing actuals for the day are preserved; the validation
    workflow only fills actuals and never rewrites locked preds.
    """
    touch_by_tk = {r["ticker"]: r for r in touch if str(r.get("open_date") or "") == open_date}
    items = []
    for r in open_pred:
        if str(r.get("open_date") or "") != open_date:
            continue
        tk = str(r.get("ticker") or "").strip()
        po, lc = fmt_compact(r.get("pred_open")), fmt_compact(r.get("last_close"))
        if not tk or not po or not lc:
            continue
        t = touch_by_tk.get(tk) or {}
        items.append(f"{tk}|{po}|{lc}|{fmt_compact(t.get('floor_price'))}|{fmt_compact(t.get('buy70_price'))}")
    if not items:
        return 0
    seed = load_json(SEED_OPENLOG_PATH, {})
    if not isinstance(seed, dict):
        seed = {}
    entry = dict(seed.get(open_date) or {})
    entry["preds"] = ";".join(items)
    entry["pred_count"] = len(items)
    entry["as_of"] = as_of
    entry["locked_at"] = datetime.now(timezone.utc).isoformat()
    entry["lock_source"] = "auto (GitHub Actions forecast refresh)"
    entry["overnight_status"] = overnight_status
    seed[open_date] = entry
    keep = sorted(seed.keys())[-30:]
    write_json(SEED_OPENLOG_PATH, {d: seed[d] for d in keep}, compact=True)
    return len(items)


def main() -> None:
    params = load_json(PARAMS_PATH, None)
    if not params:
        raise RuntimeError(f"Missing model parameters file: {PARAMS_PATH}")

    open_summary = load_json(OPEN_SUMMARY_PATH, [])
    open_pred = load_json(OPEN_PRED_PATH, [])
    touch = load_json(TOUCH_PATH, [])
    daily_stats = load_json(DAILY_STATS_PATH, [])
    daily_path = load_json(DAILY_PATH_PATH, [])
    daily_hist = load_json(DAILY_HIST_PATH, [])
    hold = load_json(HOLD_PATH, [])
    forecast = load_json(FORECAST_PATH, [])
    prev_market = load_json(MARKET_PATH, [])

    if not open_summary or not open_pred:
        raise RuntimeError("Existing open_summary.json or open_pred.json is empty.")

    cur_as_of = str(open_summary[0].get("as_of") or "")
    cur_open_date = str(open_summary[0].get("open_date") or "")

    # 1) Refresh global markets
    market_rows = fetch_global_markets(prev_market)
    market_by_key = {r["key"]: r for r in market_rows if isinstance(r, dict) and r.get("key")}
    write_json(MARKET_PATH, market_rows)

    # 2) Check for newer completed Taiwan close
    market_by_code = {
        str(r.get("code") or "").strip(): str(r.get("market") or "").strip()
        for r in forecast
        if isinstance(r, dict) and r.get("code")
    }
    tw_date, tw_closes, tw_source = fetch_taiwan_closes(market_by_code)
    rolled = False
    lam = float(params.get("sigma_ewma_lambda", 62.0 / 63.0))
    horizons = params["daily_path_horizons"]

    stats_by_tk = {r["ticker"]: r for r in daily_stats if isinstance(r, dict) and r.get("ticker")}

    if tw_date and tw_date > cur_as_of:
        rolled = True
        new_as_of = tw_date
        future_dates = next_tw_trading_days(new_as_of, 21)
        new_open_date = future_dates[0]
        new_target_date = future_dates[-1]

        # Build existing history grouped by ticker
        hist_by_tk: dict[str, dict[str, str]] = {}
        for r in daily_hist:
            tk = r.get("ticker")
            dt = r.get("date")
            cl = r.get("close")
            if tk and dt and cl is not None:
                hist_by_tk.setdefault(tk, {})[str(dt)] = str(cl)

        # Update daily_stats & daily_hist
        updated_closes: dict[str, float] = {}
        for r in daily_stats:
            tk = r["ticker"]
            code = tk.split(".")[0]
            old_close = num(r.get("close"))
            new_close = tw_closes.get(code)
            if new_close is None:
                new_close = old_close
            if new_close is None:
                continue
            updated_closes[tk] = new_close

            if old_close and old_close > 0:
                ret = max(-0.15, min(0.15, new_close / old_close - 1.0))
                old_sig = num(r.get("sigma_d")) or 0.025
                new_sig = math.sqrt(lam * (old_sig ** 2) + (1.0 - lam) * (ret ** 2))
                new_sig = max(0.005, min(0.15, new_sig))
                r["sigma_d"] = new_sig
                scale = new_close / old_close
                for k_field in ("target_p10", "target_p50", "target_p90"):
                    v = num(r.get(k_field))
                    if v is not None:
                        r[k_field] = v * scale
            r["as_of"] = new_as_of
            r["close"] = new_close

            # Append to daily_hist
            tk_hist = hist_by_tk.setdefault(tk, {})
            tk_hist[new_as_of] = f"{new_close:.4f}".rstrip("0").rstrip(".") if new_close < 100 else f"{new_close:.1f}"

        # Rebuild daily_hist keeping latest 20 trading days per ticker
        new_hist: list[dict] = []
        ordered_tks = [r["ticker"] for r in forecast if r.get("ticker") in hist_by_tk]
        seen_tks = set(ordered_tks)
        for tk in hist_by_tk:
            if tk not in seen_tks:
                ordered_tks.append(tk)
        for tk in ordered_tks:
            days = sorted(hist_by_tk[tk].items())[-20:]
            for dt, cl in days:
                new_hist.append({"ticker": tk, "date": dt, "close": cl})

        # Rebuild 21-day daily_path anchored at new_close
        new_path: list[dict] = []
        for r in daily_stats:
            tk = r["ticker"]
            c = num(r.get("close"))
            sig = num(r.get("sigma_d"))
            k_now = num(r.get("k_now")) or 1.346241
            if c is None or sig is None:
                continue
            for h_idx, dt in enumerate(future_dates, start=1):
                hp = horizons[str(h_idx)]
                denom = sig * k_now * math.sqrt(h_idx)
                p10 = max(0.01, c * (1.0 + hp["z10"] * denom))
                p50 = c
                p90 = c * (1.0 + hp["z90"] * denom)
                band80 = (p90 - p10) / (2.0 * c)
                u = 0.01 / max(1e-6, denom)
                p_in1 = 1.0 - math.exp(-u / max(1e-6, hp["b_in1"]))
                new_path.append({
                    "ticker": tk,
                    "h": str(h_idx),
                    "date": dt,
                    "p10": f"{p10:.5f}",
                    "p50": f"{p50:.5f}" if p50 < 100 else f"{p50:.1f}",
                    "p90": f"{p90:.5f}",
                    "band80_pct": f"{band80:.5f}",
                    "p_in1": f"{p_in1:.5f}",
                })

        # Update forecast.json
        for r in forecast:
            tk = r.get("ticker")
            code = str(r.get("code") or (tk.split(".")[0] if tk else ""))
            old_close = num(r.get("close"))
            new_close = updated_closes.get(tk) or tw_closes.get(code) or old_close
            if new_close is None:
                continue
            r["as_of"] = new_as_of
            r["target_date"] = new_target_date
            r["close"] = new_close
            if tk in stats_by_tk and stats_by_tk[tk].get("sigma_d") is not None:
                r["vol_3m"] = round(float(stats_by_tk[tk]["sigma_d"]), 6)
            if old_close and old_close > 0:
                scale = new_close / old_close
                for k_field in ("p10", "p50", "p90"):
                    v = num(r.get(k_field))
                    if v is not None:
                        r[k_field] = round(v * scale, 6)

        write_json(DAILY_STATS_PATH, daily_stats, compact=True)
        write_json(DAILY_HIST_PATH, new_hist, compact=True)
        write_json(DAILY_PATH_PATH, new_path, compact=True)
        write_json(FORECAST_PATH, forecast, compact=True)
        cur_as_of = new_as_of
        cur_open_date = new_open_date

    # 3) Always compute open_pred, touch, hold, open_summary for cur_as_of -> cur_open_date
    om = params["open_model"]
    tq = params["touch_quantiles"]
    alpha_mkt = float(om["alpha_mkt"])
    coef_spx = float(om["coef_spx"])
    coef_sox = float(om["coef_sox"])

    spx_row = market_by_key.get("spx") or {}
    sox_row = market_by_key.get("sox") or {}
    spx_date = str(spx_row.get("date") or "")
    sox_date = str(sox_row.get("date") or "")

    # Only apply US overnight shocks if US close date >= Taiwan as_of (prevents double-counting)
    if spx_date >= cur_as_of and sox_date >= cur_as_of:
        spx_on = float(spx_row.get("chg_pct") or 0.0)
        sox_on = float(sox_row.get("chg_pct") or 0.0)
        overnight_status = "us_closed"
        us_close_date = max(spx_date, sox_date)
    else:
        spx_on = 0.0
        sox_on = 0.0
        overnight_status = "pending_us_close"
        us_close_date = max(spx_date, sox_date) or None

    mkt_pred_gap = alpha_mkt + coef_spx * spx_on + coef_sox * sox_on

    pred_open_by_tk: dict[str, float] = {}
    last_close_by_tk: dict[str, float] = {}
    for r in open_pred:
        tk = r["ticker"]
        ds_row = stats_by_tk.get(tk)
        last_close = num(ds_row.get("close")) if ds_row else num(r.get("last_close"))
        if last_close is None:
            continue
        gap_beta = float(r.get("gap_beta") if r.get("gap_beta") is not None else 1.0)
        pred_gap = gap_beta * mkt_pred_gap
        pred_open = last_close * (1.0 + pred_gap)
        r["last_close"] = last_close
        r["pred_gap"] = pred_gap
        r["pred_open"] = pred_open
        r["as_of"] = cur_as_of
        r["open_date"] = cur_open_date
        pred_open_by_tk[tk] = pred_open
        last_close_by_tk[tk] = last_close

    buy70_by_tk: dict[str, float] = {}
    for r in touch:
        tk = r["ticker"]
        po = pred_open_by_tk.get(tk)
        ds_row = stats_by_tk.get(tk)
        sig = num(ds_row.get("sigma_d")) if ds_row else None
        if po is None or sig is None:
            continue
        r["open_date"] = cur_open_date
        r["pred_open"] = po
        r["floor_price"] = max(0.01, po * (1.0 + float(tq["q_floor"]) * sig))
        r["buy_price"] = max(0.01, po * (1.0 + float(tq["q_buy"]) * sig))
        r["sell_price"] = max(0.01, po * (1.0 + float(tq["q_sell"]) * sig))
        r["buy70_price"] = max(0.01, po * (1.0 + float(tq["q_buy70"]) * sig))
        buy70_by_tk[tk] = r["buy70_price"]

    for r in hold:
        tk = r["ticker"]
        c = last_close_by_tk.get(tk)
        b70 = buy70_by_tk.get(tk)
        if c is None:
            continue
        r["close"] = c
        if b70 is not None:
            r["buy_point"] = b70
            r["buy_discount"] = b70 / c - 1.0
        bp = num(r.get("buy_point")) or c
        for tier in ("short", "mid", "long"):
            mret = r.get(f"{tier}_median_ret")
            if mret is not None:
                tgt = c * (1.0 + float(mret))
                r[f"{tier}_target"] = tgt
                r[f"{tier}_roi_from_buy"] = tgt / bp - 1.0

    summary0 = open_summary[0]
    summary0["as_of"] = cur_as_of
    summary0["open_date"] = cur_open_date
    summary0["mkt_pred_gap"] = mkt_pred_gap
    summary0["spx_overnight"] = spx_on
    summary0["sox_overnight"] = sox_on
    summary0["overnight_status"] = overnight_status
    summary0["us_close_date"] = us_close_date
    summary0["updated_at"] = datetime.now(TZ_TAIPEI).isoformat()
    summary0["close_source"] = tw_source if rolled else summary0.get("close_source", tw_source)

    write_json(OPEN_PRED_PATH, open_pred, compact=True)
    write_json(TOUCH_PATH, touch, compact=True)
    write_json(HOLD_PATH, hold, compact=True)
    write_json(OPEN_SUMMARY_PATH, open_summary)
    locked = lock_predictions(open_pred, touch, cur_open_date, cur_as_of, overnight_status)

    print(json.dumps({
        "rolled": rolled,
        "as_of": cur_as_of,
        "open_date": cur_open_date,
        "tw_source": tw_source,
        "tw_close_count": len(tw_closes),
        "overnight_status": overnight_status,
        "us_close_date": us_close_date,
        "mkt_pred_gap": round(mkt_pred_gap, 6),
        "spx_overnight": round(spx_on, 6),
        "sox_overnight": round(sox_on, 6),
        "auto_locked": locked,
    }, ensure_ascii=False))


if __name__ == "__main__":
    main()
