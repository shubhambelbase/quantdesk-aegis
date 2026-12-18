"""Non-interactive runner for scheduled (GitHub Actions / cron) paper cycles.

One invocation = one paper cycle against live Hyperliquid public data. State
files live in a caller-chosen directory so CI can restore and publish them
between isolated jobs. There are no exchange credentials and no live orders.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from .config import RUNTIME_DIR
from .live import reset_paper


def run_standalone_cycle(
    network: str = "mainnet",
    state_dir: Path = RUNTIME_DIR,
    starting_equity: float = 100.0,
    activity_max: int = 8000,
    force_market: bool = False,
    reset: bool = False,
) -> dict[str, Any]:
    """Run one paper cycle using Engine logging; never raises on cycle failure.

    Returns a dict with `ok`, `paused`, `error`, `result` (the cycle payload when
    it ran) and `engine` (with the ActivityLog and last_error for inspection).
    """
    from .server import Engine  # local import keeps server dependencies optional

    d = Path(state_dir)
    d.mkdir(parents=True, exist_ok=True)
    eng = Engine(
        network=network,
        enabled=True,
        state_path=d / "paper_state.json",
        control_path=d / "engine_state.json",
        log_path=d / "paper_activity.jsonl",
        standalone=True,
        starting_equity=starting_equity,
        activity_max=activity_max,
    )
    if not eng.control_path.exists():
        eng._save_control()  # persist the initial enabled=true flag for the state branch
    out: dict[str, Any] = {"ok": True, "paused": False, "error": None, "result": None, "engine": eng}
    if reset:
        eng.log(
            "info",
            "account_reset",
            f"Paper account reset requested - setting equity to ${eng.starting_equity:.2f} flat and clearing trades/history.",
        )
        reset_paper(network, state_path=eng.state_path, starting_equity=eng.starting_equity)
        eng.log("info", "account_reset_done", f"Paper account reset complete: equity ${eng.starting_equity:.2f}, FLAT. History starts again from this cycle.")
    if not eng.enabled:
        out["paused"] = True
        return out
    try:
        out["result"] = eng.run_cycle(force_market=force_market, trigger="auto")
    except Exception as exc:  # Engine already logged cycle_error and stored last_error
        out["ok"] = False
        out["error"] = f"{type(exc).__name__}: {exc}"
    return out
