"""Block-bootstrap Monte Carlo on realised daily strategy returns.

This is a risk-of-ruin illustration, not a forecast. Bootstrapping historical
returns assumes the future resembles the past, which is the central
uncertainty backtests cannot remove.
"""

from __future__ import annotations

import math

import numpy as np

TARGET_EQUITY = 100.0
START_EQUITY = 10.0
TRADING_DAYS = 365


def _block_indices(
    rng: np.random.Generator, horizon: int, block: int, n_data: int
) -> np.ndarray:
    blocks = int(math.ceil(horizon / block))
    starts = rng.integers(0, n_data, size=blocks)
    idx = np.concatenate([(s + np.arange(block)) % n_data for s in starts])
    return idx[:horizon]


def monte_carlo(
    daily_returns: np.ndarray,
    starting_equity: float = START_EQUITY,
    target: float = TARGET_EQUITY,
    paths: int = 4000,
    block_days: int = 21,
    seed: int = 20261218,
    horizons: tuple[int, ...] = (1, 2, 3, 5),
) -> dict:
    """Simulate equity paths and estimate first-hit odds for the target."""
    r = np.asarray(daily_returns, dtype=float)
    r = r[np.isfinite(r)]
    if len(r) < 30:
        return {"paths": 0, "horizons": [], "note": "Not enough daily returns for Monte Carlo."}

    rng = np.random.default_rng(seed)
    max_days = max(horizons) * TRADING_DAYS
    # Pre-generate all paths: (paths, max_days)
    sims = np.empty((paths, max_days), dtype=np.float64)
    for p in range(paths):
        idx = _block_indices(rng, max_days, block_days, len(r))
        sims[p] = r[idx]

    log_growth = np.log1p(np.clip(sims, -0.999, None)).cumsum(axis=1)
    equity = starting_equity * np.exp(log_growth)
    target_mult = target / starting_equity
    peak = np.maximum.accumulate(equity, axis=1)
    dd = equity / np.maximum(peak, 1e-12) - 1.0

    rows = []
    for years in horizons:
        d = years * TRADING_DAYS
        eq = equity[:, :d]
        reached = (eq >= target).any(axis=1)
        ruin = (eq <= starting_equity * 0.10).any(axis=1)
        first = np.where((eq >= target).any(axis=1), (eq >= target).argmax(axis=1), -1)
        first_days = first[first >= 0]
        rows.append(
            {
                "years": years,
                "p_hit_target": round(float(reached.mean()), 4),
                "p_lose_90pct": round(float(ruin.mean()), 4),
                "median_final": round(float(np.median(eq[:, -1])), 2),
                "p10_final": round(float(np.percentile(eq[:, -1], 10)), 2),
                "p90_final": round(float(np.percentile(eq[:, -1], 90)), 2),
                "median_max_dd": round(float(np.median(dd[:, :d].min(axis=1))), 4),
                "p_hit_within_days_median": int(np.median(first_days)) if len(first_days) else None,
            }
        )
    return {
        "paths": paths,
        "block_days": block_days,
        "seed": seed,
        "starting_equity": starting_equity,
        "target": target,
        "horizons": rows,
        "note": (
            "Block bootstrap of the backtest's daily returns. Historical returns assume the future "
            "resembles the past; it does not. Odds are illustrative, not promises."
        ),
    }
