"""Pattern lab: honest event studies for classic candlestick and regime patterns.

Patterns are measured on completed daily candles with a 7-day forward return.
None of the candlestick patterns below are used by the live strategy unless
their edge survived out-of-sample testing; this table exists to keep that
decision visible instead of hiding it behind a black box.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from .strategy import build_features, rsi, sma


def detect_patterns(daily: pd.DataFrame, funding: pd.Series) -> tuple[pd.DataFrame, list[dict]]:
    df = daily.copy()
    o, h, l, c = df["open"], df["high"], df["low"], df["close"]
    body = (c - o).abs()
    rng = (h - l).replace(0, np.nan)
    upper = h - pd.concat([o, c], axis=1).max(axis=1)
    lower = pd.concat([o, c], axis=1).min(axis=1) - l

    feats = build_features(df, funding)
    df["rsi14"] = rsi(c, 14)
    df["sma100"] = sma(c, 100)
    df["fwd7"] = c.pct_change(7).shift(-7)

    up = c > o
    down = c < o
    prev_up = up.shift(1, fill_value=False).astype(bool)
    prev_down = down.shift(1, fill_value=False).astype(bool)

    signals = {
        "Bullish engulfing": up & prev_down & (c >= o.shift(1)) & (o <= c.shift(1)),
        "Bearish engulfing": down & prev_up & (c <= o.shift(1)) & (o >= c.shift(1)),
        "Hammer": (lower > 2 * body) & (upper < body) & ((body / rng) < 0.35),
        "Shooting star": (upper > 2 * body) & (lower < body) & ((body / rng) < 0.35),
        "Doji": (body / rng) < 0.1,
        "Big up day (>5%)": df["close"].pct_change() > 0.05,
        "Big down day (<-5%)": df["close"].pct_change() < -0.05,
        "RSI overbought (>70)": df["rsi14"] > 70,
        "RSI oversold (<30)": df["rsi14"] < 30,
        "Uptrend regime": feats["long_signal"].fillna(False),
        "Downtrend regime": ((feats["ema_fast"] < feats["ema_slow"]) & (c < feats["sma_trend"])).fillna(False),
        "Funding top quintile": feats["funding_pct"] >= 0.80,
        "Funding bottom quintile": feats["funding_pct"] <= 0.20,
    }

    base = df["fwd7"].dropna()
    base_mean = float(base.mean())
    rows = []
    anchors = {
        "Bullish engulfing": "candlestick",
        "Bearish engulfing": "candlestick",
        "Hammer": "candlestick",
        "Shooting star": "candlestick",
        "Doji": "candlestick",
        "Big up day (>5%)": "momentum",
        "Big down day (<-5%)": "momentum",
        "RSI overbought (>70)": "momentum",
        "RSI oversold (<30)": "mean reversion",
        "Uptrend regime": "trend",
        "Downtrend regime": "trend",
        "Funding top quintile": "funding",
        "Funding bottom quintile": "funding",
    }
    used = {"Uptrend regime", "Downtrend regime", "Funding top quintile"}
    for name, mask in signals.items():
        mask = mask.fillna(False) & df["fwd7"].notna()
        x = df.loc[mask, "fwd7"]
        n = int(len(x))
        mean = float(x.mean()) if n else 0.0
        win = float((x > 0).mean()) if n else 0.0
        edge = mean - base_mean
        if n < 25:
            verdict = "Too few samples to trust"
        elif edge > 0.005 and win >= 0.54:
            verdict = "Positive momentum tailwind"
        elif edge < -0.002:
            verdict = "Negative edge / avoid as long"
        else:
            verdict = "No reliable edge after fees"
        rows.append(
            {
                "name": name,
                "family": anchors[name],
                "samples": n,
                "fwd7_mean": round(mean, 5),
                "fwd7_median": round(float(x.median()), 5) if n else 0.0,
                "win_rate": round(win, 4),
                "base_mean": round(base_mean, 5),
                "edge_vs_base": round(edge, 5),
                "verdict": verdict,
                "used_in_strategy": name in used,
            }
        )
    return df, rows
