"""Market data access: Binance Vision research data and Hyperliquid live public data."""

from __future__ import annotations

import csv
import io
import json
import time
import zipfile
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd
import requests

from .config import BARS_PATH, DATA_DIR, FUNDING_PATH, RAW_DIR

BINANCE_VISION = "https://data.binance.vision/data/futures/um/monthly"


def _month_range(start: tuple[int, int], end: tuple[int, int]):
    y, m = start
    while (y, m) <= end:
        yield y, m
        m += 1
        if m == 13:
            y, m = y + 1, 1


def download_dataset(start=(2020, 1), end=(2026, 11), force: bool = False) -> dict:
    """Download Binance USD-M BTCUSDT 1h klines + funding and consolidate to CSV."""
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    if BARS_PATH.exists() and FUNDING_PATH.exists() and not force:
        return {"skipped": True, "reason": "cached CSV already exists"}

    kline_rows: list[str] = []
    funding_rows: list[str] = []
    missing: list[str] = []

    for y, m in _month_range(start, end):
        tag = f"{y}-{m:02d}"
        for kind, store in (("klines", kline_rows), ("fundingRate", funding_rows)):
            if kind == "klines":
                filename = f"BTCUSDT-1h-{tag}.zip"
                url = f"{BINANCE_VISION}/klines/BTCUSDT/1h/{filename}"
            else:
                filename = f"BTCUSDT-fundingRate-{tag}.zip"
                url = f"{BINANCE_VISION}/fundingRate/BTCUSDT/{filename}"
            try:
                res = requests.get(url, timeout=30)
                if res.status_code != 200:
                    missing.append(f"{kind}:{tag}:{res.status_code}")
                    continue
                with zipfile.ZipFile(io.BytesIO(res.content)) as zf:
                    lines = zf.read(zf.namelist()[0]).decode().splitlines()
                if lines and (lines[0].startswith("open_time") or lines[0].startswith("calc_time")):
                    lines = lines[1:]
                store.extend(lines)
            except Exception as exc:  # pragma: no cover - network paths
                missing.append(f"{kind}:{tag}:{type(exc).__name__}")

    if not kline_rows or not funding_rows:
        raise RuntimeError("No market data downloaded; check network access to data.binance.vision")

    with BARS_PATH.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(
            ["open_time", "open", "high", "low", "close", "volume", "quote_volume", "trades", "taker_buy_base", "taker_buy_quote"]
        )
        for line in kline_rows:
            p = line.split(",")
            if len(p) < 11:
                continue
            writer.writerow([int(p[0])] + p[1:6] + p[7:11])

    with FUNDING_PATH.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(["calc_time", "funding_interval_hours", "last_funding_rate"])
        for line in funding_rows:
            p = line.split(",")
            if len(p) >= 3:
                writer.writerow(p[:3])

    manifest = {
        "source": "Binance USD-M Futures Vision (data.binance.vision)",
        "symbol": "BTCUSDT",
        "interval": "1h",
        "start_requested": f"{start[0]}-{start[1]:02d}",
        "end_requested": f"{end[0]}-{end[1]:02d}",
        "bars": len(kline_rows),
        "funding_points": len(funding_rows),
        "missing": missing,
        "downloaded_at": datetime.now(timezone.utc).isoformat(),
    }
    (DATA_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest


@dataclass
class Dataset:
    bars: pd.DataFrame
    funding: pd.Series
    daily: pd.DataFrame


def load_bars(path: Path = BARS_PATH) -> pd.DataFrame:
    df = pd.read_csv(path)
    df["dt"] = pd.to_datetime(df["open_time"], unit="ms", utc=True)
    df = df.set_index("dt").sort_index()
    for col in ("open", "high", "low", "close", "volume", "quote_volume", "taker_buy_quote"):
        if col in df.columns:
            df[col] = pd.to_numeric(df[col], errors="coerce")
    return df.dropna(subset=["open", "high", "low", "close"])


def load_funding(path: Path = FUNDING_PATH) -> pd.Series:
    df = pd.read_csv(path)
    df["dt"] = pd.to_datetime(df["calc_time"], unit="ms", utc=True)
    series = pd.to_numeric(df["last_funding_rate"], errors="coerce")
    series.index = df["dt"]
    return series.dropna().sort_index()


def daily_bars(bars: pd.DataFrame) -> pd.DataFrame:
    daily = bars.resample("1D", label="left", closed="left").agg(
        {"open": "first", "high": "max", "low": "min", "close": "last", "volume": "sum"}
    )
    return daily.dropna(subset=["open", "high", "low", "close"])


def funding_daily(funding: pd.Series) -> pd.Series:
    daily = funding.copy()
    daily.index = daily.index.floor("D")
    return daily.groupby(level=0).sum().sort_index()


def load_dataset(start: str | None = None, end: str | None = None) -> Dataset:
    bars = load_bars()
    funding = load_funding()
    if start is not None:
        bars = bars.loc[start:]
        funding = funding.loc[start:]
    if end is not None:
        bars = bars.loc[:end]
        funding = funding.loc[:end]
    return Dataset(bars=bars, funding=funding, daily=daily_bars(bars))


def dataset_summary(ds: Dataset) -> dict:
    return {
        "source": "Binance USD-M Futures Vision (real historical data)",
        "symbol": "BTCUSDT perpetual",
        "interval": "1h bars / 8h funding",
        "start": ds.bars.index[0].isoformat(),
        "end": ds.bars.index[-1].isoformat(),
        "bars": int(len(ds.bars)),
        "funding_points": int(len(ds.funding)),
        "daily_bars": int(len(ds.daily)),
        "funding_annual_mean": round(float(ds.funding.mean() * 3 * 365.25), 4),
        "missing_hours": int(
            ((ds.bars.index[-1] - ds.bars.index[0]).total_seconds() // 3600 + 1) - len(ds.bars)
        ),
    }


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def ms_to_dt(ms: int) -> datetime:
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc)


def sleep_s(seconds: float) -> None:
    time.sleep(seconds)
