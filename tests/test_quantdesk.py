"""Focused tests for signals, accounting, safety gates, and backtest timing."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from quantdesk.backtest import MarketArrays, run_backtest
from quantdesk.broker import (
    LiveTradingError,
    PaperBroker,
    execute_live_plan,
    live_readiness,
    plan_live_order,
)
from quantdesk.config import StrategyParams
from quantdesk.data import Dataset
from quantdesk.live import compute_live_signal
from quantdesk.market import LiveMarket
from quantdesk.metrics import performance, yearly_returns
from quantdesk.montecarlo import monte_carlo
from quantdesk.patterns import detect_patterns
from quantdesk.strategy import build_features, latest_signal, rsi


def make_synthetic_daily(n_days: int = 520, seed: int = 7) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    idx = pd.date_range("2023-01-01", periods=n_days, freq="D", tz="UTC")
    # Regime-switching drift so both long and short signals appear.
    drift = np.concatenate([np.full(n_days // 3, 0.004), np.full(n_days // 3, -0.003), np.full(n_days - 2 * (n_days // 3), 0.003)])
    rets = drift + rng.normal(0, 0.025, n_days)
    close = 20000 * np.exp(np.cumsum(rets))
    open_ = np.concatenate([[20000.0], close[:-1] * (1 + rng.normal(0, 0.002, n_days - 1))])
    high = np.maximum(open_, close) * (1 + np.abs(rng.normal(0, 0.006, n_days)))
    low = np.minimum(open_, close) * (1 - np.abs(rng.normal(0, 0.006, n_days)))
    return pd.DataFrame({"open": open_, "high": high, "low": low, "close": close, "volume": 1.0}, index=idx)


def make_synthetic_funding(idx: pd.DatetimeIndex, seed: int = 9) -> pd.Series:
    rng = np.random.default_rng(seed)
    hourly_idx = pd.date_range(idx[0], idx[-1] + pd.Timedelta(hours=23), freq="h", tz="UTC")
    # Regime-dependent funding: positive in up-moves, negative in down-moves.
    day = hourly_idx.floor("D")
    level = pd.Series(np.linspace(0.0002, 0.0008, len(idx)), index=idx).reindex(day)
    rates = level.to_numpy() * (1 + rng.normal(0, 0.2, len(hourly_idx))) / 3.0
    s = pd.Series(rates, index=hourly_idx)
    s.index.name = "dt"
    return s


def make_market(n_days: int = 500, end: str = "2026-12-17") -> LiveMarket:
    daily = make_synthetic_daily(n_days)
    daily.index = pd.date_range(end=pd.Timestamp(end, tz="UTC"), periods=n_days, freq="D")
    funding = make_synthetic_funding(daily.index)
    return LiveMarket(
        network="mainnet",
        coin="BTC",
        fetched_at_ms=int(pd.Timestamp("2026-12-18 11:00", tz="UTC").timestamp() * 1000),
        mark=float(daily["close"].iloc[-1]) * 1.001,
        bid=float(daily["close"].iloc[-1]),
        ask=float(daily["close"].iloc[-1]) * 1.002,
        spread_bps=2.0,
        daily=daily,
        funding=funding,
    )


# ------------------------------------------------------------------ indicators
def test_rsi_bounds_and_direction():
    up = pd.Series(np.arange(1, 40, dtype=float))
    down = pd.Series(np.arange(40, 1, -1, dtype=float))
    assert rsi(up).iloc[-1] > 95
    assert rsi(down).iloc[-1] < 5


def test_no_lookahead_in_weight_alignment():
    """Weight on day D must be computable from data up to D-1's close only."""
    daily = make_synthetic_daily(360, seed=3)
    funding = make_synthetic_funding(daily.index, seed=4)
    base = build_features(daily, funding)
    # Changing only the final close must not alter any weight up to and including the final day.
    perturbed = daily.copy()
    perturbed.iloc[-1, perturbed.columns.get_loc("close")] *= 1.5
    alt = build_features(perturbed, funding)
    pd.testing.assert_series_equal(base["weight"].iloc[:-1], alt["weight"].iloc[:-1], check_names=False)
    assert base["weight"].iloc[-1] == pytest.approx(alt["weight"].iloc[-1])
    # And weight is exactly the previous day's signal-day weight.
    pd.testing.assert_series_equal(base["weight"].iloc[1:], base["weight_signal_day"].shift(1).iloc[1:], check_names=False)


def test_signal_rules_and_vol_scaling():
    daily = make_synthetic_daily(360, seed=5)
    funding = make_synthetic_funding(daily.index, seed=6)
    feats = build_features(daily, funding, StrategyParams())
    long_rows = feats[feats["long_signal"]]
    short_rows = feats[feats["short_signal"]]
    assert len(long_rows) > 0 and len(short_rows) > 0
    # Long regime: EMA fast > EMA slow and close > SMA trend.
    assert (long_rows["ema_fast"] > long_rows["ema_slow"]).all()
    assert (long_rows["close"] > long_rows["sma_trend"]).all()
    # Short regime: downtrend AND top-quintile funding, half risk size.
    assert (short_rows["ema_fast"] < short_rows["ema_slow"]).all()
    assert (short_rows["close"] < short_rows["sma_trend"]).all()
    assert (short_rows["funding_pct"] >= 0.80).all()
    assert (short_rows["signal"] == -0.5).all()
    assert (feats.loc[feats["rv"].notna(), "scale"].between(0.25, 1.5)).all()
    assert (feats["scale"] * feats["signal"] == feats["weight_signal_day"]).all()


def test_latest_signal_uses_completed_candle_target():
    market = make_market()
    sig, target_date, feats = compute_live_signal(market)
    last = feats.iloc[-1]
    assert target_date == "2026-12-18"
    assert sig["as_of"] == "2026-12-17"
    assert sig["weight"] == pytest.approx(round(float(last["weight_signal_day"]), 4), abs=1e-6)
    # The already-shifted "weight" column of the last row is the target held today
    # (computed from the prior day's signal), not the actionable next-day target.
    assert last["weight"] == pytest.approx(float(feats["weight_signal_day"].iloc[-2]), abs=1e-9)


# ------------------------------------------------------------------- accounting
def _tiny_dataset() -> Dataset:
    idx = pd.date_range("2024-01-01", periods=48, freq="h", tz="UTC")
    opens = np.array([100.0] * 24 + [110.0] * 24)
    closes = np.array([100.0] * 23 + [102.0] + [110.0] * 23 + [108.0])
    bars = pd.DataFrame({"open": opens, "high": np.maximum(opens, closes) + 1, "low": np.minimum(opens, closes) - 1, "close": closes, "volume": 1.0}, index=idx)
    funding = pd.Series([0.01], index=pd.DatetimeIndex(["2024-01-02 01:00"], tz="UTC"))
    daily = bars.resample("1D", label="left", closed="left").agg({"open": "first", "high": "max", "low": "min", "close": "last", "volume": "sum"})
    return Dataset(bars=bars, funding=funding, daily=daily)


def test_backtest_accounting_fees_and_funding():
    ds = _tiny_dataset()
    ma = MarketArrays(ds)
    # Day 1 weight 0 -> flat. Day 2 weight 1.0 -> enters at day-2 open (110).
    idx = pd.to_datetime(["2024-01-01", "2024-01-02"], utc=True)
    feats = pd.DataFrame({"weight": [0.0, 1.0]}, index=idx)
    res = run_backtest(ma, feats, starting_equity=10.0, fee_rate=0.001)
    m = res["metrics"]
    # Enter $10 at 110 -> 0.090909 BTC, fee $0.01; funding 0.01 on notional 10 -> -$0.10;
    # close at 108 on bar 48: PnL = units*(108-110) = -0.181818. No 00:00 bar on day 3 -> position open at end.
    assert m["trades"] == 1
    assert m["fees_paid"] == pytest.approx(0.01, abs=1e-6)
    assert m["funding_paid"] == pytest.approx(0.10, abs=1e-6)
    expected = 10.0 - 0.01 - 0.10 + (10.0 - 0.01) / 110.0 * (108.0 - 110.0)
    assert m["final_equity"] == pytest.approx(expected, abs=0.01)


def test_backtest_min_order_skips_small_positions():
    ds = _tiny_dataset()
    ma = MarketArrays(ds)
    idx = pd.to_datetime(["2024-01-01", "2024-01-02"], utc=True)
    feats = pd.DataFrame({"weight": [0.0, 0.5]}, index=idx)  # $5 target < $10 minimum
    res = run_backtest(ma, feats, starting_equity=10.0, min_order=10.0)
    assert res["metrics"]["trades"] == 0
    assert res["metrics"]["final_equity"] == pytest.approx(10.0)


def test_paper_broker_pnl_funding_fees_and_persistence(tmp_path: Path):
    path = tmp_path / "paper.json"
    b = PaperBroker(network="mainnet", path=path, starting_equity=10.0, fee_rate=0.00065)
    t0 = 1_700_000_000_000
    b.mark_to_market(100.0, t0)
    # $5 target is below the $10 exchange minimum -> skipped.
    skip = b.set_target_weight(0.5, 100.0, "2024-01-01", now_ms=t0)
    assert skip["executed"] is False and "minimum" in skip["reason"]
    assert b.state["equity"] == 10.0 and b.state["units"] == 0.0

    # $10 target at 1.0x is allowed exactly at the minimum.
    t1 = t0 + 86_400_000
    b.mark_to_market(100.0, t1)
    ok = b.set_target_weight(1.0, 100.0, "2024-01-02", now_ms=t1)
    assert ok["executed"] is True
    fee = 10.0 * 0.00065
    assert b.state["equity"] == pytest.approx(10.0 - fee)
    assert b.state["units"] == pytest.approx((10.0) / 100.0)
    assert b.state["last_target_date"] == "2024-01-02"

    # Re-processing the same target date is a no-op.
    again = b.set_target_weight(1.0, 100.0, "2024-01-02", now_ms=t1 + 10)
    assert again["executed"] is False and again.get("already_processed") is True
    assert b.state["units"] == pytest.approx(0.1)

    # Price rises to 110: MTM gain = 0.1 * 10 = $1.
    t2 = t1 + 1000
    b.mark_to_market(110.0, t2)
    assert b.state["equity"] == pytest.approx(10.0 - fee + 1.0)
    # Funding 1% charged on notional at the mark: 0.1 BTC * 110 * 0.01 = $0.11.
    b.state["last_funding_ms"] = t1  # position was opened at t1
    charged = b.apply_funding([(t1 - 1, 0.05), (t2 - 5, 0.01), (t2 + 50, 0.02)], t2)
    assert charged == pytest.approx(0.11)
    assert b.state["funding_paid"] == pytest.approx(0.11)

    # Closing to flat is allowed regardless of size; fee on $11 notional.
    close = b.set_target_weight(0.0, 110.0, "2024-01-03", now_ms=t2 + 100)
    assert close["executed"] is True and "CLOSE" in close["trade"]["action"]
    eq_after = 10.0 - fee + 1.0 - 0.11 - 11.0 * 0.00065
    assert b.state["equity"] == pytest.approx(eq_after)
    assert b.state["units"] == 0.0

    # Persistence round-trip.
    b.record_history(110.0, t2 + 100)
    reloaded = PaperBroker(network="mainnet", path=path)
    assert reloaded.state["equity"] == pytest.approx(eq_after)
    assert reloaded.state["last_target_date"] == "2024-01-03"
    assert len(reloaded.state["trades"]) == 2
    public = json.loads(json.dumps(reloaded.public_state(price=110.0)))
    assert "api" not in public and "private" not in json.dumps(public).lower()


def test_paper_broker_liquidation_guard(tmp_path: Path):
    b = PaperBroker(network="mainnet", path=tmp_path / "p.json")
    b.mark_to_market(100.0, 1)
    b.set_target_weight(1.0, 100.0, "d1", now_ms=1)  # notional $10 at 1x
    # Model an extreme 95% crash with 1.5x leverage target to force negative equity.
    b2 = PaperBroker(network="mainnet", path=tmp_path / "p2.json")
    b2.mark_to_market(100.0, 1)
    # Bypass min-order logic by setting units directly to a 1.5x position.
    b2.state["units"] = 0.15
    b2.mark_to_market(30.0, 2)
    assert b2.state["halted"] is True
    assert b2.state["units"] == 0.0 and b2.state["equity"] == 0.0


# ----------------------------------------------------------------- live safety
def test_plan_live_order_minimum_and_flip():
    # $10 account, 1.0 weight, price $40k -> lot-rounded 0.00025 BTC = $10 -> allowed.
    p = plan_live_order(10.0, 0.0, 1.0, 40_000.0, sz_decimals=5)
    assert p["action"] == "OPEN LONG" and len(p["legs"]) == 1
    assert p["legs"][0]["size"] == pytest.approx(0.00025, abs=1e-9)
    # At $45k the same 1.0x target truncates to 0.00022 BTC = $9.90 -> below minimum, skipped.
    p = plan_live_order(10.0, 0.0, 1.0, 45_000.0, sz_decimals=5)
    assert p["action"] == "SKIP" and "minimum" in p["skip_reason"]
    # 0.5 weight -> $5 notional -> skipped under $10 minimum.
    p = plan_live_order(10.0, 0.0, 0.5, 45_000.0)
    assert p["action"] == "SKIP" and "minimum" in p["skip_reason"]
    # Flat target with an existing position -> reduce-only close.
    p = plan_live_order(10.0, 0.00022, 0.0, 45_000.0)
    assert p["action"].startswith("CLOSE") and p["legs"][0]["reduce_only"] is True
    # Flip from long to short: close leg + open leg, both reduce/open appropriately.
    p = plan_live_order(100.0, 0.001, -0.5, 50_000.0)
    assert p["action"] == "CLOSE LONG / OPEN SHORT"
    assert p["legs"][0]["reduce_only"] is True and p["legs"][1]["reduce_only"] is False
    # Flip blocked when new leg notional < $10.
    p = plan_live_order(10.0, 0.00022, -0.5, 45_000.0)
    assert p["action"] == "SKIP" and "Flip blocked" in p["skip_reason"]
    # Small same-side drift below $10 -> skipped.
    p = plan_live_order(10.0, 0.00020, 1.05, 45_000.0)
    assert p["action"] == "SKIP"


def test_live_gates_block_execution(monkeypatch, tmp_path: Path):
    for var in ("HL_ACCOUNT_ADDRESS", "HL_API_PRIVATE_KEY", "LIVE_TRADING_CONFIRMED", "QUANTDESK_LIVE_EXECUTE_TOKEN"):
        monkeypatch.delenv(var, raising=False)
    r = live_readiness("testnet")
    assert r["ready"] is False and r["network"] == "testnet"
    plan = plan_live_order(10.0, 0.0, 1.0, 45_000.0)
    dry = execute_live_plan(plan, 45_000.0, network="testnet", execute=False)
    assert dry["dry_run"] is True and dry["orders"] == [] and dry["readiness"]["ready"] is False
    # Even if readiness were satisfied, a fresh call without execute=True must never send orders.
    with pytest.raises(LiveTradingError):
        execute_live_plan(plan, 45_000.0, network="testnet", execute=True)


def test_live_readiness_requires_all_gates(monkeypatch, tmp_path: Path):
    monkeypatch.setenv("HL_ACCOUNT_ADDRESS", "0xabc")
    monkeypatch.setenv("HL_API_PRIVATE_KEY", "0xdef")
    monkeypatch.setenv("LIVE_TRADING_CONFIRMED", "YES_I_ACCEPT_RISK")
    monkeypatch.setenv("HL_NETWORK", "testnet")
    r = live_readiness()
    assert r["network"] == "testnet"
    # If runtime/KILL exists the kill-switch check must fail; otherwise all four pass.
    from quantdesk.config import KILL_PATH

    if KILL_PATH.exists():
        assert r["ready"] is False
    else:
        assert r["ready"] is True and len(r["checks"]) == 4


# ------------------------------------------------------------ metrics and MC
def test_metrics_and_yearly_returns():
    idx = pd.date_range("2023-01-01", periods=366, freq="D", tz="UTC")
    equity = pd.Series(np.linspace(10, 20, len(idx)), index=idx)
    m = performance(equity)
    assert m["final_multiple"] == pytest.approx(2.0, abs=1e-3)
    assert m["max_dd"] == 0.0
    assert m["sharpe"] > 0
    yr = yearly_returns(equity)
    assert yr[0]["year"] == 2023 and yr[0]["return"] == pytest.approx(1.0, abs=0.01)


def test_monte_carlo_is_deterministic_and_bounded():
    rng = np.random.default_rng(0)
    rets = rng.normal(0.002, 0.02, 1000)
    a = monte_carlo(rets, paths=400, seed=11)
    b = monte_carlo(rets, paths=400, seed=11)
    assert a["horizons"] == b["horizons"]
    for row in a["horizons"]:
        assert 0.0 <= row["p_hit_target"] <= 1.0
        assert 0.0 <= row["p_lose_90pct"] <= 1.0
        assert row["p10_final"] <= row["median_final"] <= row["p90_final"]


def test_pattern_lab_returns_rows():
    ds = _tiny_dataset()
    _, rows = detect_patterns(ds.daily, ds.funding)
    assert len(rows) >= 8
    assert all("verdict" in r and "used_in_strategy" in r for r in rows)


def test_activity_log_persists_caps_and_orders_newest_first(tmp_path: Path):
    from quantdesk.activity import ActivityLog

    path = tmp_path / "activity.jsonl"
    log = ActivityLog(path, max_entries=10)
    for i in range(16):
        log.add("info" if i % 3 else "trade", "evt", f"message {i}")
    reloaded = ActivityLog(path, max_entries=10)
    entries = reloaded.recent(50)
    assert len(entries) == 10
    assert entries[0]["message"] == "message 15"
    assert entries[-1]["message"] == "message 6"
    assert entries[0]["level"] == "trade"
    assert len(reloaded.recent(3)) == 3
    assert reloaded.recent(1)[0]["message"] == "message 15"


def test_engine_logs_cycle_start_pause_and_errors(monkeypatch, tmp_path: Path):
    import quantdesk.server as server

    market = make_market()
    monkeypatch.setattr(server, "get_market_cached", lambda *a, **k: (market, {}))
    eng = server.Engine(
        network="mainnet",
        enabled=False,
        state_path=tmp_path / "paper.json",
        control_path=tmp_path / "engine_state.json",
        log_path=tmp_path / "activity.jsonl",
    )
    eng.loop_running = True

    res, warning = eng.start()
    assert warning is None
    assert res["ok"] is True
    events = [e["event"] for e in eng.activity.recent(50)]
    for expected in ("engine_start_change", "cycle_start", "market_check", "signal", "signal_reason", "funding", "cycle_done"):
        assert expected in events, expected
    assert "engine_online" not in events  # loop() was not started in this test
    done = next(e for e in eng.activity.recent(50) if e["event"] == "cycle_done")
    assert "Equity $10.00" in done["message"]
    assert eng.last_cycle and eng.last_cycle["ok"] is True

    eng.pause()
    assert json.loads((tmp_path / "engine_state.json").read_text(encoding="utf-8"))["enabled"] is False
    newest = eng.activity.recent(1)[0]
    assert newest["event"] == "engine_pause" and "PAUSED" in newest["message"]

    # Reloading the engine restores paused state and the persisted log.
    eng2 = server.Engine(
        network="mainnet",
        enabled=True,
        state_path=tmp_path / "paper.json",
        control_path=tmp_path / "engine_state.json",
        log_path=tmp_path / "activity.jsonl",
    )
    assert eng2.enabled is False
    assert any(e["event"] == "cycle_done" for e in eng2.activity.recent(50))

    # A failed cycle is logged as an error and kept on the engine for the UI banner.
    def boom(*a, **k):
        raise RuntimeError("network down")

    monkeypatch.setattr(server, "get_market_cached", boom)
    with pytest.raises(RuntimeError):
        eng2.run_cycle(trigger="manual")
    err = eng2.activity.recent(1)[0]
    assert err["event"] == "cycle_error" and err["level"] == "error"
    assert "network down" in err["message"]
    assert eng2.last_error == "RuntimeError: network down"
    assert eng2.last_cycle["ok"] is False
    assert json.loads((tmp_path / "paper.json").read_text(encoding="utf-8"))["equity"] == pytest.approx(10.0)


def test_standalone_cycle_100_start_pause_and_static_report(monkeypatch, tmp_path: Path):
    import quantdesk.server as server
    from quantdesk.report import build_report, render_html, summary_markdown
    from quantdesk.runner import run_standalone_cycle

    market = make_market()
    monkeypatch.setattr(server, "get_market_cached", lambda *a, **k: (market, {}))
    state_dir = tmp_path / "state"
    out = run_standalone_cycle(state_dir=state_dir, starting_equity=100.0, activity_max=8000)
    assert out["ok"] is True and out["paused"] is False and out["error"] is None
    paper = out["result"]["paper"]
    assert paper["starting_equity"] == pytest.approx(100.0)
    assert 95.0 < paper["equity"] < 105.0  # first cycle may open a synthetic-signal position and pay its fee
    assert "OPEN" in (paper.get("trades") or [{}])[0].get("action", "") or paper["equity"] == pytest.approx(100.0, abs=0.5)
    assert (state_dir / "engine_state.json").exists()
    assert json.loads((state_dir / "engine_state.json").read_text(encoding="utf-8"))["enabled"] is True
    events = [e["event"] for e in out["engine"].activity.recent(50)]
    for expected in ("cycle_start", "market_check", "signal", "signal_reason", "funding", "cycle_done"):
        assert expected in events, expected
    assert "paper_trade" in events or "no_trade" in events

    rep = build_report(state_dir=state_dir, repo="owner/repo", run_url="https://example.test/actions/runs/1")
    assert rep["ok"] is True
    assert rep["account"]["starting_equity"] == pytest.approx(100.0)
    assert rep["account"]["equity"] == pytest.approx(paper["equity"])
    assert rep["repo"] == "owner/repo"
    assert len(rep["activity"]) >= 7
    html = render_html(rep)
    assert "PAPER ONLY" in html.upper()
    assert "No exchange account, no wallet, no private keys and no real orders" in html
    assert "<svg" in html and "owner/repo" in html
    assert "https://example.test/actions/runs/1" in html
    assert 'data-view="simple"' in html and 'data-view="pro"' in html
    assert 'data-set-mode="simple"' in html and 'data-set-mode="pro"' in html
    md = summary_markdown(rep)
    assert "PAPER ONLY" in md and "$100.00" in md

    # A saved paused state stops scheduled cycles without touching the log/state.
    (state_dir / "engine_state.json").write_text(json.dumps({"enabled": False}), encoding="utf-8")
    before = (state_dir / "paper_activity.jsonl").read_text(encoding="utf-8")
    out2 = run_standalone_cycle(state_dir=state_dir, starting_equity=100.0)
    assert out2["paused"] is True and out2["result"] is None
    assert (state_dir / "paper_activity.jsonl").read_text(encoding="utf-8") == before


def test_standalone_cycle_failure_is_reported_and_logged(monkeypatch, tmp_path: Path):
    import quantdesk.server as server
    from quantdesk.runner import run_standalone_cycle

    def boom(*a, **k):
        raise RuntimeError("exchange unreachable")

    monkeypatch.setattr(server, "get_market_cached", boom)
    state_dir = tmp_path / "state"
    out = run_standalone_cycle(state_dir=state_dir, starting_equity=100.0)
    assert out["ok"] is False and out["result"] is None
    assert "exchange unreachable" in out["error"]
    newest = out["engine"].activity.recent(1)[0]
    assert newest["event"] == "cycle_error" and newest["level"] == "error"
    # A failure before any state existed must not fabricate a paper account.
    assert not (state_dir / "paper_state.json").exists()
    assert (state_dir / "paper_activity.jsonl").exists()
