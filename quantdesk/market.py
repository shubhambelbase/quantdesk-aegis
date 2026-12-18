"""Read-only Hyperliquid public market data for signals, paper, and dashboards.

Uses only public `info` endpoints. No keys, no signing, no orders.
"""

from __future__ import annotations

import json
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pandas as pd
import requests

from .config import MARKET_CACHE_PATH

INFO_URLS = {
    "mainnet": "https://api.hyperliquid.xyz/info",
    "testnet": "https://api.hyperliquid-testnet.xyz/info",
}
EXCHANGE_URLS = {
    "mainnet": "https://api.hyperliquid.xyz/exchange",
    "testnet": "https://api.hyperliquid-testnet.xyz/exchange",
}
PUBLIC_RATE_LIMIT_NOTE = "Public info endpoint; cached locally to respect Hyperliquid rate limits."


class MarketDataError(RuntimeError):
    pass


def now_ms() -> int:
    return int(time.time() * 1000)


def iso_from_ms(ms: int | float) -> str:
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc).isoformat()


def hl_info(network: str, payload: dict, timeout: float = 20.0) -> Any:
    url = INFO_URLS.get(network, INFO_URLS["mainnet"])
    try:
        res = requests.post(url, json=payload, timeout=timeout)
    except requests.RequestException as exc:
        raise MarketDataError(f"Hyperliquid info request failed ({network}): {type(exc).__name__}") from exc
    if res.status_code != 200:
        raise MarketDataError(f"Hyperliquid info HTTP {res.status_code} for {payload.get('type')}")
    try:
        return res.json()
    except ValueError as exc:
        raise MarketDataError("Hyperliquid returned non-JSON response") from exc


def fetch_l2_mid(network: str = "mainnet", coin: str = "BTC") -> dict:
    book = hl_info(network, {"type": "l2Book", "coin": coin})
    try:
        bid = float(book["levels"][0][0]["px"])
        ask = float(book["levels"][1][0]["px"])
        t = int(book.get("time") or now_ms())
    except (KeyError, IndexError, TypeError, ValueError) as exc:
        raise MarketDataError("Unexpected l2Book response") from exc
    if bid <= 0 or ask <= 0 or ask < bid:
        raise MarketDataError("Invalid Hyperliquid book")
    return {
        "bid": bid,
        "ask": ask,
        "mid": (bid + ask) / 2.0,
        "spread_bps": (ask - bid) / ((ask + bid) / 2.0) * 10000.0,
        "time_ms": t,
    }


def fetch_daily_candles(network: str = "mainnet", coin: str = "BTC", days: int = 500, now_ms_value: int | None = None) -> pd.DataFrame:
    """Completed UTC daily candles only (the in-progress day is excluded)."""
    now = now_ms_value or now_ms()
    today = datetime.fromtimestamp(now / 1000, tz=timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    start = int(today.timestamp() * 1000) - days * 86_400_000
    raw = hl_info(network, {"type": "candleSnapshot", "req": {"coin": coin, "interval": "1d", "startTime": start, "endTime": now}})
    if not isinstance(raw, list) or not raw:
        raise MarketDataError("No candles returned by Hyperliquid")
    rows = []
    for c in raw:
        try:
            t = int(c["t"])
        except (KeyError, TypeError, ValueError):
            continue
        # Exclude the candle still forming today.
        if t >= int(today.timestamp() * 1000):
            continue
        rows.append(
            {
                "dt": pd.Timestamp(t, unit="ms", tz="UTC"),
                "open": float(c["o"]),
                "high": float(c["h"]),
                "low": float(c["l"]),
                "close": float(c["c"]),
                "volume": float(c.get("v", 0.0)),
            }
        )
    if not rows:
        raise MarketDataError("No completed daily candles available")
    df = pd.DataFrame(rows).drop_duplicates(subset="dt").sort_values("dt").set_index("dt")
    return df.dropna(subset=["open", "high", "low", "close"])


def fetch_funding_history(network: str = "mainnet", coin: str = "BTC", days: int = 405, now_ms_value: int | None = None) -> pd.Series:
    """Hourly Hyperliquid funding, paginated since the endpoint caps at 500 rows."""
    now = now_ms_value or now_ms()
    cursor = int(now - days * 86_400_000)
    merged: dict[int, float] = {}
    pages = 0
    while cursor < now and pages < 40:
        page = hl_info(
            network,
            {"type": "fundingHistory", "coin": coin, "startTime": cursor, "endTime": now},
            timeout=30.0,
        )
        if not isinstance(page, list) or not page:
            break
        last_t = cursor
        for item in page:
            try:
                t = int(item["time"])
                rate = float(item["fundingRate"])
            except (KeyError, TypeError, ValueError):
                continue
            merged[t] = rate
            last_t = max(last_t, t)
        pages += 1
        if last_t < cursor:
            break
        cursor = last_t + 1
        if len(page) < 500:
            break
    if not merged:
        raise MarketDataError("No funding history returned by Hyperliquid")
    s = pd.Series(merged)
    s.index = pd.to_datetime(s.index, unit="ms", utc=True)
    s = s.sort_index()
    s.index.name = "dt"
    return s


@dataclass
class LiveMarket:
    network: str
    coin: str
    fetched_at_ms: int
    mark: float
    bid: float
    ask: float
    spread_bps: float
    daily: pd.DataFrame
    funding: pd.Series


def fetch_live_market(network: str = "mainnet", coin: str = "BTC", now_ms_value: int | None = None) -> LiveMarket:
    now = now_ms_value or now_ms()
    quote = fetch_l2_mid(network, coin)
    daily = fetch_daily_candles(network, coin, days=500, now_ms_value=now)
    funding = fetch_funding_history(network, coin, days=405, now_ms_value=now)
    return LiveMarket(
        network=network,
        coin=coin,
        fetched_at_ms=now,
        mark=float(quote["mid"]),
        bid=float(quote["bid"]),
        ask=float(quote["ask"]),
        spread_bps=float(quote["spread_bps"]),
        daily=daily,
        funding=funding,
    )


def market_snapshot_dict(market: LiveMarket) -> dict:
    """Compact, JSON-safe view of live market data for API / UI."""
    last_close = float(market.daily["close"].iloc[-1])
    first_close = float(market.daily["close"].iloc[0])
    return {
        "network": market.network,
        "coin": market.coin,
        "fetched_at": iso_from_ms(market.fetched_at_ms),
        "fetched_at_ms": market.fetched_at_ms,
        "mark": round(market.mark, 2),
        "bid": round(market.bid, 2),
        "ask": round(market.ask, 2),
        "spread_bps": round(market.spread_bps, 2),
        "last_completed_daily_close": round(last_close, 2),
        "last_completed_daily_date": str(market.daily.index[-1].date()),
        "daily_candles": int(len(market.daily)),
        "funding_points": int(len(market.funding)),
        "funding_latest_hourly": round(float(market.funding.iloc[-1]), 8),
        "funding_annualized_latest": round(float(market.funding.iloc[-1]) * 24 * 365.25, 4),
        "trailing_drawdown_from_500d_high": round(last_close / float(market.daily["close"].max()) - 1.0, 4),
        "period_return_since_first_daily": round(last_close / first_close - 1.0, 4),
        "daily": [
            {
                "date": str(ts.date()),
                "open": round(float(row["open"]), 2),
                "high": round(float(row["high"]), 2),
                "low": round(float(row["low"]), 2),
                "close": round(float(row["close"]), 2),
            }
            for ts, row in market.daily.iterrows()
        ],
    }


def save_market_cache(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload), encoding="utf-8")


def load_market_cache(path: Path = MARKET_CACHE_PATH, ttl_s: int = 600) -> dict | None:
    try:
        if not path.exists():
            return None
        payload = json.loads(path.read_text(encoding="utf-8"))
        if time.time() * 1000 - int(payload.get("fetched_at_ms", 0)) > ttl_s * 1000:
            return None
        return payload
    except (OSError, ValueError):
        return None
