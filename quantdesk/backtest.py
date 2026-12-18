"""Event-driven backtester: next-open execution, fees, slippage, real funding.

Accounting model
----------------
* Equity is marked in USDC. A signed BTC unit position (`units`) is held.
* A target weight w means: target notional = w * current equity.
  w = +1.0 -> long 1x equity; w = -0.5 -> short 0.5x equity.
* Signals are computed on completed daily candles and executed at the next
  00:00 UTC open. Fees and slippage are charged on traded notional.
* Funding is charged/received at every historical funding timestamp.
* No look-ahead: only information from the prior daily close is used.
"""

from __future__ import annotations

import math
from dataclasses import replace
from datetime import datetime, timezone

import numpy as np
import pandas as pd

from .config import CANONICAL, FEE_RATE, StrategyParams
from .data import Dataset
from .metrics import (
    daily_returns,
    drawdown_series,
    first_hit_time,
    performance,
    trade_episode_stats,
    yearly_returns,
)
from .montecarlo import monte_carlo
from .patterns import detect_patterns
from .strategy import build_features, describe_strategy


class MarketArrays:
    """Hourly arrays plus funding aligned to each bar open; built once."""

    def __init__(self, ds: Dataset):
        bars = ds.bars
        self.ts = (bars.index.view("int64") // 1_000_000).astype("int64")
        self.opens = bars["open"].to_numpy(dtype=float)
        self.closes = bars["close"].to_numpy(dtype=float)
        self.hours = bars.index.hour.to_numpy()
        self.n = len(bars)

        fund = ds.funding.copy()
        fund.index = pd.DatetimeIndex(fund.index).floor("h").tz_convert("UTC")
        fund = fund.groupby(level=0).sum()
        aligned = fund.reindex(bars.index).fillna(0.0)
        self.funding = aligned.to_numpy(dtype=float)
        self.day_last_hour = bars.index.hour.to_numpy() == 23
        self.daily_index = bars.index[self.day_last_hour].normalize()
        self.bars_index = bars.index


def _target_map(feats: pd.DataFrame) -> dict[int, float]:
    out: dict[int, float] = {}
    for ts, w in feats["weight"].items():
        if pd.isna(w):
            continue
        out[int(pd.Timestamp(ts).value // 1_000_000)] = float(w)
    return out


def run_backtest(
    ma: MarketArrays,
    feats: pd.DataFrame,
    starting_equity: float = 10.0,
    min_order: float = 0.0,
    rebalance_band: float = 0.0,
    fee_rate: float = FEE_RATE,
    record_trades: bool = True,
) -> dict:
    """Run the event loop on hourly bars and return daily equity + stats."""
    target_map = _target_map(feats)
    ts_arr, opens, closes, funding, day_last = ma.ts, ma.opens, ma.closes, ma.funding, ma.day_last_hour

    equity = float(starting_equity)
    units = 0.0
    prev_close: float | None = None
    fees_paid = 0.0
    funding_paid = 0.0
    turnover = 0.0
    trade_count = 0

    daily_ts: list[int] = []
    daily_eq: list[float] = []
    daily_units: list[float] = []
    daily_weight: list[float] = []
    trades: list[dict] = []
    episodes: list[dict] = []
    episode: dict | None = None
    peak = equity
    max_dd_live = 0.0
    long_bars = short_bars = flat_bars = 0

    for i in range(ma.n):
        px_open = opens[i]
        if prev_close is not None and units != 0.0:
            equity += units * (px_open - prev_close)

        fr = funding[i]
        if units != 0.0 and fr != 0.0:
            amt = units * px_open * fr
            equity -= amt
            funding_paid += amt

        w = target_map.get(int(ts_arr[i]))
        if w is not None and equity > 0.0:
            desired = w * equity / px_open
            dq = desired - units
            trade_value = abs(dq) * px_open
            old_sign = 0 if abs(units) < 1e-12 else (1 if units > 0 else -1)
            new_sign = 0 if abs(desired) < 1e-12 else (1 if desired > 0 else -1)

            eps = 1e-9
            # Decide whether the order is executable under the minimum-size rule.
            if old_sign == new_sign and old_sign != 0:
                # Same side: resize only when drift exceeds max(min order, band).
                do_trade = trade_value > max(rebalance_band * equity, 1e-6) and trade_value >= min_order - eps
            elif new_sign == 0:
                # Closing to flat is always modelled as executable (reduce-only).
                do_trade = old_sign != 0
            else:
                # Opening or flipping requires both legs to satisfy the minimum.
                do_trade = (
                    trade_value >= max(min_order, 1e-6) - eps
                    and abs(desired) * px_open >= max(min_order, 1e-6) - eps
                )

            if do_trade:
                equity_before = equity
                fee = trade_value * fee_rate
                # Episode bookkeeping for closed round trips.
                if old_sign != 0 and old_sign != new_sign and episode is not None:
                    ep = dict(episode)
                    ep.update(
                        {
                            "exit_date": datetime.fromtimestamp(int(ts_arr[i]) / 1000, tz=timezone.utc).date().isoformat(),
                            "return": equity_before / ep["start_equity"] - 1.0,
                            "fees_in_episode": fees_paid - ep["fee_mark"],
                        }
                    )
                    episodes.append(ep)
                    episode = None
                if new_sign != 0 and old_sign != new_sign:
                    episode = {
                        "side": "LONG" if new_sign > 0 else "SHORT",
                        "entry_date": datetime.fromtimestamp(int(ts_arr[i]) / 1000, tz=timezone.utc).date().isoformat(),
                        "entry_price": round(float(px_open), 2),
                        "start_equity": equity_before - fee,
                        "fee_mark": fees_paid + fee,
                    }

                old_units = units
                held = abs(old_units) * px_open
                old_weight = (1 if old_units > 0 else -1) * held / equity_before if old_units else 0.0
                new_weight = desired * px_open / equity_before
                equity -= fee
                fees_paid += fee
                units = desired
                trade_count += 1
                turnover += trade_value
                if record_trades and len(trades) < 5000:
                    if w == 0 and old_sign != 0:
                        action = "CLOSE " + ("LONG" if old_sign > 0 else "SHORT")
                    elif old_sign == 0:
                        action = "OPEN " + ("LONG" if new_sign > 0 else "SHORT")
                    elif old_sign != new_sign:
                        action = "FLIP TO " + ("LONG" if new_sign > 0 else "SHORT")
                    elif new_sign * dq > 0:
                        action = "SCALE UP"
                    else:
                        action = "SCALE DOWN"
                    trades.append(
                        {
                            "time": datetime.fromtimestamp(int(ts_arr[i]) / 1000, tz=timezone.utc).isoformat(),
                            "action": action,
                            "from_weight": round(float(old_weight), 4),
                            "target_weight": round(float(new_weight), 4),
                            "price": round(float(px_open), 2),
                            "size_btc": round(float(dq), 6),
                            "notional": round(float(trade_value), 4),
                            "fee": round(float(fee), 3),
                            "equity_after": round(float(equity), 4),
                        }
                    )

        if units != 0.0:
            equity += units * (closes[i] - px_open)
        prev_close = closes[i]

        if units > 1e-12:
            long_bars += 1
            peak = max(peak, equity)
            max_dd_live = min(max_dd_live, equity / peak - 1.0)
        elif units < -1e-12:
            short_bars += 1
            peak = max(peak, equity)
            max_dd_live = min(max_dd_live, equity / peak - 1.0)
        else:
            flat_bars += 1

        if day_last[i] or i == ma.n - 1:
            daily_ts.append(int(ts_arr[i]))
            daily_eq.append(float(equity))
            daily_units.append(float(units))
            daily_weight.append(
                round(float(units * closes[i] / equity), 4) if equity > 0 else 0.0
            )

    idx = pd.to_datetime(pd.Series(daily_ts), unit="ms", utc=True)
    eq = pd.Series(daily_eq, index=idx, dtype=float)
    eq.index.name = "dt"
    metrics = performance(eq)
    metrics.update(
        {
            "trades": trade_count,
            "fees_paid": round(float(fees_paid), 4),
            "funding_paid": round(float(funding_paid), 4),
            "turnover_multiple": round(float(turnover / starting_equity), 2),
            **trade_episode_stats(episodes),
            "long_share": round(long_bars / ma.n, 4),
            "short_share": round(short_bars / ma.n, 4),
            "flat_share": round(flat_bars / ma.n, 4),
            "first_hit_100": first_hit_time(eq, 10.0),
            "starting_equity": starting_equity,
        }
    )
    if eq.iloc[0] != starting_equity:
        # performance() uses first daily close; normalise multiple to starting capital.
        metrics["final_multiple"] = round(float(equity / starting_equity), 4)
        metrics["final_equity"] = round(float(equity), 4)

    curve = [
        [int(ts), round(float(val), 4)]
        for ts, val in zip(pd.to_datetime(pd.Series(daily_ts), unit="ms", utc=True).astype("int64") // 1_000_000, daily_eq)
    ]
    dd = drawdown_series(eq)
    dd_curve = [[int(t), round(float(v), 5)] for t, v in zip(eq.index.astype("int64") // 1_000_000, dd)]

    return {
        "metrics": metrics,
        "equity": eq,
        "curve": curve,
        "drawdown_curve": dd_curve,
        "yearly": yearly_returns(eq),
        "trades": trades[-80:][::-1],
        "episodes": episodes,
        "open_episode": episode,
    }


def buy_and_hold(ds: Dataset, starting_equity: float = 10.0) -> dict:
    daily = ds.daily
    close = daily["close"].astype(float)
    eq = starting_equity * close / close.iloc[0]
    eq.index = pd.DatetimeIndex(eq.index).tz_convert("UTC") + pd.Timedelta(hours=23)
    m = performance(eq)
    m["first_hit_100"] = first_hit_time(eq, 10.0)
    m["label"] = "BTC spot buy & hold (no fees, no funding)"
    return {
        "metrics": m,
        "curve": [[int(t), round(float(v), 4)] for t, v in zip(eq.index.astype("int64") // 1_000_000, eq.to_numpy())],
        "yearly": yearly_returns(eq),
    }


def _slice_metrics(eq: pd.Series, periods: list[tuple[str, str, str]]) -> list[dict]:
    out = []
    for label, start, end in periods:
        part = eq.loc[start:end]
        m = performance(part)
        m["label"] = label
        m["period"] = f"{start[:7]} to {end[:7]}"
        out.append(m)
    return out


def _canonical_periods(eq: pd.Series, starting_equity: float) -> list[dict]:
    # First period starts at first non-warmup day of equity; all use the same explicit windows.
    periods = [
        ("Train / design", "2020-01-01", "2022-12-31"),
        ("Validation", "2023-01-01", "2024-12-31"),
        ("Out-of-sample", "2025-01-01", "2026-12-31"),
        ("Full history", "2020-01-01", "2026-12-31"),
    ]
    return _slice_metrics(eq, periods)


def run_sensitivity(ds: Dataset, canonical: StrategyParams = CANONICAL) -> list[dict]:
    grid: list[tuple[str, str, dict]] = [
        ("EMA pair", "8 / 24", {"ema_fast": 8, "ema_slow": 24}),
        ("EMA pair", "10 / 30 (chosen)", {}),
        ("EMA pair", "12 / 36", {"ema_fast": 12, "ema_slow": 36}),
        ("EMA pair", "10 / 40", {"ema_fast": 10, "ema_slow": 40}),
        ("Trend SMA", "50 days", {"sma_trend": 50}),
        ("Trend SMA", "100 days (chosen)", {}),
        ("Trend SMA", "150 days", {"sma_trend": 150}),
        ("Trend SMA", "200 days", {"sma_trend": 200}),
        ("Target vol", "35%", {"target_vol": 0.35}),
        ("Target vol", "45%", {"target_vol": 0.45}),
        ("Target vol", "60% (chosen)", {}),
        ("Target vol", "75%", {"target_vol": 0.75}),
        ("Max leverage", "1.0x", {"max_leverage": 1.0}),
        ("Max leverage", "1.25x", {"max_leverage": 1.25}),
        ("Max leverage", "1.5x (chosen)", {}),
        ("Max leverage", "2.0x", {"max_leverage": 2.0}),
        ("Short size", "0% (long only)", {"short_size": 0.0}),
        ("Short size", "25%", {"short_size": 0.25}),
        ("Short size", "50% (chosen)", {}),
        ("Short gate", "Funding pct >= 70%", {"short_funding_pct": 0.70}),
        ("Short gate", "Funding pct >= 80% (chosen)", {}),
        ("Short gate", "Funding pct >= 90%", {"short_funding_pct": 0.90}),
    ]
    ma = MarketArrays(ds)
    rows = []
    seen: set[tuple] = set()
    for dim, label, changes in grid:
        params = replace(canonical, **changes)
        key = tuple(sorted(params.to_dict().items()))
        if key in seen:
            # Identical to an earlier run (e.g. duplicate "chosen" rows with different labels); still show row.
            pass
        seen.add(key)
        feats = build_features(ds.daily, ds.funding, params)
        res = run_backtest(ma, feats, starting_equity=10.0, fee_rate=params.fee_rate, record_trades=False)
        m = res["metrics"]
        rows.append(
            {
                "dimension": dim,
                "label": label,
                "is_canonical": "(chosen)" in label,
                "final_multiple": m["final_multiple"],
                "cagr": m["cagr"],
                "sharpe": m["sharpe"],
                "max_dd": m["max_dd"],
                "trades": m["trades"],
            }
        )
    return rows


def run_cost_stress(ds: Dataset, canonical: StrategyParams = CANONICAL) -> list[dict]:
    ma = MarketArrays(ds)
    feats = build_features(ds.daily, ds.funding, canonical)
    rows = []
    for label, fee in [
        ("Maker-like (0.045% all-in)", 0.00045),
        ("Base: 0.045% taker + 0.020% slip", 0.00065),
        ("Stress: 0.120% all-in", 0.0012),
        ("Severe: 0.250% all-in", 0.0025),
    ]:
        res = run_backtest(ma, feats, starting_equity=10.0, fee_rate=fee, record_trades=False)
        m = res["metrics"]
        rows.append(
            {
                "label": label,
                "fee_rate": fee,
                "final_multiple": m["final_multiple"],
                "cagr": m["cagr"],
                "sharpe": m["sharpe"],
                "max_dd": m["max_dd"],
                "fees_paid": m["fees_paid"],
            }
        )
    return rows


def build_full_report(ds: Dataset, params: StrategyParams = CANONICAL) -> dict:
    ma = MarketArrays(ds)
    feats = build_features(ds.daily, ds.funding, params)

    ideal = run_backtest(ma, feats, starting_equity=10.0, min_order=0.0, fee_rate=params.fee_rate)
    constrained = run_backtest(ma, feats, starting_equity=10.0, min_order=10.0, fee_rate=params.fee_rate)
    bh = buy_and_hold(ds, starting_equity=10.0)
    _, pattern_rows = detect_patterns(ds.daily, ds.funding)

    ideal_m = ideal["metrics"]
    constrained_m = constrained["metrics"]
    bh_m = bh["metrics"]

    def pack(res: dict, extra: dict | None = None) -> dict:
        out = {
            "metrics": res["metrics"],
            "curve": res["curve"],
            "drawdown_curve": res["drawdown_curve"],
            "yearly": res["yearly"],
            "trades": res["trades"],
            "open_episode": res["open_episode"],
            "subperiods": _canonical_periods(res["equity"], 10.0),
        }
        if extra:
            out.update(extra)
        return out

    # Monte Carlo on ideal daily returns; seed fixed for reproducible UI numbers.
    d_ret = daily_returns(ideal["equity"]).to_numpy(dtype=float)
    mc = monte_carlo(d_ret, starting_equity=10.0, target=100.0, paths=5000, block_days=21)

    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "data": {
            "source": "Binance USD-M Futures Vision (real historical data)",
            "symbol": "BTCUSDT perpetual",
            "bars": int(len(ds.bars)),
            "funding_points": int(len(ds.funding)),
            "start": ds.bars.index[0].isoformat(),
            "end": ds.bars.index[-1].isoformat(),
            "fee_rate": params.fee_rate,
        },
        "strategy": describe_strategy(params),
        "canonical": pack(ideal),
        "constrained": pack(
            constrained,
            {
                "note": (
                    "$10 starting equity with Hyperliquid's $10 minimum order value enforced. "
                    "Orders below $10 notional are skipped (reduce-only exits are still allowed). "
                    "Compare with the unconstrained model before committing real money."
                )
            },
        ),
        "benchmark": {
            "metrics": bh_m,
            "curve": bh["curve"],
            "yearly": bh["yearly"],
        },
        "sensitivity": run_sensitivity(ds, params),
        "cost_stress": run_cost_stress(ds, params),
        "pattern_lab": pattern_rows,
        "monte_carlo": mc,
        "summary": {
            "canonical_final_equity_10": ideal_m["final_equity"],
            "canonical_final_multiple": ideal_m["final_multiple"],
            "canonical_cagr": ideal_m["cagr"],
            "canonical_max_dd": ideal_m["max_dd"],
            "canonical_sharpe": ideal_m["sharpe"],
            "constrained_final_equity_10": constrained_m["final_equity"],
            "constrained_final_multiple": constrained_m["final_multiple"],
            "constrained_cagr": constrained_m["cagr"],
            "constrained_max_dd": constrained_m["max_dd"],
            "benchmark_multiple": bh_m["final_multiple"],
            "benchmark_max_dd": bh_m["max_dd"],
            "hit_100": ideal_m["first_hit_100"],
            "monte_carlo_p_hit_100_5y": next(
                (h["p_hit_target"] for h in mc["horizons"] if h["years"] == 5), None
            ),
        },
        "disclosures": [
            "Backtests are hypotheses, not predictions. Past performance does not guarantee future results.",
            "The $10 -> $100 target requires a 10x return. With this strategy's historical risk it was a multi-year outcome, not a quick trade.",
            "DeFi perpetuals add smart-contract, oracle, liquidation, funding, and wallet-key risk. Only risk money you can afford to lose entirely.",
            "Real-money execution is disabled unless all live gates are explicitly satisfied; test on testnet first.",
        ],
    }
    return report, ideal, constrained, bh
