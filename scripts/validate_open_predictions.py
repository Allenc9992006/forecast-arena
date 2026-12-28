#!/usr/bin/env python3
"""Validate next-open predictions against official TWSE/TPEX daily quotes.

This script is deliberately non-transactional. It records observations, computes
an explicit hit-rate definition, and emits calibration candidates for review or a
separate model-generation step. It never mutates forecast.json or open_pred.json.

Close comparison was removed (2026-12-10): the model has no next-day close
prediction. daily_path.json p50 is a zero-drift reference (p50 == last close by
design) and daily_stats.target_p50 is a 21-trading-day target, so neither can
serve as "predicted close" — the old close_hit / in_band80 only measured market
volatility. Only the date-matched floor_held (touch floor vs actual close) is
retained. Removing the daily-path lookup also removes the old fallback that
silently reused another date's h=1 row on re-runs.
"""
from __future__ import annotations

import json
import math
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
PRED_PATH = ROOT / "data" / "open_pred.json"
TOUCH_PATH = ROOT / "data" / "touch.json"
QUOTES_PATH = ROOT / "data" / "quotes.json"
SEED_OPENLOG_PATH = ROOT / "data" / "seed-openlog.json"
CONFIG_PATH = ROOT / "data" / "validation_config.json"
OUT_DIR = ROOT / "data" / "validation"
HISTORY_PATH = OUT_DIR / "open_validation.json"
REPORT_PATH = OUT_DIR / "latest_report.json"
CANDIDATE_PATH = OUT_DIR / "calibration_candidates.json"

URLS = {
    "TWSE": "https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL",
    "TPEX": "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes",
}
MIS_URL = "https://mis.twse.com.tw/stock/api/getStockInfo.jsp"
MIS_BATCH_SIZE = 100
SOURCE_OPENAPI = "TWSE/TPEX official daily quote OpenAPI"
SOURCE_MIS = "TWSE MIS official exchange quote"


def fetch_json(url: str, timeout: int = 45, attempts: int = 3):
    last = None
    for attempt in range(attempts):
        try:
            req = Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; ForecastArena-validator/1.0)"})
            with urlopen(req, timeout=timeout) as response:
                raw = response.read()
            return json.loads(raw.decode("utf-8"))
        except Exception as exc:  # pragma: no cover
            last = exc
            if attempt < attempts - 1:
                time.sleep(2 ** (attempt + 1))
    raise RuntimeError(f"unable to fetch {url} after {attempts} attempts: {last}")


def fetch(url: str) -> list[dict]:
    value = fetch_json(url, timeout=25, attempts=2)
    if not isinstance(value, list):
        raise ValueError("expected JSON array")
    return value


def num(value) -> float | None:
    try:
        x = float(str(value).replace(",", "").strip())
        return x if math.isfinite(x) and x > 0 else None
    except (TypeError, ValueError):
        return None


def roc_date(value) -> str | None:
    s = str(value or "").strip()
    if len(s) == 7 and s.isdigit():
        return f"{int(s[:3]) + 1911:04d}-{s[3:5]}-{s[5:]}"
    if len(s) == 8 and s.isdigit():
        return f"{s[:4]}-{s[4:6]}-{s[6:]}"
    return s if len(s) == 10 and s[4] == "-" else None


def load_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return default


def quote_rows() -> tuple[str, dict[str, dict], dict[str, int]]:
    merged: dict[str, dict] = {}
    dates = []
    errors = {}
    for market, url in URLS.items():
        try:
            data = fetch(url)
        except Exception as exc:  # pragma: no cover
            errors[market] = str(exc)
            continue
        for row in data:
            code = str(row.get("Code") or row.get("SecuritiesCompanyCode") or "").strip()
            date = roc_date(row.get("Date"))
            opening = num(row.get("OpeningPrice") or row.get("Open"))
            if not code or not date or opening is None:
                continue
            dates.append(date)
            merged[f"{code}.{market}"] = {
                "ticker": f"{code}.{market}",
                "code": code,
                "market": market,
                "date": date,
                "open": opening,
                "high": num(row.get("HighestPrice") or row.get("High")),
                "low": num(row.get("LowestPrice") or row.get("Low")),
                "close": num(row.get("ClosingPrice") or row.get("Close")),
                "source": SOURCE_OPENAPI,
            }
    if not dates:
        return "", {}, {m: 0 for m in URLS}
    latest = max(dates)
    latest_rows = {k: v for k, v in merged.items() if v["date"] == latest}
    counts = {m: sum(1 for v in latest_rows.values() if v["market"] == m) for m in URLS}
    return latest, latest_rows, counts


def fetch_mis_rows(candidates: list[dict]) -> tuple[str, dict[str, dict], dict[str, int]]:
    channels: list[str] = []
    seen: set[str] = set()
    for p in candidates:
        ticker = str(p.get("ticker") or "")
        code = ticker_code(ticker)
        if not code:
            continue
        market = market_for_ticker(ticker, p)
        ex = "otc" if market == "TPEX" else "tse"
        ch = f"{ex}_{code}.tw"
        if ch not in seen:
            seen.add(ch)
            channels.append(ch)
    merged: dict[str, dict] = {}
    dates: list[str] = []
    for idx in range(0, len(channels), MIS_BATCH_SIZE):
        batch = channels[idx : idx + MIS_BATCH_SIZE]
        url = f"{MIS_URL}?ex_ch={'|'.join(batch)}&json=1&delay=0"
        payload = fetch_json(url, timeout=25, attempts=3)
        for item in payload.get("msgArray") or []:
            code = str(item.get("c") or "").strip()
            date = roc_date(item.get("d"))
            opening = num(item.get("o"))
            if not code or not date or opening is None:
                continue
            ex = str(item.get("ex") or "").lower()
            market = "TPEX" if ex == "otc" else "TWSE"
            dates.append(date)
            merged[f"{code}.{market}"] = {
                "ticker": f"{code}.{market}",
                "code": code,
                "market": market,
                "date": date,
                "open": opening,
                "high": num(item.get("h")),
                "low": num(item.get("l")),
                "close": num(item.get("z")),
                "quote_time": str(item.get("t") or "").strip() or None,
                "source": SOURCE_MIS,
            }
        if idx + MIS_BATCH_SIZE < len(channels):
            time.sleep(0.5)
    if not dates:
        return "", {}, {"TWSE": 0, "TPEX": 0}
    latest = max(dates)
    latest_rows = {k: v for k, v in merged.items() if v["date"] == latest}
    counts = {m: sum(1 for v in latest_rows.values() if v["market"] == m) for m in ("TWSE", "TPEX")}
    return latest, latest_rows, counts


def ticker_code(ticker: str) -> str:
    return str(ticker).split(".", 1)[0].strip()


def market_for_ticker(ticker: str, row: dict) -> str:
    suffix = str(ticker).split(".", 1)[-1].upper() if "." in str(ticker) else ""
    return "TPEX" if suffix in {"TWO", "TPEX", "OTC"} or row.get("market") in {"TPEX", "OTC"} else "TWSE"


def main() -> None:
    predictions = load_json(PRED_PATH, [])
    touches = load_json(TOUCH_PATH, [])
    config = load_json(CONFIG_PATH, {"favorite_codes": [], "window_days": 60, "hit_tolerance": 0.01})
    favorite_codes = {str(x).strip() for x in config.get("favorite_codes", []) if str(x).strip()}
    window_days = max(1, int(config.get("window_days", 60)))
    tolerance = float(config.get("hit_tolerance", 0.01))
    if not 0 < tolerance < 1:
        raise ValueError("hit_tolerance must be between 0 and 1")

    latest_date, quotes, market_counts = quote_rows()
    prediction_open_dates = sorted({str(p.get("open_date") or "") for p in predictions if p.get("open_date")})
    pred_codes = {ticker_code(p.get("ticker", "")) for p in predictions if p.get("ticker")}
    touch_by_key = {
        (str(x.get("ticker") or ""), str(x.get("open_date") or "")): x
        for x in touches
        if isinstance(x, dict) and x.get("ticker") and x.get("open_date")
    }
    target_preds = [
        p for p in predictions
        if p.get("open_date") and (not favorite_codes or ticker_code(p.get("ticker", "")) in favorite_codes)
    ]
    used_mis = False
    if latest_date not in prediction_open_dates or any(market_counts.get(m, 0) == 0 for m in URLS):
        try:
            mis_date, mis_quotes, mis_counts = fetch_mis_rows(target_preds)
            if mis_date and (mis_date in prediction_open_dates or mis_date >= latest_date):
                latest_date, quotes, market_counts = mis_date, mis_quotes, mis_counts
                used_mis = True
        except Exception as exc:  # pragma: no cover
            print(f"TWSE MIS fallback unavailable: {exc}", file=sys.stderr)
    if not latest_date or not quotes:
        raise RuntimeError("both TWSE/TPEX OpenAPI and TWSE MIS returned no dated opening prices")
    if latest_date not in prediction_open_dates:
        # The daily forecast refresh may already have rolled open_pred.json
        # to the next open date before this validation runs (for example
        # when the scheduled run starts late), leaving the latest market
        # date unmatched. Fall back to the pre-open locked predictions in
        # seed-openlog.json (ticker|pred_open|last_close|floor|buy70).
        seed_log = load_json(SEED_OPENLOG_PATH, {})
        locked_entry = seed_log.get(latest_date) if isinstance(seed_log, dict) else None
        relabel_from = None
        if not (isinstance(locked_entry, dict) and locked_entry.get("preds")) and isinstance(seed_log, dict):
            # Holiday mislabel: predictions locked pre-open for a date that
            # turned out to be a market holiday (e.g. locked for 2026-12-25,
            # Constitution Day) are in substance predictions for the next
            # trading day's open. Accept the newest such entry only when it
            # was locked before latest_date's 09:00 Taipei open, has no
            # actuals yet, and its as_of predates latest_date -- never
            # relabel anything computed with latest_date data.
            open_cutoff = datetime.fromisoformat(latest_date).replace(
                tzinfo=timezone(timedelta(hours=8))) + timedelta(hours=9)
            for cand_date in sorted(seed_log, reverse=True):
                cand = seed_log.get(cand_date)
                if cand_date >= latest_date or not isinstance(cand, dict):
                    continue
                if not cand.get("preds") or cand.get("actual"):
                    continue
                if str(cand.get("as_of") or "") >= latest_date:
                    continue
                try:
                    locked_at = datetime.fromisoformat(str(cand.get("locked_at") or ""))
                except ValueError:
                    continue
                if locked_at.tzinfo is None:
                    locked_at = locked_at.replace(tzinfo=timezone.utc)
                if locked_at >= open_cutoff:
                    continue
                locked_entry, relabel_from = cand, cand_date
                break
        raw_preds = locked_entry.get("preds") if isinstance(locked_entry, dict) else None
        if isinstance(raw_preds, str):
            raw_preds = raw_preds.split(";")
        locked_preds = []
        locked_touches = []
        for raw in raw_preds or []:
            parts = str(raw).split("|")
            if len(parts) < 3 or not parts[0].strip():
                continue
            ticker = parts[0].strip()
            locked_preds.append({
                "ticker": ticker,
                "open_date": latest_date,
                "as_of": locked_entry.get("as_of"),
                "pred_open": num(parts[1]),
                "last_close": num(parts[2]),
            })
            if len(parts) > 3 and num(parts[3]):
                locked_touches.append({
                    "ticker": ticker,
                    "open_date": latest_date,
                    "floor_price": num(parts[3]),
                    "buy70_price": num(parts[4]) if len(parts) > 4 else None,
                })
        if locked_preds:
            predictions = locked_preds
            touches = locked_touches
            prediction_open_dates = [latest_date]
            pred_codes = {ticker_code(str(p.get("ticker") or "")) for p in predictions}
            touch_by_key = {(t["ticker"], t["open_date"]): t for t in touches}
            print(f"Using {len(locked_preds)} locked seed-openlog predictions for {latest_date}")
            if relabel_from:
                entry = dict(seed_log.pop(relabel_from))
                entry["relabeled_from"] = relabel_from
                entry["relabel_note"] = (
                    f"Locked pre-open for {relabel_from} (market holiday); "
                    f"relabeled to next trading day {latest_date} without "
                    "changing preds/as_of/locked_at."
                )
                seed_log[latest_date] = entry
                SEED_OPENLOG_PATH.write_text(
                    json.dumps(seed_log, ensure_ascii=False, separators=(",", ":")) + "\n",
                    encoding="utf-8")
                print(f"Relabeled holiday-locked entry {relabel_from} -> {latest_date}")
    rows = []
    for p in predictions:
        target = str(p.get("open_date") or "")
        code = ticker_code(p.get("ticker", ""))
        if target != latest_date or not code:
            continue
        if favorite_codes and code not in favorite_codes:
            continue
        ticker = str(p.get("ticker"))
        market = market_for_ticker(ticker, p)
        q = quotes.get(f"{code}.{market}")
        if not q:
            # Some source snapshots use TWSE/TPEX suffixes inconsistently.
            q = next((v for v in quotes.values() if v["code"] == code), None)
        pred, last, actual = num(p.get("pred_open")), num(p.get("last_close")), q and q["open"]
        if not q or pred is None or last is None or actual is None:
            continue
        error = pred / actual - 1
        gap_pred, gap_actual = pred / last - 1, actual / last - 1
        touch_row = touch_by_key.get((ticker, latest_date))
        floor_price = num(touch_row.get("floor_price")) if touch_row else None
        actual_close = q.get("close")
        floor_diff = (actual_close - floor_price) if (actual_close is not None and floor_price is not None) else None
        floor_diff_pct = (actual_close / floor_price - 1) if (actual_close is not None and floor_price is not None) else None
        floor_held = int(actual_close >= floor_price) if (actual_close is not None and floor_price is not None) else None
        rows.append({
            "date": latest_date, "ticker": ticker, "code": code,
            "pred_open": pred, "last_close": last, "actual_open": actual,
            "error": error, "abs_error": abs(error),
            "hit_1pct": int(abs(error) <= tolerance),
            "pred_gap": gap_pred, "actual_gap": gap_actual,
            "floor_price": floor_price,
            "actual_close": actual_close,
            "floor_diff": floor_diff,
            "floor_diff_pct": floor_diff_pct,
            "floor_held": floor_held,
            "source": q.get("source") or SOURCE_OPENAPI,
        })

    history = load_json(HISTORY_PATH, {"observations": [], "days": []})
    observations = [x for x in history.get("observations", []) if isinstance(x, dict)]
    if rows:
        by_key = {(x.get("date"), x.get("ticker")): i for i, x in enumerate(observations)}
        for x in rows:
            key = (x["date"], x["ticker"])
            if key not in by_key:
                by_key[key] = len(observations)
                observations.append(x)
            else:
                prev = observations[by_key[key]]
                upgrade_source = x.get("source") == SOURCE_OPENAPI and prev.get("source") != SOURCE_OPENAPI
                enrich_close = prev.get("actual_close") is None and x.get("actual_close") is not None
                if upgrade_source or enrich_close:
                    observations[by_key[key]] = x
    dates = sorted({x.get("date") for x in observations if x.get("date")})[-window_days:]
    observations = [x for x in observations if x.get("date") in dates]

    def summary(items: list[dict]) -> dict:
        if not items:
            return {"observations": 0, "days": 0, "hit_rate": None, "mae": None, "bias": None}
        return {
            "observations": len(items), "days": len({x["date"] for x in items}),
            "hit_rate": sum(x["hit_1pct"] for x in items) / len(items),
            "mae": sum(x["abs_error"] for x in items) / len(items),
            "bias": sum(x["error"] for x in items) / len(items),
        }

    def floor_summary(items: list[dict]) -> dict:
        # Only the date-matched floor check is kept: touch floor_price for this
        # open_date vs the same day's actual close. There is no close
        # prediction to score (see module docstring), so no hit/MAE/band
        # metrics are reported here.
        floor_valid = [x for x in items if x.get("floor_held") is not None]
        if not floor_valid:
            return {"observations": 0, "days": 0, "floor_held_rate": None}
        return {
            "observations": len(floor_valid),
            "days": len({x["date"] for x in floor_valid}),
            "floor_held_rate": sum(x["floor_held"] for x in floor_valid) / len(floor_valid),
        }

    recent = observations
    eligible = [x for x in recent if abs(x.get("actual_gap", 0)) <= 0.105]
    mx = sum(x["pred_gap"] for x in eligible) / len(eligible) if eligible else 0
    my = sum(x["actual_gap"] for x in eligible) / len(eligible) if eligible else 0
    sxx = sum((x["pred_gap"] - mx) ** 2 for x in eligible)
    sxy = sum((x["pred_gap"] - mx) * (x["actual_gap"] - my) for x in eligible)
    slope = sxy / sxx if sxx > 1e-12 else 1.0
    intercept = my - slope * mx
    candidate = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "definition": "next trading-day open prediction hit if absolute error <= configured tolerance",
        "tolerance": tolerance, "window_days": window_days,
        "eligible_observations": len(eligible), "intercept": intercept, "slope": slope,
        "status": "candidate_only",
        "note": "This is not applied automatically because the repository has no model-generation source.",
    }
    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "validated_market_date": latest_date, "new_observations": len(rows),
        "scope": "configured favorite_codes" if favorite_codes else "all matching predictions",
        "favorite_codes_configured": sorted(favorite_codes),
        "definition": f"absolute prediction error <= {tolerance:.2%}",
        "rolling": summary(recent), "latest_day": summary(rows),
        "floor_rolling": floor_summary(recent), "floor_latest_day": floor_summary(rows),
        "publication_gate": {
            "target_hit_rate": 0.80, "minimum_observations": 100,
            "passed": bool(summary(recent)["hit_rate"] is not None and summary(recent)["hit_rate"] >= 0.80 and len(recent) >= 100),
            "note": "Passing this diagnostic gate does not constitute an investment recommendation.",
        },
        "pipeline_health": {
            "status": "matched" if rows else "awaiting_matching_market_date",
            "quote_source_used": SOURCE_MIS if used_mis else SOURCE_OPENAPI,
            "prediction_open_dates": prediction_open_dates,
            "latest_market_date": latest_date,
            "configured_codes_found": sorted(c for c in favorite_codes if c in pred_codes),
            "configured_codes_missing": sorted(c for c in favorite_codes if c not in pred_codes),
            "quote_counts_by_market": market_counts,
        },
        "sources": list(URLS.values()) + ([MIS_URL] if used_mis else []),
    }
    if not rows:
        prev_report = load_json(REPORT_PATH, {})
        prev_vdate = str(prev_report.get("validated_market_date") or "")
        if prev_report.get("new_observations") and prev_vdate and prev_vdate >= latest_date:
            report = prev_report
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    HISTORY_PATH.write_text(json.dumps({"observations": observations, "days": dates}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    REPORT_PATH.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    CANDIDATE_PATH.write_text(json.dumps(candidate, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    update_seed_openlog(
        latest_date=latest_date,
        predictions=predictions,
        touches=touches,
        quotes=quotes,
        used_mis=used_mis,
        window_days=window_days,
    )
    print(json.dumps({"date": latest_date, "new": len(rows), "rolling": report["rolling"], "gate": report["publication_gate"]}, ensure_ascii=False))


def fmt_compact(v: float | None) -> str:
    if v is None or not math.isfinite(v) or v <= 0:
        return ""
    return f"{v:.6g}"


def update_seed_openlog(
    *,
    latest_date: str,
    predictions: list[dict],
    touches: list[dict],
    quotes: dict[str, dict],
    used_mis: bool,
    window_days: int,
) -> None:
    """Maintain data/seed-openlog.json so the web Section 6 verification panel renders automatically."""
    seed = load_json(SEED_OPENLOG_PATH, {})
    if not isinstance(seed, dict):
        seed = {}

    day_preds = [p for p in predictions if str(p.get("open_date") or "") == latest_date]
    if not day_preds:
        return

    touch_map = {
        str(t.get("ticker") or ""): t
        for t in touches
        if isinstance(t, dict) and str(t.get("open_date") or "") == latest_date
    }
    pred_items: list[str] = []
    as_of = ""
    for p in day_preds:
        ticker = str(p.get("ticker") or "").strip()
        po = num(p.get("pred_open"))
        lc = num(p.get("last_close"))
        if not ticker or po is None or lc is None:
            continue
        if not as_of and p.get("as_of"):
            as_of = str(p["as_of"])
        t = touch_map.get(ticker) or {}
        fl = fmt_compact(num(t.get("floor_price")))
        b70 = fmt_compact(num(t.get("buy70_price")))
        pred_items.append(f"{ticker}|{fmt_compact(po)}|{fmt_compact(lc)}|{fl}|{b70}")

    # Build full-market actual map for latest_date: start with data/quotes.json (when same date), overlay official quotes.
    actual_by_ticker: dict[str, dict] = {}
    quotes_snapshot = load_json(QUOTES_PATH, {})
    if isinstance(quotes_snapshot, dict):
        for r in quotes_snapshot.get("rows") or []:
            if str(r.get("quote_date") or "") != latest_date:
                continue
            t = str(r.get("ticker") or "").strip()
            op_v = num(r.get("open"))
            if t and op_v is not None:
                actual_by_ticker[t] = {
                    "open": op_v,
                    "high": num(r.get("high")),
                    "low": num(r.get("low")),
                    "close": num(r.get("price")),
                }

    code_to_ticker = {ticker_code(str(p.get("ticker") or "")): str(p.get("ticker") or "") for p in day_preds if p.get("ticker")}
    for q in quotes.values():
        if str(q.get("date") or "") != latest_date:
            continue
        t = code_to_ticker.get(str(q.get("code") or ""))
        op_v = num(q.get("open"))
        if t and op_v is not None:
            prev = actual_by_ticker.get(t) or {}
            actual_by_ticker[t] = {
                "open": op_v,
                "high": num(q.get("high")) or prev.get("high"),
                "low": num(q.get("low")) or prev.get("low"),
                "close": num(q.get("close")) or prev.get("close"),
            }

    actual_items = [
        f"{t}|{fmt_compact(v['open'])}|{fmt_compact(v['high'])}|{fmt_compact(v['low'])}|{fmt_compact(v['close'])}"
        for t, v in sorted(actual_by_ticker.items())
    ]
    if not actual_items:
        return

    now_iso = datetime.now(timezone.utc).isoformat()
    existing = seed.get(latest_date) if isinstance(seed.get(latest_date), dict) else {}
    entry = dict(existing)
    # Auto-locked preds (written pre-open by the forecast refresh) are immutable:
    # validation only fills actuals. Only backfill preds when none were locked.
    if pred_items and not entry.get("preds"):
        entry["preds"] = ";".join(pred_items)
        entry["pred_count"] = len(pred_items)
        if as_of:
            entry["as_of"] = as_of
        entry.setdefault("locked_at", now_iso)
        entry.setdefault("lock_source", "validation backfill (no pre-open lock)")
    entry["actual"] = ";".join(actual_items)
    entry["actual_count"] = len(actual_items)
    entry["actual_at"] = now_iso
    entry["actual_source"] = "自動驗證（TWSE/TPEX 官方行情）" if not used_mis else "自動驗證（TWSE MIS 官方行情）"
    seed[latest_date] = entry

    keep_days = sorted(seed.keys())[-window_days:]
    trimmed = {d: seed[d] for d in keep_days}
    SEED_OPENLOG_PATH.write_text(json.dumps(trimmed, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"validation failed: {exc}", file=sys.stderr)
        sys.exit(1)
