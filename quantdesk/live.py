"""Live signal evaluation, paper-trading cycle, and gated live CLI execution."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pandas as pd

from .broker import (
    MIN_ORDER_NOTIONAL,
    HyperliquidBroker,
    LiveTradingError,
    PaperBroker,
    execute_live_plan,
    live_readiness,
    plan_live_order,
)
from .config import (
    CANONICAL,
    MARKET_CACHE_PATH,
    PAPER_PATH,
    StrategyParams,
)
from .market import (
    LiveMarket,
    MarketDataError,
    fetch_live_market,
    iso_from_ms,
    market_snapshot_dict,
    now_ms,
)
from .strategy import build_features, explain_row


# ---------------------------------------------------------------- live signal
def compute_live_signal(
    market: LiveMarket, params: StrategyParams = CANONICAL
) -> tuple[dict, str, pd.DataFrame]:
    """Compute the actionable target for the current UTC day from completed candles only.

    The newest completed daily candle closed at yesterday's 23:59:59 UTC.
    Its signal x volatility scale is the target weight for today's session.
    """
    daily = market.daily
    if len(daily) < params.sma_trend + 5:
        raise MarketDataError(
            f"Only {len(daily)} completed daily candles available; need at least {params.sma_trend + 5} for a signal."
        )
    feats = build_features(daily, market.funding, params)
    last = feats.iloc[-1]
    target_weight = float(last["weight_signal_day"]) if pd.notna(last["weight_signal_day"]) else 0.0
    actionable = last.copy()
    actionable["weight"] = target_weight
    sig = explain_row(actionable, params)
    sig["as_of"] = str(pd.Timestamp(feats.index[-1]).date())
    target_date = (pd.Timestamp(feats.index[-1]).normalize() + pd.Timedelta(days=1)).date().isoformat()
    sig["for_date"] = target_date
    sig["execution"] = f"{target_date} 00:00 UTC open (executed on the first cycle after the open)"
    sig["target_weight"] = round(target_weight, 4)
    if sig["stance"] == "LONG":
        sig["stance_detail"] = "LONG regime — target weight positive."
    elif sig["stance"] == "SHORT":
        sig["stance_detail"] = "SHORT regime — crowded-long funding gate met."
    else:
        sig["stance_detail"] = "No qualified setup — target weight is zero."
    return sig, target_date, feats


def compact_signal(sig: dict) -> dict:
    return dict(sig)


# --------------------------------------------------------------- market cache
def _cache_payload(market: LiveMarket, signal: dict | None) -> dict:
    return {
        "version": 1,
        "network": market.network,
        "coin": market.coin,
        "fetched_at_ms": market.fetched_at_ms,
        "mark": market.mark,
        "bid": market.bid,
        "ask": market.ask,
        "spread_bps": market.spread_bps,
        "daily": [
            {
                "t": str(ts.date()),
                "open": float(row["open"]),
                "high": float(row["high"]),
                "low": float(row["low"]),
                "close": float(row["close"]),
                "volume": float(row.get("volume", 0.0)),
            }
            for ts, row in market.daily.iterrows()
        ],
        "funding": [[int(ts.value // 1_000_000), float(v)] for ts, v in market.funding.items()],
        "signal": signal,
    }


def _market_from_payload(payload: dict) -> tuple[LiveMarket, dict | None]:
    daily = pd.DataFrame(payload["daily"])
    daily["dt"] = pd.to_datetime(daily["t"], utc=True)
    daily = daily.set_index("dt")[["open", "high", "low", "close", "volume"]]
    fund_payload = payload.get("funding", [])
    funding = pd.Series(
        [float(r) for _, r in fund_payload],
        index=pd.to_datetime([int(t) for t, _ in fund_payload], unit="ms", utc=True),
        dtype=float,
    )
    funding.index.name = "dt"
    m = LiveMarket(
        network=payload["network"],
        coin=payload.get("coin", "BTC"),
        fetched_at_ms=int(payload["fetched_at_ms"]),
        mark=float(payload["mark"]),
        bid=float(payload["bid"]),
        ask=float(payload["ask"]),
        spread_bps=float(payload.get("spread_bps", 0.0)),
        daily=daily,
        funding=funding,
    )
    return m, payload.get("signal")


def get_market_cached(
    network: str = "mainnet",
    ttl_s: int = 600,
    force: bool = False,
    path: Path = MARKET_CACHE_PATH,
    params: StrategyParams = CANONICAL,
    info: dict | None = None,
) -> tuple[LiveMarket, dict]:
    """Return a market + fresh signal, using a local cache to limit public API calls.

    If `info` is a dict, it is filled with `source` ("cache" or "network") and
    `age_s` (cache age in seconds, 0 for a fresh network fetch) for logging.
    """
    now = now_ms()
    if not force and path.exists() and ttl_s > 0:
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
            age_ms = now - int(payload.get("fetched_at_ms", 0))
            if payload.get("network") == network and 0 <= age_ms < ttl_s * 1000:
                cached_market, cached_signal = _market_from_payload(payload)
                if cached_signal:
                    # Recompute cheaply so parameter changes are reflected even on a cache hit.
                    sig, target_date, _ = compute_live_signal(cached_market, params)
                    if info is not None:
                        info.update(source="cache", age_s=round(age_ms / 1000.0, 1))
                    return cached_market, sig
        except (OSError, ValueError, KeyError, MarketDataError):
            pass
    market = fetch_live_market(network, now_ms_value=now)
    sig, target_date, _ = compute_live_signal(market, params)
    if info is not None:
        info.update(source="network", age_s=0.0)
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(_cache_payload(market, sig)), encoding="utf-8")
    except OSError:
        pass
    return market, sig


# ------------------------------------------------------------------ paper cycle
def run_paper_cycle(
    network: str = "mainnet",
    state_path: Path = PAPER_PATH,
    now_ms_value: int | None = None,
    market: LiveMarket | None = None,
    params: StrategyParams = CANONICAL,
    record: bool = True,
    starting_equity: float = 10.0,
) -> dict:
    """One paper-trading cycle: mark to market, apply funding, evaluate, rebalance.

    `starting_equity` is only used when no saved account exists yet.
    """
    mkt = market or fetch_live_market(network, now_ms_value=now_ms_value)
    broker = PaperBroker(network=network, path=state_path, starting_equity=starting_equity)
    now = int(now_ms_value if now_ms_value is not None else mkt.fetched_at_ms)

    broker.mark_to_market(mkt.mark, now)
    points = [(int(ts.value // 1_000_000), float(v)) for ts, v in mkt.funding.items()]
    charged = broker.apply_funding(points, now)

    sig, target_date, feats = compute_live_signal(mkt, params)
    target_weight = float(sig.get("weight") or 0.0)

    def _num(v, digits=4):
        try:
            f = float(v)
        except (TypeError, ValueError):
            return None
        if not (f == f) or f in (float("inf"), float("-inf")):
            return None
        return round(f, digits)

    recent_features = []
    for ts, row in feats.tail(180).iterrows():
        recent_features.append(
            {
                "date": str(pd.Timestamp(ts).date()),
                "close": _num(row.get("close"), 2),
                "ema_fast": _num(row.get("ema_fast"), 2),
                "ema_slow": _num(row.get("ema_slow"), 2),
                "sma_trend": _num(row.get("sma_trend"), 2),
                "rsi14": _num(row.get("rsi14"), 1),
                "rv": _num(row.get("rv"), 4),
                "funding_pct": _num(row.get("funding_pct"), 3),
                "funding_7d": _num(row.get("funding_7d"), 6),
                "signal": _num(row.get("signal"), 3),
                "scale": _num(row.get("scale"), 3),
                "weight_signal_day": _num(row.get("weight_signal_day"), 3),
            }
        )
    execution: dict
    if broker.state.get("last_target_date") == target_date:
        execution = {"executed": False, "already_processed": True, "target_date": target_date}
    else:
        execution = broker.set_target_weight(target_weight, mkt.mark, target_date, now_ms=now)

    broker.state["last_signal_date"] = sig["as_of"]
    broker.state["latest_signal"] = sig
    broker.state["recent_features"] = recent_features
    snapshot = market_snapshot_dict(mkt)
    daily_rows = snapshot.pop("daily", [])
    snapshot["recent_daily"] = daily_rows[-180:]
    broker.state["latest_market"] = snapshot
    broker.state["last_cycle"] = {
        "at": iso_from_ms(now),
        "at_ms": now,
        "ok": True,
        "network": network,
        "funding_charged": round(float(charged), 6),
        "execution": execution,
        "target_date": target_date,
    }
    if record:
        broker.record_history(mkt.mark, now)
    else:
        broker._save()

    return {
        "ok": True,
        "network": network,
        "signal": sig,
        "target_date": target_date,
        "execution": execution,
        "funding_charged": round(float(charged), 6),
        "paper": broker.public_state(price=mkt.mark, now_ms=now),
        "market": market_snapshot_dict(mkt),
    }


def reset_paper(network: str = "mainnet", state_path: Path = PAPER_PATH, starting_equity: float = 10.0) -> dict:
    broker = PaperBroker(network=network, path=state_path, starting_equity=starting_equity)
    return broker.reset(network=network)


# ------------------------------------------------------------------ live CLI
def live_execute(
    network: str | None = None,
    execute: bool = False,
    params: StrategyParams = CANONICAL,
) -> dict:
    """Plan (and only with `execute=True` plus all gates, send) a live rebalance.

    Intended to be called from the CLI only. The dashboard has no route to this.
    """
    readiness = live_readiness(network)
    net = readiness["network"]
    market, sig = get_market_cached(net, ttl_s=0, params=params)
    base = {
        "network": net,
        "signal": sig,
        "mark": round(market.mark, 2),
        "readiness": readiness,
        "execute_requested": bool(execute),
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }
    if not readiness["checks"][0]["pass"] or not readiness["checks"][1]["pass"]:
        base.update(
            {
                "ok": False,
                "dry_run": True,
                "error": "Live broker is not configured. Set HL_ACCOUNT_ADDRESS and HL_API_PRIVATE_KEY (agent wallet).",
            }
        )
        return base

    try:
        broker = HyperliquidBroker(network=net)
        account = broker.account_snapshot()
        plan = plan_live_order(
            account_value=account["account_value"],
            current_units=account["btc_units"],
            target_weight=float(sig.get("weight") or 0.0),
            mark_price=market.mark,
            sz_decimals=broker.sz_decimals,
            min_notional=MIN_ORDER_NOTIONAL,
        )
        execution = execute_live_plan(
            plan,
            mark_price=market.mark,
            broker=broker,
            network=net,
            execute=execute,
        )
    except (LiveTradingError, MarketDataError) as exc:
        base.update({"ok": False, "dry_run": not execute, "error": str(exc)})
        return base
    except Exception as exc:  # never hide exchange/SDK errors
        base.update({"ok": False, "dry_run": not execute, "error": f"{type(exc).__name__}: {exc}"})
        return base

    base.update(
        {
            "ok": True,
            "dry_run": not execute,
            "account": account,
            "plan": plan,
            "execution": execution,
            "target_weight": float(sig.get("weight") or 0.0),
            "min_order_notional": MIN_ORDER_NOTIONAL,
        }
    )
    return base
