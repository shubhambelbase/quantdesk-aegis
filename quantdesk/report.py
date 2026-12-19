"""Static status report for the GitHub Actions paper experiment.

Reads the same state/log files the local dashboard uses and renders one
self-contained HTML page (no server, no JavaScript required) plus a compact
JSON summary. The page is published on the `paper-state` branch and served by
GitHub Pages; it never contains credentials or live-trading controls.
"""

from __future__ import annotations

import html
import json
import math
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .activity import ActivityLog
from .broker import PaperBroker
from .config import RUNTIME_DIR

ACT_LABELS = {
    "cycle_start": "CYCLE START",
    "market_check": "PRICE CHECK",
    "signal": "SIGNAL",
    "signal_reason": "WHY",
    "funding": "FUNDING",
    "paper_trade": "PAPER TRADE",
    "no_trade": "NO TRADE",
    "cycle_done": "CYCLE DONE",
    "cycle_error": "CYCLE ERROR",
    "engine_online": "ENGINE ONLINE",
    "engine_start_change": "ENGINE START",
    "engine_pause": "ENGINE PAUSE",
    "server_manual": "ENGINE OFF",
    "account_reset": "ACCOUNT RESET",
    "account_reset_done": "RESET DONE",
}


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _esc(value: Any) -> str:
    return html.escape("" if value is None else str(value), quote=True)


def _num(value: Any, default: float | None = None) -> float | None:
    try:
        f = float(value)
    except (TypeError, ValueError):
        return default
    return f if math.isfinite(f) else default


def _usd(value: Any, digits: int = 2, sign: bool = False) -> str:
    f = _num(value)
    if f is None:
        return "-"
    body = f"{abs(f):,.{digits}f}"
    if f < 0:
        return f"-${body}"
    return f"+${body}" if sign else f"${body}"


def _pct(value: Any, digits: int = 2, sign: bool = True) -> str:
    f = _num(value)
    if f is None:
        return "-"
    prefix = "+" if (sign and f > 0) else ""
    return f"{prefix}{f * 100:.{digits}f}%"


def _weight(value: Any, digits: int = 2) -> str:
    f = _num(value)
    return "-" if f is None else f"{f:+.{digits}f}x"


def _parse_dt(value: Any) -> datetime | None:
    if not value:
        return None
    try:
        d = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    if d.tzinfo is None:
        d = d.replace(tzinfo=timezone.utc)
    return d.astimezone(timezone.utc)


def _fmt_dt(value: Any, fmt: str = "%Y-%m-%d %H:%M UTC") -> str:
    d = _parse_dt(value)
    return d.strftime(fmt) if d else "-"


def _downsample(points: list[dict], max_points: int = 420) -> list[dict]:
    pts = [p for p in points if isinstance(p, dict) and _num(p.get("equity")) is not None]
    if len(pts) <= max_points:
        return pts
    step = (len(pts) - 1) / float(max_points - 1)
    out = [pts[int(round(i * step))] for i in range(max_points)]
    out[-1] = pts[-1]
    return out


def build_report(
    state_dir: Path = RUNTIME_DIR,
    repo: str | None = None,
    run_url: str | None = None,
    activity_limit: int = 120,
) -> dict[str, Any]:
    """Load paper state + activity into a compact, HTML-ready report dict."""
    d = Path(state_dir)
    state_path = d / "paper_state.json"
    base: dict[str, Any] = {
        "ok": False,
        "generated_at": _iso_now(),
        "repo": repo,
        "run_url": run_url,
        "message": "No paper cycle has run yet.",
    }
    if not state_path.exists():
        return base
    try:
        raw = json.loads(state_path.read_text(encoding="utf-8"))
        if not isinstance(raw, dict) or raw.get("version") != 1:
            base["message"] = "Paper state file is not readable yet."
            return base
        broker = PaperBroker(network=str(raw.get("network") or "mainnet"), path=state_path)
        st = broker.public_state()
    except (OSError, ValueError, TypeError):
        base["message"] = "Paper state file is not readable yet."
        return base

    log = ActivityLog(d / "paper_activity.jsonl", max_entries=100_000)
    entries = log.recent(activity_limit)
    history = _downsample([p for p in st.get("history", []) if isinstance(p, dict)], 420)
    trades = [t for t in st.get("trades", []) if isinstance(t, dict)][:25]
    skipped = [s for s in st.get("skipped", []) if isinstance(s, dict)][:12]
    sig = st.get("latest_signal") if isinstance(st.get("latest_signal"), dict) else {}
    market = st.get("latest_market") if isinstance(st.get("latest_market"), dict) else {}
    equity = _num(st.get("equity"), 0.0) or 0.0
    start_eq = _num(st.get("starting_equity"), 0.0) or 0.0
    mark_ms = _num(st.get("last_mark_ms"))
    mark_time = (
        datetime.fromtimestamp(mark_ms / 1000.0, tz=timezone.utc).isoformat()
        if mark_ms is not None
        else None
    )
    account = {
        "mode": "paper",
        "venue": st.get("venue") or "Hyperliquid public data",
        "network": st.get("network") or "mainnet",
        "starting_equity": round(start_eq, 4),
        "equity": round(equity, 4),
        "pnl": round(equity - start_eq, 4),
        "total_return": st.get("total_return"),
        "position_side": st.get("position_side") or "FLAT",
        "position_weight": st.get("position_weight"),
        "units": _num(st.get("units"), 0.0),
        "position_notional": st.get("position_notional"),
        "mark": st.get("mark"),
        "mark_time": mark_time,
        "fees_paid": round(_num(st.get("fees_paid"), 0.0) or 0.0, 5),
        "funding_paid": round(_num(st.get("funding_paid"), 0.0) or 0.0, 5),
        "created_at": st.get("created_at"),
        "updated_at": st.get("updated_at"),
        "last_target_date": st.get("last_target_date"),
        "last_signal_date": st.get("last_signal_date"),
        "target_weight": st.get("target_weight"),
        "halted": bool(st.get("halted")),
        "last_cycle": st.get("last_cycle") if isinstance(st.get("last_cycle"), dict) else None,
    }
    signal = {
        "as_of": sig.get("as_of"),
        "for_date": sig.get("for_date"),
        "stance": sig.get("stance"),
        "weight": sig.get("weight"),
        "price": sig.get("price"),
        "ema_fast": sig.get("ema_fast"),
        "ema_slow": sig.get("ema_slow"),
        "sma_trend": sig.get("sma_trend"),
        "rsi14": sig.get("rsi14"),
        "rv": sig.get("rv"),
        "scale": sig.get("scale"),
        "funding_pct": sig.get("funding_pct"),
        "funding_7d": sig.get("funding_7d"),
        "rationale": sig.get("rationale"),
    }
    return {
        "ok": True,
        "generated_at": _iso_now(),
        "repo": repo,
        "run_url": run_url,
        "account": account,
        "signal": signal,
        "market": {
            "fetched_at_ms": market.get("fetched_at_ms"),
            "funding_latest_hourly": market.get("funding_latest_hourly"),
            "funding_annualized_latest": market.get("funding_annualized_latest"),
            "spread_bps": market.get("spread_bps"),
        },
        "history": history,
        "history_total": len(st.get("history", [])),
        "trades": trades,
        "skipped": skipped,
        "activity": entries,
        "activity_total": len(entries),
    }


def _svg_chart(history: list[dict], starting_equity: float) -> str:
    pts = [p for p in history if _num(p.get("equity")) is not None and _num(p.get("t")) is not None]
    if not pts:
        return '<p class="muted">No equity history is available yet. The first completed cycle will add the first point.</p>'
    W, H, L, R, T, B = 960.0, 280.0, 66.0, 18.0, 18.0, 32.0
    vals = [_num(p.get("equity"), 0.0) or 0.0 for p in pts]
    lo, hi = min(vals + [starting_equity]), max(vals + [starting_equity])
    if hi - lo < 1e-6:
        hi = lo + 1.0
        lo = max(0.0, lo - 0.5)
    pad = (hi - lo) * 0.10
    lo = max(0.0, lo - pad)
    hi = hi + pad
    ts = [_num(p.get("t"), 0.0) or 0.0 for p in pts]
    t0, t1 = min(ts), max(ts)
    span = (t1 - t0) or 1.0

    def x(t: float) -> float:
        if t1 == t0:
            return L + (W - L - R) / 2.0
        return L + (t - t0) / span * (W - L - R)

    def y(v: float) -> float:
        return T + (hi - v) / (hi - lo) * (H - T - B)

    parts: list[str] = [
        f'<svg class="chart" viewBox="0 0 {W:.0f} {H:.0f}" role="img" aria-label="Paper account equity over time" preserveAspectRatio="xMidYMid meet">'
    ]
    for i in range(5):
        v = lo + (hi - lo) * i / 4.0
        yy = y(v)
        parts.append(f'<line x1="{L:.1f}" y1="{yy:.1f}" x2="{W - R:.1f}" y2="{yy:.1f}" class="grid"/>')
        parts.append(f'<text x="{L - 8:.1f}" y="{yy + 3.5:.1f}" text-anchor="end" class="axis">{_esc(_usd(v, 2))}</text>')
    if lo <= starting_equity <= hi:
        sy = y(starting_equity)
        parts.append(f'<line x1="{L:.1f}" y1="{sy:.1f}" x2="{W - R:.1f}" y2="{sy:.1f}" class="start-line"/>')
        parts.append(f'<text x="{W - R:.1f}" y="{sy - 5:.1f}" text-anchor="end" class="start-label">start {_esc(_usd(starting_equity, 2))}</text>')
    coords = [(x(t), y(v)) for t, v in zip(ts, vals)]
    if len(coords) > 1:
        line = " ".join(f"{'M' if i == 0 else 'L'}{cx:.1f},{cy:.1f}" for i, (cx, cy) in enumerate(coords))
        area = line + f" L{coords[-1][0]:.1f},{H - B:.1f} L{coords[0][0]:.1f},{H - B:.1f} Z"
        parts.append(f'<path d="{area}" class="area"/>')
        parts.append(f'<path d="{line}" class="line"/>')
    lx, ly = coords[-1]
    parts.append(f'<circle cx="{lx:.1f}" cy="{ly:.1f}" r="4.2" class="dot"/>')
    for frac, anchor in ((0.0, "start"), (0.5, "middle"), (1.0, "end")):
        tval = t0 + span * frac
        dt = datetime.fromtimestamp(tval / 1000.0, tz=timezone.utc)
        label = dt.strftime("%d %b %H:%M UTC") if span > 2 * 86400 * 1000 else dt.strftime("%H:%M UTC")
        parts.append(f'<text x="{L + (W - L - R) * frac:.1f}" y="{H - 9:.1f}" text-anchor="{anchor}" class="axis">{_esc(label)}</text>')
    parts.append("</svg>")
    return "".join(parts)


def _activity_items(entries: list[dict]) -> str:
    if not entries:
        return '<li class="activity-empty">No activity recorded yet. The first scheduled cycle will add entries here.</li>'
    out: list[str] = []
    last_day = None
    for e in entries:
        day = _fmt_dt(e.get("at"), "%Y-%m-%d")
        if day != last_day:
            out.append(f'<li class="activity-day"><span>{_esc(day)} UTC</span></li>')
            last_day = day
        level = e.get("level") if e.get("level") in {"trade", "warn", "error"} else "info"
        label = ACT_LABELS.get(str(e.get("event")), str(e.get("event") or "LOG").replace("_", " ").upper())
        clock = _fmt_dt(e.get("at"), "%H:%M:%S UTC")
        out.append(
            f'<li class="activity-item is-{_esc(level)}">'
            f'<span class="act-time">{_esc(clock)}</span>'
            f'<span class="act-tag tag-{_esc(level)}">{_esc(label)}</span>'
            f'<span class="act-msg">{_esc(e.get("message"))}</span></li>'
        )
    return "".join(out)


def _simple_status(side: str) -> tuple[str, str, str]:
    s = (side or "FLAT").upper()
    if s == "LONG":
        return "Holding Long", "Betting BTC goes up.", "long"
    if s == "SHORT":
        return "Holding Short", "Betting BTC goes down.", "short"
    return "Waiting in cash", "No trade is open right now.", "flat"


def _simple_why(stance: str, rationale: str | None) -> str:
    raw = (rationale or "").strip()
    low = raw.lower()
    st = (stance or "FLAT").upper()
    if "not crowded enough to justify a short" in low:
        return "BTC is in a downtrend, and traders are not overly bullish enough to bet against it. The bot is staying safely in cash."
    if st == "LONG":
        return "BTC is in a clear uptrend, so the bot is holding a simulated buy position."
    if st == "SHORT":
        return "BTC is in a downtrend and funding is crowded, so the bot is holding a simulated short position."
    if st == "FLAT":
        return raw or "Market conditions do not trigger a buy or short right now, so the bot is waiting in cash."
    return raw or "Waiting for the next daily market check."


def _simple_trades_table(trades: list[dict]) -> str:
    if not trades:
        return '<p class="muted">No trades yet. The bot only buys or sells when a daily signal flips, and stays in cash when unsure.</p>'
    rows = []
    for t in trades[:10]:
        action = str(t.get("action") or "TRADE")
        plain = (
            "Opened trade"
            if action.startswith("OPEN")
            else ("Closed trade" if action.startswith("CLOSE") else ("Flipped direction" if "FLIP" in action else "Adjusted size"))
        )
        cls = "act-open" if action.startswith("OPEN") else ("act-close" if action.startswith("CLOSE") else ("act-flip" if "FLIP" in action else "act-scale"))
        rows.append(
            "<tr>"
            f"<td class='mono'>{_esc(_fmt_dt(t.get('time'), '%Y-%m-%d %H:%M'))}</td>"
            f"<td><span class='trade-action {cls}'>{_esc(plain)}</span></td>"
            f"<td class='mono'>{_esc(_usd(t.get('price')))}</td>"
            f"<td class='mono'>{_esc(_usd(t.get('equity_after')))}</td>"
            "</tr>"
        )
    return (
        '<div class="table-wrap"><table><thead><tr>'
        "<th>When (UTC)</th><th>What happened</th><th>BTC price</th><th>Balance after</th>"
        "</tr></thead><tbody>" + "".join(rows) + "</tbody></table></div>"
    )


def _trades_table(trades: list[dict]) -> str:
    if not trades:
        return '<p class="muted">No paper trades yet. The strategy only rebalances once per UTC day, and only when the target weight changes.</p>'
    rows = []
    for t in trades:
        action = str(t.get("action") or "TRADE")
        cls = "act-open" if action.startswith("OPEN") else ("act-close" if action.startswith("CLOSE") else ("act-flip" if "FLIP" in action else "act-scale"))
        size_txt = f"{(_num(t.get('size_btc'), 0.0) or 0.0):+.8f} BTC"
        rows.append(
            "<tr>"
            f"<td class='mono'>{_esc(_fmt_dt(t.get('time'), '%Y-%m-%d %H:%M'))}</td>"
            f"<td><span class='trade-action {cls}'>{_esc(action)}</span></td>"
            f"<td class='mono'>{_esc(_weight(t.get('from_weight')))} &rarr; {_esc(_weight(t.get('target_weight')))}</td>"
            f"<td class='mono'>{_esc(_usd(t.get('price')))}</td>"
            f"<td class='mono'>{_esc(size_txt)}</td>"
            f"<td class='mono'>{_esc(_usd(t.get('notional')))}</td>"
            f"<td class='mono'>{_esc(_usd(t.get('fee'), 4))}</td>"
            f"<td class='mono'>{_esc(_usd(t.get('equity_after')))}</td>"
            "</tr>"
        )
    return (
        '<div class="table-wrap"><table><thead><tr>'
        "<th>Time (UTC)</th><th>Action</th><th>Weight</th><th>Price</th><th>Size</th><th>Notional</th><th>Fee</th><th>Equity after</th>"
        "</tr></thead><tbody>" + "".join(rows) + "</tbody></table></div>"
    )


def _skipped_table(skipped: list[dict]) -> str:
    if not skipped:
        return ""
    rows = []
    for s in skipped:
        rows.append(
            "<tr>"
            f"<td class='mono'>{_esc(_fmt_dt(s.get('time'), '%Y-%m-%d %H:%M'))}</td>"
            f"<td class='mono'>{_esc(s.get('target_date') or '-')}</td>"
            f"<td class='mono'>{_esc(_weight(s.get('target_weight')))}</td>"
            f"<td class='mono'>{_esc(_usd(s.get('requested_delta_notional')))}</td>"
            f"<td>{_esc(s.get('reason') or '')}</td>"
            "</tr>"
        )
    return (
        '<article class="card">'
        '<div class="panel-head"><div><p class="kicker">Skipped orders</p><h2>Orders the rules declined to place</h2></div></div>'
        '<div class="table-wrap"><table><thead><tr><th>Time (UTC)</th><th>Target date</th><th>Target</th><th>Requested notional</th><th>Reason</th></tr></thead><tbody>'
        + "".join(rows)
        + "</tbody></table></div></article>"
    )


_CSS = """
:root{--canvas:#f6f4ee;--surface:#fff;--subtle:#efece3;--ink:#18181b;--ink2:#45454d;--muted:#68635c;--line:#dfd9cc;--strong:#c7bfae;--yes:#166534;--yesbg:#e6f2e9;--yesline:#a7d3b2;--no:#991b1b;--nobg:#fbe9e7;--noline:#e9b4ad;--warn:#8a5a08;--warnbg:#fbf3dd;--warnline:#e4d096;--display:"Newsreader",Georgia,"Times New Roman",serif;--sans:"Plus Jakarta Sans",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;--mono:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:var(--canvas);color:var(--ink);font-family:var(--sans);font-size:15px;line-height:1.6;-webkit-font-smoothing:antialiased}
a{color:inherit;text-decoration-color:var(--strong);text-underline-offset:3px}a:hover{text-decoration-color:var(--ink)}
.top{background:var(--ink);color:var(--canvas);padding:18px 0;border-bottom:1px solid #000}.top-inner,.shell{max-width:1180px;margin:0 auto;padding:0 28px}.top-inner{display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap}
.brand{display:flex;align-items:center;gap:12px}.mark{display:grid;place-items:center;width:38px;height:38px;border:1px solid var(--canvas);font-family:var(--display);font-size:1.05rem;font-weight:600}.brand-name{font-family:var(--display);font-size:1.25rem;font-weight:600;line-height:1.1}.brand-sub{display:block;font-family:var(--mono);font-size:.62rem;letter-spacing:.08em;text-transform:uppercase;color:#b9b4aa;margin-top:3px}
.pill{display:inline-flex;align-items:center;gap:7px;padding:5px 11px;border:1px solid #3f3f46;border-radius:999px;font-family:var(--mono);font-size:.64rem;letter-spacing:.07em;text-transform:uppercase;color:var(--canvas)}.pill .dot{width:6px;height:6px;border-radius:50%;background:#4ade80}
.shell{padding-top:30px;padding-bottom:54px}.issue{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;border-bottom:1px solid var(--line);padding-bottom:14px;margin-bottom:22px;font-family:var(--mono);font-size:.67rem;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.kicker{font-family:var(--mono);font-size:.64rem;letter-spacing:.1em;text-transform:uppercase;color:var(--muted);margin:0}.hero{max-width:920px;margin-bottom:26px}.hero .hero-equity{font-family:var(--display);font-size:clamp(2.1rem,4.6vw,3.35rem);font-weight:500;line-height:1.04;letter-spacing:-.02em;margin:10px 0 12px;text-wrap:balance}.hero p{margin:0;color:var(--ink2);font-size:1rem;max-width:760px}
.kpis{display:grid;grid-template-columns:1.45fr repeat(4,minmax(0,1fr));gap:14px;margin-bottom:22px}.kpi{background:var(--surface);border:1px solid var(--line);border-radius:4px;padding:16px 18px;min-width:0}.kpi.primary{background:var(--ink);color:var(--canvas);border-color:var(--ink)}.kpi .k{font-family:var(--mono);font-size:.61rem;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin:0 0 6px}.kpi.primary .k{color:#b9b4aa}.kpi .v{font-family:var(--mono);font-size:1.35rem;font-weight:600;line-height:1.2;letter-spacing:-.02em;overflow-wrap:anywhere}.kpi.primary .v{font-size:2.15rem;font-family:var(--display);font-weight:500}.kpi .s{font-size:.73rem;color:var(--muted);margin-top:6px}.kpi.primary .s{color:#c9c4ba}.good{color:var(--yes)}.bad{color:var(--no)}.kpi.primary .good{color:#86efac}.kpi.primary .bad{color:#fca5a5}
.card{background:var(--surface);border:1px solid var(--line);border-radius:4px;padding:22px 24px;margin-bottom:22px;min-width:0}.panel-head{display:flex;justify-content:space-between;align-items:flex-start;gap:14px;flex-wrap:wrap;margin-bottom:12px}.card h2{font-family:var(--display);font-size:1.4rem;font-weight:600;line-height:1.16;letter-spacing:-.012em;margin:4px 0 0}.panel-note{font-family:var(--mono);font-size:.64rem;color:var(--muted);text-align:right;line-height:1.7}
.chart{width:100%;height:auto;display:block;margin-top:8px}.chart .grid{stroke:#e8e3d8;stroke-width:1}.chart .axis{font-family:var(--mono);font-size:11px;fill:var(--muted)}.chart .line{fill:none;stroke:var(--ink);stroke-width:2.1;stroke-linejoin:round;stroke-linecap:round}.chart .area{fill:rgba(24,24,27,.055);stroke:none}.chart .dot{fill:var(--ink);stroke:#fff;stroke-width:2}.chart .start-line{stroke:#b0a898;stroke-width:1;stroke-dasharray:4 5}.chart .start-label{font-family:var(--mono);font-size:10px;fill:var(--muted)}
.cols{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);gap:22px;align-items:start}.cols .card{margin-bottom:22px}
.badge{display:inline-block;font-family:var(--mono);font-size:.63rem;letter-spacing:.07em;text-transform:uppercase;padding:3px 8px;border:1px solid var(--line);border-radius:2px;background:var(--subtle);color:var(--ink2);font-weight:600}.badge.long{background:var(--yesbg);border-color:var(--yesline);color:var(--yes)}.badge.short{background:var(--nobg);border-color:var(--noline);color:var(--no)}.badge.flat{background:var(--subtle);color:var(--ink2)}
.rows{display:grid;gap:0;margin-top:6px}.row{display:flex;justify-content:space-between;gap:16px;padding:8px 0;border-bottom:1px solid var(--line);font-size:.85rem}.row:last-child{border-bottom:0}.row dt{color:var(--muted)}.row dd{margin:0;font-family:var(--mono);font-size:.78rem;text-align:right;overflow-wrap:anywhere}
.rationale{margin:14px 0 0;padding:11px 13px;background:var(--subtle);border-left:3px solid var(--strong);font-size:.84rem;color:var(--ink2)}
.muted{color:var(--muted);font-size:.84rem}.mono{font-family:var(--mono);font-size:.72rem;white-space:nowrap}
.table-wrap{overflow-x:auto;margin-top:6px}table{width:100%;border-collapse:collapse;font-size:.8rem}th{font-family:var(--mono);font-size:.6rem;letter-spacing:.07em;text-transform:uppercase;color:var(--muted);font-weight:500;text-align:left;padding:8px 10px 8px 0;border-bottom:1px solid var(--strong);white-space:nowrap}td{padding:8px 10px 8px 0;border-bottom:1px solid var(--line);vertical-align:top}tr:last-child td{border-bottom:0}
.trade-action{font-family:var(--mono);font-size:.65rem;font-weight:600;letter-spacing:.03em;white-space:nowrap;padding:2px 6px;border-radius:2px;border:1px solid var(--line);background:var(--subtle)}.act-open{background:var(--yesbg);border-color:var(--yesline);color:var(--yes)}.act-close{background:var(--nobg);border-color:var(--noline);color:var(--no)}.act-flip{background:var(--warnbg);border-color:var(--warnline);color:var(--warn)}.act-scale{background:var(--subtle);color:var(--ink2)}
.activity-log{list-style:none;margin:10px 0 0;padding:0;border-top:1px solid var(--line);max-height:560px;overflow-y:auto;scrollbar-width:thin}.activity-day{position:sticky;top:0;z-index:1;background:var(--surface);border-bottom:1px solid var(--line);padding:8px 2px 6px;font-family:var(--mono);font-size:.61rem;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}.activity-item{display:grid;grid-template-columns:112px 108px minmax(0,1fr);gap:12px;align-items:baseline;padding:8px 2px;border-bottom:1px solid var(--line);font-size:.8rem;line-height:1.5}.activity-item:last-child{border-bottom:0}.act-time{font-family:var(--mono);font-size:.64rem;color:var(--muted);white-space:nowrap}.act-tag{justify-self:start;font-family:var(--mono);font-size:.57rem;letter-spacing:.06em;white-space:nowrap;padding:2px 6px;border-radius:2px;border:1px solid var(--line);background:var(--subtle);color:var(--ink2)}.act-tag.tag-trade{background:var(--yesbg);border-color:var(--yesline);color:var(--yes);font-weight:700}.act-tag.tag-warn{background:var(--warnbg);border-color:var(--warnline);color:var(--warn);font-weight:700}.act-tag.tag-error{background:var(--nobg);border-color:var(--noline);color:var(--no);font-weight:700}.activity-item.is-trade .act-msg{font-weight:600;color:var(--ink)}.activity-item.is-warn .act-msg{color:var(--warn)}.activity-item.is-error .act-msg{color:var(--no);font-weight:600}.act-msg{min-width:0;overflow-wrap:anywhere;color:var(--ink2)}.activity-empty{list-style:none;padding:14px 2px;color:var(--muted);font-size:.84rem}
.links{display:flex;gap:10px;flex-wrap:wrap;margin-top:10px}.btn{display:inline-flex;align-items:center;gap:7px;padding:8px 13px;border:1px solid var(--ink);border-radius:3px;font-family:var(--mono);font-size:.67rem;letter-spacing:.04em;text-decoration:none;background:var(--surface);color:var(--ink)}.btn:hover{background:var(--ink);color:var(--canvas)}.btn.solid{background:var(--ink);color:var(--canvas)}.btn.solid:hover{background:#333338}
.risk{background:var(--subtle);border:1px solid var(--line);border-radius:4px;padding:20px 24px;font-size:.82rem;color:var(--ink2)}.risk h2{font-family:var(--display);font-size:1.2rem;margin:4px 0 8px;color:var(--ink)}.risk p{margin:6px 0}.risk ul{margin:8px 0 0;padding-left:18px}.risk li{margin:4px 0}
footer{margin-top:28px;padding-top:16px;border-top:1px solid var(--line);font-family:var(--mono);font-size:.63rem;color:var(--muted);display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}
.top-actions{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.mode-switch{display:inline-flex;align-items:center;padding:3px;border:1px solid #3f3f46;border-radius:999px;background:#232327;gap:2px}
.mode-btn{appearance:none;border:0;background:transparent;color:#d4d0c8;font-family:var(--sans);font-size:.78rem;font-weight:600;padding:5px 14px;border-radius:999px;cursor:pointer;line-height:1.2}
.mode-btn:hover{color:#fff}
.mode-btn:focus-visible{outline:2px solid #86efac;outline-offset:2px}
.mode-btn[aria-selected="true"]{background:var(--canvas);color:var(--ink)}
.view-panel[hidden]{display:none}
.simple-hero{max-width:780px;margin-bottom:24px}
.simple-balance{font-family:var(--display);font-size:clamp(2.5rem,6vw,4.2rem);font-weight:500;line-height:1.02;letter-spacing:-.025em;margin:10px 0 8px}
.simple-delta{font-family:var(--mono);font-size:.95rem;font-weight:600;margin-left:10px;vertical-align:middle}
.simple-sub{margin:0;color:var(--ink2);font-size:1.02rem;max-width:640px}
.simple-grid{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,.9fr);gap:22px;align-items:start;margin-bottom:22px}
.simple-grid .card{margin-bottom:0}
.simple-status-line{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:6px 0 12px}
.simple-note{font-size:1.05rem;line-height:1.55;color:var(--ink);margin:0 0 14px}
.simple-meta{display:flex;gap:18px;flex-wrap:wrap;padding-top:12px;border-top:1px solid var(--line);font-size:.86rem;color:var(--ink2)}
.simple-meta strong{font-family:var(--mono);font-size:.82rem;color:var(--ink)}
.simple-switch-hint{display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap;padding:16px 20px;background:var(--subtle);border:1px solid var(--line);border-radius:4px;font-size:.88rem;color:var(--ink2);margin-top:22px}
.simple-switch-hint p{margin:0}
.btn-inline{appearance:none;cursor:pointer;display:inline-flex;align-items:center;padding:7px 13px;border:1px solid var(--ink);border-radius:3px;font-family:var(--sans);font-size:.8rem;font-weight:600;background:var(--surface);color:var(--ink)}
.btn-inline:hover{background:var(--ink);color:var(--canvas)}
.btn-inline:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
@media(max-width:980px){.kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.kpi.primary{grid-column:1/-1}.cols,.simple-grid{grid-template-columns:1fr}}
@media(max-width:640px){.top-inner,.shell{padding-left:18px;padding-right:18px}.kpis{grid-template-columns:1fr 1fr;gap:10px}.kpi{padding:13px 14px}.kpi .v{font-size:1.05rem}.kpi.primary .v{font-size:1.8rem}.activity-item{grid-template-columns:96px minmax(0,1fr);gap:3px 10px}.activity-item .act-msg{grid-column:1/-1}.card{padding:18px 16px}.panel-note{text-align:left}.simple-delta{display:block;margin:6px 0 0}}
"""


def render_html(report: dict[str, Any]) -> str:
    """Render the self-contained static status page."""
    generated = _fmt_dt(report.get("generated_at"), "%Y-%m-%d %H:%M UTC")
    repo = report.get("repo")
    run_url = report.get("run_url")
    links = []
    if repo:
        links.append(f'<a class="btn" href="https://github.com/{_esc(repo)}" rel="noopener">Source repository</a>')
        links.append(f'<a class="btn" href="https://github.com/{_esc(repo)}/actions" rel="noopener">Actions runs</a>')
    if run_url:
        links.append(f'<a class="btn solid" href="{_esc(run_url)}" rel="noopener">Latest workflow run</a>')
    links_html = f'<div class="links">{"".join(links)}</div>' if links else ""

    if not report.get("ok"):
        body = (
            '<section class="hero"><p class="kicker">GitHub Actions - paper only</p>'
            "<h1>Waiting for the first paper cycle.</h1>"
            f'<p>{_esc(report.get("message") or "No paper cycle has run yet.")} The workflow runs automatically on its schedule; refresh this page after the first run completes.</p>'
            f"{links_html}</section>"
        )
    else:
        acc = report["account"]
        sig = report["signal"] or {}
        net_ret = _num(acc.get("total_return"), 0.0) or 0.0
        side = str(acc.get("position_side") or "FLAT")
        stance = str(sig.get("stance") or "FLAT")
        side_cls = "long" if side == "LONG" else ("short" if side == "SHORT" else "flat")
        stance_cls = "long" if stance == "LONG" else ("short" if stance == "SHORT" else "flat")
        ret_cls = "good" if net_ret > 0 else ("bad" if net_ret < 0 else "")
        mark = _num(acc.get("mark"))
        started = _fmt_dt(acc.get("created_at"), "%Y-%m-%d %H:%M UTC")
        updated = _fmt_dt(acc.get("updated_at"), "%Y-%m-%d %H:%M UTC")
        mark_dt = _fmt_dt(acc.get("mark_time") or report.get("generated_at"), "%Y-%m-%d %H:%M UTC")
        funding_pct = _num(sig.get("funding_pct"))
        funding_pct_txt = f"{funding_pct * 100:.1f}%" if funding_pct is not None else "-"
        costs = (_num(acc.get("fees_paid"), 0.0) or 0.0) + (_num(acc.get("funding_paid"), 0.0) or 0.0)
        simple_label, simple_detail, simple_cls = _simple_status(side)
        simple_reason = _simple_why(stance, sig.get("rationale"))
        trade_count = len(report.get("trades") or [])
        chart_html = _svg_chart(report.get("history") or [], _num(acc.get("starting_equity"), 100.0) or 100.0)

        simple_rows = [
            ("Started with", _usd(acc.get("starting_equity"))),
            ("Profit / loss", f"{_usd(acc.get('pnl'), 2, True)} ({_pct(net_ret)})"),
            ("Current trade", simple_label),
            ("Trades so far", str(trade_count)),
            ("Last checked", mark_dt),
        ]
        simple_rows_html = "".join(f"<div class='row'><dt>{_esc(k)}</dt><dd>{_esc(v)}</dd></div>" for k, v in simple_rows)
        simple_body = f"""
<section class="simple-hero" aria-label="Simple paper account summary">
  <div class="simple-status-line">
    <span class="badge {simple_cls}">{_esc(simple_label)}</span>
    <span class="muted">Play money only - no real funds at risk</span>
  </div>
  <h1 class="simple-balance">{_esc(_usd(acc.get("equity")))}<span class="simple-delta {ret_cls}">{_esc(_usd(acc.get("pnl"), 2, True))} ({_esc(_pct(net_ret))})</span></h1>
  <p class="simple-sub">{_esc(simple_detail)} Started with {_esc(_usd(acc.get("starting_equity")))} on {_esc(started)}.</p>
</section>
<div class="simple-grid">
  <article class="card">
    <div class="panel-head"><div><h2>What the bot is doing right now</h2></div><span class="badge {stance_cls}">{_esc(simple_label)}</span></div>
    <p class="simple-note">{_esc(simple_reason)}</p>
    <div class="simple-meta">
      <span>BTC price: <strong>{_esc(_usd(mark))}</strong></span>
      <span>Last checked: <strong>{_esc(mark_dt)}</strong></span>
    </div>
  </article>
  <article class="card">
    <div class="panel-head"><div><h2>At a glance</h2></div></div>
    <dl class="rows">{simple_rows_html}</dl>
  </article>
</div>
<article class="card">
  <div class="panel-head"><div><h2>Balance over time</h2></div><div class="panel-note">Started {_esc(_usd(acc.get("starting_equity")))}<br>auto-refreshes every 5 min</div></div>
  {chart_html}
</article>
<article class="card">
  <div class="panel-head"><div><h2>Recent trades</h2></div><div class="panel-note">{trade_count} recorded</div></div>
  {_simple_trades_table(report.get("trades") or [])}
</article>
<div class="simple-switch-hint">
  <p>Want technical indicators, fees, funding, and the full bot activity log?</p>
  <button type="button" class="btn-inline" data-set-mode="pro">Switch to Pro view</button>
</div>
"""

        kpis = f"""
<section class="kpis" aria-label="Paper account summary">
  <div class="kpi primary"><p class="k">Paper equity</p><p class="v">{_esc(_usd(acc.get("equity")))}</p><p class="s">Started {_esc(_usd(acc.get("starting_equity")))} - simulated only, no real funds</p></div>
  <div class="kpi"><p class="k">Total return</p><p class="v {ret_cls}">{_esc(_pct(net_ret))}</p><p class="s">{_esc(_usd(acc.get("pnl"), 2, True))} vs starting equity</p></div>
  <div class="kpi"><p class="k">Position</p><p class="v">{_esc(side)} {_esc(_weight(acc.get("position_weight")))}</p><p class="s">{_esc(_usd(acc.get("position_notional")))} notional at mark</p></div>
  <div class="kpi"><p class="k">BTC mark (Hyperliquid)</p><p class="v">{_esc(_usd(mark))}</p><p class="s">Snapshot {_esc(_fmt_dt(acc.get("mark_time") or report.get("generated_at"), "%H:%M UTC"))}; scheduled check</p></div>
  <div class="kpi"><p class="k">Strategy signal</p><p class="v"><span class="badge {stance_cls}">{_esc(stance)}</span></p><p class="s">Target {_esc(_weight(sig.get("weight")))} for {_esc(sig.get("for_date") or acc.get("last_target_date") or "-")}</p></div>
</section>"""
        signal_rows = [
            ("Candle used (completed UTC daily)", f"{sig.get('as_of') or '-'} -> target for {sig.get('for_date') or '-'}"),
            ("Close", _usd(sig.get("price"))),
            ("EMA10 / EMA30", f"{_usd(sig.get('ema_fast'))} / {_usd(sig.get('ema_slow'))}"),
            ("SMA100 trend filter", _usd(sig.get("sma_trend"))),
            ("7-day funding percentile", f"{funding_pct_txt} (short gate 80%)"),
            ("Realized volatility (60d)", _pct(sig.get("rv"), 1, False)),
            ("Volatility scale", f"{(_num(sig.get('scale'), 0.0) or 0.0):.2f}x (clipped 0.25-1.5x)"),
            ("RSI14", f"{(_num(sig.get('rsi14'), 0.0) or 0.0):.1f}"),
        ]
        rows_html = "".join(f"<div class='row'><dt>{_esc(k)}</dt><dd>{_esc(v)}</dd></div>" for k, v in signal_rows)
        rationale = f'<p class="rationale"><strong>Why {_esc(stance)}:</strong> {_esc(sig.get("rationale") or "-")}</p>'

        position_rows = [
            ("Equity / starting equity", f"{_usd(acc.get('equity'))} / {_usd(acc.get('starting_equity'))}"),
            ("BTC units held", f"{(_num(acc.get('units'), 0.0) or 0.0):+.8f} BTC"),
            ("Position side / weight", f"{side} / {_weight(acc.get('position_weight'))}"),
            ("Fees paid (modeled)", _usd(acc.get("fees_paid"), 4)),
            ("Funding paid, net (modeled)", _usd(acc.get("funding_paid"), 4)),
            ("Total costs deducted", _usd(costs, 4)),
            ("Last target date evaluated", str(acc.get("last_target_date") or "-")),
            ("Last signal candle", str(acc.get("last_signal_date") or "-")),
            ("Account created", started),
            ("Last state update", updated),
        ]
        pos_html = "".join(f"<div class='row'><dt>{_esc(k)}</dt><dd>{_esc(v)}</dd></div>" for k, v in position_rows)

        pro_body = f"""
<section class="hero">
  <p class="kicker">GitHub Actions - paper only - Hyperliquid public data</p>
  <h2 class="hero-equity">{_esc(_usd(acc.get("equity")))} <span style="font-size:.55em;font-weight:500;color:var(--muted)">from {_esc(_usd(acc.get("starting_equity")))}</span></h2>
  <p>A simulated BTC perpetual account trading the <strong>Aegis BTC Trend + Funding Squeeze</strong> rules on real Hyperliquid prices. The account starts at {_esc(_usd(acc.get("starting_equity")))} of play money, rebalances at most once per UTC day, and pays modeled fees, slippage and hourly funding. <strong>No exchange account, no wallet, no private keys and no real orders are involved.</strong></p>
  {links_html}
</section>
{kpis}
<article class="card">
  <div class="panel-head"><div><p class="kicker">Equity curve</p><h2>Paper account equity since {_esc(started)}</h2></div><div class="panel-note">{_esc(report.get("history_total", 0))} recorded marks<br>auto-refreshes every 5 min</div></div>
  {chart_html}
</article>
<div class="cols">
  <article class="card">
    <div class="panel-head"><div><p class="kicker">Daily signal</p><h2>What the rules say right now</h2></div><span class="badge {stance_cls}">{_esc(stance)} {_esc(_weight(sig.get("weight")))}</span></div>
    <dl class="rows">{rows_html}</dl>
    {rationale}
  </article>
  <article class="card">
    <div class="panel-head"><div><p class="kicker">Paper account</p><h2>Position, costs and timing</h2></div><span class="badge {side_cls}">{_esc(side)}</span></div>
    <dl class="rows">{pos_html}</dl>
  </article>
</div>
<article class="card">
  <div class="panel-head"><div><p class="kicker">Activity log</p><h2>What the paper bot is doing</h2></div><div class="panel-note">newest first - latest {len(report.get("activity") or [])} entries shown<br>full log: <code>state/paper_activity.jsonl</code> on <code>paper-state</code></div></div>
  <ol class="activity-log">{_activity_items(report.get("activity") or [])}</ol>
</article>
<article class="card">
  <div class="panel-head"><div><p class="kicker">Trade history</p><h2>Simulated fills ({len(report.get("trades") or [])} most recent)</h2></div><div class="panel-note">all-in fee 0.065%/side<br>(0.045% taker + 0.020% slippage)</div></div>
  {_trades_table(report.get("trades") or [])}
</article>
{_skipped_table(report.get("skipped") or [])}
"""
        body = (
            f'<div id="view-simple" class="view-panel" data-view="simple" role="tabpanel" aria-labelledby="tab-simple">{simple_body}</div>'
            f'<div id="view-pro" class="view-panel" data-view="pro" role="tabpanel" aria-labelledby="tab-pro" hidden>{pro_body}</div>'
        )
    risk = """
<section class="risk" aria-labelledby="risk-title">
  <p class="kicker">Read this before drawing conclusions</p>
  <h2 id="risk-title">Paper only. A backtest is a hypothesis, not a promise.</h2>
  <p>This page is generated from a simulated ledger. Orders are never sent to Hyperliquid or any exchange, and the GitHub workflow holds no trading credentials.</p>
  <ul>
    <li><strong>No profit guarantee.</strong> The historical backtest compounded 21x from $10 over 2020-2026, but 2025-26 out-of-sample only returned about 1.27x with a large drawdown, and the worst backtest drawdown was roughly -34%.</li>
    <li><strong>Simulation limits.</strong> Fills use the Hyperliquid mid with a modeled all-in fee, funding is applied from hourly history, and slippage or liquidity gaps in fast markets may be worse in reality.</li>
    <li><strong>Schedule is best-effort.</strong> GitHub Actions cron can start several minutes late, and runs can be delayed or skipped during outages. The strategy is daily, so a late run usually only delays a rebalance.</li>
    <li><strong>Short horizon says little.</strong> Daily rebalancing with a trend filter can sit flat for weeks. A 24-hour result is noise, not evidence of edge.</li>
  </ul>
</section>"""

    has_views = bool(report.get("ok"))
    switch_html = (
        '<div class="mode-switch" role="tablist" aria-label="Dashboard view">'
        '<button type="button" id="tab-simple" class="mode-btn" role="tab" aria-selected="true" aria-controls="view-simple" data-set-mode="simple">Simple</button>'
        '<button type="button" id="tab-pro" class="mode-btn" role="tab" aria-selected="false" aria-controls="view-pro" data-set-mode="pro">Pro</button>'
        "</div>"
        if has_views
        else ""
    )
    script_html = (
        """<script>
(function(){
  var KEY="qd_report_mode";
  var tabs=document.querySelectorAll('[role="tab"][data-set-mode]');
  var panels=document.querySelectorAll('.view-panel[data-view]');
  function setMode(mode){
    var m=mode==="pro"?"pro":"simple";
    tabs.forEach(function(t){
      var active=t.getAttribute("data-set-mode")===m;
      t.setAttribute("aria-selected",active?"true":"false");
      t.tabIndex=active?0:-1;
    });
    panels.forEach(function(p){
      p.hidden=p.getAttribute("data-view")!==m;
    });
    try{localStorage.setItem(KEY,m);}catch(e){}
  }
  document.addEventListener("click",function(ev){
    var btn=ev.target.closest("[data-set-mode]");
    if(!btn)return;
    setMode(btn.getAttribute("data-set-mode"));
    if(btn.classList.contains("btn-inline")){window.scrollTo({top:0,behavior:"smooth"});}
  });
  var saved=null;
  try{saved=localStorage.getItem(KEY);}catch(e){}
  if(saved==="pro"||saved==="simple"){setMode(saved);}
  else if(location.hash==="#pro"){setMode("pro");}
  else{setMode("simple");}
})();
</script>"""
        if has_views
        else ""
    )
    risk_wrap = (
        f'<div class="view-panel" data-view="pro" hidden>{risk}</div>' if has_views else risk
    )

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta http-equiv="refresh" content="300" />
<meta name="description" content="QuantDesk Aegis GitHub Actions paper trading status: simulated $100 BTC perpetual account on real Hyperliquid prices, no real orders." />
<title>QuantDesk Aegis - Paper Account</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600&family=Newsreader:ital,opsz,wght@0,6..72,500;0,6..72,600;1,6..72,500&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet" />
<style>{_CSS}</style>
</head>
<body>
<header class="top"><div class="top-inner">
  <div class="brand"><span class="mark" aria-hidden="true">QD</span><div><div class="brand-name">QuantDesk <em>Aegis</em></div><span class="brand-sub">Paper account - Hyperliquid BTC perpetual</span></div></div>
  <div class="top-actions">{switch_html}<span class="pill"><span class="dot" aria-hidden="true"></span>Paper only - no real orders</span></div>
</div></header>
<main class="shell">
  <div class="issue"><span>GitHub Actions paper experiment &middot; generated {_esc(generated)}</span><span>Static snapshot &middot; simulated funds only</span></div>
  {body}
  {risk_wrap}
  <footer><span>QuantDesk Aegis &middot; paper simulation on public market data</span><span>Last generated {_esc(generated)} &middot; state source: paper-state branch</span></footer>
</main>
{script_html}
</body>
</html>
"""


def summary_markdown(report: dict[str, Any]) -> str:
    """Short GitHub Actions step-summary block."""
    lines = ["## QuantDesk Aegis paper cycle", ""]
    if not report.get("ok"):
        lines.append(f"- No paper state yet: {report.get('message')}")
        if report.get("run_url"):
            lines.append(f"- Run: {report['run_url']}")
        return "\n".join(lines) + "\n"
    acc = report["account"]
    sig = report["signal"] or {}
    lines += [
        "| Metric | Value |",
        "| --- | --- |",
        f"| Mode | PAPER ONLY - simulated, no real orders |",
        f"| Generated | {report.get('generated_at')} |",
        f"| Equity | {_usd(acc.get('equity'))} (started {_usd(acc.get('starting_equity'))}, {_pct(acc.get('total_return'))}) |",
        f"| Position | {acc.get('position_side')} {_weight(acc.get('position_weight'))} ({_usd(acc.get('position_notional'))} notional) |",
        f"| BTC mark | {_usd(acc.get('mark'))} |",
        f"| Signal | {sig.get('stance') or 'FLAT'} target {_weight(sig.get('weight'))} for {sig.get('for_date') or acc.get('last_target_date') or '-'} (candle {sig.get('as_of') or '-'}) |",
        f"| Trades recorded | {len(report.get('trades') or [])} shown in report; fees {_usd(acc.get('fees_paid'), 4)}, net funding {_usd(acc.get('funding_paid'), 4)} |",
    ]
    if report.get("run_url"):
        lines.append(f"| Workflow run | {report['run_url']} |")
    entries = report.get("activity") or []
    if entries:
        lines += ["", "### Latest activity", ""]
        for e in entries[:8]:
            label = ACT_LABELS.get(str(e.get("event")), str(e.get("event") or "LOG").replace("_", " ").upper())
            lines.append(f"- `{_fmt_dt(e.get('at'), '%Y-%m-%d %H:%M:%S UTC')}` **{label}** - {e.get('message')}")
    return "\n".join(lines) + "\n"
