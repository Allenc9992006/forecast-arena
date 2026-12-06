#!/usr/bin/env python3
"""Fetch listed-company financial metrics from official TWSE OpenAPI endpoints.

The generated JSON is committed by GitHub Actions and consumed by the static site.
All values are kept as reported by the source, with derived gross margin and
revenue year-over-year percentage calculated here.
"""
from __future__ import annotations

import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import Request, urlopen

BASE = "https://openapi.twse.com.tw/v1"
ENDPOINTS = {
    "valuation": f"{BASE}/exchangeReport/BWIBBU_ALL",
    "eps": f"{BASE}/opendata/t187ap14_L",
    "revenue": f"{BASE}/opendata/t187ap05_L",
    "income_ci": f"{BASE}/opendata/t187ap06_L_ci",
    "income_basi": f"{BASE}/opendata/t187ap06_L_basi",
    "income_bd": f"{BASE}/opendata/t187ap06_L_bd",
    "income_fh": f"{BASE}/opendata/t187ap06_L_fh",
    "income_ins": f"{BASE}/opendata/t187ap06_L_ins",
    "income_mim": f"{BASE}/opendata/t187ap06_L_mim",
    "balance_ci": f"{BASE}/opendata/t187ap07_L_ci",
}
ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "financials.json"


def fetch(name: str, url: str) -> list[dict]:
    last_error = None
    for attempt in range(3):
        try:
            req = Request(url, headers={"User-Agent": "ForecastArena-financial-updater/1.0"})
            with urlopen(req, timeout=45) as response:
                payload = json.load(response)
            if not isinstance(payload, list):
                raise ValueError(f"{name}: expected a JSON array")
            print(f"{name}: {len(payload)} rows")
            return payload
        except Exception as exc:  # pragma: no cover - network failures are retried in CI
            last_error = exc
            print(f"{name}: attempt {attempt + 1} failed: {exc}", file=sys.stderr)
            if attempt < 2:
                time.sleep(2 ** attempt)
    raise RuntimeError(f"{name}: unable to fetch after 3 attempts: {last_error}")


def text(row: dict, *keys: str) -> str | None:
    for key in keys:
        value = row.get(key)
        if value is not None and str(value).strip() not in {"", "-", "--", "N/A"}:
            return str(value).strip()
    return None


def number(value: str | None) -> float | None:
    if value is None:
        return None
    try:
        return float(str(value).replace(",", "").replace("%", "").strip())
    except (TypeError, ValueError):
        return None


def period(row: dict) -> tuple[int, int]:
    year = int(text(row, "年度") or 0)
    quarter = int(text(row, "季別") or 0)
    return year, quarter


def latest_by_code(rows: list[dict], key_fn) -> dict[str, dict]:
    out: dict[str, dict] = {}
    for row in rows:
        code = text(row, "公司代號", "Code")
        if not code:
            continue
        if code not in out or key_fn(row) > key_fn(out[code]):
            out[code] = row
    return out


def main() -> None:
    forecast_path = ROOT / "data" / "forecast.json"
    forecast = json.loads(forecast_path.read_text(encoding="utf-8"))
    wanted = {str(row.get("code")) for row in forecast if row.get("market") == "TWSE" and row.get("code")}

    raw = {name: fetch(name, url) for name, url in ENDPOINTS.items()}
    valuation = latest_by_code(raw["valuation"], lambda r: int(text(r, "Date") or 0))
    eps = latest_by_code(raw["eps"], period)
    revenue = latest_by_code(raw["revenue"], lambda r: int(text(r, "資料年月") or 0))
    income_rows = [raw[name] for name in raw if name.startswith("income_")]
    income: dict[str, dict] = {}
    for rows in income_rows:
        for code, row in latest_by_code(rows, period).items():
            if code not in income or period(row) > period(income[code]):
                income[code] = row
    balance = latest_by_code(raw["balance_ci"], period)

    rows: list[dict] = []
    for code in sorted(wanted):
        v = valuation.get(code, {})
        e = eps.get(code, {})
        r = revenue.get(code, {})
        i = income.get(code, {})
        b = balance.get(code, {})
        revenue_value = number(text(i, "營業收入"))
        gross_profit = number(text(i, "營業毛利（毛損）淨額", "營業毛利（毛損）"))
        operating_profit = number(text(i, "營業利益（損失）"))
        net_profit = number(text(i, "本期淨利（淨損）"))
        assets = number(text(b, "資產總計", "資產總額"))
        liabilities = number(text(b, "負債總計", "負債總額"))
        equity = number(text(b, "權益總計", "權益總額"))
        current_assets = number(text(b, "流動資產"))
        current_liabilities = number(text(b, "流動負債"))
        gross_margin = gross_profit / revenue_value if revenue_value not in {None, 0} and gross_profit is not None else None
        operating_margin = operating_profit / revenue_value if revenue_value not in {None, 0} and operating_profit is not None else None
        net_margin = net_profit / revenue_value if revenue_value not in {None, 0} and net_profit is not None else None
        debt_ratio = liabilities / assets if assets not in {None, 0} and liabilities is not None else None
        current_ratio = current_assets / current_liabilities if current_liabilities not in {None, 0} and current_assets is not None else None
        roe_quarterly = net_profit / equity if equity not in {None, 0} and net_profit is not None else None
        revenue_yoy = number(text(r, "營業收入-去年同月增減(%)"))
        rows.append({
            "code": code,
            "market": "TWSE",
            "source": "TWSE OpenAPI",
            "eps": number(text(e, "基本每股盈餘(元)", "基本每股盈餘（元）")),
            "eps_period": f"{text(e, '年度') or ''} Q{text(e, '季別') or ''}".strip(),
            "revenue_month": text(r, "資料年月"),
            "revenue_yoy_pct": revenue_yoy,
            "gross_margin": gross_margin,
            "gross_margin_period": f"{text(i, '年度') or ''} Q{text(i, '季別') or ''}".strip(),
            "operating_margin": operating_margin,
            "net_margin": net_margin,
            "debt_ratio": debt_ratio,
            "current_ratio": current_ratio,
            "roe_quarterly": roe_quarterly,
            "balance_period": f"{text(b, '年度') or ''} Q{text(b, '季別') or ''}".strip(),
            "pe": number(text(v, "PEratio")),
            "dividend_yield_pct": number(text(v, "DividendYield")),
            "valuation_date": text(v, "Date"),
        })

    previous = None
    if OUT.exists():
        try:
            previous = json.loads(OUT.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            previous = None
    generated_at = datetime.now(timezone.utc).isoformat()
    if previous and previous.get("rows") == rows:
        generated_at = previous.get("generated_at", generated_at)
    payload = {
        "generated_at": generated_at,
        "source": "臺灣證券交易所 OpenAPI",
        "source_urls": list(ENDPOINTS.values()),
        "coverage": "TWSE listed companies present in forecast.json",
        "rows": rows,
    }
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {OUT} ({len(rows)} company rows)")


if __name__ == "__main__":
    main()
