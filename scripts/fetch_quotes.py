#!/usr/bin/env python3
"""Fetch current/latest Taiwan stock quotes from official TWSE MIS and TWSE/TPEX OpenAPI.

The generated data/quotes.json is committed by GitHub Actions and consumed by the
static GitHub Pages dashboard. Reported trade prices are never fabricated when
an intraday tick has no matched trade ('-'); bid/ask and official close fallback
are explicitly labeled via price_basis.
"""
from __future__ import annotations

import json
import math
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
FORECAST_PATH = ROOT / "data" / "forecast.json"
VALIDATION_CFG_PATH = ROOT / "data" / "validation_config.json"
OUT_PATH = ROOT / "data" / "quotes.json"

MIS_BASE = "https://mis.twse.com.tw/stock/api/getStockInfo.jsp"
DAILY_URLS = {
    "TWSE": "https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL",
    "TPEx": "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes",
}
BATCH_SIZE = 100
# If more than this share of MIS batches fail, the run is treated as degraded
# and must not replace a newer snapshot with older daily-close fallback data.
MIS_DEGRADED_FAIL_RATIO = 0.5


def fetch_json(url: str, timeout: int = 35, attempts: int = 3):
    last_err = None
    for attempt in range(attempts):
        try:
            req = Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; ForecastArena-quotes/1.0)"})
            with urlopen(req, timeout=timeout) as resp:
                raw = resp.read()
            return json.loads(raw.decode("utf-8"))
        except Exception as exc:  # pragma: no cover
            last_err = exc
            if attempt < attempts - 1:
                time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"failed to fetch {url}: {last_err}")


def pos_num(val) -> float | None:
    if val is None:
        return None
    s = str(val).replace(",", "").strip()
    if s in {"", "-", "--", "N/A"}:
        return None
    try:
        x = float(s)
        return x if math.isfinite(x) and x > 0 else None
    except ValueError:
        return None


def nonneg_int(val) -> int | None:
    if val is None:
        return None
    s = str(val).replace(",", "").strip()
    if s in {"", "-", "--", "N/A"}:
        return None
    try:
        x = int(float(s))
        return x if x >= 0 else None
    except ValueError:
        return None


def first_book_price(val) -> float | None:
    if not val:
        return None
    for part in str(val).split("_"):
        p = pos_num(part)
        if p is not None:
            return p
    return None


def fmt_date(val) -> str | None:
    s = str(val or "").strip()
    if len(s) == 8 and s.isdigit():
        return f"{s[:4]}-{s[4:6]}-{s[6:]}"
    if len(s) == 7 and s.isdigit():
        return f"{int(s[:3]) + 1911:04d}-{s[3:5]}-{s[5:]}"
    if len(s) == 10 and s[4] == "-":
        return s
    return None


def fetch_mis_quotes(stocks: list[dict]) -> tuple[dict[str, dict], int, int]:
    """Return (quotes by code, failed batch count, total batch count)."""
    by_code: dict[str, dict] = {}
    failed_batches = 0
    priority: set[str] = set()
    if VALIDATION_CFG_PATH.exists():
        try:
            cfg = json.loads(VALIDATION_CFG_PATH.read_text(encoding="utf-8"))
            priority = {str(c).strip() for c in (cfg.get("tracked_tickers") or [])}
        except (OSError, json.JSONDecodeError):
            priority = set()
    ordered = sorted(stocks, key=lambda s: (0 if str(s.get("code") or "").strip() in priority else 1))
    channels = []
    for s in ordered:
        code = str(s.get("code") or "").strip()
        if not code:
            continue
        ex = "otc" if s.get("market") == "TPEx" else "tse"
        channels.append(f"{ex}_{code}.tw")

    total_batches = (len(channels) + BATCH_SIZE - 1) // BATCH_SIZE
    for idx in range(0, len(channels), BATCH_SIZE):
        batch = channels[idx : idx + BATCH_SIZE]
        bnum = idx // BATCH_SIZE + 1
        url = f"{MIS_BASE}?ex_ch={'|'.join(batch)}&json=1&delay=0"
        try:
            payload = fetch_json(url, timeout=25, attempts=3)
        except Exception as exc:
            print(f"MIS batch {bnum}/{total_batches} failed: {exc}", file=sys.stderr, flush=True)
            failed_batches += 1
            continue
        for item in payload.get("msgArray") or []:
            code = str(item.get("c") or "").strip()
            if not code:
                continue
            price = pos_num(item.get("z"))
            bid = first_book_price(item.get("b"))
            ask = first_book_price(item.get("a"))
            prev_close = pos_num(item.get("y"))
            basis = (
                "trade" if price is not None
                else "bid_ask" if (bid is not None or ask is not None)
                else "prev_close" if prev_close is not None
                else None
            )
            if basis is None:
                continue
            by_code[code] = {
                "price": price,
                "prev_close": prev_close,
                "open": pos_num(item.get("o")),
                "high": pos_num(item.get("h")),
                "low": pos_num(item.get("l")),
                "bid": bid,
                "ask": ask,
                "volume_lots": nonneg_int(item.get("v")),
                "quote_date": fmt_date(item.get("d")),
                "quote_time": str(item.get("t") or "").strip() or None,
                "price_basis": basis,
                "source": "TWSE MIS 即時行情",
            }
        if idx + BATCH_SIZE < len(channels):
            time.sleep(0.6)
        if bnum == 1 or bnum % 5 == 0 or bnum == total_batches:
            print(f"MIS progress: batch {bnum}/{total_batches} ({len(by_code)} stocks)", flush=True)
    print(f"TWSE MIS fetched: {len(by_code)} stocks ({failed_batches}/{total_batches} batches failed)", flush=True)
    return by_code, failed_batches, total_batches


def latest_quote_date(rows) -> str:
    """Newest quote_date among quote rows (or dict values); empty string if none."""
    return max((str(r.get("quote_date") or "") for r in rows), default="")


def load_previous():
    if not OUT_PATH.exists():
        return None
    try:
        return json.loads(OUT_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None


def fetch_daily_fallback() -> dict[str, dict]:
    by_code: dict[str, dict] = {}
    for market, url in DAILY_URLS.items():
        try:
            data = fetch_json(url, timeout=45, attempts=3)
            if not isinstance(data, list):
                continue
        except Exception as exc:
            print(f"Daily fallback {market} unavailable: {exc}", file=sys.stderr)
            continue
        for row in data:
            code = str(row.get("Code") or row.get("SecuritiesCompanyCode") or "").strip()
            close = pos_num(row.get("ClosingPrice") or row.get("Close"))
            qdate = fmt_date(row.get("Date"))
            if not code or close is None or not qdate:
                continue
            change_val = None
            raw_chg = str(row.get("Change") or "").replace(",", "").replace("+", "").strip()
            try:
                if raw_chg and raw_chg not in {"-", "--", "X0.0000"}:
                    change_val = float(raw_chg)
            except ValueError:
                change_val = None
            prev_close = round(close - change_val, 4) if change_val is not None and (close - change_val) > 0 else None
            raw_vol = nonneg_int(row.get("TradeVolume") or row.get("TradingShares"))
            vol_lots = round(raw_vol / 1000) if raw_vol is not None else None
            by_code[code] = {
                "price": close,
                "prev_close": prev_close,
                "open": pos_num(row.get("OpeningPrice") or row.get("Open")),
                "high": pos_num(row.get("HighestPrice") or row.get("High")),
                "low": pos_num(row.get("LowestPrice") or row.get("Low")),
                "bid": None,
                "ask": None,
                "volume_lots": vol_lots,
                "quote_date": qdate,
                "quote_time": "13:30:00",
                "price_basis": "official_close",
                "source": "TWSE/TPEX 官方收盤行情",
            }
    print(f"Daily official close fallback fetched: {len(by_code)} stocks")
    return by_code


def main() -> None:
    forecast = json.loads(FORECAST_PATH.read_text(encoding="utf-8"))
    with ThreadPoolExecutor(max_workers=2) as pool:
        fut_daily = pool.submit(fetch_daily_fallback)
        mis, mis_failed, mis_total = fetch_mis_quotes(forecast)
        daily = fut_daily.result()

    if not mis and not daily:
        raise RuntimeError("both TWSE MIS and official daily quote endpoints failed")

    previous = load_previous()

    # Degraded MIS run: most intraday batches failed, so the result would be
    # mostly daily-close fallback. Only write it if that fallback is at least as
    # recent as the snapshot already on disk; otherwise keep the newer snapshot.
    mis_degraded = mis_total > 0 and mis_failed > mis_total * MIS_DEGRADED_FAIL_RATIO
    if mis_degraded and previous and previous.get("rows"):
        prev_date = latest_quote_date(previous["rows"])
        daily_date = latest_quote_date(daily.values())
        if daily_date < prev_date:
            print(
                f"::warning::TWSE MIS degraded ({mis_failed}/{mis_total} batches failed); "
                f"daily fallback ({daily_date or 'none'}) is older than existing snapshot ({prev_date}). "
                "Keeping existing quotes.json.",
                flush=True,
            )
            return

    rows: list[dict] = []
    with_trade = 0
    for item in forecast:
        ticker = str(item.get("ticker") or "").strip()
        code = str(item.get("code") or "").strip()
        market = str(item.get("market") or "TWSE").strip()
        if not ticker or not code:
            continue

        m = mis.get(code)
        d = daily.get(code)
        chosen = None
        if m and d:
            # Prefer official close if daily close is at least as recent as MIS and MIS has no matched trade price.
            m_date = m.get("quote_date") or ""
            d_date = d.get("quote_date") or ""
            if d_date > m_date:
                chosen = d
            elif d_date == m_date and m.get("price") is None and d.get("price") is not None:
                chosen = d
            else:
                chosen = m
        else:
            chosen = m or d

        if not chosen:
            continue

        price = chosen.get("price")
        prev_close = chosen.get("prev_close")
        if price is not None:
            with_trade += 1
        change = round(price - prev_close, 4) if (price is not None and prev_close not in {None, 0}) else None
        change_pct = round(price / prev_close - 1, 6) if (price is not None and prev_close not in {None, 0}) else None

        rows.append({
            "ticker": ticker,
            "code": code,
            "market": market,
            "price": price,
            "prev_close": prev_close,
            "change": change,
            "change_pct": change_pct,
            "open": chosen.get("open"),
            "high": chosen.get("high"),
            "low": chosen.get("low"),
            "bid": chosen.get("bid"),
            "ask": chosen.get("ask"),
            "volume_lots": chosen.get("volume_lots"),
            "quote_date": chosen.get("quote_date"),
            "quote_time": chosen.get("quote_time"),
            "price_basis": chosen.get("price_basis"),
            "source": chosen.get("source"),
        })

    if not rows:
        raise RuntimeError("no stock quotes matched forecast.json")

    generated_at = datetime.now(timezone.utc).isoformat()
    if previous and previous.get("rows") == rows:
        generated_at = previous.get("generated_at", generated_at)

    payload = {
        "generated_at": generated_at,
        "timezone": "Asia/Taipei",
        "source": "臺灣證券交易所 MIS / TWSE & TPEX 官方行情",
        "note": "非可執行報價，僅供研究參考；盤中與收盤由 GitHub Actions 定時更新快照。",
        "coverage": {
            "total_forecast": len(forecast),
            "with_quote": len(rows),
            "with_trade_price": with_trade,
        },
        "rows": rows,
    }
    OUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"wrote {OUT_PATH} ({len(rows)} quotes, {with_trade} with trade price)")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"quote fetch failed: {exc}", file=sys.stderr)
        sys.exit(1)
