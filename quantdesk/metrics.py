"""Performance metrics for daily equity curves and trade episodes."""

from __future__ import annotations

import math
from typing import Iterable

import numpy as np
import pandas as pd

TRADING_DAYS = 365.25


def daily_returns(equity: pd.Series) -> pd.Series:
    return equity.pct_change().replace([np.inf, -np.inf], np.nan).dropna()


def performance(equity: pd.Series) -> dict:
    """Compute metrics from a daily (or regularly spaced) equity series."""
    equity = equity.dropna().astype(float)
    if len(equity) < 2 or equity.iloc[0] <= 0:
        return {
            "final_multiple": 0.0,
            "final_equity": float(equity.iloc[-1]) if len(equity) else 0.0,
            "cagr": -1.0,
            "vol": 0.0,
            "sharpe": 0.0,
            "sortino": 0.0,
            "max_dd": -1.0,
            "calmar": 0.0,
            "start": str(equity.index[0].date()) if len(equity) else None,
            "end": str(equity.index[-1].date()) if len(equity) else None,
        }

    r = daily_returns(equity)
    days = max((equity.index[-1] - equity.index[0]).total_seconds() / 86400.0, 1e-9)
    multiple = float(equity.iloc[-1] / equity.iloc[0])
    cagr = multiple ** (TRADING_DAYS / days) - 1 if multiple > 0 else -1.0
    vol = float(r.std() * math.sqrt(TRADING_DAYS)) if len(r) > 1 else 0.0
    sharpe = float(r.mean() / r.std() * math.sqrt(TRADING_DAYS)) if len(r) > 1 and r.std() > 0 else 0.0
    downside = r[r < 0].std() * math.sqrt(TRADING_DAYS) if len(r) > 1 else 0.0
    sortino = float(r.mean() * TRADING_DAYS / downside) if downside and downside > 0 else 0.0
    dd = equity / equity.cummax() - 1.0
    max_dd = float(dd.min())
    return {
        "final_multiple": round(multiple, 4),
        "final_equity": round(float(equity.iloc[-1]), 4),
        "cagr": round(float(cagr), 6),
        "vol": round(vol, 6),
        "sharpe": round(sharpe, 4),
        "sortino": round(sortino, 4),
        "max_dd": round(max_dd, 6),
        "calmar": round(float(cagr / abs(max_dd)), 4) if max_dd < 0 else None,
        "start": str(equity.index[0].date()),
        "end": str(equity.index[-1].date()),
        "days": round(days, 2),
    }


def yearly_returns(equity: pd.Series) -> list[dict]:
    """Calendar-year returns with the first year based on the starting equity."""
    equity = equity.dropna()
    if equity.empty:
        return []
    year_end = equity.resample("YE").last()
    rows = []
    for i, (ts, val) in enumerate(year_end.items()):
        start_val = float(equity.iloc[0]) if i == 0 else float(year_end.iloc[i - 1])
        rows.append(
            {
                "year": int(ts.year),
                "return": round(val / start_val - 1.0, 6) if start_val else 0.0,
                "equity_end": round(float(val), 4),
            }
        )
    return rows


def drawdown_series(equity: pd.Series) -> pd.Series:
    return equity / equity.cummax() - 1.0


def trade_episode_stats(episodes: Iterable[dict]) -> dict:
    episodes = list(episodes)
    if not episodes:
        return {"closed_episodes": 0, "win_rate": 0.0, "profit_factor": 0.0, "avg_win": 0.0, "avg_loss": 0.0}
    pnls = np.array([float(e.get("return", 0.0)) for e in episodes])
    wins = pnls[pnls > 0]
    losses = pnls[pnls < 0]
    gross_win = float(wins.sum())
    gross_loss = float(-losses.sum())
    return {
        "closed_episodes": len(episodes),
        "wins": int(len(wins)),
        "losses": int(len(losses)),
        "win_rate": round(float((pnls > 0).mean()), 4),
        "profit_factor": round(gross_win / gross_loss, 4) if gross_loss > 0 else None,
        "avg_win": round(float(wins.mean()), 5) if len(wins) else 0.0,
        "avg_loss": round(float(losses.mean()), 5) if len(losses) else 0.0,
        "best": round(float(pnls.max()), 5),
        "worst": round(float(pnls.min()), 5),
    }


def first_hit_time(equity: pd.Series, target_multiple: float) -> dict:
    """When did equity first reach start * target_multiple (daily closes)?"""
    equity = equity.dropna()
    if equity.empty:
        return {"hit": False, "date": None, "days": None}
    start = float(equity.iloc[0])
    hit = equity[equity >= start * target_multiple]
    if hit.empty:
        return {"hit": False, "date": None, "days": None}
    ts = hit.index[0]
    return {
        "hit": True,
        "date": str(ts.date()),
        "days": int((ts - equity.index[0]).days),
        "calendar_days_from_start": str(equity.index[0].date()),
    }
