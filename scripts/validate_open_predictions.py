#!/usr/bin/env python3
"""Validate next-open predictions against official TWSE/TPEX daily quotes.

This script is deliberately non-transactional. It records observations, computes
an explicit hit-rate definition, and emits calibration candidates for review or a
separate model-generation step. It never mutates forecast.json or open_pred.json.
"""
from __future__ import annotations

import json
import math
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
PRED_PATH = ROOT / "data" / "open_pred.json"
CONFIG_PATH = ROOT / "data" / "validation_config.json"
OUT_DIR = ROOT / "data" / "validation"
HISTORY_PATH = OUT_DIR / "open_validation.json"
REPORT_PATH = OUT_DIR / "latest_report.json"
CANDIDATE_PATH = OUT_DIR / "calibration_candidates.json"

URLS = {
    "TWSE": "https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL",
    "TPEX": "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes",
}


def fetch(url: str) -> list[dict]:
    last = None
    for attempt in range(4):
        try:
            req = Request(url, headers={"User-Agent": "ForecastArena-validator/1.0"})
            with urlopen(req, timeout=60) as response:
                raw = response.read()
            value = json.loads(raw.decode("utf-8"))
            if not isinstance(value, list):
                raise ValueError("expected JSON array")
            return value
        except Exception as exc:  # pragma: no cover
            last = exc
            if attempt < 3:
                time.sleep(2 ** (attempt + 1))
    raise RuntimeError(f"unable to fetch {url} after 4 attempts: {last}")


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
    for market, url in URLS.items():
        for row in fetch(url):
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
            }
    if not dates:
        raise RuntimeError("official quote endpoints returned no dated opening prices")
    latest = max(dates)
    latest_rows = {k: v for k, v in merged.items() if v["date"] == latest}
    counts = {m: sum(1 for v in latest_rows.values() if v["market"] == m) for m in URLS}
    if any(count == 0 for count in counts.values()):
        raise RuntimeError(f"incomplete official quote coverage on {latest}: {counts}")
    return latest, latest_rows, counts


def ticker_code(ticker: str) -> str:
    return str(ticker).split(".", 1)[0].strip()


def market_for_ticker(ticker: str, row: dict) -> str:
    suffix = str(ticker).split(".", 1)[-1].upper() if "." in str(ticker) else ""
    return "TPEX" if suffix in {"TWO", "TPEX", "OTC"} or row.get("market") in {"TPEX", "OTC"} else "TWSE"


def main() -> None:
    predictions = load_json(PRED_PATH, [])
    config = load_json(CONFIG_PATH, {"favorite_codes": [], "window_days": 60, "hit_tolerance": 0.01})
    favorite_codes = {str(x).strip() for x in config.get("favorite_codes", []) if str(x).strip()}
    window_days = max(1, int(config.get("window_days", 60)))
    tolerance = float(config.get("hit_tolerance", 0.01))
    if not 0 < tolerance < 1:
        raise ValueError("hit_tolerance must be between 0 and 1")

    latest_date, quotes, market_counts = quote_rows()
    prediction_open_dates = sorted({str(p.get("open_date") or "") for p in predictions if p.get("open_date")})
    pred_codes = {ticker_code(p.get("ticker", "")) for p in predictions if p.get("ticker")}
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
        rows.append({
            "date": latest_date, "ticker": ticker, "code": code,
            "pred_open": pred, "last_close": last, "actual_open": actual,
            "error": error, "abs_error": abs(error),
            "hit_1pct": int(abs(error) <= tolerance),
            "pred_gap": gap_pred, "actual_gap": gap_actual,
            "source": "TWSE/TPEX official daily quote OpenAPI",
        })

    history = load_json(HISTORY_PATH, {"observations": [], "days": []})
    observations = [x for x in history.get("observations", []) if isinstance(x, dict)]
    if rows:
        existing = {(x.get("date"), x.get("ticker")) for x in observations}
        observations.extend(x for x in rows if (x["date"], x["ticker"]) not in existing)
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
        "publication_gate": {
            "target_hit_rate": 0.80, "minimum_observations": 100,
            "passed": bool(summary(recent)["hit_rate"] is not None and summary(recent)["hit_rate"] >= 0.80 and len(recent) >= 100),
            "note": "Passing this diagnostic gate does not constitute an investment recommendation.",
        },
        "pipeline_health": {
            "status": "matched" if rows else "awaiting_matching_market_date",
            "prediction_open_dates": prediction_open_dates,
            "latest_market_date": latest_date,
            "configured_codes_found": sorted(c for c in favorite_codes if c in pred_codes),
            "configured_codes_missing": sorted(c for c in favorite_codes if c not in pred_codes),
            "quote_counts_by_market": market_counts,
        },
        "sources": list(URLS.values()),
    }
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    HISTORY_PATH.write_text(json.dumps({"observations": observations, "days": dates}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    REPORT_PATH.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    CANDIDATE_PATH.write_text(json.dumps(candidate, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"date": latest_date, "new": len(rows), "rolling": report["rolling"], "gate": report["publication_gate"]}, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"validation failed: {exc}", file=sys.stderr)
        sys.exit(1)
