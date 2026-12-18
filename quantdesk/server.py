"""Local dashboard + paper engine server.

Binds 127.0.0.1 by default. Serves static dashboard assets and a small JSON API.
There is deliberately NO live-order endpoint here; live execution is CLI-only
and gated (see broker.execute_live_plan). API keys are never read or exposed by
this server.
"""

from __future__ import annotations

import json
import math
import threading
import time
import traceback
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from .activity import ActivityLog
from .broker import PaperBroker, live_readiness
from .config import ACTIVITY_LOG_PATH, BACKTEST_PATH, CANONICAL, ENGINE_STATE_PATH, HOST, PAPER_PATH, PORT, RUNTIME_DIR, STATIC_DIR
from .live import get_market_cached, reset_paper, run_paper_cycle
from .market import iso_from_ms

ENGINE_INTERVAL_S = 900  # paper engine cycle every 15 minutes; Hyperliquid funding is hourly
MARKET_TTL_S = 600
STATIC_FILES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/styles.css": ("styles.css", "text/css; charset=utf-8"),
    "/app.js": ("app.js", "application/javascript; charset=utf-8"),
}


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _fmt(value: Any, fmt: str = ",.2f", default: str = "?") -> str:
    """Format a numeric value for a log line without ever raising."""
    try:
        f = float(value)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(f):
        return default
    return format(f, fmt)


class Engine:
    """Paper-trading loop. Every action and cycle writes a human-readable log."""

    def __init__(
        self,
        network: str = "mainnet",
        enabled: bool = True,
        state_path: Path = PAPER_PATH,
        control_path: Path = ENGINE_STATE_PATH,
        log_path: Path = ACTIVITY_LOG_PATH,
        interval_s: int = ENGINE_INTERVAL_S,
        standalone: bool = False,
        starting_equity: float = 10.0,
        activity_max: int = 800,
    ):
        self.network = network
        self.enabled = enabled
        self.state_path = state_path
        self.control_path = control_path
        self.log_path = Path(log_path)
        self.interval_s = max(60, int(interval_s))
        self.standalone = bool(standalone)
        self.starting_equity = float(starting_equity)
        self.activity = ActivityLog(self.log_path, max_entries=activity_max)
        self.loop_running = False
        self.lock = threading.RLock()
        self._wake = threading.Event()
        self.last_cycle: dict | None = None
        self.last_error: str | None = None
        self.cycle_count = 0
        self.started_at = _iso_now()
        self._load_control()

    # ------------------------------------------------------------ activity log
    def log(self, level: str, event: str, message: str, **data: Any) -> dict:
        """Write to the persistent activity log and mirror a line to the console."""
        item = self.activity.add(level, event, message, **data)
        try:
            stamp = datetime.now().strftime("%H:%M:%S")
            print(f"[{stamp}] [{item['level'].upper()}] {message}", flush=True)
        except OSError:
            pass
        return item

    # ------------------------------------------------------------ pause/resume
    def _load_control(self) -> None:
        """Restore the last start/pause choice so a restart does not silently resume."""
        try:
            data = json.loads(self.control_path.read_text(encoding="utf-8"))
            if isinstance(data, dict) and isinstance(data.get("enabled"), bool):
                self.enabled = data["enabled"]
        except (OSError, ValueError, TypeError):
            pass

    def _save_control(self) -> None:
        try:
            self.control_path.parent.mkdir(parents=True, exist_ok=True)
            payload = {"enabled": bool(self.enabled), "updated_at": _iso_now()}
            self.control_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        except OSError:
            pass

    def set_enabled(self, enabled: bool) -> dict:
        with self.lock:
            was = self.enabled
            self.enabled = bool(enabled)
            self._save_control()
            if not self.enabled:
                self._wake.set()  # let a sleeping loop notice the pause promptly
            if was != self.enabled:
                if self.enabled:
                    self.log(
                        "info",
                        "engine_start_change",
                        f"Auto paper trading STARTED - cycles every {self.interval_s // 60} min. Starting with one cycle now.",
                    )
                else:
                    self.log(
                        "info",
                        "engine_pause",
                        "Auto paper trading PAUSED - no automatic cycles until started again. 'Run once now' still works, and the next UTC-day rebalance will wait until a cycle runs.",
                    )
            return {"enabled": self.enabled, "at": _iso_now()}

    def start(self) -> tuple[dict, str | None]:
        """Enable auto paper trading and run one cycle now so the user sees a result."""
        if not self.loop_running:
            raise RuntimeError(
                "Background paper engine is not running (server was started with --no-engine). "
                "Restart the server without --no-engine to enable automatic paper trading."
            )
        self.set_enabled(True)
        try:
            res = self.run_cycle(force_market=False, trigger="start")
            return res, None
        except Exception as exc:
            return {}, f"Auto paper trading is enabled, but the first cycle failed: {type(exc).__name__}: {exc}"

    def pause(self) -> dict:
        if not self.loop_running:
            raise RuntimeError(
                "Background paper engine is not running (server was started with --no-engine)."
            )
        return self.set_enabled(False)

    # -------------------------------------------------------------- one cycle
    def _log_cycle_details(self, res: dict) -> None:
        sig = res.get("signal") or {}
        paper = res.get("paper") or {}
        execution = res.get("execution") or {}
        target_date = res.get("target_date")
        stance = str(sig.get("stance") or "UNKNOWN")
        target_weight = float(sig.get("weight") or 0.0)
        funding_pct = sig.get("funding_pct")
        funding_pct_txt = f"{_fmt(float(funding_pct) * 100.0, '.1f')}%" if funding_pct is not None else "?"

        self.log(
            "info",
            "signal",
            (
                f"Checked signal from completed daily candle {sig.get('as_of', '?')} (for {sig.get('for_date', target_date)}): "
                f"{stance}, target {target_weight:+.2f}x. Close ${_fmt(sig.get('price'))} vs SMA100 ${_fmt(sig.get('sma_trend'))}; "
                f"EMA10 ${_fmt(sig.get('ema_fast'))} vs EMA30 ${_fmt(sig.get('ema_slow'))}; "
                f"7d funding percentile {funding_pct_txt} (short gate >= 80%); vol scale {_fmt(sig.get('scale'), '.2f')}x; "
                f"RSI14 {_fmt(sig.get('rsi14'), '.1f')}."
            ),
            as_of=sig.get("as_of"),
            stance=stance,
            target_weight=round(target_weight, 4),
        )
        rationale = sig.get("rationale")
        if rationale:
            self.log("info", "signal_reason", f"Why {stance}: {rationale}")

        charged = float(res.get("funding_charged") or 0.0)
        units = float(paper.get("units") or 0.0)
        if charged > 1e-12:
            self.log("info", "funding", f"Funding applied to the held position: ${charged:.4f} paid.", charged=round(charged, 6))
        elif charged < -1e-12:
            self.log("info", "funding", f"Funding applied to the held position: ${abs(charged):.4f} received.", charged=round(charged, 6))
        elif abs(units) < 1e-12:
            self.log("info", "funding", "Funding: $0.0000 - account is flat, so no funding is charged or received.")
        else:
            self.log("info", "funding", "Funding: $0.0000 - no new hourly funding timestamp since the last cycle.")

        if execution.get("executed"):
            t = execution.get("trade") or {}
            action = t.get("action", "TRADE")
            msg = (
                f"PAPER ORDER FILLED (simulated, no real order): {action} to {_fmt(t.get('target_weight'), '+.2f')}x "
                f"from {_fmt(t.get('from_weight'), '+.2f')}x at ${_fmt(t.get('price'))}; "
                f"{_fmt(abs(float(t.get('size_btc') or 0.0)), '.8f')} BTC (${_fmt(t.get('notional'))} notional); "
                f"fee ${_fmt(t.get('fee'), '.5f')}; equity after ${_fmt(t.get('equity_after'))}."
            )
            self.log(
                "trade",
                "paper_trade",
                msg,
                action=action,
                target_weight=t.get("target_weight"),
                size_btc=t.get("size_btc"),
                notional=t.get("notional"),
                fee=t.get("fee"),
                equity_after=t.get("equity_after"),
                target_date=t.get("target_date", target_date),
            )
        elif execution.get("already_processed"):
            self.log(
                "info",
                "no_trade",
                f"No trade: target date {target_date} was already evaluated on an earlier cycle today. "
                "The strategy evaluates once per UTC day and only rebalances when the target changes.",
                target_date=target_date,
                already_processed=True,
            )
        elif execution.get("reason"):
            reason = str(execution.get("reason"))
            low = reason.lower()
            skipped = ("skipped" in low) or ("below" in low) or ("halted" in low) or ("no positive" in low)
            self.log(
                "warn" if skipped else "info",
                "no_trade",
                f"No trade for target date {target_date}: {reason}",
                target_date=target_date,
                reason=reason,
            )
        else:
            self.log(
                "info",
                "no_trade",
                f"No trade for target date {target_date}: the held position already matches the target weight "
                f"({_fmt(paper.get('target_weight'), '+.2f')}x) or the change is too small to matter.",
                target_date=target_date,
            )

    def run_cycle(self, force_market: bool = False, trigger: str = "auto") -> dict:
        with self.lock:
            t0 = time.time()
            self.cycle_count += 1
            n = self.cycle_count
            reasons = {
                "auto": "automatic cycle",
                "manual": "manual run",
                "refresh": "refresh live data",
                "reset": "reset account",
                "start": "auto trading start",
            }
            why = reasons.get(trigger, str(trigger))
            if force_market:
                why += ", clearing market cache"
            self.log("info", "cycle_start", f"Cycle #{n} started - {why}.")
            try:
                info: dict = {}
                market, _sig = get_market_cached(self.network, ttl_s=MARKET_TTL_S, force=force_market, info=info)
                snapshot = iso_from_ms(market.fetched_at_ms)
                if info.get("source") == "cache":
                    self.log(
                        "info",
                        "market_check",
                        f"Market check: BTC mid ${_fmt(market.mark)} from cached Hyperliquid snapshot {_fmt(info.get('age_s'), '.0f')}s old "
                        f"(captured {snapshot}); TTL {MARKET_TTL_S // 60} min. Refreshing live data forces a new fetch.",
                        mark=round(float(market.mark), 2),
                        source="cache",
                    )
                else:
                    self.log(
                        "info",
                        "market_check",
                        f"Market check: fetched fresh Hyperliquid public data - BTC mid ${_fmt(market.mark)}, "
                        f"bid ${_fmt(market.bid)}, ask ${_fmt(market.ask)} (captured {snapshot}).",
                        mark=round(float(market.mark), 2),
                        source="network",
                    )
                res = run_paper_cycle(self.network, state_path=self.state_path, market=market, starting_equity=self.starting_equity)
                self._log_cycle_details(res)

                duration = round(time.time() - t0, 2)
                execution = res.get("execution") or {}
                paper = res.get("paper") or {}
                executed = bool(execution.get("executed"))
                reason_low = str(execution.get("reason") or "").lower()
                if executed:
                    outcome = "paper trade executed"
                elif execution.get("already_processed"):
                    outcome = "no trade needed"
                elif any(k in reason_low for k in ("skipped", "below", "halted", "no positive")):
                    outcome = "order skipped"
                else:
                    outcome = "no change"
                if self.enabled and (self.loop_running or self.standalone):
                    nxt = f" Next automatic check in ~{self.interval_s // 60} min."
                else:
                    nxt = " Automatic cycles are paused/off; nothing will run until you start auto trading or click 'Run once now'."
                self.log(
                    "info",
                    "cycle_done",
                    f"Cycle #{n} complete in {duration}s - {outcome}. Equity ${_fmt(paper.get('equity'))}, "
                    f"{paper.get('position_side', 'FLAT')} {_fmt(paper.get('position_weight'), '+.2f')}x at mark ${_fmt(paper.get('mark'))}.{nxt}",
                    duration_s=duration,
                    executed=executed,
                    equity=paper.get("equity"),
                    position_side=paper.get("position_side"),
                )
                self.last_cycle = {
                    "ok": True,
                    "at": _iso_now(),
                    "duration_s": duration,
                    "executed": executed,
                    "target_date": res.get("target_date"),
                    "cycle": n,
                    "trigger": trigger,
                }
                self.last_error = None
                return res
            except Exception as exc:
                duration = round(time.time() - t0, 2)
                self.last_error = f"{type(exc).__name__}: {exc}"
                self.last_cycle = {
                    "ok": False,
                    "at": _iso_now(),
                    "duration_s": duration,
                    "error": self.last_error,
                    "cycle": n,
                    "trigger": trigger,
                }
                self.log(
                    "error",
                    "cycle_error",
                    f"Cycle #{n} FAILED after {duration}s: {self.last_error}. Paper state was left at its last saved point; "
                    "the engine will retry on the next cycle if auto trading is running.",
                )
                raise

    def reset_and_run(self) -> dict:
        with self.lock:
            self.log("info", "account_reset", f"Paper account reset requested - setting equity to ${self.starting_equity:.2f} flat and clearing trades/history.")
            reset_paper(self.network, state_path=self.state_path, starting_equity=self.starting_equity)
        res = self.run_cycle(force_market=False, trigger="reset")
        p = res.get("paper") or {}
        self.log(
            "info",
            "account_reset_done",
            f"Paper account reset complete: equity ${_fmt(p.get('equity'))}, {p.get('position_side', 'FLAT')}. History starts again from this cycle.",
        )
        return res

    def loop(self) -> None:
        self.loop_running = True
        state = "ON" if self.enabled else "OFF (paused from saved state)"
        self.log(
            "info",
            "engine_online",
            f"Paper engine online - auto paper trading is {state}; one cycle every {self.interval_s // 60} min on Hyperliquid {self.network} public data. "
            "No real orders are ever sent from this dashboard.",
        )
        while True:
            if self.enabled:
                try:
                    self.run_cycle(force_market=False, trigger="auto")
                except Exception:
                    # The failure is already logged with event=cycle_error and kept in self.last_error.
                    pass
            self._wake.wait(self.interval_s)
            self._wake.clear()


def _load_backtest() -> dict | None:
    try:
        return json.loads(BACKTEST_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def _load_paper_state(network: str, state_path: Path = PAPER_PATH) -> dict:
    try:
        state = json.loads(state_path.read_text(encoding="utf-8"))
        broker = PaperBroker(network=network, path=state_path)
        # Broker reloads from disk; use its computed public view.
        if state.get("version") == 1:
            return broker.public_state()
    except (OSError, ValueError):
        pass
    return PaperBroker(network=network, path=state_path).public_state()


def build_dashboard(engine: Engine) -> dict:
    report = _load_backtest()
    paper = _load_paper_state(engine.network, engine.state_path)
    return {
        "ok": True,
        "server_time": _iso_now(),
        "mode": "paper",
        "venue": "Hyperliquid BTC perpetual (public data)",
        "params": CANONICAL.to_dict(),
        "engine": {
            "enabled": bool(engine.enabled),
            "loop_running": bool(engine.loop_running),
            "status": "running" if (engine.enabled and engine.loop_running) else ("paused" if engine.loop_running else "manual"),
            "started_at": engine.started_at,
            "network": engine.network,
            "interval_s": ENGINE_INTERVAL_S,
            "market_ttl_s": MARKET_TTL_S,
            "last_cycle": engine.last_cycle,
            "last_error": engine.last_error,
        },
        "market": paper.get("latest_market"),
        "signal": paper.get("latest_signal"),
        "paper": paper,
        "live": live_readiness(),
        "activity": {
            "entries": engine.activity.recent(200),
            "total": engine.activity.count(),
            "file": f"runtime/{engine.activity.path.name}",
        },
        "backtest": {
            "available": report is not None,
            "generated_at": report.get("generated_at") if report else None,
            "summary": report.get("summary") if report else None,
        },
    }


class Handler(BaseHTTPRequestHandler):
    engine: Engine  # attached by make_server

    server_version = "QuantDeskLocal/1.0"

    def log_message(self, fmt: str, *args: Any) -> None:  # quieter console
        print(f"[{datetime.now().strftime('%H:%M:%S')}] {fmt % args}")

    def _send(self, status: int, body: bytes, content_type: str, extra: dict | None = None) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        if extra:
            for k, v in extra.items():
                self.send_header(k, v)
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _json(self, status: int, payload: Any) -> None:
        self._send(status, json.dumps(payload, allow_nan=False).encode("utf-8"), "application/json; charset=utf-8")

    def _read_json(self) -> dict:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if length <= 0 or length > 1_000_000:
            return {}
        try:
            data = json.loads(self.rfile.read(length).decode("utf-8"))
            return data if isinstance(data, dict) else {}
        except (ValueError, UnicodeDecodeError):
            return {}

    def _post_guard(self) -> bool:
        # Require a custom header so cross-site form posts cannot trigger local actions.
        return self.headers.get("X-QuantDesk") == "1"

    def do_GET(self) -> None:  # noqa: N802
        path = urlparse(self.path).path
        try:
            if path in STATIC_FILES:
                filename, ctype = STATIC_FILES[path]
                file_path = STATIC_DIR / filename
                if not file_path.exists():
                    self._send(404, b"Not found", "text/plain; charset=utf-8")
                    return
                self._send(200, file_path.read_bytes(), ctype)
                return
            if path == "/favicon.ico":
                self._send(204, b"", "image/x-icon")
                return
            if path == "/api/health":
                self._json(200, {"ok": True, "time": _iso_now(), "mode": "paper", "live_enabled_in_server": False})
                return
            if path == "/api/dashboard":
                self._json(200, build_dashboard(self.engine))
                return
            if path == "/api/backtest":
                report = _load_backtest()
                if report is None:
                    self._json(404, {"ok": False, "error": "No backtest report. Run: python -m quantdesk.cli backtest"})
                    return
                self._json(200, report)
                return
            if path == "/api/paper":
                self._json(200, {"ok": True, "paper": _load_paper_state(self.engine.network, self.engine.state_path), "engine": build_dashboard(self.engine)["engine"]})
                return
            if path == "/api/live/status":
                self._json(200, {"ok": True, "live": live_readiness()})
                return
            self._json(404, {"ok": False, "error": "Not found"})
        except Exception as exc:
            traceback.print_exc()
            self._json(500, {"ok": False, "error": f"{type(exc).__name__}: {exc}"})

    def do_POST(self) -> None:  # noqa: N802
        path = urlparse(self.path).path
        if not self._post_guard():
            self._json(403, {"ok": False, "error": "Missing X-QuantDesk header"})
            return
        body = self._read_json()
        try:
            if path == "/api/paper/run":
                try:
                    res = self.engine.run_cycle(force_market=bool(body.get("refresh", False)), trigger="manual")
                except Exception as exc:
                    self._json(502, {"ok": False, "error": f"Paper cycle failed: {type(exc).__name__}: {exc}", "dashboard": build_dashboard(self.engine)})
                    return
                dash = build_dashboard(self.engine)
                dash["cycle"] = {"execution": res.get("execution"), "funding_charged": res.get("funding_charged")}
                self._json(200, dash)
                return
            if path == "/api/paper/reset":
                if body.get("confirm") != "RESET":
                    self._json(400, {"ok": False, "error": 'Send {"confirm":"RESET"} to reset the paper account.'})
                    return
                try:
                    self.engine.reset_and_run()
                except Exception as exc:
                    # Reset itself succeeded; surface the refresh error with the fresh state.
                    self._json(200, {"ok": True, "warning": f"Paper account reset; refresh failed: {type(exc).__name__}: {exc}", "dashboard": build_dashboard(self.engine)})
                    return
                dash = build_dashboard(self.engine)
                self._json(200, {"ok": True, "reset": True, "dashboard": dash})
                return
            if path == "/api/engine/refresh":
                try:
                    res = self.engine.run_cycle(force_market=True, trigger="refresh")
                except Exception as exc:
                    self._json(502, {"ok": False, "error": f"Refresh failed: {type(exc).__name__}: {exc}", "dashboard": build_dashboard(self.engine)})
                    return
                dash = build_dashboard(self.engine)
                dash["cycle"] = {"execution": res.get("execution"), "funding_charged": res.get("funding_charged")}
                self._json(200, dash)
                return
            if path == "/api/engine/start":
                try:
                    res, warning = self.engine.start()
                except RuntimeError as exc:
                    self._json(409, {"ok": False, "error": str(exc), "dashboard": build_dashboard(self.engine)})
                    return
                dash = build_dashboard(self.engine)
                if warning:
                    dash["warning"] = warning
                if res:
                    dash["cycle"] = {"execution": res.get("execution"), "funding_charged": res.get("funding_charged")}
                self._json(200, dash)
                return
            if path == "/api/engine/pause":
                try:
                    self.engine.pause()
                except RuntimeError as exc:
                    self._json(409, {"ok": False, "error": str(exc), "dashboard": build_dashboard(self.engine)})
                    return
                dash = build_dashboard(self.engine)
                dash["paused"] = True
                self._json(200, dash)
                return
            self._json(404, {"ok": False, "error": "Not found"})
        except Exception as exc:
            traceback.print_exc()
            self._json(500, {"ok": False, "error": f"{type(exc).__name__}: {exc}"})


def make_server(host: str = HOST, port: int = PORT, engine: Engine | None = None) -> ThreadingHTTPServer:
    eng = engine or Engine(network="mainnet", enabled=False)
    handler_cls = type("BoundHandler", (Handler,), {"engine": eng})
    ThreadingHTTPServer.allow_reuse_address = True
    httpd = ThreadingHTTPServer((host, port), handler_cls)
    httpd.daemon_threads = True
    return httpd


def serve(host: str = HOST, port: int = PORT, engine: bool = True, network: str = "mainnet", open_browser: bool = False) -> None:
    RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
    eng = Engine(network=network, enabled=engine)
    httpd = make_server(host, port, eng)
    if engine:
        eng.loop_running = True
        threading.Thread(target=eng.loop, name="paper-engine", daemon=True).start()
    else:
        eng.log("info", "server_manual", "Dashboard started in manual mode (--no-engine): automatic paper trading is OFF. Use 'Run once now' to evaluate manually.")
    url = f"http://{host}:{port}"
    print(f"QuantDesk Aegis dashboard: {url}")
    print("Mode: PAPER ONLY. No live-order endpoint exists in this server.")
    print("Live execution is CLI-only and gated: python -m quantdesk.cli live-execute (dry run by default).")
    print(f"Paper engine: {'every ' + str(ENGINE_INTERVAL_S) + 's on ' + network + ' public data' if engine else 'disabled'}")
    print("Press Ctrl+C to stop.")
    if open_browser:
        import webbrowser

        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever(poll_interval=0.5)
    except KeyboardInterrupt:
        print("\nStopping server...")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    serve()
