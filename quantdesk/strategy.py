"""Aegis BTC trend + funding-regime strategy.

Core thesis
-----------
1. Crypto trends persist; a fast/slow EMA regime filtered by a 100-day trend
   baseline historically captured most of BTC's upside while skipping part of
   its bear phases.
2. Funding is the cost of crowding. Persistent positive funding in a downtrend
   marks crowded longs and is the only condition under which the strategy takes
   a tactical short (half the long risk budget).
3. Volatility targeting (60-day realised vol) keeps risk roughly constant and
   caps account leverage at 1.5x. No martingale, no averaging down.

All signals are computed on completed UTC daily candles and executed at the
next UTC day open. The same function powers research, paper, and live modes.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pandas as pd

from .config import CANONICAL, StrategyParams
from .data import funding_daily


def ema(series: pd.Series, span: int) -> pd.Series:
    return series.ewm(span=span, adjust=False).mean()


def sma(series: pd.Series, window: int) -> pd.Series:
    return series.rolling(window).mean()


def rsi(series: pd.Series, period: int = 14) -> pd.Series:
    delta = series.diff()
    up = delta.clip(lower=0).ewm(alpha=1 / period, adjust=False).mean()
    down = (-delta.clip(upper=0)).ewm(alpha=1 / period, adjust=False).mean()
    rs = up / down.replace(0, np.nan)
    out = 100 - 100 / (1 + rs)
    # Standard edge cases: no losses => 100, no gains => 0, both zero => 50.
    out = out.where(down > 0, np.where(up > 0, 100.0, 50.0))
    return out.fillna(50.0)


def atr_pct(daily: pd.DataFrame, period: int = 14) -> pd.Series:
    prev_close = daily["close"].shift(1)
    tr = pd.concat(
        [
            daily["high"] - daily["low"],
            (daily["high"] - prev_close).abs(),
            (daily["low"] - prev_close).abs(),
        ],
        axis=1,
    ).max(axis=1)
    return tr.rolling(period).mean() / daily["close"]


def build_features(
    daily: pd.DataFrame,
    funding: pd.Series,
    params: StrategyParams = CANONICAL,
) -> pd.DataFrame:
    """Compute all daily features and the next-day target weight.

    Output weight on date D is the weight to hold during day D, computed from
    information available at the close of day D-1 (weights are shifted once).
    """
    df = daily.copy()
    if len(df) == 0:
        return df

    f_daily = funding_daily(funding)
    close = df["close"].astype(float)

    df["ema_fast"] = ema(close, params.ema_fast)
    df["ema_slow"] = ema(close, params.ema_slow)
    df["sma_trend"] = sma(close, params.sma_trend)
    df["rsi14"] = rsi(close, 14)
    df["atr_pct"] = atr_pct(df, 14)

    f_aligned = f_daily.reindex(df.index).fillna(0.0)
    df["funding_daily"] = f_aligned
    df["funding_7d"] = f_aligned.rolling(params.funding_lookback_days).sum()
    min_rank = min(params.funding_rank_min, max(20, len(df) // 3))
    df["funding_pct"] = df["funding_7d"].rolling(
        params.funding_rank_window, min_periods=min_rank
    ).rank(pct=True)

    log_ret = np.log(close / close.shift(1))
    df["rv"] = log_ret.rolling(params.vol_lookback).std() * math.sqrt(365.25)
    df["rv"] = df["rv"].clip(lower=0.05)

    long_ok = (df["ema_fast"] > df["ema_slow"]) & (close > df["sma_trend"])
    downtrend = (df["ema_fast"] < df["ema_slow"]) & (close < df["sma_trend"])
    short_ok = downtrend & (df["funding_pct"] >= params.short_funding_pct)

    df["long_signal"] = long_ok.fillna(False).astype(bool)
    df["short_signal"] = short_ok.fillna(False).astype(bool)

    raw_signal = np.where(df["long_signal"], 1.0, np.where(df["short_signal"], -params.short_size, 0.0))
    df["signal"] = raw_signal
    scale = (params.target_vol / df["rv"]).clip(params.min_scale, params.max_leverage)
    scale = scale.where(df["rv"].notna(), 0.0)
    df["scale"] = scale
    df["weight_signal_day"] = df["signal"] * df["scale"]
    # Signal known at close of D-1 -> position held during D.
    df["weight"] = df["weight_signal_day"].shift(1).fillna(0.0)

    return df


def _clean_number(value: Any, digits: int = 4):
    try:
        value = float(value)
    except (TypeError, ValueError):
        return None
    if math.isnan(value) or math.isinf(value):
        return None
    return round(value, digits)


def explain_row(row: pd.Series, params: StrategyParams = CANONICAL) -> dict:
    """Convert the latest completed daily feature row into a UI/API signal."""
    close = float(row["close"])
    weight = float(row.get("weight", 0.0) or 0.0)
    signal = float(row.get("signal", 0.0) or 0.0)
    scale = float(row.get("scale", 0.0) or 0.0)

    if signal > 0:
        stance = "LONG"
        title = "Long BTC"
    elif signal < 0:
        stance = "SHORT"
        title = "Tactical short BTC"
    else:
        stance = "FLAT"
        title = "Stay flat"

    reasons: list[dict] = []
    fast_above = bool(row.get("ema_fast", np.nan) > row.get("ema_slow", np.nan))
    above_trend = bool(close > row.get("sma_trend", np.nan))

    if fast_above:
        reasons.append({"check": "Momentum", "pass": True, "detail": f"EMA{params.ema_fast} is above EMA{params.ema_slow}"})
    else:
        reasons.append({"check": "Momentum", "pass": False, "detail": f"EMA{params.ema_fast} is below EMA{params.ema_slow}"})

    if above_trend:
        reasons.append({"check": "Trend filter", "pass": True, "detail": f"Price is above the {params.sma_trend}-day average"})
    else:
        reasons.append({"check": "Trend filter", "pass": False, "detail": f"Price is below the {params.sma_trend}-day average"})

    funding_pct = _clean_number(row.get("funding_pct"), 3)
    funding_7d = _clean_number(row.get("funding_7d"), 6)
    short_gate = funding_pct is not None and funding_pct >= params.short_funding_pct
    reasons.append(
        {
            "check": "Funding crowding",
            "pass": short_gate if not (fast_above and above_trend) else None,
            "detail": (
                f"7-day funding percentile {funding_pct:.0%}; short gate is >= {params.short_funding_pct:.0%}"
                if funding_pct is not None
                else "Funding history still warming up; shorts disabled"
            ),
        }
    )

    if stance == "LONG":
        rationale = (
            f"Uptrend confirmed: EMA{params.ema_fast} > EMA{params.ema_slow} and price > "
            f"{params.sma_trend}d SMA. Volatility sizing targets {params.target_vol:.0%} annualised risk "
            f"with a {scale:.2f}x notional weight (cap {params.max_leverage:.1f}x)."
        )
    elif stance == "SHORT":
        rationale = (
            f"Confirmed downtrend plus crowded-long funding (percentile >= {params.short_funding_pct:.0%}). "
            f"Tactical short at {abs(params.short_size):.0%} of the long risk budget, scaled to {scale:.2f}x."
        )
    else:
        if fast_above and not above_trend:
            rationale = "Momentum has improved but price is still below the long-term trend baseline. No entry."
        elif not fast_above and above_trend:
            rationale = "Price is above the long-term baseline but short-term momentum has rolled over. No entry."
        elif not fast_above and not above_trend and not short_gate:
            rationale = "Downtrend is active but funding is not crowded enough to justify a short. Stay flat and preserve capital."
        else:
            rationale = "No qualified setup. Staying flat is a position."

    return {
        "as_of": str(pd.Timestamp(row.name).date()),
        "stance": stance,
        "title": title,
        "price": _clean_number(close, 2),
        "weight": _clean_number(weight, 4),
        "signal": _clean_number(signal, 3),
        "scale": _clean_number(scale, 4),
        "ema_fast": _clean_number(row.get("ema_fast"), 2),
        "ema_slow": _clean_number(row.get("ema_slow"), 2),
        "sma_trend": _clean_number(row.get("sma_trend"), 2),
        "rsi14": _clean_number(row.get("rsi14"), 1),
        "rv": _clean_number(row.get("rv"), 4),
        "funding_7d": funding_7d,
        "funding_pct": funding_pct,
        "rationale": rationale,
        "checks": reasons,
    }


def latest_signal(
    bars: pd.DataFrame,
    funding: pd.Series,
    params: StrategyParams = CANONICAL,
    daily: pd.DataFrame | None = None,
) -> tuple[dict, pd.DataFrame]:
    """Compute features and the signal for the next trading day.

    `daily` should contain completed UTC daily candles only. If omitted it is
    built from `bars` (which should also contain completed candles only when
    used for live decisions).
    """
    if daily is None:
        daily = bars.resample("1D", label="left", closed="left").agg(
            {"open": "first", "high": "max", "low": "min", "close": "last", "volume": "sum"}
        ).dropna(subset=["open", "high", "low", "close"])
    feats = build_features(daily, funding, params)
    # The most recent row's `weight` was computed from the prior day and is
    # already the target for the current day. For an actionable "next" signal,
    # use the newest row's signal * scale (today's close -> tomorrow).
    last = feats.iloc[-1]
    actionable = last.copy()
    actionable["weight"] = float(last["weight_signal_day"])
    # explain_row reads `weight` and `signal`; signal/scale are already set for tomorrow.
    actionable["signal"] = float(last["signal"])
    sig = explain_row(actionable, params)
    sig["as_of"] = str(pd.Timestamp(feats.index[-1]).date())
    sig["execution"] = "Next UTC day open (00:00 UTC)"
    return sig, feats


def describe_strategy(params: StrategyParams = CANONICAL) -> dict:
    return {
        "name": "Aegis BTC Trend + Funding Squeeze",
        "version": "1.0",
        "venue": "Hyperliquid BTC perpetual (paper by default; live gated)",
        "timeframe": "Daily signal, executed at next 00:00 UTC open",
        "params": params.to_dict(),
        "fees_modeled": {
            "taker": 0.00045,
            "slippage": 0.0002,
            "round_trip": params.fee_rate,
            "funding": "Real 8h historical funding in backtest; hourly Hyperliquid funding in paper/live",
        },
        "rules": [
            {
                "name": "Long regime",
                "detail": f"EMA{params.ema_fast} > EMA{params.ema_slow} AND close > SMA{params.sma_trend} -> long.",
            },
            {
                "name": "Short gate",
                "detail": (
                    f"EMA{params.ema_fast} < EMA{params.ema_slow} AND close < SMA{params.sma_trend} AND "
                    f"7-day funding percentile >= {params.short_funding_pct:.0%} -> tactical short at "
                    f"{params.short_size:.0%} size. Otherwise flat."
                ),
            },
            {
                "name": "Volatility targeting",
                "detail": (
                    f"Scale = clip({params.target_vol:.0%} / {params.vol_lookback}d realised vol, "
                    f"{params.min_scale:.2f}, {params.max_leverage:.2f}). Risk is sized, not predicted."
                ),
            },
            {
                "name": "Execution",
                "detail": "Daily rebalance toward target notional when the exchange minimum allows; signal flips always execute.",
            },
            {
                "name": "Hard limits",
                "detail": "No averaging down, no martingale, max 1.5x account leverage, kill-switch file + explicit live confirmation.",
            },
        ],
        "excluded": [
            "Candlestick patterns (engulfing, hammer, shooting star): tested, no reliable edge after fees.",
            "RSI mean-reversion (buy oversold / short overbought): negative expectancy on BTC 2020-2026.",
            "Always-on short bias: funding carry does not compensate for BTC's upward drift.",
            "Unconditional trend shorts: weak edge; shorts only with crowded-long funding confirmation.",
        ],
    }
