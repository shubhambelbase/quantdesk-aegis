"""Execution layer: persistent paper broker + explicitly-gated Hyperliquid broker.

Safety model
------------
* Paper trading is the default and never touches a wallet.
* Live execution is not reachable from the dashboard/server. It requires CLI
  invocation, environment credentials (an API/agent wallet key, never the
  master key), an explicit risk confirmation string, and an inactive kill
  switch. `live_execute` is a dry run unless `execute=True` is also passed.
"""

from __future__ import annotations

import json
import math
import os
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .config import FEE_RATE, PAPER_PATH, live_environment
from .market import EXCHANGE_URLS, hl_info, iso_from_ms

MIN_ORDER_NOTIONAL = 10.0  # Hyperliquid public API error: "Order must have minimum value of $10."


class BrokerError(RuntimeError):
    pass


class LiveTradingError(BrokerError):
    pass


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _sign(value: float, eps: float = 1e-12) -> int:
    if value > eps:
        return 1
    if value < -eps:
        return -1
    return 0


class PaperBroker:
    """Persistent single-account paper broker with Hyperliquid-like costs."""

    def __init__(
        self,
        network: str = "mainnet",
        path: Path = PAPER_PATH,
        starting_equity: float = 10.0,
        fee_rate: float = FEE_RATE,
        min_order: float = MIN_ORDER_NOTIONAL,
    ):
        self.path = Path(path)
        self.network = network
        self.fee_rate = float(fee_rate)
        self.min_order = float(min_order)
        self.starting_equity = float(starting_equity)
        self.state = self._load_or_create()

    # ------------------------------------------------------------------ state
    def _fresh_state(self) -> dict:
        now = _iso_now()
        return {
            "version": 1,
            "mode": "paper",
            "venue": "Hyperliquid public data",
            "network": self.network,
            "coin": "BTC",
            "created_at": now,
            "updated_at": now,
            "starting_equity": self.starting_equity,
            "equity": self.starting_equity,
            "units": 0.0,
            "last_mark": None,
            "last_mark_ms": None,
            "last_funding_ms": int(time.time() * 1000),
            "fees_paid": 0.0,
            "funding_paid": 0.0,
            "last_target_date": None,
            "last_signal_date": None,
            "target_weight": 0.0,
            "halted": False,
            "history": [],
            "trades": [],
            "skipped": [],
            "fee_model": {
                "fee_rate_all_in": self.fee_rate,
                "taker": 0.00045,
                "slippage": self.fee_rate - 0.00045,
                "min_order_notional": self.min_order,
            },
        }

    def _load_or_create(self) -> dict:
        if self.path.exists():
            try:
                state = json.loads(self.path.read_text(encoding="utf-8"))
                if state.get("version") == 1:
                    state.setdefault("skipped", [])
                    state.setdefault("halted", False)
                    return state
            except (OSError, ValueError):
                pass
        state = self._fresh_state()
        self.state = state
        self._save()
        return state

    def _save(self) -> None:
        self.state["updated_at"] = _iso_now()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.state, indent=2), encoding="utf-8")
        os.replace(tmp, self.path)

    def reset(self, network: str | None = None) -> dict:
        if network:
            self.network = network
        self.state = self._fresh_state()
        self._save()
        return self.public_state()

    # ------------------------------------------------------------- accounting
    def mark_to_market(self, price: float, now_ms: int | None = None) -> None:
        price = float(price)
        if price <= 0 or not math.isfinite(price):
            raise BrokerError("Invalid mark price")
        st = self.state
        last = st.get("last_mark")
        if last is not None and st["units"] != 0.0:
            st["equity"] += st["units"] * (price - float(last))
            if st["equity"] <= 0:
                st["equity"] = 0.0
                st["units"] = 0.0
                st["halted"] = True
                st["trades"].insert(
                    0,
                    {
                        "time": _iso_now(),
                        "action": "LIQUIDATED",
                        "reason": "Paper equity reached zero at the modeled mark price.",
                        "equity_after": 0.0,
                    },
                )
        st["last_mark"] = price
        st["last_mark_ms"] = int(now_ms if now_ms is not None else time.time() * 1000)

    def apply_funding(self, points: list[tuple[int, float]], now_ms: int) -> float:
        """Apply funding events since the last processed timestamp to the held position."""
        st = self.state
        last = int(st.get("last_funding_ms") or 0)
        mark = st.get("last_mark")
        charged = 0.0
        newest = last
        for t, rate in sorted(points):
            if t <= last or t > now_ms:
                continue
            newest = max(newest, int(t))
            if st["units"] != 0.0 and mark and rate:
                amt = st["units"] * float(mark) * float(rate)
                st["equity"] -= amt
                st["funding_paid"] += amt
                charged += amt
        st["last_funding_ms"] = newest
        return charged

    def set_target_weight(
        self,
        target_weight: float,
        price: float,
        target_date: str,
        now_ms: int | None = None,
        band: float = 0.0,
    ) -> dict:
        """Rebalance to the target weight once per target date."""
        st = self.state
        if st.get("last_target_date") == target_date:
            return {"executed": False, "already_processed": True, "target_date": target_date}
        if st.get("halted"):
            return {"executed": False, "reason": "Account halted at zero equity", "target_date": target_date}

        price = float(price)
        equity_before = float(st["equity"])
        units = float(st["units"])
        if equity_before <= 0:
            return {"executed": False, "reason": "No positive equity", "target_date": target_date}

        target_weight = float(target_weight)
        desired = target_weight * equity_before / price
        dq = desired - units
        trade_value = abs(dq) * price
        old_sign = _sign(units)
        new_sign = _sign(desired)
        eps = 1e-9
        band_min = max(band * equity_before, 1e-6)

        if old_sign == new_sign and old_sign != 0:
            do_trade = trade_value > band_min and trade_value >= self.min_order - eps
            reason = None if do_trade else (
                f"Rebalance skipped: ${trade_value:.2f} is below the threshold "
                f"(exchange minimum order is ${self.min_order:.0f})."
            )
        elif new_sign == 0:
            # Closing to flat is reduce-only and always modelled as executable.
            do_trade = old_sign != 0
            reason = None if do_trade else "No position to close."
        else:
            desired_notional = abs(desired) * price
            min_required = max(self.min_order, 1e-6) - eps
            do_trade = trade_value >= min_required and desired_notional >= min_required
            reason = None if do_trade else (
                f"Order skipped: target notional ${desired_notional:.2f} is below Hyperliquid's "
                f"${self.min_order:.0f} minimum order value."
            )

        ts_ms = int(now_ms if now_ms is not None else time.time() * 1000)
        st["last_target_date"] = target_date

        if not do_trade:
            if trade_value > 1e-9:
                st["skipped"].insert(
                    0,
                    {
                        "time": iso_from_ms(ts_ms),
                        "target_date": target_date,
                        "target_weight": round(target_weight, 4),
                        "reason": reason,
                        "requested_delta_notional": round(trade_value, 4),
                        "price": round(price, 2),
                    },
                )
                st["skipped"] = st["skipped"][:30]
            self._save()
            return {"executed": False, "reason": reason, "target_date": target_date}

        fee = trade_value * self.fee_rate
        held = abs(units) * price
        from_weight = (old_sign * held / equity_before) if old_sign else 0.0
        st["equity"] -= fee
        st["fees_paid"] += fee
        st["units"] = desired
        st["target_weight"] = round(target_weight, 6)

        if new_sign == 0 and old_sign != 0:
            action = "CLOSE " + ("LONG" if old_sign > 0 else "SHORT")
        elif old_sign == 0:
            action = "OPEN " + ("LONG" if new_sign > 0 else "SHORT")
        elif old_sign != new_sign:
            action = "FLIP TO " + ("LONG" if new_sign > 0 else "SHORT")
        elif new_sign * dq > 0:
            action = "SCALE UP"
        else:
            action = "SCALE DOWN"

        trade = {
            "time": iso_from_ms(ts_ms),
            "action": action,
            "target_date": target_date,
            "target_weight": round(target_weight, 4),
            "from_weight": round(from_weight, 4),
            "price": round(price, 2),
            "size_btc": round(dq, 8),
            "notional": round(trade_value, 4),
            "fee": round(fee, 5),
            "equity_after": round(st["equity"], 4),
        }
        st["trades"].insert(0, trade)
        st["trades"] = st["trades"][:200]
        self._save()
        return {"executed": True, "trade": trade, "target_date": target_date}

    def record_history(self, price: float, now_ms: int | None = None) -> None:
        st = self.state
        price = float(price)
        eq = float(st["equity"])
        units = float(st["units"])
        point = {
            "t": int(now_ms if now_ms is not None else time.time() * 1000),
            "equity": round(eq, 4),
            "price": round(price, 2),
            "units": round(units, 8),
            "weight": round((units * price / eq) if eq > 0 else 0.0, 4),
        }
        hist = st["history"]
        if hist and hist[-1]["equity"] == point["equity"] and hist[-1]["units"] == point["units"]:
            hist[-1] = point
        else:
            hist.append(point)
        if len(hist) > 4000:
            st["history"] = hist[-4000:]
        self._save()

    def public_state(self, price: float | None = None, now_ms: int | None = None) -> dict:
        st = dict(self.state)
        st["history"] = list(self.state.get("history", []))
        st["trades"] = list(self.state.get("trades", []))
        st["skipped"] = list(self.state.get("skipped", []))
        mark = price if price is not None else st.get("last_mark")
        eq = float(st["equity"])
        units = float(st["units"])
        notional = units * float(mark) if mark else 0.0
        st["mark"] = round(float(mark), 2) if mark else None
        st["position_notional"] = round(notional, 4)
        st["position_weight"] = round(notional / eq, 4) if eq > 0 and mark else 0.0
        st["position_side"] = "LONG" if _sign(units) > 0 else ("SHORT" if _sign(units) < 0 else "FLAT")
        st["total_return"] = round(eq / float(st["starting_equity"]) - 1.0, 6) if st["starting_equity"] else 0.0
        st["next_action"] = "Rebalance at next UTC day open when signal changes." if not st.get("halted") else "Halted."
        return st


# --------------------------------------------------------------------- live --


def live_readiness(network: str | None = None) -> dict:
    env = live_environment()
    net = network or env["network"]
    checks = [
        {
            "id": "address",
            "label": "Main account address set (HL_ACCOUNT_ADDRESS)",
            "pass": env["has_account_address"],
        },
        {
            "id": "api_key",
            "label": "API/agent wallet private key set (HL_API_PRIVATE_KEY) — never the master key",
            "pass": env["has_api_private_key"],
        },
        {
            "id": "confirm",
            "label": "Risk confirmation set (LIVE_TRADING_CONFIRMED=YES_I_ACCEPT_RISK)",
            "pass": env["live_confirmed"],
        },
        {
            "id": "kill",
            "label": "Kill switch inactive (runtime/KILL does not exist)",
            "pass": not env["kill_switch_active"],
        },
    ]
    return {
        "network": net,
        "ready": all(c["pass"] for c in checks),
        "checks": checks,
        "max_leverage": env["max_account_leverage"],
        "min_order_notional": MIN_ORDER_NOTIONAL,
        "note": (
            "Live execution is only available from the local CLI (python -m quantdesk.cli live-execute). "
            "The web server has no live-order endpoint and never receives API keys."
        ),
    }


def _round_size(size: float, decimals: int) -> float:
    q = 10**decimals
    return math.trunc(abs(size) * q + 1e-9) / q * (1 if size >= 0 else -1)


def plan_live_order(
    account_value: float,
    current_units: float,
    target_weight: float,
    mark_price: float,
    sz_decimals: int = 5,
    min_notional: float = MIN_ORDER_NOTIONAL,
) -> dict:
    """Turn a target weight into market-order legs, honouring the $10 minimum."""
    if account_value <= 0 or mark_price <= 0:
        raise LiveTradingError("Account value or mark price is not positive")
    raw_desired = float(target_weight) * float(account_value) / float(mark_price)
    desired = _round_size(raw_desired, sz_decimals)
    dq = desired - current_units
    old_sign = _sign(current_units, 1e-9)
    new_sign = _sign(desired, 1e-9)
    desired_notional = abs(desired) * mark_price
    trade_value = abs(dq) * mark_price
    plan: dict[str, Any] = {
        "account_value": round(account_value, 4),
        "mark_price": round(mark_price, 2),
        "target_weight": round(float(target_weight), 4),
        "current_units": round(current_units, 8),
        "desired_units": round(desired, 8),
        "desired_notional": round(desired_notional, 2),
        "delta_units": round(dq, 8),
        "delta_notional": round(trade_value, 2),
        "min_order_notional": min_notional,
        "legs": [],
        "action": "HOLD",
        "skip_reason": None,
    }
    eps = 1e-9
    if abs(dq) <= 1e-12:
        return plan

    legs: list[dict] = []
    skip = None
    if old_sign == 0:
        if desired_notional < min_notional - eps:
            skip = f"Target notional ${desired_notional:.2f} is below the ${min_notional:.0f} minimum order value."
        else:
            legs.append(
                {
                    "action": "OPEN " + ("LONG" if new_sign > 0 else "SHORT"),
                    "side": "buy" if new_sign > 0 else "sell",
                    "size": round(abs(desired), sz_decimals),
                    "reduce_only": False,
                    "notional": round(desired_notional, 2),
                }
            )
    elif new_sign == 0:
        legs.append(
            {
                "action": "CLOSE " + ("LONG" if old_sign > 0 else "SHORT"),
                "side": "sell" if old_sign > 0 else "buy",
                "size": round(abs(current_units), sz_decimals),
                "reduce_only": True,
                "notional": round(abs(current_units) * mark_price, 2),
            }
        )
    elif old_sign != new_sign:
        if desired_notional < min_notional - eps:
            skip = (
                f"Flip blocked: new leg notional ${desired_notional:.2f} is below the ${min_notional:.0f} minimum. "
                "Closing the old leg alone would leave the account flat."
            )
        else:
            legs.append(
                {
                    "action": "CLOSE " + ("LONG" if old_sign > 0 else "SHORT"),
                    "side": "sell" if old_sign > 0 else "buy",
                    "size": round(abs(current_units), sz_decimals),
                    "reduce_only": True,
                    "notional": round(abs(current_units) * mark_price, 2),
                }
            )
            legs.append(
                {
                    "action": "OPEN " + ("LONG" if new_sign > 0 else "SHORT"),
                    "side": "buy" if new_sign > 0 else "sell",
                    "size": round(abs(desired), sz_decimals),
                    "reduce_only": False,
                    "notional": round(desired_notional, 2),
                }
            )
    else:
        increasing = (new_sign * dq) > 0
        if trade_value < min_notional - eps:
            skip = (
                f"Resize skipped: ${trade_value:.2f} is below the ${min_notional:.0f} minimum order value. "
                "Small accounts below $10 of drift cannot rebalance."
            )
        elif abs(desired) < abs(current_units):
            legs.append(
                {
                    "action": "SCALE DOWN",
                    "side": "sell" if old_sign > 0 else "buy",
                    "size": round(abs(dq), sz_decimals),
                    "reduce_only": True,
                    "notional": round(trade_value, 2),
                }
            )
        else:
            legs.append(
                {
                    "action": "SCALE UP",
                    "side": "buy" if new_sign > 0 else "sell",
                    "size": round(abs(dq), sz_decimals),
                    "reduce_only": False,
                    "notional": round(trade_value, 2),
                }
            )

    if skip:
        plan["action"] = "SKIP"
        plan["skip_reason"] = skip
    elif legs:
        plan["legs"] = legs
        plan["action"] = " / ".join(leg["action"] for leg in legs)
    return plan


class HyperliquidBroker:
    """Thin wrapper over hyperliquid-python-sdk. Instantiated only for CLI live paths."""

    def __init__(self, network: str = "testnet", coin: str = "BTC"):
        env = live_environment()
        if not env["has_account_address"] or not env["has_api_private_key"]:
            raise LiveTradingError(
                "Live broker requires HL_ACCOUNT_ADDRESS and HL_API_PRIVATE_KEY (agent wallet key) in the environment."
            )
        try:
            from eth_account import Account
            from hyperliquid.exchange import Exchange
            from hyperliquid.info import Info
            from hyperliquid.utils import constants
        except ImportError as exc:  # pragma: no cover
            raise LiveTradingError("hyperliquid-python-sdk / eth-account are not installed") from exc

        self.network = network
        self.coin = coin
        self.account_address = os.environ["HL_ACCOUNT_ADDRESS"].strip()
        base_url = constants.TESTNET_API_URL if network == "testnet" else constants.MAINNET_API_URL
        self.base_url = base_url
        wallet = Account.from_key(os.environ["HL_API_PRIVATE_KEY"].strip())
        self.info = Info(base_url=base_url, skip_ws=True)
        self.exchange = Exchange(wallet=wallet, base_url=base_url, account_address=self.account_address)
        meta = hl_info(network, {"type": "meta"})
        self.sz_decimals = 5
        for asset in meta.get("universe", []):
            if asset.get("name") == coin:
                self.sz_decimals = int(asset["szDecimals"])
                break

    def symbol(self) -> str:
        return self.coin

    def account_snapshot(self) -> dict:
        state = self.info.user_state(self.account_address)
        margin = state.get("marginSummary", {})
        account_value = float(margin.get("accountValue", 0.0) or 0.0)
        withdrawable = float(state.get("withdrawable", 0.0) or 0.0)
        btc_units = 0.0
        positions: list[dict] = []
        for item in state.get("assetPositions", []):
            pos = item.get("position", {})
            if pos.get("coin") == self.coin:
                btc_units = float(pos.get("szi", 0.0) or 0.0)
            positions.append(
                {
                    "coin": pos.get("coin"),
                    "size": float(pos.get("szi", 0.0) or 0.0),
                    "entry_px": float(pos.get("entryPx", 0.0) or 0.0),
                    "position_value": float(pos.get("positionValue", 0.0) or 0.0),
                }
            )
        return {
            "account_value": account_value,
            "withdrawable": withdrawable,
            "btc_units": btc_units,
            "positions": positions,
            "network": self.network,
        }

    def set_leverage(self, leverage: int) -> Any:
        return self.exchange.update_leverage(int(leverage), self.coin, is_cross=True)

    def market_order(self, is_buy: bool, size: float, reduce_only: bool = False, slippage: float = 0.01) -> Any:
        size = round(float(size), self.sz_decimals)
        if size <= 0:
            raise LiveTradingError("Order size rounds to zero")
        if reduce_only:
            return self.exchange.market_close(self.coin, sz=size, slippage=slippage)
        return self.exchange.market_open(self.coin, is_buy, size, slippage=slippage)


def execute_live_plan(
    plan: dict,
    mark_price: float,
    broker: HyperliquidBroker | None = None,
    network: str = "testnet",
    execute: bool = False,
) -> dict:
    """Execute planned legs only when every gate is satisfied and execute=True.

    Without execute=True this returns the dry-run plan and performs no signed call.
    """
    readiness = live_readiness(network)
    result = {
        "dry_run": not execute,
        "network": network,
        "readiness": readiness,
        "plan": plan,
        "orders": [],
        "errors": [],
    }
    if not execute:
        if plan.get("action") == "SKIP":
            result["note"] = plan.get("skip_reason")
        elif plan.get("action") == "HOLD":
            result["note"] = "No order needed; position already at target within lot size."
        else:
            result["note"] = "Dry run only. Re-run with explicit execute flag after reviewing the plan."
        return result

    if not readiness["ready"]:
        failed = [c["label"] for c in readiness["checks"] if not c["pass"]]
        raise LiveTradingError("Live gates not satisfied: " + "; ".join(failed))
    if plan.get("action") in ("HOLD", "SKIP"):
        result["note"] = "No executable legs."
        return result
    if not os.environ.get("QUANTDESK_LIVE_EXECUTE_TOKEN"):
        # A second, CLI-only confirmation env var beyond the global risk acknowledgement.
        raise LiveTradingError(
            "Set QUANTDESK_LIVE_EXECUTE_TOKEN to a non-empty confirmation value for this terminal session "
            "before executing live orders."
        )

    active_broker = broker or HyperliquidBroker(network=network)
    from .config import CANONICAL

    leverage = max(1, int(math.ceil(CANONICAL.max_leverage)))  # account-level ceiling; sizing stays signal-driven
    result["leverage"] = leverage
    result["leverage_response"] = active_broker.set_leverage(leverage)
    for leg in plan.get("legs", []):
        try:
            resp = active_broker.market_order(
                is_buy=(leg["side"] == "buy"),
                size=float(leg["size"]),
                reduce_only=bool(leg.get("reduce_only")),
            )
            result["orders"].append({"leg": leg, "response": resp})
        except Exception as exc:  # surface exchange errors without suppressing them
            result["errors"].append({"leg": leg, "error": f"{type(exc).__name__}: {exc}"})
            break
    return result
