"""Paths, strategy defaults, and environment-driven safety configuration."""

from __future__ import annotations

import os
from dataclasses import asdict, dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
RAW_DIR = DATA_DIR / "raw"
RUNTIME_DIR = ROOT / "runtime"
STATIC_DIR = ROOT

BARS_PATH = RAW_DIR / "BTCUSDT_um_1h_2019_2026.csv"
FUNDING_PATH = RAW_DIR / "BTCUSDT_funding_2019_2026.csv"
BACKTEST_PATH = DATA_DIR / "backtest_result.json"
PAPER_PATH = RUNTIME_DIR / "paper_state.json"
ENGINE_STATE_PATH = RUNTIME_DIR / "engine_state.json"
LIVE_STATE_PATH = RUNTIME_DIR / "live_state.json"
LIVE_LOG_PATH = RUNTIME_DIR / "live_log.jsonl"
ACTIVITY_LOG_PATH = RUNTIME_DIR / "paper_activity.jsonl"
KILL_PATH = RUNTIME_DIR / "KILL"
MARKET_CACHE_PATH = RUNTIME_DIR / "hyperliquid_market_cache.json"

HOST = "127.0.0.1"
PORT = int(os.environ.get("QUANTDESK_PORT", "8765"))

FEE_RATE = 0.00065  # Hyperliquid base taker 0.045% + 0.02% modeled slippage
SLIPPAGE = 0.0002


@dataclass(frozen=True)
class StrategyParams:
    ema_fast: int = 10
    ema_slow: int = 30
    sma_trend: int = 100
    vol_lookback: int = 60
    target_vol: float = 0.60
    max_leverage: float = 1.5
    min_scale: float = 0.25
    funding_lookback_days: int = 7
    funding_rank_window: int = 365
    funding_rank_min: int = 90
    short_size: float = 0.5
    short_funding_pct: float = 0.80
    fee_rate: float = FEE_RATE

    def to_dict(self) -> dict:
        return asdict(self)


CANONICAL = StrategyParams()


def live_environment() -> dict:
    """Return non-secret live-trading configuration and readiness flags."""
    network = os.environ.get("HL_NETWORK", "testnet").strip().lower()
    if network not in {"testnet", "mainnet"}:
        network = "testnet"
    return {
        "network": network,
        "has_account_address": bool(os.environ.get("HL_ACCOUNT_ADDRESS")),
        "has_api_private_key": bool(os.environ.get("HL_API_PRIVATE_KEY")),
        "live_confirmed": os.environ.get("LIVE_TRADING_CONFIRMED") == "YES_I_ACCEPT_RISK",
        "kill_switch_active": KILL_PATH.exists(),
        "max_account_leverage": CANONICAL.max_leverage,
    }
